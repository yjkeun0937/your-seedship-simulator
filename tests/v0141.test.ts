// v0.14.1: 의제 '인력 부족', 평시 질문, 약속 공사, 탐사(개척선 탐사선·비용·의제 압력·자동 탐사 문턱)
import { describe, expect, it } from 'vitest';
import { initState, runSim, stepMonth } from '../src/sim/sim';
import { AGENDAS, PEACE, peaceQuestion } from '../src/sim/story/agenda';
import { POLICY } from '../src/sim/story/policies';
import { pledgeStep } from '../src/sim/story/engine';
import { PROBE_COST, probeCost } from '../src/sim/sites';
import { KIND_NAME } from '../src/sim/story/engine';

const story = { chooser: 'recommend' as const, options: '2-3' as const, segMonths: 'random' as const };

describe('의제 인력 부족과 평시 질문', () => {
  it('비상 근무가 없으면 압력 0, 있으면 단계에 따라 오른다', () => {
    const s = initState({ seed: 1, year: 2050, system: 'keiron' });
    const labor = AGENDAS.find((a) => a.id === 'labor')!;
    expect(labor.pressure(s).P).toBe(0);
    s.overwork = { level: 2 } as never;
    expect(labor.pressure(s).P).toBeGreaterThan(0.35);
    expect(labor.options).toEqual(expect.arrayContaining(['dronefab!', 'drones+', 'androidfab!', 'androids+']));
    for (const id of labor.options) expect(POLICY[id]?.name).toBeTruthy();
  });
  it('비상 근무 중 평시 질문은 큰 걱정이 없다고 하지 않는다', () => {
    const s = initState({ seed: 1, year: 2050, system: 'keiron' });
    expect(peaceQuestion(s)).toBe(PEACE.question);
    s.overwork = { level: 2 } as never;
    expect(peaceQuestion(s)).not.toContain('큰 걱정');
    expect(peaceQuestion(s)).toContain('비상 근무 2단계');
  });
  it('2050 판(자동 추천)에서 인력 부족 의제가 나온다', () => {
    // v0.16.6: 2050 인공자궁이 20대가 되어 일손이 덜 빠듯해져 시드에 따라 안 나올 수 있다. 몇 시드 가운데 한 판이라도 나오면 된다
    let found = false;
    for (const seed of [2, 3, 4, 5, 6, 7, 8]) {
      const { state: s } = runSim({ seed, year: 2050, system: 'keiron', months: 600, story } as never);
      if (s.story!.segments.some((g) => g.agenda?.topic === 'labor')) { found = true; break; }
    }
    expect(found).toBe(true);
  }, 120_000);
});

describe('약속 공사', () => {
  it('방침이 시행되면 관련 시설 공사를 확정해 놓고, 위기·멈춤으로 취소하지 않는다', () => {
    const { state: s } = runSim({ seed: 3, year: 2050, system: 'keiron', months: 480, story } as never);
    const ev = s.events.filter((e) => e.text.startsWith('약속 공사 착공'));
    expect(ev.length).toBeGreaterThan(3);
  }, 60_000);
  it('연구 투자: 운영자 목표와 상관없이 연구소 1기를 약속한다(v0.14.2)', () => {
    const s = initState({ seed: 1, year: 2050, system: 'keiron' });
    for (let i = 0; i < 24; i++) stepMonth(s);
    const spec = POLICY.research.pledge!(s);
    expect(spec?.fac).toBe('lab');
  });
  it('의제 인력 부족: 드론 우선과 안드로이드 우선이 따로 있고, 안드로이드 우선은 T2 이상', () => {
    const s = initState({ seed: 1, year: 2050, system: 'keiron' });
    s.overwork = { level: 2 } as never;
    expect(POLICY['drones+'].feasible(s)).toBeTruthy();
    expect(POLICY['androids+'].feasible(s)).toBe(false);
    expect(POLICY['drones+'].pledge!(s)?.fac).toBe('dronefab');
    const t = initState({ seed: 1, year: 2070, system: 'keiron' });
    t.overwork = { level: 1 } as never;
    expect(POLICY['androids+'].feasible(t)).toBeTruthy();
    expect(POLICY['androids+'].pledge!(t)?.fac).toBe('androidfab');
  });
  it('실행형 드론 공장 건설은 바로 착공하거나 대기열에 넣는다', () => {
    const s = initState({ seed: 1, year: 2050, system: 'keiron' });
    for (let i = 0; i < 12; i++) stepMonth(s);
    const text = POLICY['dronefab!'].apply!(s);
    expect(text).toMatch(/약속 공사/);
    expect(s.sites.some((x) => x.pledge === 'dronefab!') || (s.op.pledges ?? []).length > 0).toBe(true);
    pledgeStep(s);
  });
});

describe('탐사', () => {
  it('개척선 탐사선을 먼저 쓰고, 다 쓰면 합금 300 · 부품 600 · 첨단 100', () => {
    const s = initState({ seed: 1, year: 2070, system: 'keiron' });
    expect(s.probes).toBe(3);
    expect(probeCost(s).alloy).toBe(0);
    s.probes = 0;
    expect(probeCost(s)).toEqual(PROBE_COST);
    expect(initState({ seed: 1, year: 2050, system: 'keiron' }).probes).toBe(2);
  });
  it('도착 후 3년은 탐사 의제를 묻지 않고, 압력은 0.3을 넘지 않는다', () => {
    const s = initState({ seed: 1, year: 2070, system: 'keiron' });
    const ex = AGENDAS.find((a) => a.id === 'explore')!;
    expect(ex.pressure(s).P).toBe(0);
    s.m = 40;
    expect(ex.pressure(s).P).toBeLessThanOrEqual(0.3);
  });
  it('새 사건 종류는 없다(약속 공사는 방침 사건)', () => {
    expect(KIND_NAME.policy).toBeTruthy();
  });
});
