// 건설 site(9장)와 탐사 미션(12-4).

import { BASES, ENV, FAC, RESEARCH, RES_IDS, RES_NAME, type BaseKind, type Res, type ResId } from './data';
import {
  addMod, buildCost, splitElec, buildLabor, buildMonths, event, facName, fmt, spaceFree,
} from './model';
import { addResearch } from './research';
import { OP } from './tuning';
import { between, rng } from './rng';
import type { Base, Loc, Site, SimState } from './types';
import { EXPLORE_TIER_MULT } from './data';
import { travelDv, travelMonths, k } from './world';
import { riskMul } from './story/directive';
import { lifeFound, moraleOut } from './social';

const empty = (): Site['crew'] => ({ h: 0, d: 0, a: 0 });

function siteBase(s: SimState, st: Site): Base | undefined {
  return s.bases.find((b) => b.id === st.base);
}

// ---------------------------------------------------------------- 만들기

/**
 * 자기 생산물 잠김 막기(v0.11): 어떤 자원을 만드는 시설을 지을 때 그 자원이 모자라고, 그 자원을 만드는 시설이 하나도 없으면
 * 그 몫을 아래 사슬의 자원으로 대신 낸다(수작업·저급 대체품, 기간 1.5배). 예: 부품 공장이 모두 부서지고 부품도 없으면
 * 부품 몫을 기반 광물·합금으로 내고 새 부품 공장을 짓는다. 기반 광물은 시작 비축과 광산·플라즈마 정련소가 있다.
 */
const SUBST: Partial<Record<ResId, Res>> = { alloy: { base: 2 }, parts: { base: 1, alloy: 0.5 }, chip: { parts: 4 } };
export const BOOT_MONTHS = 1.5;

/** 남은 몫을 기반 물자로 바꾼 양(첨단 → 부품 4 → 기반 1 + 합금 0.5 → 기반 2) */
const BASE_EQ: Partial<Record<ResId, number>> = { alloy: 2, parts: 2, chip: 8 };

function emergencySubst(s: SimState, st: Site): void {
  let add = 0;
  const swapped: string[] = [];
  for (const r of ['alloy', 'parts', 'chip'] as ResId[]) {
    const rem = (st.need[r] ?? 0) - (st.got[r] ?? 0);
    if (rem <= 1e-6 || s.stock[r] >= rem) continue;
    st.need[r] = st.got[r] ?? 0;
    add += rem * (BASE_EQ[r] ?? 0);
    swapped.push(RES_NAME[r]);
  }
  if (!add) return;
  st.need.base = (st.need.base ?? 0) + add;
  st.emergency = true;
  st.monthsLeft *= BOOT_MONTHS;
  st.monthsTotal = (st.monthsTotal ?? st.monthsLeft) * BOOT_MONTHS;
  s.decisions.push({ m: s.m, what: `비상 대체 자재: ${st.fac ? FAC[st.fac].name : ''} 공사의 ${swapped.join('·')} 몫을 기반 물자 ${Math.round(add)}로`, why: '정전 중 자재가 바닥나 발전소를 지을 수 없다' });
}

function hasProducer(s: SimState, r: ResId): boolean {
  for (const b of s.bases) for (const f of Object.values(b.fac)) if (f.cap >= 0.5 && FAC[f.type].outputs?.[r]) return true;
  return s.sites.some((x) => x.fac && FAC[x.fac]?.outputs?.[r]);
}

export function siteCost(s: SimState, fac: string, base: { env: Base['env'] }, n: number): { need: Res; boot: ResId[] } {
  const def = FAC[fac];
  const need = buildCost(def, base, n);
  const boot: ResId[] = [];
  for (const r of Object.keys(def.outputs ?? {}) as ResId[]) {
    const sub = SUBST[r];
    const amt = need[r] ?? 0;
    // v0.15.3: 생산자가 있어도 생산이 사용보다 적으면 켠다(부품 공장 일부가 남아 대체가 막히던 교착)
    if (!sub || amt <= 0 || s.stock[r] >= amt || (hasProducer(s, r) && s.lastFlow[r].prod >= s.lastFlow[r].use)) continue;
    need[r] = 0;
    for (const [k, v] of Object.entries(sub) as [ResId, number][]) need[k] = (need[k] ?? 0) + amt * v;
    boot.push(r);
  }
  return { need, boot };
}

