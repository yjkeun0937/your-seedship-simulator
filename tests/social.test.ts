import { describe, expect, it } from 'vitest';
import { initState } from '../src/sim/init';
import { runSim, stepMonth } from '../src/sim/sim';
import {
  activeMemories, addMemory, ax01, cohesionSoftChance, defyChoice, humanShare, leaderResult, memSum, moraleMul, moraleOut, provenRight, resolveDisaster, streakEvent,
} from '../src/sim/social';
import { SOCIAL } from '../src/sim/socialTuning';
import { situational } from '../src/sim/story/engine';
import { sitesStep } from '../src/sim/sites';

const fresh = () => initState({ system: 'keiron', year: 2070, seed: 1 });

describe('사회 상태 v0.11.1: 단위와 영향', () => {
  it('시작값은 0~100, 성향은 −40~+40', () => {
    const s = fresh();
    for (const k of ['morale', 'cohesion', 'legitimacy', 'polarization'] as const) expect(s.society[k]).toBeGreaterThan(1);
    for (const v of Object.values(s.society.axes)) expect(Math.abs(v)).toBeLessThanOrEqual(40);
    s.society.axes.expand = 0;
    expect(ax01(s, 'expand')).toBe(0.5);
  });

  it('사기 → 생산성: 0이면 0.9, 50이면 1, 100이면 1.1, 사람 몫에만', () => {
    const s = fresh();
    s.society.morale = 0;
    expect(moraleMul(s)).toBeCloseTo(0.9);
    s.society.morale = 100;
    expect(moraleMul(s)).toBeCloseTo(1.1);
    s.society.morale = 30;
    expect(moraleOut(s, 0)).toBe(1);
    expect(moraleOut(s, 1)).toBeCloseTo(0.96);
    expect(moraleOut(s, 0.5)).toBeCloseTo(0.98);
    // 사람 1 + 드론 0.25(일손 1) → 사람 몫 0.5
    expect(humanShare({ type: 'mine', labor: { h: 1, d: 0.25, a: 0, ai: 0 } })).toBeCloseTo(0.5);
  });

  it('결속의 피해 낮춤은 연속: 50 → 0%, 78 → 28%, 95 → 40%(상한)', () => {
    const s = fresh();
    s.society.cohesion = 50;
    expect(cohesionSoftChance(s)).toBe(0);
    s.society.cohesion = 78;
    expect(cohesionSoftChance(s)).toBeCloseTo(0.28);
    s.society.cohesion = 95;
    expect(cohesionSoftChance(s)).toBe(SOCIAL.cohesion.softMax);
  });
});

describe('사회 기억', () => {
  it('한 지표에 걸린 기억 합은 ±25를 넘지 않는다', () => {
    const s = fresh();
    for (let i = 0; i < 5; i++) addMemory(s, { card: 't', label: '시험', years: 5, decay: 'flat', effects: { cohesion: 10 } });
    expect(memSum(s, 'cohesion')).toBe(25);
  });

  it('연속형: 2년 안에 또 잘 막으면 다음 단계로 바뀌고, 앞 기억은 끝난다', () => {
    const s = fresh();
    streakEvent(s, 'disaster', true);
    expect(activeMemories(s).map((m) => m.card)).toContain('disaster+1');
    s.m += 8;
    streakEvent(s, 'disaster', true);
    const act = activeMemories(s).map((m) => m.card);
    expect(act).toContain('disaster+2');
    expect(act).not.toContain('disaster+1');
    expect(memSum(s, 'cohesion')).toBeCloseTo(4);
    // 반대 결과는 나쁜 연속 1단계
    s.m += 3;
    streakEvent(s, 'disaster', false);
    expect(activeMemories(s).map((m) => m.card)).toContain('disaster-1');
  });

  it('지도부 성과는 비대칭: 좋아짐 +5, 나빠짐 −8(× 무게, v0.11.4)', () => {
    const s = fresh();
    leaderResult(s, '좋아짐', 1, '탐사 확대');
    expect(memSum(s, 'legitimacy')).toBeCloseTo(5);
    leaderResult(s, '나빠짐', 1.5, '탐사 확대');
    expect(memSum(s, 'legitimacy')).toBeCloseTo(5 - 12);
  });

  it('민심을 거스른 결정: p 30% 미만만, 성공하면 결과로 증명으로 바뀐다', () => {
    const s = fresh();
    expect(defyChoice(s, 0.4, 'x')).toBeUndefined();
    const id = defyChoice(s, 0.1, '무리한 도약')!;
    expect(memSum(s, 'legitimacy')).toBeCloseTo(-4);
    provenRight(s, id, '무리한 도약');
    expect(memSum(s, 'legitimacy')).toBeCloseTo(2);
  });
});

