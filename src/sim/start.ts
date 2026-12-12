// 시작 조건(v0.14, 통합 기획서 16장, 프로젝트 문서 `claude/v0.14-기획-결정.md` 2~4장):
// 개척선 항목 배수, 도착 운 단계와 카드(0.3.3 규칙을 새 엔진 효과로), 출발 여건 등급과 여건 보정 D.
//
// 카드는 판 시드에서 뽑는다(rng(시드, '도착 카드')). 그래서 시드·설정이 같으면 같은 카드가 나오고 기록 재실행이 맞다.

import { ERAS, FAC, GRADE_COEF, type EraYear, type ResId } from './data';
import { addMod, event, fmt } from './model';
import { between, rng } from './rng';
import type { SimState } from './types';
import type { World } from './world';
import { TECH_TARGETS } from './risks';
import { lifeFound } from './social';

// ---------------------------------------------------------------- 항목 배수(16-2)

export const MULT_KEYS = ['dormant', 'embryos', 'wombs', 'kit', 'drones', 'stock', 'reactor', 'foodMonths', 'hydro'] as const;
export type MultKey = (typeof MULT_KEYS)[number];
export const MULT_LABEL: Record<MultKey, string> = {
  dormant: '동면인', embryos: '배아', wombs: '인공자궁', kit: '시설 꾸러미', drones: '드론', stock: '비축', reactor: '발전기(원자로)', foodMonths: '식량 비축 개월', hydro: '수경 농장',
};
export const MULT_STEPS = [0.5, 0.75, 1, 1.5, 2];

// ---------------------------------------------------------------- 운 단계(16-4)

export type LuckLevel = '카드 없음' | '참담' | '불운' | '보통' | '다행' | '축복';
export const LUCK_LEVELS: LuckLevel[] = ['카드 없음', '참담', '불운', '보통', '다행', '축복'];
const LUCK_RANGE: Record<Exclude<LuckLevel, '카드 없음'>, [number, number]> = { 참담: [-60, -38], 불운: [-34, -14], 보통: [-10, 10], 다행: [14, 34], 축복: [38, 60] };

export interface StartConfig {
  /** 항목 배수(없으면 1) */
  mult?: Partial<Record<MultKey, number>>;
  /** 운 단계. '무작위'는 판 시드로 다섯 단계 중 하나 */
  luck?: LuckLevel | '무작위';
}

export interface CardRecord {
  id: string;
  name: string;
  kind: '행운' | '불행' | '양면';
  /** 크기(카드마다 단위가 다르다) */
  m: number;
  score: number;
  text: string;
  /** 지연 공개: 드러나는 달 */
  revealM?: number;
}

export interface QueuedCard { id: string; m: number; revealM: number }

export interface GradeResult {
  score: number;
  index: number;
  name: string;
  desc: string;
  bars: { label: string; value: number }[];
}

export interface StartInfo {
  mult: Record<MultKey, number>;
  luck: LuckLevel;
  cards: CardRecord[];
  /** 카드 총점 L(운 단계가 정한 목표에 맞춘 값) */
  cardTotal: number;
  grade: GradeResult;
  /** 여건 보정 D(판정 확률의 로지트 이동, −60~80) */
  D: number;
  dParts: { name: string; value: number }[];
  /** 카드 효과: 특이 광상 확률 배율, 지구 링크 가산 */
  depositMul?: number;
  linkBonus?: number;
}

export const normMult = (m?: Partial<Record<MultKey, number>>): Record<MultKey, number> =>
  Object.fromEntries(MULT_KEYS.map((k) => [k, m?.[k] ?? 1])) as Record<MultKey, number>;

// ---------------------------------------------------------------- 출발 여건 등급(16-3)