export function startBuild(s: SimState, base: Base, fac: string, n: number, reason: string): Site | undefined {
  const def = FAC[fac];
  if (!def || n <= 0) return undefined;
  // 꾸러미가 있으면 꾸러미 몫만 한 공사로 짓는다(v0.14). 섞으면 꾸러미 아닌 몫의 자재(합금 등)가
  // 바닥났을 때 꾸러미까지 모으기 단계에 갇힌다(제련소 꾸러미가 합금을 기다리는 잠김)
  if ((s.kits[fac] ?? 0) >= 1) n = Math.min(n, s.kits[fac]);
  if (spaceFree(s, base) < def.space * n - 1e-6) return undefined;
  const { need, boot } = siteCost(s, fac, base, n);
  if (boot.length) reason = `${reason} (자기 생산물 없음: ${boot.map((r) => RES_NAME[r]).join('·')} 몫을 대체 자재로, 기간 ×${BOOT_MONTHS})`;
  const got: Res = {};
  const kit = Math.min(n, s.kits[fac] ?? 0);
  if (kit > 0) {
    s.kits[fac] -= kit;
    for (const r of Object.keys(need) as ResId[]) got[r] = ((need[r] ?? 0) * kit) / n;
  }
  const st: Site = {
    id: `s${s.nextId++}`, kind: 'build', base: base.id, fac, cap: n, need, got, phase: 'gather', travelLeft: 0,
    monthsTotal: buildMonths(def.months * (boot.length ? BOOT_MONTHS : 1), base.env), monthsLeft: buildMonths(def.months * (boot.length ? BOOT_MONTHS : 1), base.env),
    labor: buildLabor(def.cost) * n, laborGot: 0, crew: empty(), reason: kit > 0 ? `${reason}(꾸러미 ${kit})` : reason, startM: s.m,
    kit: kit > 0 ? kit : undefined, pri: kit > 0 ? 3 : undefined,
  };
  s.sites.push(st);
  return st;
}

/** 복구(v0.15.3, v0.15.4 비용 70%): 건설비의 OP.repairCost(70%), 기간·일손 절반. 부품·첨단 몫은 기반 광물·합금으로(잔해 회수와 수작업 수리) */
export const REPAIR = { time: 0.5 };
export function startRepair(s: SimState, base: Base, fac: string, n: number): Site | undefined {
  const def = FAC[fac];
  if (!def || n <= 0) return undefined;
  const full = buildCost(def, base, n);
  const need: Res = {};
  const add = (r: ResId, v: number) => (need[r] = (need[r] ?? 0) + v);
  for (const [r, v] of Object.entries(full) as [ResId, number][]) {
    const a = v * OP.repairCost;
    if (r === 'parts') { add('base', a); add('alloy', a * 0.5); }
    else if (r === 'chip') { add('base', a * 4); add('alloy', a * 2); }
    else add(r, a);
  }
  const months = buildMonths(def.months * REPAIR.time, base.env);
  const st: Site = {
    id: `s${s.nextId++}`, kind: 'build', base: base.id, fac, cap: n, need, got: {}, phase: 'gather', travelLeft: 0, monthsTotal: months, monthsLeft: months,
    labor: buildLabor(def.cost) * n * REPAIR.time, laborGot: 0, crew: empty(), reason: '재해로 파손된 용량 복구', startM: s.m, pri: 3, repair: true,
  };
  s.sites.push(st);
  return st;
}

export function baseEnvFor(s: SimState, body: string, loc: Loc, kind: BaseKind) {
  if (loc === 'star') return 'E7' as const;
  const b = s.world.bodies[body];
  if (kind === 'floatbase') return 'E8' as const;
  if (loc === 'orbit') return b && (b.type === 'belt' || b.type.startsWith('ast')) ? ('E7' as const) : ('E6' as const);
  return b?.env ?? 'E5';
}

