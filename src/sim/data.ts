// v0.10 시뮬레이터 데이터 표. 통합 기획서 v0.10(재기획) 3·4·5·7·8·16장을 옮긴 것이다.
// 모든 수치는 첫 균형안이다(시뮬레이터로 조정한다). 단위는 '1명의 1개월 소비 = 100'을 기준으로 한 무단위 수.

export type ResId = 'base' | 'vol' | 'rare' | 'fis' | 'n2' | 'alloy' | 'prop' | 'fuel' | 'ffuel' | 'goods' | 'parts' | 'chip' | 'food';

export const RES_IDS: ResId[] = ['base', 'vol', 'rare', 'fis', 'n2', 'alloy', 'prop', 'fuel', 'ffuel', 'goods', 'parts', 'chip', 'food'];
export const BASIC: ResId[] = ['base', 'vol', 'rare', 'fis', 'n2'];
export const DERIVED: ResId[] = ['alloy', 'prop', 'fuel', 'ffuel', 'goods', 'parts', 'chip'];

export const RES_NAME: Record<ResId, string> = {
  base: '기반 광물', vol: '휘발물', rare: '희소 원소', fis: '핵원료', n2: '질소',
  alloy: '합금', prop: '추진제', fuel: '핵연료', ffuel: '융합 연료', goods: '소비재', parts: '부품', chip: '첨단 부품', food: '식량',
};

/** 수송 계산용 질량(t/단위) */
export const RES_MASS: Record<ResId, number> = {
  base: 1, vol: 1, rare: 0.01, fis: 1, n2: 1, alloy: 1, prop: 1, fuel: 0.01, ffuel: 0.005, goods: 0.0001, parts: 0.01, chip: 0.01, food: 0.00037,
};

export type Res = Partial<Record<ResId, number>>;

// ---------------------------------------------------------------- 환경 등급(7-1)

export type EnvGrade = 'E1' | 'E2' | 'E3' | 'E4' | 'E5' | 'E6' | 'E7' | 'E8';

export interface EnvMult {
  base: number;
  alloy: number;
  chip: number;
  months: number;
  upkeep: number;
  /** 공간 100당 확장비 [기반, 합금, 첨단] */
  expand: [number, number, number];
  /** 거주 배수(11-7) */
  live: number;
}

export const ENV: Record<EnvGrade, EnvMult> = {
  E1: { base: 0.8, alloy: 0.6, chip: 1, months: 0.8, upkeep: 0.6, expand: [50, 0, 0], live: 0.9 },
  E2: { base: 1, alloy: 1, chip: 1, months: 1, upkeep: 1, expand: [100, 30, 0], live: 1.0 },
  E3: { base: 1.2, alloy: 1.3, chip: 1.1, months: 1.2, upkeep: 1.3, expand: [120, 50, 0], live: 1.3 },
  E4: { base: 1.5, alloy: 2.5, chip: 1.5, months: 1.8, upkeep: 2.5, expand: [150, 150, 100], live: 1.5 },
  E5: { base: 1.0, alloy: 1.2, chip: 1.1, months: 1.2, upkeep: 1.2, expand: [150, 30, 0], live: 1.3 },
  E6: { base: 0.3, alloy: 2.0, chip: 1.3, months: 1.3, upkeep: 1.5, expand: [0, 150, 100], live: 1.3 },
  E7: { base: 0.3, alloy: 2.2, chip: 1.4, months: 1.5, upkeep: 1.8, expand: [0, 170, 150], live: 1.3 },
  E8: { base: 0.2, alloy: 3, chip: 2, months: 2, upkeep: 3, expand: [0, 300, 300], live: 1.5 },
};

/** 유지보수율(월, 0-1의 5번 결정: 0.3%) */
export const UPKEEP_RATE = 0.003;

/**
 * 부품 분리(v0.11 선행 작업, 기획자 결정 2026-12-06).
 * 시설 표의 세 번째 건설비 열(c, 예전 '첨단')을 부품과 첨단 부품으로 나눈다.
 * - 일반 시설·거점: 부품 2c
 * - 고급 시설(adv): 부품 c + 첨단 0.5c
 * - 우주 환경(E6·E7·E8)의 시설·거점: 위에 첨단 0.25c를 더한다(방사선·진공용 전자 부품)
 * 환경의 '첨단' 배율(ENV.chip)은 부품과 첨단 모두에 곱한다. 유지보수도 같은 구성이다.
 */
export const PARTS = {
  general: 2,
  advParts: 1,
  advChip: 0.5,
  spaceChip: 0.25,
  /** 드론 1기 월 유지(일할 때. 보관 중이면 20%) */
  droneParts: 1,
  droneChip: 0.05,
};
export const SPACE_ENV: EnvGrade[] = ['E6', 'E7', 'E8'];

// ---------------------------------------------------------------- 시설(8장)

export type FacCat = 'energy' | 'resource' | 'industry' | 'bio' | 'terra' | 'life' | 'care' | 'obs' | 'transport' | 'science';
export type Where = 'surface' | 'greenhouse' | 'space' | 'any' | 'star' | 'atmo' | 'open' | 'ship';

