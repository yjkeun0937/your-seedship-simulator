// 한 달의 경제: 관리력 배치(10-3), 에너지와 저장(4-4), 유지보수(7-1), 생산(8장), 사람의 소비(11-7), 수송(7-2), 비축 상한(4-6).

import { OP } from './tuning';
import { BASES, CHAIN_ORDER, FAC, PARTS, RES_IDS, RES_MASS, type Res, type ResId } from './data';
import {
  aiCap, capOf, chipPressure, elevatorSystems, event, extractCoef, facEff, gestating, housingAt, hqHousing, hqMul, isSpaceBase, laserFeed, locKey, modMul, popSplit, resZero, solarFactor, systemOf, thawingCount, upkeepOf,
} from './model';
import { overworkDecide, overworkMul } from './overwork';
import { labInputMul as labInputMulOf } from './research';
import type { Base, Facility, SimState } from './types';
import { ENV } from './data';
import { needMul } from './story/directive';
import { humanShare, moraleOut } from './social';

type Net = Map<string, Record<ResId, number>>;

const netOf = (net: Net, id: string) => {
  let v = net.get(id);
  if (!v) net.set(id, (v = resZero()));
  return v;
};

function take(s: SimState, net: Net, baseId: string, r: ResId, amt: number) {
  s.stock[r] -= amt;
  s.flow[r].use += amt;
  netOf(net, baseId)[r] -= amt;
}

function give(s: SimState, net: Net, baseId: string, r: ResId, amt: number) {
  s.stock[r] += amt;
  s.flow[r].prod += amt;
  netOf(net, baseId)[r] += amt;
}

// ---------------------------------------------------------------- 관리력

interface Job {
  base: Base;
  f: Facility;
  need: number;
  job: 1 | 2 | 3;
  care: boolean;
  pri: number;
  sys: string;
  siteIdx?: number;
  /** 대사업 일자리(v0.15) */
  projIdx?: number;
  /** 생존 일자리(비상 근무 판단, v0.14): 발전·본부·거주·식량·보육 최소·생존 공사 */
  surv?: boolean;
}

