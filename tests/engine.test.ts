import { describe, expect, it } from 'vitest';
import badOutputs from './fixtures/bad-outputs.json';
import { newKeironRecord } from '../src/engine/world';
import { GameSession } from '../src/engine/session';
import { validateRecord } from '../src/core/validate';
import { parseJsonLines } from '../src/engine/parse';
import { checkSegment, emptyLedger } from '../src/engine/check';
import { mockSegmentText } from '../src/engine/mock';
import { buildPrompt, type SegmentPlan } from '../src/engine/prompt';
import { thresholds, rollDice } from '../src/engine/dice';
import { growthRef } from '../src/engine/growth';
import { previewSegment } from '../src/core/demography';
import { Timeline } from '../src/core/timeline';
import type { AiConfig } from '../src/ai/config';
import { AiError } from '../src/ai/providers';

const mockCfg = (plan: 'normal' | 'flaky'): AiConfig => ({ provider: 'mock', plan, keys: {}, modelOverride: {} });

function newRec(over: Partial<{ optionCount: '2' | '2-3'; pregenerate: boolean; autoDecide: 'prob' | 'ai' }> = {}) {
  return newKeironRecord({
    id: `t-${Math.random().toString(36).slice(2, 8)}`,
    optionCount: over.optionCount ?? '2-3',
    segmentYears: [1, 3],
    autoDecide: over.autoDecide ?? 'prob',
    pregenerate: over.pregenerate ?? false,
    ai: { provider: 'mock', plan: 'normal', model: 'mock-normal' },
  });
}

describe('엔진: 모의 AI로 한 판', () => {
  it('구간을 이어 붙여도 기록 검산에 오류가 없다', async () => {
    const rec = newRec();
    const s = new GameSession(rec, mockCfg('normal'));
    await s.start();
    for (let i = 0; i < 14; i++) await s.choose(i % 2 ? 'A' : null);
    expect(rec.segments.length).toBe(15);
    const errors = validateRecord(rec).filter((x) => x.level === 'error');
    expect(errors).toEqual([]);
    // 자동 결정 기록
    const autos = rec.segments.filter((x) => x.choice?.auto);
    expect(autos.length).toBeGreaterThan(0);
    expect(autos.every((x) => x.choice!.autoRule === 'prob' && typeof x.choice!.autoRoll === 'number')).toBe(true);
    // AI 추천안은 첫 자리
    expect(rec.segments.every((x) => !x.choice || (x.choice.options[0].id === 'A' && x.choice.recommended === 'A'))).toBe(true);
    // 사용량 기록
    expect(rec.usage!.calls).toBeGreaterThanOrEqual(15);
    expect(rec.segments.every((x) => x.ai && x.ai.tokens.output > 0)).toBe(true);
    // 대장
    expect(rec.segments[0].ledger!.people.some((p) => p.id === 'p-deungdae')).toBe(true);
    // 타임라인이 끝까지 계산된다
    const tl = new Timeline(rec);
    expect(tl.at(tl.endDay).awake).toBeGreaterThan(120);
  });

  it('AI 추천 자동 결정은 항상 A', async () => {
    const rec = newRec({ autoDecide: 'ai' });
    const s = new GameSession(rec, mockCfg('normal'));
    await s.start();
    for (let i = 0; i < 5; i++) await s.choose(null);
    expect(rec.segments.slice(0, 5).every((x) => x.choice!.chosen === 'A' && x.choice!.autoRule === 'ai')).toBe(true);
  });

  it('가끔 규칙을 어기는 모의 AI: 다시 요청해서 통과한다', async () => {
    const rec = newRec();
    const s = new GameSession(rec, mockCfg('flaky'));
    await s.start();
    for (let i = 0; i < 16; i++) await s.choose('A');
    expect(validateRecord(rec).filter((x) => x.level === 'error')).toEqual([]);
    expect(rec.segments.some((x) => x.ai!.retries === 1)).toBe(true);
    // 0.3: choice 줄만 빠뜨린 구간도 choice 줄만 다시 받아 붙인다(모든 구간에 선택지가 있다)
    expect(rec.segments.slice(0, -1).every((x) => x.choice && x.choice.options.length >= 2)).toBe(true);
  });

  it('선택지 2개 설정이면 선택안이 2개다', async () => {
    const rec = newRec({ optionCount: '2' });
    const s = new GameSession(rec, mockCfg('normal'));
    await s.start();
    for (let i = 0; i < 4; i++) await s.choose('B');
    expect(rec.segments.every((x) => !x.choice || x.choice.options.length === 2)).toBe(true);
  });

  it('미리 생성: 고른 분기를 쓰고 나머지 비용은 쓰이지 않은 분기로 센다', async () => {
    const rec = newRec({ pregenerate: true });
    const s = new GameSession(rec, mockCfg('normal'));
    await s.start();
    await new Promise((r) => setTimeout(r, 300)); // 분기 생성 대기
    await s.choose('B');
    expect(rec.segments.length).toBe(2);
    expect(rec.segments[0].choice!.chosen).toBe('B');
    expect(rec.usage!.calls).toBeGreaterThanOrEqual(3);
  });

  it('끝내기: 결말이 붙고 끝난 판이 된다', async () => {
    const rec = newRec();
    const s = new GameSession(rec, mockCfg('normal'));
    await s.start();
    s.finish();
    expect(rec.status).toBe('finished');
    expect(rec.ending?.type).toBe('중단');
    expect(rec.segments[0].choice).toBeUndefined();
    expect(validateRecord(rec).filter((x) => x.level === 'error')).toEqual([]);
  });
}, 60_000);

// ---------------------------------------------------------------- 검산 단위

function ctx0() {
  const rec = newRec();
  const plan: SegmentPlan = { index: 0, startDay: 0, endDay: 700, dice: [0.42, 0.91, 0.17, 0.66, 0.08, 0.73, 0.29, 0.55, 0.97, 0.31], optionCount: '2-3', lastSegment: false };
  plan.growth = growthRef(rec, rec.initialState, 0, 700);
  plan.demo = previewSegment(rec, 0, 0, 700);
  return { rec, plan, ctx: { rec, base: rec.initialState, baseLedger: emptyLedger(), plan, history: [] } };
}