export interface FacDef {
  id: string;
  name: string;
  cat: FacCat;
  tier: 1 | 2 | 3;
  /** 건설비 [기반, 합금, 전자 부품 c] (용량 1, E2). c는 PARTS 규칙으로 부품·첨단에 나뉜다 */
  cost: [number, number, number];
  /** 고급 시설: 전자 부품 c의 일부를 첨단 부품으로 낸다(PARTS) */
  adv?: boolean;
  /** 건설 기간(개월, E2) */
  months: number;
  /** 운영 관리력(용량 1) */
  labor: number;
  /** 직무 등급 */
  job: 1 | 2 | 3;
  /** 안드로이드 효율 2(보육·교육) */
  care?: boolean;
  /** 운영 에너지(상시, 용량 1) */
  energy: number;
  inputs?: Res;
  outputs?: Res;
  /** 에너지 생산(용량 1). solar는 별빛 계수를 곱한다 */
  energyOut?: number;
  solar?: 'surface' | 'space' | 'swarm';
  /** 채굴: 산출에 이 자원의 채취 계수를 곱한다 */
  extract?: ResId | 'he3';
  where: Where;
  /** 공간(용량 1) */
  space: number;
  commission?: boolean;
  /** 특수 효과 */
  housing?: number;
  childcare?: number;
  medical?: number;
  /** 쾌적함 산출(v0.11.2): 한 달에 이만큼의 '보정한 사람'을 쾌적하게 한다. 쌓이지 않는다 */
  comfort?: number;
  ai?: number;
  drones?: number;
  androids?: number;
  wombs?: number;
  /** 자동 운영자가 v0.10에서 짓지 않는 시설 */
  manual?: boolean;
  /** 건설비에 더하는 다른 파생 자원(용량 1, E2, 기반 광물 환경 배율) */
  costExtra?: Res;
  /** 유지보수율(월). 없으면 UPKEEP_RATE */
  upkeepRate?: number;
  /** 쉬는 몫도 유지보수를 낸다 */
  upkeepIdle?: boolean;
  /** 쉬어도 쓰는 대기 전력(용량 1) */
  standby?: number;
  /** 연구 산출/월(용량 1) */
  research?: number;
}

/**
 * 시설 일손 배율(v0.14 결정, 통합 기획서 20-5 ①의 (다)): 표의 운영 관리력 × 2.
 * 개척선 원자로·연구소·거점 본부는 뺀다(연구소는 연구 인원 목표가 성인 비율로 정해져 있어 곱하면 연구 속도가 반이 된다).
 * 사람이 모자라면 '비상 근무'(overwork.ts)가 사람 1명의 관리력을 1.4~2로 올린다.
 */
export const LABOR_MUL = 2;
const NO_LABOR_MUL = new Set(['shipreactor', 'lab', 'hq']);
const F = (d: Omit<FacDef, 'space'> & { space?: number }): FacDef => ({ space: 100, ...d, labor: NO_LABOR_MUL.has(d.id) ? d.labor : d.labor * LABOR_MUL });

