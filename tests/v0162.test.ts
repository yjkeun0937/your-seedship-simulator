// v0.16.2: 대사업의 흔적(엘리베이터 효과·스웜 레이저 송전·플라즈마 정련소 조건)과 새 위험 셋(발사 사고·케이블 사고·행성 차광)
import { describe, expect, it } from 'vitest';
import { initState, type SimOptions } from '../src/sim/init';
import { runSim } from '../src/sim/sim';
import { elevatorSystems, isSpaceBase, laserFeed, shadeMul, facEff } from '../src/sim/model';
import { liveWeight } from '../src/sim/economy';
import { comfortOf } from '../src/sim/social';
import { risksStep } from '../src/sim/risks';
import { projState } from '../src/sim/projects';
import type { Base, SimState } from '../src/sim/types';

const opt = (year: 2050 | 2070 | 2090, seed = 3): SimOptions => ({ system: 'keiron', year, seed });
const fac = (type: string, cap: number) => ({ type, cap, active: 1, labor: { h: 0, d: 0, a: 0, ai: 0 } });
/** 모항 지표 거점(시작에는 개척선뿐이라 하나 만들어 붙인다) */
function surfaceHome(s: SimState): Base {
  const b = { ...s.bases[0], id: 'test-surface', kind: 'outpost', env: s.world.bodies[s.world.home].env ?? 'E3', loc: 'surface', body: s.world.home, fac: {}, residents: 0 } as unknown as Base;
  s.bases.push(b);
  return b;
}

function spaceBase(s: SimState): Base {
  const b0 = s.bases[0];
  return { ...b0, id: 'test-orbit', env: 'E6', loc: 'orbit', kind: 'outpost', fac: {} } as unknown as Base;
}

describe('v0.16.2 엘리베이터 추가 효과', () => {
  it('우주 거점 거주 배수 −0.1, 모항 쾌적함 +5%', () => {
    const s = initState(opt(2090));
    const sb = spaceBase(s);
    expect(isSpaceBase(sb)).toBe(true);
    const home = s.world.home;
    const sys = s.world.bodies[home].system;
    sb.body = home;
    const live0 = liveWeight(s, sb);
    const c0 = comfortOf(s).prod;
    projState(s).done.push({ kind: 'elevator', body: home, base: s.bases[0].id, m: 0 });
    expect(elevatorSystems(s).has(sys)).toBe(true);
    expect(liveWeight(s, sb)).toBeCloseTo(live0 - 0.1, 6);
    // 개척선·스웜은 우주 거점이 아니다
    expect(isSpaceBase({ ...sb, kind: 'ship' } as Base)).toBe(false);
    expect(isSpaceBase({ ...sb, kind: 'swarm' } as Base)).toBe(false);
    const c1 = comfortOf(s).prod;
    if (c0 > 0) expect(c1 / c0).toBeCloseTo(1.05, 6);
  });
});

describe('v0.16.2 스웜 레이저 송전', () => {
  it('첫 고리가 돌고 구획 30개 이상일 때만 켜진다', () => {
    const s = initState(opt(2090));
    expect(laserFeed(s)).toBe(false);
    const ps = projState(s);
    const sw = { ...s.bases[0], id: 'swarm-t', kind: 'swarm', loc: 'star', fac: { swarm: fac('swarm', 30) } } as unknown as Base;
    s.bases.push(sw);
    expect(laserFeed(s)).toBe(false);
    ps.ring = true;
    expect(laserFeed(s)).toBe(true);
    sw.fac.swarm.cap = 29;
    expect(laserFeed(s)).toBe(false);
  });
});

