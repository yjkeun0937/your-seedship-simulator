// 연구 체계(통합 기획서 8-13) 테스트
import { describe, expect, it } from 'vitest';
import { FAC, RESEARCH } from '../src/sim/data';
import { initState } from '../src/sim/init';
import { buildCost, facEff, researchBonus, researchNeed, upkeepOf } from '../src/sim/model';
import { guardChance, labLoss, researchGate } from '../src/sim/research';
import { runSim } from '../src/sim/sim';

describe('연구 시작값과 기준', () => {
  it('시대 시작값은 5천·2만·20만, 긴급 출발은 준비 기간에 따라 깎인다', () => {
    expect(initState({ seed: 1, year: 2050, system: 'keiron' }).research).toBe(5000);
    expect(initState({ seed: 1, year: 2070, system: 'keiron' }).research).toBe(20000);
    expect(initState({ seed: 1, year: 2090, system: 'keiron' }).research).toBe(200000);
    expect(initState({ seed: 1, year: 2070, system: 'keiron', emergency: 1 }).research).toBe(10000);
    expect(initState({ seed: 1, year: 2070, system: 'keiron', emergency: 3 }).research).toBe(18000);
  });
  it('도약 기준은 T2 2만, T3 20만이고 T3면 더 없다', () => {
    const s = initState({ seed: 1, year: 2050, system: 'keiron' });
    expect(researchNeed(s)).toBe(20000);
    s.tech.level = 2;
    expect(researchNeed(s)).toBe(200000);
    s.tech.level = 3;
    expect(researchNeed(s)).toBe(Infinity);
  });
  it('씨앗선 연구 기준은 긴급 출발이면 더 높다', () => {
    expect(researchGate(initState({ seed: 1, year: 2070, system: 'keiron' }), 'seedship')).toBe(RESEARCH.gates.seedship);
    expect(researchGate(initState({ seed: 1, year: 2070, system: 'keiron', emergency: 3 }), 'seedship')).toBe(RESEARCH.gates.seedshipEmergency);
  });
});

describe('연구 보너스 b', () => {
  it('b = 0.02 × log2(1 + R/2만): 0이면 0, 두 배마다 +0.02', () => {
    const s = initState({ seed: 1, year: 2050, system: 'keiron' });
    s.research = 0;
    expect(researchBonus(s)).toBe(0);
    s.research = 20000;
    expect(researchBonus(s)).toBeCloseTo(0.02);
    s.research = 60000;
    expect(researchBonus(s)).toBeCloseTo(0.04);
  });
  it('시설 효율에 합연산으로 더해진다', () => {
    const s = initState({ seed: 1, year: 2050, system: 'keiron' });
    s.research = 60000;
    expect(facEff(s, s.bases[0], 'housing')).toBeCloseTo(1.04);
  });
  it('피해 무효화 확률은 b이고 상한이 있다', () => {
    const s = initState({ seed: 1, year: 2050, system: 'keiron' });
    s.research = 60000;
    expect(guardChance(s)).toBeCloseTo(0.04);
    s.research = 1e30;
    expect(guardChance(s)).toBe(RESEARCH.guardMax);
  });
});

describe('연구소', () => {
  it('건설비에 소비재가 들고, 유지보수는 1%이다', () => {
    const s = initState({ seed: 1, year: 2050, system: 'keiron' });
    const c = buildCost(FAC.lab, { env: 'E2' });
    expect(c.goods).toBe(500);
    // 부품 분리(v0.11): 연구소는 고급 시설이라 전자 부품 600 → 부품 600 + 첨단 300
    expect(c.parts).toBe(600);
    expect(c.chip).toBe(300);
    expect(upkeepOf(FAC.lab, { ...s.bases[0], env: 'E2' }).chip).toBeCloseTo(3);
    expect(upkeepOf(FAC.lab, { ...s.bases[0], env: 'E2' }).parts).toBeCloseTo(6);
  });
  it('연구소를 모두 잃으면 연구가 10% 깎인다', () => {
    const s = initState({ seed: 1, year: 2070, system: 'keiron' });
    const v = labLoss(s, 3, 3);
    expect(v).toBeCloseTo(2000);
    expect(s.research).toBeCloseTo(18000);
  });
  it('2070 판은 연구소를 지어 연구를 쌓고, 기준을 넘긴 뒤에야 T3로 도약한다', () => {
    const r = runSim({ seed: 2, year: 2070, system: 'keiron', months: 120 * 12 });
    const s = r.state;
    expect(s.bases.some((b) => (b.fac.lab?.cap ?? 0) > 0)).toBe(true);
    expect(s.research).toBeGreaterThan(100000);
    const leap = s.events.find((e) => e.kind === 'leap');
    if (leap) expect(r.series[leap.m]?.research[0] ?? 0).toBeGreaterThanOrEqual(200000 * RESEARCH.packetFloor);
  });
});
