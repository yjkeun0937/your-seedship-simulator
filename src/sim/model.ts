// 공통 계산: 효율, 모디파이어, 비용, 공간, 인구 묶음.

import { BASES, ENV, FAC, GRADE_COEF, PARTS, RESEARCH, SPACE_ENV, TIER_COEF, UPKEEP_RATE, type BaseKind, type EnvGrade, type FacDef, type Res, type ResId } from './data';
import { OP } from './tuning';
import type { Base, Modifier, SimState } from './types';
import type { GradeKey } from './world';

// ---------------------------------------------------------------- 모디파이어(15-1)

export function modActive(md: Modifier, m: number): boolean {
  const d = md.duration;
  if (d === 'permanent') return true;
  if ('months' in d) return m < d.startM + d.months;
  if ('ramp' in d) return m < d.ramp.startM + d.ramp.months || d.ramp.to !== 0;
  if ('decayPerYear' in d) return 1 - d.decayPerYear * ((m - d.startM) / 12) > 0;
  return true;
}

/** 상쇄 모디파이어까지 반영한 '효과 강도'(0~1 이상) */
// 상쇄 모디파이어 곱을 달·목록 길이별로 한 번만 센다(모디파이어가 수백 개로 늘면 매번 훑는 비용이 컸다)
const counterCache = new WeakMap<SimState, { m: number; len: number; k: Map<string, number> }>();
function counterOf(s: SimState, id: string): number {
  let c = counterCache.get(s);
  if (!c || c.m !== s.m || c.len !== s.modifiers.length) {
    const k = new Map<string, number>();
    for (const x of s.modifiers) {
      if (x.target.kind !== 'modifier' || !x.target.modifierId || !modActive(x, s.m)) continue;
      k.set(x.target.modifierId, (k.get(x.target.modifierId) ?? 1) * x.value);
    }
    c = { m: s.m, len: s.modifiers.length, k };
    counterCache.set(s, c);
  }
  return c.k.get(id) ?? 1;
}

function strength(s: SimState, md: Modifier): number {
  let k = counterOf(s, md.id);
  const d = md.duration;
  if (d !== 'permanent' && 'decayPerYear' in d) k *= Math.max(0, 1 - d.decayPerYear * ((s.m - d.startM) / 12));
  return k;
}

/** 선형 램프 모디파이어의 지금 값(v0.14: 생존 열망). 램프가 아니면 value */
export function modValue(md: Modifier, m: number): number {
  const d = md.duration;
  if (d !== 'permanent' && 'ramp' in d) {
    const t = Math.max(0, Math.min(1, (m - d.ramp.startM) / Math.max(1, d.ramp.months)));
    return d.ramp.from + (d.ramp.to - d.ramp.from) * t;
  }
  return md.value;
}

/**
 * 생존 열망(v0.14, 긴급 출발): 사람의 마음에 걸리는 나쁜 효과를 줄이는 비율(0~0.75).
 * 사기 목표의 음수 항, 결속·정당성의 음수 기억, 비상 근무의 정당성 불이익에 (1 − 이 값)을 곱한다
 */
export function survivalDrive(s: SimState): number {
  let v = 0;
  for (const md of s.modifiers) if (md.target.kind === 'harm' && modActive(md, s.m)) v = Math.max(v, modValue(md, s.m));
  return Math.max(0, Math.min(0.95, v));
}

/** kind(와 시설)에 걸린 곱 모디파이어의 곱 */
export function modMul(s: SimState, kind: Modifier['target']['kind'], facility?: string, risk?: string): number {
  let v = 1;
  for (const md of s.modifiers) {
    if (md.target.kind !== kind || md.op !== 'mul' || !modActive(md, s.m)) continue;
    if (md.target.facility && md.target.facility !== facility) continue;
    if (md.target.risk && md.target.risk !== risk) continue;
    v *= 1 + (md.value - 1) * strength(s, md);
  }
  return v;
}

export function modAdd(s: SimState, kind: Modifier['target']['kind']): number {
  let v = 0;
  for (const md of s.modifiers) {
    if (md.target.kind !== kind || md.op !== 'add' || !modActive(md, s.m)) continue;
    v += md.value * strength(s, md);
  }
  return v;
}

export function addMod(s: SimState, md: Omit<Modifier, 'id' | 'startM'>): Modifier {
  const full: Modifier = { ...md, id: `md${s.nextId++}`, startM: s.m };
  s.modifiers.push(full);
  return full;
}

// ---------------------------------------------------------------- 효율(8-10, 8-11)

export function tierCoef(s: SimState, tier: number): number {
  const gap = tier - s.tech.level;
  if (gap <= 0) return 1;
  const now = TIER_COEF[Math.min(2, gap)];
  const lp = s.tech.leap;
  if (!lp) return now;
  const next = TIER_COEF[Math.min(2, gap - 1)];
  return now + (next - now) * lp.progress;
}

