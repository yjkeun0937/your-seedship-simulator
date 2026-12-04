// 시작 조건(0.3.1): 개척선·출발 연도·출발 상황·도착 운 → 세계 설정과 시작 상태.
// 기획서 '시작 조건 ② 개척선·개척자 설정'(출발 연도별 기본값 표, 긴급 도피 출발), '③ 도착 점검(행운·불행)',
// '출발 여건 등급'을 숫자로 옮긴다. 값은 게임용 기본값이며 실제 기술 예측이 아니다.
//
// 시작 조건이 이어지는 곳
//   - 성장 인자(world.derived.growth, initialDoublingDays): 출발 연도(프린터·칩·드론 시대), 프린터·드론 수, 긴급 출발, 금속이 적은 별
//   - 평균 수명(lifeExpectancy): 출발 연도(85 / 95 / 115세)
//   - 식량: 비축 개월분, 식량 시설(몇 명분), 도착 운 카드(비축 손상, 작물 질병, 비축 여유)
//   - 여건 보정 D(판정 기준): 출발 여건 점수 + 카드(플레어, 자원 상태, 탐사선 등)
//   - 시작 인구: 동면 생존율(출발 연도·항해 기간·긴급 출발·카드) × 동면인, 먼저 깨우는 인원 = 생명유지 용량

import type { Effect, PlayRecord, State, WorldInfo } from '../core/types';
import { DEFAULT_GROWTH } from './growth';
import { DEFAULT_FOOD } from '../core/food';
import { defaultThawMix } from '../core/demography';
import { DAYS_PER_YEAR, adDate } from '../core/time';
import { mulberry32, randomSeed, type SystemSpec } from './starsystem';

export type EraYear = 2050 | 2070 | 2090;
export type LuckLevel = '참담' | '불운' | '보통' | '다행' | '축복';
export const LUCK_LEVELS: LuckLevel[] = ['참담', '불운', '보통', '다행', '축복'];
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

export interface Era {
  year: EraYear;
  name: string;
  drama: string;
  cruiseC: number;
  reactor: { kind: string; mwe: number; n: number };
  cargoT: number;
  colonists: number;
  embryos: number;
  dormSurvival: number;
  refreeze: string;
  wombs: number;
  wombNote: string;
  printers: number;
  printerNote: string;
  drones: number;
  droneNote: string;
  ai: string;
  research: { human: number; ai: number };
  lifeExpectancy: number;
  foodAreaM2: string;
  /** 착륙 직후 생명유지가 감당하는 인원(먼저 깨우는 사람) */
  lifeSupport: number;
  /** 시작 식량 시설이 먹이는 인원 */
  foodFacPeople: number;
  /** 성장 속도 배율(배가 시간에 곱한다. 클수록 느림) */
  growthF: number;
  earthLink: string;
  /** 개척선 여건 점수의 기준(0~1) */
  shipScore: number;
}

export const ERAS: Record<EraYear, Era> = {
  2050: {
    year: 2050, name: '2050 시제품 시대', drama: '생존극', cruiseC: 0.03, reactor: { kind: '핵분열', mwe: 1, n: 2 }, cargoT: 400, colonists: 150, embryos: 5000,
    dormSurvival: 0.9, refreeze: '재동면 불가', wombs: 4, wombNote: '인공자궁 시제품(적고 고장이 잦다)', printers: 1, printerNote: '금속·폴리머 프린터(자기 복제 없음, 칩은 비축분만)',
    drones: 60, droneNote: '원격 조종 + 제한 자율', ai: '운영·지식 보조 AI(오판이 있다)', research: { human: 1, ai: 0.5 }, lifeExpectancy: 85, foodAreaM2: '40~50 m²',
    lifeSupport: 40, foodFacPeople: 40, growthF: 1.5, earthLink: 'kbps~100 kbps', shipScore: 0.25,
  },
  2070: {
    year: 2070, name: '2070 건설 시대', drama: '건설극', cruiseC: 0.06, reactor: { kind: '핵분열', mwe: 5, n: 2 }, cargoT: 2000, colonists: 500, embryos: 20000,
    dormSurvival: 0.98, refreeze: '재동면 1회 가능', wombs: 40, wombNote: '실용 인공자궁', printers: 2, printerNote: '만능 3D 프린터(자기 복제 가능, 칩 외 부품 약 90% 자급, 씨앗 팹)',
    drones: 240, droneNote: '감독형 자율', ai: '범용 전문가 AI(자율 연구)', research: { human: 1, ai: 10 }, lifeExpectancy: 95, foodAreaM2: '20~30 m²',
    lifeSupport: 120, foodFacPeople: 130, growthF: 1, earthLink: 'Mbps급', shipScore: 0.55,
  },
  2090: {
    year: 2090, name: '2090 풍요 시대', drama: '목적극', cruiseC: 0.12, reactor: { kind: '핵융합', mwe: 50, n: 2 }, cargoT: 20000, colonists: 1500, embryos: 100000,
    dormSurvival: 0.995, refreeze: '재동면 반복 가능', wombs: 200, wombNote: '대규모 인공자궁', printers: 6, printerNote: '칩까지 출력하는 자기 복제 프린터',
    drones: 2000, droneNote: '완전 자율 + 자기 복제', ai: '분야별 초인 수준 AI(연구 ×100, 칩 상태에 연동)', research: { human: 1, ai: 100 }, lifeExpectancy: 115, foodAreaM2: '5~10 m²',
    lifeSupport: 400, foodFacPeople: 450, growthF: 0.7, earthLink: 'Gbps급', shipScore: 0.85,
  },
};