export function startNewBase(
  s: SimState, body: string, loc: Loc, kind: BaseKind, reason: string, crewPool: { h: number; d: number; a: number },
): Site | undefined {
  const def = BASES[kind];
  const env = baseEnvFor(s, body, loc, kind);
  const need = buildCost(def, { env }, 1);
  const got: Res = {};
  const surfaceKind = (k: BaseKind) => k === 'settlement' || k === 'outpost';
  let ki = s.kitBases.indexOf(kind);
  if (ki < 0 && loc === 'surface' && surfaceKind(kind)) ki = s.kitBases.findIndex(surfaceKind);
  const useKit = ki >= 0 && (loc === 'surface' ? body === s.world.home : true);
  let kitSpace = 0;
  if (useKit) {
    s.kitBases.splice(ki, 1);
    Object.assign(got, need);
    // 꾸러미 거점은 꾸러미 시설이 들어갈 가압 모듈을 함께 싣고 온다(첫 지표 거점이 받는다)
    if (loc === 'surface' && !s.bases.some((b) => b.loc === 'surface') && !s.sites.some((x) => x.kind === 'newbase' && x.loc === 'surface')) {
      kitSpace = Object.entries(s.kits).filter(([f]) => FAC[f].where !== 'space').reduce((a, [f, n]) => a + FAC[f].space * n, 0) * 1.2;
    }
  }
  const labor = buildLabor(def.cost);
  // 인력: 드론 → 안드로이드 → 인간(감독 몫으로 인간 최소 1)
  const crew = empty();
  let rem = labor;
  crew.d = Math.min(crewPool.d, rem / 4);
  rem -= crew.d * 4;
  crew.a = Math.min(crewPool.a, rem / 4);
  rem -= crew.a * 4;
  crew.h = Math.min(crewPool.h, Math.max(rem, crew.d > 0 ? Math.ceil(crew.d / s.world.era.droneSpan) : 0));
  rem -= crew.h;
  if (rem > labor * 0.5) return undefined;
  const from = s.world.home;
  const travel = loc === 'star' ? 6 : body === from ? 1 : travelMonths(s.world, from, body);
  // 인력 이동 추진제(9-2): 1명당 화물 2, 기계 1기당 0.5
  const massMove = crew.h * 2 + (crew.d + crew.a) * 0.5;
  const dv = body === from ? (s.world.bodies[body]?.dv[1] ?? 1) : travelDv(s.world, from, body) + (loc === 'surface' ? s.world.bodies[body]?.dv[1] ?? 0 : 0);
  const propCost = massMove * k(dv, s.world.era.ve[1]);
  if (s.stock.prop < propCost) return undefined;
  s.stock.prop -= propCost;
  s.flow.prop.use += propCost;
  const st: Site = {
    id: `s${s.nextId++}`, kind: 'newbase', body, loc, baseKind: kind, cap: 1, need, got, phase: 'travel', travelLeft: travel,
    monthsTotal: buildMonths(def.months, env), monthsLeft: buildMonths(def.months, env), labor, laborGot: 0, crew,
    reason: useKit ? `${reason}(꾸러미)` : reason, startM: s.m, kitSpace,
  };
  s.sites.push(st);
  return st;
}

