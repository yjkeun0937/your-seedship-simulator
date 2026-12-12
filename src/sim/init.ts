// 시작 상태(16-2). 개척선 거점, 시설 꾸러미, 비축, 사람, 사회.

import { keironSystem, generateSystem, type GenOptions, type SystemSpec } from './starsystem';
import { RESEARCH, RES_IDS, type BaseKind, type EraYear, type ResId } from './data';
import { resZero } from './model';
import { rng, between } from './rng';
import type { Base, Facility, SimState } from './types';
import { buildWorld } from './world';
import { estimateCapacity } from './capacity';
import { initStory } from './story/engine';
import { ensureStars } from './projects';
import type { StoryOptions } from './story/types';
import { SHIP_SPACE_OF, applyStart, normMult, shipNumbers, type StartConfig } from './start';

export interface SimOptions {
  seed: number;
  year: EraYear;
  /** 'keiron' 또는 무작위 항성계 시드 */
  system: 'keiron' | number;
  /** 무작위 항성계의 조건(v0.16.1: 별 종류·거주 영역 행성). 없으면 조건 없음 */
  systemOpts?: GenOptions;
  /** 직접 설정한 항성계(v0.16.3, 시작 조건의 '항성계 직접 설정'). 있으면 system·systemOpts 대신 이 항성계를 그대로 쓴다 */
  customSpec?: SystemSpec;
  /** 개척선 이름(v0.16.1). 없으면 '개척선'. 이름 글자만 바뀌고 계산에는 쓰지 않는다 */
  shipName?: string;
  /** 긴급 출발 준비 기간 */
  emergency?: 1 | 3 | 5;
  /** 이야기 엔진(v0.11): 구간·선택지·방침. 없으면 선택 없이 진행(비교 기준) */
  story?: StoryOptions;
  /** 시작 조건(v0.14): 항목 배수·운 단계 */
  start?: StartConfig;
}

const fac = (type: string, cap: number): Facility => ({ type, cap, active: 1, labor: { h: 0, d: 0, a: 0, ai: 0 } });