export const FAC: Record<string, FacDef> = Object.fromEntries(
  [
    // 8-1 자원 생산
    F({ id: 'mine', name: '광산', cat: 'resource', tier: 1, cost: [60, 30, 30], months: 2, labor: 4, job: 1, energy: 50, outputs: { base: 400 }, extract: 'base', where: 'surface' }),
    F({ id: 'icemine', name: '얼음 채굴장', cat: 'resource', tier: 1, cost: [60, 30, 30], months: 2, labor: 4, job: 1, energy: 50, outputs: { vol: 300 }, extract: 'vol', where: 'surface' }),
    F({ id: 'raremine', name: '희소 광산', cat: 'resource', tier: 1, cost: [60, 30, 30], months: 2, labor: 4, job: 1, energy: 50, outputs: { rare: 200 }, extract: 'rare', where: 'surface' }),
    F({ id: 'fismine', name: '핵원료 광산', cat: 'resource', tier: 1, cost: [60, 30, 30], months: 2, labor: 4, job: 1, energy: 50, outputs: { fis: 10 }, extract: 'fis', where: 'surface' }),
    F({ id: 'n2col', name: '질소 수집소', cat: 'resource', tier: 1, cost: [40, 40, 50], months: 3, labor: 3, job: 1, energy: 80, outputs: { n2: 300 }, extract: 'n2', where: 'atmo' }),
    F({ id: 'he3col', name: '헬륨-3 수집소', cat: 'resource', tier: 3, cost: [40, 40, 50], months: 3, labor: 3, job: 1, energy: 80, outputs: { ffuel: 10 }, extract: 'he3', where: 'atmo' }),
    // 8-2 에너지
    F({ id: 'solar', name: '지표 태양광', cat: 'energy', tier: 1, cost: [20, 20, 40], months: 2, labor: 0.5, job: 1, energy: 0, energyOut: 250, solar: 'surface', where: 'surface' }),
    F({ id: 'spacesolar', name: '우주 태양광', cat: 'energy', tier: 1, cost: [0, 30, 50], months: 2, labor: 0.5, job: 1, energy: 0, energyOut: 340, solar: 'space', where: 'space', space: 10 }),
    F({ id: 'fission', name: '핵분열 발전소', cat: 'energy', tier: 1, cost: [150, 100, 200], months: 6, labor: 3, job: 2, energy: 0, energyOut: 2000, inputs: { fuel: 2 }, where: 'any', commission: true }),
    F({ id: 'shipreactor', name: '개척선 원자로', cat: 'energy', tier: 1, cost: [0, 0, 0], months: 0, labor: 3, job: 2, energy: 0, energyOut: 5000, inputs: { fuel: 5 }, where: 'ship', manual: true, space: 0 }),
    F({ id: 'fusion', name: '핵융합 발전소', cat: 'energy', tier: 3, adv: true, cost: [200, 300, 800], months: 12, labor: 5, job: 2, energy: 0, energyOut: 50000, inputs: { ffuel: 2 }, where: 'any', commission: true }),
    F({ id: 'swarm', name: '스웜 구획', cat: 'energy', tier: 2, cost: [0, 300, 300], months: 8, labor: 1, job: 2, energy: 0, energyOut: 100000, solar: 'swarm', where: 'star', space: 0 }),
    // 8-3 산업
    F({ id: 'smelter', name: '제련소', cat: 'industry', tier: 1, cost: [100, 60, 100], months: 4, labor: 5, job: 2, energy: 300, inputs: { base: 400, rare: 20 }, outputs: { alloy: 200 }, where: 'any', commission: true }),
    F({ id: 'propplant', name: '추진제 공장', cat: 'industry', tier: 1, cost: [60, 60, 80], months: 3, labor: 3, job: 2, energy: 400, inputs: { vol: 300 }, outputs: { prop: 250 }, where: 'any' }),
    F({ id: 'fuelplant', name: '핵연료 가공소', cat: 'industry', tier: 1, cost: [100, 80, 200], months: 5, labor: 4, job: 2, energy: 200, inputs: { fis: 10 }, outputs: { fuel: 20 }, where: 'any' }),
    F({ id: 'ffuelplant', name: '융합 연료 가공소', cat: 'industry', tier: 3, cost: [150, 150, 300], months: 8, labor: 5, job: 2, energy: 2000, inputs: { vol: 1000 }, outputs: { ffuel: 10 }, where: 'any' }),
    F({ id: 'goodsplant', name: '소비재 공장', cat: 'industry', tier: 1, cost: [60, 40, 100], months: 3, labor: 3, job: 2, energy: 150, inputs: { base: 20, vol: 20 }, outputs: { goods: 2000 }, where: 'any' }),
    F({ id: 'chipfab', name: '첨단 부품 공장', cat: 'industry', tier: 1, adv: true, cost: [100, 100, 500], months: 8, labor: 8, job: 3, energy: 2000, inputs: { rare: 40, vol: 10 }, outputs: { chip: 100 }, where: 'any' }),
    F({ id: 'partsfab', name: '부품 공장', cat: 'industry', tier: 1, cost: [80, 60, 50], months: 3, labor: 4, job: 2, energy: 300, inputs: { base: 100, alloy: 20, rare: 5 }, outputs: { parts: 400 }, where: 'any' }),
    F({ id: 'dronefab', name: '드론 공장', cat: 'industry', tier: 1, cost: [80, 80, 300], months: 6, labor: 5, job: 2, energy: 400, inputs: { alloy: 50, parts: 300, chip: 20 }, drones: 10, where: 'any' }),
    F({ id: 'androidfab', name: '안드로이드 공장', cat: 'industry', tier: 2, adv: true, cost: [80, 80, 300], months: 6, labor: 5, job: 2, energy: 400, inputs: { alloy: 20, chip: 300 }, androids: 1, where: 'any' }),
    F({ id: 'compute', name: '연산 센터', cat: 'industry', tier: 1, adv: true, cost: [0, 50, 1000], months: 6, labor: 2, job: 2, energy: 1000, ai: 20, where: 'any' }),
    F({ id: 'plasma', name: '플라즈마 정련소', cat: 'industry', tier: 3, adv: true, cost: [0, 500, 1000], months: 16, labor: 4, job: 2, energy: 20000, inputs: { base: 2000 }, outputs: { rare: 400, vol: 100 }, where: 'any', commission: true }),
    // 8-4 생물
    F({ id: 'greenhouse', name: '온실 농장', cat: 'bio', tier: 1, cost: [100, 20, 20], months: 2, labor: 2, job: 1, energy: 20, inputs: { vol: 5, n2: 1 }, outputs: { food: 500 }, where: 'greenhouse' }),
    F({ id: 'hydro', name: '수경 농장', cat: 'bio', tier: 1, cost: [30, 50, 100], months: 3, labor: 2, job: 1, energy: 200, inputs: { vol: 5, n2: 1 }, outputs: { food: 500 }, where: 'any' }),
    F({ id: 'openfarm', name: '개방 농지', cat: 'bio', tier: 1, cost: [20, 0, 0], months: 1, labor: 1, job: 1, energy: 5, inputs: { vol: 2, n2: 1 }, outputs: { food: 800 }, where: 'open' }),
    F({ id: 'synth', name: '식량 합성소', cat: 'bio', tier: 2, adv: true, cost: [0, 40, 200], months: 3, labor: 2, job: 2, energy: 1500, inputs: { vol: 40, n2: 2 }, outputs: { food: 500 }, where: 'any', space: 50 }),
    F({ id: 'womb', name: '인공자궁실', cat: 'bio', tier: 2, adv: true, cost: [0, 80, 1600], months: 6, labor: 0, job: 3, energy: 0, wombs: 4, where: 'any' }),
    // 8-5 테라포밍(v0.10에서는 짓지 않는다)
    F({ id: 'atmoplant', name: '대기 개조 플랜트', cat: 'terra', tier: 3, adv: true, cost: [300, 200, 400], months: 16, labor: 6, job: 2, energy: 20000, inputs: { vol: 200, n2: 500 }, where: 'surface', manual: true }),
    F({ id: 'ecoseed', name: '생태 접종소', cat: 'terra', tier: 2, adv: true, cost: [100, 60, 300], months: 8, labor: 6, job: 3, energy: 500, inputs: { vol: 20, food: 200 }, where: 'surface', manual: true }),
    F({ id: 'mirror', name: '궤도 거울·차광막', cat: 'terra', tier: 3, adv: true, cost: [0, 1000, 500], months: 30, labor: 1, job: 2, energy: 0, where: 'space', manual: true }),
    // 6-3 거점 본부(v0.14): 거점이 생길 때 함께 생긴다. 확장·이전·철거 불가, 재해 피해 없음. 산출은 고정값(설비 효율 없음)이고
    // 기술 수준에 따라 ×1.0/1.2/1.4(hqMul). 거주 5명, 식량 = 거주 인원분, 에너지 = 그 거점 유지 에너지. 관리력 2는 사람만 채운다
    F({ id: 'hq', name: '거점 본부', cat: 'life', tier: 1, cost: [0, 0, 0], months: 0, labor: 2, job: 1, energy: 0, outputs: { food: 500 }, energyOut: 0, housing: 5, where: 'any', manual: true }),
    // 8-6 생활
    F({ id: 'housing', name: '거주 시설', cat: 'life', tier: 1, cost: [80, 30, 50], months: 3, labor: 1, job: 1, energy: 40, inputs: { vol: 2, n2: 0.2 }, housing: 20, where: 'any' }),
    F({ id: 'amenity', name: '쾌적 시설', cat: 'life', tier: 1, cost: [60, 20, 0], months: 2, labor: 1, job: 1, energy: 20, inputs: { goods: 200 }, comfort: 50, where: 'any' }),
    F({ id: 'medical', name: '의료 시설', cat: 'life', tier: 1, cost: [60, 40, 200], months: 4, labor: 4, job: 3, energy: 100, inputs: { goods: 200 }, medical: 500, where: 'any' }),
    // 8-7 보육·교육
    F({ id: 'childcare', name: '보육 시설', cat: 'care', tier: 1, cost: [60, 20, 50], months: 2, labor: 3, job: 3, care: true, energy: 30, inputs: { goods: 300 }, childcare: 20, where: 'any' }),
    F({ id: 'education', name: '교육·훈련 시설', cat: 'care', tier: 1, cost: [60, 30, 200], months: 3, labor: 3, job: 3, care: true, energy: 60, inputs: { goods: 100 }, where: 'any', manual: true }),
    // 8-8 관측·통신
    // 8-13 연구(연구-체계 초안, 2026-12-05 결정)
    F({ id: 'lab', name: '연구소', cat: 'science', tier: 1, adv: true, cost: [100, 150, 600], costExtra: { goods: 500 }, months: 8, labor: 6, job: 3, care: true, energy: 800, standby: 200, inputs: { chip: 10, parts: 20, goods: 200, alloy: 10 }, research: 10, upkeepRate: 0.01, upkeepIdle: true, where: 'any' }),
    F({ id: 'observatory', name: '탐지 관측소', cat: 'obs', tier: 1, adv: true, cost: [0, 100, 300], months: 4, labor: 2, job: 2, energy: 200, where: 'any' }),
    F({ id: 'defense', name: '행성 방어', cat: 'obs', tier: 2, adv: true, cost: [0, 800, 500], months: 12, labor: 4, job: 2, energy: 500, where: 'space' }),
    F({ id: 'earthcomm', name: '지구 통신소', cat: 'obs', tier: 1, adv: true, cost: [100, 200, 400], months: 8, labor: 2, job: 2, energy: 3000, where: 'surface' }),
    // 8-9 수송·건조·방열 + 8-12 관제
    F({ id: 'massdriver', name: '질량 투사기', cat: 'transport', tier: 2, cost: [300, 200, 300], months: 12, labor: 3, job: 2, energy: 0, where: 'surface' }),
    F({ id: 'elevator', name: '우주 엘리베이터', cat: 'transport', tier: 3, adv: true, cost: [0, 20000, 5000], months: 200, labor: 10, job: 2, energy: 0, where: 'surface', commission: true, manual: true }),
    F({ id: 'radiator', name: '방열 시설', cat: 'transport', tier: 3, adv: true, cost: [0, 2000, 1000], months: 24, labor: 2, job: 2, energy: 0, where: 'surface', manual: true }),
    F({ id: 'control', name: '궤도 관제 센터', cat: 'transport', tier: 2, adv: true, cost: [0, 500, 800], months: 8, labor: 6, job: 2, energy: 1000, where: 'space' }),
  ].map((d) => [d.id, d]),
);