export function startSpace(s: SimState, base: Base, add: number, reason: string): Site | undefined {
  const room = base.maxSpace - base.space;
  // 공간 확장 site 하나의 최대 크기(OP.spaceMax). 큰 거점이 한 번에 크게 넓히려다 건설 관리력을 못 채워 멈추고,
  // 거점당 하나뿐인 공간 site 자리를 막아 농장 재건까지 막던 교착을 끊는다. 더 필요하면 다음 site로 넓힌다
  let amt = Math.min(add, room, OP.spaceMax);
  if (base.loc === 'surface') {
    const body = s.world.bodies[base.body];
    const used = s.bases.filter((b) => b.body === base.body && b.loc === 'surface').reduce((a, b) => a + b.space, 0);
    amt = Math.min(amt, (body?.space ?? 0) - used);
  }
  if (amt < 100 || base.kind === 'ship' || base.kind === 'swarm') return undefined;
  const [eb, ea, ec] = ENV[base.env].expand;
  const u = amt / 100;
  // 확장비의 세 번째 열도 전자 부품(c)이다. 우주 거점은 첨단을 더 쓴다(PARTS)
  const el = splitElec(ec, false, base.env);
  const need: Res = { base: eb * u, alloy: ea * u, parts: (el.parts / ENV[base.env].chip) * u, chip: (el.chip / ENV[base.env].chip) * u };
  const st: Site = {
    id: `s${s.nextId++}`, kind: 'space', base: base.id, cap: amt, need, got: {}, phase: 'gather', travelLeft: 0,
    monthsTotal: 3, monthsLeft: 3, labor: Math.max(2, Math.round(u * 2)), laborGot: 0, crew: empty(), reason, startM: s.m,
  };
  s.sites.push(st);
  return st;
}

export function startRelocate(s: SimState, from: Base, to: Base, fac: string, n: number, reason: string): Site | undefined {
  const f = from.fac[fac];
  const def = FAC[fac];
  if (!f || f.cap < n || spaceFree(s, to) < def.space * n) return undefined;
  f.cap -= n;
  if (f.cap <= 1e-9) delete from.fac[fac];
  const full = buildCost(def, to, n);
  const need: Res = {};
  for (const r of Object.keys(full) as ResId[]) need[r] = (full[r] ?? 0) * 0.2;
  const months = 1 + travelMonths(s.world, from.body, to.body) + Math.ceil(def.months / 2);
  const st: Site = {
    id: `s${s.nextId++}`, kind: 'relocate', base: to.id, from: from.id, fac, cap: n, need, got: {}, phase: 'gather', travelLeft: 0,
    monthsTotal: months, monthsLeft: months, labor: Math.max(2, Math.round(buildLabor(def.cost) * n * 0.5)), laborGot: 0, crew: empty(), reason, startM: s.m,
  };
  s.sites.push(st);
  return st;
}

// ---------------------------------------------------------------- 진행

let baseCounter = 0;
const KIND_NAME: Record<BaseKind, string> = {
  settlement: '정착지', outpost: '기지', station: '정거장', deepbase: '우주 기지', floatbase: '부유 기지', habitat: '회전 거주구', megahab: '거대 거주구', swarm: '스웜', ship: '개척선',
};

