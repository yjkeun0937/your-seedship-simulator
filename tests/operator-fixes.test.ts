import { describe, expect, it } from 'vitest';
import { initState } from '../src/sim/init';
import { siteCost } from '../src/sim/sites';
import { runSim, stepMonth } from '../src/sim/sim';

describe('v0.11 운영자 약점 수정(이야기 엔진 앞)', () => {
  it('자기 생산물 잠김: 부품 공장이 없고 부품도 없으면 부품 몫을 기반·합금으로 낸다', () => {
    const s = initState({ seed: 1, year: 2070, system: 'keiron' });
    s.stock.parts = 0;
    const c = siteCost(s, 'partsfab', { env: 'E2' }, 1);
    expect(c.boot).toEqual(['parts']);
    expect(c.need.parts).toBe(0);
    expect(c.need.base).toBe(80 + 100); // 기반 80 + 부품 100 × 1
    expect(c.need.alloy).toBe(60 + 50); // 합금 60 + 부품 100 × 0.5
  });
  it('자기 생산물 잠김: 씨앗 팹이 없고 첨단도 없으면 첨단 몫을 부품 4배로 낸다', () => {
    const s = initState({ seed: 1, year: 2070, system: 'keiron' });
    s.stock.chip = 0;
    const c = siteCost(s, 'chipfab', { env: 'E2' }, 1);
    expect(c.boot).toEqual(['chip']);
    expect(c.need.chip).toBe(0);
    expect(c.need.parts).toBe(500 + 250 * 4);
  });
  it('생산자가 있거나 비축이 넉넉하면 대체하지 않는다', () => {
    const s = initState({ seed: 1, year: 2070, system: 'keiron' });
    expect(siteCost(s, 'partsfab', { env: 'E2' }, 1).boot).toEqual([]);
  });
  it('일손 없이 24개월 멈춘 일반 공사는 취소되고 자재 80%가 돌아온다', () => {
    const s = initState({ seed: 1, year: 2070, system: 'keiron' });
    for (let i = 0; i < 24; i++) stepMonth(s);
    const base = s.bases.find((b) => b.kind !== 'ship')!;
    s.sites.push({ id: 'stuck', kind: 'build', base: base.id, fac: 'mine', cap: 1, need: { alloy: 100 }, got: { alloy: 100 }, phase: 'build', travelLeft: 0, monthsTotal: 2, monthsLeft: 2, labor: 1e7, laborGot: 0, crew: { h: 0, d: 0, a: 0 }, reason: '시험', startM: s.m, pri: 1, stallM: 23 });
    stepMonth(s);
    expect(s.sites.some((x) => x.id === 'stuck')).toBe(false);
    expect(s.decisions.some((d) => d.what.startsWith('멈춘 공사'))).toBe(true);
  });
  // v0.14.1: 운영자의 자동 탐사를 줄여(탐사는 주로 선택지 몫) 탐사에 묶이던 드론이 놀게 되어 30% → 35%(시드 1: 31.8%)
  it('노는 드론: 2050 판 100년 평균으로 노는 드론이 40% 아래다(수정 전 약 90%, v0.15.3 복구·마모 뒤 약 38%)', () => {
    let idle = 0, n = 0;
    runSim({ seed: 1, year: 2050, system: 'keiron', months: 1200, onMonth: (s) => { if (s.drones > 0) { idle += s.laborUse.droneAvail / s.drones; n++; } } });
    expect(idle / n).toBeLessThan(0.4);
  });
});
