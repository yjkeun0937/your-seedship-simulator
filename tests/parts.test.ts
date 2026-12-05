import { describe, expect, it } from 'vitest';
import { BASES, FAC, PARTS } from '../src/sim/data';
import { buildCost, upkeepOf } from '../src/sim/model';
import { initState } from '../src/sim/init';
import { runSim } from '../src/sim/sim';

describe('부품 분리(v0.11 선행 작업)', () => {
  it('일반 시설은 전자 부품 c를 부품 2c로 낸다', () => {
    const c = buildCost(FAC.hydro, { env: 'E2' });
    expect(c.parts).toBe(200);
    expect(c.chip).toBe(0);
  });
  it('고급 시설은 부품 c + 첨단 0.5c', () => {
    const c = buildCost(FAC.compute, { env: 'E2' });
    expect(c.parts).toBe(1000);
    expect(c.chip).toBe(500);
  });
  it('우주 환경(E6·E7·E8)은 첨단 0.25c를 더하고 환경 배율을 곱한다', () => {
    const g = buildCost(FAC.hydro, { env: 'E6' }); // c 100, 배율 1.3
    expect(g.parts).toBeCloseTo(260);
    expect(g.chip).toBeCloseTo(32.5);
    const a = buildCost(FAC.compute, { env: 'E7' }); // c 1000, 배율 1.4
    expect(a.parts).toBeCloseTo(1400);
    expect(a.chip).toBeCloseTo(1050);
    const st = buildCost(BASES.station, { env: 'E6' }); // 정거장 c 400
    expect(st.chip).toBeCloseTo(130);
  });
  it('유지보수도 같은 구성이다', () => {
    const s = initState({ seed: 1, year: 2070, system: 'keiron' });
    const u = upkeepOf(FAC.hydro, { ...s.bases[0], env: 'E2' });
    expect(u.parts).toBeCloseTo(0.6);
    expect(u.chip).toBe(0);
  });
  it('공장 수치와 시작 비축', () => {
    expect(FAC.partsfab.outputs?.parts).toBe(400);
    expect(FAC.chipfab.outputs?.chip).toBe(100);
    expect(FAC.chipfab.energy).toBe(2000);
    expect(PARTS.droneParts).toBe(1);
    const s = initState({ seed: 1, year: 2050, system: 'keiron' });
    expect(s.stock.parts).toBeGreaterThan(s.stock.chip);
    expect(s.kits.partsfab).toBe(1);
  });
  it('2050 판 60년: 부품 공장이 돌고 정착지가 살아 있다', () => {
    const r = runSim({ seed: 1, year: 2050, system: 'keiron', months: 720 });
    const last = r.series[r.series.length - 1];
    expect(last.pop[0] + last.pop[1]).toBeGreaterThan(100);
    expect(r.state.bases.some((b) => (b.fac.partsfab?.cap ?? 0) > 0)).toBe(true);
  });
});