export function sitesStep(s: SimState, take: (r: ResId, amt: number, baseId: string) => void): void {
  const done: Site[] = [];
  const reserve: Partial<Record<ResId, number>> = {};
  for (const r of RES_IDS) reserve[r] = s.lastFlow[r].use * (r === 'alloy' || r === 'chip' || r === 'parts' || r === 'base' || r === 'food' || r === 'goods' || r === 'vol' || r === 'n2' ? 3 : 1);
  // 위기를 푸는 공사(v0.11.2): 모자란 자원을 만드는 시설의 공사는 위기에도 자재를 모으고, 비축 예비분의 70%까지 쓴다.
  // 없으면 '위기 → 일반 공사 자재 모으기 중지 → 모자란 자원(질소·부품)을 만들 시설을 못 지음 → 위기'의 잠김이 생긴다(2090-6 시드의 80년 기근)
  const scarce = new Set<string>(RES_IDS.filter((r) => s.lastFlow[r].use > 0 && s.stock[r] < (reserve[r] ?? 0)));
  if (s.shortage.food > 0) scarce.add('food');
  const relieves = (st: Site) => {
    const d = st.fac ? FAC[st.fac] : undefined;
    if (!d) return false;
    if (s.op.energyCut > 0 && d.cat === 'energy') return true;
    return Object.keys(d.outputs ?? {}).some((r) => scarce.has(r));
  };
  for (const st of [...s.sites].sort((a, b) => (b.pri ?? 1) - (a.pri ?? 1) || a.startM - b.startM)) {
    if (st.phase === 'travel') {
      st.travelLeft -= 1;
      if (st.travelLeft <= 0) st.phase = 'gather';
      continue;
    }
    if (st.phase === 'gather') {
      // 위기에는 긴급 site와 위기를 푸는 공사만 자재를 모은다
      const relief = relieves(st);
      if (s.op.crisis && (st.pri ?? 1) < 3 && !relief) {
        st.stallM = (st.stallM ?? 0) + 1;
        continue;
      }
      // 정전 중 발전소 공사의 비상 대체 자재(v0.11.3): 합금·부품·첨단이 바닥나 모을 수 없으면 그 몫을 기반 물자로 바꾸고 기간을 늘린다.
      // 없으면 '정전 → 산업 정지 → 자재 0 → 발전소를 못 지음 → 정전'의 잠김(2070-6 시드 전멸)
      if (s.op.energyCut > 0 && st.fac && FAC[st.fac].energyOut && !st.emergency) emergencySubst(s, st);
      let complete = true;
      let got = 0;
      for (const r of Object.keys(st.need) as ResId[]) {
        const rem = (st.need[r] ?? 0) - (st.got[r] ?? 0);
        if (rem <= 1e-6) continue;
        const avail = Math.max(0, s.stock[r] - (reserve[r] ?? 0) * (relief ? 0.3 : 1));
        const t = Math.min(rem, avail);
        if (t > 0) {
          take(r, t, st.base ?? 'ship');
          st.got[r] = (st.got[r] ?? 0) + t;
          got += t;
        }
        if (rem - t > 1e-6) complete = false;
      }
      // 자재를 하나도 못 모은 달도 멈춘 달로 센다(모으기 단계에서 영영 멈춘 공사도 취소되게)
      st.stallM = got > 0 ? 0 : (st.stallM ?? 0) + 1;
      if (complete) {
        st.phase = 'build';
        st.stallM = 0;
      }
      continue;
    }
    // 건설
    const prog = st.kind === 'newbase' ? 1 : st.laborGot * moraleOut(s, st.hShare ?? 0);
    st.monthsLeft -= prog;
    if (st.monthsLeft <= 1e-6) done.push(st);
    // 교착 풀기(v0.11): 일손을 거의 못 받은 달을 센다
    st.stallM = st.kind !== 'newbase' && st.laborGot < 0.05 ? (st.stallM ?? 0) + 1 : 0;
  }
  for (const st of done) complete(s, st);
  s.sites = s.sites.filter((x) => !done.includes(x));
  // 생존이 걸리지 않은 공사가 24개월 동안 일손을 거의 못 받았으면 취소하고 자재 80%를 돌려받는다(꾸러미는 꾸러미로).
  // '새 공사를 열지 않기'(공사 교착 방지)만으로는 이미 쌓인 공사가 풀리지 않아, 자재가 묶인 채 10년 넘게 멈춘 판이 있었다
  // 이전 공사는 취소하지 않는다(v0.11.4: 옮기던 시설이 통째로 사라졌다 — 2050-5 시드에서 인공자궁 4대를 잃어 400년 동안 150명에 머묾)
  const stale = s.sites.filter((x) => (x.stallM ?? 0) >= STALL_CANCEL_M && (x.pri ?? 1) < 3 && x.kind !== 'relocate' && !x.pledge);
  for (const st of stale) {
    (s.siteCancelled ??= []).push(st.id);
    for (const r of Object.keys(st.got) as ResId[]) {
      const back = (st.got[r] ?? 0) * (st.kit ? 0 : 0.8);
      s.stock[r] += back;
    }
    if (st.kit && st.fac) s.kits[st.fac] = (s.kits[st.fac] ?? 0) + st.kit;
  }
  if (stale.length) {
    s.sites = s.sites.filter((x) => !stale.includes(x));
    s.decisions.push({ m: s.m, what: `멈춘 공사 ${stale.length}곳 취소(자재 80% 회수)`, why: `${STALL_CANCEL_M}개월 동안 일손이나 자재를 거의 못 받음: ${stale.map((x) => (x.fac ? facName(x.fac) : x.kind)).join(', ')}` });
  }
  // 시운전 남은 달
  for (const b of s.bases) for (const f of Object.values(b.fac)) if (f.commission) f.commission -= 1;
}