export const MULT_STEPS = [0.5, 0.75, 1, 1.5, 2];
export type MultKey = 'colonists' | 'embryos' | 'wombs' | 'printers' | 'drones' | 'cargo' | 'power';
export const MULT_LABEL: Record<MultKey, string> = { colonists: '동면인', embryos: '냉동 배아', wombs: '인공자궁', printers: '3D 프린터', drones: '드론', cargo: '화물(설비·자원)', power: '발전기' };

export interface StartConfig {
  era: EraYear;
  situation: 'normal' | 'emergency';
  prepYears: 1 | 3 | 5;
  /** 무작위 항성계의 항해 기간(년). 프리셋은 거리 ÷ 순항 속도 */
  voyageYears: number;
  shipName: string;
  mult: Record<MultKey, number>;
  foodStockMonths: number;
  /** 식량 시설 배율 */
  foodFac: number;
  luck: LuckLevel | 'random';
}

export function defaultConfig(): StartConfig {
  return {
    era: 2070,
    situation: 'normal',
    prepYears: 3,
    voyageYears: 120,
    shipName: '씨앗호',
    mult: { colonists: 1, embryos: 1, wombs: 1, printers: 1, drones: 1, cargo: 1, power: 1 },
    foodStockMonths: 24,
    foodFac: 1,
    luck: '보통',
  };
}

// ---------------------------------------------------------------- 개척선 숫자

export interface ShipNumbers {
  era: Era;
  colonists: number;
  embryos: number;
  wombs: number;
  printers: number;
  drones: number;
  cargoT: number;
  powerMWe: number;
  voyageYears: number;
  distanceLy: number;
  dormSurvival: number;
  lifeSupport: number;
  foodFacPeople: number;
  foodStockMonths: number;
  research: { human: number; ai: number };
  growthF: number;
  traits: string[];
}

const EMERGENCY = {
  1: { survival: 0.8, embryos: 0.4, cargo: 0.6, growth: 1.25, D: 10, score: 0.2 },
  3: { survival: 0.88, embryos: 0.6, cargo: 0.75, growth: 1.12, D: 6, score: 0.3 },
  5: { survival: 0.94, embryos: 0.8, cargo: 0.9, growth: 1.05, D: 3, score: 0.4 },
} as const;

export function voyageOf(spec: SystemSpec, cfg: StartConfig): { years: number; distanceLy: number } {
  const c = ERAS[cfg.era].cruiseC;
  if (spec.distanceLy) return { years: Math.round((spec.distanceLy / c) * 10) / 10, distanceLy: spec.distanceLy };
  const years = Math.max(20, Math.min(400, cfg.voyageYears));
  return { years, distanceLy: Math.round(years * c * 100) / 100 };
}

