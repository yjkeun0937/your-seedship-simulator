// 0.3.2: 0.3.1 판 로그(12/04) 수정과 기획자 결정(씨앗선, 해동자 아동)
import { describe, expect, it } from 'vitest';
import { newKeironRecord } from '../src/engine/world';
import { parseJsonLines } from '../src/engine/parse';
import { checkSegment, emptyLedger, kindFromName, titleFromText } from '../src/engine/check';
import { mockSegmentText } from '../src/engine/mock';
import { buildPrompt, thawLine, type SegmentPlan } from '../src/engine/prompt';
import { growthRef } from '../src/engine/growth';
import { Cohorts, defaultThawMix, demoParams, previewSegment, stepSegment } from '../src/core/demography';
import { crewFor, planSeed, seedLine, seedProb, SEED } from '../src/engine/seedship';
import { GameSession } from '../src/engine/session';
import { validateRecord } from '../src/core/validate';
import { DAYS_PER_YEAR } from '../src/core/time';
import type { PlayRecord, Segment, State } from '../src/core/types';

const Y = DAYS_PER_YEAR;

function newRec(): PlayRecord {
  return newKeironRecord({
    id: `t-${Math.random().toString(36).slice(2, 8)}`,
    optionCount: '2',
    segmentYears: [1, 3],
    autoDecide: 'prob',
    pregenerate: false,
    ai: { provider: 'mock', plan: 'normal', model: 'mock-normal' },
  });
}

function ctx0(rec = newRec(), base: State = rec.initialState, startDay = 0, endDay = 700) {
  const plan: SegmentPlan = { index: 0, startDay, endDay, dice: [0.42, 0.91, 0.17, 0.66, 0.08, 0.73, 0.29, 0.55, 0.97, 0.31], optionCount: '2', optionN: 2, lastSegment: false };
  plan.growth = growthRef(rec, base, startDay, endDay);
  plan.demo = previewSegment(rec, 0, startDay, endDay);
  return { rec, plan, ctx: { rec, base, baseLedger: emptyLedger(), plan, history: [] as Segment[] } };
}

function lines0(rec: PlayRecord, plan: SegmentPlan, base = rec.initialState) {
  return mockSegmentText({ rec, base, ledger: emptyLedger(), plan }, 1, false)
    .split('\n')
    .map((l) => JSON.parse(l));
}