export function allocateLabor(s: SimState): void {
  const sp = popSplit(s);
  const era = s.world.era;
  const crew = s.sites.reduce((a, st) => ({ h: a.h + st.crew.h, d: a.d + st.crew.d, a: a.a + st.crew.a }), { h: 0, d: 0, a: 0 });
  const missionDrones = s.missions.reduce((a, m) => a + m.drones, 0);
  const uncared = Math.max(0, sp.children - capOf(s, 'childcare'));
  const pool = {
    h: Math.max(0, sp.adults + sp.elders * 0.5 - crew.h - uncared * 0.25),
    d: Math.max(0, (s.drones - crew.d - missionDrones) * (1 - s.op.droneIdle)),
    a: Math.max(0, s.androids - crew.a),
    ai: {} as Record<string, number>,
  };
  // 비상 근무(v0.14): 사람 1명의 관리력 배율. 자동 운영자 계획(humanAvail)에는 늘어난 몫을 넣지 않는다
  const otMul = overworkMul(s);
  const baseH = pool.h;
  pool.h *= otMul;
  const startH = pool.h, startD = pool.d, startA = pool.a;
  for (const sys of new Set([...Object.keys(s.aiBase), ...s.bases.map((b) => systemOf(s, b))])) pool.ai[sys] = aiCap(s, sys);
  const aiStart = Object.values(pool.ai).reduce((a, b) => a + b, 0);
  const span = era.droneSpan;

  const jobs: Job[] = [];
  const chip = chipPressure(s);
  const children = sp.children;
  const ccCap = Object.values(s.bases).reduce((a, b) => a + (b.fac.childcare?.cap ?? 0) * 20, 0);
  for (const base of s.bases) {
    const sys = systemOf(s, base);
    for (const f of Object.values(base.fac)) {
      const d = FAC[f.type];
      f.labor = { h: 0, d: 0, a: 0, ai: 0 };
      f.limit = undefined;
      if (d.labor <= 0 || f.cap <= 0) {
        f.active = 1;
        if (d.wombs) {
          const used = s.gest.filter((g) => g.base === base.id).reduce((a, g) => a + g.n, 0);
          f.active = Math.min(1, used / (d.wombs * f.cap));
        }
        continue;
      }
      let need = d.labor * f.cap;
      let pri = d.cat === 'energy' || f.type === 'hq' ? 0 : f.type === 'housing' || d.cat === 'bio' ? 1 : d.job === 1 ? 2 : d.job === 2 ? 3 : 4;
      if (f.type === 'childcare') {
        pri = 1.5;
        need *= ccCap > 0 ? Math.min(1, children / ccCap + 0.1) : 0;
      }
      if (f.type === 'dronefab' && s.op.wantDrones <= 0) need = 0;
      // 드론이 모자라 사람이 1차 일에 묶이면 드론 공장에 일손이 안 가는 악순환을 끊는다(칩 한도는 wantDrones에 이미 반영)
      if (f.type === 'dronefab' && s.op.wantDrones > 0) pri = Math.min(pri, 1.2);
      if (f.type === 'androidfab' && s.op.wantAndroids <= 0) need = 0;
      // 연구소: 3차 중에서도 맨 끝. 위기 때는 가장 먼저 사람과 투입을 뺀다(칩 압박 때는 절반)
      if (d.research) {
        pri = 4.5;
        if (s.op.crisis) need = 0;
        else if (chip.tight) need *= 0.5;
      }
      // 버팀 예외: 만드는 물건의 비축이 6개월분 아래면 순위를 올린다
      for (const [r] of Object.entries(d.outputs ?? {})) {
        const use = s.lastFlow[r as ResId].use;
        if (use > 0 && s.stock[r as ResId] < use * 6) pri = Math.min(pri, 1.2);
        // 칩 압박 중 칩 공장은 1차 일자리보다 먼저 사람을 받는다. 비축이 0이면 지난달 소비도 0이라 위 조건이 안 걸리므로 따로 본다
        if ((r === 'chip' && chip.chipTight) || (r === 'parts' && chip.partsTight)) pri = Math.min(pri, 1.2);
        if (s.stock[r as ResId] >= s.cap[r as ResId] * 0.98) need *= Math.min(1, use / Math.max(1, s.lastFlow[r as ResId].prod));
      }
      const surv = d.cat === 'energy' || d.cat === 'bio' || f.type === 'hq' || f.type === 'housing' || f.type === 'childcare';
      jobs.push({ base, f, need, job: d.job, care: !!d.care, pri, sys, surv });
    }
  }
  s.sites.forEach((st, i) => {
    st.laborGot = 0;
    if (st.phase !== 'build' || st.kind === 'newbase') return;
    const base = s.bases.find((b) => b.id === st.base);
    if (!base) return;
    // 생존이 걸린 공사(긴급도 3 이상)는 가동 중인 식량·주거 시설(1) 바로 다음(1.1)에 일손을 받는다.
    // 예전에는 1.8이라 '비축 6개월 미만' 산업 시설(1.2)·드론 공장(1.2)에 밀려 식량 위기 중 농장 공사가 10년 넘게 멈췄다(v0.11 수정)
    jobs.push({ base, f: { type: '_site', cap: 1, active: 0, labor: { h: 0, d: 0, a: 0, ai: 0 } }, need: st.labor, job: 1, care: false, pri: (st.pri ?? 1) >= 3 ? 1.1 : st.pledge ? 1.9 : 5, sys: systemOf(s, base), siteIdx: i, surv: (st.pri ?? 1) >= 3 });
  });
  // 대사업(v0.15, 3-3): 1차 일(드론 가능), 생존 일자리가 아니다. 보통·느긋은 보통 공사 다음, 총력은 보통 공사 앞(시설 일자리 다음).
  // 총력을 시설 일자리 앞(약속 공사 다음)에 두면 2050 판에서 산업·보육이 일손을 잃어 비상 근무 3단계에 갇혔다
  const proj = s.projects ?? [];
  const pSpeed = s.proj?.speed ?? 'normal';
  const paused = (s.proj?.pauseUntil ?? -1) > s.m;
  proj.forEach((p, i) => {
    p.laborGot = 0;
    if (p.wait || paused) return;
    const base = s.bases.find((b) => b.id === p.base);
    if (!base) return;
    jobs.push({ base, f: { type: '_proj', cap: 1, active: 0, labor: { h: 0, d: 0, a: 0, ai: 0 } }, need: p.labor, job: OP.projJob as 1 | 2, care: false, pri: pSpeed === 'full' ? 4.9 : pSpeed === 'slow' ? 6 : 5.5, sys: systemOf(s, base), projIdx: i });
  });
  jobs.sort((a, b) => a.pri - b.pri || (a.base.id === 'ship' ? -1 : 0));

  // 안드로이드 우선(OP.aiAndroidFirst): 안드로이드가 일할 몫(AI 용량)을 달 시작 때 천체계별로 예약해 두고, 감독은 남는 몫만 쓴다
  const aiTotalStart = Object.values(pool.ai).reduce((a, b) => a + b, 0);
  const aiReserve: Record<string, number> = {};
  if (OP.aiAndroidFirst > 0 && aiTotalStart > 0) {
    let upper = 0, first = 0;
    for (const j of jobs) {
      if (j.f.type === 'hq') continue;
      if (j.job === 1) first += j.need;
      else upper += j.need;
    }
    const androidDemand = (upper + Math.max(0, first - pool.d * 4)) / 4;
    const resTotal = Math.min(pool.a, androidDemand) * OP.aiPerAndroid;
    for (const [k, v] of Object.entries(pool.ai)) aiReserve[k] = Math.min(v, resTotal * (v / aiTotalStart));
  }
  const supervise = (dr: number, _sys: string): number => {
    // 드론 dr대를 감독할 감독자를 사람에서 뽑고, 실제 가능한 드론 수를 돌려준다.
    // v0.16.5(기획자 결정 안 B): 감독자는 AI 또는 사람이다. AI(그 천체계 용량, 감독 1자리에 aiPerSup)가 먼저 맡고 모자라는 만큼 사람이 맡는다.
    // 안드로이드는 감독하지 않는다.
    let needSup = dr / span;
    if (OP.aiSupervise > 0) {
      // s = 0이면 AI 용량이 조금이라도 남아 있는 천체계에서는 용량을 쓰지 않고 감독한다
      const spare = Math.max(0, (pool.ai[_sys] ?? 0) - (aiReserve[_sys] ?? 0));
      const fromAi = OP.aiPerSup > 0 ? Math.min(spare / OP.aiPerSup, needSup) : (spare > 0 ? needSup : 0);
      pool.ai[_sys] = (pool.ai[_sys] ?? 0) - fromAi * OP.aiPerSup;
      needSup -= fromAi;
    }
    const fromH = Math.min(pool.h, needSup);
    pool.h -= fromH;
    needSup -= fromH;
    return dr - needSup * span;
  };

  let survNeed = 0, survShort = 0, needAll = 0, shortAll = 0;
  // 대사업이 쓴 일손(보통·느긋): 자동 운영자 계획의 '남는 일손'에 되돌려 센다(대사업은 노는 일손만 쓴다)
  const projUsed = { h: 0, d: 0, a: 0 };
  for (const j of jobs) {
    let rem = j.need;
    const L = j.f.labor;
    if (rem <= 0) {
      if (j.siteIdx === undefined && j.projIdx === undefined) {
        j.f.active = 0;
        j.f.limit = 'idle';
      }
      continue;
    }
    const useAi = (max: number) => {
      const v = Math.min(pool.ai[j.sys] ?? 0, max);
      pool.ai[j.sys] = (pool.ai[j.sys] ?? 0) - v;
      L.ai += v;
      return v;
    };
    // 안드로이드 1대를 투입하려면 그 천체계 AI 용량이 aiPerAndroid만큼 든다(v0.16.4). 모자라면 안드로이드는 놀고 일하지 못한다
    const useA = (max: number, eff: number) => {
      const c = OP.aiPerAndroid;
      const v = Math.min(pool.a, max / eff, Math.max(0, (pool.ai[j.sys] ?? 0) / c));
      pool.a -= v;
      pool.ai[j.sys] = (pool.ai[j.sys] ?? 0) - v * c;
      if (aiReserve[j.sys] !== undefined) aiReserve[j.sys] = Math.max(0, aiReserve[j.sys] - v * c);
      L.a += v;
      return v * eff;
    };
    const useH = (max: number) => {
      const v = Math.min(pool.h, max);
      pool.h -= v;
      L.h += v;
      return v;
    };
    if (j.f.type === 'hq') {
      // 거점 본부: 개척민만 채운다(v0.14 결정)
      rem -= useH(rem);
    } else if (j.job === 1) {
      let dr = Math.min(pool.d, rem / 4);
      dr = supervise(dr, j.sys);
      pool.d -= dr;
      L.d += dr;
      rem -= dr * 4;
      rem -= useA(rem, 4);
      rem -= useH(rem);
    } else if (j.job === 2) {
      if (OP.aiWork > 0) rem -= useAi(rem);
      rem -= useA(rem, 4);
      rem -= useH(rem);
    } else if ((j.f.type === 'lab' || j.f.type === 'childcare') && s.society.axes.ai > 20) {
      // 인간 ↔ AI 성향이 AI 쪽이면 연구소에 안드로이드를 먼저 둔다
      rem -= useA(rem, 2);
      rem -= useH(rem);
    } else {
      rem -= useH(rem);
      rem -= useA(rem, j.care ? 2 : 4);
    }
    needAll += j.need;
    shortAll += Math.max(0, rem);
    if (j.surv) {
      survNeed += j.need;
      survShort += Math.max(0, rem);
    }
    const got = Math.max(0, Math.min(1, (j.need - Math.max(0, rem)) / j.need));
    if (j.siteIdx !== undefined) {
      s.sites[j.siteIdx].laborGot = got;
      s.sites[j.siteIdx].hShare = humanShare(j.f);
    } else if (j.projIdx !== undefined) {
      if (pSpeed !== 'full') {
        projUsed.h += L.h;
        projUsed.d += L.d;
        projUsed.a += L.a;
      }
      proj[j.projIdx].laborGot = got;
      proj[j.projIdx].hShare = humanShare(j.f);
    } else {
      const full = FAC[j.f.type].labor * j.f.cap;
      j.f.active = Math.min(1, (j.need - Math.max(0, rem)) / full);
      if (got < 0.999) j.f.limit = 'labor';
      else if (j.need < full * 0.999) j.f.limit = j.f.type === 'childcare' ? undefined : 'cap';
    }
  }
  // 시운전 상한
  for (const b of s.bases) for (const f of Object.values(b.fac)) if (f.commission) f.active = Math.min(f.active, f.commission >= 3 ? 0.5 : f.commission === 2 ? 0.75 : 1);
  // 일시 정지(v0.11.4, 플레어): 정지 몫만큼 못 돌고, 매달 고르게 복구된다
  for (const b of s.bases) for (const f of Object.values(b.fac)) {
    if (!f.outage) continue;
    if (f.active > 1 - f.outage.frac) {
      f.active = 1 - f.outage.frac;
      f.limit = 'outage';
    }
    f.outage.frac -= f.outage.step;
    if (f.outage.frac <= 1e-6) f.outage = undefined;
  }
  const aiLeft = Object.values(pool.ai).reduce((a, b) => a + b, 0);
  overworkDecide(s, survNeed, survShort, pool.h, baseH);
  // 비상 근무로 메운 일손(평시 일손을 넘게 쓴 몫). 자동 운영자는 이것을 '모자란 일손'으로 보고 드론·안드로이드를 늘린다
  s.op.otExtraUsed = Math.max(0, startH - pool.h - baseH);
  const extra = baseH * (otMul - 1);
  s.laborUse = {
    aiIdle: aiLeft, need: needAll, short: shortAll,
    human: startH - pool.h, drone: startD - pool.d, android: startA - pool.a, ai: aiStart - aiLeft,
    idle: startH > 0 ? pool.h / startH : 0, humanAvail: Math.max(0, pool.h + projUsed.h - extra), droneAvail: pool.d + projUsed.d, androidAvail: Math.min(pool.a + projUsed.a, aiLeft / OP.aiPerAndroid + projUsed.a),
  };
}