export function shipOf(spec: SystemSpec, cfg: StartConfig): ShipNumbers {
  const e = ERAS[cfg.era];
  const m = cfg.mult;
  const em = cfg.situation === 'emergency' ? EMERGENCY[cfg.prepYears] : null;
  const v = voyageOf(spec, cfg);
  // 느린 배일수록 동면 장비 열화가 쌓인다(150년 기준)
  const survival = Math.pow(e.dormSurvival, v.years / 150) * (em ? em.survival : 1);
  let growthF = e.growthF * Math.pow(m.printers, -0.25) * Math.pow(m.drones, -0.1) * (em ? em.growth : 1) * ((spec.star.metal ?? 1) < 0.6 ? 1.15 : 1);
  growthF = Math.max(0.5, Math.min(3, growthF));
  const traits = [e.refreeze, e.wombNote, e.printerNote, `드론 ${e.droneNote}`, `지구 링크 ${e.earthLink}`, `1인당 식량 생산 면적 ${e.foodAreaM2}`];
  if (em) traits.push(`긴급 도피 출발(준비 ${cfg.prepYears}년): 시험 비행 없이 출발, 인원은 선발이 아니라 그 자리에 있던 사람, 규약 미제정, 지구의 생존 여부 불확실`);
  return {
    era: e,
    colonists: Math.round(e.colonists * m.colonists),
    embryos: Math.round(e.embryos * m.embryos * (em ? em.embryos : 1)),
    wombs: Math.max(cfg.era === 2050 ? 1 : 2, Math.round(e.wombs * m.wombs)),
    printers: Math.max(1, Math.round(e.printers * m.printers)),
    drones: Math.round(e.drones * m.drones),
    cargoT: Math.round(e.cargoT * m.cargo * (em ? em.cargo : 1)),
    powerMWe: e.reactor.mwe * m.power,
    voyageYears: v.years,
    distanceLy: v.distanceLy,
    dormSurvival: survival,
    lifeSupport: Math.round(e.lifeSupport * Math.sqrt(m.cargo)),
    foodFacPeople: Math.round(e.foodFacPeople * cfg.foodFac),
    foodStockMonths: cfg.foodStockMonths,
    research: { ...e.research },
    growthF: Math.round(growthF * 100) / 100,
    traits,
  };
}

// ---------------------------------------------------------------- 출발 여건 등급

export interface GradeResult {
  score: number;
  index: number;
  name: string;
  desc: string;
  D: number;
  bars: { label: string; value: number; hidden?: boolean }[];
}

const W = { 거주성: 0.2, 자원: 0.08, 에너지: 0.08, 접근성: 0.08, 안전: 0.1, 확장성: 0.06, 개척선: 0.25, '출발 상황': 0.15 };
const CUTS = [0.36, 0.48, 0.6, 0.72, 0.81, 0.9];
/** 이 점수에서 여건 보정 D가 0이 된다(케이론 기본 출발) */
const D_CENTER = 0.69;

export function gradeOf(spec: SystemSpec, cfg: StartConfig, hidden = false): GradeResult {
  const ind = spec.indicators;
  const gm = Math.exp((Object.values(cfg.mult).reduce((a, x) => a + Math.log(x), 0) + Math.log(cfg.foodFac) * 0.5) / 7.5);
  // 동면 생존율(출발 연도·항해 기간·긴급 출발)도 개척선 여건에 든다: 케이론 2050년 출발은 397년 항해다
  const surv = shipOf(spec, cfg).dormSurvival;
  const ship = Math.max(0, Math.min(1, ERAS[cfg.era].shipScore + 0.2 * Math.log2(gm) + (surv - 0.95) * 1.5));
  const sit = cfg.situation === 'emergency' ? EMERGENCY[cfg.prepYears].score : 0.6;
  const vals: Record<string, number> = { ...ind, 개척선: ship, '출발 상황': sit };
  let score = 0;
  for (const [k, w] of Object.entries(W)) score += w * vals[k];
  let index = CUTS.findIndex((c) => score < c);
  if (index < 0) index = CUTS.length;
  const D = Math.max(-60, Math.min(80, Math.round((D_CENTER - score) * 200) + (cfg.situation === 'emergency' ? EMERGENCY[cfg.prepYears].D : 0)));
  const sysKeys = ['거주성', '자원', '에너지', '접근성', '안전', '확장성'];
  return {
    score: Math.round(score * 1000) / 1000,
    index,
    name: GRADE_NAMES[index],
    desc: GRADE_DESC[index],
    D,
    bars: Object.keys(W).map((k) => ({ label: k, value: Math.round(vals[k] * 100) / 100, ...(hidden && sysKeys.includes(k) ? { hidden: true } : {}) })),
  };
}

// ---------------------------------------------------------------- 도착 점검 카드(행운·불행)

const LUCK_RANGE: Record<LuckLevel, [number, number]> = { 참담: [-60, -38], 불운: [-34, -14], 보통: [-10, 10], 다행: [14, 34], 축복: [38, 60] };