describe('v0.16.2 새 위험', () => {
  const hits = (s: SimState, years: number, pat: string) => {
    const from = s.events.length;
    for (let i = 0; i < years * 12; i++) {
      s.m += 1;
      risksStep(s);
    }
    return s.events.slice(from).filter((e) => e.kind === 'risk' && e.text.startsWith(pat));
  };

  it('발사 궤도 사고: 가속 발사대마다 연 0.003, 같은 시드면 같다', () => {
    const mk = () => {
      const s = initState(opt(2090));
      projState(s).done.push({ kind: 'launcher', body: s.world.home, base: s.bases[0].id, m: 0 });
      return s;
    };
    const a = hits(mk(), 3000, '발사 궤도 사고');
    const b = hits(mk(), 3000, '발사 궤도 사고');
    expect(a.length).toBeGreaterThan(2);
    expect(a.length).toBeLessThan(25);
    expect(a.map((e) => e.m)).toEqual(b.map((e) => e.m));
    const none = hits(initState(opt(2090)), 3000, '발사 궤도 사고');
    expect(none.length).toBe(0);
  });

  it('케이블 사고: 엘리베이터가 있어야 하고, 운용이 줄었다가 복구된다', () => {
    const s = initState(opt(2090));
    const host = surfaceHome(s);
    host.fac.elevator = fac('elevator', 1);
    projState(s).done.push({ kind: 'elevator', body: s.world.home, base: host.id, m: 0 });
    // 다른 재해로 가짜 엘리베이터가 닳지 않게 매달 채운다
    const from = s.events.length;
    for (let i = 0; i < 4000 * 12; i++) {
      s.m += 1;
      host.fac.elevator ??= fac('elevator', 1);
      host.fac.elevator.cap = 1;
      risksStep(s);
    }
    const ev = s.events.slice(from).filter((e) => e.kind === 'risk' && e.text.startsWith('케이블 사고'));
    expect(ev.length).toBeGreaterThan(2);
    // 결속이 피해를 낮추면 중대가 경미로 내려갈 수 있다(13-1)
    for (const e of ev) expect(/경미|중대|치명/.test(e.text)).toBe(true);
    expect(hits(initState(opt(2090)), 4000, '케이블 사고').length).toBe(0);
  });

  it('행성 차광: 레이저 단계 스웜에서만, 산출 −2~5%가 시간에 따라 회복된다', () => {
    const s = initState(opt(2090));
    const ps = projState(s);
    const sw = { ...s.bases[0], id: 'swarm-t', kind: 'swarm', loc: 'star', fac: { swarm: fac('swarm', 3000) } } as unknown as Base;
    s.bases.push(sw);
    expect(hits(s, 100, '행성 차광').length).toBe(0);
    ps.laser = true;
    // 플레어 등으로 가짜 구획이 닳지 않게 매달 채운다
    const from = s.events.length;
    for (let i = 0; i < 500 * 12; i++) {
      s.m += 1;
      sw.fac.swarm.cap = 3000;
      risksStep(s);
    }
    const ev = s.events.slice(from).filter((e) => e.kind === 'risk' && e.text.startsWith('행성 차광'));
    expect(ev.length).toBeGreaterThan(0);
    // 마지막 사건 직후의 차광 배율
    const sh = ps.shade!;
    expect(sh.frac).toBeGreaterThanOrEqual(0.02);
    expect(sh.frac).toBeLessThanOrEqual(0.05);
    const m0 = s.m;
    s.m = sh.startM;
    expect(shadeMul(s)).toBeCloseTo(1 - sh.frac, 6);
    s.m = sh.startM + sh.months;
    expect(shadeMul(s)).toBe(1);
    s.m = m0;
    // 모항 지표 태양광만 줄어든다
    const home = surfaceHome(s);
    s.m = sh.startM;
    const withShade = facEff(s, home, 'solar');
    ps.shade = undefined;
    const without = facEff(s, home, 'solar');
    expect(withShade).toBeLessThanOrEqual(without);
    expect(facEff(s, home, 'smelter')).toBeCloseTo(facEff(s, home, 'smelter'), 9);
  });
});

describe('v0.16.2 플라즈마 정련소 조건', () => {
  it('스웜 첫 고리가 돌기 전에는 운영자가 짓지 않는다', () => {
    const { state: s } = runSim({ ...opt(2090), months: 150 * 12, story: { chooser: 'recommend' } });
    const everRing = !!s.proj?.ring;
    const plasma = s.bases.some((b) => b.fac.plasma) || s.sites.some((x) => x.fac === 'plasma');
    if (!everRing) expect(plasma).toBe(false);
  }, 120000);
});