// ---------------------------------------------------------------- 에너지

const SHUT_ORDER: string[][] = [
  ['science'],
  ['transport', 'obs', 'terra', 'industry', 'resource'],
  ['care'],
  ['bio'],
  ['life'],
];

export function energyStep(s: SimState, net: Net): void {
  const era = s.world.era;
  let prod = 0;
  for (const base of s.bases) {
    for (const f of Object.values(base.fac)) {
      const d = FAC[f.type];
      if (f.type === 'hq') {
        // 거점 본부(6-3): 그 거점 유지 에너지 × 기술 배율, 설비 효율 없음
        prod += BASES[base.kind].upkeepEnergy * hqMul(s) * f.cap * f.active;
        continue;
      }
      if (!d.energyOut) continue;
      const eff = facEff(s, base, f.type);
      let run = f.active;
      let out = d.energyOut;
      let fuelR: ResId | undefined;
      let fuelPer = 0;
      if (f.type === 'shipreactor') {
        out = era.reactorE;
        fuelR = era.reactorFuel;
        fuelPer = era.reactorFuel === 'fuel' ? era.reactorE / 1000 : 2;
      } else if (d.inputs) {
        fuelR = Object.keys(d.inputs)[0] as ResId;
        fuelPer = d.inputs[fuelR] ?? 0;
      }
      if (fuelR && fuelPer > 0) {
        const need = (fuelPer * f.cap * run) / eff;
        const ratio = need > 0 ? Math.min(1, s.stock[fuelR] / need) : 1;
        if (ratio < 1) f.limit = 'input';
        run *= ratio;
        take(s, net, base.id, fuelR, need * ratio);
      }
      f.active = run;
      const e = out * f.cap * run * eff * solarFactor(s, base, d) * (d.solar === 'surface' ? 1 : 1);
      prod += e;
    }
  }
  // 수요
  const groups: Record<string, { fs: [Base, Facility][]; demand: number }> = {};
  let fixed = 0;
  // 스웜 첫 고리(v0.16.2): 우주 거점의 전력은 레이저가 보낸다(그 거점의 발전 수요 0). 보낸 몫은 s.energy.laser로 남긴다
  const laser = laserFeed(s);
  let laserUse = 0;
  for (const base of s.bases) {
    const fed = laser && isSpaceBase(base);
    if (fed) laserUse += BASES[base.kind].upkeepEnergy;
    else fixed += BASES[base.kind].upkeepEnergy;
    for (const f of Object.values(base.fac)) {
      const d = FAC[f.type];
      if (!d.energy) continue;
      if (fed) {
        laserUse += (d.energy * f.cap * f.active) / facEff(s, base, f.type);
        continue;
      }
      const eff = facEff(s, base, f.type);
      // 대기 전력(연구소): 쉬는 몫도 쓴다. 끌 수 없는 몫이라 고정 수요에 넣는다
      if (d.standby) fixed += d.standby * f.cap * (1 - f.active);
      let dem = (d.energy * f.cap * f.active) / eff;
      if (f.type === 'greenhouse' && solarFactor(s, base, { ...d, solar: 'surface' }) < 0.5) dem += 100 * f.cap * f.active;
      const g = (groups[d.cat] ??= { fs: [], demand: 0 });
      g.fs.push([base, f]);
      g.demand += dem;
    }
  }
  fixed += s.drones * 1 + s.androids * 3;
  if (s.tech.leap) fixed += s.tech.leap.energy;
  let demand = fixed + Object.values(groups).reduce((a, g) => a + g.demand, 0);
  const avail = prod + s.energyStored;
  s.op.energyCut = Math.max(0, demand - avail);
  if (demand > avail) {
    let deficit = demand - avail;
    for (const cats of SHUT_ORDER) {
      if (deficit <= 0) break;
      for (const c of cats) {
        const g = groups[c];
        if (!g || g.demand <= 0 || deficit <= 0) continue;
        const cut = Math.min(g.demand, deficit);
        const k = 1 - cut / g.demand;
        for (const [, f] of g.fs) {
          f.active *= k;
          f.limit = 'energy';
        }
        deficit -= cut;
        demand -= cut;
        if (c === 'life' || c === 'bio') {
          event(s, 'blackout', `블랙아웃: ${c === 'life' ? '생명유지까지' : '농장까지'} 전력이 끊겼다(부족 ${Math.round(cut)})`, { data: { cut: Math.round(cut) } });
          if (c === 'life') s.op.droneIdle = Math.max(s.op.droneIdle, 0.1);
        }
      }
    }
  }
  const surplus = prod - demand;
  s.energyStored = Math.max(0, Math.min(prod * 0.2, s.energyStored + surplus));
  s.energy = { prod, use: demand, ...(laserUse > 0 ? { laser: laserUse } : {}) };
}