interface Mods {
  survival: number;
  lifeSupport: number;
  embryos: number;
  industry: number;
  foodStock: number;
  foodFac: number;
  researchHuman: number;
  researchAi: number;
  D: number;
  homeLife?: string;
}

interface Ctx {
  spec: SystemSpec;
  ship: ShipNumbers;
  cfg: StartConfig;
  r: () => number;
}

interface CardDef {
  id: string;
  name: string;
  kind: '행운' | '불행' | '양면';
  range: [number, number];
  /** 점수 = a × 크기 */
  a: number;
  weight: (c: Ctx) => number;
  text: (m: number, c: Ctx) => string;
  apply: (m: number, mods: Mods) => void;
  /** 지연 공개: 도착 뒤 [최소, 최대]년 사이에 드러난다 */
  delayed?: [number, number];
  effect?: (m: number) => Effect;
}

const r0 = (v: number) => Math.round(v);
const homeName = (c: Ctx) => c.spec.bodies.find((b) => b.id === c.spec.home)?.name ?? '첫 거주 행성';
const sizeOf = (m: number): Effect['size'] => (m < 20 ? '경미' : m < 35 ? '중대' : '치명');

const DECK: CardDef[] = [
  { id: 'dorm_fail', name: '동면 실패', kind: '불행', range: [3, 25], a: -1.4, weight: (c) => (c.cfg.era === 2050 || c.cfg.situation === 'emergency' ? 2 : 1),
    text: (m, c) => { const n = Math.max(1, r0(c.ship.colonists * c.ship.dormSurvival * m / 100)); return `항해 중 동면 포드 ${n}기가 고장 나 ${n}명이 깨어나지 못했다.`; },
    apply: (m, x) => { x.survival *= 1 - m / 100; } },
  { id: 'life_support', name: '생명유지 부족', kind: '불행', range: [20, 60], a: -0.5, weight: () => 1,
    text: (m) => `착륙 직후 생명유지 설비가 예정의 ${100 - r0(m)}%만 돌아가 먼저 깨울 수 있는 사람이 줄었다.`,
    apply: (m, x) => { x.lifeSupport *= 1 - m / 100; } },
  { id: 'embryo', name: '배아 은행 손상', kind: '불행', range: [10, 60], a: -0.3, weight: () => 0.8,
    text: (m) => `배아 은행 냉각 계통이 한때 멈춰 배아의 ${r0(m)}%가 손상되었다.`,
    apply: (m, x) => { x.embryos *= 1 - m / 100; } },
  { id: 'expert', name: '핵심 전문가 소생 실패', kind: '불행', range: [20, 50], a: -0.4, weight: () => 0.9,
    text: (m) => `핵심 전문가 ${Math.max(2, r0(m / 8))}명이 소생하지 못했다. 연구와 운영에 공백이 생겼다.`,
    apply: (m, x) => { x.researchHuman *= 1 - m / 100; } },
  { id: 'flare', name: '항성 활동이 관측보다 강함', kind: '불행', range: [8, 25], a: -1, weight: (c) => (c.spec.star.type.startsWith('M') || c.spec.star.type.startsWith('K') ? 1.3 : 0.6),
    text: () => '별의 플레어 활동이 관측보다 강하다. 궤도 자산과 지표 전자장비가 자주 위협받는다.',
    apply: (m, x) => { x.D += m; } },
  { id: 'machine', name: '탑재 설비 손상', kind: '불행', range: [10, 40], a: -0.6, weight: () => 1,
    text: (m) => `착륙 중 화물 일부가 부서져 산업 설비의 ${r0(m)}%를 잃었다.`,
    apply: (m, x) => { x.industry *= 1 - m / 100; } },
  { id: 'food_stock', name: '비축 식량 손상', kind: '불행', range: [20, 70], a: -0.25, weight: () => 0.9,
    text: (m) => `비축 식량 컨테이너 일부가 상해 비축의 ${r0(m)}%를 버렸다.`,
    apply: (m, x) => { x.foodStock *= 1 - m / 100; } },
  { id: 'crop', name: '작물 질병', kind: '불행', range: [30, 80], a: -0.25, weight: () => 0.8,
    text: (m) => `수경 농장 종자에 병이 돌아 처음 식량 생산이 예정의 ${100 - r0(m)}%로 줄었다.`,
    apply: (m, x) => { x.foodFac *= 1 - m / 100; } },
  { id: 'archive', name: '기술 기록 손상', kind: '불행', range: [5, 15], a: -1.2, weight: () => 0.7,
    text: () => '설계도 아카이브 일부가 손상되었다. 지식은 남았지만 몇몇 공정은 다시 익혀야 한다.',
    apply: (m, x) => { x.D += m; x.researchAi *= 1 - m / 40; } },
  { id: 'hidden_defect', name: '숨은 결함', kind: '불행', range: [10, 45], a: -0.5, weight: (c) => (c.cfg.situation === 'emergency' ? 3 : 0.4), delayed: [1, 8],
    text: (m, c) => `${['주 발전기 냉각 계통', '프린터 제어 칩', '정련 설비 밸브', '생명유지 펌프 축', '착륙선 연료 계통'][Math.floor(c.r() * 5)]}에 숨은 제조 결함이 있었다. 산업 설비 손실(${sizeOf(m)}).`,
    apply: () => {},
    effect: (m) => ({ target: '산업', size: sizeOf(m) }) },
  { id: 'ai_drift', name: 'AI 목표 표류', kind: '불행', range: [8, 12], a: -1, weight: () => 0.35, delayed: [15, 50],
    text: () => '관리 AI의 목표 함수가 항해 중 조금씩 틀어져 있었다. 드러나기 전까지는 아무도 몰랐다.',
    apply: () => {} },
  { id: 'resources', name: '자원과 환경이 관측보다 좋음', kind: '행운', range: [8, 25], a: 1, weight: () => 1.2,
    text: (_m, c) => `${homeName(c)}와 주변 천체의 자원·환경이 출발 전 관측보다 좋다.`,
    apply: (m, x) => { x.D -= m; } },
  { id: 'ai_self', name: 'AI 자기 개선', kind: '행운', range: [1.5, 3], a: 10, weight: () => 1,
    text: (m) => `관리 AI가 항해 동안 스스로를 개선해 연구 능력이 ${m.toFixed(1)}배가 되었다.`,
    apply: (m, x) => { x.researchAi *= m; } },
  { id: 'probe', name: '선행 탐사선의 중계기', kind: '행운', range: [4, 10], a: 1.2, weight: (c) => (c.cfg.era === 2090 ? 1.2 : 0.5),
    text: () => '선행 무인 탐사선이 남긴 중계기와 지도가 궤도에 있다. 첫 조사가 빨라진다.',
    apply: (m, x) => { x.D -= m; } },
  { id: 'propellant', name: '잔여 추진제 여유', kind: '행운', range: [3, 8], a: 1, weight: () => 0.8,
    text: () => '잔여 추진제가 예상보다 많아 착륙지와 궤도를 고를 여유가 있다.',
    apply: (m, x) => { x.D -= m; } },
  { id: 'signal', name: '항해 중 수신 기록', kind: '행운', range: [4, 8], a: 1, weight: (c) => (c.cfg.situation === 'emergency' ? 0.3 : 0.7),
    text: () => '관리 AI가 항해 중 지구 신호를 기록했다. 도착 때 지구와의 지식 격차가 거리만큼으로 줄었다.',
    apply: (m, x) => { x.D -= m / 2; } },
  { id: 'spare_ls', name: '예비 생명유지 모듈', kind: '행운', range: [20, 60], a: 0.4, weight: () => 0.9,
    text: (m) => `예비 생명유지 모듈이 멀쩡해 처음에 ${r0(m)}% 더 많은 사람을 깨울 수 있다.`,
    apply: (m, x) => { x.lifeSupport *= 1 + m / 100; } },
  { id: 'food_extra', name: '비축 식량 여유', kind: '행운', range: [20, 60], a: 0.25, weight: () => 0.8,
    text: (m) => `비축 식량이 예정보다 ${r0(m)}% 많이 남아 있다.`,
    apply: (m, x) => { x.foodStock *= 1 + m / 100; } },
  { id: 'microbes', name: '미생물 발견', kind: '양면', range: [0, 0], a: 0, weight: (c) => (c.spec.env[c.spec.home]?.life === '없음' && Number(c.spec.env[c.spec.home]?.ocean_pct ?? 0) >= 30 ? 0.6 : 0),
    text: (_m, c) => `${homeName(c)}의 바다에서 미생물 신호가 잡혔다. 산소와 토양의 길이 열릴 수 있지만 감염과 윤리 문제가 따른다.`,
    apply: (_m, x) => { x.homeLife = '미생물 매트'; } },
];