describe('0.3.2: 재요청 원인을 코드가 고친다', () => {
  it('인물 객체·빈 제목·없는 거점·흐름 id 오타·대장 kind 오류', () => {
    const { rec, plan, ctx } = ctx0();
    const lines = lines0(rec, plan);
    const ev = lines.find((l) => l.type === 'event' && !l.roll);
    ev.people = [{ id: 'p-first-gen-1', name: '한나', role: '제1세대 성년 개척민', status: '성인' }, 'p-unknown'];
    ev.sites = ['gravel'];
    lines.splice(1, 0, { type: 'event', date: '2269-01-01', kind: '사건', title: '', text: '수경 농장의 펌프가 멈췄다, 하루 만에 고쳤다.', roll: null });
    lines.splice(1, 0, { type: 'event', date: '2269-01-02', kind: '사건', title: '빈 본문', text: '', roll: null });
    const st = lines.find((l) => l.type === 'state');
    st.flows = [{ from: 'chutter', to: 'mothersship', kind: '정보', scale: 1 }];
    const led = lines.find((l) => l.type === 'ledger');
    led.add = [{ kind: '사람', id: 'p-min', name: '민우', role: '기술자' }, { kind: '???', id: 'x-1' }];
    const r = checkSegment(lines, ctx);
    expect(r.errors).toEqual([]);
    const seg = r.segment!;
    const e = seg.events.find((x) => x.title === ev.title)!;
    expect(e.people).toEqual(['p-first-gen-1']);
    expect(e.sites).toBeUndefined();
    expect(r.ledger.people.some((p) => p.id === 'p-first-gen-1' && p.name === '한나')).toBe(true);
    expect(r.ledger.people.some((p) => p.id === 'p-min')).toBe(true);
    expect(seg.events.some((x) => x.title === '수경 농장의 펌프가 멈췄다')).toBe(true);
    expect(seg.events.some((x) => x.title === '빈 본문')).toBe(false);
    expect(seg.endState.flows).toEqual([]);
    expect(r.repairs.join('\n')).toMatch(/mothersship/);
  });

  it('숫자 뒤에 붙은 글자(503ey)를 읽는다', () => {
    const text = '{"type":"event","date":"2270-01-01","title":"a","text":"b"}\n{"type":"state","population":{"adults":503ey,"children":490,"elderly":0,"dormant":0}}';
    const p = parseJsonLines(text);
    expect(p.objects.find((o) => o.type === 'state')!.population).toEqual({ adults: 503, children: 490, elderly: 0, dormant: 0 });
  });

  it('제목 만들기', () => {
    expect(titleFromText('성년 연령에 도달한 청년이 정식 성인으로 합류했으며, 고령자 5명이 숨졌다.')).toMatch(/…$/);
    expect(titleFromText('펌프가 멈췄다.')).toBe('펌프가 멈췄다');
  });

  it('해동을 이번 구간 값으로 쓰면(동면도 그만큼 줄었으면) 누적으로 고친다', () => {
    const { rec, plan, ctx } = ctx0();
    const lines = lines0(rec, plan);
    const st = lines.find((l) => l.type === 'state');
    const base = rec.initialState;
    st.vital.thawed = 50; // 누적 120 → 구간 값 50
    st.population.dormant = base.population.dormant - 50;
    const r = checkSegment(lines, ctx);
    expect(r.segment!.endState.vital.thawed).toBe(base.vital.thawed + 50);
    expect(r.repairs.join()).toMatch(/이번 구간 해동 수/);
  });

  it('주사위 값 없이 번호와 결과만 써도 된다', () => {
    const { rec, plan, ctx } = ctx0();
    const lines = lines0(rec, plan);
    const ev = lines.find((l) => l.type === 'event' && l.roll);
    delete ev.roll.value;
    const r = checkSegment(lines, ctx);
    expect(r.repairs.join()).not.toMatch(/R1 값/);
    expect(r.segment!.events.find((x) => x.roll)!.roll!.value).toBe(0.42);
  });

  it('동면 0명이면 해동을 쓰지 말라고 지시한다', () => {
    const rec = newRec();
    const st = structuredClone(rec.initialState);
    expect(thawLine(rec, st)).toMatch(/남은 동면 인원 373명/);
    st.population.dormant = 0;
    expect(thawLine(rec, st)).toMatch(/0명.*해동 장면을 쓰지 않는다/);
  });

  it('이름으로 특수 구조물 종류를 맞춘다', () => {
    expect(kindFromName('새터 궤도 엘리베이터', 'saeter', false)).toBe('우주 엘리베이터');
    expect(kindFromName('궤도 태양광 집광 위성군', 'star', true)).toBe('다이슨 스웜');
    expect(kindFromName('보람 궤도 조선소', 'boram', true)).toBe('조선소');
    expect(kindFromName('첫터', 'saeter', false)).toBeNull();
  });
});

describe('0.3.2: 해동자 아동', () => {
  it('thawMix가 있으면 해동자의 약 10%가 아동이다(없으면 모두 성인)', () => {
    const rec = newRec();
    const p0 = demoParams(rec);
    const old = new Cohorts({ ...p0, thawMix: undefined });
    old.addThawed(1000, 100);
    expect(Math.round(old.composition(100).children)).toBe(0);
    const c = new Cohorts({ ...p0, thawMix: defaultThawMix(false) });
    c.addThawed(1000, 100);
    const comp = c.composition(100);
    expect(Math.round(comp.children)).toBe(100);
    expect(Math.round(comp.adults)).toBe(900);
    const em = new Cohorts({ ...p0, thawMix: defaultThawMix(true) });
    em.addThawed(1000, 100);
    expect(Math.round(em.composition(100).children)).toBe(200);
  });

  it('시작 조건으로 만든 판에는 thawMix가 들어가고 구간 지시에 아동 비율이 나온다', async () => {
    const { buildRecord, defaultConfig } = await import('../src/engine/conditions');
    const { keironSystem } = await import('../src/engine/starsystem');
    const rec = buildRecord(keironSystem(), defaultConfig(), { id: 't-cond', optionCount: '2', segmentYears: [1, 3], autoDecide: 'prob', pregenerate: false, ai: { provider: 'mock', plan: 'normal', model: 'mock' } });
    expect(rec.world!.derived.thawMix!.childShare).toBe(0.1);
    expect(thawLine(rec, rec.initialState)).toMatch(/약 10%는 부모와 함께 동면한 6~17세 아동/);
  });
});

