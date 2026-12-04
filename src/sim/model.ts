// 공통 계산: 효율, 모디파이어, 비용, 공간, 인구 묶음.

import { BASES, ENV, FAC, GRADE_COEF, TIER_COEF, type BaseKind, type FacDef, type Res, type ResId } from './data';
import type { Base, Modifier, SimState } from './types';
import type { GradeKey } from './world';

// ---------------------------------------------------------------- 모디파이어(15-1)

export function modActive(md: Modifier, m: number): boolean {
  const d = md.duration;
  if (d === 'permanent') return true;
  if ('months' in d) return m < d.startM + d.months;
  if ('decayPerYear' in d) return 1 - d.decayPerYear * ((m - d.startM) / 12) > 0;
  return true;
}

/** 상쇄 모디파이어까지 반영한 '효과 강도'(0~1 이상) */
function strength(s: SimState, md: Modifier): number {
  let k = 1;
  for (const c of s.modifiers) if (c.target.kind === 'modifier' && c.target.modifierId === md.id && modActive(c, s.m)) k *= c.value;
  const d = md.duration;
  if (d !== 'permanent' && 'decayPerYear' in d) k *= Math.max(0, 1 - d.decayPerYear * ((s.m - d.startM) / 12));
  return k;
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

export function facEff(s: SimState, base: Base, type: string): number {
  const def = FAC[type];
  const e = s.world.era.e;
  let v = e * tierCoef(s, def.tier) * modMul(s, 'efficiency') * modMul(s, 'facilityEff', type);
  // 8-12 B: 미세중력 공정
  if ((type === 'smelter' || type === 'chipfab') && (base.env === 'E6' || base.env === 'E7')) v *= 1.3;
  return Math.max(e * 0.5 * tierCoef(s, def.tier), Math.min(e * 1.6, v));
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

export function buildCost(def: { cost: [number, number, number] }, base: { env: keyof typeof ENV }, n = 1): Res {
  const em = ENV[base.env];
  return { base: def.cost[0] * em.base * n, alloy: def.cost[1] * em.alloy * n, chip: def.cost[2] * em.chip * n };
}

export function buildMonths(months: number, env: keyof typeof ENV): number {
  return Math.max(1, Math.ceil(months * ENV[env].months));
}

export function buildLabor(cost: [number, number, number]): number {
  return Math.max(2, Math.round((cost[0] + cost[1] + cost[2] / 10) / 40));
}

export function upkeepOf(def: FacDef, base: Base): { alloy: number; chip: number } {
  const em = ENV[base.env];
  return { alloy: def.cost[1] * em.alloy * 0.003 * em.upkeep, chip: def.cost[2] * em.chip * 0.003 * em.upkeep };
}

/**
 * 칩 압박: 칩 비축이 '버티는 데 드는 칩(시설 유지보수 + 기계 유지비)' 6개월분보다 적거나,
 * 지난달 순소모로 6개월 안에 바닥나거나, 유지보수가 이미 모자라면 참이다.
 * 압박 중에는 칩 공장을 일손·전력에서 앞세우고, 탐사·드론 생산·새 거점 같은 미룰 수 있는 칩 지출을 미룬다.
 */
export function chipPressure(s: SimState): { tight: boolean; load: number; months: number; drain: number } {
  let load = s.drones * 0.5 + s.androids * 3;
  for (const b of s.bases) for (const f of Object.values(b.fac)) load += upkeepOf(FAC[f.type], b).chip * f.cap;
  const drain = Math.max(0, s.lastFlow.chip.use - s.lastFlow.chip.prod);
  const months = s.stock.chip / Math.max(1, load);
  // 비축 상한이 '최대 생산 6개월분'이므로 기준도 6개월 안쪽으로 둔다(12개월로 두면 큰 정착지는 늘 압박으로 읽힌다)
  const tight = s.stock.chip < load * 6 || (drain > 0 && s.stock.chip / drain < 6) || s.op.upkeepShort > 0;
  return { tight, load, months, drain };
}

export function baseDef(kind: BaseKind) {
  return BASES[kind];
}

// ---------------------------------------------------------------- 공간

export function spaceUsed(s: SimState, base: Base): number {
  let u = 0;
  for (const f of Object.values(base.fac)) u += FAC[f.type].space * f.cap;
  if (base.kind === 'ship') u += s.people.dormant;
  for (const st of s.sites) if (st.base === base.id && (st.kind === 'build' || st.kind === 'relocate') && st.fac) u += FAC[st.fac].space * st.cap;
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

export function capOf(s: SimState, key: 'housing' | 'childcare' | 'medical' | 'wombs'): number {
  let v = 0;
  for (const b of s.bases) for (const f of Object.values(b.fac)) {
    const d = FAC[f.type];
    const per = d[key];
    if (per) v += per * f.cap * (key === 'wombs' ? 1 : f.active);
  }
  return v;
}

export function aiCap(s: SimState, system: string): number {
  let v = s.aiBase[system] ?? 0;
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

export const resZero = (): Record<ResId, number> => ({ base: 0, vol: 0, rare: 0, fis: 0, n2: 0, alloy: 0, prop: 0, fuel: 0, ffuel: 0, goods: 0, chip: 0, food: 0 });

export function event(s: SimState, kind: import('./types').CodeEvent['kind'], text: string, extra: Partial<import('./types').CodeEvent> = {}) {
  const ev = { id: `e${s.nextId++}`, m: s.m, kind, text, ...extra };
  s.events.push(ev);
  s.monthEvents.push(ev);
  return ev;
}

export const facName = (t: string) => FAC[t]?.name ?? t;
export const gradeCoefOf = (g: string) => GRADE_COEF[g as keyof typeof GRADE_COEF] ?? 0;
