// 세계 설정: 시작 조건 프리셋과 물리 참고표.
// 0.3에서 항성계 만들기와 시작 조건 화면이 생기기 전까지는 케이론 샘플의 시작 조건으로 새 이야기를 시작한다.

import sample from '../data/sample-keiron.json';
import { DEFAULT_GROWTH } from './growth';
import { DEFAULT_FOOD } from '../core/food';
import type { Body, PlayRecord, State, WorldInfo } from '../core/types';

const SAMPLE = sample as unknown as PlayRecord;

export const KEIRON_WORLD: WorldInfo = {
  ship: {
    colonists: 500,
    embryos: 20000,
    wombs: 40,
    power: '핵분열 5 MWe × 2',
    printers: '만능 3D 프린터 2기(자기 복제 가능)',
    drones: 240,
    ai: '좁은 AI(관리 AI 등대: 운영·지식 보조)',
    researchRate: { human: 1, ai: 1 },
    // 0.3: 동면인 전원(493명)의 2년분과 인공 조명 수경 농장. 0.3.1의 시작 조건 화면에서 정한다.
    foodStockMonths: 24,
    foodFacilities: '인공 조명 수경 농장(연 60 t, 약 130명분)',
  },
  conditions: { grade: '보통의 개척', D: 0 },
  arrivalCards: [
    { card: '동면 실패', text: '항해 중 포드 7기가 고장 나 7명이 깨어나지 못했다. 살아남은 동면인은 493명.' },
    { card: '생명유지 부족', text: '착륙 직후 생명유지 설비가 120명분뿐이라 120명만 먼저 깨웠다. 나머지 373명은 동면 중.' },
  ],
  // 0.2.1: 연령 계산 값. 평균 수명은 0.3에서 출발 연도별 값으로 바꾼다.
  derived: { initialDoublingDays: 70, childRatioCap: 2, yearsToAdult: 18, elderlyAge: 65, lifeExpectancy: 90, thawAge: [25, 45], fertility: 2.2, growth: structuredClone(DEFAULT_GROWTH), food: { ...DEFAULT_FOOD } },
  bodies: {
    bulssi: { gravity_g: 0.38, resources: ['금속', '규산염'], note: '햇빛이 새터의 7배' },
    saeter: { gravity_g: 1.0, dv_surface_orbit_kms: 9.4, resources: ['물', '현무암', '해저 황화물', '해수 원소'], heat_cap_W: 1.2e14 },
    didim: { gravity_g: 0.1, dv_surface_orbit_kms: 1.5, resources: ['사장암', '티타늄철석'] },
    gravel: { resources: ['금속(안쪽)', '암석', '탄소질(바깥쪽)'] },
    mir: { resources: ['휘발성', '헬륨-3'] },
    goyo: { resources: ['물얼음', '메탄', '암모니아'] },
  },
};

/** 케이론 시작 조건으로 새 판의 뼈대를 만든다(구간 없음) */
export function newKeironRecord(opts: {
  id: string;
  optionCount: '2' | '2-3';
  segmentYears: [number, number];
  autoDecide: 'prob' | 'ai';
  pregenerate: boolean;
  ai: { provider: string; plan: string; model: string };
}): PlayRecord {
  const initial: State = structuredClone(SAMPLE.initialState);
  initial.environment = {
    saeter: { pressure_bar: 1.2, n2_pct: 95, co2_pct: 4, o2_pct: 0, temp_c: 21, ocean_pct: 72, ozone: '없음', life: '없음' },
  };
  initial.society.axes = { 보존_확장: 0, 신중_모험: 0, 합의_위임: 0.3, 인간_AI: 0 };
  // 0.3: 식량. 비축 = 동면인 전원 × 1인당 소요 × 비축 개월 ÷ 12, 첫 거주지의 수경 농장
  const w = KEIRON_WORLD;
  const colonists = initial.population.adults + initial.population.children + initial.population.elderly + initial.population.dormant;
  initial.foodStockT = Math.round(colonists * (w.derived.food?.perCapitaTpy ?? DEFAULT_FOOD.perCapitaTpy) * ((w.ship.foodStockMonths ?? 24) / 12));
  const home = initial.sites.find((x) => x.id === 'chutter');
  if (home) home.foodProdTpy = 60;
  initial.foodProdTpy = initial.sites.reduce((a, x) => a + (x.foodProdTpy ?? 0), 0);
  return {
    format: 'seedship-play',
    formatVersion: 3,
    id: opts.id,
    title: '케이론 개척',
    status: 'in_progress',
    createdAt: new Date().toISOString(),
    settings: {
      optionCount: opts.optionCount,
      segmentYears: opts.segmentYears,
      maxYears: 400,
      autoDecide: opts.autoDecide,
      pregenerate: opts.pregenerate,
    },
    start: structuredClone(SAMPLE.start),
    system: structuredClone(SAMPLE.system),
    initialState: initial,
    segments: [],
    ai: opts.ai,
    world: structuredClone(KEIRON_WORLD),
    usage: { calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0, unusedCostUsd: 0, ms: 0 },
    popModel: 1,
  };
}

// ---------------------------------------------------------------- 물리 참고표

const orbitOf = (b: Body): number => (b.orbitRangeAU ? (b.orbitRangeAU[0] + b.orbitRangeAU[1]) / 2 : (b.orbitAU ?? 1));

/** 호만 전이 시간(일): 두 원궤도 사이 반 타원 궤도 */
export function hohmannDays(r1: number, r2: number, massSun: number): number {
  const a = (r1 + r2) / 2;
  return 0.5 * Math.pow(a, 1.5) / Math.sqrt(massSun) * 365.25;
}

/** 신호 지연(분): 가장 가까울 때 ~ 가장 멀 때 */
export function signalDelayMin(r1: number, r2: number): [number, number] {
  const LIGHT_MIN_PER_AU = 8.317;
  return [Math.abs(r1 - r2) * LIGHT_MIN_PER_AU, (r1 + r2) * LIGHT_MIN_PER_AU];
}

export function physicsTable(rec: PlayRecord): Record<string, unknown> {
  const M = rec.system.star.massSun;
  const line = rec.system.bodies.filter((b) => b.kind !== '위성');
  const transfer: Record<string, number> = {};
  const delay: Record<string, [number, number]> = {};
  for (let i = 0; i < line.length; i++) {
    for (let j = i + 1; j < line.length; j++) {
      const a = line[i];
      const b = line[j];
      const k = `${a.id}-${b.id}`;
      transfer[k] = Math.round(hohmannDays(orbitOf(a), orbitOf(b), M));
      const [lo, hi] = signalDelayMin(orbitOf(a), orbitOf(b));
      delay[k] = [Math.round(lo), Math.round(hi)];
    }
  }
  const moons = rec.system.bodies.filter((b) => b.kind === '위성').map((m) => `${m.parent}-${m.id}`);
  return {
    transfer_days: transfer,
    signal_delay_min: delay,
    moon_transfer_days: Object.fromEntries(moons.map((k) => [k, 4])),
    note: '전이 시간은 호만 전이 기준 최소값이다. 위성과 모행성 사이는 수 일, 신호 지연은 1~2초.',
  };
}