describe('0.3.2: 씨앗선', () => {
  function bigState(rec: PlayRecord, awake: number, morale = 0.5): State {
    const st = structuredClone(rec.initialState);
    st.population = { adults: Math.round(awake * 0.7), children: awake - Math.round(awake * 0.7), elderly: 0, dormant: 0 };
    st.society.morale = morale;
    return st;
  }

  it('인원: 5% 이하, 50명 단위, 최소 200명', () => {
    expect(crewFor(3999)).toBe(0);
    expect(crewFor(4000)).toBe(200);
    expect(crewFor(10000)).toBe(500);
    expect(crewFor(5990)).toBe(250);
  });

  it('확률은 사기의 U자 곡선', () => {
    expect(seedProb(0.5)).toBe(0.2);
    expect(seedProb(0.7)).toBe(0.3);
    expect(seedProb(0.3)).toBe(0.3);
    expect(seedProb(0.9)).toBe(0.4);
    expect(seedProb(0)).toBe(0.45);
  });

  it('조건: 개척력 50년, 깨어 있는 4,000명', () => {
    const rec = newRec();
    const s49 = planSeed(rec, bigState(rec, 5000), undefined, undefined, 47 * Y, 49 * Y, false)!;
    expect(s49.offer).toBeUndefined();
    expect(s49.blocked).toMatch(/50년 전/);
    expect(seedLine(rec, s49)).toMatch(/아직 불가/);
    const small = planSeed(rec, bigState(rec, 3000), undefined, undefined, 50 * Y, 52 * Y, false)!;
    expect(small.blocked).toMatch(/3,000명/);
    const ok = planSeed(rec, bigState(rec, 5000, 0.9), undefined, undefined, 49 * Y, 51 * Y, false)!;
    expect(ok.offer).toEqual({ n: 2, crew: 250, p: 0.4, motive: '확장 자신감' });
    expect(seedLine(rec, ok)).toMatch(/씨앗 2호 착공 여부/);
  });

  it('착공 선택지 → 10년 건조 → 출항: 인구가 줄고 판은 계속된다', () => {
    const rec = newRec();
    const base = bigState(rec, 6000, 0.2);
    // 1) 착공 선택지 구간
    const { plan, ctx } = ctx0(rec, base, 49 * Y, 51 * Y);
    plan.seed = planSeed(rec, base, undefined, undefined, plan.startDay, plan.endDay, false);
    expect(plan.seed!.offer!.crew).toBe(300);
    const r = checkSegment(lines0(rec, plan, base), ctx);
    expect(r.errors).toEqual([]);
    const c = r.segment!.choice!;
    expect(c.seed).toEqual({ n: 2, crew: 300, option: 'A' });
    expect(c.weight).toBe('비가역');
    expect(c.options[0].p).toBe(seedProb(0.2));
    expect(c.options.reduce((a, o) => a + (o.p ?? 0), 0)).toBeCloseTo(1, 5);
    expect(r.segment!.endState.seed!.lastOfferDay).toBe(plan.endDay);
    c.chosen = 'A';
    const seg1 = r.segment!;
    // 2) 착공 구간
    const sp2 = planSeed(rec, seg1.endState, seg1, 'A', seg1.endDay, seg1.endDay + 2 * Y, false)!;
    expect(sp2.begin).toEqual({ n: 2, crew: 300, launchDay: Math.round(seg1.endDay + 10 * Y) });
    expect(sp2.offer).toBeUndefined();
    // 거절했으면 10년 동안 다시 나오지 않는다
    const sp2b = planSeed(rec, seg1.endState, seg1, 'B', seg1.endDay, seg1.endDay + 2 * Y, false)!;
    expect(sp2b.begin).toBeUndefined();
    expect(sp2b.blocked).toMatch(/10년/);
    // 착공을 상태에 적용
    const c2 = ctx0(rec, seg1.endState, seg1.endDay, seg1.endDay + 2 * Y);
    c2.plan.seed = sp2;
    const r2 = checkSegment(lines0(rec, c2.plan, seg1.endState), c2.ctx);
    const st2 = r2.segment!.endState;
    expect(st2.seed!.ships).toEqual([{ n: 2, crew: 300, startDay: seg1.endDay, launchDay: sp2.begin!.launchDay }]);
    // 3) 건조 중
    const sp3 = planSeed(rec, st2, r2.segment!, 'A', c2.plan.endDay, c2.plan.endDay + 2 * Y, false)!;
    expect(sp3.building!.year).toBe(3);
    expect(seedLine(rec, sp3)).toMatch(/건조 3년차/);
    // 4) 출항 구간
    const launchDay = sp2.begin!.launchDay;
    const st4 = structuredClone(st2);
    st4.population = { ...base.population };
    const sp4 = planSeed(rec, st4, undefined, undefined, launchDay - 300, launchDay + 300, false)!;
    expect(sp4.launch).toEqual({ n: 2, crew: 300, day: launchDay });
    const c4 = ctx0(rec, st4, launchDay - 300, launchDay + 300);
    c4.plan.seed = sp4;
    const r4 = checkSegment(lines0(rec, c4.plan, st4), c4.ctx);
    expect(r4.errors).toEqual([]);
    const end4 = r4.segment!.endState;
    expect(end4.vital.departed).toBe(300);
    expect(end4.seed!.ships[0].launchedCrew).toBe(300);
    expect(r4.segment!.events.some((e) => e.kind === '이정표' && /씨앗 2호 출항/.test(e.title))).toBe(true);
    expect(r4.ending).toBeUndefined();
    expect(r4.segment!.choice).toBeDefined();
    // 출항 뒤 20년 동안은 다음 착공 선택지가 없다
    const sp5 = planSeed(rec, end4, undefined, undefined, launchDay + 300, launchDay + 3 * Y, false)!;
    expect(sp5.blocked).toMatch(/20년/);
  });

  it('출항 인원은 연령 계산에서 성인 85%·아동 15%로 빠진다', () => {
    const rec = newRec();
    const c = new Cohorts(demoParams(rec));
    c.addAges(4000, 0, 20, 50);
    c.addAges(2000, 0, 0, 18);
    const base = structuredClone(rec.initialState);
    base.population = { adults: 4000, children: 2000, elderly: 0, dormant: 0 };
    base.vital = { birthsWomb: 0, birthsNatural: 0, thawed: 0, deaths: 0 };
    const r = stepSegment(c, base, { ...base.vital, departed: 300 }, 0, 0, 1, 0);
    expect(r.composition.adults + r.composition.children + r.composition.elderly).toBe(5700);
    expect(r.composition.children).toBe(2000 - 45);
  });

  it("'다음 씨앗' 결말은 받지 않는다", () => {
    const { rec, plan, ctx } = ctx0();
    const lines = lines0(rec, plan).filter((l) => l.type !== 'choice');
    lines.push({ type: 'ending', ending: '다음 씨앗', title: '두 번째 별', text: '떠났다.' });
    const r = checkSegment(lines, ctx);
    expect(r.ending).toBeUndefined();
    expect(r.errors.join()).toMatch(/choice 줄이 없다/);
    expect(r.choiceOnly).toBe(true);
  });

  it('프롬프트: 씨앗선 줄과 결말 목록', () => {
    const { rec, plan } = ctx0();
    plan.seed = planSeed(rec, rec.initialState, undefined, undefined, 0, 700, false);
    const p = buildPrompt(rec, rec.initialState, emptyLedger(), [], plan);
    expect(p.user).toMatch(/성간 개척선.*아직 불가/);
    expect(p.system[0]).not.toMatch(/"다음 씨앗"/);
    expect(p.system[0]).toMatch(/씨앗선이 출항해도 결말이 아니다/);
  });

  it('모의 AI 한 판: 오류 없이 이어지고 씨앗선 계획이 구간마다 붙는다', async () => {
    const rec = newRec();
    const s = new GameSession(rec, { provider: 'mock', plan: 'normal', keys: {}, modelOverride: {} });
    await s.start();
    for (let i = 0; i < 6; i++) await s.choose(null);
    expect(validateRecord(rec).filter((x) => x.level === 'error')).toEqual([]);
    expect(SEED.minCrew).toBe(200);
  });
});