/**
 * 생산 처리 순서(아래 사슬부터). 식량 시설은 채굴 바로 다음이다(v0.11 수정):
 * 산업 뒤에 두면 휘발물이 모자란 달에 추진제 공장이 휘발물을 먼저 다 써서 농장이 멈추고 굶주림이 났다.
 */
export const CHAIN_ORDER: string[] = [
  'mine', 'icemine', 'raremine', 'fismine', 'n2col', 'he3col',
  'greenhouse', 'hydro', 'openfarm', 'synth',
  'smelter', 'propplant', 'fuelplant', 'ffuelplant', 'goodsplant', 'partsfab', 'chipfab',
  'dronefab', 'androidfab', 'compute', 'plasma',
  // 쾌적 시설은 보육·의료 다음에 소비재를 받는다(v0.11.3: 모자라면 여가부터 줄어든다)
  'hq', 'housing', 'medical', 'childcare', 'amenity', 'education', 'observatory', 'defense', 'earthcomm',
  'massdriver', 'elevator', 'radiator', 'control', 'atmoplant', 'ecoseed', 'mirror', 'womb',
  'lab',
];

// ---------------------------------------------------------------- 거점(6-2)

export type BaseKind = 'settlement' | 'outpost' | 'station' | 'deepbase' | 'floatbase' | 'habitat' | 'megahab' | 'swarm' | 'ship';