export const GRADE_NAMES = ['불합리한 출발', '가혹한 출발', '험난한 개척', '보통의 개척', '순탄한 개척', '넉넉한 개척', '옆집 이사'];
export const GRADE_DESC = [
  '살아남는 것 자체가 기적에 가깝다. 이야기가 짧게 끝나는 경우가 많다',
  '큰 희생과 퇴보를 거쳐야 자리를 잡는다',
  '위기가 잦고 몇 번은 벼랑 끝에 선다',
  '고생과 성취가 섞인다. 기준 설정이다',
  '큰 위기는 드물고 성장이 빠르다',
  '여유가 커서 이야기의 중심이 생존보다 사회와 목적으로 옮겨 간다',
  '정착이 거의 보장된다. 이야기는 사람과 선택의 문제다',
];
const W = { 거주성: 0.2, 자원: 0.08, 에너지: 0.08, 접근성: 0.08, 안전: 0.1, 확장성: 0.06, 개척선: 0.25, '출발 상황': 0.15 };
/**
 * 단계 경계 [구현값]: 무작위 항성계 300개(2070 정상·배수 1)의 점수 분포(1% 0.532 · 32% 0.628 · 93% 0.713)에서
 * 험난 약 31% · 보통 약 61% · 순탄 약 7% · 가혹 약 1%(0.3.3 분포)가 되도록 맞췄다(`npm run gradecalib`).
 * 맨 아래·위 두 경계는 긴급 출발·항목 배수로 닿는 범위를 보고 정했다(케이론 2050 긴급 1년 0.433 → 불합리).
 */
export const GRADE_CUTS = [0.44, 0.532, 0.628, 0.713, 0.77, 0.83];
/** 이 점수에서 D가 0이다(케이론 2070 정상 출발·배수 1) */
export const D_CENTER = 0.679;
const EM_D: Record<number, number> = { 1: 10, 3: 6, 5: 3 };
const EM_SIT: Record<number, number> = { 1: 0.2, 3: 0.3, 5: 0.4 };
const ERA_SHIP: Record<EraYear, number> = { 2050: 0.25, 2070: 0.55, 2090: 0.85 };
export const EM_SURV: Record<number, number> = { 1: 0.8, 3: 0.88, 5: 0.94 };

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const ENV_HAB: Record<string, number> = { E1: 1, E2: 0.85, E3: 0.6, E5: 0.4, E4: 0.25, E6: 0.3, E7: 0.3, E8: 0.2 };

/** 항성계 지표(0~1): 새 엔진의 세계 값으로 계산한다(16-3) */
export function systemIndicators(w: World): Record<'거주성' | '자원' | '에너지' | '접근성' | '안전' | '확장성', number> {
  const bodies = Object.values(w.bodies).filter((b) => !b.giant && b.type !== 'belt');
  // 거주성: 가장 나은 지표 환경과 중력
  let hab = 0;
  for (const b of bodies) {
    const g = b.gravity;
    const gf = g >= 0.7 && g <= 1.3 ? 1 : g >= 0.3 && g <= 1.8 ? 0.85 : 0.65;
    hab = Math.max(hab, (ENV_HAB[b.env] ?? 0.3) * gf);
  }
  // 자원: 다섯 기본 자원 각각의 최고 등급을 올림 비용으로 할인해 평균
  const keys = ['base', 'vol', 'rare', 'fis', 'n2'] as const;
  let res = 0;
  for (const k of keys) {
    let best = 0;
    for (const b of Object.values(w.bodies)) {
      const coef = GRADE_COEF[b.grades[k] as keyof typeof GRADE_COEF] ?? 0;
      if (!coef) continue;
      const u = w.cost[b.giant || b.type === 'belt' ? `orbit:${b.id}` : `surface:${b.id}`]?.u ?? 1;
      const sys = w.transfer[b.system] ?? 0;
      best = Math.max(best, (coef / 1.5) / (1 + (u + sys) / 10));
    }
    res += best / keys.length;
  }
  // 에너지: 광도, 첫 거주지 별빛, 융합 연료(헬륨-3) 접근
  const homeFlux = w.bodies[w.home]?.flux ?? 1;
  const he3 = Object.values(w.bodies).some((b) => b.grades.he3 && b.grades.he3 !== '-');
  const energy = clamp01(0.45 + 0.2 * Math.log10(Math.max(w.lum, 1e-3) / 0.4) + 0.15 * Math.min(1, homeFlux) + (he3 ? 0.1 : 0));
  // 접근성: 첫 거주지 지표 → 궤도 올림 비용(출발 연도 ve 반영)
  const u = w.cost[`surface:${w.home}`]?.u ?? 3;
  const access = clamp01(1 - Math.log10(1 + u) / 1.4);
  // 안전: 별의 플레어, 근접 소천체(소행성대), 방사선대
  const flare: Record<string, number> = { F: 0.85, G: 0.8, K: 0.65, M: 0.4 };
  const belt = Object.values(w.bodies).some((b) => b.type === 'belt');
  const rad = w.bodies[w.home]?.radiation ? 0.1 : 0;
  const safety = clamp01((flare[w.starType] ?? 0.6) - (belt ? 0.05 : 0) - rad + 0.1);
  // 확장성: 천체 공간 합(로그)과 개척할 천체 수
  const space = bodies.reduce((a, b) => a + b.space, 0);
  const expansion = clamp01(0.08 * Math.log10(Math.max(1, space)) + 0.04 * Math.min(8, bodies.length) - 0.2);
  const r2 = (v: number) => Math.round(v * 100) / 100;
  return { 거주성: r2(hab), 자원: r2(res), 에너지: r2(energy), 접근성: r2(access), 안전: r2(safety), 확장성: r2(expansion) };
}

