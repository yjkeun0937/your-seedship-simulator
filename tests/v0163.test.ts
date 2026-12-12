// v0.16.3: 재해 피해의 거점 규모 배율(20-5 ②), 항성계 직접 설정(starEdit)
import { describe, expect, it } from 'vitest';
import { initState, type SimOptions } from '../src/sim/init';
import { disasterScale, risksStep } from '../src/sim/risks';
import { runSim } from '../src/sim/sim';
import { generateSystem, keironSystem } from '../src/sim/starsystem';
import { NEW_KINDS, addBody, allIds, asteroidDesc, cloneSpec, finalizeSpec, rederive, removeBody, setStarType, validateSpec, type NewKind } from '../src/sim/starEdit';
import { resolveDisaster } from '../src/sim/social';
import type { Base, SimState } from '../src/sim/types';

const opt = (year: 2050 | 2070 | 2090 = 2090, seed = 3): SimOptions => ({ system: 'keiron', year, seed });
const fac = (type: string, cap: number, d = 0) => ({ type, cap, active: 1, labor: { h: 0, d, a: 0, ai: 0 } });

function bigBase(s: SimState, residents: number, loc: 'surface' | 'orbit' = 'surface'): Base {
  const b = {
    ...s.bases[0], id: `t-${residents}-${loc}`, kind: 'settlement', loc, env: loc === 'surface' ? 'E2' : 'E6', body: s.world.home, residents,
    fac: { hydro: fac('hydro', 100, 10), housing: fac('housing', 100, 5) },
  } as unknown as Base;
  s.bases.push(b);
  return b;
}

describe('v0.16.3 재해 피해 배율(거점 인구)', () => {
  it('min(1, √(5000÷인구)): 5천 이하 ×1, 2만 ×0.5, 9만 ×0.24', () => {
    const s = initState(opt());
    expect(disasterScale(bigBase(s, 3000), 'crust').mul).toBe(1);
    expect(disasterScale(bigBase(s, 5000), 'crust').mul).toBe(1);
    expect(disasterScale(bigBase(s, 20000), 'crust').mul).toBeCloseTo(0.5, 6);
    expect(disasterScale(bigBase(s, 90000), 'crust').mul).toBeCloseTo(0.236, 2);
  });

  it('지표·우주를 모두 치는 재해(플레어·생명유지)만 지표 ×0.9, 우주 ×1.1', () => {
    const s = initState(opt());
    const ground = bigBase(s, 2000, 'surface');
    const space = bigBase(s, 2000, 'orbit');
    for (const k of ['flare', 'lifesupport']) {
      expect(disasterScale(ground, k).mul).toBeCloseTo(0.9, 6);
      expect(disasterScale(space, k).mul).toBeCloseTo(1.1, 6);
    }
    for (const k of ['crust', 'asteroid', 'launch', 'cable', 'debris']) {
      expect(disasterScale(ground, k).mul).toBe(1);
      expect(disasterScale(space, k).mul).toBe(1);
    }
  });

  it('인구·시설·드론 피해가 모두 큰 거점에서 같은 비율로 준다', () => {
    const run = (residents: number) => {
      const s = initState(opt());
      s.drones = 1000;
      const b = bigBase(s, residents);
      s.people.cohorts = new Array(120).fill(0);
      s.people.cohorts[30] = residents;
      const cap0 = b.fac.hydro.cap;
      const out = resolveDisaster(s, () => 0.5, b, 'major', { factors: [] } as never, 'crust', { people: 1, machines: true, facs: () => 1 }, false);
      return { lostFac: cap0 - b.fac.hydro.cap, lostDrones: 1000 - s.drones, lostPeople: residents - s.people.cohorts[30], out: out.out };
    };
    const small = run(5000);
    const big = run(20000);
    expect(big.lostFac / small.lostFac).toBeCloseTo(0.5, 5);
    expect(big.lostDrones / small.lostDrones).toBeCloseTo(0.5, 5);
    // 사람은 인구가 4배라 사망은 4 × 0.5 = 2배
    expect(big.lostPeople / small.lostPeople).toBeCloseTo(2, 4);
    expect(big.out[0]).toContain('큰 거점이라 피해 ×0.50');
  });

  it('질병은 인구에만 피해를 주고 시설·드론은 건드리지 않는다', () => {
    const s = initState(opt());
    const b = bigBase(s, 50000);
    s.shortage.housing = 0.5;
    let hits = 0;
    for (let i = 0; i < 12 * 400; i++) {
      s.m += 1;
      const cap0 = b.fac.hydro.cap;
      const dr0 = s.drones;
      const ev0 = s.events.length;
      risksStep(s);
      const texts = s.events.slice(ev0).filter((e) => e.kind === 'risk').map((e) => e.text);
      // 이달 위험 사건이 전염병 하나뿐이면 시설·드론은 그대로여야 한다
      if (texts.length === 1 && texts[0].startsWith('전염병')) {
        hits++;
        expect(b.fac.hydro.cap).toBe(cap0);
        expect(s.drones).toBe(dr0);
      }
    }
    expect(hits).toBeGreaterThan(5);
  }, 60000);
});