describe('검산', () => {
  it('모의 AI의 정상 출력은 오류가 없다', () => {
    const { rec, plan, ctx } = ctx0();
    const text = mockSegmentText({ rec, base: rec.initialState, ledger: emptyLedger(), plan }, 1, false);
    const p = parseJsonLines(text);
    expect(p.errors).toEqual([]);
    const r = checkSegment(p.objects, ctx);
    expect(r.fatal).toEqual([]);
    expect(r.errors).toEqual([]);
    expect(r.segment!.choice!.options[0].id).toBe('A');
  });

  it('코드 블록과 여러 줄 객체도 읽는다', () => {
    const p = parseJsonLines('```json\n{"type":"event",\n "date":"2270-01-01"}\n{"type":"ledger","add":[],}\n```');
    expect(p.objects.length).toBe(2);
    expect(p.errors).toEqual([]);
  });

  it('규칙 위반을 찾고, repair 모드에서 고친다', () => {
    const { rec, plan, ctx } = ctx0();
    const lines = mockSegmentText({ rec, base: rec.initialState, ledger: emptyLedger(), plan }, 1, false)
      .split('\n')
      .map((l) => JSON.parse(l));
    const st = lines.find((l) => l.type === 'state');
    st.vital.birthsWomb = 9999; // 인공자궁 상한·양육 비율 위반
    st.sites[0].energyUseW = st.sites[0].energyProdW * 5; // 소비 > 생산
    const ev = lines.find((l) => l.type === 'event' && l.roll);
    ev.roll.result = ev.roll.result === '성공' ? '실패' : '성공'; // 판정 위반
    lines.unshift({ type: 'event', date: '2268-12-01', kind: '사건', title: '유령 기지', text: '없는 기지 이야기', sites: ['nowhere'] });
    const r = checkSegment(lines, ctx);
    const all = r.errors.join('\n');
    // 0.2.3a: 인공자궁 상한과 '소비 합 > 생산'은 코드가 첫 검산에서 고치고 다시 요청하지 않는다
    expect(r.repairs.join()).toMatch(/인공자궁 출산/);
    expect(r.repairs.join()).toMatch(/소비 합/);
    expect(all).not.toMatch(/소비 합이 생산/);
    // 0.3: 판정 결과를 반대로 적은 것도 코드가 고치고 경고만 남긴다
    expect(all).not.toMatch(/판정|성공|실패/);
    expect(r.repairs.join()).toMatch(/판정|성공|실패/);
    expect(r.warnings.join()).toMatch(/코드 판정은/);
    // 0.3.2: 없는 거점 참조는 화면용이라 빼고 다시 요청하지 않는다
    expect(all).not.toMatch(/nowhere/);
    expect(r.repairs.join()).toMatch(/nowhere/);
    const fixed = checkSegment(lines, ctx, true);
    expect(fixed.segment).not.toBeNull();
    expect(fixed.repairs.length).toBeGreaterThan(0);
    const tmp = { ...rec, segments: [{ ...fixed.segment!, choice: { ...fixed.segment!.choice!, chosen: 'A' } }] };
    expect(validateRecord(tmp).filter((x) => x.level === 'error')).toEqual([]);
  });

  it('facts의 작은 차이는 보간 기준점, 큰 차이는 범위로 잘라 기준점(0.3)', () => {
    const { rec, plan, ctx } = ctx0();
    const lines = mockSegmentText({ rec, base: rec.initialState, ledger: emptyLedger(), plan }, 1, false)
      .split('\n')
      .map((l) => JSON.parse(l));
    const e0 = rec.initialState.energyW;
    lines.splice(1, 0, { type: 'event', date: '2269-06-01', kind: '추세', title: '중간 점검', text: '전력을 쟀다.', facts: [{ path: 'energyW', value: Math.round(e0 * 1.05) }] });
    const r = checkSegment(lines, ctx);
    expect(r.errors).toEqual([]);
    expect(r.segment!.anchors?.length).toBe(1);
    lines[1].facts[0].value = e0 * 500;
    const r2 = checkSegment(lines, ctx);
    expect(r2.errors).toEqual([]);
    expect(r2.repairs.join()).toMatch(/잘라 기준점/);
    const an = r2.segment!.anchors!.find((a) => a.key === 'energyW')!;
    expect(an.value).toBeLessThanOrEqual(r2.segment!.endState.energyW + 1);
    // 거점 하나의 값이 크게 다르면 facts만 뺀다(다시 요청하지 않는다)
    lines[1].facts = [{ path: 'sites.chutter.industryT', value: 1e12 }];
    const r3 = checkSegment(lines, ctx);
    expect(r3.errors).toEqual([]);
    expect(r3.repairs.join()).toMatch(/facts를 뺐다/);
  });

  it('성인·아동 facts는 코드 계산 값이 우선이라 경고만 남긴다', () => {
    const { rec, plan, ctx } = ctx0();
    const lines = mockSegmentText({ rec, base: rec.initialState, ledger: emptyLedger(), plan }, 1, false)
      .split('\n')
      .map((l) => JSON.parse(l));
    lines.splice(1, 0, { type: 'event', date: '2269-06-01', kind: '추세', title: '중간 점검', text: '성인 수를 셌다.', facts: [{ path: 'population.adults', value: 5000 }] });
    const r = checkSegment(lines, ctx);
    expect(r.errors).toEqual([]);
    expect(r.warnings.join()).toMatch(/코드가 계산한 값/);
    expect(r.segment!.anchors).toBeUndefined();
  });

  it('프롬프트는 고정 → 판 → 구간 순서이고 주사위·성공 기준을 담는다', () => {
    const { rec, plan } = ctx0();
    const p = buildPrompt(rec, rec.initialState, emptyLedger(), [], plan);
    expect(p.system.length).toBe(2);
    expect(p.system[0]).toMatch(/우주 개척 연대기 생성기/);
    expect(p.system[1]).toMatch(/세계 설정/);
    // 0.3.2: 주사위 값은 주지 않고 범주별 성패만 준다(0.42는 반반까지 성공)
    expect(p.user).not.toMatch(/0\.42/);
    expect(p.user).toMatch(/R1: 거의확실·유력·반반 성공, 희박·기적 실패/);
    expect(thresholds(50).반반).toBeLessThan(0.5);
  });
});

// ---------------------------------------------------------------- 인구 연령(0.2.1)
import { Cohorts, demoParams, migrateDemography, ageBands } from '../src/core/demography';
import type { PlayRecord, Segment, Site } from '../src/core/types';