export function gradeOf(w: World, year: EraYear, mult: Record<MultKey, number>, emergency?: number): GradeResult {
  const ind = systemIndicators(w);
  const gm = Math.exp(MULT_KEYS.reduce((a, k) => a + Math.log(mult[k]), 0) / MULT_KEYS.length);
  const surv = ERAS[year].dormantSurvival * (emergency ? EM_SURV[emergency] : 1);
  const ship = clamp01(ERA_SHIP[year] + 0.2 * Math.log2(gm) + (surv - 0.95) * 1.5);
  const sit = emergency ? EM_SIT[emergency] : 0.6;
  const vals: Record<string, number> = { ...ind, 개척선: Math.round(ship * 100) / 100, '출발 상황': sit };
  let score = 0;
  for (const [k, wt] of Object.entries(W)) score += wt * vals[k];
  let index = GRADE_CUTS.findIndex((c) => score < c);
  if (index < 0) index = GRADE_CUTS.length;
  return {
    score: Math.round(score * 1000) / 1000, index, name: GRADE_NAMES[index], desc: GRADE_DESC[index],
    bars: Object.keys(W).map((k) => ({ label: k, value: vals[k] })),
  };
}

// ---------------------------------------------------------------- 도착 카드(16-4)

interface Ctx { s: SimState; r: () => number }

interface CardDef {
  id: string;
  name: string;
  kind: CardRecord['kind'];
  /** 크기 범위 */
  range: [number, number];
  /** 점수 = a × 크기 */
  a: number;
  weight: (c: Ctx) => number;
  text: (m: number, c: Ctx) => string;
  /** 도착 때 적용(지연 공개 카드는 드러날 때) */
  apply: (m: number, c: Ctx) => string | void;
  /** 지연 공개: 도착 뒤 [최소, 최대]년 */
  delayed?: [number, number];
  /** 여건 보정 D에 더하는 값 */
  D?: (m: number) => number;
  /** 크기를 정수로 */
  int?: boolean;
}

const r0 = (v: number) => Math.round(v);
const ship = (s: SimState) => s.bases.find((b) => b.kind === 'ship')!;
const homeName = (s: SimState) => s.world.bodies[s.world.home]?.name ?? '첫 거주 행성';
const FIELDS: Record<string, string[]> = {
  '채굴': ['mine', 'icemine', 'raremine', 'fismine', 'n2col'],
  '제조': ['smelter', 'partsfab', 'goodsplant', 'propplant', 'fuelplant'],
  '전자': ['chipfab', 'dronefab', 'compute'],
  '농업': ['greenhouse', 'hydro', 'openfarm', 'synth'],
};