// ---------------------------------------------------------------- 유지보수

/** 유지보수 우선순위: 사슬 아래·생존 시설이 먼저 자재를 받는다 */
const UPKEEP_FIRST = ['n2col', 'icemine', 'mine', 'raremine', 'partsfab', 'chipfab', 'smelter', 'housing', 'greenhouse', 'hydro', 'openfarm', 'shipreactor', 'solar', 'spacesolar', 'fission', 'fusion', 'swarm', 'childcare', 'medical', 'fuelplant', 'fismine', 'ffuelplant', 'he3col'];

export function upkeepStep(s: SimState, net: Net): void {
  const control = new Set(s.bases.filter((b) => b.fac.control).map((b) => systemOf(s, b)));
  const elev = elevatorSystems(s);
  const items: { b: Base; f: Facility; a: number; p: number; c: number; pri: number }[] = [];
  for (const base of s.bases) {
    // 궤도 관제 센터(8-12)와 용암 동굴(탐사 발견) 같은 유지보수 모디파이어
    // 우주 엘리베이터(v0.16.2): 그 천체계 우주 거점 유지보수 −15%
    const ctl = ((base.env === 'E6' || base.env === 'E7') && control.has(systemOf(s, base)) ? 0.8 : 1) * (isSpaceBase(base) && elev.has(systemOf(s, base)) ? 0.85 : 1) * modMul(s, 'upkeep', base.body);
    for (const f of Object.values(base.fac)) {
      const u = upkeepOf(FAC[f.type], base);
      const i = UPKEEP_FIRST.indexOf(f.type);
      f.selfDebt = undefined;
      // 쉬는 몫은 유지비가 없다(10-3). 연구소처럼 upkeepIdle인 시설은 쉬어도 낸다
      const act = FAC[f.type].upkeepIdle ? 1 : f.active;
      items.push({ b: base, f, a: u.alloy * f.cap * act * ctl, p: u.parts * f.cap * act * ctl, c: u.chip * f.cap * act * ctl, pri: FAC[f.type].research ? 200 : i < 0 ? 100 : i });
    }
  }
  items.sort((x, y) => x.pri - y.pri);
  let alloy = s.stock.alloy;
  let chip = s.stock.chip;
  let parts = s.stock.parts;
  let shortN = 0;
  let worst = 1;
  // 일하지 않는 기계는 보관 상태라 유지비가 20%만 든다
  const crewD = s.sites.reduce((a, x) => a + x.crew.d, 0) + s.missions.reduce((a, m) => a + m.drones, 0);
  const workD = Math.min(s.drones, s.laborUse.drone + crewD);
  const workA = Math.min(s.androids, s.laborUse.android + s.sites.reduce((a, x) => a + x.crew.a, 0));
  const effD = workD + (s.drones - workD) * 0.2;
  const effA = workA + (s.androids - workA) * 0.2;
  const machineChip = effD * PARTS.droneChip + effA * OP.androidChip;
  const machineParts = effD * PARTS.droneParts;
  const machineBase = effD * 0.05 + effA * 0.2;
  let machinesDone = false;
  const doMachines = () => {
    machinesDone = true;
    const cr = machineChip > 0 ? Math.min(1, chip / machineChip) : 1;
    const pr = machineParts > 0 ? Math.min(1, parts / machineParts) : 1;
    const br = machineBase > 0 ? Math.min(1, s.stock.base / machineBase) : 1;
    const r = Math.min(cr, pr, br);
    chip -= machineChip * r;
    parts -= machineParts * r;
    take(s, net, s.bases[0]?.id ?? 'ship', 'chip', machineChip * r);
    take(s, net, s.bases[0]?.id ?? 'ship', 'parts', machineParts * r);
    take(s, net, s.bases[0]?.id ?? 'ship', 'base', machineBase * r);
    if (r < 1) s.op.droneIdle = Math.min(0.9, 1 - r);
    else s.op.droneIdle = Math.max(0, s.op.droneIdle - 0.2);
  };
  for (const it of items) {
    if (!machinesDone && it.pri >= 100) doMachines();
    const ga = Math.min(it.a, alloy);
    const gc = Math.min(it.c, chip);
    const gp = Math.min(it.p, parts);
    alloy -= ga;
    chip -= gc;
    parts -= gp;
    take(s, net, it.b.id, 'alloy', ga);
    take(s, net, it.b.id, 'chip', gc);
    take(s, net, it.b.id, 'parts', gp);
    // 자기 생산물(제련소의 합금, 부품 공장의 부품, 씨앗 팹의 첨단)이 모자란 몫은 자기 산출에서 낸다:
    // 비축이 0이어도 생산자가 유지보수 부족으로 멈추지 않는다(멈추면 영영 다시 만들 수 없는 잠김을 막는다)
    const own = FAC[it.f.type].outputs ?? {};
    const debt: Res = {};
    if (own.alloy && ga < it.a) debt.alloy = it.a - ga;
    if (own.parts && gp < it.p) debt.parts = it.p - gp;
    if (own.chip && gc < it.c) debt.chip = it.c - gc;
    if (Object.keys(debt).length) it.f.selfDebt = debt;
    const r = Math.min(it.a > 0 && !debt.alloy ? ga / it.a : 1, it.c > 0 && !debt.chip ? gc / it.c : 1, it.p > 0 && !debt.parts ? gp / it.p : 1);
    // v0.15.3: 유지보수 부족은 '가동 절반'으로 갑자기 떨어뜨리지 않고, 부족 비율의 절반을 목표로 마모가 서서히 쌓이고 풀린다
    const wt = 0.5 * (1 - r);
    it.f.wear = (it.f.wear ?? 0) + (wt - (it.f.wear ?? 0)) * 0.1;
    if (it.f.wear < 0.002) it.f.wear = 0;
    if (it.f.wear > 0) it.f.active *= 1 - it.f.wear;
    if (r < 0.999) {
      it.f.limit = 'upkeep';
      shortN++;
      worst = Math.min(worst, r);
    }
  }
  if (!machinesDone) doMachines();
  s.op.upkeepShort = shortN;
  if (shortN > 0 && s.m % 12 === 0) event(s, 'shortage', `유지보수 자재 부족: 시설 ${shortN}곳 가동 저하(최저 충족 ${Math.round(worst * 100)}%)`, { data: { n: shortN } });
}