export interface DrawnCard {
  def: CardDef;
  m: number;
}

function weighted<T>(r: () => number, items: { item: T; w: number }[]): T | null {
  const tot = items.reduce((a, x) => a + x.w, 0);
  if (tot <= 0) return null;
  let x = r() * tot;
  for (const it of items) {
    if ((x -= it.w) < 0) return it.item;
  }
  return items[items.length - 1].item;
}

/** 도착 운 단계의 총점 L에 맞게 카드를 뽑는다. 극단이 아니면 행운과 불행을 하나씩은 넣는다 */
export function drawCards(level: LuckLevel, c: Ctx): { cards: DrawnCard[]; target: number; total: number } {
  const r = c.r;
  const [lo, hi] = LUCK_RANGE[level];
  const L = lo + (hi - lo) * r();
  const n = Math.abs(L) >= 36 ? 3 + Math.floor(r() * 3) : 2 + Math.floor(r() * 3);
  let bad = 0;
  let good = 0;
  if (L <= -36) bad = n;
  else if (L >= 36) good = n;
  else if (L < -3) {
    bad = n - 1;
    good = 1;
  } else if (L > 3) {
    good = n - 1;
    bad = 1;
  } else {
    bad = Math.ceil(n / 2);
    good = n - bad;
  }
  const chosen: DrawnCard[] = [];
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
      const want = (L - rest) / x.def.a;
      x.m = Math.max(x.def.range[0], Math.min(x.def.range[1], want));
      if (Math.abs(score() - L) < 0.5) break;
    }
  }
  for (const x of chosen) x.m = x.def.id === 'ai_self' ? Math.round(x.m * 10) / 10 : Math.round(x.m);
  return { cards: chosen, target: Math.round(L), total: Math.round(score()) };
}