export interface BaseDef {
  kind: BaseKind;
  name: string;
  cost: [number, number, number];
  months: number;
  space: number;
  maxSpace: number | 'body';
  upkeepEnergy: number;
  tier: 1 | 2 | 3;
}

export const BASES: Record<BaseKind, BaseDef> = {
  settlement: { kind: 'settlement', name: '정착지', cost: [300, 100, 200], months: 6, space: 500, maxSpace: 'body', upkeepEnergy: 50, tier: 1 },
  outpost: { kind: 'outpost', name: '기지', cost: [100, 50, 100], months: 3, space: 200, maxSpace: 'body', upkeepEnergy: 20, tier: 1 },
  station: { kind: 'station', name: '궤도 정거장', cost: [0, 400, 400], months: 8, space: 300, maxSpace: 3000, upkeepEnergy: 100, tier: 1 },
  deepbase: { kind: 'deepbase', name: '우주 기지', cost: [0, 300, 300], months: 6, space: 200, maxSpace: 2000, upkeepEnergy: 80, tier: 1 },
  floatbase: { kind: 'floatbase', name: '대기 부유 기지', cost: [0, 600, 600], months: 12, space: 200, maxSpace: 1500, upkeepEnergy: 150, tier: 2 },
  habitat: { kind: 'habitat', name: '회전 거주구', cost: [0, 3000, 2000], months: 40, space: 2000, maxSpace: 20000, upkeepEnergy: 500, tier: 2 },
  // v0.15: 대사업 '거대 우주 거주구'가 만든다(직접 짓지 않는다). 정거장 시설 모두, 1 G 회전
  megahab: { kind: 'megahab', name: '거대 우주 거주구', cost: [0, 0, 0], months: 0, space: 100000, maxSpace: 500000, upkeepEnergy: 2000, tier: 3 },
  swarm: { kind: 'swarm', name: '스웜', cost: [0, 0, 0], months: 0, space: 1e12, maxSpace: 1e12, upkeepEnergy: 0, tier: 2 },
  ship: { kind: 'ship', name: '개척선', cost: [0, 0, 0], months: 0, space: 4000, maxSpace: 4000, upkeepEnergy: 0, tier: 1 },
};

// ---------------------------------------------------------------- 시대(16-2)

export type EraYear = 2050 | 2070 | 2090;

export interface Era {
  year: EraYear;
  e: number;
  level: 1 | 2 | 3;
  ve: [number, number];
  droneSpan: number;
  ai: number;
  thawLimit: number;
  birthBase: number;
  shipSpinG: number;
  link: 1 | 2 | 3;
  lifeExp: number;
  dormant: number;
  embryos: number;
  dormantSurvival: number;
  shipSpace: number;
  reactorE: number;
  reactorFuel: 'fuel' | 'ffuel';
  shipHousing: number;
  shipHydro: number;
  wombs: number;
  drones: number;
  androids: number;
  kit: Record<string, number>;
  kitBases: BaseKind[];
  /** 개척선에 싣고 온 탐사선(v0.14.1) */
  probes: number;
  stock: Res;
  goodsMonths: number;
  foodMonths: number;
}