describe('v0.16.3 항성계 직접 설정(starEdit)', () => {
  it('천체를 모두 종류별로 더하면 시작할 수 있는 항성계가 되고, 원본은 그대로다', () => {
    const orig = keironSystem();
    const before = JSON.stringify(orig);
    const sp = cloneSpec(orig);
    const kinds: NewKind[] = ['rocky', 'habitable', 'gas', 'ice', 'belt'];
    for (const k of kinds) expect('error' in addBody(sp, k)).toBe(false);
    const gas = sp.bodies.find((b) => b.kind === '가스 행성' && b.id.startsWith('c'))!;
    expect('error' in addBody(sp, 'moon', gas.id)).toBe(false);
    const belt = sp.bodies.find((b) => b.kind === '소행성대' && b.id.startsWith('c'))!;
    expect('error' in addBody(sp, 'asteroid', belt.id)).toBe(false);
    expect(belt.features!.length).toBe(1);
    expect(validateSpec(sp).errors).toEqual([]);
    // id가 겹치지 않는다
    const ids = [...allIds(sp)];
    expect(new Set(ids).size).toBe(ids.length);
    expect(JSON.stringify(orig)).toBe(before);
    const fin = finalizeSpec(sp);
    expect(fin.custom).toBe(true);
    const s = initState({ ...opt(2070), customSpec: fin });
    expect(Object.keys(s.world.bodies).length).toBeGreaterThan(Object.keys(initState(opt(2070)).world.bodies).length);
    // 더한 천체가 세계에 들어갔다
    expect(Object.values(s.world.bodies).some((b) => b.type === 'icegiant' && b.id.startsWith('c'))).toBe(true);
  });

  it('위성은 위성에, 큰 소행성은 소행성대 밖에 붙일 수 없다', () => {
    const sp = keironSystem();
    expect('error' in addBody(sp, 'moon', 'mir')).toBe(false);
    const moon = sp.bodies.find((b) => b.parent && b.id.startsWith('c'))!;
    expect('error' in addBody(sp, 'moon', moon.id)).toBe(true);
    expect('error' in addBody(sp, 'asteroid', 'saeter')).toBe(true);
    expect('error' in addBody(sp, 'moon', undefined)).toBe(true);
  });

  it('천체를 지우면 딸린 위성·파생 값이 함께 지워지고, 첫 거주지가 사라지면 다시 고른다', () => {
    const sp = generateSystem(4242);
    const home = sp.home;
    const moons = sp.bodies.filter((b) => b.parent === home).map((b) => b.id);
    removeBody(sp, home);
    expect(sp.bodies.some((b) => b.id === home)).toBe(false);
    for (const m of moons) expect(sp.phys[m]).toBeUndefined();
    expect(sp.home).not.toBe(home);
    expect(sp.bodies.some((b) => b.id === sp.home)).toBe(true);
    expect(validateSpec(sp).errors).toEqual([]);
  });

  it('별을 바꾸면 광도와 모든 천체의 별빛·폐열이 다시 계산된다', () => {
    const sp = keironSystem();
    const flux0 = sp.phys.saeter.flux_earth!;
    const lum0 = sp.star.lumSun;
    setStarType(sp, 'F', 2, 1.3);
    expect(sp.star.type.startsWith('F')).toBe(true);
    expect(sp.star.lumSun).toBeGreaterThan(lum0);
    expect(sp.phys.saeter.flux_earth!).toBeGreaterThan(flux0);
    const w = initState({ ...opt(2070), customSpec: finalizeSpec(sp) }).world;
    expect(w.bodies.saeter.flux).toBeCloseTo(sp.phys.saeter.flux_earth!, 6);
  });

  it('궤도·중력을 바꾸면 별빛과 궤도까지 Δv가 다시 계산된다', () => {
    const sp = keironSystem();
    const dv0 = sp.phys.saeter.dv_surface_orbit_kms!;
    sp.phys.saeter.gravity_g = 2;
    rederive(sp, 'saeter');
    expect(sp.phys.saeter.dv_surface_orbit_kms!).toBeGreaterThan(dv0);
    const f0 = sp.phys.saeter.flux_earth!;
    sp.bodies.find((b) => b.id === 'saeter')!.orbitAU = 2;
    rederive(sp, 'saeter');
    expect(sp.phys.saeter.flux_earth!).toBeLessThan(f0);
  });

  it('검사: 첫 거주지가 거대 행성이거나 위성이 모천체 없이 남으면 오류, 가까운 궤도는 주의', () => {
    const sp = keironSystem();
    sp.home = 'mir';
    expect(validateSpec(sp).errors.some((e) => e.includes('첫 거주지'))).toBe(true);
    const sp2 = keironSystem();
    sp2.bodies.push({ id: 'x1', name: '떠돌이', kind: '위성', parent: 'nope', typeLabel: '위성', desc: 'x' });
    sp2.phys.x1 = { gravity_g: 0.1 };
    expect(validateSpec(sp2).errors.some((e) => e.includes('모천체'))).toBe(true);
    const sp3 = keironSystem();
    const o = sp3.bodies.find((b) => b.id === 'saeter')!.orbitAU!;
    const r = addBody(sp3, 'rocky');
    if (!('error' in r)) {
      r.orbitAU = o * 1.05;
      expect(validateSpec(sp3).warnings.some((w) => w.includes('너무 가깝다'))).toBe(true);
    }
    const sp4 = keironSystem();
    sp4.star.massSun = 5;
    expect(validateSpec(sp4).errors.length).toBeGreaterThan(0);
  });

  it('큰 소행성 설명은 종류·크기에서 만들고 세계 만들기가 그대로 읽는다', () => {
    const sp = keironSystem();
    const belt = sp.bodies.find((b) => b.kind === '소행성대')!;
    belt.features = [{ id: 'z1', name: '시험석', kind: '큰 소행성', desc: asteroidDesc('금속', 33) }, { id: 'z2', name: '시험탄', kind: '큰 소행성', desc: asteroidDesc('탄소질', 12) }];
    const w = initState({ ...opt(2070), customSpec: finalizeSpec(sp) }).world;
    expect(w.bodies.z1.type).toBe('astM');
    expect(w.bodies.z1.diameterKm).toBe(33);
    expect(w.bodies.z2.type).toBe('astC');
  });

  it('직접 설정한 항성계도 같은 시드면 같은 판이 나오고, 입력 객체를 바꾸지 않는다', () => {
    const sp = finalizeSpec(generateSystem(777));
    const snap = JSON.stringify(sp);
    const a = runSim({ ...opt(2070, 5), system: 777, customSpec: sp, months: 36 });
    const b = runSim({ ...opt(2070, 5), system: 777, customSpec: sp, months: 36 });
    expect(a.series[35].pop).toEqual(b.series[35].pop);
    expect(JSON.stringify(sp)).toBe(snap);
  });

  it('많이 고친 항성계(행성 몇 개만 남기고 새 행성·위성 더함)도 40년 돌아간다', () => {
    const sp = keironSystem();
    for (const id of ['mir', 'goyo', 'gravel', 'bulssi']) removeBody(sp, id);
    addBody(sp, 'gas');
    const gas = sp.bodies.find((b) => b.kind === '가스 행성')!;
    addBody(sp, 'moon', gas.id);
    addBody(sp, 'belt');
    for (const k of NEW_KINDS.filter((x) => !x.needs).map((x) => x.kind)) addBody(sp, k);
    expect(validateSpec(sp).errors).toEqual([]);
    const { state: s } = runSim({ ...opt(2090, 2), customSpec: finalizeSpec(sp), months: 40 * 12 });
    expect(s.bases.length).toBeGreaterThan(1);
  }, 60000);
});

describe('v0.16.3 기록에 직접 설정한 항성계가 남는다', () => {
  it('기록 JSON을 거쳐도 같은 항성계로 다시 시작한다', async () => {
    const { newRecord } = await import('../src/narrate/record');
    const sp = finalizeSpec(generateSystem(321));
    addBody(sp, 'rocky');
    const rec = newRecord({ ...opt(2070, 9), system: 321, customSpec: sp }, { autoDecide: 'recommend', holdSec: 10, holdInfinite: false, pregenerate: false }, { provider: 'mock', model: 'x' }, '시험');
    const back = JSON.parse(JSON.stringify(rec));
    expect(back.sim.customSpec.bodies.length).toBe(sp.bodies.length);
    const again = initState({ ...back.sim, story: { ...back.sim.story, chooser: 'external' } });
    expect(again.world.spec.bodies.length).toBe(sp.bodies.length);
    expect(again.world.spec.custom).toBe(true);
  });
});
