// 자동 운영자(10장): 규칙(해동·출생·재배치·관리력) + 유틸리티 점수(건설·탐사·도약).
// 모든 결정은 이유와 추적(trace)을 남긴다(14-3).

import { BASES, ENV, FAC, FLARE, PARTS, RESEARCH, RES_IDS, RES_MASS, flareDist, type BaseKind, type FacDef, type ResId } from './data';
import {
  aiTotalCap, bodySpaceUsed, buildCost, splitElec, capOf, modMul, chipPressure, event, extractCoef, facEff, facName, fmt, gestating, gravityOf, housingAt, popSplit, resZero, solarFactor,
  researchNeed, spaceFree, thawingCount, upkeepOf,
} from './model';
import { leapMul, leapPlan, startLeap, startThaw, startWombs } from './people';
import { labInputMul, researchGate } from './research';
import { OP, spaceFracOf } from './tuning';
import { HQ_SPACE, startRepair } from './sites';
import { projectDemand } from './projects';
import { PRIO_NEEDS, catOfNeed, chipReserveOk, knob, needMul, prioBlocked, prioCats, prioHit, rareBody, settleTargets, wNow } from './story/directive';
import { ax01, comfortOf } from './social';
import { siteCost, startBuild, startExplore, startNewBase, startRelocate, startSpace } from './sites';
import { gravityBirthMult } from './data';
import type { Base, Loc, Pledge, Site, SimState, TraceFactor } from './types';
import type { SimBody } from './world';

type Need = ResId | 'energy' | 'housing' | 'childcare' | 'medical' | 'amenity' | 'drones' | 'androids' | 'observatory' | 'habitat' | 'wombs' | 'compute';

const PRODUCERS: Record<Need, string[]> = {
  food: ['greenhouse', 'hydro', 'openfarm', 'synth'],
  vol: ['icemine'],
  n2: ['n2col'],
  base: ['mine'],
  rare: ['raremine', 'plasma'],
  fis: ['fismine'],
  alloy: ['smelter'],
  prop: ['propplant'],
  fuel: ['fuelplant'],
  ffuel: ['ffuelplant', 'he3col'],
  goods: ['goodsplant'],
  parts: ['partsfab'],
  chip: ['chipfab'],
  // v0.15: 스웜 구획은 대사업 '다이슨 스웜'으로만 짓는다(운영자의 직접 건설은 없앤다, 11-1 ③)
  energy: ['solar', 'spacesolar', 'fission', 'fusion'],
  housing: ['housing'],
  childcare: ['childcare'],
  medical: ['medical'],
  amenity: ['amenity'],
  drones: ['dronefab'],
  androids: ['androidfab'],
  observatory: ['observatory'],
  habitat: [],
  wombs: ['womb'],
  compute: ['compute'],
};

const CAT_OF: Record<Need, keyof SimState['policy']> = {
  food: 'welfare', goods: 'derived', parts: 'derived', housing: 'welfare', childcare: 'welfare', medical: 'welfare', amenity: 'welfare',
  vol: 'basic', n2: 'basic', base: 'basic', rare: 'basic', fis: 'basic',
  alloy: 'derived', prop: 'derived', fuel: 'derived', ffuel: 'derived', chip: 'derived',
  energy: 'energy', drones: 'derived', androids: 'derived', observatory: 'project', habitat: 'project', wombs: 'welfare', compute: 'derived',
};

// ---------------------------------------------------------------- 설계 수요·공급

interface Balance {
  demand: Record<ResId, number>;
  supply: Record<ResId, number>;
  energyDemand: number;
  energySupply: number;
  /** 공사 중인 발전 시설이 더할 전력(이미 착공한 몫) */
  energyPending: number;
  surfaceEnergy: Record<string, number>;
  /** 도약 준비: 연구 조건을 채웠으면 도약 월 비용을 수요에 미리 넣어 생산을 늘린다(시작 조건은 이 몫을 빼고 본다) */
  prep: { alloy: number; chip: number; parts: number; energy: number };
}

export function balance(s: SimState): Balance {
  const demand = resZero();
  const supply = resZero();
  let energyDemand = 0;
  let energySupply = 0;
  let energyPending = 0;
  const surfaceEnergy: Record<string, number> = {};
  const fuelMonths: Partial<Record<ResId, number>> = {};
  for (const r of ['fuel', 'ffuel'] as ResId[]) {
    const use = s.lastFlow[r].use;
    const prod = s.lastFlow[r].prod;
    if (use > prod) fuelMonths[r] = s.stock[r] / Math.max(1e-6, use - prod);
  }
  const labMul = labInputMul(s);
  const add = (base: Base, type: string, cap: number, pending = false) => {
    const d = FAC[type];
    const eff = facEff(s, base, type);
    for (const [r, v] of Object.entries(d.inputs ?? {}) as [ResId, number][]) {
      if (type === 'dronefab' && s.op.wantDrones <= 0) continue;
      if (type === 'androidfab' && s.op.wantAndroids <= 0) continue;
      demand[r] += (v * cap * (d.research ? labMul : 1)) / eff;
    }
    for (const [r, v] of Object.entries(d.outputs ?? {}) as [ResId, number][]) supply[r] += v * cap * eff * extractCoef(s, base, d);
    if (d.energy) energyDemand += (d.energy * cap) / eff;
    if (d.energyOut) {
      let e = d.energyOut * cap * eff * solarFactor(s, base, d);
      let fr: ResId | undefined = d.inputs ? (Object.keys(d.inputs)[0] as ResId) : undefined;
      if (type === 'shipreactor') {
        e = s.world.era.reactorE * cap;
        fr = s.world.era.reactorFuel;
        demand[fr] += s.world.era.reactorFuel === 'fuel' ? (s.world.era.reactorE / 1000) * cap : 2 * cap;
      }
      // 연료가 2년 안에 바닥나고 공급이 없으면 발전량을 믿지 않는다
      if (fr && (fuelMonths[fr] ?? Infinity) < 24) e *= 0.3;
      energySupply += e;
      if (pending) energyPending += e;
      if (base.loc === 'surface') surfaceEnergy[base.body] = (surfaceEnergy[base.body] ?? 0) + e;
    }
  };
  for (const b of s.bases) {
    energyDemand += BASES[b.kind].upkeepEnergy;
    for (const f of Object.values(b.fac)) add(b, f.type, f.cap);
  }
  for (const st of s.sites) {
    if ((st.kind === 'build' || st.kind === 'relocate') && st.fac) {
      const b = s.bases.find((x) => x.id === st.base);
      if (b) add(b, st.fac, st.cap, true);
    }
    for (const r of Object.keys(st.need) as ResId[]) demand[r] += Math.max(0, (st.need[r] ?? 0) - (st.got[r] ?? 0)) / 6;
  }
  energyDemand += s.drones + s.androids * 3;
  if (s.tech.leap) energyDemand += s.tech.leap.energy;
  // 유지보수
  for (const b of s.bases) for (const f of Object.values(b.fac)) {
    const uk = upkeepOf(FAC[f.type], b);
    demand.alloy += uk.alloy * f.cap;
    demand.chip += uk.chip * f.cap;
    demand.parts += uk.parts * f.cap;
  }
  demand.base += s.drones * 0.05 + s.androids * 0.2;
  demand.chip += s.drones * PARTS.droneChip + s.androids * OP.androidChip;
  demand.parts += s.drones * PARTS.droneParts;
  // 사람
  const sp = popSplit(s);
  const t = thawingCount(s);
  demand.food += ((sp.adults + t) * 100 + sp.children * 70 + sp.elders * 90) * needMul(s, 'food');
  demand.goods += ((sp.adults + t) * 100 + sp.children * 70 + sp.elders * 120) * 1.2 * needMul(s, 'goods');
  demand.prop += s.transport.prop;
  // 대사업(v0.15, 4-2): 진행 중인 사업의 남은 자재 ÷ 남은 기간(최소 12개월)을 설계 수요에 넣어 생산을 늘린다.
  // 속도 몫(최대 생산 용량의 15·35%)으로 자르면 생산이 작은 자원(융합 연료 2만)은 영영 늘지 않는다
  for (const d of projectDemand(s)) demand[d.r] += d.v;
  if (s.tech.leap) {
    demand.alloy += s.tech.leap.cost.alloy;
    demand.chip += s.tech.leap.cost.chip;
    demand.parts += s.tech.leap.cost.parts ?? 0;
  }
  const prep = { alloy: 0, chip: 0, parts: 0, energy: 0 };
  if (s.tech.level < 3 && !s.tech.leap && s.research >= researchNeed(s, Math.max(RESEARCH.packetFloor, leapMul(s)))) {
    const L = leapPlan(s);
    prep.alloy = L.cost.alloy;
    prep.chip = L.cost.chip;
    prep.parts = L.cost.parts;
    prep.energy = L.energy;
    demand.alloy += prep.alloy;
    demand.chip += prep.chip;
    demand.parts += prep.parts;
    energyDemand += prep.energy;
  }
  return { demand, supply, energyDemand, energySupply, energyPending, surfaceEnergy, prep };
}

// ---------------------------------------------------------------- 위치 후보

interface Loc2 {
  base?: Base;
  body: string;
  loc: Loc;
  kind?: BaseKind; // 새 거점이면
  env: keyof typeof ENV;
}

function allowed(def: FacDef, l: Loc2, s: SimState): boolean {
  const body = s.world.bodies[l.body];
  const kind = l.base?.kind ?? l.kind;
  if (kind === 'swarm') return def.where === 'star';
  // 연구 기준이 있는 사업(8-13): 대기 개조
  if (def.id === 'atmoplant' && s.research < researchGate(s, 'atmoplant')) return false;
  if (def.where === 'star') return false;
  if (kind === 'ship' && !['hydro', 'housing', 'childcare', 'medical', 'compute', 'amenity', 'womb'].includes(def.id)) return false;
  if (kind === 'habitat' && !['housing', 'amenity', 'childcare', 'medical', 'education'].includes(def.id)) return false;
  switch (def.where) {
    case 'surface':
      return l.loc === 'surface' && !!body && !body.giant && kind !== 'floatbase';
    case 'greenhouse':
      return l.loc === 'surface' && ['E1', 'E2', 'E3'].includes(l.env) && !body?.giant;
    case 'open':
      return l.loc === 'surface' && l.env === 'E1';
    case 'space':
      return l.loc === 'orbit';
    case 'atmo':
      return (l.loc === 'surface' && !!body?.atmoHarvest && !body.giant) || kind === 'floatbase';
    case 'any':
      return true;
    default:
      return false;
  }
}