const DECK: CardDef[] = [
  // ---- 불행
  { id: 'dorm_fail', name: '동면 실패', kind: '불행', range: [5, 20], a: -1.4, weight: (c) => (c.s.world.era.year === 2050 || c.s.emergency ? 2 : 1),
    text: (m, c) => `항해 중 동면 포드가 고장 나 동면자 ${r0((c.s.people.dormant * m) / 100)}명이 깨어나지 못했다.`,
    apply: (m, c) => { c.s.people.dormant = Math.round(c.s.people.dormant * (1 - m / 100)); } },
  { id: 'life_support', name: '생명유지 부족', kind: '불행', range: [1, 2], a: -10, int: true, weight: () => 1,
    text: (m) => `착륙 직후 생명유지 설비 일부가 돌지 않는다. 개척선 거주 시설 −${m}(먼저 깨우는 사람이 줄었다), 2년 동안 해동 속도 절반.`,
    apply: (m, c) => {
      const h = ship(c.s).fac.housing;
      if (h) h.cap = Math.max(1, h.cap - m);
      // 정원을 넘는 사람은 다시 잠든 채로 둔다(아직 깨우지 않은 것으로 본다)
      const cap = (h?.cap ?? 1) * 20;
      const co = c.s.people.cohorts;
      let over = co.reduce((a, x) => a + x, 0) - cap;
      for (let a = 60; a >= 18 && over > 0; a--) {
        const k = Math.min(co[a], over);
        co[a] -= k;
        over -= k;
        c.s.people.dormant += k;
        c.s.people.vital.thawed -= k;
      }
      ship(c.s).residents = Math.min(ship(c.s).residents, cap);
      addMod(c.s, { source: 'card', target: { kind: 'thaw' }, op: 'mul', value: 0.5, duration: { months: 24, startM: 0 }, label: '카드: 생명유지 부족(해동 ×0.5)' });
    } },
  { id: 'embryo', name: '배아 은행 손상', kind: '불행', range: [20, 60], a: -0.3, weight: () => 0.8,
    text: (m) => `배아 은행 냉각 계통이 한때 멈춰 지구 배아의 ${r0(m)}%가 손상되었다.`,
    apply: (m, c) => { c.s.people.embryos.earth = Math.round(c.s.people.embryos.earth * (1 - m / 100)); } },
  { id: 'expert', name: '핵심 전문가 소생 실패', kind: '불행', range: [3, 8], a: -2.5, weight: () => 0.9,
    text: (m, c) => `${fieldOf(c)} 분야 핵심 전문가들이 소생하지 못했다. 그 분야 시설 효율 −${m.toFixed(1)}%(10년에 걸쳐 회복).`,
    apply: (m, c) => {
      const f = fieldOf(c);
      for (const t of FIELDS[f]) addMod(c.s, { source: 'card', target: { kind: 'facilityEff', facility: t }, op: 'mul', value: 1 - m / 100, duration: { decayPerYear: 0.1, startM: 0 }, label: `카드: ${f} 전문가 소생 실패` });
    } },
  { id: 'flare', name: '항성 활동이 관측보다 강함', kind: '불행', range: [8, 25], a: -1, weight: (c) => (c.s.world.starType === 'M' || c.s.world.starType === 'K' ? 1.3 : 0.6), D: (m) => m,
    text: (m) => `별의 플레어 활동이 관측보다 강하다(플레어 빈도 ×${(1 + m / 25).toFixed(2)}).`,
    apply: (m, c) => { addMod(c.s, { source: 'card', target: { kind: 'risk', risk: 'flare' }, op: 'mul', value: 1 + m / 25, duration: 'permanent', label: '카드: 항성 활동이 관측보다 강함' }); } },
  { id: 'machine', name: '탑재 설비 손상', kind: '불행', range: [20, 50], a: -0.5, weight: () => 1,
    text: (m) => `착륙 중 화물 일부가 부서져 시설 꾸러미의 ${r0(m)}%를 잃었다.`,
    apply: (m, c) => { for (const k of Object.keys(c.s.kits)) c.s.kits[k] = Math.max(c.s.kits[k] >= 1 ? 1 : 0, Math.round(c.s.kits[k] * (1 - m / 100))); } },
  { id: 'food_stock', name: '비축 식량 손상', kind: '불행', range: [30, 60], a: -0.25, weight: () => 0.9,
    text: (m) => `비축 식량 컨테이너 일부가 상해 비축의 ${r0(m)}%를 버렸다.`,
    apply: (m, c) => { c.s.stock.food *= 1 - m / 100; } },
  { id: 'crop', name: '작물 질병', kind: '불행', range: [2, 5], a: -4, int: true, weight: () => 0.8,
    text: (m) => `종자에 병이 돌아 농장 산출이 ×0.7로 줄었다(${m}년에 걸쳐 회복).`,
    apply: (m, c) => { for (const t of FIELDS['농업']) addMod(c.s, { source: 'card', target: { kind: 'facilityEff', facility: t }, op: 'mul', value: 0.7, duration: { decayPerYear: 1 / m, startM: 0 }, label: '카드: 작물 질병' }); } },
  { id: 'archive', name: '기술 기록 손상', kind: '불행', range: [5, 15], a: -1.6, weight: () => 0.7, D: (m) => m,
    text: (m) => `설계도 아카이브 일부가 손상되었다. 전역 효율 −${m.toFixed(1)}%(영구), 기술 도약 비용 ×1.5.`,
    apply: (m, c) => {
      addMod(c.s, { source: 'card', target: { kind: 'efficiency' }, op: 'mul', value: 1 - m / 100, duration: 'permanent', label: '카드: 기술 기록 손상' });
      addMod(c.s, { source: 'card', target: { kind: 'leapCost' }, op: 'mul', value: 1.5, duration: 'permanent', label: '카드: 기술 기록 손상(도약 비용)' });
    } },
  { id: 'hidden_defect', name: '숨은 결함', kind: '불행', range: [20, 50], a: -0.4, delayed: [1, 8], weight: (c) => (c.s.emergency ? 3 : 0.4),
    text: (m) => `숨은 제조 결함이 드러날 것이다(설비 손실 ${r0(m)}%).`,
    apply: (m, c) => {
      const cands = c.s.bases.flatMap((b) => Object.values(b.fac).filter((f) => f.cap > 0 && f.type !== 'hq' && FAC[f.type].cat !== 'life').map((f) => ({ b, f })));
      if (!cands.length) return '숨은 결함이 드러났지만 망가질 설비가 남아 있지 않았다';
      const x = cands[Math.floor(c.r() * cands.length)];
      x.f.cap *= 1 - m / 100;
      return `${x.b.name}의 ${FAC[x.f.type].name}에 숨은 제조 결함이 있었다 — 용량 −${r0(m)}%`;
    } },
  { id: 'ai_drift', name: 'AI 목표 표류', kind: '불행', range: [30, 30], a: -0.33, delayed: [15, 50], weight: () => 0.35,
    text: () => '관리 AI의 목표 함수가 항해 중 조금씩 틀어져 있었다. 드러나기 전까지는 아무도 모른다.',
    apply: (_m, c) => {
      addMod(c.s, { source: 'card', target: { kind: 'aiCap' }, op: 'mul', value: 0.7, duration: { decayPerYear: 0.1, startM: c.s.m }, label: '카드: AI 목표 표류(10년에 걸쳐 바로잡음)' });
      return '관리 AI의 목표 함수가 항해 중 틀어져 있었음이 드러났다 — 개척선 AI 용량 −30%(10년에 걸쳐 바로잡는다)';
    } },
  { id: 'drone_dmg', name: '드론 함대 손상', kind: '불행', range: [20, 40], a: -0.4, weight: () => 0.8,
    text: (m) => `드론 격납고가 항해 중 손상되어 드론 ${r0(m)}%를 잃었다.`,
    apply: (m, c) => { c.s.drones = Math.round(c.s.drones * (1 - m / 100)); } },
  { id: 'womb_fail', name: '인공자궁 고장', kind: '불행', range: [25, 25], a: -0.3, weight: () => 0.6,
    text: () => '인공자궁 장치 일부가 고장 났다(장치 −25%).',
    apply: (_m, c) => { const w = ship(c.s).fac.womb; if (w) w.cap = Math.max(0.25, Math.round(w.cap * 4 * 0.75) / 4); } },
  // ---- 행운
  { id: 'resources', name: '자원·환경이 관측보다 좋음', kind: '행운', range: [8, 25], a: 1, weight: () => 1.2, D: (m) => -m,
    text: (_m, c) => `${homeName(c.s)}와 주변 천체의 자원·환경이 출발 전 관측보다 좋다(탐사의 특이 광상 확률 ×2).`,
    apply: (_m, c) => { c.s.start!.depositMul = 2; } },
  { id: 'ai_self', name: 'AI 자기 개선', kind: '행운', range: [1.5, 3], a: 10, weight: () => 1,
    text: (m) => `관리 AI가 항해 동안 스스로를 개선했다(개척선 AI 용량 ×${m.toFixed(1)}).`,
    apply: (m, c) => { addMod(c.s, { source: 'card', target: { kind: 'aiCap' }, op: 'mul', value: m, duration: 'permanent', label: '카드: AI 자기 개선' }); } },
  { id: 'probe', name: '선행 탐사선 중계기', kind: '행운', range: [3, 5], a: 4, int: true, weight: (c) => (c.s.world.era.year === 2090 ? 1.2 : 0.5),
    text: (m) => `선행 무인 탐사선이 남긴 중계기와 지도가 궤도에 있다(천체 ${m}개 탐사 완료, 지구 링크 +1).`,
    apply: (m, c) => {
      const cand = Object.values(c.s.world.bodies).filter((b) => !c.s.explored[b.id]).sort((a, b) => (c.s.world.systems[a.system]?.monthsHub ?? 0) - (c.s.world.systems[b.system]?.monthsHub ?? 0));
      const got = cand.slice(0, m);
      for (const b of got) c.s.explored[b.id] = true;
      c.s.start!.linkBonus = 1;
      return `탐사 완료: ${got.map((b) => b.name).join(', ')}`;
    } },
  { id: 'propellant', name: '잔여 추진제 여유', kind: '행운', range: [200, 500], a: 0.04, weight: () => 0.8,
    text: (m) => `잔여 추진제가 예상보다 많다(추진제 +${r0(m)}%).`,
    apply: (m, c) => { c.s.stock.prop *= 1 + m / 100; c.s.cap.prop = Math.max(c.s.cap.prop, c.s.stock.prop); c.s.baseCap.prop = Math.max(c.s.baseCap.prop, c.s.stock.prop); } },
  { id: 'signal', name: '항해 중 수신 기록', kind: '행운', range: [1, 2], a: 6, int: true, weight: (c) => (c.s.emergency ? 0.3 : 0.7),
    text: (m) => `관리 AI가 항해 중 지구 신호를 기록했다(기술 패킷 ${m}개 즉시 적용).`,
    apply: (m, c) => {
      const got: string[] = [];
      for (let i = 0; i < m; i++) {
        const t = TECH_TARGETS[Math.floor(c.r() * TECH_TARGETS.length)];
        const v = between(c.r, 1.05, 1.2);
        addMod(c.s, { source: 'earth', target: { kind: 'facilityEff', facility: t }, op: 'mul', value: v, duration: 'permanent', label: `항해 중 수신: ${FAC[t].name} 개량(+${((v - 1) * 100).toFixed(0)}%)` });
        got.push(`${FAC[t].name} +${((v - 1) * 100).toFixed(0)}%`);
      }
      return `받은 기술: ${got.join(', ')}`;
    } },
  { id: 'spare_ls', name: '예비 생명유지 모듈', kind: '행운', range: [2, 4], a: 5, int: true, weight: () => 0.9,
    text: (m) => `예비 생명유지 모듈이 멀쩡하다(개척선 거주 시설 +${m}).`,
    apply: (m, c) => { const b = ship(c.s); const h = b.fac.housing; if (h) h.cap += m; b.space += m * 100; b.maxSpace = Math.max(b.maxSpace, b.space); } },
  { id: 'food_extra', name: '비축 식량 여유', kind: '행운', range: [50, 100], a: 0.2, weight: () => 0.8,
    text: (m) => `비축 식량이 예정보다 ${r0(m)}% 많이 남아 있다.`,
    apply: (m, c) => { c.s.stock.food *= 1 + m / 100; } },
  { id: 'capture', name: '근접 소천체 포획 궤도', kind: '행운', range: [2, 10], a: 2, weight: () => 0.7,
    text: (m) => `도착 궤도 가까이 작은 소천체가 있다. 개척선이 포획해 자원을 얻는다(약 ${r0(m)}k).`,
    apply: (m, c) => {
      const res: ResId = (['base', 'rare', 'vol'] as ResId[])[Math.floor(c.r() * 3)];
      const amt = m * 1000 * (res === 'rare' ? 0.5 : 1);
      c.s.stock[res] += amt;
      c.s.cap[res] = Math.max(c.s.cap[res], c.s.stock[res]);
      c.s.baseCap[res] = Math.max(c.s.baseCap[res], c.s.stock[res]);
      return `포획: ${res === 'base' ? '기반 광물' : res === 'rare' ? '희소 원소' : '휘발물'} +${fmt(amt)}`;
    } },
  // ---- 양면
  { id: 'microbes', name: '미생물 발견', kind: '양면', range: [0, 0], a: 0,
    weight: (c) => { const h = c.s.world.bodies[c.s.world.home]; return h && !h.microbes && h.atmosphere ? 0.6 : 0; },
    text: (_m, c) => `${homeName(c.s)}에서 미생물 신호가 잡혔다. 생명의 길이 보이지만 감염 위험도 따른다(질병 위험 ×1.3).`,
    apply: (_m, c) => {
      const h = c.s.world.bodies[c.s.world.home];
      if (h) h.microbes = true;
      addMod(c.s, { source: 'card', target: { kind: 'risk', risk: 'disease' }, op: 'mul', value: 1.3, duration: 'permanent', label: '카드: 미생물 발견(질병 위험)' });
      lifeFound(c.s, homeName(c.s));
    } },
];