describe('0.3.2: 화면 계산', () => {
  it('스웜 규모는 전력에 따라 이어서 는다(0.25자릿수 단위)', async () => {
    const { swarmSpec } = await import('../src/ui/three/structures');
    const s12 = swarmSpec(1e12);
    const s15 = swarmSpec(1e15);
    const s18 = swarmSpec(1e18);
    expect(s12.count).toBe(30);
    expect(s12.rings).toBe(2);
    expect(s15.count).toBeGreaterThan(400);
    expect(s18.count).toBeGreaterThan(s15.count);
    expect(s18.outer).toBeGreaterThan(s15.outer);
    expect(swarmSpec(1.05e15)).toEqual(s15);
    expect(swarmSpec(2e15).count).toBeGreaterThan(s15.count);
    expect(swarmSpec(0)).toEqual(s15);
  });

  it('공전 표시 주기: 가장 안쪽 행성 3배속 50초(0.3.3), 바깥은 궤도 반지름 비의 0.75제곱', async () => {
    const { displayPeriodDays, ORBIT_INNER_DAYS } = await import('../src/ui/three/system3d');
    expect(ORBIT_INNER_DAYS / (DAYS_PER_YEAR / 12)).toBeCloseTo(50, 5);
    expect(displayPeriodDays(0.12, 0.12)).toBeCloseTo(ORBIT_INNER_DAYS, 5);
    expect(displayPeriodDays(0.12 * 16, 0.12) / ORBIT_INNER_DAYS).toBeCloseTo(8, 5);
  });
});
