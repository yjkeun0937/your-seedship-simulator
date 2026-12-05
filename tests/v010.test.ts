// v0.10 헤드리스 시뮬레이터 테스트
import { describe, expect, it } from 'vitest';
import { ERAS, FAC, gravityBirthMult } from '../src/sim/data';
import { initState } from '../src/sim/init';
import { addMod, facEff, modMul, popSplit, tierCoef } from '../src/sim/model';
import { hash32, rng } from '../src/sim/rng';
import { runSim, stepMonth } from '../src/sim/sim';
import { buildWorld, k } from '../src/sim/world';
import { keironSystem } from '../src/engine/starsystem';
import { buildReport } from '../tools/simReport';

describe('내부 시드(18-1)', () => {
  it('같은 시드·용도·번호면 같은 난수, 용도가 다르면 다른 난수', () => {
    expect(rng(7, '포드', 3)()).toBe(rng(7, '포드', 3)());
    expect(rng(7, '포드', 3)()).not.toBe(rng(7, '출산', 3)());
    expect(hash32('a', 1)).toBe(hash32('a', 1));
  });
});

describe('수송 비용(7-2)', () => {
  it('로켓 방정식 계수가 기획서 계산 예와 맞다', () => {
    expect(k(9.4, 4.4)).toBeCloseTo(9.7, 1);
    expect(k(9.4, 9)).toBeCloseTo(2.4, 1);
    expect(k(1.7, 9)).toBeCloseTo(0.27, 2);
  });
  it('케이론: 새터 지표 올림은 비싸고 디딤은 싸다', () => {
    const w = buildWorld(keironSystem(), 2070);
    expect(w.cost['surface:saeter'].u).toBeGreaterThan(2);
    expect(w.cost['surface:saeter'].d).toBeLessThan(0.2);
    expect(w.cost['surface:didim'].u).toBeLessThan(1);
  });
});

describe('세계 구성(12장)', () => {
  it('케이론 천체 종류와 등급', () => {
    const w = buildWorld(keironSystem(), 2070);
    expect(w.bodies.saeter.type).toBe('mask');
    expect(w.bodies.saeter.grades.n2).toBe('S');
    expect(w.bodies.bulssi.type).toBe('mercury');
    expect(w.bodies.mir.type).toBe('gas');
    expect(w.bodies.goyo.grades.he3).toBe('A');
    expect(w.bodies.soeal.type).toBe('astM');
    expect(w.bodies.saeter.space).toBeGreaterThan(1e6);
  });
});

describe('효율·기술 등급·모디파이어(8-10, 8-11, 15-1)', () => {
  it('설비 효율은 시대값, 한 단계 높은 시설은 0.7배, 도약 진행에 따라 선형으로 오른다', () => {
    const s = initState({ seed: 1, year: 2050, system: 'keiron' });
    s.research = 0; // 연구 보너스 없이 본다
    const ship = s.bases[0];
    expect(facEff(s, ship, 'housing')).toBeCloseTo(1.0);
    expect(tierCoef(s, 2)).toBeCloseTo(0.7);
    expect(tierCoef(s, 3)).toBeCloseTo(0.5);
    s.tech.leap = { to: 2, startM: 0, months: 36, progress: 0.5, cost: { alloy: 0, chip: 0 }, energy: 0 };
    expect(tierCoef(s, 2)).toBeCloseTo(0.85);
    expect(tierCoef(s, 3)).toBeCloseTo(0.6);
  });
  it('영구 모디파이어는 지우지 않고 상쇄 모디파이어로 줄인다', () => {
    const s = initState({ seed: 1, year: 2070, system: 'keiron' });
    const md = addMod(s, { source: 'earth', target: { kind: 'facilityEff', facility: 'mine' }, op: 'mul', value: 1.2, duration: 'permanent', label: '개량' });
    expect(modMul(s, 'facilityEff', 'mine')).toBeCloseTo(1.2);
    addMod(s, { source: 'card', target: { kind: 'modifier', modifierId: md.id }, op: 'mul', value: 0.5, duration: 'permanent', label: '기록 손상' });
    expect(modMul(s, 'facilityEff', 'mine')).toBeCloseTo(1.1);
    expect(s.modifiers).toHaveLength(2);
  });
});

describe('사람(11장)', () => {
  it('중력별 출산 배율', () => {
    expect(gravityBirthMult(1)).toBe(1);
    expect(gravityBirthMult(0.5)).toBe(0.98);
    expect(gravityBirthMult(0.1)).toBe(0.95);
    expect(gravityBirthMult(0)).toBe(0.88);
  });
  it('시작: 개척선 거주 정원만큼 깨어 있고 나머지는 동면', () => {
    const s = initState({ seed: 1, year: 2070, system: 'keiron' });
    expect(Math.round(popSplit(s).awake)).toBe(ERAS[2070].shipHousing * 20);
    expect(s.people.dormant).toBe(Math.round(500 * 0.98) - 120);
    expect(s.bases[0].fac.womb.cap * FAC.womb.wombs!).toBe(40);
  });
});

describe('월 진행과 불변식', () => {
  it('같은 시드면 같은 결과(결정론)', () => {
    const a = runSim({ seed: 3, year: 2070, system: 'keiron', months: 60 }).series;
    const b = runSim({ seed: 3, year: 2070, system: 'keiron', months: 60 }).series;
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
  it('10년 동안 비축·인구가 음수나 NaN이 되지 않는다', () => {
    const s = initState({ seed: 5, year: 2070, system: 'keiron' });
    for (let i = 0; i < 120; i++) {
      stepMonth(s);
      for (const [r, v] of Object.entries(s.stock)) {
        expect(Number.isFinite(v), r).toBe(true);
        expect(v, r).toBeGreaterThanOrEqual(-1e-6);
      }
      expect(s.people.cohorts.every((x) => x >= -1e-9 && Number.isFinite(x))).toBe(true);
      expect(s.energy.use).toBeLessThanOrEqual(s.energy.prod + s.energyStored + s.energy.prod * 0.25 + 1);
    }
    expect(popSplit(s).awake).toBeGreaterThan(200);
    expect(s.people.dormant).toBeLessThan(370);
  });
  it('2070 케이론 400년이 끝까지 돈다', () => {
    const { state, series } = runSim({ seed: 1, year: 2070, system: 'keiron' });
    expect(series).toHaveLength(4800);
    expect(state.ended?.kind).toBe('기록 상한');
  }, 60000);
});

describe('리포트', () => {
  it('HTML을 만든다', () => {
    const { series } = runSim({ seed: 1, year: 2050, system: 'keiron', months: 24 });
    const html = buildReport('t', [{ label: 'x', system: 'keiron', year: 2050, seed: 1, ending: '진행 중', endYear: 2, ms: 1, pop: {}, peak: 1, peakYear: 1, energyEnd: 1, bodies: 1, bases: 1, tech: 1, crises: 0, events: {}, highlights: [] }], [series]);
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
  });
});