const fieldOf = (c: Ctx) => {
  const keys = Object.keys(FIELDS);
  return keys[Math.floor(rng(c.s.seed, '카드 분야')() * keys.length)];
};

function weighted<T>(r: () => number, items: { item: T; w: number }[]): T | null {
  const tot = items.reduce((a, x) => a + x.w, 0);
  if (tot <= 0) return null;
  let x = r() * tot;
  for (const it of items) if ((x -= it.w) < 0) return it.item;
  return items[items.length - 1].item;
}

/** 운 단계의 총점 L에 맞게 카드를 뽑는다(0.3.3 규칙). 극단이 아니면 행운·불행을 하나씩은 넣는다 */
function drawCards(level: Exclude<LuckLevel, '카드 없음'>, c: Ctx): { cards: { def: CardDef; m: number }[]; target: number } {
  const r = c.r;
  const [lo, hi] = LUCK_RANGE[level];
  const L = lo + (hi - lo) * r();
  const n = Math.abs(L) >= 36 ? 3 + Math.floor(r() * 3) : 2 + Math.floor(r() * 3);
  let bad = 0, good = 0;
  if (L <= -36) bad = n;
  else if (L >= 36) good = n;
  else if (L < -3) { bad = n - 1; good = 1; }
  else if (L > 3) { good = n - 1; bad = 1; }
  else { bad = Math.ceil(n / 2); good = n - bad; }
  const chosen: { def: CardDef; m: number }[] = [];
  const take = (kind: CardDef['kind'], k: number) => {
    for (let i = 0; i < k; i++) {
      const pool = DECK.filter((d) => d.kind === kind && !chosen.some((x) => x.def.id === d.id)).map((d) => ({ item: d, w: d.weight(c) }));
      const d = weighted(r, pool);
      if (!d) return;
      chosen.push({ def: d, m: d.range[0] + (d.range[1] - d.range[0]) * r() });
    }
  };
  take('불행', bad);
  take('행운', good);
  if (r() < 0.25) take('양면', 1);
  const score = () => chosen.reduce((a, x) => a + x.def.a * x.m, 0);
  // 크기를 조절해 합을 L에 맞춘다(뒤 카드부터)
  for (let pass = 0; pass < 2; pass++) {
    for (let i = chosen.length - 1; i >= 0; i--) {
      const x = chosen[i];
      if (!x.def.a) continue;
      const rest = score() - x.def.a * x.m;
      x.m = Math.max(x.def.range[0], Math.min(x.def.range[1], (L - rest) / x.def.a));
      if (Math.abs(score() - L) < 0.5) break;
    }
  }
  for (const x of chosen) x.m = x.def.int ? Math.round(x.m) : Math.round(x.m * 10) / 10;
  return { cards: chosen, target: Math.round(L) };
}