describe('인구 연령 계산', () => {
  const Y = 365.25;
  it('태어난 아이는 18년 뒤 성인이 된다', () => {
    const c = new Cohorts(demoParams(newRec()));
    c.addBirths(100, 10);
    expect(c.composition(17 * Y).children).toBeCloseTo(100, 5);
    expect(c.composition(19.2 * Y).adults).toBeCloseTo(100, 5);
  });

  it('해동 세대는 나이를 먹어 노년이 되고 노화로 죽는다', () => {
    const c = new Cohorts(demoParams(newRec()));
    c.addThawed(100, 0); // 25~45세
    expect(c.composition(10 * Y).elderly).toBe(0);
    const d30 = c.age(0, 30 * Y);
    const comp = c.composition(30 * Y); // 55~75세
    expect(comp.elderly).toBeGreaterThan(40);
    expect(comp.elderly).toBeLessThan(60);
    expect(d30).toBeGreaterThan(1);
    expect(d30).toBeLessThan(20);
    const d60 = c.age(30 * Y, 70 * Y); // 95~115세까지
    expect(c.total()).toBeLessThan(25);
    expect(d60).toBeGreaterThan(60);
  });

  it('0.2 기록(아동이 자라지 않음)을 열면 고쳐진다', () => {
    // 0.2의 Gemini 판처럼: 성인 492명 고정, 아동 = 누적 출생, 사망 0
    const rec = newRec() as PlayRecord;
    delete rec.popModel;
    const segs: Segment[] = [];
    let prev = rec.initialState;
    for (let i = 0; i < 30; i++) {
      const end = structuredClone(prev);
      const births = i < 2 ? 0 : 15;
      const thaw = Math.min(prev.population.dormant, 80);
      end.population.dormant -= thaw;
      end.vital.thawed += thaw;
      end.vital.birthsWomb += births;
      end.population.adults += thaw;
      end.population.children += births;
      end.sites[0].population = end.population.adults + end.population.children;
      end.sites[1].population = 0;
      segs.push({ index: i, startDay: Math.round(i * 2 * Y), endDay: Math.round((i + 1) * 2 * Y), events: [{ day: Math.round(i * 2 * Y), kind: '추세', title: 't', text: 't' }], endState: end, model: 'x', choice: { question: 'q', weight: '중요', options: [{ id: 'A', label: 'a', hint: '' }, { id: 'B', label: 'b', hint: '' }], chosen: 'A', auto: true } });
      prev = end;
    }
    rec.segments = segs;
    const before = structuredClone(segs[29].endState.population);
    expect(before.adults).toBe(493);
    expect(migrateDemography(rec)).toBe(true);
    expect(migrateDemography(rec)).toBe(false); // 한 번만
    const after = rec.segments[29].endState;
    expect(after.population.children).toBeLessThan(before.children - 100);
    // 60년 뒤: 해동 세대(도착 때 25~45세)는 노년이 되거나 세상을 떠났고, 성인은 개척지 태생이 채운다
    expect(after.population.adults).toBeGreaterThan(200);
    expect(after.population.elderly).toBeGreaterThan(100);
    expect(after.vital.deathsAging).toBeGreaterThan(0);
    expect(after.vital.deaths).toBe(after.vital.deathsAging);
    expect(validateRecord(rec).filter((x) => x.level === 'error')).toEqual([]);
  });

  it('모의 AI 70년: 아동이 성인이 되고 노년과 노화 사망이 생긴다', async () => {
    const rec = newRec();
    rec.settings.segmentYears = [3, 3];
    const s = new GameSession(rec, mockCfg('normal'));
    await s.start();
    for (let i = 0; i < 23; i++) await s.choose('A');
    const last = rec.segments[rec.segments.length - 1].endState;
    expect(rec.segments[rec.segments.length - 1].endDay / Y).toBeGreaterThan(65);
    const births = last.vital.birthsWomb + last.vital.birthsNatural;
    expect(last.population.children).toBeLessThan(births * 0.8);
    expect(last.population.elderly).toBeGreaterThan(0);
    expect(last.vital.deathsAging ?? 0).toBeGreaterThan(5);
    expect(validateRecord(rec).filter((x) => x.level === 'error')).toEqual([]);
    // 구간 지시에 인구 변화 예상이 들어간다
    const plan = s.planNext();
    expect(plan.demo).toBeDefined();
  }, 60_000);
});

// ---------------------------------------------------------------- 화살표(0.2.1)
import { deriveFlows } from '../src/core/flows';

describe('이동 흐름', () => {
  it('부족한 곳이 없어도 기록에 적힌 에너지·자원 경로는 그린다', () => {
    const rec = newRec();
    const site = (id: string, body: string, eP: number, eU: number, rP: number, rU: number): Site => ({ id, name: id, body, kind: '기지' as const, population: 1, drones: 0, energyProdW: eP, energyUseW: eU, resProdTpy: rP, resUseTpy: rU, indOutTpy: 0, indUseTpy: 0, industryT: 0 });
    const sites = [site('home', 'saeter', 100, 90, 50, 40), site('sun', 'bulssi', 1000, 100, 10, 5), site('bean', 'gravel', 10, 9, 80, 20)];
    sites[2].feature = 'geomkong';
    const fl = deriveFlows(rec, sites, [
      { from: 'sun', to: 'home', kind: '에너지', scale: 3 },
      { from: 'bean', to: 'home', kind: '자원', scale: 2 },
    ]);
    const e = fl.find((f) => f.kind === '에너지' && f.from === 'sun');
    const r = fl.find((f) => f.kind === '자원' && f.from === 'bean');
    expect(e?.recordedOnly).toBe(true);
    expect(e?.amount).toBeCloseTo(900);
    expect(r?.amount).toBeCloseTo(60);
  });
});

// ---------------------------------------------------------------- 0.2.2
describe('출력 읽기: 줄 단위 문법 실수', () => {
  it('Gemini 판에서 state 줄을 잃었던 두 출력을 읽는다', () => {
    const bad: string[] = badOutputs;
    for (const text of bad) {
      const p = parseJsonLines(text);
      expect(p.errors).toEqual([]);
      expect(p.objects.some((o) => o.type === 'state')).toBe(true);
      expect(p.fixed!.length).toBeGreaterThan(0);
    }
  });
});