describe('재해와 결말 카드', () => {
  it('중대 이상 재해는 결말 카드를 거치고, 카드의 피해 배율이 기록된다', () => {
    const s = runSim({ system: 'keiron', year: 2070, seed: 1, months: 60 }).state;
    const base = s.bases.find((b) => b.kind !== 'ship' && Object.keys(b.fac).length > 3)!;
    let cards = 0;
    for (let i = 0; i < 40; i++) {
      s.m += 25; // 카드 간격을 넘긴다
      const res = resolveDisaster(s, Math.random, base, 'major', { factors: [] }, 'crust', { facs: () => 0 });
      if (res.card) cards++;
      if (res.card && res.card !== 'plain') expect(res.out.some((x) => x.startsWith('결말'))).toBe(true);
    }
    expect(cards).toBeGreaterThan(0);
    expect(Object.keys(s.social!.stats.cards).length).toBeGreaterThan(1);
  });
});

describe('선택 확률의 상황 친화도', () => {
  it('굶주린 사회는 생활 개선에 점수를 더한다(상한 1)', () => {
    const s = fresh();
    s.society.morale = 25;
    expect(situational(s, 'life').v).toBeCloseTo(0.75);
    s.society.morale = 0;
    expect(situational(s, 'life').v).toBe(1);
    expect(situational(s, 'explore').v).toBe(0);
  });

  it('한 해 돌려도 지표가 범위를 지키고 구조 항이 남는다', () => {
    const s = fresh();
    for (let i = 0; i < 24; i++) stepMonth(s);
    for (const k of ['morale', 'cohesion', 'legitimacy', 'polarization'] as const) {
      expect(s.society[k]).toBeGreaterThanOrEqual(0);
      expect(s.society[k]).toBeLessThanOrEqual(100);
    }
    expect(Object.keys(s.social!.terms!.morale)).toContain('생활');
  });
});

describe('v0.11.2: 쾌적함, 위기를 푸는 공사, 평가', () => {
  it('쾌적함은 쾌적 시설 산출 ÷ 거주지로 보정한 사람이고, 사기 항에 비율만큼 더한다', async () => {
    const { comfortOf } = await import('../src/sim/social');
    const s = runSim({ system: 'keiron', year: 2070, seed: 1, months: 36 }).state;
    const cf = comfortOf(s);
    expect(cf.need).toBeGreaterThan(0);
    const base = s.bases.find((b) => b.kind !== 'ship')!;
    delete base.fac.amenity;
    const before = comfortOf(s).prod;
    base.fac.amenity = { type: 'amenity', cap: 10, active: 1, labor: { h: 10, d: 0, a: 0, ai: 0 } } as never;
    expect(comfortOf(s).prod).toBeCloseTo(before + 500);
    stepMonth(s);
    expect(s.social!.terms!.morale['쾌적']).toBeCloseTo(SOCIAL.morale.comfort * Math.min(1, s.social!.comfort!.ratio), 5);
  });

  it('위기에도 모자란 자원을 만드는 시설의 공사는 자재를 모은다', () => {
    const s = runSim({ system: 'keiron', year: 2070, seed: 1, months: 24 }).state;
    const base = s.bases.find((b) => b.kind !== 'ship')!;
    s.op.crisis = true;
    s.stock.n2 = 0;
    s.lastFlow.n2.use = 100;
    const mk = (fac: string) => ({ id: `t${fac}`, kind: 'build', base: base.id, fac, cap: 1, need: { base: 10 }, got: {}, phase: 'gather', travelLeft: 0, monthsLeft: 1, laborGot: 0, startM: s.m, pri: 1, crew: { h: 0, d: 0, a: 0 } });
    s.sites = [mk('n2col'), mk('lab')] as never;
    s.stock.base = 1e6;
    sitesStep(s, (r, amt) => { s.stock[r] -= amt; });
    const n2 = s.sites.find((x) => x.fac === 'n2col');
    const lab = s.sites.find((x) => x.fac === 'lab');
    // 질소 수집기 공사는 자재를 모아 건설 단계로 넘어갔거나 끝났고, 연구소 공사는 그대로 모으기 단계
    expect(!n2 || n2.phase !== 'gather').toBe(true);
    if (lab) expect(lab.got.base ?? 0).toBe(0);
  });
});