// ---------------------------------------------------------------- 생산

export function productionStep(s: SimState, net: Net): void {
  const labInputMul = labInputMulOf(s);
  const byType = new Map<string, [Base, Facility][]>();
  for (const base of s.bases) for (const f of Object.values(base.fac)) {
    const arr = byType.get(f.type) ?? [];
    arr.push([base, f]);
    byType.set(f.type, arr);
  }
  for (const type of CHAIN_ORDER) {
    const list = byType.get(type);
    if (!list) continue;
    const d = FAC[type];
    for (const [base, f] of list) {
      let run = f.active;
      if (run <= 0 || f.cap <= 0) continue;
      if (type === 'hq') {
        // 거점 본부: 거주 인원분 식량(고정값, 설비 효율·사기 없음)
        give(s, net, base.id, 'food', hqHousing(s) * 100 * f.cap * run);
        continue;
      }
      const eff = facEff(s, base, type);
      const ex = extractCoef(s, base, d);
      // 사기 → 사람 몫 생산성(v0.11.1): 산출에만 곱한다(투입은 그대로)
      const mo = moraleOut(s, humanShare(f));
      if (d.drones) {
        const max = d.drones * f.cap * run * eff;
        run *= max > 0 ? Math.min(1, s.op.wantDrones / max) : 0;
      }
      if (d.androids) {
        const max = d.androids * f.cap * run * eff;
        run *= max > 0 ? Math.min(1, s.op.wantAndroids / max) : 0;
      }
      // 상한에 닿은 산출물만 만드는 시설은 쓰는 만큼만
      const outs = Object.entries(d.outputs ?? {}) as [ResId, number][];
      if (outs.length && outs.every(([r]) => s.stock[r] >= s.cap[r] * 0.999)) {
        const maxOut = outs[0][1] * f.cap * eff * ex;
        const want = s.lastFlow[outs[0][0]].use * 1.05;
        if (maxOut > 0) run = Math.min(run, want / maxOut);
        f.limit = 'cap';
      }
      // 투입. 연구소는 작은 정착지에서 투입을 줄인다(8-13)
      const ins = Object.entries(d.inputs ?? {}) as [ResId, number][];
      const inMul = d.research ? labInputMul : 1;
      let ratio = 1;
      for (const [r, v] of ins) {
        const need = (v * inMul * f.cap * run) / eff;
        if (need > 0) ratio = Math.min(ratio, s.stock[r] / need);
      }
      ratio = Math.max(0, Math.min(1, ratio));
      if (ratio < 0.999) f.limit = 'input';
      run *= ratio;
      for (const [r, v] of ins) take(s, net, base.id, r, (v * inMul * f.cap * run) / eff);
      for (const [r, v] of outs) {
        const amt = v * f.cap * run * eff * ex * mo;
        give(s, net, base.id, r, amt);
        // 자기 생산물로 낸 유지보수 몫을 이번 산출에서 뺀다(upkeepStep의 selfDebt)
        const owe = f.selfDebt?.[r] ?? 0;
        if (owe > 0) take(s, net, base.id, r, Math.min(owe, amt));
      }
      if (d.drones) {
        const n = d.drones * f.cap * run * eff;
        s.drones += n;
        s.op.wantDrones = Math.max(0, s.op.wantDrones - n);
      }
      if (d.androids) {
        const n = d.androids * f.cap * run * eff;
        s.androids += n;
        s.op.wantAndroids = Math.max(0, s.op.wantAndroids - n);
      }
      if (d.research) {
        const v = d.research * f.cap * run * eff * mo;
        s.research += v;
        s.researchMonth.lab += v;
      }
      f.active = run;
    }
  }
}