function candidateLocs(s: SimState): Loc2[] {
  const out: Loc2[] = [];
  for (const b of s.bases) out.push({ base: b, body: b.body, loc: b.loc, env: b.env });
  const pending = new Set(s.sites.filter((x) => x.kind === 'newbase').map((x) => `${x.loc}:${x.body}`));
  for (const body of Object.values(s.world.bodies)) {
    if (!s.explored[body.id]) continue;
    const has = (loc: Loc, kind?: BaseKind) => s.bases.some((b) => b.body === body.id && b.loc === loc && (!kind || b.kind === kind)) || pending.has(`${loc}:${body.id}`);
    if (body.giant) {
      if (s.tech.level >= 1 && !has('surface', 'floatbase')) out.push({ body: body.id, loc: 'surface', kind: 'floatbase', env: 'E8' });
    } else if (body.type === 'belt') {
      if (!has('orbit', 'deepbase')) out.push({ body: body.id, loc: 'orbit', kind: 'deepbase', env: 'E7' });
    } else {
      const kind: BaseKind = ['E1', 'E2', 'E3'].includes(body.env) ? 'settlement' : 'outpost';
      // 본부 공간 100(6-3, v0.14)을 더한 기지 처음 공간이 들어가야 한다
      if (!has('surface') && body.space - bodySpaceUsed(s, body.id) > BASES.outpost.space + HQ_SPACE) out.push({ body: body.id, loc: 'surface', kind, env: body.env });
      const orbKind: BaseKind = body.type.startsWith('ast') ? 'deepbase' : 'station';
      if (!has('orbit', orbKind) && !(body.id === s.world.home && false)) out.push({ body: body.id, loc: 'orbit', kind: orbKind, env: orbKind === 'deepbase' ? 'E7' : 'E6' });
    }
  }
  return out;
}

// ---------------------------------------------------------------- 약속 공사(v0.14.1)

/** 약속 공사의 규모: 그 시설 보유 용량의 5%(1~10) */
function pledgeN(s: SimState, fac: string): number {
  const have = s.bases.reduce((a, b) => a + (b.fac[fac]?.cap ?? 0), 0);
  return Math.max(1, Math.min(10, Math.round(have * 0.05)));
}

/**
 * 약속 공사를 놓는다(v0.14.1). 선택이 정한 시설은 필요(부족)와 상관없이 짓는다.
 * 있는 거점 중 지을 수 있는 곳을 점수(필요가 있으면 운영자 점수, 없으면 사는 사람 수)로 고르고,
 * 자리가 없으면 가장 나은 거점을 넓히기 시작한다(다음 달 다시 놓는다). dry면 놓을 수 있는지만 본다.
 */
export function placeForced(s: SimState, pl: Pledge, dry = false): { ok: boolean; site?: Site; why?: string } {
  const facs = pl.fac ? [pl.fac] : (PRODUCERS[pl.need as Need] ?? []);
  const bal = dry ? undefined : balance(s);
  const centers = dry ? undefined : demandCenters(s);
  const cands: { base: Base; fac: string; n: number; score: number }[] = [];
  for (const fac of facs) {
    const def = FAC[fac];
    if (!def || def.manual) continue;
    for (const base of s.bases) {
      if (base.kind === 'swarm' && fac !== 'swarm') continue;
      const l: Loc2 = { base, body: base.body, loc: base.loc, env: base.env };
      if (!allowed(def, l, s)) continue;
      let n = pl.n ?? pledgeN(s, fac);
      let score = 1 + base.residents;
      if (!dry && pl.need) {
        const c = scoreCand(s, pl.need as Need, fac, l, 1, bal!, centers!);
        if (!c) continue;
        score = c.score;
        // 전력은 시설마다 출력이 크게 달라 '사용량의 5%'만큼으로 정한다
        if (pl.need === 'energy' && pl.n === undefined) n = Math.max(1, Math.min(10, Math.ceil((s.energy.use * 0.05) / Math.max(1, c.outPer))));
      }
      cands.push({ base, fac, n, score });
    }
  }
  if (!cands.length) return { ok: false, why: '지을 수 있는 거점이 없다' };
  cands.sort((a, b) => b.score - a.score);
  const fit = cands.find((c) => spaceFree(s, c.base) >= FAC[c.fac].space * c.n - 1e-6);
  if (dry) return fit || cands.some((c) => c.base.kind !== 'ship' && c.base.kind !== 'swarm' && c.base.space + FAC[c.fac].space * c.n <= c.base.maxSpace) ? { ok: true } : { ok: false, why: '자리가 없다' };
  if (fit) {
    const st = startBuild(s, fit.base, fit.fac, fit.n, `약속 공사: ${pl.label}`);
    if (!st) return { ok: false, why: '착공 실패' };
    st.pri = Math.max(st.pri ?? 1, 2.6);
    st.pledge = pl.tag;
    s.decisions.push({ m: s.m, what: `${fit.base.name}: ${facName(fit.fac)} +${fit.n} 착공(약속 공사)`, why: pl.label });
    return { ok: true, site: st };
  }
  // 자리가 없다: 가장 나은 거점을 넓힌다(이미 넓히는 중이면 기다린다)
  const grow = cands.find((c) => c.base.kind !== 'ship' && c.base.kind !== 'swarm' && c.base.space + FAC[c.fac].space * c.n <= c.base.maxSpace);
  if (!grow) return { ok: false, why: '넓힐 수 있는 거점이 없다' };
  if (!s.sites.some((x) => x.kind === 'space' && x.base === grow.base.id)) startSpace(s, grow.base, Math.max(300, FAC[grow.fac].space * grow.n * 1.2), `약속 공사 자리: ${pl.label}`);
  return { ok: false, why: `${grow.base.name} 공간을 넓히는 중` };
}

// ---------------------------------------------------------------- 수요 중심과 수송 비용

interface Place { key: string; body: string; loc: Loc; sys: string }

function placeOf(s: SimState, l: Loc2): Place {
  if (l.loc === 'star') return { key: 'star', body: 'star', loc: 'star', sys: 'star' };
  return { key: `${l.loc}:${l.body}`, body: l.body, loc: l.loc, sys: s.world.bodies[l.body]?.system ?? s.world.homeSystem };
}

function moveCost(s: SimState, a: Place, b: Place): number {
  if (a.key === b.key) return 0;
  const ca = s.world.cost[a.key] ?? { u: 0, d: 0 };
  const cb = s.world.cost[b.key] ?? { u: 0, d: 0 };
  if (a.body === b.body) return a.loc === 'surface' ? Math.max(0, ca.u - cb.u) : Math.max(0, cb.d - ca.d);
  const t = a.sys === b.sys ? 0 : (s.world.transfer[a.sys] ?? 0) + (s.world.transfer[b.sys] ?? 0);
  return ca.u + t + cb.d;
}

/** 자원별 '쓰는 곳'의 중심(가장 많이 쓰는 위치) */
function demandCenters(s: SimState): Partial<Record<ResId, Place>> {
  const w: Partial<Record<ResId, Map<string, { p: Place; v: number }>>> = {};
  const add = (r: ResId, b: Base, v: number) => {
    const m = (w[r] ??= new Map());
    const p = placeOf(s, { body: b.body, loc: b.loc, env: b.env });
    const cur = m.get(p.key) ?? { p, v: 0 };
    cur.v += v;
    m.set(p.key, cur);
  };
  // 개척선에 사는 것은 잠깐이다. 다른 거점(또는 세우는 중인 거점)이 있으면 개척선 거주자는 0.2로 친다.
  // 모항 지표 거점이 아직 없으면(꾸러미로 세울 예정) 식량·소비재 수요의 중심을 그곳으로 본다.
  // 그러지 않으면 도착 직후 사람이 모두 개척선에 있어 궤도에 소비재 공장을 세우고, 뒤에 지표로 올려 보내는 수송비를 영영 낸다
  const otherHome = s.bases.some((b) => b.kind !== 'ship' && b.residents > 0) || s.sites.some((x) => x.kind === 'newbase');
  const homeSurface = s.bases.some((b) => b.body === s.world.home && b.loc === 'surface');
  for (const b of s.bases) {
    for (const f of Object.values(b.fac)) for (const [r, v] of Object.entries(FAC[f.type].inputs ?? {}) as [ResId, number][]) add(r, b, v * f.cap);
    if (b.residents > 0) {
      const k = b.kind === 'ship' && otherHome ? 0.2 : 1;
      add('food', b, b.residents * 100 * k);
      add('goods', b, b.residents * 100 * k);
    }
  }
  if (!homeSurface && s.kitBases.some((k) => k === 'settlement' || k === 'outpost')) {
    const hb = s.world.bodies[s.world.home];
    if (hb) {
      const v = popSplit(s).awake * 100 * 2;
      const fake = { body: hb.id, loc: 'surface', env: hb.env } as unknown as Base;
      add('food', fake, v);
      add('goods', fake, v);
    }
  }
  for (const st of s.sites) {
    const b = s.bases.find((x) => x.id === st.base);
    if (b) for (const [r, v] of Object.entries(st.need) as [ResId, number][]) add(r, b, (v ?? 0) / 6);
  }
  // 대사업 사업장(v0.15, 4-2 ①): 남은 자재를 남은 기간(최소 24개월)으로 나눈 월 수요를 사업장 거점에 더한다.
  // (1차 구현의 '올림 비용 5 초과면 넣지 않음'은 없앴다: ve가 기술 수준을 따라 T3에서 모든 연도가 같아졌다, 22-4 A)
  for (const d of projectDemand(s)) {
    const b = s.bases.find((x) => x.id === d.base);
    if (b) add(d.r, b, d.v);
  }
  const out: Partial<Record<ResId, Place>> = {};
  for (const [r, m] of Object.entries(w) as [ResId, Map<string, { p: Place; v: number }>][]) {
    let best: { p: Place; v: number } | undefined;
    for (const x of m.values()) if (!best || x.v > best.v) best = x;
    if (best) out[r] = best.p;
  }
  return out;
}

// ---------------------------------------------------------------- 점수

/** 운영 비용 환산값: 상시 에너지 1 = 태양광 설비 약 0.2, 자원 1단위의 재료 가치 */
/** 노는 기계가 이 비율 미만일 때만 드론·안드로이드를 더 만든다 */
const OP_IDLE_BUILD = 0.05;
/** 방침 없이 스스로 탐사하는 가치 문턱(v0.14.1: 0.3 → 0.8, 탐사는 주로 선택지의 몫) */
const OP_AUTO_EXPLORE = 0.8;

const RES_VALUE: Record<ResId, number> = { base: 0.05, vol: 0.05, rare: 0.5, fis: 1, n2: 0.1, alloy: 0.5, prop: 0.2, fuel: 2, ffuel: 5, goods: 0.005, parts: 0.06, chip: 0.2, food: 0.005 };

interface Cand {
  need: Need;
  fac: string;
  l: Loc2;
  n: number;
  outPer: number;
  score: number;
  factors: TraceFactor[];
}

function price(s: SimState, r: ResId, need: number): number {
  const st = s.stock[r];
  return 1 + 3 * Math.max(0, 1 - st / Math.max(1, need * 5));
}

