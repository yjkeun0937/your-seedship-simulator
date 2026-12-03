import { describe, expect, it } from 'vitest';
import { newKeironRecord } from '../src/engine/world';
import { GameSession } from '../src/engine/session';
import { validateRecord } from '../src/core/validate';
import { parseJsonLines } from '../src/engine/parse';
import { checkSegment, emptyLedger } from '../src/engine/check';
import { mockSegmentText } from '../src/engine/mock';
import { buildPrompt, type SegmentPlan } from '../src/engine/prompt';
import { thresholds } from '../src/engine/dice';
import { Timeline } from '../src/core/timeline';
import type { AiConfig } from '../src/ai/config';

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
    for (let i = 0; i < 12; i++) await s.choose('A');
    expect(validateRecord(rec).filter((x) => x.level === 'error')).toEqual([]);
    expect(rec.segments.some((x) => x.ai!.retries === 1)).toBe(true);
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
    expect(all).toMatch(/인공자궁 출생/);
    expect(all).toMatch(/양육 비율/);
    expect(all).toMatch(/소비 합이 생산/);
    expect(all).toMatch(/판정|성공|실패/);
    expect(all).toMatch(/nowhere/);
    const fixed = checkSegment(lines, ctx, true);
    expect(fixed.segment).not.toBeNull();
    expect(fixed.repairs.length).toBeGreaterThan(0);
    const tmp = { ...rec, segments: [{ ...fixed.segment!, choice: { ...fixed.segment!.choice!, chosen: 'A' } }] };
    expect(validateRecord(tmp).filter((x) => x.level === 'error')).toEqual([]);
  });

  it('facts의 작은 차이는 보간 기준점, 큰 차이는 오류', () => {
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
    expect(r2.errors.join()).toMatch(/크게 다르다/);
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
    expect(p.user).toMatch(/R1=0\.42/);
    expect(p.user).toMatch(/유력 0\.75/);
    expect(thresholds(50).반반).toBeLessThan(0.5);
  });
});

// ---------------------------------------------------------------- 인구 연령(0.2.1)
import { Cohorts, demoParams, migrateDemography } from '../src/core/demography';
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