// ---------------------------------------------------------------- 사람의 소비와 거주

/** 거주지 종류에 따른 생활 보정(소비재 필요와 쾌적함 필요에 같이 쓴다): 환경 계수, 개척선 1.5, 거주 위성 1.0, 방사선대 표면 +0.5 */
export function liveWeight(s: SimState, b: Base): number {
  let live = ENV[b.env].live;
  if (b.kind === 'ship') live = 1.5;
  if (b.kind === 'habitat') live = 1.0;
  if (s.world.bodies[b.body]?.radiation && b.loc === 'surface') live += 0.5;
  // 우주 엘리베이터(v0.16.2): 그 천체계 우주 거점은 −0.1(자재·사람이 오가기 쉬워 생활이 편하다)
  if (isSpaceBase(b) && elevatorSystems(s).has(systemOf(s, b))) live -= 0.1;
  return live;
}

export function peopleConsumption(s: SimState, net: Net): void {
  const sp = popSplit(s);
  const thaw = thawingCount(s);
  // 거주 배정: 주거 정원(가동분)에 비례
  const houses = s.bases.map((b) => housingAt(s, b, true, 0.2));
  const totalH = houses.reduce((a, b) => a + b, 0);
  const people = sp.awake + thaw;
  s.bases.forEach((b, i) => (b.residents = totalH > 0 ? (people * houses[i]) / totalH : 0));
  // 쾌적 시설은 v0.11.2부터 거점이 아니라 정착지 전체의 '쾌적함'으로 사기에 작용한다(social.ts). 소비재 필요의 지역 감면은 없앴다
  let liveW = 0;
  for (const b of s.bases) liveW += liveWeight(s, b) * b.residents;
  const live = people > 0 ? liveW / people : 1;
  // 배급제 방침(5-8): 필요 자체를 줄인다. 부족률은 이 배급된 필요로 계산한다(결정 6 ①)
  const foodNeed = ((sp.adults + thaw) * 100 + sp.children * 70 + sp.elders * 90) * needMul(s, 'food');
  const goodsNeed = ((sp.adults + thaw) * 100 + sp.children * 70 + sp.elders * 120) * live * needMul(s, 'goods');
  const fGot = Math.min(foodNeed, s.stock.food);
  const gGot = Math.min(goodsNeed, s.stock.goods);
  // 거점별 소비(수송 계산용)
  for (const b of s.bases) {
    const share = people > 0 ? b.residents / people : 0;
    if (share <= 0) continue;
    take(s, net, b.id, 'food', fGot * share);
    take(s, net, b.id, 'goods', gGot * share);
  }
  const ccCap = capOf(s, 'childcare');
  s.shortage = {
    food: foodNeed > 0 ? 1 - fGot / foodNeed : 0,
    goods: goodsNeed > 0 ? 1 - gGot / goodsNeed : 0,
    housing: people > 0 ? Math.max(0, 1 - totalH / people) : 0,
    childcare: sp.children > 0 ? Math.max(0, 1 - ccCap / sp.children) : 0,
  };
  void gestating;
}