describe('v0.11.3: 여가 확충, 자연 추세 평가, 새 거점 약속', () => {
  it('쾌적 시설은 1단위에 소비재 월 200을 쓰고 보육·의료 다음에 받는다', async () => {
    const { FAC, CHAIN_ORDER } = await import('../src/sim/data');
    expect(FAC.amenity.inputs?.goods).toBe(200);
    expect(CHAIN_ORDER.indexOf('amenity')).toBeGreaterThan(CHAIN_ORDER.indexOf('childcare'));
    expect(CHAIN_ORDER.indexOf('amenity')).toBeGreaterThan(CHAIN_ORDER.indexOf('medical'));
  });

  it('여가 확충과 생활 개선은 범주가 나뉜다', async () => {
    const { PRIO_NEEDS } = await import('../src/sim/story/directive');
    const { POLICY } = await import('../src/sim/story/policies');
    expect(PRIO_NEEDS.life).not.toContain('amenity');
    expect(PRIO_NEEDS.leisure).toContain('amenity');
    expect(POLICY.leisure.goal.metric).toBe('comfort');
  });

  it('착공한 개척지가 취소되면 약속 이행 기억이 끝나고 25% 크기의 불이행이 남는다', async () => {
    const { leaderResult, promiseBroken, promiseLate } = await import('../src/sim/social');
    const s = fresh();
    const id = leaderResult(s, '좋아짐', 1, '새 거점 개척')!;
    expect(memSum(s, 'legitimacy')).toBeCloseTo(5);
    promiseLate(s, id, '시험');
    expect(memSum(s, 'legitimacy')).toBeCloseTo(2.5);
    s.m += 1;
    promiseBroken(s, id, '시험', 1);
    expect(Math.abs(memSum(s, 'legitimacy') + 8 * SOCIAL.brokenShare)).toBeLessThan(0.06); // 0.1 단위 반올림
  });

  it('평가는 자연 추세를 뺀다: 추세만큼 오른 지표는 좋아짐이 아니다', () => {
    const s = runSim({ system: 'keiron', year: 2070, seed: 1, months: 120, story: { chooser: 'recommend', segMonths: 24 } }).state;
    const ev = s.story!.segments.map((g) => g.evaluation).filter((e) => e && e.trend !== undefined && e.metric === 'researchRate');
    for (const e of ev) {
      const sign = 1;
      const score = ((e!.end - (e!.start + e!.trend!)) * sign) / Math.max(Math.abs(e!.start), 1);
      expect(e!.score).toBeCloseTo(score, 6);
    }
  });
});

describe('v0.11.3: 정전 교착 풀기', () => {
  it('정전 중 발전소 공사는 바닥난 합금·부품·첨단 몫을 기반 물자로 바꾼다', () => {
    const s = runSim({ system: 'keiron', year: 2070, seed: 1, months: 24 }).state;
    const base = s.bases.find((b) => b.kind !== 'ship')!;
    s.op.energyCut = 1000;
    s.op.crisis = true;
    s.stock.alloy = 0;
    s.stock.parts = 0;
    s.stock.chip = 0;
    s.stock.base = 1e6;
    s.sites = [{ id: 'tsolar', kind: 'build', base: base.id, fac: 'solar', cap: 1, need: { base: 10, alloy: 10, parts: 5, chip: 1 }, got: {}, phase: 'gather', travelLeft: 0, monthsLeft: 2, monthsTotal: 2, labor: 1, laborGot: 0, startM: s.m, pri: 3, crew: { h: 0, d: 0, a: 0 } }] as never;
    sitesStep(s, (r, amt) => { s.stock[r] -= amt; });
    const st = s.sites.find((x) => x.id === 'tsolar')!;
    expect(st.emergency).toBe(true);
    expect(st.need.base).toBeCloseTo(10 + 10 * 2 + 5 * 2 + 1 * 8);
    expect(st.phase).toBe('build');
  });
});

describe('v0.11.4: 플레어 일시 정지·거리 배율', () => {
  it('거리 배율은 √햇빛 세기를 0.3~2로 자른다', async () => {
    const { flareDist } = await import('../src/sim/data');
    expect(flareDist(1)).toBe(1);
    expect(flareDist(0.21)).toBeCloseTo(0.458, 2);
    expect(flareDist(7.1)).toBe(2);
    expect(flareDist(0.01)).toBe(0.3);
  });

  it('일시 정지는 그 몫만큼 가동을 막고 매달 고르게 풀린다', async () => {
    const { allocateLabor } = await import('../src/sim/economy');
    const s = runSim({ system: 'keiron', year: 2070, seed: 1, months: 36 }).state;
    const f = s.bases.flatMap((b) => Object.values(b.fac)).find((x) => x.type === 'solar' || x.type === 'spacesolar')!;
    f.outage = { frac: 0.6, step: 0.2 };
    allocateLabor(s);
    expect(f.active).toBeLessThanOrEqual(0.4 + 1e-9);
    expect(f.outage!.frac).toBeCloseTo(0.4);
    allocateLabor(s);
    allocateLabor(s);
    expect(f.outage).toBeUndefined();
  });
});
