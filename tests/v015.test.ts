// v0.15 대사업(프로젝트 문서 `claude/v0.15-기획-초안.md`, 통합 기획서 17-2~17-4)
import { describe, expect, it } from 'vitest';
import { initState, runSim } from '../src/sim/sim';
import { FAC, TECH_VALS } from '../src/sim/data';
import { applyTechVals } from '../src/sim/people';
import { POLICY } from '../src/sim/story/policies';
import { AGENDAS } from '../src/sim/story/agenda';
import { STAGES, PROJ_KINDS, canStart, ensureStars, gravityMul, holdVote, projState, voteRate } from '../src/sim/projects';

const opt = (year: 2050 | 2070 | 2090, seed = 1) => ({ seed, year, system: 'keiron' as const, start: { luck: '카드 없음' as const, mult: {} } });

describe('v0.15 대사업', () => {
  it('외부 항성계: 케이론은 너울(8.7광년)을 넣고 4~7개 별 + 태양을 만든다. 같은 시드는 같은 목록', () => {
    const a = initState(opt(2070, 3));
    const b = initState(opt(2070, 3));
    const st = a.stars!;
    expect(st.find((x) => x.name === '너울')?.dist).toBe(8.7);
    const ext = st.filter((x) => !x.earth);
    expect(ext.length).toBeGreaterThanOrEqual(4);
    expect(ext.length).toBeLessThanOrEqual(7);
    expect(ext.every((x) => x.dist >= 4 && x.dist <= 12 && x.truth && x.status === 'seen')).toBe(true);
    expect(JSON.stringify(b.stars)).toBe(JSON.stringify(st));
    expect(ensureStars(a)).toBe(st);
  });

  it('일반 시설 조선소는 없고, 대사업 정의는 여덟 종류·단계가 있다', () => {
    expect(FAC.shipyard).toBeUndefined();
    expect(PROJ_KINDS.length).toBe(8);
    for (const k of PROJ_KINDS) expect(STAGES[k].length).toBeGreaterThanOrEqual(4);
    expect(gravityMul(0.1)).toBeCloseTo(0.37, 2);
    for (const k of PROJ_KINDS) expect(POLICY[`${k}!`]).toBeTruthy();
    for (const id of ['mega', 'megaSpeed', 'probe']) expect(AGENDAS.some((a) => a.id === id)).toBe(true);
  });

  it('기술 수준 값(22-4 A): 출발 연도와 상관없이 기술 수준을 따르고, 도약 중에는 사이 값, ve가 바뀌면 수송 비용도 바뀐다', () => {
    const s = initState(opt(2050));
    expect(s.world.era.e).toBe(TECH_VALS[1].e);
    const u0 = s.world.cost[`surface:${s.world.home}`].u;
    s.tech.leap = { to: 2, startM: 0, months: 36, progress: 0.5, cost: { alloy: 0, chip: 0 }, energy: 0 };
    applyTechVals(s);
    expect(s.world.era.e).toBeCloseTo(1.1, 5);
    s.tech.leap = undefined;
    s.tech.level = 3;
    applyTechVals(s);
    const t = initState(opt(2090));
    expect(s.world.era.e).toBe(t.world.era.e);
    expect(s.world.era.droneSpan).toBe(t.world.era.droneSpan);
    expect(s.world.cost[`surface:${s.world.home}`].u).toBeCloseTo(t.world.cost[`surface:${t.world.home}`].u, 6);
    expect(s.world.cost[`surface:${s.world.home}`].u).toBeLessThan(u0);
  });

  it('T3 전에는 어떤 대사업도 착수할 수 없다', () => {
    const s = initState(opt(2070));
    for (const k of PROJ_KINDS) expect(canStart(s, k).ok).toBe(false);
  });

  it('결의 찬성률: 기준 50%에 성향·정당성·사기·상황 보정, 표결 기록과 사회 기억을 남긴다', () => {
    const s = initState(opt(2070));
    s.society.legitimacy = 90;
    s.society.morale = 90;
    s.society.axes.expand = 100;
    const r = voteRate(s, 'seedship', { expand: 2, risk: 1 });
    expect(r.base).toBeGreaterThan(70);
    const v = holdVote(s, 'seedship', '시험 결의', 66.7, { expand: 2, risk: 1 }, 1);
    expect(projState(s).votes.length).toBe(1);
    expect(v.rate).toBeGreaterThan(0);
    expect(s.events.some((e) => e.kind === 'project' && e.text.includes('시험 결의'))).toBe(true);
    // 씨앗선 출항 뒤 감소: −20%p에서 해마다 1%p
    projState(s).seedLaunchM = s.m - 7 * 12;
    const after = voteRate(s, 'seedship', { expand: 2, risk: 1 });
    expect(after.factors.find((f) => f.name === '씨앗선 출항 뒤')?.v).toBe(-13);
  });

  it('2090 케이론(자동 추천) 120년: 조선소가 서고, 운영자는 스웜 구획을 직접 짓지 않는다', () => {
    const { state: s } = runSim({ ...opt(2090), months: 120 * 12, story: { chooser: 'recommend' } });
    expect(projState(s).done.some((d) => d.kind === 'shipyard')).toBe(true);
    expect(s.events.some((e) => e.kind === 'project' && e.text.startsWith('대사업 착수'))).toBe(true);
    expect(s.sites.some((x) => x.fac === 'swarm')).toBe(false);
    // 스웜 거점이 있다면 대사업이 만든 것이다
    if (s.bases.some((b) => b.kind === 'swarm')) expect(projState(s).done.some((d) => d.kind === 'launcher')).toBe(true);
  }, 60000);
});