// ---------------------------------------------------------------- 수송(7-2)

/** 처리 용량(화물 질량/월): 질량 투사기 용량 1당, 우주 엘리베이터, 가속 발사대 */
export const MASSDRIVER_CAP = 10000;
export const ELEVATOR_CAP = 5000;
export const LAUNCHER_CAP = 100000;

export function transportStep(s: SimState, net: Net): void {
  const w = s.world;
  let prop = 0;
  let energy = 0;
  const byId = new Map(s.bases.map((b) => [b.id, b]));
  // 올림 장치(v0.15, 7-2·7-6·7-9): 천체별 처리 용량(화물 질량/월)과 질량 1당 에너지. 싼 것부터 쓴다.
  // 가속 발사대가 있는 천체는 질량 투사기를 세지 않는다
  const lift = new Map<string, { cap: number; e: number }[]>();
  const launch = new Set((s.proj?.done ?? []).filter((d) => d.kind === 'launcher').map((d) => d.body));
  for (const b of s.bases) {
    if (b.loc !== 'surface') continue;
    const arr = lift.get(b.body) ?? [];
    if (b.fac.massdriver && !launch.has(b.body)) arr.push({ cap: MASSDRIVER_CAP * b.fac.massdriver.cap, e: 1.1 });
    // 케이블 사고(v0.16.2)로 운용이 줄면 그만큼만 올린다
    if (b.fac.elevator) arr.push({ cap: ELEVATOR_CAP * (1 - (b.fac.elevator.outage?.frac ?? 0)), e: 23 });
    lift.set(b.body, arr);
  }
  for (const body of launch) (lift.get(body) ?? lift.set(body, []).get(body)!).push({ cap: LAUNCHER_CAP, e: 1.1 });
  for (const arr of lift.values()) arr.sort((a, b) => a.e - b.e);
  const liftNow: Record<string, number> = {};
  for (const r of RES_IDS) {
    const mass = RES_MASS[r];
    if (mass <= 0) continue;
    // 천체계별 1단계
    const sysPos: Record<string, { amt: number; u: number }> = {};
    const sysNeg: Record<string, { amt: number; d: number }> = {};
    const bySys = new Map<string, { id: string; n: number }[]>();
    for (const [id, v] of net) {
      const n = v[r];
      if (Math.abs(n) < 1e-9) continue;
      const b = byId.get(id);
      const sys = b ? systemOf(s, b) : w.homeSystem;
      const arr = bySys.get(sys) ?? [];
      arr.push({ id, n });
      bySys.set(sys, arr);
    }
    for (const [sys, arr] of bySys) {
      const pos = arr.filter((x) => x.n > 0);
      const neg = arr.filter((x) => x.n < 0);
      const P = pos.reduce((a, x) => a + x.n, 0);
      const N = -neg.reduce((a, x) => a + x.n, 0);
      const matched = Math.min(P, N);
      const costOf = (id: string, dir: 'u' | 'd') => {
        const b = byId.get(id);
        if (!b) return 0;
        let c = w.cost[locKey(b)]?.[dir] ?? 0;
        // 엘리베이터·질량 투사기·가속 발사대: 올림을 에너지로(처리 용량 안에서, 넘는 몫은 추진제)
        if (dir === 'u' && b.loc === 'surface') {
          const m = Math.abs(net.get(id)![r]) * mass;
          liftNow[id] = (liftNow[id] ?? 0) + m * c;
          const chans = lift.get(b.body) ?? [];
          let left = m;
          for (const ch of chans) {
            const t = Math.min(left, ch.cap);
            if (t <= 0) continue;
            ch.cap -= t;
            left -= t;
            energy += ch.e * t;
          }
          if (m > 0 && left < m) {
            const f = (m - left) / m;
            c = f * (w.cost[`orbit:${b.body}`]?.u ?? 0) + (1 - f) * c;
          }
        }
        return c;
      };
      let pu = 0, pd = 0, wu = 0, wd = 0;
      for (const x of pos) {
        const c = costOf(x.id, 'u');
        pu += x.n * c;
        wu += x.n;
      }
      for (const x of neg) {
        const c = costOf(x.id, 'd');
        pd += -x.n * c;
        wd += -x.n;
      }
      const avgU = wu > 0 ? pu / wu : 0;
      const avgD = wd > 0 ? pd / wd : 0;
      prop += matched * (avgU + avgD) * mass;
      if (P > N) sysPos[sys] = { amt: P - N, u: avgU };
      else if (N > P) sysNeg[sys] = { amt: N - P, d: avgD };
    }
    // 2단계: 천체계 사이(모자라면 항성계 허브의 비축에서)
    let supply = Object.values(sysPos).reduce((a, x) => a + x.amt, 0);
    for (const [sys, need] of Object.entries(sysNeg)) {
      const t = w.transfer[sys] ?? 0;
      const fromOthers = Math.min(supply, need.amt);
      supply -= fromOthers;
      const fromStock = need.amt - fromOthers;
      prop += need.amt * (t + need.d) * mass;
      if (fromOthers > 0) {
        const src = Object.entries(sysPos)[0];
        if (src) prop += fromOthers * (src[1].u + (w.transfer[src[0]] ?? 0)) * mass;
      }
      void fromStock;
    }
  }
  const have = s.stock.prop;
  const used = Math.min(have, prop);
  s.stock.prop -= used;
  s.flow.prop.use += used;
  s.transport = { prop, short: prop > 0 ? 1 - used / prop : 0, net: netRecord(net, byId) };
  s.op.transportPenalty = s.transport.short;
  // 지표 거점별 올림 추진제(장치가 없을 때의 값)의 12개월 평균(질량 투사기 짓는 조건, 7-9)
  const lp = (s.op.liftProp ??= {});
  for (const b of s.bases) if (b.loc === 'surface') lp[b.id] = (lp[b.id] ?? 0) * (11 / 12) + (liftNow[b.id] ?? 0) / 12;
  s.energy.use += energy;
  if (s.transport.short > 0.05 && s.m % 6 === 0) event(s, 'shortage', `수송 부족: 추진제가 ${Math.round(s.transport.short * 100)}% 모자라 거점 사이 운송이 늦어진다`);
}