/** 일손 없이 멈춘 공사를 취소하기까지의 개월 수 */
const STALL_CANCEL_M = 24;

function complete(s: SimState, st: Site): void {
  if (st.kind === 'build' || st.kind === 'relocate') {
    const base = siteBase(s, st);
    if (!base || !st.fac) return;
    const def = FAC[st.fac];
    const f = (base.fac[st.fac] ??= { type: st.fac, cap: 0, active: 1, labor: { h: 0, d: 0, a: 0, ai: 0 } });
    f.cap += st.cap;
    if (st.repair) {
      f.broken = Math.max(0, (f.broken ?? 0) - st.cap);
      event(s, 'complete', `${base.name}: ${facName(st.fac)} +${fmtCap(st.cap)} 복구`, { ref: base.id, data: { fac: st.fac, cap: st.cap } });
      return;
    }
    if (def.commission) f.commission = 3;
    if (st.kind === 'relocate') event(s, 'relocate', `${facName(st.fac)} 이전 완료: ${base.name}`, { ref: base.id });
    else event(s, 'complete', `${base.name}: ${facName(st.fac)} +${fmtCap(st.cap)} 완공`, { ref: base.id, data: { fac: st.fac, cap: st.cap } });
    return;
  }
  if (st.kind === 'space') {
    const base = siteBase(s, st);
    if (!base) return;
    base.space += st.cap;
    // 가압: 공간 100당 질소 3(있는 만큼. 모자라면 나중에 채운다고 본다)
    const n2 = Math.min(s.stock.n2, (st.cap / 100) * 3);
    s.stock.n2 -= n2;
    s.flow.n2.use += n2;
    event(s, 'complete', `${base.name}: 공간 +${Math.round(st.cap)}`, { ref: base.id });
    return;
  }
  if (st.kind === 'newbase' && st.body && st.loc && st.baseKind) {
    const def = BASES[st.baseKind];
    const body = s.world.bodies[st.body];
    const env = baseEnvFor(s, st.body, st.loc, st.baseKind);
    baseCounter++;
    const same = s.bases.filter((b) => b.body === st.body && b.kind === st.baseKind).length + 1;
    const name = st.loc === 'star' ? '스웜' : `${body?.name ?? st.body} ${KIND_NAME[st.baseKind]}${same > 1 ? `-${same}` : ''}`;
    const base: Base = {
      id: `b${s.nextId++}`, name, kind: st.baseKind, body: st.body, loc: st.loc, env,
      space: def.space + (st.kitSpace ?? 0), maxSpace: def.maxSpace === 'body' ? body?.space ?? def.space : def.maxSpace, fac: {}, residents: 0,
      gravity: st.baseKind === 'habitat' ? 1 : st.loc === 'surface' ? body?.gravity ?? 0 : 0, createdM: s.m,
    };
    const hq = addHQ(base);
    s.bases.push(base);
    event(s, 'newbase', `새 거점: ${name}(${def.name})${hq ? ' — 거점 본부가 함께 섰다' : ''}`, { ref: base.id });
    if (st.intent) {
      const nx = startBuild(s, base, st.intent.fac, st.intent.n, `새 거점의 첫 시설(${facName(st.intent.fac)})`);
      if (nx) nx.pri = Math.max(nx.pri ?? 1, st.intent.pri ?? 2);
    }
  }
}

/** 거점 본부의 공간(용량 1) */
export const HQ_SPACE = 100;

/** 거점 본부(6-3, v0.14)를 둘 거점: 개척선·스웜 빼고 모두 */
export const hasHQSlot = (b: Base) => b.kind !== 'ship' && b.kind !== 'swarm';

