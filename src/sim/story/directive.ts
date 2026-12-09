// 방침 모디파이어(5장): 세기 곡선, 반영률, 세 통로에서 읽는 값.
// 운영자·사건·사회 계산은 이 함수들로만 방침을 읽는다(이중 보정 방지 규칙 R4: 반영률은 w0에 한 번만).

import { chipPressure } from '../model';
import type { SimState } from '../types';
import type { Directive, DirectiveEffect, HumanRisk, OpKnob, PrioCat, SocietyKey } from './types';

/** 기준 세기(결정 3): 반영률 100%일 때 첫 달 w */
export const BASE_STRENGTH = 0.8;
/** 끝 세기 비율(결정 2): w0 0.8이면 끝 0.1 */
export const TAIL = 0.125;
/** 같은 방침을 연속으로 고르면 w0 × 0.7(결정 8) */
export const FATIGUE = 0.7;

/** 정당성 → 반영률(결정 3, 연속): 0.4 이하 50%, 0.7 이상 100% */
export function reflectionOf(legitimacy: number): number {
  return 0.5 + 0.5 * Math.max(0, Math.min(1, (legitimacy - 40) / 30));
}

/** 합의 성향의 표결 지연(10-2): 합의 축(−100~+100)이 양수인 만큼 최대 6개월 */
export function voteDelay(consensus: number): number {
  return Math.round((Math.max(0, consensus) / 100) * 6);
}

export function directiveOf(s: SimState): Directive | undefined {
  const d = s.story?.directive;
  if (!d || s.m >= d.startM + d.months) return undefined;
  return d;
}

/** 세기 곡선 w(t) = w0 × [tail + (1 − tail)(1 − t/T)²]. 표결 지연 중에는 0(결정 4: 지연 뒤 시작, 끝은 그대로) */
export function wAt(d: Directive, m: number): number {
  const t0 = d.startM + d.delayM;
  if (m < t0) return 0;
  const T = Math.max(1, d.months - d.delayM);
  const x = Math.max(0, Math.min(1, (m - t0) / T));
  return d.w0 * (d.tail + (1 - d.tail) * (1 - x) ** 2);
}

/** 효과별 세기: 일정형(flat)은 w0(지연 중 0), 나머지는 곡선(결정 5) */
function effW(s: SimState, d: Directive, e: DirectiveEffect): number {
  if ('flat' in e && e.flat) return s.m < d.startM + d.delayM ? 0 : d.w0;
  return wAt(d, s.m);
}

/** 이번 달 이 범주가 우선권 달인가(5-4 ①) */
export function prioHit(s: SimState, cat: PrioCat): boolean {
  const d = directiveOf(s);
  if (!d || !s.story?.prio?.hit) return false;
  return d.effects.some((e) => e.ch === 'prio' && e.cat === cat);
}

/** 우선권 달이었지만 생존·위기 규칙 때문에 쓰지 못했다(추적용) */
export function prioBlocked(s: SimState, why: string): void {
  if (s.story?.prio?.hit && !s.story.prio.blocked) s.story.prio.blocked = why;
}

/** 방침의 우선권 범주(연속 보정 ②에 쓴다) */
export function prioCats(s: SimState): PrioCat[] {
  const d = directiveOf(s);
  if (!d) return [];
  return d.effects.flatMap((e) => (e.ch === 'prio' ? [e.cat] : []));
}

/** 지금 세기(연속 보정용) */
export function wNow(s: SimState): number {
  const d = directiveOf(s);
  return d ? wAt(d, s.m) : 0;
}

/** 운영자 손잡이: Σ k·w(범주를 지정한 손잡이는 그 범주만) */
export function knob(s: SimState, k: OpKnob, cat?: PrioCat): number {
  const d = directiveOf(s);
  if (!d) return 0;
  let v = 0;
  for (const e of d.effects) if (e.ch === 'knob' && e.knob === k && (!e.cat || e.cat === cat)) v += e.k * effW(s, d, e);
  return v;
}

/** 사람이 원인인 사건 확률 배율(5-5) */
export function riskMul(s: SimState, r: HumanRisk): number {
  const d = directiveOf(s);
  if (!d) return 1;
  let v = 1;
  for (const e of d.effects) if (e.ch === 'risk' && e.risk === r) v *= Math.max(0, 1 + e.k * effW(s, d, e));
  return v;
}

/** 사회 목표값에 더하는 몫(5-6) */
export function societyAdd(s: SimState, key: SocietyKey): number {
  const d = directiveOf(s);
  if (!d) return 0;
  let v = 0;
  for (const e of d.effects) if (e.ch === 'society' && e.key === key) v += e.a * effW(s, d, e);
  return v;
}

/** 사람의 필요 배율(배급제). 부족률은 이 배급된 필요로 계산한다(결정 6 ①) */
export function needMul(s: SimState, res: 'food' | 'goods'): number {
  const d = directiveOf(s);
  if (!d) return 1;
  let v = 1;
  for (const e of d.effects) if (e.ch === 'need' && e.res === res) v *= Math.max(0.5, 1 + e.k * effW(s, d, e));
  return v;
}

// ---------------------------------------------------------------- 운영자와 함께 쓰는 판단

/** 우선권 범주 → 운영자 필요(Need) */
export const PRIO_NEEDS: Record<PrioCat, string[]> = {
  food: ['food'],
  parts: ['parts', 'chip', 'alloy'],
  energy: ['energy'],
  life: ['housing', 'childcare', 'medical'],
  // 여가 확충(v0.11.3): 쾌적 시설과 그 투입인 소비재
  leisure: ['amenity', 'goods'],
  safety: ['observatory', 'medical'],
  explore: [],
  newbase: [],
  // 의제 '인력 부족'(v0.14.1): 드론 우선 / 안드로이드 우선(v0.14.2에서 나눔)
  drones: ['drones'],
  androids: ['androids'],
};

/** 자원 → 여유분 손잡이 범주 */
export function catOfNeed(need: string): PrioCat | undefined {
  for (const [k, v] of Object.entries(PRIO_NEEDS) as [PrioCat, string[]][]) if (v.includes(need)) return k;
  return undefined;
}

const G: Record<string, number> = { S: 1.5, A: 1.2, B: 1, C: 0.6, D: 0.3, E: 0.1, '-': 0 };

/** 새 거점을 세울 만한 천체(탐사함, 거대 행성·소행성대 아님, 거점·공사 없음), 공간이 큰 순 */
export function settleTargets(s: SimState): string[] {
  return Object.values(s.world.bodies)
    .filter((b) => s.explored[b.id] && !b.giant && b.type !== 'belt' && !s.bases.some((x) => x.body === b.id) && !s.sites.some((x) => x.body === b.id))
    .sort((a, b) => b.space - a.space)
    .map((b) => b.id);
}

/** 희소 원소 천체(칩 압박 중 탐사 예외): 희소 등급 B 이상 */
export function rareBody(s: SimState, id: string): boolean {
  const b = s.world.bodies[id];
  return !!b && (G[b.grades.rare] ?? 0) >= 1;
}

/** 칩 압박 중 탐사의 비축 조건: 탐사선 몫(부품 300·첨단 50)을 낸 뒤에도 버티는 양 6개월분이 남아야 한다 */
export function chipReserveOk(s: SimState): boolean {
  const cp = chipPressure(s);
  return s.stock.chip - 50 >= cp.load * 6 && s.stock.parts - 300 >= cp.partsLoad * 6;
}