// ---------------------------------------------------------------- 판 만들기

export interface BuildOptions {
  id: string;
  optionCount: '2' | '2-3';
  segmentYears: [number, number];
  autoDecide: 'prob' | 'ai';
  pregenerate: boolean;
  ai: { provider: string; plan: string; model: string };
  /** 비공개 항성계(설정 화면에서 보이지 않았다) */
  hidden?: boolean;
  /** 카드 뽑기용(시험에서 고정) */
  seed?: number;
}

const ENERGY_SPLIT: [string, number][] = [['생명유지·생활', 0.4], ['제조', 0.326], ['채굴·정제', 0.186], ['연구·연산', 0.0466], ['송전·변환 손실', 0.04]];
const RES_SPLIT: [string, number][] = [['제조 원료', 0.525], ['기반시설 건설', 0.285], ['생명유지·식량', 0.16], ['비축', 0.03]];
const IND_SPLIT: [string, number][] = [['설비 복제', 0.51], ['기반시설 건설', 0.284], ['드론 제작', 0.113], ['거주·생활', 0.09]];

function arrival(departureAD: number, voyageYears: number): string {
  return adDate(`${departureAD}-03-01`, voyageYears * DAYS_PER_YEAR);
}

export function buildRecord(spec: SystemSpec, cfg: StartConfig, opts: BuildOptions): PlayRecord {
  const r = mulberry32(opts.seed ?? randomSeed());
  const ship = shipOf(spec, cfg);
  const grade = gradeOf(spec, cfg, opts.hidden);
  const level: LuckLevel = cfg.luck === 'random' ? LUCK_LEVELS[Math.floor(r() * 5)] : cfg.luck;
  const ctx: Ctx = { spec, ship, cfg, r };
  const drawn = drawCards(level, ctx);
  const mods: Mods = { survival: 1, lifeSupport: 1, embryos: 1, industry: 1, foodStock: 1, foodFac: 1, researchHuman: 1, researchAi: 1, D: 0 };
  for (const x of drawn.cards) if (!x.def.delayed) x.def.apply(x.m, mods);
  const e = ship.era;
  const home = spec.bodies.find((b) => b.id === spec.home);
  const homeCls = spec.phys[spec.home]?.class;

  // 인구
  const survivors = Math.max(1, Math.round(ship.colonists * ship.dormSurvival * mods.survival));
  const awake = Math.max(1, Math.min(survivors, Math.round(ship.lifeSupport * mods.lifeSupport)));
  const dormant = survivors - awake;
  // 산업·에너지(케이론 시작 상태의 비율: 설비 1톤당 전력 1.25 kW, 자원 1.25 t/년, 산업 0.75 t/년)
  const industryT = Math.max(20, Math.round(ship.cargoT * 0.8 * mods.industry));
  const reactorW = ship.powerMWe * e.reactor.n * 1e6;
  const energyW = Math.min(reactorW, industryT * 1250);
  const resProd = industryT * 1.25;
  const indOut = industryT * 0.75;
  const per = DEFAULT_FOOD.perCapitaTpy;
  const foodStockT = Math.round(survivors * per * (ship.foodStockMonths / 12) * mods.foodStock);
  const foodProd = Math.round(ship.foodFacPeople * per * mods.foodFac * 10) / 10;
  const shipName = cfg.shipName.trim() || '씨앗호';
  const homeNote = homeCls === '마스크 행성' ? '첫 거주지. 산소 마스크를 쓰고 밖에 나간다'
    : homeCls === '압력복 행성' ? '첫 거주지. 압력 돔과 압력복이 필요하다'
    : homeCls === '공격적 행성' ? '첫 거주지. 두꺼운 차폐 돔 안에 짓는다'
    : '첫 거주지. 대기가 없어 지하·차폐 거주구에 짓는다';
  const initial: State = {
    population: { adults: awake, children: 0, dormant, elderly: 0 },
    vital: { birthsWomb: 0, birthsNatural: 0, thawed: awake, deaths: 0 },
    drones: ship.drones,
    energyW: 0,
    productionTpy: 0,
    industryOutTpy: 0,
    industryT: 0,
    energyUse: Object.fromEntries(ENERGY_SPLIT.map(([k, f]) => [k, energyW * f])),
    resourceUse: Object.fromEntries(RES_SPLIT.map(([k, f]) => [k, resProd * 0.95 * f])),
    industryUse: Object.fromEntries(IND_SPLIT.map(([k, f]) => [k, indOut * 0.98 * f])),
    society: cfg.situation === 'emergency'
      ? { cohesion: 0.9, morale: 0.55, axes: { 보존_확장: 0, 신중_모험: 0.2, 합의_위임: -0.2, 인간_AI: 0.1 } }
      : { cohesion: 0.8, morale: 0.7, axes: { 보존_확장: 0, 신중_모험: 0, 합의_위임: 0.3, 인간_AI: 0 } },
    sites: [
      {
        id: 'chutter', name: '첫터', body: spec.home, kind: '거주지', population: Math.max(0, awake - Math.min(6, Math.floor(awake / 10))), drones: Math.max(0, ship.drones - 2),
        energyProdW: energyW, energyUseW: energyW * 0.935, resProdTpy: resProd, resUseTpy: resProd * 0.95, indOutTpy: indOut * 0.99, indUseTpy: indOut * 0.97, industryT: industryT * 0.99,
        foodProdTpy: foodProd, note: homeNote,
      },
      {
        id: 'mothership', name: `${shipName} 모선`, body: spec.home, kind: '우주선', orbital: true, population: Math.min(6, Math.floor(awake / 10)), drones: Math.min(2, ship.drones),
        energyProdW: 0, energyUseW: energyW * 0.023, resProdTpy: 0, resUseTpy: resProd * 0.016, indOutTpy: indOut * 0.01, indUseTpy: indOut * 0.0135, industryT: industryT * 0.01,
        note: `개척선 본체. ${home?.name ?? ''} 궤도에 머문다`,
      },
    ],
    flows: [],
    environment: structuredClone(spec.env),
    foodStockT,
  };
  if (mods.homeLife && initial.environment?.[spec.home]) initial.environment[spec.home].life = mods.homeLife;
  initial.drones = initial.sites.reduce((a, s) => a + s.drones, 0);
  initial.energyW = initial.sites.reduce((a, s) => a + s.energyProdW, 0);
  initial.productionTpy = initial.sites.reduce((a, s) => a + s.resProdTpy, 0);
  initial.industryOutTpy = initial.sites.reduce((a, s) => a + s.indOutTpy, 0);
  initial.industryT = initial.sites.reduce((a, s) => a + s.industryT, 0);
  initial.foodProdTpy = foodProd;

  // 카드 기록: 지연 공개 카드는 도착 보고서에 나오지 않고 정해진 날에 드러난다
  const arrivalCards: NonNullable<WorldInfo['arrivalCards']> = drawn.cards.map((x) => ({
    card: x.def.name,
    text: x.def.text(x.m, ctx),
    kind: x.def.kind,
    ...(x.def.delayed ? { revealed: false, revealDay: Math.round((x.def.delayed[0] + (x.def.delayed[1] - x.def.delayed[0]) * r()) * DAYS_PER_YEAR) } : {}),
    ...(x.def.effect ? { effect: x.def.effect(x.m) } : {}),
  }));

  const gp = DEFAULT_GROWTH;
  const f = ship.growthF;
  const scale = (p: [number, number]): [number, number] => [Math.round(p[0] * f), Math.round(p[1] * f)];
  const world: WorldInfo = {
    ship: {
      colonists: ship.colonists,
      embryos: Math.round(ship.embryos * mods.embryos),
      wombs: ship.wombs,
      power: `${e.reactor.kind} ${Math.round(ship.powerMWe * 10) / 10} MWe × ${e.reactor.n}`,
      printers: `${e.printerNote.split('(')[0]} ${ship.printers}기${e.printerNote.includes('(') ? `(${e.printerNote.split('(')[1]}` : ''}`,
      drones: ship.drones,
      ai: e.ai,
      researchRate: { human: Math.round(ship.research.human * mods.researchHuman * 100) / 100, ai: Math.round(ship.research.ai * mods.researchAi * 100) / 100 },
      foodStockMonths: ship.foodStockMonths,
      foodFacilities: `인공 조명 수경 농장(연 ${foodProd} t, 약 ${Math.round(foodProd / per)}명분)`,
      era: cfg.era,
      cargoT: ship.cargoT,
      traits: ship.traits,
    },
    conditions: { grade: grade.name, D: Math.max(-60, Math.min(80, Math.round(grade.D + mods.D))) },
    arrivalCards,
    derived: {
      initialDoublingDays: Math.round(70 * f),
      childRatioCap: 2,
      yearsToAdult: 18,
      elderlyAge: 65,
      lifeExpectancy: e.lifeExpectancy,
      thawAge: [25, 45],
      // 0.3.2: 첫 각성 인원 뒤의 해동자에는 아동이 섞인다(정상 출발 10%, 긴급 도피 20%)
      thawMix: defaultThawMix(cfg.situation === 'emergency'),
      fertility: 2.2,
      growth: { ...gp, boot: scale(gp.boot), planet: scale(gp.planet), space: scale(gp.space) },
      food: { ...DEFAULT_FOOD },
    },
    bodies: structuredClone(spec.phys) as Record<string, Record<string, unknown>>,
  };

  const situation = cfg.situation === 'emergency' ? `긴급 도피 출발(준비 ${cfg.prepYears}년)` : '정상 계획 출발';
  const { star, bodies } = spec;
  return {
    format: 'seedship-play',
    formatVersion: 3,
    id: opts.id,
    title: `${star.name} 개척`,
    status: 'in_progress',
    createdAt: new Date().toISOString(),
    settings: { optionCount: opts.optionCount, segmentYears: opts.segmentYears, maxYears: 400, autoDecide: opts.autoDecide, pregenerate: opts.pregenerate },
    start: {
      shipName,
      departureAD: cfg.era,
      voyageYears: ship.voyageYears,
      distanceLy: ship.distanceLy,
      arrivalDate: arrival(cfg.era, ship.voyageYears),
      grade: grade.name,
      arrivalLuck: level,
      situation,
      summary: `${cfg.era}년 ${situation}, ${ship.voyageYears}년 항해(${ship.distanceLy}광년). 동면인 ${ship.colonists}명(생존 ${survivors}명), 배아 ${world.ship.embryos.toLocaleString()}개, 인공자궁 ${ship.wombs}기, 프린터 ${ship.printers}기, 드론 ${ship.drones}기.`,
    },
    system: { star: { name: star.name, type: star.type, massSun: star.massSun, lumSun: star.lumSun, desc: star.desc }, bodies: structuredClone(bodies) },
    initialState: initial,
    segments: [],
    ai: opts.ai,
    world,
    usage: { calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0, unusedCostUsd: 0, ms: 0 },
    popModel: 1,
    setup: { system: spec.id, ...(spec.seed !== undefined ? { seed: spec.seed } : {}), ...(opts.hidden ? { hidden: true } : {}), config: structuredClone(cfg), gradeScore: grade.score, luckTarget: drawn.target, luckTotal: drawn.total },
  };
}

// ---------------------------------------------------------------- 지연 공개 카드

/** 이번 구간(startDay~endDay)에 드러나는 카드 */
export function cardsRevealing(rec: PlayRecord, startDay: number, endDay: number) {
  void startDay;
  return (rec.world?.arrivalCards ?? []).map((c, i) => ({ c, i })).filter(({ c }) => c.revealed === false && (c.revealDay ?? Infinity) < endDay);
}