export const ERAS: Record<EraYear, Era> = {
  2050: {
    year: 2050, e: 1.0, level: 1, ve: [4.4, 20], droneSpan: 5, ai: 20, thawLimit: 30, birthBase: 0.95, shipSpinG: 0, link: 1, lifeExp: 85,
    dormant: 150, embryos: 5000, dormantSurvival: 0.9, shipSpace: 1900, /* 1500 + 인공자궁 장치 16대(4실)가 더 차지하는 공간 400. 2050 장치 수를 4에서 20으로 올렸다(v0.16.6) */ reactorE: 1000, reactorFuel: 'fuel', shipHousing: 2, shipHydro: 8, wombs: 20,
    drones: 60, androids: 0, kit: { greenhouse: 6, housing: 4, mine: 2, icemine: 1, solar: 4, smelter: 1, goodsplant: 1, partsfab: 1, chipfab: 1, raremine: 1, lab: 1 }, kitBases: ['outpost'], probes: 2,
    stock: { alloy: 200, parts: 3000, chip: 600, prop: 100, fuel: 400, rare: 100 }, goodsMonths: 12, foodMonths: 12,
  },
  2070: {
    year: 2070, e: 1.2, level: 2, ve: [9, 30], droneSpan: 20, ai: 100, thawLimit: 30, birthBase: 0.99, shipSpinG: 0, link: 2, lifeExp: 95,
    dormant: 500, embryos: 20000, dormantSurvival: 0.98, shipSpace: 5000, reactorE: 5000, reactorFuel: 'fuel', shipHousing: 6, shipHydro: 26, wombs: 40,
    drones: 240, androids: 10, kit: { greenhouse: 20, housing: 10, mine: 4, icemine: 1, solar: 10, smelter: 1, partsfab: 1 }, kitBases: ['settlement'], probes: 3,
    stock: { alloy: 300, parts: 18000, chip: 3600, prop: 500, fuel: 2000, rare: 400 }, goodsMonths: 24, foodMonths: 18,
  },
  2090: {
    year: 2090, e: 1.5, level: 3, ve: [9, 60], droneSpan: 50, ai: 1000, thawLimit: 100, birthBase: 0.995, shipSpinG: 0.5, link: 3, lifeExp: 115,
    dormant: 1500, embryos: 100000, dormantSurvival: 0.995, shipSpace: 20000, reactorE: 50000, reactorFuel: 'ffuel', shipHousing: 20, shipHydro: 90, wombs: 200,
    drones: 2000, androids: 100,
    kit: { greenhouse: 60, housing: 40, mine: 12, icemine: 4, raremine: 2, solar: 20, smelter: 4, partsfab: 3, chipfab: 1, dronefab: 1 }, kitBases: ['settlement', 'settlement', 'station'], probes: 3,
    stock: { alloy: 3000, parts: 120000, chip: 24000, prop: 5000, ffuel: 400, rare: 4000 }, goodsMonths: 36, foodMonths: 24,
  },
};

// ---------------------------------------------------------------- 기술(8-11)

/**
 * 기술 수준 값(v0.15, 통합 기획서 22-4 (A) 기획자 결정: 시작 연도별로 다른 것은 시작 조건뿐).
 * 설비 효율·추진 ve·드론 감독 수·인공자궁 출산 성공률·기대 수명 기준·순항 속도는 출발 연도가 아니라 정착지 기술 수준을 따른다.
 * 값은 v0.14까지의 2050·2070·2090 시대값 그대로(T1·T2·T3). 도약 중에는 진행률만큼 사이 값, 끝나면 그 수준 값.
 */
export interface TechVals { e: number; ve: [number, number]; droneSpan: number; birthBase: number; lifeExp: number; cruise: number }
export const TECH_VALS: Record<1 | 2 | 3, TechVals> = {
  1: { e: 1.0, ve: [4.4, 20], droneSpan: 5, birthBase: 0.95, lifeExp: 85, cruise: 0.03 },
  2: { e: 1.2, ve: [9, 30], droneSpan: 20, birthBase: 0.99, lifeExp: 95, cruise: 0.06 },
  3: { e: 1.5, ve: [9, 60], droneSpan: 50, birthBase: 0.995, lifeExp: 115, cruise: 0.12 },
};

/** 시설 등급이 수준보다 한·두 단계 높을 때의 계수 */
export const TIER_COEF = [1.0, 0.7, 0.5];
export const LEAP = {
  1: { months: 36 },
  2: { months: 60 },
} as const;
/**
 * 도약 비용(0.10 보완): 가진 설비를 새 세대로 바꾸는 값.
 * 시작 때 '지금 있는 시설·거점(개척선 본체 제외)을 처음부터 지을 때의 합금·첨단 부품'의 LEAP_SHARE를 도약 기간에 나눠 매달 내고,
 * 에너지는 시작 때 발전량의 LEAP_ENERGY_SHARE를 매달 쓴다. 값은 시작 때 정해 끝까지 고정한다.
 */
export const LEAP_SHARE = 0.3;