function scoreCand(s: SimState, need: Need, fac: string, l: Loc2, gap: number, bal: Balance, centers: Partial<Record<ResId, Place>>): Cand | undefined {
  const def = FAC[fac];
  if (!allowed(def, l, s)) return undefined;
  // 자리: 넓힐 수 없는 거점에 빈 자리가 없으면 제외
  if (l.base && def.space > 0 && spaceFree(s, l.base) < def.space) {
    const canGrow = l.base.kind !== 'ship' && l.base.kind !== 'swarm' && l.base.space + 100 <= l.base.maxSpace;
    if (!canGrow) return undefined;
  }
  const fakeBase: Base = l.base ?? { id: '_', name: '', kind: l.kind ?? 'outpost', body: l.body, loc: l.loc, env: l.env, space: 1e9, maxSpace: 1e9, fac: {}, residents: 0, gravity: 0, createdM: s.m };
  const eff = facEff(s, fakeBase, fac);
  const body: SimBody | undefined = s.world.bodies[l.body];
  const factors: TraceFactor[] = [{ name: '효율', value: eff.toFixed(2) }];
  let outPer = 0;
  let quality = 1;
  if (need === 'energy') {
    // 정전 중에는 연료가 넉넉하지 않은 발전소를 고르지 않는다(v0.11.3: 연료 공장도 전력이 있어야 돌아 정전이 풀리지 않던 2070-6 시드)
    if (s.op.energyCut > 0 && def.inputs && (Object.keys(def.inputs) as ResId[]).some((r) => s.stock[r] < Math.max(1000, s.lastFlow[r].use * 12))) return undefined;
    outPer = (def.energyOut ?? 0) * eff * solarFactor(s, fakeBase, def);
    if (def.solar) factors.push({ name: '별빛 계수', value: solarFactor(s, fakeBase, def).toFixed(2) });
    // 연료 공급 가능성
    if (fac === 'fission') {
      const ok = s.stock.fuel > 2000 || Object.values(s.world.bodies).some((b) => s.explored[b.id] && !b.giant && ['S', 'A', 'B', 'C'].includes(b.grades.fis));
      if (!ok) return undefined;
    }
    if (fac === 'fusion') {
      const ok = s.stock.ffuel > 200 || bal.supply.ffuel > 0 || s.tech.level >= 3;
      if (!ok) return undefined;
    }
    if (l.loc === 'surface' && body && def.solar !== 'swarm') {
      const used = bal.surfaceEnergy[l.body] ?? 0;
      if (used + outPer > body.heatCap) return undefined;
    }
    // 플레어에 드러난 곳과 한 곳에 몰린 발전은 깎아 본다(분산)
    const exposed = l.loc !== 'surface' || !body?.atmosphere;
    if (exposed) {
      const fl = FLARE[s.world.starType] ?? FLARE.G;
      // 거리 배율(v0.11.4): 항성에 가까우면 전력이 많은 대신 플레어에 약하다
      const dist = flareDist(body?.flux);
      quality *= Math.max(0.3, 1 - fl.rate * fl.dmg * 0.8 * dist);
      factors.push({ name: '플레어 노출', value: `${(fl.rate * fl.dmg).toFixed(2)} × 거리 ${dist.toFixed(2)}` });
    }
    const here = l.loc === 'surface' ? bal.surfaceEnergy[l.body] ?? 0 : 0;
    // 발전 집중(v0.11.4 강화): 한 천체가 40% 넘으면 ×0.6, 50% 넘으면 ×0.1(다른 자리가 없을 때만 고른다)
    if (bal.energySupply > 0 && here / bal.energySupply > 0.4) {
      quality *= here / bal.energySupply > 0.5 ? 0.1 : 0.6;
      factors.push({ name: '발전 집중', value: `${Math.round((here / bal.energySupply) * 100)}%` });
    }
  } else if (need === 'housing') outPer = (def.housing ?? 0);
  else if (need === 'childcare' || need === 'medical' || need === 'amenity') {
    outPer = (need === 'childcare' ? def.childcare : need === 'medical' ? def.medical : def.comfort) ?? 0;
    // 사람이 사는 곳에
    const share = l.base ? l.base.residents / Math.max(1, s.bases.reduce((a, b) => a + b.residents, 0)) : 0;
    quality = 0.2 + share;
  }
  else if (need === 'wombs') {
    outPer = 4;
    const g = l.base ? gravityOf(s, l.base) : l.loc === 'surface' ? body?.gravity ?? 0 : 0;
    quality = gravityBirthMult(g) ** 8 * (l.base && l.base.residents > 0 ? 1 : 0.3);
    factors.push({ name: '중력', value: g.toFixed(2) });
  } else if (need === 'drones' || need === 'androids' || need === 'observatory') outPer = 1;
  else if (need === 'compute') outPer = def.ai ?? 0;
  else {
    outPer = (def.outputs?.[need as ResId] ?? 0) * eff * extractCoef(s, fakeBase, def);
    if (def.extract) factors.push({ name: '채취 등급', value: body?.grades[def.extract as 'base'] ?? '-' });
  }
  if (outPer <= 0) return undefined;
  // 비용
  const em = ENV[l.env];
  // 점수용 건설비: 부품은 1/20, 첨단은 1/10로 친다(부품 분리 전과 일반 시설의 값이 같다)
  const el = splitElec(def.cost[2], def.adv, l.env);
  let cost = def.cost[0] * em.base * price(s, 'base', def.cost[0]) + def.cost[1] * em.alloy * price(s, 'alloy', def.cost[1]) + (el.parts / 20) * price(s, 'parts', el.parts) + (el.chip / 10) * price(s, 'chip', el.chip);
  if (s.kits[fac] > 0) {
    cost *= 0.1;
    factors.push({ name: '꾸러미', value: s.kits[fac] });
  }
  // 수송: 산출을 사람·산업이 있는 곳까지(24개월)
  const here = placeOf(s, l);
  const sys = here.sys;
  let trans = 0;
  if (need !== 'energy' && need in RES_MASS) {
    const ctr = centers[need as ResId];
    if (ctr) trans += outPer * RES_MASS[need as ResId] * moveCost(s, here, ctr);
  }
  for (const [r, v] of Object.entries(def.inputs ?? {}) as [ResId, number][]) {
    // 투입은 그 자원을 만드는 곳(없으면 수요 중심)에서 온다고 본다
    const src = centers[r];
    if (src) trans += (v / eff) * RES_MASS[r] * moveCost(s, src, here);
  }
  trans *= 24;
  if (trans > 0) factors.push({ name: '수송(24개월)', value: fmt(trans) });
  // 새 거점
  let baseCost = 0;
  if (!l.base && l.kind) {
    const bd = BASES[l.kind];
    const kitOk = s.kitBases.includes(l.kind) || (l.loc === 'surface' && l.body === s.world.home && s.kitBases.some((k) => k === 'settlement' || k === 'outpost'));
    const bel = splitElec(bd.cost[2], false, l.env);
    baseCost = (bd.cost[0] * em.base + bd.cost[1] * em.alloy + bel.parts / 20 + bel.chip / 10) * (kitOk ? 0.1 : 1);
    const crewDv = (s.world.systems[sys]?.dvHub ?? 0) + (body?.dv[1] ?? 0);
    baseCost += 20 * crewDv;
    factors.push({ name: `새 ${bd.name}`, value: fmt(baseCost) });
  }
  // 거주·생육 품질
  if (need === 'housing') {
    const g = l.base ? gravityOf(s, l.base) : l.kind === 'habitat' ? 1 : l.loc === 'surface' ? body?.gravity ?? 0 : 0;
    quality = 1 / (ENV[l.env].live) * (g > 0.3 ? 1.2 : 0.9) * (l.base?.kind === 'ship' ? 0.6 : 1);
    factors.push({ name: '거주 품질', value: quality.toFixed(2) });
  }
  // 운영 비용(24개월): 에너지와 투입 자원
  let opCost = 0;
  if (def.energy) opCost += (def.energy / eff) * OP.energyValue;
  for (const [r, v] of Object.entries(def.inputs ?? {}) as [ResId, number][]) opCost += (v / eff) * RES_VALUE[r] * 24;
  if (opCost > 0) factors.push({ name: '운영(24개월)', value: fmt(opCost) });
  // 점진적 확장: 한 번에 늘리는 수는 그 시설 전체 용량의 일정 비율까지(OP.growPerSite)
  const totalCap = s.bases.reduce((a, b) => a + (b.fac[fac]?.cap ?? 0), 0);
  const n = Math.max(1, Math.min(Math.ceil(gap / outPer), Math.max(OP.growMin, Math.ceil(totalCap * OP.growPerSite))));
  // 위험 분산: 한 거점이 핵심 산출을 너무 많이 맡으면 다른 곳을 더 쳐준다(지각 활동·충돌 한 번에 무너지지 않게)
  if (l.base && (need === 'food' || need === 'alloy' || need === 'chip')) {
    let here = 0;
    let all = 0;
    for (const b of s.bases) for (const f of Object.values(b.fac)) {
      const out = FAC[f.type].outputs?.[need] ?? 0;
      if (!out) continue;
      all += out * f.cap;
      if (b === l.base) here += out * f.cap;
    }
    if (all > 0 && here / all > OP.concentrationLimit && s.bases.filter((b) => b.kind !== 'ship').length > 1) {
      quality *= OP.concentrationPenalty;
      factors.push({ name: '산출 집중', value: `${Math.round((here / all) * 100)}%` });
    }
  }
  const total = (cost + trans + opCost) * n + baseCost;
  const score = ((outPer * n * quality) / Math.max(1, total)) * 100;
  return { need, fac, l, n, outPer, score, factors };
}

// ---------------------------------------------------------------- 메인

const crisisNow = (s: SimState) => s.op.crisis;