describe('산업 성장 기준·자연 출생', () => {
  it('0.3: 설비가 기준보다 느리면 코드가 하한까지 키운다. effect 없는 실패는 면제하지 않는다', () => {
    const { rec, plan, ctx } = ctx0();
    const lines = mockSegmentText({ rec, base: rec.initialState, ledger: emptyLedger(), plan }, 1, false).split('\n').map((l) => JSON.parse(l));
    const st = lines.find((l) => l.type === 'state');
    for (const s of st.sites) s.industryT = (s.industryT / 100) * 1.2; // 0.2의 Gemini처럼 거의 안 늘린다
    const L = plan.growth!.minRatio;
    const r = checkSegment(lines, ctx);
    expect(r.errors).toEqual([]);
    expect(r.repairs.join()).toMatch(/산업 설비가 .*키웠다/);
    expect(r.segment!.endState.industryT).toBeGreaterThanOrEqual(rec.initialState.industryT * L * 0.99);
    // 산업과 무관한 실패(effect 없음, 손실 서술 없음)도 성장을 늦추지 못한다
    const ev = lines.find((l) => l.type === 'event' && l.roll);
    ev.title = '표결 교착';
    ev.text = '정착지 회의가 결론을 내지 못했다.';
    ev.roll = { category: '기적', die: 'R1', value: 0.42, result: '실패' };
    const r2 = checkSegment(lines, ctx);
    expect(r2.segment!.endState.industryT).toBeGreaterThanOrEqual(rec.initialState.industryT * L * 0.99);
    // 산업 중대 effect: 하한이 가장 느린 기대 × 0.5로 내려간다
    ev.roll.effect = { target: '산업', size: '중대' };
    const r3 = checkSegment(lines, ctx);
    expect(r3.segment!.events.find((e) => e.roll)!.roll!.effect).toEqual({ target: '산업', size: '중대' });
    expect(r3.segment!.endState.industryT).toBeCloseTo(rec.initialState.industryT * L * 0.5, -1);
  });

  it('0.3: 실패 effect의 손실이 수치에 없으면 코드가 줄인다(치명)', () => {
    const { rec, plan, ctx } = ctx0();
    const lines = mockSegmentText({ rec, base: rec.initialState, ledger: emptyLedger(), plan }, 1, false).split('\n').map((l) => JSON.parse(l));
    const st = lines.find((l) => l.type === 'state');
    const H = plan.growth!.industryT[1] / rec.initialState.industryT;
    for (const s of st.sites) s.industryT *= 3; // 손실이 있었다면서 빠르게 늘렸다
    const ev = lines.find((l) => l.type === 'event' && l.roll);
    ev.roll = { category: '기적', die: 'R1', value: 0.42, result: '실패', effect: { target: '산업', size: '치명' } };
    const r = checkSegment(lines, ctx);
    expect(r.errors).toEqual([]);
    expect(r.segment!.endState.industryT).toBeLessThanOrEqual(rec.initialState.industryT * H * 0.5 * 1.01);
  });

  it('0.3: 인구 effect는 사망을 크기별 비율 이상으로, effect 없는 손실 문장은 짐작한다', () => {
    const { rec, plan, ctx } = ctx0();
    const lines = mockSegmentText({ rec, base: rec.initialState, ledger: emptyLedger(), plan }, 1, false).split('\n').map((l) => JSON.parse(l));
    lines.find((l) => l.type === 'state').vital.deaths = 0;
    const ev = lines.find((l) => l.type === 'event' && l.roll);
    ev.roll = { category: '기적', die: 'R1', value: 0.42, result: '실패', effect: { target: '인구', size: '중대' } };
    const r = checkSegment(lines, ctx);
    const d = r.segment!.endState.vital.deaths - (r.segment!.endState.vital.deathsAging ?? 0) - (r.segment!.endState.vital.deathsFamine ?? 0);
    expect(d).toBeGreaterThanOrEqual(Math.ceil(120 * 0.02));
    expect(r.repairs.join()).toMatch(/인구 손실\(중대\)/);
    // effect가 없지만 손실 문장: 짐작
    ev.roll = { category: '기적', die: 'R1', value: 0.42, result: '실패' };
    ev.title = '정련 설비 폭발';
    ev.text = '정련 공장에서 폭발이 일어나 설비 일부를 잃었다.';
    const r2 = checkSegment(lines, ctx);
    expect(r2.repairs.join()).toMatch(/짐작했다/);
    expect(r2.segment!.events.find((e) => e.roll)!.roll!.effect).toEqual({ target: '산업', size: '경미' });
  });

  it('0.3: 거점 effect는 그 거점의 설비를 줄인다', () => {
    const { rec, plan, ctx } = ctx0();
    const lines = mockSegmentText({ rec, base: rec.initialState, ledger: emptyLedger(), plan }, 1, false).split('\n').map((l) => JSON.parse(l));
    const st = lines.find((l) => l.type === 'state');
    const ms = st.sites.find((x: { id: string }) => x.id === 'mothership');
    const H = plan.growth!.industryT[1] / rec.initialState.industryT;
    ms.industryT = rec.initialState.sites[1].industryT * H * 2;
    const ev = lines.find((l) => l.type === 'event' && l.roll);
    ev.roll = { category: '기적', die: 'R1', value: 0.42, result: '실패', effect: { target: '거점', size: '치명', site: 'mothership' } };
    const r = checkSegment(lines, ctx);
    const m = r.segment!.endState.sites.find((x) => x.id === 'mothership')!;
    expect(m.industryT).toBeLessThanOrEqual(rec.initialState.sites[1].industryT * H * 0.5 * 1.01);
  });

  it('지표 전력이 폐열 상한을 넘으면 규칙 위반', () => {
    const { rec, plan, ctx } = ctx0();
    const lines = mockSegmentText({ rec, base: rec.initialState, ledger: emptyLedger(), plan }, 1, false).split('\n').map((l) => JSON.parse(l));
    const st = lines.find((l) => l.type === 'state');
    st.sites[0].energyProdW = 5e14;
    expect(checkSegment(lines, ctx).errors.join()).toMatch(/폐열 상한/);
  });

  it('자연 출생이 기준의 절반보다 적으면 코드가 맞춘다', () => {
    const { rec, plan, ctx } = ctx0();
    const lines = mockSegmentText({ rec, base: rec.initialState, ledger: emptyLedger(), plan }, 1, false).split('\n').map((l) => JSON.parse(l));
    lines.find((l) => l.type === 'state').vital.birthsNatural = 0;
    const r = checkSegment(lines, ctx);
    const ref = plan.demo!.naturalBirths;
    expect(ref).toBeGreaterThan(2);
    expect(r.segment!.endState.vital.birthsNatural).toBe(Math.floor(ref * 0.5));
    expect(r.repairs.join()).toMatch(/자연 출생/); // 0.3: 경고가 아니라 코드 보정
  });

  it('구간 지시에 산업 성장 기준과 출생 기준이 들어간다', () => {
    const { rec, plan } = ctx0();
    const p = buildPrompt(rec, rec.initialState, emptyLedger(), [], plan);
    expect(p.user).toMatch(/산업 성장 기준/);
    expect(p.user).toMatch(/자연 출생 약 \d+명/);
  });

  it('모의 AI 40년: 전력이 연대기 규모(1e15 W 이상)로 크고 성인이 늘어난다', async () => {
    const rec = newRec();
    const s = new GameSession(rec, mockCfg('normal'));
    await s.start();
    while (rec.segments[rec.segments.length - 1].endDay < 40 * 365.25) await s.choose('A');
    const segs = rec.segments;
    const last = segs[segs.length - 1].endState;
    expect(last.energyW).toBeGreaterThan(1e15);
    expect(last.vital.birthsNatural).toBeGreaterThan(100);
    const at20 = segs.find((x) => x.endDay > 20 * 365.25)!.endState.population.adults;
    expect(last.population.adults).toBeGreaterThan(at20);
    expect(validateRecord(rec).filter((x) => x.level === 'error')).toEqual([]);
  }, 60_000);
});