const SHADE_TYPES = ['solar', 'greenhouse', 'openfarm'];

/** 행성 차광이 남은 몫(1이면 없음). 1 − frac × 남은 비율 */
export function shadeMul(s: SimState): number {
  const sh = s.proj?.shade;
  if (!sh) return 1;
  const left = 1 - (s.m - sh.startM) / Math.max(1, sh.months);
  return left <= 0 ? 1 : 1 - sh.frac * left;
}

export function facEff(s: SimState, base: Base, type: string): number {
  const def = FAC[type];
  const e = s.world.era.e;
  // 연구 보너스 b는 시대 e에 더한다(8-10, 8-13). 하한·상한은 시대 e 기준 그대로
  let v = (e + researchBonus(s)) * tierCoef(s, def.tier) * modMul(s, 'efficiency') * modMul(s, 'facilityEff', type);
  // 8-12 B: 미세중력 공정
  if ((type === 'smelter' || type === 'chipfab') && (base.env === 'E6' || base.env === 'E7')) v *= 1.3;
  // v0.15: 우주 조선소 공작 공장(대형 가공·용접 로봇)
  if (base.workshop && (type === 'smelter' || type === 'chipfab' || type === 'partsfab')) v *= 1.15;
  // v0.16.2: 스웜 구획이 모항 하늘의 햇빛을 가린다(행성 차광). 모항 지표의 태양광·온실·개방 농지만
  if (s.proj?.shade && base.loc === 'surface' && base.body === s.world.home && SHADE_TYPES.includes(type)) v *= shadeMul(s);
  return Math.max(e * 0.5 * tierCoef(s, def.tier), Math.min(e * 1.6, v));
}

// ---------------------------------------------------------------- 연구(8-13)

/** 연구 보너스 b = bonusK × log2(1 + R / bonusRef). 연구 0이면 0, 두 배마다 +bonusK */
export function researchBonus(s: SimState): number {
  return RESEARCH.bonusK * Math.log2(1 + Math.max(0, s.research) / RESEARCH.bonusRef);
}

/** 다음 등급 도약에 필요한 연구(간소화 패킷 배율 적용). T3면 Infinity */
export function researchNeed(s: SimState, mul = 1): number {
  if (s.tech.level >= 3) return Infinity;
  return RESEARCH.threshold[(s.tech.level + 1) as 2 | 3] * mul;
}

// ---------------------------------------------------------------- 채취·태양

export function extractCoef(s: SimState, base: Base, def: FacDef): number {
  if (!def.extract) return 1;
  const b = s.world.bodies[base.body];
  if (!b) return 0;
  const key = def.extract as GradeKey;
  return GRADE_COEF[b.grades[key]] ?? 0;
}

export function solarFactor(s: SimState, base: Base, def: FacDef): number {
  if (!def.solar) return 1;
  if (def.solar === 'swarm') return s.world.swarmFlux * (s.world.lum > 0 ? 1 : 0);
  const b = s.world.bodies[base.body];
  const flux = b?.flux ?? 1;
  return def.solar === 'surface' ? flux * (b?.transmit ?? 1) : flux;
}

// ---------------------------------------------------------------- 비용(7-1, 8-0)

/** 전자 부품 열 c(용량 1, 환경 배율 적용 전)를 부품·첨단으로 나눈다(PARTS) */
export function splitElec(c: number, adv: boolean | undefined, env: keyof typeof ENV): { parts: number; chip: number } {
  const em = ENV[env].chip;
  const space = SPACE_ENV.includes(env as EnvGrade) ? PARTS.spaceChip : 0;
  const parts = (adv ? PARTS.advParts : PARTS.general) * c * em;
  const chip = ((adv ? PARTS.advChip : 0) + space) * c * em;
  return { parts, chip };
}

export function buildCost(def: { cost: [number, number, number]; costExtra?: Res; adv?: boolean }, base: { env: keyof typeof ENV }, n = 1): Res {
  const em = ENV[base.env];
  const e = splitElec(def.cost[2], def.adv, base.env);
  const c: Res = { base: def.cost[0] * em.base * n, alloy: def.cost[1] * em.alloy * n, parts: e.parts * n, chip: e.chip * n };
  // 다른 파생 자원(연구소의 소비재 등)은 기반 광물 환경 배율을 쓴다
  for (const [r, v] of Object.entries(def.costExtra ?? {}) as [ResId, number][]) c[r] = (c[r] ?? 0) + v * em.base * n;
  return c;
}

export function buildMonths(months: number, env: keyof typeof ENV): number {
  return Math.max(1, Math.ceil(months * ENV[env].months));
}

