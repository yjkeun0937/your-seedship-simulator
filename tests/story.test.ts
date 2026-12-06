import { describe, expect, it } from 'vitest';
import { initState } from '../src/sim/init';
import { runSim, stepMonth } from '../src/sim/sim';
import { BASE_STRENGTH, TAIL, reflectionOf, voteDelay, wAt } from '../src/sim/story/directive';
import { POLICY } from '../src/sim/story/policies';
import { buildChoice } from '../src/sim/story/engine';
import type { Directive } from '../src/sim/story/types';

const dir = (over: Partial<Directive> = {}): Directive => ({
  id: 'd', policy: 'explore', label: '탐사 확대', startM: 0, delayM: 0, months: 24, w0: 0.8, tail: TAIL, reflection: 1,
  effects: POLICY.explore.effects, goal: { metric: 'explored', start: 0, better: 'up' }, weight: '사소', trace: { factors: [] }, ...over,
});

describe('이야기 엔진: 방침 모디파이어(5장)', () => {
  it('세기 곡선: 제곱 감쇠, 0.8 → 0.1', () => {
    const d = dir();
    expect(wAt(d, 0)).toBeCloseTo(0.8);
    expect(wAt(d, 12)).toBeCloseTo(0.275, 3);
    expect(wAt(d, 24)).toBeCloseTo(0.1, 3);
  });
  it('표결 지연: 지연 동안 0, 지연 뒤 w0에서 시작하고 끝은 그대로(결정 4)', () => {
    const d = dir({ delayM: 3 });
    expect(wAt(d, 2)).toBe(0);
    expect(wAt(d, 3)).toBeCloseTo(0.8);
    expect(wAt(d, 24)).toBeCloseTo(0.1, 3);
    expect(voteDelay(100)).toBe(6);
    expect(voteDelay(50)).toBe(3);
    expect(voteDelay(-20)).toBe(0);
  });
  it('반영률: 연속 함수(결정 3)', () => {
    expect(reflectionOf(35)).toBe(0.5);
    expect(reflectionOf(55)).toBeCloseTo(0.75);
    expect(reflectionOf(71)).toBe(1);
    expect(BASE_STRENGTH).toBe(0.8);
  });
});

describe('이야기 엔진: 구간과 선택(3·4·8장)', () => {
  it('선택지는 2개, 첫째가 추천, 확률 합 1', () => {
    const s = initState({ seed: 1, year: 2070, system: 'keiron', story: { chooser: 'affinity', segMonths: 24 } });
    for (let i = 0; i < 30; i++) stepMonth(s);
    const c = buildChoice(s, 1)!;
    expect(c.options.length).toBe(2);
    expect(c.options[0].score).toBeGreaterThanOrEqual(c.options[1].score);
    expect(c.options.reduce((a, o) => a + o.p, 0)).toBeCloseTo(1);
  });
  it('구간 24개월 고정이면 24개월마다 선택이 생기고, 방침 기간은 구간 길이와 같다', () => {
    const r = runSim({ seed: 1, year: 2070, system: 'keiron', months: 24 * 4 + 1, story: { chooser: 'recommend', segMonths: 24 } });
    const segs = r.state.story!.segments;
    expect(segs.map((g) => g.startM)).toEqual([0, 24, 48, 72]);
    for (const g of segs.slice(1)) {
      expect(g.chosen).toBeDefined();
      if (g.directive) expect(g.directive.months).toBe(24);
    }
  });
  it('우선권 달 비율은 세기 곡선의 평균(약 1/3)에 가깝다', () => {
    const r = runSim({ seed: 2, year: 2070, system: 'keiron', months: 12 * 60, story: { chooser: 'affinity', segMonths: 24 } });
    let hits = 0, months = 0;
    for (const g of r.state.story!.segments) if (g.prio && g.directive) { hits += g.prio.hits; months += g.prio.months; }
    expect(months).toBeGreaterThan(100);
    expect(hits / months).toBeGreaterThan(0.2);
    expect(hits / months).toBeLessThan(0.45);
  });
  it('같은 시드·같은 선택자면 같은 이야기(재현성)', () => {
    const a = runSim({ seed: 3, year: 2050, system: 'keiron', months: 240, story: { chooser: 'affinity', segMonths: 'random' } });
    const b = runSim({ seed: 3, year: 2050, system: 'keiron', months: 240, story: { chooser: 'affinity', segMonths: 'random' } });
    expect(a.state.story!.segments.map((g) => g.chosen)).toEqual(b.state.story!.segments.map((g) => g.chosen));
    expect(a.state.stock.food).toBe(b.state.stock.food);
  });
  it('이야기 엔진이 없으면 방침 통로가 모두 중립이다(선택 없음 = 비교 기준)', () => {
    const a = runSim({ seed: 1, year: 2050, system: 'keiron', months: 120 });
    expect(a.state.story).toBeUndefined();
  });
  it('기간 끝 평가가 정당성을 움직이고 기록에 남는다', () => {
    const r = runSim({ seed: 1, year: 2070, system: 'keiron', months: 24 * 6 + 1, story: { chooser: 'recommend', segMonths: 24 } });
    const ev = r.state.story!.segments.filter((g) => g.evaluation);
    expect(ev.length).toBeGreaterThan(2);
    for (const g of ev) expect(['좋아짐', '그대로', '나빠짐']).toContain(g.evaluation!.result);
    expect(r.state.story!.segments[2].summary?.length).toBeGreaterThan(0);
  });
});