// ---------------------------------------------------------------- 비축 상한(4-6)

export function capStep(s: SimState, before: Record<ResId, number>): void {
  const maxProd = resZero();
  for (const base of s.bases) for (const f of Object.values(base.fac)) {
    const d = FAC[f.type];
    const eff = facEff(s, base, f.type);
    for (const [r, v] of Object.entries(d.outputs ?? {})) maxProd[r as ResId] += v * f.cap * eff * extractCoef(s, base, d);
  }
  const sp = popSplit(s);
  const foodDemand = (sp.adults + thawingCount(s)) * 100 + sp.children * 70 + sp.elders * 90;
  for (const r of RES_IDS) {
    const cap = r === 'food' ? Math.max(foodDemand * 36, s.baseCap.food) : Math.max(s.baseCap[r], maxProd[r] * 6);
    s.cap[r] = cap;
    if (s.stock[r] > cap) s.stock[r] = Math.min(s.stock[r], Math.max(cap, before[r]));
    if (s.stock[r] < 0) s.stock[r] = 0;
  }
}

/**
 * 화면용 기록(v0.13): 거점별 이번 달 순수지(생산 − 소비, 공사 자재 포함). 3D 수송 화살표와 수송 상위 경로를 이것으로 그린다.
 * 계산에는 쓰지 않는다. 0.5 미만은 버리고 소수 한 자리로 둔다.
 */
function netRecord(net: Net, byId: Map<string, Base>): Record<string, Partial<Record<ResId, number>>> {
  const out: Record<string, Partial<Record<ResId, number>>> = {};
  for (const [id, v] of net) {
    if (!byId.has(id)) continue;
    let row: Partial<Record<ResId, number>> | undefined;
    for (const r of RES_IDS) {
      const n = v[r];
      if (Math.abs(n) < 0.5) continue;
      (row ??= {})[r] = Math.round(n * 10) / 10;
    }
    if (row) out[id] = row;
  }
  return out;
}

export function newNet(): Net {
  return new Map();
}