export function buildLabor(cost: [number, number, number]): number {
  return Math.max(2, Math.round((cost[0] + cost[1] + cost[2] / 10) / 40));
}

export function upkeepOf(def: FacDef, base: Base): { alloy: number; parts: number; chip: number } {
  const em = ENV[base.env];
  const rate = def.upkeepRate ?? UPKEEP_RATE;
  const e = splitElec(def.cost[2], def.adv, base.env);
  return { alloy: def.cost[1] * em.alloy * rate * em.upkeep, parts: e.parts * rate * em.upkeep, chip: e.chip * rate * em.upkeep };
}

/**
 * 칩 압박: 첨단 부품이나 부품의 비축이 '버티는 데 드는 양(시설 유지보수 + 기계 유지비)' 6개월분보다 적거나,
 * 지난달 순소모로 6개월 안에 바닥나거나, 유지보수가 이미 모자라면 참이다(부품 분리 뒤에는 둘 중 하나라도).
 * 압박 중에는 그 공장을 일손·전력에서 앞세우고, 탐사·드론 생산·새 거점 같은 미룰 수 있는 지출을 미룬다.
 */
export function chipPressure(s: SimState): { tight: boolean; load: number; months: number; drain: number; chipTight: boolean; partsTight: boolean; partsLoad: number } {
  let load = s.drones * PARTS.droneChip + s.androids * OP.androidChip;
  let partsLoad = s.drones * PARTS.droneParts;
  for (const b of s.bases) for (const f of Object.values(b.fac)) {
    const u = upkeepOf(FAC[f.type], b);
    load += u.chip * f.cap;
    partsLoad += u.parts * f.cap;
  }
  const drain = Math.max(0, s.lastFlow.chip.use - s.lastFlow.chip.prod);
  const pDrain = Math.max(0, s.lastFlow.parts.use - s.lastFlow.parts.prod);
  const months = s.stock.chip / Math.max(1, load);
  // 비축 상한이 '최대 생산 6개월분'이므로 기준도 6개월 안쪽으로 둔다(12개월로 두면 큰 정착지는 늘 압박으로 읽힌다)
  const chipTight = s.stock.chip < load * 6 || (drain > 0 && s.stock.chip / drain < 6);
  const partsTight = s.stock.parts < partsLoad * 6 || (pDrain > 0 && s.stock.parts / pDrain < 6);
  const tight = chipTight || partsTight || s.op.upkeepShort > 0;
  return { tight, load, months, drain, chipTight, partsTight, partsLoad };
}

export function baseDef(kind: BaseKind) {
  return BASES[kind];
}

// ---------------------------------------------------------------- 공간

export function spaceUsed(s: SimState, base: Base): number {
  let u = 0;
  for (const f of Object.values(base.fac)) u += FAC[f.type].space * (f.cap + (f.broken ?? 0));
  if (base.kind === 'ship') u += s.people.dormant;
  for (const st of s.sites) if (st.base === base.id && (st.kind === 'build' || st.kind === 'relocate') && st.fac && !st.repair) u += FAC[st.fac].space * st.cap;
  return u;
}

export function spaceFree(s: SimState, base: Base): number {
  return base.space - spaceUsed(s, base);
}

/** 천체의 지표 거점 공간 합 */
export function bodySpaceUsed(s: SimState, body: string): number {
  return s.bases.filter((b) => b.body === body && b.loc === 'surface').reduce((a, b) => a + b.space, 0);
}

// ---------------------------------------------------------------- 사람

export function popSplit(s: SimState): { children: number; adults: number; elders: number; women: number; awake: number } {
  const c = s.people.cohorts;
  let children = 0, adults = 0, elders = 0, women = 0;
  for (let a = 0; a < c.length; a++) {
    if (a < 18) children += c[a];
    else if (a < 65) adults += c[a];
    else elders += c[a];
    if (a >= 20 && a <= 44) women += c[a] * 0.5;
  }
  return { children, adults, elders, women, awake: children + adults + elders };
}

export function thawingCount(s: SimState): number {
  return s.people.thawing.reduce((a, t) => a + t.n, 0);
}

export function gestating(s: SimState): number {
  return s.gest.reduce((a, g) => a + g.n, 0);
}

/** 거점 본부(6-3, v0.14)의 기술 수준 배율: T1 ×1.0 · T2 ×1.2 · T3 ×1.4(도약이 끝나는 달에 바뀐다) */
export function hqMul(s: SimState): number {
  return s.tech.level >= 3 ? 1.4 : s.tech.level === 2 ? 1.2 : 1.0;
}

/** 본부 거주 인원(1기) */
export const hqHousing = (s: SimState) => (FAC.hq.housing ?? 5) * hqMul(s);

/**
 * 한 거점의 주거 정원(사람 수). active: 가동률을 곱한다. min: 가동률 하한(인구 배분용).
 * 거주 시설(용량 1 = 20명)과 거점 본부(5명 × 기술 배율)를 더한다
 */