describe('구간 생성 실패 자동 재시도', () => {
  class Flaky extends GameSession {
    fails = 0;
    constructor(rec: PlayRecord, private failTimes: number) {
      super(rec, mockCfg('normal'));
    }
    override async generate(...a: Parameters<GameSession['generate']>) {
      if (this.fails < this.failTimes) {
        this.fails++;
        throw new AiError('server', 'This model is currently experiencing high demand');
      }
      return super.generate(...a);
    }
  }
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it('두 번 실패해도 자동으로 다시 시도해 구간을 붙인다', async () => {
    GameSession.autoRetryMs = 20;
    const s = new Flaky(newRec(), 2);
    await s.start();
    expect(s.status.kind).toBe('error');
    await wait(150);
    expect(s.rec.segments.length).toBe(1);
    expect(s.fails).toBe(2);
  });

  it('세 번 연속 실패하면 멈추고 사용자를 기다린다', async () => {
    GameSession.autoRetryMs = 20;
    const s = new Flaky(newRec(), 5);
    await s.start();
    await wait(200);
    expect(s.fails).toBe(3);
    expect(s.status.kind).toBe('error');
    expect(s.status.kind === 'error' && s.status.autoRetryAt).toBeFalsy();
    expect(s.status.kind === 'error' && s.status.failCount).toBe(3);
    // 사용자가 다시 시도하면 다시 자동 재시도가 시작된다
    s.retry();
    await wait(200);
    expect(s.rec.segments.length).toBe(1);
    GameSession.autoRetryMs = 10_000;
  });
});

describe('연령 구조', () => {
  it('연령대 합이 그날 인구와 같고, 시간이 지나면 위 연령대로 옮겨 간다', async () => {
    const rec = newRec();
    const s = new GameSession(rec, mockCfg('normal'));
    await s.start();
    while (rec.segments[rec.segments.length - 1].endDay < 30 * 365.25) await s.choose('A');
    const tl = new Timeline(rec);
    const day = 25 * 365.25;
    const p = tl.at(day).population;
    const bands = ageBands(rec, day, p);
    const total = bands.reduce((a, b) => a + b.n, 0);
    expect(total).toBeCloseTo(p.adults + p.children + p.elderly, 0);
    expect(bands.find((b) => b.label === '18~29세')!.n).toBeGreaterThan(0); // 개척지 태생 첫 세대
    const early = ageBands(rec, 1 * 365.25);
    expect(early.find((b) => b.label === '18~29세')!.n).toBeGreaterThan(0); // 해동자 25~29세
    expect(early.find((b) => b.label === '65~79세')!.n).toBe(0);
  }, 60_000);
});

import { plainNumbers, powersIn, hasReachWord, koNumber } from '../src/core/numtext';
import { DEFAULT_GROWTH, growthParams } from '../src/engine/growth';

describe('0.2.3: 수치 표기', () => {
  it('과학 표기를 일반 표기로 바꾼다', () => {
    expect(plainNumbers('전력이 1.6e13 W에 달했다')).toBe('전력이 16 TW에 달했다');
    expect(plainNumbers('설비 2.4E+8 t')).toBe('설비 2.4억 t');
    expect(plainNumbers('5.5×10^16 W')).toBe('55 PW');
    expect(plainNumbers('3 x 10^12명')).toBe('3조명');
    expect(plainNumbers('1.2×10¹⁴ W')).toBe('120 TW');
    expect(plainNumbers('3.0e-4 정도')).toBe('0.0003 정도');
    expect(plainNumbers('2850명과 0.3 비율, 2269-06-01, ver 1e')).toBe('2850명과 0.3 비율, 2269-06-01, ver 1e');
    expect(koNumber(5.5e16)).toBe('5.5경');
  });
  it('전력 값을 읽고 도달 낱말을 알아본다', () => {
    expect(powersIn('총 전력이 16 TW, 발전소 1.5e9 W')).toEqual([1.6e13, 1.5e9]);
    expect(hasReachWord('에너지 생산이 1 PW에 도달했다')).toBe(true);
    expect(hasReachWord('에너지 생산이 늘었다')).toBe(false);
  });
  it('검산이 사건 문장의 과학 표기를 고쳐 저장한다', () => {
    const { rec, plan, ctx } = ctx0();
    const lines = mockSegmentText({ rec, base: rec.initialState, ledger: emptyLedger(), plan }, 1, false).split('\n').map((l) => JSON.parse(l));
    lines.splice(1, 0, { type: 'event', date: '2269-06-01', kind: '추세', title: '1e6 t', text: '설비가 2.4e8 t이 되었다.', facts: [] });
    const r = checkSegment(lines, ctx);
    expect(r.segment!.events.find((e) => e.text.includes('설비가'))!.text).toBe('설비가 2.4억 t이 되었다.');
  });
});