// ---------------------------------------------------------------- 판에 적용

/**
 * 시작 상태에 시작 조건을 건다(initState 끝에서). 등급·D를 계산하고, 카드를 뽑아 도착 카드는 바로, 지연 공개 카드는 대기열에 넣는다.
 * 도착 점검 보고서(사건 'card')는 0개월에 남는다
 */
export function applyStart(s: SimState, cfg: StartConfig | undefined): void {
  const mult = normMult(cfg?.mult);
  const grade = gradeOf(s.world, s.world.era.year, mult, s.emergency);
  const r = rng(s.seed, '도착 카드');
  let luck: LuckLevel = cfg?.luck === '무작위' ? LUCK_LEVELS[1 + Math.floor(r() * 5)] : cfg?.luck ?? '카드 없음';
  if (!LUCK_LEVELS.includes(luck)) luck = '카드 없음';
  s.start = { mult, luck, cards: [], cardTotal: 0, grade, D: 0, dParts: [] };
  const c: Ctx = { s, r };
  let cardD = 0;
  if (luck !== '카드 없음') {
    const drawn = drawCards(luck, c);
    for (const x of drawn.cards) {
      const rec: CardRecord = { id: x.def.id, name: x.def.name, kind: x.def.kind, m: x.m, score: Math.round(x.def.a * x.m * 10) / 10, text: x.def.text(x.m, c) };
      if (x.def.delayed) {
        const [y0, y1] = x.def.delayed;
        rec.revealM = Math.round(between(r, y0, y1) * 12);
        (s.cardQueue ??= []).push({ id: x.def.id, m: x.m, revealM: rec.revealM });
      } else {
        const more = x.def.apply(x.m, c);
        if (more) rec.text += ` ${more}`;
      }
      cardD += x.def.D?.(x.m) ?? 0;
      s.start.cards.push(rec);
    }
    s.start.cardTotal = Math.round(s.start.cards.reduce((a, x) => a + x.score, 0));
    const shown = s.start.cards.filter((x) => x.revealM === undefined);
    event(s, 'card', `도착 점검 보고서(운: ${luck}) — ${shown.map((x) => `[${x.kind}] ${x.name}: ${x.text}`).join(' / ')}`, { data: { luck, cards: shown.length } });
  }
  // 여건 보정 D(16-3): (기준점 − 등급 점수) × 200 + 긴급 가산 + 카드
  const base = Math.round((D_CENTER - grade.score) * 200);
  const em = s.emergency ? EM_D[s.emergency] ?? 0 : 0;
  const D = Math.max(-60, Math.min(80, base + em + Math.round(cardD)));
  s.start.D = D;
  s.start.dParts = [{ name: `출발 여건(${grade.name}, 점수 ${grade.score.toFixed(3)})`, value: base }, ...(em ? [{ name: `긴급 출발(준비 ${s.emergency}년)`, value: em }] : []), ...(cardD ? [{ name: '도착 카드', value: Math.round(cardD) }] : [])];
}

