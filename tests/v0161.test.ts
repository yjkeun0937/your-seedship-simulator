// v0.16.1: 새 이야기 창의 항성계 조건·개척선 이름·항해 계산(시뮬레이션 계산은 그대로)
import { describe, expect, it } from 'vitest';
import { initState, type SimOptions } from '../src/sim/init';
import { runSim } from '../src/sim/sim';
import { generateSystem } from '../src/sim/starsystem';
import { ERAS } from '../src/sim/data';
import { arrivalYear, DEFAULT_DISTANCE_LY, voyageYears } from '../src/narrate/brief';
import { SAME_ENGINE } from '../src/narrate/record';

const base: SimOptions = { seed: 5, year: 2070, system: 4242 };

describe('v0.16.1 항성계 조건', () => {
  it('조건을 주지 않으면 이전과 같은 항성계를 만든다', () => {
    const a = initState(base);
    const b = initState({ ...base, systemOpts: undefined });
    expect(b.world.spec.id).toBe(a.world.spec.id);
    expect(JSON.stringify(b.world.spec)).toBe(JSON.stringify(generateSystem(4242)));
  });
  it('별 종류·거주 영역 행성 조건이 시작 상태에 반영된다', () => {
    for (const t of ['F', 'G', 'K', 'M'] as const) {
      const s = initState({ ...base, systemOpts: { starType: t } });
      expect(s.world.spec.star.type.charAt(0)).toBe(t);
    }
    const yes = initState({ ...base, systemOpts: { habitable: 'yes' } });
    expect(yes.world.spec.bodies.some((b) => b.habitable)).toBe(true);
  });
  it('조건을 건 항성계도 같은 시드·조건이면 같다(기록 다시 계산)', () => {
    const o: SimOptions = { ...base, systemOpts: { starType: 'K', habitable: 'yes' }, months: 24 } as SimOptions;
    const a = runSim({ ...o, months: 24 });
    const b = runSim({ ...o, months: 24 });
    expect(JSON.stringify(a.state.world.spec)).toBe(JSON.stringify(b.state.world.spec));
    expect(a.series[23].pop).toEqual(b.series[23].pop);
  });
});

describe('v0.16.1 개척선 이름', () => {
  it('이름은 글자만 바꾸고 계산 결과는 같다', () => {
    const a = runSim({ ...base, months: 60 });
    const b = runSim({ ...base, shipName: '새벽호', months: 60 });
    expect(b.state.bases.find((x) => x.id === 'ship')!.name).toBe('새벽호');
    expect(a.state.bases.find((x) => x.id === 'ship')!.name).toBe('개척선');
    expect(b.series.map((x) => x.pop)).toEqual(a.series.map((x) => x.pop));
  });
});

describe('v0.16.1 항해·엔진 버전', () => {
  it('창에서 보이는 항해 기간이 게임의 도착 연도와 같다', () => {
    for (const year of [2050, 2070, 2090] as const) {
      for (const system of ['keiron', 31] as const) {
        const s = initState({ seed: 1, year, system });
        const ly = s.world.spec.distanceLy ?? DEFAULT_DISTANCE_LY;
        expect(year + voyageYears(year, ly)).toBe(arrivalYear(s));
      }
    }
    expect(voyageYears(2070, 11.9)).toBe(198);
  });
  it('시대 값이 있다(시대 설명문에 쓴다)', () => {
    for (const y of [2050, 2070, 2090] as const) expect(ERAS[y].lifeExp).toBeGreaterThan(0);
  });
  it('0.16.2부터 계산이 바뀌어 0.15.4 기록은 같은 엔진으로 보지 않는다', () => {
    expect(SAME_ENGINE.has('0.15.4')).toBe(false);
  });
});