describe('0.2.3: 선택안 수는 코드가 정한다', () => {
  it("'2~3개' 설정에서 3개 구간이 절반쯤 나온다", async () => {
    const rec = newRec({ optionCount: '2-3', autoDecide: 'ai' });
    const s = new GameSession(rec, mockCfg('normal'));
    await s.start();
    for (let i = 0; i < 24; i++) if (!rec.ending) await s.choose('A');
    const ns = rec.segments.filter((x) => x.choice).map((x) => x.choice!.options.length);
    expect(ns.every((n) => n === 2 || n === 3)).toBe(true);
    // 비율은 계획(코드가 정한 수)으로 본다. 모의 AI의 질문 일부는 선택안이 2개뿐이라 출력으로 세면 흔들린다
    const plans = Array.from({ length: 400 }, () => s.planNext().optionN);
    const three = plans.filter((n) => n === 3).length;
    expect(three).toBeGreaterThan(400 * 0.4);
    expect(three).toBeLessThan(400 * 0.6);
  }, 60_000);
  it('3개로 지시했는데 4개를 쓰면 줄이고, 2개만 쓰면 경고만 남긴다', () => {
    const { plan, ctx } = ctx0();
    plan.optionN = 3;
    const mk = (n: number) => ({ type: 'choice', weight: '중요', question: 'q?', options: 'ABCD'.slice(0, n).split('').map((id, i) => ({ id, label: `안${i}`, hint: 'h', p: 1 / n })) });
    const base = mockSegmentText({ rec: ctx.rec, base: ctx.base, ledger: emptyLedger(), plan }, 1, false).split('\n').map((l) => JSON.parse(l)).filter((o) => o.type !== 'choice');
    const r4 = checkSegment([...base, mk(4)], ctx, false);
    expect(r4.errors).toEqual([]); // 0.3: 많이 쓴 것은 코드가 줄인다
    expect(r4.segment!.choice!.options.length).toBe(3);
    const r0 = checkSegment(base, ctx, false);
    expect(r0.choiceOnly).toBe(true); // choice 줄이 없으면 choice 줄만 다시 요청한다
    const r2 = checkSegment([...base, mk(2)], ctx, false);
    expect(r2.errors).toEqual([]);
    expect(r2.warnings.join()).toMatch(/3개로 지시했는데 2개/);
  });
});

describe('0.2.3: 도달 사건의 날짜', () => {
  it('문장의 전력 값이 구간 끝에서야 그 값이 되면 그날의 전력이 되도록 기준점을 둔다', () => {
    const { rec, plan, ctx } = ctx0();
    const lines = mockSegmentText({ rec, base: rec.initialState, ledger: emptyLedger(), plan }, 1, false).split('\n').map((l) => JSON.parse(l));
    const st = lines.find((o) => o.type === 'state');
    void st;
    const first = checkSegment(lines, ctx);
    const endE = first.segment!.endState.energyW;
    const mid = Math.round(endE * 0.8);
    const txt = `총 전력이 ${(mid / 1e6).toFixed(0)}e6 W에 도달했다.`;
    lines.splice(1, 0, { type: 'event', date: '2269-06-01', kind: '이정표', title: '전력 이정표', text: txt, facts: [] });
    const r = checkSegment(lines, ctx);
    const an = r.segment!.anchors?.filter((a) => a.key === 'energyW') ?? [];
    expect(an.length).toBe(1);
    expect(r.repairs.join()).toMatch(/기준점을 두었다/);
    const tl = new Timeline({ ...rec, segments: [r.segment!] });
    const ev = r.segment!.events.find((e) => e.title === '전력 이정표')!;
    expect(Math.abs(tl.at(ev.day).energyW - mid) / mid).toBeLessThan(0.06);
  });
});

describe('0.2.3: 도달 사건의 날짜 옮기기', () => {
  it('코드가 계산하는 인구 값에 닿는 날이 구간 중간이면 사건을 그날로 옮긴다', () => {
    const { rec, plan, ctx } = ctx0();
    const lines = mockSegmentText({ rec, base: rec.initialState, ledger: emptyLedger(), plan }, 1, false).split('\n').map((l) => JSON.parse(l));
    const first = checkSegment(lines, ctx);
    const tl0 = new Timeline({ ...rec, segments: [first.segment!] });
    const a0 = tl0.at(0).awake;
    const a1 = tl0.at(plan.endDay - 0.01).awake;
    const target = Math.round(a0 + (a1 - a0) * 0.6);
    lines.splice(1, 0, { type: 'event', date: '2269-01-15', kind: '이정표', title: '인구 이정표', text: `깨어 있는 인구가 ${target}명에 도달했다.`, facts: [{ path: 'population.awake', value: target }] });
    const r = checkSegment(lines, ctx);
    expect(r.repairs.join()).toMatch(/사건 날짜를 옮겼다/);
    const ev = r.segment!.events.find((e) => e.title === '인구 이정표')!;
    const tl = new Timeline({ ...rec, segments: [r.segment!] });
    expect(Math.abs(tl.at(ev.day).awake - target)).toBeLessThanOrEqual(Math.max(3, target * 0.03));
    expect(ev.day).toBeGreaterThan(30);
  });
});

describe('0.2.3: 성장 속도는 세계 설정에서 온다', () => {
  it('기본값은 연대기 값이고 world.derived.growth가 덮어쓴다', () => {
    const rec = newRec();
    expect(growthParams(rec)).toEqual(DEFAULT_GROWTH);
    const slow = growthRef(rec, rec.initialState, 800, 1300);
    rec.world!.derived.growth = { ...DEFAULT_GROWTH, planet: [340, 500] };
    const slower = growthRef(rec, rec.initialState, 800, 1300);
    expect(slower.doubling).toEqual([340, 500]);
    expect(slower.industryT[1]).toBeLessThan(slow.industryT[1]);
  });
});

