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
    st.population.children = 9999; // 양육 비율·보존 위반
    st.sites[0].energyUseW = st.sites[0].energyProdW * 5; // 소비 > 생산
    const ev = lines.find((l) => l.type === 'event' && l.roll);
    ev.roll.result = ev.roll.result === '성공' ? '실패' : '성공'; // 판정 위반
    lines.unshift({ type: 'event', date: '2268-12-01', kind: '사건', title: '유령 기지', text: '없는 기지 이야기', sites: ['nowhere'] });
    const r = checkSegment(lines, ctx);
    const all = r.errors.join('\n');
    expect(all).toMatch(/양육 비율/);
    expect(all).toMatch(/인구 보존/);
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
    const st = lines.find((l) => l.type === 'state');
    const endAdults = st.population.adults;
    lines.splice(1, 0, { type: 'event', date: '2269-06-01', kind: '추세', title: '중간 점검', text: '성인 수를 셌다.', facts: [{ path: 'population.adults', value: Math.round(endAdults * 0.9) }] });
    const r = checkSegment(lines, ctx);
    expect(r.errors).toEqual([]);
    expect(r.segment!.anchors?.length).toBe(1);
    lines[1].facts[0].value = endAdults * 50;
    const r2 = checkSegment(lines, ctx);
    expect(r2.errors.join()).toMatch(/크게 다르다/);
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
