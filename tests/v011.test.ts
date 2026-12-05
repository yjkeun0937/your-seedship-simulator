// v0.11 운영자 조정값·점진적 확장 테스트
import { describe, expect, it } from 'vitest';
import { initState } from '../src/sim/init';
import { startSpace } from '../src/sim/sites';
import { runSim } from '../src/sim/sim';
import { OP, OP_DEFAULT, setOp, spaceFracOf } from '../src/sim/tuning';

describe('운영자 조정값(OP)', () => {
  it('setOp은 기본값 위에 덮어쓰고, 빈 값이면 기본값으로 돌아간다', () => {
    setOp({ marginBase: 0.3 });
    expect(OP.marginBase).toBe(0.3);
    expect(OP.growPerSite).toBe(OP_DEFAULT.growPerSite);
    setOp({});
    expect(OP.marginBase).toBe(OP_DEFAULT.marginBase);
  });
  it('공간 확장 비율은 작은 거점일수록 크고(최대 0.5), 큰 거점은 0.1까지 줄어든다', () => {
    expect(spaceFracOf(500)).toBeCloseTo(0.5);
    expect(spaceFracOf(8000)).toBeCloseTo(0.25);
    expect(spaceFracOf(1e6)).toBeCloseTo(0.1);
  });
  it('공간 확장 site 하나는 최대 spaceMax다', () => {
    const s = initState({ seed: 1, year: 2070, system: 'keiron' });
    const base = { ...s.bases[0], id: 'b1', kind: 'station' as const, loc: 'orbit' as const, env: 'E6' as const, space: 1000, maxSpace: 1e9 };
    s.bases.push(base);
    const st = startSpace(s, base, 1e6, '테스트');
    expect(st?.cap).toBe(OP.spaceMax);
  });
});

describe('점진적 확장', () => {
  it('2070 판 100년 동안 한 번에 늘린 시설 수가 그 시설 전체 용량의 일정 비율을 크게 넘지 않는다', () => {
    const { state: s } = runSim({ seed: 1, year: 2070, system: 'keiron', months: 100 * 12 });
    // 결정 기록의 '+n 착공'에서 n이 수천 단위로 튀지 않는다(이전에는 수경 농장 +1,922 같은 착공이 있었다)
    const ns = s.decisions.map((d) => Number(/\+(\d+) 착공/.exec(d.what)?.[1] ?? 0));
    expect(Math.max(...ns)).toBeLessThan(1000);
  });
});