/** 지연 공개 카드(숨은 결함, AI 목표 표류): 그 달에 효과를 걸고 사건을 남긴다 */
export function cardsStep(s: SimState): void {
  const q = s.cardQueue;
  if (!q?.length) return;
  for (const x of q.filter((y) => y.revealM === s.m)) {
    const def = DECK.find((d) => d.id === x.id);
    if (!def) continue;
    const more = def.apply(x.m, { s, r: rng(s.seed, '지연 카드', s.m) });
    event(s, 'card', `지연 공개 카드 '${def.name}': ${more ?? def.text(x.m, { s, r: rng(s.seed, '지연 카드', s.m) })}`, { data: { card: def.id } });
  }
  s.cardQueue = q.filter((y) => y.revealM > s.m);
}

/** 판정 확률에 여건 보정 D를 건다: logit(p') = logit(p) − D/100 */
export function applyD(p: number, D: number): number {
  if (!D) return p;
  const lp = Math.log(p / (1 - p)) - D / 100;
  return 1 / (1 + Math.exp(-lp));
}

/** 출발 연도 표 값에 항목 배수를 건 개척선(initState용) */
export function shipNumbers(year: EraYear, mult: Record<MultKey, number>) {
  const era = ERAS[year];
  return {
    dormant: Math.round(era.dormant * mult.dormant),
    embryos: era.embryos * mult.embryos,
    wombs: Math.max(1, Math.round(era.wombs * mult.wombs)),
    drones: Math.round(era.drones * mult.drones),
    hydro: Math.max(1, Math.round(era.shipHydro * mult.hydro)),
    reactorE: era.reactorE * mult.reactor,
    stockMul: mult.stock,
    foodMonths: era.foodMonths * mult.foodMonths,
    kitMul: mult.kit,
  };
}

export const SHIP_SPACE_OF = (year: EraYear, mult: Record<MultKey, number>) => {
  // 개척선 공간 = 시대값 + 늘린 항목이 더 차지하는 공간(줄인 항목은 빈 공간, 결정 3-1)
  const era = ERAS[year];
  const n = shipNumbers(year, mult);
  const extra = Math.max(0, n.hydro - era.shipHydro) * FAC.hydro.space + Math.max(0, n.wombs - era.wombs) / 4 * FAC.womb.space + Math.max(0, n.dormant - era.dormant);
  return era.shipSpace + extra;
};