/** 새 거점에 본부를 넣는다. 본부 공간만큼 거점 처음 공간을 늘린다(꾸러미 거점과 같은 방식) */
export function addHQ(base: Base): boolean {
  if (!hasHQSlot(base) || base.fac.hq) return false;
  base.fac.hq = { type: 'hq', cap: 1, active: 1, labor: { h: 0, d: 0, a: 0, ai: 0 } };
  base.space += HQ_SPACE;
  if (typeof base.maxSpace === 'number' && base.maxSpace < base.space) base.maxSpace = base.space;
  return true;
}

/** 옛 판(이어서 하기): 본부가 없는 거점에 소급해 붙인다(v0.14 결정) */
export function ensureHQ(s: SimState): void {
  for (const b of s.bases) addHQ(b);
}

const fmtCap = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));

// ---------------------------------------------------------------- 탐사 미션(12-4)

/**
 * 탐사선 비용(v0.14.1): 개척선에 싣고 온 탐사선(2050 2척, 2070·2090 3척)을 먼저 쓰고, 다 쓰면 만든다.
 * 만드는 값은 합금 300 · 부품 600 · 첨단 100(v0.14까지 100 · 300 · 50: 2070에서 생산 한 달치도 안 되어 공짜에 가까웠다)
 */
export const PROBE_COST = { alloy: 300, parts: 600, chip: 100 };
export function probeCost(s: SimState): { alloy: number; parts: number; chip: number } {
  return (s.probes ?? 0) > 0 ? { alloy: 0, parts: 0, chip: 0 } : PROBE_COST;
}
/** 탐사선을 지금 보낼 수 있나(자재는 비용 + 절반의 예비) */
export function probeAffordable(s: SimState): boolean {
  const c = probeCost(s);
  return s.stock.alloy >= c.alloy * 1.5 && s.stock.parts >= c.parts * 1.5 && s.stock.chip >= c.chip * 1.5;
}

export function startExplore(s: SimState, body: string, reason: string): boolean {
  const b = s.world.bodies[body];
  if (!b || s.explored[body] || s.missions.some((m) => m.body === body)) return false;
  const drones = b.type.startsWith('ast') ? 5 : b.parent ? 10 : 20;
  const free = s.drones - s.missions.reduce((a, m) => a + m.drones, 0) - s.sites.reduce((a, x) => a + x.crew.d, 0);
  if (free < drones + 10) return false;
  const need = probeCost(s);
  const dv = travelDv(s.world, s.world.home, body) + (b.giant ? 0 : b.dv[1]);
  const prop = (10 + 0.5 * drones) * k(dv, s.world.era.ve[1]);
  if (!probeAffordable(s) || s.stock.prop < prop) return false;
  if ((s.probes ?? 0) > 0) s.probes = (s.probes ?? 0) - 1;
  s.stock.alloy -= need.alloy;
  s.stock.parts -= need.parts;
  s.flow.parts.use += need.parts;
  s.stock.chip -= need.chip;
  s.stock.prop -= prop;
  s.flow.alloy.use += need.alloy;
  s.flow.chip.use += need.chip;
  s.flow.prop.use += prop;
  const base = b.type.startsWith('ast') ? 2 : b.giant ? 3 : b.parent ? 4 : 6;
  const survey = Math.max(1, Math.round(base * EXPLORE_TIER_MULT[s.tech.level - 1]));
  s.missions.push({ id: `x${s.nextId++}`, kind: 'explore', body, drones, phase: 'build', left: 2, surveyMonths: survey, startM: s.m, note: [reason] });
  return true;
}