/**
 * 연구(통합 기획서 8-13, 2026-12-05 결정). 시뮬레이션 테스트로 맞출 값을 한곳에 모았다.
 * 연구는 쓰지 않는 누적값이다. 도약 조건, 연구 보너스 b, 사업 착수 기준에 쓴다.
 */
export const RESEARCH = {
  /** 도약 조건: 이 등급으로 오르려면 연구가 이 값 이상 */
  threshold: { 2: 20000, 3: 200000 } as Record<2 | 3, number>,
  /** 시대 시작값(지구에서 가져온 지식) */
  start: { 2050: 5000, 2070: 20000, 2090: 200000 } as Record<EraYear, number>,
  /** 긴급 출발 준비 기간(년)별 시작값 보존율 */
  emergencyKeep: { 1: 0.5, 3: 0.9, 5: 0.95 } as Record<number, number>,
  /** 보너스 b = bonusK × log2(1 + R / bonusRef) */
  bonusK: 0.02,
  bonusRef: 20000,
  /** b의 효과: 기대 수명 + lifeYears × b년, 피해 무효화 확률 = guardMul × b(상한 guardMax) */
  lifeYears: 70,
  guardMul: 1,
  guardMax: 0.5,
  /** 연구 인원 목표(성인 비율): 다음 기준 전 / 기준 넘음·T3. 보존↔확장 성향으로 0.75~1.25배 */
  staffShare: { below: 0.04, above: 0.02 },
  /** 작은 정착지의 연구소 투입 배율: 깨어 있는 인구 ÷ smallPop(하한 smallMin, 상한 1). 산출은 그대로 */
  smallPop: 5000,
  smallMin: 0.25,
  /** 쓰고 남은 AI 용량 1당 연구/월(× 시대 e × 기술 등급별 배율 aiTier). v0.16.4: 안드로이드 투입에 쓰고 남은 몫만 낸다 */
  aiPerUnit: 0.1,
  /** 남는 AI 용량 연구의 기술 등급별 배율(기획자 결정: T1/T2/T3 차등). 주된 연구 공급처가 되지 않도록 */
  aiTier: { 1: 0.5, 2: 1, 3: 1.5 } as Record<1 | 2 | 3, number>,
  /** 이달 연구에서 AI 몫의 상한 비율(기획자 결정 10% 미만): AI 연구 ≤ 이 비율 ÷ (1 − 이 비율) × 연구소 연구 */
  aiShareMax: 0.09,
  /** 연구소를 잃은 비율 × 이 값만큼 연구가 깎인다 */
  labLoss: 0.1,
  /** 지구 간소화 패킷이 연구 기준을 낮출 수 있는 하한 배율(비용·기간 배율 하한 0.3과 따로) */
  packetFloor: 0.7,
  /** 연구 기준이 있는 사업 */
  gates: { atmoplant: 500000, seedship: 50000, seedshipEmergency: 100000 },
  /** 지구 좋은 소식 중 연구 자료 확률, 크기(이번 달 연구 산출의 몇 개월분, 최소 earthMin) */
  earthChance: 0.15,
  earthMonths: [12, 36] as [number, number],
  earthMin: 500,
  /** 탐사 완료 연구(× 시대 e)와 발견별 추가 */
  discoveryBase: [20, 60] as [number, number],
  discoveryFind: { deposit: 100, ice: 50, lava: 100, tectonic: 50, life: 1000 },
};
export const LEAP_ENERGY_SHARE = 0.15;
export const EXPLORE_TIER_MULT = [1.0, 0.8, 0.6];

// ---------------------------------------------------------------- 채취 등급(12-1)

export type Grade = 'S' | 'A' | 'B' | 'C' | 'D' | 'E' | '-';
export const GRADE_COEF: Record<Grade, number> = { S: 1.5, A: 1.2, B: 1.0, C: 0.6, D: 0.3, E: 0.1, '-': 0 };
export const GRADE_ORDER: Grade[] = ['-', 'E', 'D', 'C', 'B', 'A', 'S'];
export function shiftGrade(g: Grade, d: number): Grade {
  if (g === '-') return g;
  const i = Math.max(1, Math.min(GRADE_ORDER.length - 1, GRADE_ORDER.indexOf(g) + d));
  return GRADE_ORDER[i];
}

/** 천체 종류 → [기반, 휘발물, 희소, 핵원료, 질소, 헬륨-3] (12-2) */
export type BodyType =
  | 'mercury' | 'mask' | 'ocean' | 'pressure' | 'hostile' | 'coldrock' | 'rockmoon' | 'icemoonOut' | 'icemoonIn' | 'volcanic'
  | 'triton' | 'astC' | 'astS' | 'astM' | 'belt' | 'gas' | 'icegiant';