export function operate(s: SimState): void {
  const so = s.society;
  // 칩 예산: 압박 중에는 미룰 수 있는 칩 지출(탐사·드론 생산·새 거점)을 미룬다
  const chip = chipPressure(s);
  if (chip.tight && !s.op.chipTight) event(s, 'policy', `칩 압박: 비축 ${fmt(s.stock.chip)}(버티는 데 월 ${fmt(chip.load)}, 순소모 월 ${fmt(chip.drain)}) — 탐사·드론 생산·새 거점을 미루고 칩 공장을 앞세운다`);
  s.op.chipTight = chip.tight;
  // 성향은 −100~+100(v0.11.1). 운영자 손잡이는 예전 0~1 식을 그대로 쓰도록 바꿔 읽는다
  const ax = { expand: ax01(s, 'expand'), risk: ax01(s, 'risk'), consensus: ax01(s, 'consensus'), ai: ax01(s, 'ai') };
  // 수용 한계(11-8): 최대 인구에 가까워지면 출산(인공자궁 포함)을 줄이고, 사업(씨앗선) 비중을 올린다
  const capF = s.op.capF ?? 1;
  s.op.seedshipPush = capF < 1;
  if (s.m === 0 && s.capacity) {
    const c = s.capacity;
    s.decisions.push({
      m: 0, what: `수용 한계 어림: 최대 인구 ${fmt(c.maxPop)}명`, why: '판 시작 때 시작 시설의 식량 공간 비율과 공간당 식량으로 정한다(11-8)',
      trace: { factors: [{ name: '쓸 수 있는 공간', value: fmt(c.space) }, { name: '식량 공간 비율', value: c.foodShare.toFixed(2) }, { name: '공간당 식량/월', value: c.foodPerSpace.toFixed(2) }, { name: '출산 감소 시작', value: `${Math.round(OP.capStart * 100)}%` }] },
    });
  }
  // 방침(10-2)
  const raw = {
    welfare: 0.25 + (1 - ax.expand) * 0.15,
    basic: 0.2,
    derived: 0.2,
    energy: 0.15,
    expand: 0.1 + ax.expand * 0.15,
    project: 0.05 + ax.expand * 0.1 + (s.op.seedshipPush ? 0.1 : 0),
  };
  const tot = Object.values(raw).reduce((a, b) => a + b, 0);
  for (const k of Object.keys(raw) as (keyof typeof raw)[]) s.policy[k] = raw[k] / tot;
  // 출산 장려·조절 방침(5-8)은 신중도에 곱한다
  const caution = (0.5 + 0.5 * ax.risk) * Math.max(0.2, 1 + knob(s, 'caution'));
  const margin = OP.marginBase - OP.marginRisk * ax.risk;

  const crisis = s.op.energyCut > 0 || s.op.upkeepShort > 0 || s.shortage.food > OP.crisisFood;
  s.op.crisis = crisis;
  s.op.crisisMonths = crisis ? s.op.crisisMonths + 1 : 0;
  if (crisis && s.op.crisisMonths === 1) event(s, 'alert', `위기: ${[s.op.energyCut > 0 ? `전력 부족 ${fmt(s.op.energyCut)}` : '', s.op.upkeepShort > 0 ? `유지보수 부족 ${s.op.upkeepShort}곳` : '', s.shortage.food > 0.02 ? `식량 부족 ${Math.round(s.shortage.food * 100)}%` : ''].filter(Boolean).join(', ')} — 긴급하지 않은 공사를 멈춘다`);
  // 위기가 6개월 넘게 이어지면 긴급하지 않은 공사를 취소하고 자재를 돌려받는다(80%)
  if (s.op.crisisMonths >= 6) {
    const cancel = s.sites.filter((x) => (x.pri ?? 1) < 3 && x.phase === 'gather' && x.kind !== 'newbase' && !x.kit && !x.pledge);
    for (const st of cancel) for (const r of Object.keys(st.got) as ResId[]) s.stock[r] += (st.got[r] ?? 0) * 0.8;
    if (cancel.length) {
      s.sites = s.sites.filter((x) => !cancel.includes(x));
      s.decisions.push({ m: s.m, what: `공사 ${cancel.length}곳 취소(자재 80% 회수)`, why: `위기 ${s.op.crisisMonths}개월째` });
    }
  }
  const bal = balance(s);
  const sp = popSplit(s);
  const thaw = thawingCount(s);
  const gest = gestating(s);
  const housingCap = s.bases.reduce((a, b) => a + housingAt(s, b, false), 0) + s.sites.reduce((a, x) => a + (x.fac === 'housing' ? x.cap * 20 : 0), 0);
  const ccCap = s.bases.reduce((a, b) => a + (b.fac.childcare?.cap ?? 0) * 20, 0) + s.sites.reduce((a, x) => a + (x.fac === 'childcare' ? x.cap * 20 : 0), 0);
  const people = sp.awake + thaw;

  // ---- 해동(11-2)
  if (s.people.dormant > 0) {
    const houseSlack = s.bases.reduce((a, b) => a + housingAt(s, b), 0) - people;
    const foodSlack = (bal.supply.food - bal.demand.food + (s.stock.food - people * 600) / 24) / 100;
    const goodsSlack = (bal.supply.goods - bal.demand.goods + (s.stock.goods - people * 600) / 24) / 100;
    const n = Math.floor(Math.max(0, Math.min(houseSlack, foodSlack, goodsSlack) * caution));
    // 처리 한도(카드 '생명유지 부족'은 2년 동안 ×0.5, v0.14)
    const thawLimit = Math.max(1, Math.round(s.world.era.thawLimit * modMul(s, 'thaw')));
    const k = Math.min(s.people.dormant, n, thawLimit);
    if (k >= 1) {
      startThaw(s, k, s.modifiers.some((m) => m.id === 'md-em'));
      event(s, 'thaw', `${k}명 해동 시작(남은 동면 ${s.people.dormant})`, {
        trace: { factors: [{ name: '주거 여유', value: Math.round(houseSlack) }, { name: '식량 여유', value: Math.round(foodSlack) }, { name: '소비재 여유', value: Math.round(goodsSlack) }, { name: '신중도', value: caution.toFixed(2) }, { name: '처리 한도', value: thawLimit }] },
      });
    }
  }

  // ---- 인공자궁(11-3)과 재배치(11-4)
  const womBases = s.bases.filter((b) => (b.fac.womb?.cap ?? 0) > 0);
  if (s.people.dormant <= 0 && s.people.embryos.earth + s.people.embryos.local > 0) {
    const natural10 = ((sp.women * 2.2) / 25 / 12) * 10;
    const childSlack = Math.min(
      ccCap - sp.children - gest - natural10,
      (s.bases.reduce((a, b) => a + housingAt(s, b, false), 0) - people - gest) ,
      (bal.supply.food - bal.demand.food) / 70,
      (bal.supply.goods - bal.demand.goods + s.stock.goods / 60) / 70,
    );
    // 인공자궁은 자연 출산보다 먼저 줄인다(배율의 제곱): 기세(아동·태아)가 커서 한계를 넘어서는 것을 막는다
    let want = Math.floor(Math.max(0, childSlack) * caution * capF * capF);
    // 인공자궁 가동(v0.15, 22-4: 모든 연도 같은 규칙): T2 이상에서 비상 근무 2단계 이상이면 새로 돌리지 않는다.
    // 늘린 장치가 계속 아이를 낳아 보육 일손이 비상 근무 3단계에 갇히던 판(케이론 2050 시드 3·5)
    if (s.tech.level >= 2 && (s.overwork?.level ?? 0) >= 2) want = 0;
    for (const b of womBases) {
      const free = Math.floor(b.fac.womb!.cap * 4 - s.gest.filter((g) => g.base === b.id).reduce((a, g) => a + g.n, 0));
      const n = Math.min(free, want);
      if (n >= 1) {
        startWombs(s, b.id, n);
        want -= n;
        s.decisions.push({ m: s.m, what: `인공자궁 ${n}기 가동(${b.name})`, why: `아동 여유 ${Math.round(childSlack)}, 신중도 ${caution.toFixed(2)}, 중력 ${gravityOf(s, b).toFixed(2)}G` });
      }
    }
  }
  if (womBases.length && !s.sites.some((x) => x.kind === 'relocate' && x.fac === 'womb')) {
    for (const from of womBases) {
      const gNow = gravityOf(s, from);
      const pNow = gravityBirthMult(gNow);
      const targets = s.bases.filter((b) => b !== from && (b.fac.childcare?.cap ?? 0) > 0 && gravityBirthMult(gravityOf(s, b)) > pNow + 0.01 && spaceFree(s, b) >= 100);
      if (!targets.length) continue;
      const to = targets.sort((a, b) => gravityBirthMult(gravityOf(s, b)) - gravityBirthMult(gravityOf(s, a)))[0];
      const pTo = gravityBirthMult(gravityOf(s, to));
      const devices = from.fac.womb!.cap * 4;
      const busy = s.gest.filter((g) => g.base === from.id).reduce((a, g) => a + g.n, 0);
      const freeUnits = Math.floor((devices - busy) / 4);
      const moveUnits = Math.max(1, Math.min(freeUnits, Math.ceil(from.fac.womb!.cap / 2)));
      if (freeUnits < 1) continue;
      const em = s.modifiers.some((m) => m.id === 'md-em') ? 2 : 1;
      const gain = (pTo - pNow) * moveUnits * 4 * 12 * em;
      const months = 4;
      const loss = (moveUnits * 4 * months) / 10 * (s.people.dormant > 0 ? 0 : 1);
      if (gain > loss) {
        const st = startRelocate(s, from, to, 'womb', moveUnits, `중력 ${gNow.toFixed(2)}→${gravityOf(s, to).toFixed(2)}G, 출산 확률 ${pNow}→${pTo}`);
        if (st) {
          s.decisions.push({ m: s.m, what: `인공자궁 ${moveUnits * 4}대 이전: ${from.name} → ${to.name}`, why: st.reason, trace: { factors: [{ name: '이득(10년 출생)', value: gain.toFixed(1) }, { name: '이전 손실', value: loss.toFixed(1) }, { name: '긴급 가중', value: em }] } });
          break;
        }
      }
    }
  }

  // ---- 관리력 요구(드론·안드로이드)
  let firstShort = 0;
  let upperShort = 0;
  for (const b of s.bases) for (const f of Object.values(b.fac)) {
    if (f.limit !== 'labor') continue;
    const d = FAC[f.type];
    const miss = d.labor * f.cap * (1 - f.active);
    if (d.job === 1) firstShort += miss;
    else upperShort += miss;
  }
  for (const st of s.sites) if (st.phase === 'build' && st.laborGot < 1) firstShort += st.labor * (1 - st.laborGot);
  // 비상 근무(v0.14)로 메운 일손도 모자란 일손이다. 시설이 '일손 부족'으로 멈추지 않아 보이지 않을 뿐이다
  firstShort += s.op.otExtraUsed ?? 0;
  // 드론 감독은 사람만 한다(v0.16.4 안 A). 성인의 30%까지가 감독으로 나설 수 있다고 어림한다
  const supCap = (sp.adults * 0.3 + (OP.aiSupervise > 0 ? (OP.aiPerSup > 0 ? Math.max(0, aiTotalCap(s) - (OP.aiAndroidFirst > 0 ? s.androids * OP.aiPerAndroid : 0)) / OP.aiPerSup : (aiTotalCap(s) > 0 ? 1e6 : 0)) : 0)) * s.world.era.droneSpan;
  // 기계의 첨단 부품·부품 유지비는 각 생산(또는 비축)의 60%까지만 쓴다(부품 분리 뒤 드론은 주로 부품을 쓴다)
  const otherChip = bal.demand.chip - s.drones * PARTS.droneChip - s.androids * OP.androidChip;
  const chipForMachines = Math.max(bal.supply.chip * OP.machineChipShare, s.stock.chip / 120) - Math.max(0, otherChip - bal.supply.chip * (1 - OP.machineChipShare));
  const otherParts = bal.demand.parts - s.drones * PARTS.droneParts;
  const partsForMachines = Math.max(bal.supply.parts * OP.machineChipShare, s.stock.parts / 120) - Math.max(0, otherParts - bal.supply.parts * (1 - OP.machineChipShare));
  const chipCapDrones = Math.min(Math.max(0, chipForMachines - s.androids * OP.androidChip) / PARTS.droneChip, Math.max(0, partsForMachines) / PARTS.droneParts);
  const chipOk = s.drones < chipCapDrones;
  // 노는 기계 비율(지난달 배치 뒤 남은 수 ÷ 전체). 감독자가 모자라 일하지 못하는 드론도 '노는' 쪽이다
  const idleD = s.drones > 0 ? s.laborUse.droneAvail / s.drones : 0;
  const idleA = s.androids > 0 ? s.laborUse.androidAvail / s.androids : 0;
  // 드론은 1차 일손이 모자라고, 노는 드론이 5% 미만일 때만 만든다(v0.11). 예전에는 감독 상한을 '성인 30%가 감독한다'고 어림해
  // 실제 감독자가 없는데도 계속 만들어 2050 판에서 드론의 약 90%가 놀았다
  if (firstShort > 0 && chipOk && s.drones < supCap && idleD < OP_IDLE_BUILD) s.op.wantDrones = Math.min(firstShort / 4 + 5, supCap - s.drones, chipCapDrones - s.drones);
  else s.op.wantDrones = 0;
  if (chip.tight) s.op.wantDrones = 0;
  // 부품 자립 방침: 드론 증산을 미룬다
  if (knob(s, 'holdDrones') > 0) s.op.wantDrones = 0;
  // 안드로이드(v0.16.4, 기획자 결정 안 A): 투입 한도는 AI 용량 ÷ aiPerAndroid다. 목표 대수는 (가) 2·3차 일손 부족을 메우는 만큼과
  // (나) AI에 호의적인 사회가 2·3차 일자리를 안드로이드로 바꾸려는 만큼(AI 성향 f의 제곱 × 일자리가 허용하는 대수, f = 1이면 가능한 한 모두) 가운데 큰 쪽이다.
  // 일자리(2·3차 필요 ÷ 4)와 칩 유지비가 허용하는 대수를 넘지 않는다. 한도(AI 용량)가 모자라면 연산 센터 수요(compute)를 만든다
  let upperNeed = 0;
  for (const b of s.bases) for (const f of Object.values(b.fac)) {
    const d = FAC[f.type];
    if (d.job >= 2 && f.type !== 'hq') upperNeed += d.labor * f.cap;
  }
  const aiTotal = aiTotalCap(s);
  const androidCeil = Math.max(0, Math.min(upperNeed / 4, chipForMachines * 0.1));
  const aiFriend = Math.max(0, Math.min(1, so.axes.ai / 100));
  const androidAim = Math.min(androidCeil, Math.max(s.androids + upperShort / 4, aiFriend * aiFriend * androidCeil));
  // AI는 드론 감독에 먼저 쓰이므로(안 B) 안드로이드 한도는 그 나머지다
  const aiSup = OP.aiSupervise > 0 && OP.aiAndroidFirst <= 0 ? Math.min(aiTotal, (s.drones / Math.max(1, s.world.era.droneSpan)) * OP.aiPerSup) : 0;
  const androidRoom = (aiTotal - aiSup) / OP.aiPerAndroid - s.androids;
  s.op.aiGap = 0;
  if (s.tech.level >= 2 || so.axes.ai > 20) {
    const wantMore = androidAim - s.androids;
    if (wantMore > 0.5) {
      // 연산 센터 수요는 안드로이드 목표만 센다(감독이 쓰는 몫까지 세면 2050 초반에 연산 센터·전력을 과하게 짓는다)
      s.op.aiGap = Math.max(0, (androidAim - aiTotal / OP.aiPerAndroid) * OP.aiPerAndroid);
      if (idleA < OP_IDLE_BUILD && androidRoom > 0) s.op.wantAndroids = Math.min(wantMore + 1, 20 + 0.05 * s.androids, androidRoom);
      else s.op.wantAndroids = 0;
    } else s.op.wantAndroids = 0;
  } else s.op.wantAndroids = 0;
  // 노는 드론 재활용: 30% 넘게 노는 달이 12개월 이어지면 노는 비율 15%까지, 한 달에 전체의 10%씩 해체해 자재 절반을 돌려받는다
  // (드론 1기 = 합금 5 + 부품 30 + 첨단 2 → 합금 2.5 + 부품 15 + 첨단 1). 부품·첨단이 바닥났을 때 되찾는 길이기도 하다
  // v0.14 처방 ①: 처음 20년(또는 동면자가 남아 있는 동안)은 해체하지 않는다. 도착 직후 공사가 자재를 모으는 동안 노는 드론을
  // 해체하면(2050: 60대 중 27~40대) 일손이 빠듯해지는 때에 드론이 없다(드론 공장이 없는 출발은 다시 만들 수 없다)
  const keepDrones = s.m < OP.droneKeepMonths || s.people.dormant > 0;
  s.op.idleDroneMonths = idleD > 0.3 && s.drones > 20 && !keepDrones ? (s.op.idleDroneMonths ?? 0) + 1 : 0;
  if ((s.op.idleDroneMonths ?? 0) >= 12) {
    const cut = Math.floor(Math.min(s.drones * 0.1, s.laborUse.droneAvail - s.drones * 0.15));
    if (cut >= 1) {
      s.drones -= cut;
      s.stock.alloy += cut * 2.5;
      s.stock.parts += cut * 15;
      s.stock.chip += cut * 1;
      s.decisions.push({ m: s.m, what: `노는 드론 ${cut}대 해체`, why: `노는 비율 ${Math.round(idleD * 100)}%가 ${s.op.idleDroneMonths}개월째(감독·일감 부족). 합금 ${fmt(cut * 2.5)}·부품 ${fmt(cut * 15)}·첨단 ${fmt(cut)} 회수` });
    }
  }

  // ---- 필요 목록
  const needs: { need: Need; gap: number; urgency: number; why: string }[] = [];
  const pushNeed = (need: Need, gap: number, urgency: number, why: string) => {
    if (gap > 0) needs.push({ need, gap, urgency, why });
  };
  for (const [r, v] of Object.entries(s.op.blocked) as [ResId, number][]) bal.demand[r] += (v ?? 0) / 12;
  s.op.blocked = {};
  for (const r of RES_IDS) {
    const dem = bal.demand[r];
    if (dem <= 0) continue;
    const sup = bal.supply[r];
    // 방침의 여유분 손잡이(5-4 ②): 그 범주(또는 범주 없는 손잡이)만큼 여유분을 더 둔다
    const gap = dem * (1 + margin + knob(s, 'margin', catOfNeed(r))) - sup;
    const months = s.stock[r] / dem;
    let urg = months < 3 ? 3 : months < 12 ? 2 : months < 36 ? 1 : 0.3;
    // 사슬의 핵심 자원(연료·칩·합금)은 공급이 수요보다 적으면 더 일찍 서두른다
    if (['fuel', 'ffuel', 'chip', 'parts', 'alloy'].includes(r) && sup < dem) urg = Math.max(urg, months < 24 ? 3 : months < 60 ? 2 : 1);
    // v0.14 처방 ②: 생존 시설(농장·거주)의 투입 자원과 소비재도 같은 규칙. 예전에는 '3개월분 미만'이 되어야 긴급이라
    // 초반 위기 모드(긴급 공사만 허용) 동안 질소 수집소를 못 지어 질소가 바닥나고 농장·거주가 멈췄다
    if (['n2', 'vol', 'goods', 'base'].includes(r) && sup < dem) urg = Math.max(urg, months < 24 ? 3 : months < 60 ? 2 : 1);
    if ((r === 'chip' || r === 'parts' || r === 'alloy') && s.op.upkeepShort > 0) urg = 3;
    if (r === 'food' && s.shortage.food > 0.02) urg = 3;
    pushNeed(r, gap, urg, `수요 ${fmt(dem)}/월, 공급 ${fmt(sup)}/월, 비축 ${months.toFixed(1)}개월`);
  }
  {
    // 지난달 다른 시설 착공을 전력 때문에 줄인 몫(energyPlan)도 발전 수요에 넣는다
    const plan = s.op.energyPlan ?? 0;
    s.op.energyPlan = 0;
    const gap = (bal.energyDemand + plan) * (1 + margin + knob(s, 'margin', 'energy')) - bal.energySupply;
    // 정전량은 지금 모자란 전력이다. 이미 착공한 발전 시설이 메울 몫은 빼야 같은 정전에 발전소를 거듭 짓지 않는다
    const cutGap = s.op.energyCut * (1 + margin) - bal.energyPending;
    pushNeed('energy', Math.max(gap, cutGap), s.op.energyCut > 0 ? 3 : 1.5, `수요 ${fmt(bal.energyDemand)}, 공급 ${fmt(bal.energySupply)}${bal.energyPending > 0 ? `(공사 중 ${fmt(bal.energyPending)})` : ''}${s.op.energyCut > 0 ? `, 정전 ${fmt(s.op.energyCut)}` : ''}`);
  }
  const soonThaw = Math.min(s.people.dormant, s.world.era.thawLimit * 6);
  const births10 = ((sp.women * 2.2) / 25 / 12) * 10;
  const wombSoon = s.people.dormant <= 0 ? Math.min(s.bases.reduce((a, b) => a + (b.fac.womb?.cap ?? 0) * 4, 0), s.people.embryos.earth + s.people.embryos.local) * 0.5 : 0;
  pushNeed('housing', (people + soonThaw + gest + births10 + wombSoon) * 1.05 - housingCap, s.shortage.housing > 0 ? 3 : 1.5, `사람 ${Math.round(people)}, 곧 해동 ${soonThaw}, 정원 ${housingCap}`);
  pushNeed('childcare', sp.children + gest + births10 + wombSoon - ccCap, s.shortage.childcare > 0 ? 3 : 1.5, `아동 ${Math.round(sp.children)}, 태아 ${gest}, 정원 ${ccCap}`);
  // 쾌적 시설(v0.11.2): 보정한 사람의 OP.comfortTarget(기본 90%)만큼 쾌적함을 둔다. 생존 다음이라 긴급도는 낮다
  if (people > 50) {
    const cf = comfortOf(s);
    const pend = s.sites.filter((x) => x.fac === 'amenity').reduce((a, x) => a + x.cap, 0) * (FAC.amenity.comfort ?? 0);
    const want = cf.need * OP.comfortTarget * (1 + knob(s, 'comfort'));
    pushNeed('amenity', want - cf.prod - pend, cf.ratio < 0.5 ? 1 : 0.6, `쾌적함 ${fmt(cf.prod)} / 보정한 사람 ${fmt(cf.need)}(${Math.round(cf.ratio * 100)}%)`);
  }
  if (people > 200) pushNeed('medical', people - capOf(s, 'medical') - s.sites.filter((x) => x.fac === 'medical').length * 500, 0.8, `인구 ${Math.round(people)}`);
  // 드론 공장이 플레어 등으로 깎여 1기 몫이 안 되면(용량 0.1 같은 잔해) 없는 것으로 본다
  const droneFabCap = s.bases.reduce((a, b) => a + (b.fac.dronefab?.cap ?? 0), 0);
  // 비상 근무 2단계 이상이면 드론 공장은 생존 공사(긴급 3): 일손을 덜 기계를 지을 일손이 없어 비상 근무가 끝나지 않는 덫을 끊는다
  if ((s.op.wantDrones > 0 || firstShort > 20) && droneFabCap < 1 && !s.sites.some((x) => x.fac === 'dronefab')) pushNeed('drones', 1, (s.overwork?.level ?? 0) >= 2 ? 3 : 2, `1차 관리력 부족 ${Math.round(firstShort)}${s.overwork?.level ? `(비상 근무 ${s.overwork.level}단계)` : ''}`);
  // 안드로이드 공장: 한 해에 목표만큼 만들 수 있게(공장 1기 = 월 1대) 늘린다. AI에 호의적일수록 더 급하다
  const androidFabCap = s.bases.reduce((a, b) => a + (b.fac.androidfab?.cap ?? 0), 0) + s.sites.reduce((a, x) => a + (x.fac === 'androidfab' ? x.cap : 0), 0);
  const androidFabAim = s.op.wantAndroids > 0 ? Math.min(20, Math.max(1, Math.ceil(s.op.wantAndroids / 12))) : 0;
  if (androidFabAim > 0 && androidFabCap < androidFabAim - 0.01) pushNeed('androids', Math.max(1, androidFabAim - androidFabCap), 1.5 + 0.3 * Math.max(0, so.axes.ai / 100), upperShort > 0 ? `2·3차 관리력 부족 ${Math.round(upperShort)}` : `AI 호의 사회가 2·3차 일을 안드로이드로 바꾼다(목표 ${Math.round(androidAim)}기)`);
  // 연산 센터(AI 용량): 안드로이드를 투입할 한도가 모자라면 짓는다. 센터가 이미 공사 중이면 그만큼 뺀다
  if (s.op.aiGap > 1 && OP.aiComputeNeed > 0) {
    const pending = s.sites.reduce((a, x) => a + (x.fac === 'compute' ? x.cap * (FAC.compute.ai ?? 0) : 0), 0);
    pushNeed('compute', s.op.aiGap - pending, 1.1 + 0.3 * aiFriend, `안드로이드 ${Math.round(s.androids)}기, 목표 ${Math.round(androidAim)}기, AI 용량 ${Math.round(aiTotal)}(1기당 ${OP.aiPerAndroid})`);
  }
  // 인공자궁실 건설(v0.15, 22-4: 모든 연도 같은 규칙): 기술 T2부터, 비상 근무 중에는 짓지 않는다. 장치 목표 × OP.wombTargetMul
  if (s.tech.level >= 2 && (s.overwork?.level ?? 0) < 1 && s.people.dormant <= 0) {
    const devices = s.bases.reduce((a, b) => a + (b.fac.womb?.cap ?? 0) * 4, 0) + s.sites.reduce((a, x) => a + (x.fac === 'womb' ? x.cap * 4 : 0), 0);
    const emb = s.people.embryos.earth + s.people.embryos.local;
    const target = Math.min(emb / 60, (20 + people * 0.02 * (0.5 + ax.expand)) * (1 + knob(s, 'wombTarget'))) * OP.wombTargetMul;
    pushNeed('wombs', target - devices, 0.8, `장치 ${devices}대, 목표 ${Math.round(target)}대, 배아 ${emb}`);
  }
  if (people > 300 && !s.bases.some((b) => b.fac.observatory) && !s.sites.some((x) => x.fac === 'observatory')) pushNeed('observatory', 1, 0.6, '인구 300 이상, 탐지망 없음');

  // 질량 투사기(v0.15, 7-9): 0.4 G 이하·대기 없는 천체의 지표 거점에서 궤도로 올리는 추진제가 12개월 평균 월 300 이상이면 짓는다.
  // 같은 천체에 가속 발사대가 있으면 짓지 않는다(발사대가 대신한다)
  if (s.tech.level >= FAC.massdriver.tier && !crisisNow(s)) {
    const launch = new Set((s.proj?.done ?? []).filter((d) => d.kind === 'launcher').map((d) => d.body));
    for (const b of s.bases) {
      const w = s.world.bodies[b.body];
      if (b.loc !== 'surface' || !w || w.giant || w.gravity > 0.4 || w.atmosphere || b.fac.massdriver || launch.has(b.body)) continue;
      if ((s.op.liftProp?.[b.id] ?? 0) < 300 || s.sites.some((x) => x.fac === 'massdriver' && x.base === b.id)) continue;
      const st = startBuild(s, b, 'massdriver', 1, `올림 추진제 월 ${fmt(s.op.liftProp![b.id])}(12개월 평균)`);
      if (st) s.decisions.push({ m: s.m, what: `${b.name}: 질량 투사기 착공`, why: `궤도로 올리는 화물의 추진제가 월 ${fmt(s.op.liftProp![b.id])}` });
      break;
    }
  }

  // 복구(v0.15.3): 파손 용량이 있는 시설은 새 공사보다 먼저, 긴급(3)으로 복구 공사를 놓는다(자리·공간 검사 없음)
  for (const b of s.bases) for (const f of Object.values(b.fac)) {
    if ((f.broken ?? 0) < 0.5 || s.sites.some((x) => x.repair && x.base === b.id && x.fac === f.type)) continue;
    const st = startRepair(s, b, f.type, f.broken!);
    if (st) s.decisions.push({ m: s.m, what: `${b.name}: ${facName(f.type)} 복구 +${f.broken!.toFixed(1)}`, why: '재해로 파손된 용량(건설비 30%, 기간 절반)' });
  }

  // ---- 건설 예산
  const outstanding = resZero();
  for (const st of s.sites) for (const r of Object.keys(st.need) as ResId[]) outstanding[r] += Math.max(0, (st.need[r] ?? 0) - (st.got[r] ?? 0));
  const siteLabor = s.sites.filter((x) => x.kind !== 'newbase').reduce((a, x) => a + x.labor, 0);
  const spare = s.laborUse.humanAvail + Math.min(s.laborUse.droneAvail, s.laborUse.humanAvail * s.world.era.droneSpan) * 4 + s.laborUse.androidAvail * 4;
  let laborBudget = spare + s.sites.reduce((a, x) => a + (x.phase === 'build' ? x.labor * x.laborGot : 0), 0) - siteLabor * 0.5;
  let started = 0;
  // 확장 다면 검토용: 남는 운영 관리력(사람 + 감독 가능한 드론 × 4 + 안드로이드 × 4)과 이번 달 새로 약속한 전력
  let opBudget = spare;
  const stalled = s.sites.filter((x) => x.phase === 'build' && x.kind !== 'newbase' && x.laborGot < 0.3).length;
  let energyCommitted = 0;
  const gathering = s.sites.filter((x) => x.phase === 'gather').length;
  const maxGather = 3 + Math.floor(s.bases.length / 2);
  // 우선권 달(5-4 ②)에는 착공 한도 +1
  const prioBuild = prioCats(s).filter((c) => PRIO_NEEDS[c].length && prioHit(s, c));
  const maxStarts = 3 + Math.floor(Math.max(0, laborBudget) / 60) + (prioBuild.length ? 1 : 0);
  const locs = candidateLocs(s);
  const centers = demandCenters(s);

  // 꾸러미로 세우는 거점인가(꾸러미 종류는 모항 지표에서 정착지·전초기지끼리 바꿔 쓸 수 있다)
  const kitBaseOk = (kind: BaseKind, loc: Loc, body: string) => s.kitBases.includes(kind) || (loc === 'surface' && body === s.world.home && s.kitBases.some((k) => k === 'settlement' || k === 'outpost'));
  const tryPlace = (bestIn: Cand, cands: Cand[], nd: { need: Need; urgency: number; why: string }): 'ok' | 'next' | 'stop' => {
    let best = bestIn;
    const def = FAC[best.fac];
    const why = `${nd.why} → ${facName(best.fac)} ×${best.n}`;
    const trace = {
      factors: [
        ...best.factors,
        { name: '대안', value: cands.filter((c) => c !== best).slice(0, 2).map((c) => `${facName(c.fac)}@${c.l.base?.name ?? c.l.body}(${c.score.toFixed(2)})`).join(', ') || '없음' },
        { name: '방침 가중', value: s.policy[CAT_OF[nd.need]].toFixed(2) },
        { name: '긴급도', value: nd.urgency },
      ],
      final: best.score,
    };
    const pc = siteCost(s, best.fac, { env: best.l.env }, 1).need;
    const per = { base: pc.base ?? 0, alloy: pc.alloy ?? 0, parts: pc.parts ?? 0, chip: pc.chip ?? 0 };
    // v0.15.3: 그 자원을 만드는 시설이면 걸린 공사의 예약과 적자를 빼지 않는다(멈춘 공사가 부품을 예약해 부품 공장이 서지 못하던 교착)
    const own = FAC[best.fac].outputs ?? {};
    const freeNow = (r: ResId) => (own[r] ? s.stock[r] : s.stock[r] - outstanding[r] - 3 * Math.max(0, s.lastFlow[r].use - s.lastFlow[r].prod));
    // 한 번에 다 살 수 없으면 살 수 있는 만큼만(최소 1)
    let nAff = best.n;
    for (const r of ['base', 'alloy', 'parts', 'chip'] as const) if (per[r] > 0) nAff = Math.min(nAff, Math.floor(Math.max(0, freeNow(r) * 0.6) / per[r]));
    if (nAff < best.n) {
      for (const r of ['base', 'alloy', 'parts', 'chip'] as const) {
        const short = per[r] * best.n - Math.max(0, freeNow(r));
        if (short > 0) s.op.blocked[r] = Math.max(s.op.blocked[r] ?? 0, short);
      }
      if (nAff >= 1 && best.l.base) best = { ...best, n: nAff };
    }
    const need = { base: per.base * best.n, alloy: per.alloy * best.n, parts: per.parts * best.n, chip: per.chip * best.n };
    if (!best.l.base && best.l.kind) {
      const kitOk = kitBaseOk(best.l.kind, best.l.loc, best.l.body);
      if (!kitOk) {
        const bc = buildCost(BASES[best.l.kind], { env: best.l.env });
        need.base += bc.base ?? 0;
        need.alloy += bc.alloy ?? 0;
        need.parts += bc.parts ?? 0;
        need.chip += bc.chip ?? 0;
      }
    }
    const kit = (s.kits[best.fac] ?? 0) > 0;
    // 약속 가능한 자재 = 비축 + 3개월 생산 − 3개월 소비 − 이미 약속한 site 자재
    const free = (r: ResId) => s.stock[r] - outstanding[r] - 3 * Math.max(0, s.lastFlow[r].use - s.lastFlow[r].prod);
    const affordable = kit || (Object.entries(need) as [ResId, number][]).every(([r, v]) => v <= 0 || free(r) >= v);
    let urgentOk = (Object.entries(need) as [ResId, number][]).every(([r, v]) => v <= 0 || s.stock[r] - outstanding[r] >= v * 0.5);
    // v0.14 처방 ③: 정전 중 발전소는 합금·부품이 없어도 기반 물자로 대신할 수 있으면 착공한다(site의 비상 대체 자재와 같은 환산:
    // 합금 1 → 기반 2, 부품 1 → 기반 1 + 합금 0.5 → 기반 2). 예전에는 착공 판단에서 막혀 합금 0 → 발전 없음 → 제련소 정지의 교착이 났다
    // 교착일 때만: 정전이 수요의 10%를 넘고, 지난달 합금 생산이 0이다(제련소가 전력이 없어 멈췄다)
    if (!urgentOk && nd.need === 'energy' && s.op.energyCut > Math.max(1, s.energy.use) * 0.1 && s.lastFlow.alloy.prod <= 0) {
      const sh = (r: ResId) => Math.max(0, need[r as keyof typeof need] - Math.max(0, s.stock[r] - outstanding[r]));
      const baseNeed = need.base + 2 * sh('alloy') + 2 * sh('parts');
      urgentOk = s.stock.base - outstanding.base >= baseNeed * 0.5 && sh('chip') <= 0;
    }
    if (!affordable && !(nd.urgency >= 3 && urgentOk)) return 'stop';
    if (!kit && gathering >= maxGather && nd.urgency < 3) return 'stop';
    if (!best.l.base) {
      // 칩 압박 중 새 거점은 칩을 만들기 위한 것이거나 생존이 걸린 것(긴급도 3)만
      if (chip.tight && nd.need !== 'chip' && nd.need !== 'parts' && nd.urgency < 3 && !(best.l.kind && kitBaseOk(best.l.kind, best.l.loc, best.l.body))) {
        if (prioHit(s, 'newbase')) prioBlocked(s, '칩 압박: 새 거점 보류');
        return 'next';
      }
      // 안전 강화 방침: 새 거점을 미룬다(생존 제외)
      if (knob(s, 'holdNewBase') > 0 && nd.urgency < 3 && !(best.l.kind && kitBaseOk(best.l.kind, best.l.loc, best.l.body))) return 'next';
      if (!best.l.kind) return 'next';
      // 가장 좋은 자리가 지금 세우는 중인 거점이면 그 거점이 생길 때까지 기다린다.
      // 'next'로 넘기면 다음 후보인 다른 새 거점(예: 도착 직후 궤도 정거장)을 세워 버린다
      const pendingHere = newBodies.has(`${best.l.loc}:${best.l.body}`) || s.sites.some((x) => x.kind === 'newbase' && x.body === best.l.body && x.loc === best.l.loc);
      if (pendingHere) return 'stop';
      // 새 거점 다면 검토(v0.11): 꾸러미 거점이 아니면 사람 수와 수송 여력을 본다
      if (!kitBaseOk(best.l.kind, best.l.loc, best.l.body)) {
        const nBases = s.bases.filter((b) => b.kind !== 'ship' && b.kind !== 'swarm').length + s.sites.filter((x) => x.kind === 'newbase').length;
        const perBase = sp.awake / (nBases + 1);
        // 처음 두 거점(꾸러미 거점과 그다음)은 사람 수로 막지 않는다. 막으면 개척선에 갇힌다
        // 새 거점 개척 방침의 우선권 달(5-4): 거점당 인구 60 → 35명, 수송 부족 기준 10 → 20%
        const pn = prioHit(s, 'newbase');
        if (nBases >= 2 && perBase < (pn ? 35 : OP.popPerNewBase * (1 - 0.2 * s.society.axes.expand / 100)) && nd.urgency < 3) return 'next';
        if (s.transport.short > (pn ? 0.2 : OP.transportShortMax) && nd.need !== 'prop') return 'next';
      }
      newBodies.add(`${best.l.loc}:${best.l.body}`);
      const st = startNewBase(s, best.l.body, best.l.loc, best.l.kind, `${facName(best.fac)}를 지을 곳(${nd.need})`, { h: s.laborUse.humanAvail * 0.5, d: s.laborUse.droneAvail * 0.5, a: s.laborUse.androidAvail * 0.5 });
      if (!st) return 'next';
      st.intent = { fac: best.fac, n: Math.max(1, Math.min(best.n, Math.floor((BASES[best.l.kind].space - 50) / Math.max(1, def.space || 1)))), pri: nd.urgency };
      st.pri = nd.urgency;
      started++;
      s.decisions.push({ m: s.m, what: `새 거점 착수: ${s.world.bodies[best.l.body]?.name ?? best.l.body} ${BASES[best.l.kind].name}`, why, score: best.score, trace });
      return 'ok';
    }
    const base = best.l.base;
    const room = Math.floor(spaceFree(s, base) / Math.max(1, def.space || 1));
    let n = best.n;
    if (def.space > 0 && room < n) {
      if (!s.sites.some((x) => x.kind === 'space' && x.base === base.id)) {
        // 점진적: 필요한 자리 × 1.2와 거점 공간 × spaceFrac 중 큰 쪽(spaceMin~spaceMax)
        const st = startSpace(s, base, Math.max(OP.spaceMin, base.space * spaceFracOf(base.space), (n - room) * def.space * 1.2), `${facName(best.fac)} 자리 부족`);
        if (st) {
          st.pri = nd.urgency;
          started++;
          s.decisions.push({ m: s.m, what: `${base.name} 공간 확장 +${Math.round(st.cap)}`, why: `${facName(best.fac)} ${n} 필요, 빈 자리 ${room}` });
        }
      }
      n = room;
    }
    if (n < 1) return 'next';
    // ---- 확장 다면 검토(v0.11): 겹침·운영 인력·에너지
    const checks: string[] = [];
    // 같은 거점·같은 시설 공사가 아직 자재를 모으는 중이면 겹쳐 짓지 않는다(긴급 제외)
    if (nd.urgency < 3 && s.sites.some((x) => x.fac === best.fac && x.base === base.id && x.phase === 'gather')) return 'next';
    // 운영 인력: 완공 뒤 돌릴 사람·기계가 있는 만큼만(생활·보육 시설은 사람을 위한 것이라 보지 않는다)
    if (def.labor > 0 && ['resource', 'industry', 'energy', 'bio', 'science', 'obs', 'transport'].includes(def.cat) && nd.urgency < 3) {
      const can = Math.floor((opBudget * OP.laborSlack) / def.labor);
      if (can < n) {
        checks.push(`운영 인력 ${Math.round(opBudget)} → ${n}기 중 ${Math.max(1, can)}기`);
        n = Math.max(1, can);
      }
    }
    // 에너지: 새 시설이 쓸 전력이 남는 전력(공사 중 발전 포함)을 넘으면 그만큼만 짓고, 모자란 몫은 다음 달 발전 수요로 넘긴다
    if (def.energy > 0 && nd.need !== 'energy') {
      const effB = facEff(s, base, best.fac);
      const per = def.energy / effB;
      const room = bal.energySupply - bal.energyDemand - energyCommitted;
      if (per * n > room) {
        s.op.energyPlan = (s.op.energyPlan ?? 0) + per * n - Math.max(0, room);
        if (nd.urgency < 3) {
          const fit = Math.max(1, Math.floor(Math.max(0, room) / per));
          if (fit < n) {
            checks.push(`전력 여유 ${fmt(Math.max(0, room))} → ${n}기 중 ${fit}기`);
            n = fit;
          }
        }
      }
      energyCommitted += per * n;
    }
    const labor = Math.max(2, Math.round((def.cost[0] + def.cost[1] + def.cost[2] / 10) / 40)) * n;
    if (labor > laborBudget && nd.urgency < 3 && started > 0) return 'stop';
    // 일손이 없어 멈춘 공사가 쌓이면 새 공사를 열지 않는다(자재만 묶이고 아무것도 완공되지 않는 교착). 생존 공사는 6곳까지
    if (stalled >= (nd.urgency >= 3 ? 6 : 3)) return 'stop';
    const st = startBuild(s, base, best.fac, n, checks.length ? `${why} (검토: ${checks.join(', ')})` : why);
    if (!st) return 'next';
    if (['resource', 'industry', 'energy', 'bio', 'science', 'obs', 'transport'].includes(def.cat)) opBudget -= def.labor * n;
    st.pri = nd.urgency + (best.fac === 'chipfab' || best.fac === 'smelter' ? 1 : 0);
    started++;
    laborBudget -= labor;
    for (const r of Object.keys(st.need) as ResId[]) outstanding[r] += (st.need[r] ?? 0) - (st.got[r] ?? 0);
    s.decisions.push({ m: s.m, what: `${base.name}: ${facName(best.fac)} +${n} 착공`, why: st.reason, score: best.score, trace });
    return 'ok';
  };

  // 긴급도가 먼저, 같으면 방침 가중. 정전 중에는 에너지가 맨 앞
  // 이야기 엔진: 효과 여지·상황 표시를 위해 운영자 자신의 긴급도를 남긴다(우선권을 얹기 전)
  s.op.needUrg = Object.fromEntries(needs.map((n) => [n.need, n.urgency]));
  // 우선권 달(5-4 ①): 방침 범주 필요의 긴급도를 2.5로(생존 3보다 아래). 위기 모드면 긴급도 3만 지으므로 쓰이지 못한다
  const prioNeedSet = new Set(prioBuild.flatMap((c) => PRIO_NEEDS[c]));
  for (const nd of needs) if (prioNeedSet.has(nd.need) && nd.urgency < 2.5) {
    nd.urgency = 2.5;
    nd.why += ' [방침 우선권]';
  }
  if (prioNeedSet.size && crisis) prioBlocked(s, '위기 모드: 생존 공사만');
  // 연속 보정(5-4 ②): 긴급도가 같으면 방침 범주가 이긴다
  const dirNeeds = new Set(prioCats(s).flatMap((c) => PRIO_NEEDS[c]));
  const wn = wNow(s);
  const pw = (n: Need) => s.policy[CAT_OF[n]] * (dirNeeds.has(n) ? 1 + wn : 1);
  needs.sort((a, b) => (b.need === 'energy' && s.op.energyCut > 0 ? 1 : 0) - (a.need === 'energy' && s.op.energyCut > 0 ? 1 : 0) || b.urgency - a.urgency || pw(b.need) - pw(a.need));
  const unmet: Need[] = [];
  const newBodies = new Set<string>();
  // 식량을 더 만들 자리가 하나도 없는 달(공간 한계)을 센다. 사람의 출산 판단이 이것을 본다(11-6)
  let noRoomFood = false;
  for (const nd of needs) {
    if (started >= maxStarts) break;
    if (crisis && nd.urgency < 3) continue;
    if (s.sites.some((x) => x.fac && PRODUCERS[nd.need].includes(x.fac) && x.startM === s.m)) continue;
    const cands: Cand[] = [];
    for (const fac of PRODUCERS[nd.need]) {
      const def = FAC[fac];
      if (def.manual) continue;
      // 플라즈마 정련소는 스웜 첫 고리(3단계)가 돈 뒤에 짓는다(v0.16.2, 8-3·17-2: 전력이 흔해져야 쓸 수 있다)
      if (fac === 'plasma' && !s.proj?.ring) continue;
      if (fac === 'swarm' && !s.bases.some((b) => b.kind === 'swarm')) {
        const near = Object.entries(bal.surfaceEnergy).some(([b, e]) => e > (s.world.bodies[b]?.heatCap ?? Infinity) * 0.7);
        if (!near) continue;
      }
      for (const l of locs) {
        const c = scoreCand(s, nd.need, fac, l, nd.gap, bal, centers);
        if (c) cands.push(c);
      }
    }
    if (!cands.length) {
      unmet.push(nd.need);
      if (nd.need === 'food') noRoomFood = true;
      continue;
    }
    cands.sort((a, b) => b.score - a.score);
    let placed = false;
    for (const best of cands.slice(0, 4)) {
      const r = tryPlace(best, cands, nd);
      if (r === 'ok') {
        placed = true;
        break;
      }
      if (r === 'stop') break;
    }
    if (!placed) unmet.push(nd.need);
  }

  s.op.foodNoRoom = noRoomFood ? (s.op.foodNoRoom ?? 0) + 1 : 0;

  // ---- 공간이 찬 거점(85% 이상) 미리 넓히기
  for (const b of s.bases) {
    if (b.kind === 'ship' || b.kind === 'swarm' || started >= maxStarts) continue;
    if (crisis) break;
    if (spaceFree(s, b) / b.space < 1 - OP.spaceTrigger && !s.sites.some((x) => x.kind === 'space' && x.base === b.id)) {
      const st = startSpace(s, b, Math.max(OP.spaceMin, b.space * spaceFracOf(b.space)), `공간 ${Math.round(OP.spaceTrigger * 100)}% 사용`);
      if (st) {
        st.pri = 2;
        started++;
        s.decisions.push({ m: s.m, what: `${b.name} 공간 확장 +${Math.round(st.cap)}`, why: `공간 ${Math.round(OP.spaceTrigger * 100)}% 이상 사용` });
      }
    }
  }

  // ---- 탐사(12-4)
  const maxMissions = 1 + Math.floor(s.drones / 400);
  // 탐사 확대 방침의 우선권 달(5-4): 간격 3 → 1개월, 문턱 0.3 → 0.1, 동시 미션 +1.
  // 칩 압박 중에는 희소 원소 천체만, 칩 비축 조건을 채울 때만 탐사한다(기획자 결정: 칩 압박 중 탐사 예외)
  // 새 거점 개척 방침의 우선권 달(v0.11.3): 필요가 새 자리를 고르지 않아도, 세우는 중인 새 거점이 없으면 가장 넓은 후보 천체에 기지를 착수한다.
  // 없으면 방침이 거의 아무것도 착공하지 못했다(평가를 '착공'으로 바꾼 뒤 18판 662번 중 착공 20번)
  if (prioHit(s, 'newbase') && !crisis && !s.sites.some((x) => x.kind === 'newbase')) {
    const t = settleTargets(s)[0];
    const nBases = s.bases.filter((b) => b.kind !== 'ship' && b.kind !== 'swarm').length;
    if (!t) prioBlocked(s, '새 거점 후보 천체 없음');
    else if (chip.tight) prioBlocked(s, '칩 압박: 새 거점 보류');
    else if (sp.awake / (nBases + 1) < 35) prioBlocked(s, '사람이 모자라 새 거점 보류');
    else {
      const st = startNewBase(s, t, 'surface', 'outpost', '새 거점 개척 방침', { h: s.laborUse.humanAvail * 0.3, d: s.laborUse.droneAvail * 0.3, a: s.laborUse.androidAvail * 0.3 });
      if (st) {
        st.pri = 1.5;
        s.decisions.push({ m: s.m, what: `새 거점 착수: ${s.world.bodies[t]?.name ?? t} 기지`, why: '새 거점 개척 방침(우선권 달)' });
      }
    }
  }
  const pe = prioHit(s, 'explore');
  const rareOnly = chip.tight && pe && chipReserveOk(s);
  if (pe && chip.tight && !rareOnly) prioBlocked(s, '칩 압박: 칩 비축 조건 미달');
  if (pe && crisis) prioBlocked(s, '위기 모드');
  if ((!chip.tight || rareOnly) && !(pe && crisis) && s.m >= 3 && s.missions.length < maxMissions + (pe ? 1 : 0) && s.m - s.op.lastExploreM >= (pe ? 1 : 3)) {
    const wantRes = new Set<string>([...unmet, ...needs.filter((x) => x.urgency >= 1).map((x) => x.need)]);
    let best: { id: string; v: number } | undefined;
    for (const b of Object.values(s.world.bodies)) {
      if (s.explored[b.id] || s.missions.some((m) => m.body === b.id)) continue;
      if (rareOnly && !rareBody(s, b.id)) continue;
      let v = 0;
      let wantB = false;
      for (const k of ['base', 'vol', 'rare', 'fis', 'n2'] as const) {
        const g = { S: 1.5, A: 1.2, B: 1, C: 0.6, D: 0.3, E: 0.1, '-': 0 }[b.grades[k]];
        v += g * (wantRes.has(k) ? 1.5 : 0.4);
        if (wantRes.has(k) && g >= 1) wantB = true;
      }
      // 방침 없이 스스로 하는 탐사(v0.14.1)는 지금 모자란 자원이 B 등급 이상인 천체만. 나머지는 선택지(탐사 확대·지정 탐사)의 몫
      if (!pe && !wantB) continue;
      if (b.giant) v += (b.grades.he3 === 'A' ? 1 : 0.4) * (s.tech.level >= 3 ? 1 : 0.3);
      if (['mask', 'ocean', 'pressure'].includes(b.type)) v += 1;
      const months = s.world.systems[b.system]?.monthsHub ?? 1;
      v /= 1 + months / 12;
      if (!best || v > best.v) best = { id: b.id, v };
    }
    if (best && best.v > (pe ? 0.1 : OP_AUTO_EXPLORE) && startExplore(s, best.id, `탐사 가치 ${best.v.toFixed(2)}${pe ? ' [방침 우선권]' : ''}`)) {
      s.op.lastExploreM = s.m;
      s.decisions.push({ m: s.m, what: `탐사 미션: ${s.world.bodies[best.id].name}`, why: `가치 ${best.v.toFixed(2)}(필요 자원: ${[...wantRes].join(', ') || '없음'})` });
    }
  }

  // ---- 연구소(8-13): 연구 인원을 성인의 일정 비율로 맞춘다. 유틸리티 점수가 아니라 규칙으로 정한다
  if (!crisis && !chip.tight && s.op.energyCut <= 0) {
    const sp = popSplit(s);
    const below = s.research < researchNeed(s, Math.max(RESEARCH.packetFloor, leapMul(s)));
    const share = (below ? RESEARCH.staffShare.below : RESEARCH.staffShare.above) * (1 + 0.25 * so.axes.expand / 100) * (1 + knob(s, 'researchShare'));
    const targetCap = (sp.adults * share) / FAC.lab.labor;
    const haveCap = s.bases.reduce((a, b) => a + (b.fac.lab?.cap ?? 0), 0) + s.sites.filter((x) => x.fac === 'lab').reduce((a, x) => a + x.cap, 0);
    const gap = targetCap - haveCap;
    // 꾸러미 연구소(v0.14, 2050)는 목표 인원이 1기에 못 미쳐도 처음 하나를 세운다
    const kitLab = (s.kits.lab ?? 0) > 0 && haveCap < 1;
    if (gap >= 1 || kitLab) {
      // 사람이 가장 많이 사는 거점(개척선 제외) 중 자리가 있는 곳. 한 달에 최대 2기
      const n = Math.max(1, Math.min(2, Math.floor(gap)));
      const cands = s.bases.filter((b) => b.kind !== 'ship' && b.kind !== 'swarm' && spaceFree(s, b) >= FAC.lab.space * n).sort((a, b) => b.residents - a.residents);
      const base = cands[0];
      if (base) {
        const c = buildCost(FAC.lab, base, n);
        const free = (r: ResId) => s.stock[r] - (c[r] ?? 0);
        // 자재를 다 모을 수 있고, 칩은 '버티는 데 드는 칩' 6개월분을 남긴다
        if (kitLab || (free('alloy') >= 0 && free('goods') >= 0 && free('chip') >= chip.load * Math.max(1, 6 + knob(s, 'labChipMonths')))) {
          const why = kitLab ? '개척선 화물의 연구소 꾸러미(첫 연구소)' : `연구 인원 목표 ${fmt(sp.adults * share)}명(성인 ${fmt(sp.adults)} × ${(share * 100).toFixed(1)}%, ${below ? '다음 기준 전' : '기준 넘음'}), 연구소 ${haveCap.toFixed(1)}기 → ${targetCap.toFixed(1)}기`;
          if (startBuild(s, base, 'lab', n, why)) s.decisions.push({ m: s.m, what: `${base.name}: 연구소 +${n} 착공`, why });
        }
      }
    }
  }

  // ---- 기술 도약(8-11)
  s.op.leapWait = false;
  if (s.tech.level < 3 && !s.tech.leap) {
    // 월 비용은 '지금 시작하면' 정해질 값(시설 건설비의 비율 ÷ 기간, 발전량의 비율)
    const L = leapPlan(s);
    // 준비 몫(prep)은 수요에서 빼고 잉여를 본다
    const surA = bal.supply.alloy - (bal.demand.alloy - bal.prep.alloy);
    const surC = bal.supply.chip - (bal.demand.chip - bal.prep.chip);
    const surE = bal.energySupply - (bal.energyDemand - bal.prep.energy);
    const surP = bal.supply.parts - (bal.demand.parts - bal.prep.parts);
    const okAlloy = surA >= L.cost.alloy * 1.5;
    const okChip = surC >= L.cost.chip * 1.5;
    const okParts = surP >= L.cost.parts * 1.5;
    const okE = surE >= L.energy * 1.5;
    s.op.surplusMonths.alloy = okAlloy && okChip && okParts && okE ? (s.op.surplusMonths.alloy ?? 0) + 1 : 0;
    // 연구 조건(8-13): 연구가 기준(간소화 패킷 배율 적용) 이상이어야 한다. 도약에 쓰지 않는다
    const needR = researchNeed(s, Math.max(RESEARCH.packetFloor, L.mul));
    const okR = s.research >= needR;
    const okRes = (s.op.surplusMonths.alloy ?? 0) >= 12 && s.stock.alloy >= L.cost.alloy * 6 && s.stock.chip >= L.cost.chip * 6 && s.stock.parts >= L.cost.parts * 6;
    s.op.leapWait = okRes && !okR;
    if (okRes && !okR && s.m % 12 === 0) {
      s.decisions.push({ m: s.m, what: `기술 도약 대기 T${s.tech.level}→T${s.tech.level + 1}`, why: `자원 조건은 충족, 연구 ${fmt(s.research)} / 기준 ${fmt(needR)}` });
    }
    if (okRes && okR) {
      const why = `연구 ${fmt(s.research)} ≥ ${fmt(needR)}, 잉여 12개월(합금 ${fmt(surA)} ≥ ${fmt(L.cost.alloy)}×1.5, 부품 ${fmt(surP)} ≥ ${fmt(L.cost.parts)}×1.5, 첨단 ${fmt(surC)} ≥ ${fmt(L.cost.chip)}×1.5, 에너지 ${fmt(surE)} ≥ ${fmt(L.energy)}×1.5), 비축 6개월분`;
      const what = `기술 도약 시작 T${s.tech.level}→T${s.tech.level + 1}(${L.months}개월, 월 합금 ${fmt(L.cost.alloy)}·부품 ${fmt(L.cost.parts)}·첨단 ${fmt(L.cost.chip)}·에너지 ${fmt(L.energy)})`;
      startLeap(s, why);
      s.decisions.push({ m: s.m, what, why, trace: { factors: [{ name: '시설·거점 건설비(합금/부품/첨단)', value: `${fmt(L.value.alloy)} / ${fmt(L.value.parts)} / ${fmt(L.value.chip)}` }, { name: '기간', value: `${L.months}개월` }] } });
    }
  }
  if (s.decisions.length > 4000) s.decisions.splice(0, s.decisions.length - 4000);
}