export function housingAt(s: SimState, b: Base, active = true, min = 0): number {
  const h = b.fac.housing;
  const q = b.fac.hq;
  const ha = h ? h.cap * (FAC.housing.housing ?? 20) * (active ? Math.max(min, h.active) : 1) : 0;
  const qa = q ? q.cap * hqHousing(s) * (active ? Math.max(min, q.active) : 1) : 0;
  return ha + qa;
}

export function capOf(s: SimState, key: 'housing' | 'childcare' | 'medical' | 'wombs' | 'comfort'): number {
  let v = 0;
  for (const b of s.bases) for (const f of Object.values(b.fac)) {
    const d = FAC[f.type];
    const per = f.type === 'hq' && key === 'housing' ? hqHousing(s) : d[key];
    if (per) v += per * f.cap * (key === 'wombs' ? 1 : f.active);
  }
  return v;
}

/** 모든 천체계의 AI 용량 합(운영자 계획용 어림) */
export function aiTotalCap(s: SimState): number {
  let v = 0;
  for (const k of new Set([...Object.keys(s.aiBase), ...s.bases.map((b) => systemOf(s, b))])) v += aiCap(s, k);
  return v;
}

export function aiCap(s: SimState, system: string): number {
  // 카드(AI 자기 개선·AI 목표 표류, v0.14)는 개척선 AI 용량에 곱한다
  let v = (s.aiBase[system] ?? 0) * modMul(s, 'aiCap');
  for (const b of s.bases) {
    const sys = b.loc === 'star' ? 'star' : s.world.bodies[b.body]?.system;
    if (sys !== system) continue;
    const f = b.fac.compute;
    if (f) v += 50 * f.cap * f.active;
  }
  return v;
}

export function systemOf(s: SimState, base: Base): string {
  return base.loc === 'star' ? 'star' : s.world.bodies[base.body]?.system ?? s.world.homeSystem;
}

/** 우주 거점(v0.16.2): 궤도·심우주의 거점. 개척선·스웜은 아니다(E6·E7, 관제 센터와 같은 기준) */
export const isSpaceBase = (b: Base): boolean => (b.env === 'E6' || b.env === 'E7') && b.kind !== 'ship' && b.kind !== 'swarm';

/** 우주 엘리베이터가 운용 중인 천체계(v0.16.2, 17-2 추가 효과: 그 천체계 우주 거점 유지보수 −15%·거주 배수 −0.1) */
export function elevatorSystems(s: SimState): Set<string> {
  const out = new Set<string>();
  for (const d of s.proj?.done ?? []) {
    if (d.kind !== 'elevator') continue;
    const sys = s.world.bodies[d.body]?.system;
    if (sys) out.add(sys);
  }
  return out;
}

/** 스웜 첫 고리(구획 30개 이상)가 도는 동안 우주 거점은 레이저로 전력을 받는다(v0.16.2, 17-2 ②, 우주 거점 발전 수요 0) */
export const LASER_SEGS = 30;
export function laserFeed(s: SimState): boolean {
  if (!s.proj?.ring) return false;
  return (s.bases.find((b) => b.kind === 'swarm')?.fac.swarm?.cap ?? 0) >= LASER_SEGS;
}

export function locKey(base: Base): string {
  return base.loc === 'star' ? 'star' : `${base.loc}:${base.body}`;
}

export function gravityOf(s: SimState, base: Base): number {
  if (base.kind === 'habitat') return 1.0;
  if (base.kind === 'ship') return s.world.era.shipSpinG;
  if (base.loc !== 'surface') return 0;
  return s.world.bodies[base.body]?.gravity ?? 0;
}

export const fmt = (v: number) => {
  const a = Math.abs(v);
  if (a >= 1e9) return `${(v / 1e9).toFixed(2)}G`;
  if (a >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `${(v / 1e3).toFixed(1)}k`;
  return a >= 10 ? v.toFixed(0) : v.toFixed(2);
};

export const resZero = (): Record<ResId, number> => ({ base: 0, vol: 0, rare: 0, fis: 0, n2: 0, alloy: 0, prop: 0, fuel: 0, ffuel: 0, goods: 0, parts: 0, chip: 0, food: 0 });

export function event(s: SimState, kind: import('./types').CodeEvent['kind'], text: string, extra: Partial<import('./types').CodeEvent> = {}) {
  const ev = { id: `e${s.nextId++}`, m: s.m, kind, text, ...extra };
  s.events.push(ev);
  s.monthEvents.push(ev);
  return ev;
}

export const facName = (t: string) => FAC[t]?.name ?? t;
export const gradeCoefOf = (g: string) => GRADE_COEF[g as keyof typeof GRADE_COEF] ?? 0;