describe('0.2.3a: 로그 25구간에서 찾은 재요청 원인', () => {
  it('주사위는 성공 기준과 같은 값이 나오지 않는다', () => {
    const th = Object.values(thresholds(0));
    const rnd = () => 0.75; // 항상 기준 0.75
    const d = rollDice(10, rnd, th);
    expect(d.every((v) => !th.includes(v))).toBe(true);
    expect(d[0]).toBe(0.74);
  });
  it('알 수 없는 사건 종류는 다시 요청하지 않고 고친다', () => {
    const { rec, plan, ctx } = ctx0();
    const lines = mockSegmentText({ rec, base: rec.initialState, ledger: emptyLedger(), plan }, 1, false).split('\n').map((l) => JSON.parse(l));
    lines.splice(1, 0, { type: 'event', date: '2269-06-01', kind: '탄생·사궁과 보건 관리', title: '인공자궁 및 자연 출생', text: '새 아이들이 태어났다.', facts: [] });
    const r = checkSegment(lines, ctx);
    expect(r.errors).toEqual([]);
    expect(r.segment!.events.find((e) => e.title === '인공자궁 및 자연 출생')!.kind).toBe('탄생·사망');
  });
  it('0.3: 설비가 절반 아래로 줄면(자릿수 실수) effect가 없는 한 하한까지 되돌리고, 치명 effect면 허용', () => {
    const { rec, plan, ctx } = ctx0();
    const lines = mockSegmentText({ rec, base: rec.initialState, ledger: emptyLedger(), plan }, 1, false).split('\n').map((l) => JSON.parse(l));
    const st = lines.find((l) => l.type === 'state');
    const tot = st.sites.reduce((a: number, x: { industryT: number }) => a + x.industryT, 0);
    for (const x of st.sites) x.industryT = (x.industryT / tot) * rec.initialState.industryT * 0.2; // 자릿수 실수
    const r = checkSegment(lines, ctx);
    expect(r.errors).toEqual([]);
    expect(r.segment!.endState.industryT).toBeGreaterThanOrEqual(rec.initialState.industryT * plan.growth!.minRatio * 0.99);
    const ev = lines.find((l) => l.type === 'event' && l.roll);
    ev.roll = { category: '기적', die: 'R1', value: 0.42, result: '실패', effect: { target: '산업', size: '치명' } };
    const r2 = checkSegment(lines, ctx);
    // 부트스트랩 2년의 기대 성장(가장 느린 값 L배)에서 최대 90%를 잃을 수 있다
    expect(r2.segment!.endState.industryT).toBeCloseTo(rec.initialState.industryT * plan.growth!.minRatio * 0.1, -1);
  });
});