export function missionsStep(s: SimState): void {
  const fin: string[] = [];
  for (const ms of s.missions) {
    ms.left -= 1;
    if (ms.left > 0) continue;
    if (ms.phase === 'build') {
      ms.phase = 'travel';
      ms.left = travelMonths(s.world, s.world.home, ms.body);
      continue;
    }
    if (ms.phase === 'travel') {
      ms.phase = 'survey';
      ms.left = ms.surveyMonths;
      // 조사 중 사건
      const r = rng(s.seed, '탐사', ms.id);
      const x = r();
      const name = s.world.bodies[ms.body]?.name ?? ms.body;
      if (x < 0.15) {
        const ext = Math.max(1, Math.round(ms.left * between(r, 0.3, 0.8)));
        ms.left += ext;
        event(s, 'explore', `${name} 탐사: ${r() < 0.5 ? '지하 구조가 예상보다 복잡하다' : '대기와 먼지가 궤도 측정을 방해한다'} — 조사 ${ext}개월 연장`, { ref: ms.body });
      } else if (x < 0.25) {
        ms.left = Math.max(1, Math.round(ms.left * 0.7));
        event(s, 'explore', `${name} 탐사: 지표가 드러난 지형이라 조사가 빨라졌다`, { ref: ms.body });
      } else if (x < 0.25 + 0.05 * riskMul(s, 'exploreLoss')) {
        // 드론 손실 5%(안전 강화 방침이면 줄어든다, 5-5)
        const lost = Math.round(ms.drones * between(r, 0.1, 0.3));
        ms.drones -= lost;
        s.drones -= lost;
        event(s, 'explore', `${name} 탐사: 드론 ${lost}대를 잃었다`, { ref: ms.body });
      }
      continue;
    }
    // 조사 완료
    s.explored[ms.body] = true;
    fin.push(ms.id);
    discover(s, ms.body);
  }
  s.missions = s.missions.filter((m) => !fin.includes(m.id));
}

function discover(s: SimState, body: string): void {
  const b = s.world.bodies[body];
  if (!b) return;
  const r = rng(s.seed, '발견', body);
  const found: string[] = [];
  // 탐사 완료 연구(8-13): 기본 20~60 × 시대 e, 발견마다 추가
  const F = RESEARCH.discoveryFind;
  let rp = between(r, RESEARCH.discoveryBase[0], RESEARCH.discoveryBase[1]) * s.world.era.e;
  const keys = (['base', 'vol', 'rare', 'fis', 'n2'] as const).filter((k2) => b.grades[k2] !== '-');
  // 카드 '자원·환경이 관측보다 좋음'(v0.14): 특이 광상 확률 ×2
  if (r() < 0.1 * (s.start?.depositMul ?? 1) && keys.length) {
    const kk = keys[Math.floor(r() * keys.length)];
    const order = ['-', 'E', 'D', 'C', 'B', 'A', 'S'] as const;
    const i = Math.min(6, order.indexOf(b.grades[kk]) + 1);
    b.grades[kk] = order[i];
    found.push(`특이 광상(${RES_NAME[kk]} ${order[i]}등급으로)`);
    rp += F.deposit;
  }
  if (!b.giant && b.au < s.world.snow && r() < 0.08) {
    b.grades.vol = (['-', 'E', 'D', 'C', 'B', 'A', 'S'] as const)[Math.min(6, ['-', 'E', 'D', 'C', 'B', 'A', 'S'].indexOf(b.grades.vol) + 1)];
    found.push('지하 얼음');
    rp += F.ice;
  }
  if (!b.giant && !b.type.startsWith('ice') && r() < 0.05) {
    addMod(s, { source: 'discovery', target: { kind: 'upkeep', facility: body }, op: 'mul', value: 0.7, duration: 'permanent', label: `${b.name} 용암 동굴` });
    found.push('용암 동굴');
    rp += F.lava;
  }
  if (r() < 0.05) {
    b.tectonic = Math.max(0.05, b.tectonic * 2);
    found.push('지각 불안정');
    rp += F.tectonic;
  }
  if (b.type === 'icemoonIn' && r() < 0.03) {
    b.microbes = true;
    found.push('얼음 아래 바다의 생명 흔적');
    lifeFound(s, b.name);
    rp += F.life;
  }
  addResearch(s, rp, 'discovery');
  event(s, found.length ? 'discovery' : 'explore', `${b.name} 탐사 완료${found.length ? ` — 발견: ${found.join(', ')}` : ''} · 연구 +${fmt(rp)}`, { ref: body });
}

export function clearCounters() {
  baseCounter = 0;
}