export function initState(opt: SimOptions): SimState {
  const spec: SystemSpec = opt.customSpec ? structuredClone(opt.customSpec) : opt.system === 'keiron' ? keironSystem() : generateSystem(opt.system, opt.systemOpts);
  const world = buildWorld(spec, opt.year);
  // 항목 배수(v0.14): 판마다 시대 값을 복사해 고친다(원자로 출력)
  const mult = normMult(opt.start?.mult);
  const sn = shipNumbers(opt.year, mult);
  world.era = { ...world.era, reactorE: sn.reactorE };
  const era = world.era;
  const r = rng(opt.seed, 'init');
  const em = opt.emergency;
  const emSurv = em === 1 ? 0.8 : em === 3 ? 0.88 : em === 5 ? 0.94 : 1;
  const emEmb = em === 1 ? 0.4 : em === 3 ? 0.6 : em === 5 ? 0.8 : 1;
  const emKit = em === 1 ? 0.6 : em === 3 ? 0.75 : em === 5 ? 0.9 : 1;

  const survivors = Math.round(sn.dormant * era.dormantSurvival * emSurv);
  const awake = Math.min(survivors, era.shipHousing * 20);

  const ship: Base = {
    id: 'ship', name: opt.shipName || '개척선', kind: 'ship', body: world.home, loc: 'orbit', env: 'E6',
    space: SHIP_SPACE_OF(opt.year, mult), maxSpace: SHIP_SPACE_OF(opt.year, mult), residents: awake, gravity: era.shipSpinG, createdM: 0,
    fac: {
      shipreactor: fac('shipreactor', 2),
      housing: fac('housing', era.shipHousing),
      hydro: fac('hydro', sn.hydro),
      womb: fac('womb', sn.wombs / 4),
    },
  };

  const cohorts = new Array(120).fill(0);
  for (let i = 0; i < awake; i++) {
    const age = Math.round(r() < 0.7 ? between(r, 25, 45) : between(r, 18, 60));
    cohorts[age] += 1;
  }

  const stock = resZero();
  const sk = emKit * sn.stockMul;
  for (const [k, v] of Object.entries(era.stock)) stock[k as ResId] = (v ?? 0) * sk;
  stock.food = awake * 100 * sn.foodMonths * emKit;
  stock.goods = awake * 100 * era.goodsMonths * sk;
  stock.vol = 2000 * sk;
  stock.n2 = 500 * sk;
  stock.base = 500 * sk;
  const baseCap = { ...stock };
  for (const k of RES_IDS) baseCap[k] = Math.max(baseCap[k], 100);

  const kits: Record<string, number> = {};
  // 꾸러미의 1개짜리 시설은 줄여도 1개로 남긴다(사슬이 끊기지 않게, v0.14 결정 3-2)
  for (const [k, v] of Object.entries(era.kit)) kits[k] = Math.max(v >= 1 ? 1 : 0, Math.round(v * emKit * sn.kitMul));
  const kitBases: BaseKind[] = [...era.kitBases];

  // 성향은 −100~+100(0이 중립). 출발 문화는 −40~+40(v0.11.1)
  const ax = () => Math.round(between(r, -40, 40) * 10) / 10;
  // 연구 시작값: 지구에서 가져온 지식. 긴급 출발은 준비 기간에 따라 덜 가져온다
  const research = RESEARCH.start[opt.year] * (em ? (RESEARCH.emergencyKeep[em] ?? 0.5) : 1);
  const s: SimState = {
    seed: opt.seed,
    world,
    m: 0,
    emergency: em,
    research,
    researchMonth: { lab: 0, ai: 0, earth: 0, discovery: 0, loss: 0 },
    stock,
    cap: { ...baseCap },
    baseCap,
    energyStored: 0,
    bases: [ship],
    sites: [],
    missions: [],
    gest: [],
    people: {
      cohorts,
      dormant: survivors - awake,
      thawing: [],
      embryos: { earth: Math.round(sn.embryos * emEmb), local: 0 },
      vital: { born: 0, bornWomb: 0, birthFail: 0, deaths: 0, deathsAging: 0, deathsFamine: 0, deathsAccident: 0, podLoss: 0, thawed: awake },
    },
    drones: sn.drones,
    androids: era.androids,
    aiBase: { [world.homeSystem]: era.ai },
    society: {
      // 사회 지표는 0~100(v0.11.1)
      morale: em ? 55 : 65,
      cohesion: em ? 90 : 75,
      legitimacy: em ? 50 : 70,
      axes: { expand: ax(), risk: ax(), consensus: ax(), ai: ax() },
      polarization: 15,
    },
    tech: { level: era.level },
    modifiers: [],
    explored: { [world.home]: true },
    policy: { welfare: 0.25, basic: 0.2, derived: 0.2, energy: 0.15, expand: 0.15, project: 0.05 },
    flow: Object.fromEntries(RES_IDS.map((k) => [k, { prod: 0, use: 0 }])) as SimState['flow'],
    lastFlow: Object.fromEntries(RES_IDS.map((k) => [k, { prod: 0, use: 0 }])) as SimState['flow'],
    energy: { prod: 0, use: 0 },
    laborUse: { human: 0, drone: 0, android: 0, ai: 0, idle: 0, humanAvail: awake, droneAvail: sn.drones, androidAvail: era.androids },
    transport: { prop: 0, short: 0 },
    shortage: { food: 0, goods: 0, housing: 0, childcare: 0 },
    events: [],
    decisions: [],
    monthEvents: [],
    vitalMonth: [0, 0, 0, 0],
    nextId: 1,
    op: { surplusMonths: {}, lastExploreM: -99, thawPlan: 0, wantDrones: 0, wantAndroids: 0, transportPenalty: 0, droneIdle: 0, energyCut: 0, upkeepShort: 0, crisisMonths: 0, crisis: false, blocked: {} },
    kits,
    kitBases,
    probes: era.probes,
    earth: { silentUntil: -1, frontier: 0, universal: 1 },
    story: opt.story ? initStory(opt.story) : undefined,
  };
  if (em) {
    s.modifiers.push({
      id: 'md-em', source: 'era', target: { kind: 'efficiency' }, op: 'mul', value: em === 1 ? 0.9 : em === 3 ? 0.95 : 0.97,
      duration: 'permanent', label: `긴급 출발(준비 ${em}년)`, startM: 0,
    });
  }
  // 생존 열망(v0.14 결정, 긴급 출발): 사람의 마음에 걸리는 나쁜 효과를 줄인다. I 75% · II 65% · III 55%, 매달 0.2%p씩 줄어든다
  if (em) {
    const v = em === 1 ? 0.75 : em === 3 ? 0.65 : 0.55;
    const name = em === 1 ? 'I' : em === 3 ? 'II' : 'III';
    s.modifiers.push({
      id: 'md-survival', source: 'era', target: { kind: 'harm' }, op: 'mul', value: v, duration: { ramp: { from: v, to: 0, months: Math.round(v / 0.002), startM: 0 } },
      label: `생존 열망 ${name}(나쁜 효과 −${Math.round(v * 100)}%, 매달 0.2%p 줄어든다)`, startM: 0,
    });
  }
  // 시작 조건(v0.14): 등급·D·도착 카드
  applyStart(s, opt.start);
  // 수용 한계 어림(11-8): 시작 시설의 식량 공간 비율과 공간당 식량으로 이 항성계의 최대 인구를 정한다
  s.capacity = estimateCapacity(s);
  // 외부 항성계 목록(v0.15, 6장): 이웃 별과 숨긴 실제 항성계
  ensureStars(s);
  return s;
}