describe('0.3: 식량 자급률', () => {
  it('케이론 시작 조건: 비축 2년분과 수경 농장', () => {
    const rec = newRec();
    expect(rec.initialState.foodStockT).toBe(Math.round(493 * 0.45 * 2));
    expect(rec.initialState.foodProdTpy).toBe(60);
    expect(rec.world!.derived.food!.perCapitaTpy).toBe(0.45);
  });

  it('비축이 바닥나고 생산이 없으면 영양 부족 사망·자연 출생 감소·사기 상한', () => {
    const { rec, plan, ctx } = ctx0();
    const base = structuredClone(rec.initialState);
    base.foodStockT = 0;
    base.foodProdTpy = 0;
    for (const x of base.sites) x.foodProdTpy = 0;
    const c = { ...ctx, base };
    const lines = mockSegmentText({ rec, base, ledger: emptyLedger(), plan }, 1, false).split('\n').map((l) => JSON.parse(l));
    const st = lines.find((l) => l.type === 'state');
    for (const x of st.sites) x.foodProdTpy = 0;
    st.society.morale = 0.9;
    const r = checkSegment(lines, c);
    expect(r.errors).toEqual([]);
    const seg = r.segment!;
    expect(seg.food!.shortage).toBe(1);
    expect(seg.food!.famineDeaths).toBeGreaterThan(0);
    expect(seg.endState.vital.deathsFamine).toBe(seg.food!.famineDeaths);
    expect(seg.endState.vital.birthsNatural).toBe(0); // 기준 × (1 − 1) = 0
    expect(seg.endState.society.morale).toBeLessThanOrEqual(base.society.morale - 0.3 + 1e-9);
    expect(seg.endState.foodStockT).toBe(0);
    expect(r.repairs.join()).toMatch(/영양 부족 사망/);
  });

  it('식량 effect는 수확을 잃게 하고, 비축은 한도를 넘지 않는다', () => {
    const { rec, plan, ctx } = ctx0();
    const lines = mockSegmentText({ rec, base: rec.initialState, ledger: emptyLedger(), plan }, 1, false).split('\n').map((l) => JSON.parse(l));
    const ev = lines.find((l) => l.type === 'event' && l.roll);
    ev.roll = { category: '기적', die: 'R1', value: 0.42, result: '실패', effect: { target: '식량', size: '치명' } };
    const r = checkSegment(lines, ctx);
    expect(r.segment!.food!.lostT).toBeGreaterThan(0);
    const st = lines.find((l) => l.type === 'state');
    for (const x of st.sites) x.foodProdTpy = 1e5; // 넘치는 생산
    ev.roll = { category: '기적', die: 'R1', value: 0.42, result: '실패' };
    ev.title = '회의 결렬';
    ev.text = '결론이 나지 않았다.';
    const r2 = checkSegment(lines, ctx);
    const awake = r2.segment!.endState.population.adults + r2.segment!.endState.population.children + r2.segment!.endState.population.elderly;
    expect(r2.segment!.endState.foodStockT!).toBeLessThanOrEqual(Math.max(awake * 0.45 * 3, rec.initialState.foodStockT!) + 1);
  });

  it('모의 AI 40년: 비축이 바닥나지 않고 타임라인·프롬프트에 식량이 있다', async () => {
    const rec = newRec();
    const s = new GameSession(rec, mockCfg('normal'));
    await s.start();
    while (rec.segments[rec.segments.length - 1].endDay < 40 * 365.25) await s.choose('A');
    expect(rec.segments.every((x) => x.food && x.food.shortage === 0)).toBe(true);
    expect(rec.segments.every((x) => typeof x.endState.foodStockT === 'number' && (x.endState.vital.deathsFamine ?? 0) === 0)).toBe(true);
    const tl = new Timeline(rec);
    const f = tl.at(tl.endDay).food!;
    expect(f.ratio).toBeGreaterThan(0.9);
    expect(f.demandTpy).toBeCloseTo(tl.at(tl.endDay).awake * 0.45, 0);
    const plan = s.planNext();
    expect(plan.food).toMatch(/식량\(코드 계산\)/);
    const p = buildPrompt(rec, rec.segments[rec.segments.length - 1].endState, emptyLedger(), rec.segments, plan);
    expect(p.user).toMatch(/식량\(코드 계산\)/);
    expect(p.user).toMatch(/"food":\{"demandTpy"/);
    expect(p.system[0]).toMatch(/foodProdTpy/);
    expect(p.system[0]).toMatch(/"effect":\{"target"/);
  }, 60_000);

  it('영양 부족 사망은 연령 계산에서 아동·노년 가중으로 빠지고, 다시 계산해도 같다', () => {
    const { rec, plan, ctx } = ctx0();
    const base = structuredClone(rec.initialState);
    base.foodStockT = 0;
    const lines = mockSegmentText({ rec, base, ledger: emptyLedger(), plan }, 1, false).split('\n').map((l) => JSON.parse(l));
    for (const x of lines.find((l) => l.type === 'state').sites) x.foodProdTpy = 0;
    const r = checkSegment(lines, { ...ctx, base });
    const seg = r.segment!;
    seg.choice!.chosen = 'A';
    const rec2 = { ...rec, initialState: base, segments: [seg] };
    expect(validateRecord(rec2).filter((x) => x.level === 'error')).toEqual([]);
    // 다음 구간 시작 묶음(다시 계산)의 인구가 기록과 같다
    const pv = previewSegment(rec2, 1, seg.endDay, seg.endDay + 10);
    expect(pv).toBeTruthy();
    const tl = new Timeline(rec2);
    expect(tl.at(seg.endDay).awake).toBe(seg.endState.population.adults + seg.endState.population.children + seg.endState.population.elderly);
  });
});

describe('0.3: 숫자만의 문제는 코드가 고친다', () => {
  it('누적값 감소·주사위 값 오독·양육 비율 초과·전력 비율·탄생·사망 반복', () => {
    const { rec, plan, ctx } = ctx0();
    const lines = mockSegmentText({ rec, base: rec.initialState, ledger: emptyLedger(), plan }, 1, false).split('\n').map((l) => JSON.parse(l));
    const st = lines.find((l) => l.type === 'state');
    st.vital.thawed = 100; // 120 → 100
    delete st.vital.birthsNatural;
    const ev = lines.find((l) => l.type === 'event' && l.roll);
    ev.roll.value = 0.81; // R1은 0.42
    st.sites[0].energyProdW = st.sites[0].industryT * 9700; // 9.7 kW/t
    st.vital.birthsNatural = 0;
    st.vital.birthsWomb = 30;
    const r = checkSegment(lines, ctx);
    expect(r.errors).toEqual([]);
    const all = r.repairs.join('\n');
    expect(all).toMatch(/vital\.thawed/);
    expect(all).toMatch(/R1 값 0\.81을 코드 값 0\.42로/);
    expect(all).toMatch(/kW 상한/);
    const e = r.segment!.endState;
    expect(e.vital.thawed).toBeGreaterThanOrEqual(120);
    const ss = e.sites.filter((x) => x.kind !== '다이슨 스웜');
    expect(ss.reduce((a, x) => a + x.energyProdW, 0) / ss.reduce((a, x) => a + x.industryT, 0)).toBeLessThanOrEqual(3000 * 1.03);
    // 양육 비율: 인공자궁 출생을 크게 늘려도 첫 검산에서 코드가 줄인다
    st.vital.birthsWomb = 900;
    rec.world!.ship.wombs = 2000;
    const r2 = checkSegment(lines, ctx);
    expect(r2.errors).toEqual([]);
    const p = r2.segment!.endState.population;
    expect(p.children).toBeLessThanOrEqual(2 * (p.adults + p.elderly) + 1);
    expect(r2.repairs.join()).toMatch(/양육 비율/);
    // 탄생·사망 반복: 앞 구간과 같은 제목이면 추세로
    const prevSeg = { ...r.segment!, choice: { ...r.segment!.choice!, chosen: 'A' } };
    prevSeg.events = [...prevSeg.events, { day: 10, kind: '탄생·사망', title: '인공자궁 출생과 노화 사망', text: 'x' }];
    lines.splice(1, 0, { type: 'event', date: '2269-06-01', kind: '탄생·사망', title: '인공자궁 출생과 노화 사망', text: '아이들이 태어났다.', roll: null });
    const r3 = checkSegment(lines, { ...ctx, history: [prevSeg] });
    expect(r3.segment!.events.find((x) => x.title === '인공자궁 출생과 노화 사망')!.kind).toBe('추세');
  });

  it("사건 종류 '판정'은 '사건'으로 읽는다", () => {
    const { rec, plan, ctx } = ctx0();
    const lines = mockSegmentText({ rec, base: rec.initialState, ledger: emptyLedger(), plan }, 1, false).split('\n').map((l) => JSON.parse(l));
    lines.find((l) => l.type === 'event').kind = '판정';
    const r = checkSegment(lines, ctx);
    expect(r.errors).toEqual([]);
    expect(r.repairs.join()).not.toMatch(/종류 "판정"/);
  });

  it('choice 줄만 다시 요청하면 모의 AI는 choice 줄만 낸다', () => {
    const { rec, plan } = ctx0();
    const t = mockSegmentText({ rec, base: rec.initialState, ledger: emptyLedger(), plan }, 1, false, true);
    const objs = parseJsonLines(t).objects;
    expect(objs.length).toBe(1);
    expect(objs[0].type).toBe('choice');
  });
});

describe('0.3.1: 0.3 판 로그에서 나온 작은 문제', () => {
  it('연도 오타, vital facts, totals 경로, 탄생·사망 짐작 제외, 식량 2배 상한', () => {
    const { rec, plan, ctx } = ctx0();
    const lines = mockSegmentText({ rec, base: rec.initialState, ledger: emptyLedger(), plan }, 1, false).split('\n').map((l) => JSON.parse(l));
    const ev = lines.find((l) => l.type === 'event' && l.roll);
    // 2269-06-01이 구간 안인데 2369로 적었다
    lines.splice(1, 0, { type: 'event', date: '2369-06-01', kind: '추세', title: '연도 오타', text: '전력을 쟀다.', facts: [{ path: 'totals.energyW', value: rec.initialState.energyW * 1.05 }, { path: 'vital.birthsWomb', value: 9999 }] });
    lines.splice(2, 0, { type: 'event', date: '2269-07-01', kind: '탄생·사망', title: '출생과 노화 사망', text: '아이들이 태어나고 노인 둘이 숨졌다.', roll: { category: '기적', die: 'R1', value: 0.42, result: '실패' } });
    for (const x of lines.find((l) => l.type === 'state').sites) x.foodProdTpy = 5000;
    void ev;
    const r = checkSegment(lines, ctx);
    expect(r.errors).toEqual([]);
    const all = r.repairs.join('\n');
    expect(all).toMatch(/연도가 구간 밖/);
    expect(r.warnings.join()).toMatch(/vital\.birthsWomb=9999/);
    expect(r.warnings.join()).not.toMatch(/facts 경로를 모른다/);
    expect(all).not.toMatch(/출생과 노화 사망.*짐작/);
    expect(all).toMatch(/수요의 2배를 넘어/);
    const e = r.segment!.endState;
    const awake = e.population.adults + e.population.children + e.population.elderly;
    expect(e.foodProdTpy!).toBeLessThanOrEqual(Math.max(60, awake * 0.45 * 2) * 1.02);
  });
});