export const BODY_GRADES: Record<BodyType, [Grade, Grade, Grade, Grade, Grade, Grade]> = {
  mercury: ['A', 'E', 'B', 'C', 'E', '-'],
  mask: ['B', 'B', 'C', 'C', 'S', '-'],
  ocean: ['D', 'S', 'D', 'D', 'S', '-'],
  pressure: ['B', 'C', 'C', 'C', 'C', '-'],
  hostile: ['C', 'C', 'D', 'D', 'S', '-'],
  coldrock: ['A', 'D', 'C', 'C', 'E', '-'],
  rockmoon: ['A', 'D', 'C', 'C', 'E', '-'],
  icemoonOut: ['C', 'S', 'D', 'D', 'D', '-'],
  icemoonIn: ['C', 'A', 'D', 'D', 'D', '-'],
  volcanic: ['B', 'C', 'B', 'D', 'E', '-'],
  triton: ['C', 'S', 'D', 'D', 'S', '-'],
  astC: ['B', 'B', 'C', 'D', 'D', '-'],
  astS: ['A', 'D', 'C', 'D', 'E', '-'],
  astM: ['S', 'E', 'A', 'D', 'E', '-'],
  belt: ['A', 'C', 'B', 'D', 'E', '-'],
  gas: ['-', 'A', '-', '-', 'C', 'B'],
  icegiant: ['-', 'A', '-', '-', 'C', 'A'],
};

export const BODY_TYPE_NAME: Record<BodyType, string> = {
  mercury: '수성형', mask: '마스크 행성', ocean: '바다 행성', pressure: '압력복 행성', hostile: '공격적 행성', coldrock: '차가운 암석 행성',
  rockmoon: '암석 위성', icemoonOut: '얼음 위성(방사선대 밖)', icemoonIn: '얼음 위성(방사선대 안)', volcanic: '화산 위성', triton: '얼음 거인 위성',
  astC: 'C형 소행성', astS: 'S형 소행성', astM: 'M형 소행성', belt: '소행성대', gas: '가스 행성', icegiant: '얼음 거인',
};

// ---------------------------------------------------------------- 별(13-3)

export const FLARE: Record<string, { rate: number; dmg: number }> = {
  F: { rate: 0.05, dmg: 0.8 },
  G: { rate: 0.1, dmg: 1.0 },
  K: { rate: 0.3, dmg: 1.0 },
  M: { rate: 1.5, dmg: 2.0 },
};
// 0.10 조정(플레어가 성장의 주된 장애물이 되지 않게): 빈도 배율, 피해 등급 확률[경미, 중대, 치명], 시설 손실 배율
export const FLARE_TUNE = { rate: 0.5, sev: [0.8, 0.18, 0.02] as [number, number, number], loss: 1 };
/**
 * 플레어 피해(v0.11.4, 기획자 결정): 영구 손실은 작게, 대신 전자·발전 시설의 일시 정지를 둔다.
 * 실제 큰 플레어는 패널을 몇 %만 깎고, 큰 피해는 장비가 멈추거나 고장 나 수리하는 형태다
 */
export const FLARE_DMG = {
  /** 영구 손실(노출 시설) */
  facility: { minor: [0.01, 0.05], major: [0.05, 0.15], fatal: [0.15, 0.3] } as Record<Sev, [number, number]>,
  /** 일시 정지 비율 */
  outage: { minor: [0.1, 0.3], major: [0.3, 0.6], fatal: [0.5, 0.9] } as Record<Sev, [number, number]>,
  /** 정지 기간(개월, 그동안 고르게 복구) */
  months: { minor: [1, 2], major: [2, 4], fatal: [3, 6] } as Record<Sev, [number, number]>,
  /** 플레어에 약한 시설(나머지는 영구 손실 × 0.3, 정지 없음) */
  exposed: ['solar', 'spacesolar', 'swarm', 'observatory', 'compute', 'dronefab'],
  /** 거리 배율 = clamp(√햇빛 세기, lo, hi): 입자 양은 거리 제곱에 반비례 */
  distLo: 0.3,
  distHi: 2,
};

/** 플레어 거리 배율 */
export const flareDist = (flux: number | undefined) => Math.max(FLARE_DMG.distLo, Math.min(FLARE_DMG.distHi, Math.sqrt(flux ?? 1)));

// ---------------------------------------------------------------- 사람(11장)

export const NEEDS = {
  food: { adult: 100, child: 70, elder: 90 },
  goods: { adult: 100, child: 70, elder: 120 },
};
export const GRAVITY_BIRTH: [number, number, number][] = [
  // [하한, 상한, 배율]
  [0.7, 1.3, 1.0],
  [0.3, 1.8, 0.98],
  [0.05, 99, 0.95],
  [0, 0.05, 0.88],
];
export function gravityBirthMult(g: number): number {
  if (g >= 0.7 && g <= 1.3) return 1.0;
  if (g >= 0.3 && g <= 1.8) return 0.98;
  if (g >= 0.05) return 0.95;
  return 0.88;
}

/** 손실 표(13-4) */
export type Sev = 'minor' | 'major' | 'fatal';
export const LOSS = {
  stockMonths: { minor: [1, 3], major: [3, 12], fatal: [12, 36] },
  facility: { minor: [0.05, 0.2], major: [0.2, 0.5], fatal: [0.5, 0.9] },
  people: { minor: [0.005, 0.02], major: [0.02, 0.1], fatal: [0.1, 0.4] },
  machines: { minor: [0.05, 0.2], major: [0.2, 0.5], fatal: [0.5, 0.9] },
} as const;
