// v0.12: 시뮬레이터 멈춤·재개, AI 입력 묶음, 출력 검산·재요청·코드 문장, 진행 세션, 기록 v4
import { describe, expect, it } from 'vitest';
import { advance, commitChoice, initState, runSim, stepMonth } from '../src/sim/sim';
import { pendingChoice } from '../src/sim/story/engine';
import type { MonthSummary } from '../src/sim/types';
import { buildPacket, threadsOf } from '../src/narrate/brief';
import { blockA, buildRequest, codeNarration, mockText, parseNarration } from '../src/narrate/prompt';
import { flakyMock, narrate, SERVER_WAIT_MS } from '../src/narrate/narrator';
import { AiError } from '../src/ai/providers';
import { isBig } from '../src/narrate/brief';
import { STOCK_PHRASES, readRef } from '../src/narrate/prompt';
import { AGENDAS } from '../src/sim/story/engine';
import { PlaySession } from '../src/narrate/session';
import { adoptEngine, checkRecord, coreState, newRecord, stateAt, type PlayRecordV4 } from '../src/narrate/record';
import { normalize, DEFAULT_SETTINGS, segMonthsOf } from '../src/app/settings';
import type { AiConfig } from '../src/ai/config';

const MOCK: AiConfig = { provider: 'mock', plan: 'normal', keys: {}, modelOverride: {} };
const json = (x: unknown) => JSON.stringify(x);

function pausedState(seed = 3, year: 2050 | 2070 | 2090 = 2070, choices = 4) {
  const s = initState({ system: 'keiron', year, seed, story: { chooser: 'external', options: '2-3' } });
  const series: MonthSummary[] = [];
  let from = 0;
  for (let i = 0; i < choices; i++) {
    advance(s, series);
    from = s.m;
    commitChoice(s, 0, 'test');
  }
  advance(s, series);
  return { s, series, from };
}

describe('시뮬레이터 멈춤·재개(external 선택자)', () => {
  it('선택을 기다리는 동안 달이 넘어가지 않는다', () => {
    const s = initState({ system: 'keiron', year: 2050, seed: 1, story: { chooser: 'external' } });
    expect(advance(s)).toBe('choice');
    const m = s.m;
    expect(stepMonth(s)).toBe('choice');
    expect(stepMonth(s)).toBe('choice');
    expect(s.m).toBe(m);
    expect(pendingChoice(s)?.options?.length).toBeGreaterThanOrEqual(2);
    expect(() => commitChoice(s, 9, 'x')).toThrow();
    commitChoice(s, 1, 'player');
    expect(stepMonth(s)).toBeUndefined();
    expect(s.m).toBe(m + 1);
    expect(s.story!.segments.length + 1).toBe(s.story!.seg + 1);
    expect(s.story!.cur!.chooser).toBe('player');
  });

  it('같은 선택을 넣으면 모의 선택자(추천안)와 세계가 같다', () => {
    const months = 12 * 60;
    const a = runSim({ system: 'keiron', year: 2070, seed: 5, months, story: { chooser: 'recommend', options: '2-3' } });
    const s = initState({ system: 'keiron', year: 2070, seed: 5, story: { chooser: 'external', options: '2-3' } });
    const series: MonthSummary[] = [];
    while (advance(s, series, months) === 'choice') commitChoice(s, 0, 'recommend');
    expect(json(series)).toBe(json(a.series));
    expect(json(s.events)).toBe(json(a.state.events));
  }, 30_000);

  it("선택안 수 '2-3'과 구간 길이 범위를 따른다", () => {
    const s = initState({ system: 'keiron', year: 2070, seed: 9, story: { chooser: 'external', options: '2-3', segMonths: { min: 6, max: 12 } } });
    const counts = new Set<number>();
    let last = 0;
    for (let i = 0; i < 25 && advance(s) === 'choice'; i++) {
      const len = s.story!.pending!.len;
      expect(len).toBeGreaterThanOrEqual(6);
      expect(len).toBeLessThanOrEqual(12);
      counts.add(pendingChoice(s)!.options!.length);
      if (i) expect(s.m - last).toBeGreaterThanOrEqual(6);
      last = s.m;
      commitChoice(s, 0, 'x');
    }
    expect([...counts].sort()).toEqual([2, 3]);
  });
});

describe('AI 입력 묶음(C·D·F)', () => {
  it('사건에 E 번호, 선택안에 A·B(·C), 추천은 첫째', () => {
    const { s, series, from } = pausedState();
    const p = buildPacket(s, from, series);
    expect(p.events.length).toBeGreaterThan(0);
    expect(p.events.length).toBeLessThanOrEqual(12);
    p.events.forEach((e, i) => expect(e.id).toBe(`E${i + 1}`));
    expect(p.choice!.options.map((o) => o.id).join('')).toMatch(/^ABC?$/);
    expect(p.choice!.options[0].recommended).toBe(true);
    expect(p.choice!.options.reduce((a, o) => a + o.p, 0)).toBeCloseTo(1, 5);
    // 사건 문장에 내부 이름이 섞이지 않는다
    for (const e of p.events) expect(e.text).not.toMatch(/researchRate|foodMonths|birthFail|partsMonths|newbaseStarts/);
    expect(p.brief).toMatch(/\[사회\] 사기 \d+/);
    expect(p.brief).toMatch(/\[성향\].*문화 기준점/);
    expect(p.brief).toMatch(/쾌적함 \d+%/);
  });

  it('열린 실은 집단·개인으로 나뉘고, 개인에게는 이름이 없다', () => {
    const r = runSim({ system: 'keiron', year: 2090, seed: 2, months: 12 * 150, story: { chooser: 'affinity' } });
    const ths = threadsOf(r.state);
    for (const t of ths) {
      expect(['집단', '개인']).toContain(t.who);
      if (t.who === '개인') expect(t.text).toMatch(/역할로 부른다/);
    }
    expect(blockA()).toMatch(/이번 응답 안에서만/);
    expect(blockA()).toMatch(/역할로만 부른다/);
  }, 30_000);

  it('요청은 A·B를 캐시 블록으로, C~F를 사용자 메시지로 보낸다', () => {
    const { s, series, from } = pausedState();
    const p = buildPacket(s, from, series);
    const req = buildRequest('세계', p, [{ seg: 1, date: 'x', summary: '요약' }]);
    expect(req.system.length).toBe(2);
    expect(req.messages[0].content).toMatch(/## C 상태 요약[\s\S]*## D 열린 실[\s\S]*## E 지난 이야기[\s\S]*## F 이번 구간/);
    expect(req.messages[0].content).toMatch(/A\. .*개척민이 고를 가능성 \d+%/);
  });
});

describe('출력 검산(형식·참조·id만)', () => {
  const { s, series, from } = pausedState();
  const p = buildPacket(s, from, series);
  const fb = codeNarration(p);
  const ids = p.choice!.options.map((o) => o.id);

  it('맞는 응답은 받고, 없는 E 참조 장면만 버린다', () => {
    const good = { title: '제목', summary: '요약', scenes: [{ ref: 'E1', text: '장면' }, { ref: 'E99', text: '버릴 장면' }], question: '질문?', options: ids.map((id) => ({ id, label: `안 ${id}`, hint: '힌트' })) };
    const r = parseNarration('```json\n' + JSON.stringify(good) + '\n```', p, fb);
    expect(r.ok).toBe(true);
    expect(r.dropped).toBe(1);
    expect(r.narration!.scenes.map((x) => x.ref)).toEqual(['E1']);
    expect(r.narration!.options!.map((o) => o.label)).toEqual(ids.map((id) => `안 ${id}`));
  });

  it('JSON이 아니거나 선택안 id가 다르면 실패', () => {
    expect(parseNarration('그냥 글', p, fb).ok).toBe(false);
    const bad = { title: 't', summary: 's', scenes: [{ ref: 'E1', text: 'x' }], options: [{ id: 'Z', label: 'a', hint: 'b' }] };
    const r = parseNarration(JSON.stringify(bad), p, fb);
    expect(r.ok).toBe(false);
    expect(r.problem).toMatch(/id/);
  });

  it('비거나 빠진 칸은 코드 문장으로 채운다', () => {
    const r = parseNarration(JSON.stringify({ scenes: [{ ref: 'E1', text: 'x' }], options: ids.map((id) => ({ id })) }), p, fb);
    expect(r.ok).toBe(true);
    expect(r.narration!.title).toBe(fb.title);
    expect(r.narration!.question).toBe(fb.question);
    expect(r.narration!.options![0].label).toBe(fb.options![0].label);
  });

  it('모의 AI 응답은 검산을 통과한다', () => {
    expect(parseNarration(mockText(p), p, fb).ok).toBe(true);
  });
});

describe('재요청과 코드 문장(결정 8)', () => {
  const { s, series, from } = pausedState();
  const p = buildPacket(s, from, series);
  const nosleep = async () => undefined;

  it('첫 시도가 형식 오류면 다시 요청해 받는다', async () => {
    const r = await narrate(MOCK, 'w', p, [], { game: 't', sleep: nosleep, mock: (pk, a) => (a === 0 ? '{"끊김"' : mockText(pk)) });
    expect(r.narration.source).toBe('ai');
    expect(r.narration.attempts).toBe(2);
  });

  it('세 번 모두 실패하면 코드 문장으로 진행한다', async () => {
    let n = 0;
    const r = await narrate(MOCK, 'w', p, [], { game: 't', sleep: nosleep, mock: () => (n++, 'x') });
    expect(n).toBe(3);
    expect(r.narration.source).toBe('code');
    expect(r.narration.options!.map((o) => o.label)).toEqual(p.choice!.options.map((o) => o.label));
  });

  it("'불안정' 모의 플랜은 재요청과 대체를 둘 다 일으킨다", () => {
    expect(flakyMock({ ...p, seg: 3 }, 0)).not.toMatch(/^\{/);
    expect(flakyMock({ ...p, seg: 1 }, 0)).toMatch(/끊긴/);
    expect(flakyMock({ ...p, seg: 1 }, 1)).toBe(mockText({ ...p, seg: 1 }));
  });
});

describe('진행 세션과 기록 v4', () => {
  const settings = { autoDecide: 'recommend' as const, holdSec: 10, holdInfinite: false, pregenerate: false };
  async function play(pre: boolean, chapters: number) {
    const rec = newRecord({ seed: 21, year: 2070, system: 'keiron', story: { options: '2-3' } }, { ...settings, pregenerate: pre }, { provider: 'mock', model: 'mock' }, 't');
    const saved: PlayRecordV4[] = [];
    const ses = new PlaySession(rec, MOCK, { save: async (r) => void saved.push(r), sleep: async () => undefined });
    await ses.start();
    while (!ses.ended && rec.chapters.length < chapters) {
      if (pre) await new Promise((r) => setTimeout(r, 30));
      await ses.autoChoose();
    }
    ses.destroy();
    return { rec, saved };
  }

  it('장마다 서술을 받고 저장한다. 시뮬레이터는 선택 대기에서 멈춘다', async () => {
    const { rec, saved } = await play(false, 12);
    expect(rec.chapters.length).toBe(12);
    expect(rec.chapters.every((c) => !c.pending && c.narration.source === 'ai')).toBe(true);
    expect(rec.choices.length).toBe(11);
    expect(saved.length).toBeGreaterThan(12);
    // 장은 빈틈없이 이어진다
    for (let i = 1; i < rec.chapters.length; i++) expect(rec.chapters[i].from).toBe(rec.chapters[i - 1].to);
    expect(pendingChoice(rec.current)).toBeDefined();
    expect(rec.frames.length).toBe(2); // 0장, 10장
  }, 60_000);

  it('미리 생성해도 같은 이야기가 된다', async () => {
    const a = await play(false, 8);
    const b = await play(true, 8);
    expect(json(b.rec.series)).toBe(json(a.rec.series));
    expect(b.rec.choices.map((c) => c.policy)).toEqual(a.rec.choices.map((c) => c.policy));
    expect(b.rec.usage.calls).toBeGreaterThan(a.rec.usage.calls);
  }, 60_000);

  it('아무 달의 상태를 기록된 선택으로 다시 만든다', async () => {
    const { rec } = await play(false, 14);
    for (const m of [5, 140, rec.current.m - 3]) {
      const r = stateAt(rec, m);
      expect(r.exact).toBe(true);
      expect(r.state.m).toBe(m);
      const sm = rec.series.find((x) => x.m === m)!;
      const pop = r.state.people.cohorts.reduce((x, y) => x + y, 0);
      expect(Math.round(pop)).toBe(Math.round(sm.pop[0] + sm.pop[1] + sm.pop[2]));
    }
    // 핵심 스냅숏은 쌓이는 기록을 뺀다
    const c = coreState(rec.current);
    expect(c.events.length).toBe(0);
    expect(c.story!.segments.length).toBe(0);
  }, 60_000);

  it('엔진이 바뀐 기록은 지금 달부터 다시 계산할 수 있게 기준을 옮긴다', async () => {
    const { rec } = await play(false, 3);
    rec.engine = '0.0.1';
    expect(adoptEngine(rec)).toBe(true);
    expect(rec.replayFromM).toBe(rec.current.m);
    expect(stateAt(rec, 10).exact).toBe(false);
    expect(checkRecord(JSON.parse(JSON.stringify(rec)))).toBeUndefined();
    expect(checkRecord({ version: 3 })).toMatch(/v3/);
  }, 60_000);
});

describe('설정(결정 3)', () => {
  it('자동 결정 시간은 3~60초, 기본 추천안', () => {
    expect(DEFAULT_SETTINGS.autoDecide).toBe('recommend');
    expect(normalize({ ...DEFAULT_SETTINGS, holdSec: 1 }).holdSec).toBe(3);
    expect(normalize({ ...DEFAULT_SETTINGS, holdSec: 999 }).holdSec).toBe(60);
    expect(normalize({ ...DEFAULT_SETTINGS, autoDecide: 'x' as never }).autoDecide).toBe('recommend');
    expect(segMonthsOf(DEFAULT_SETTINGS)).toBe('random');
    expect(segMonthsOf({ ...DEFAULT_SETTINGS, segmentMinYears: 0.5, segmentMaxYears: 2 })).toEqual({ min: 6, max: 24 });
  });
});

describe('v0.12.1: 공간 포화, 과부하 재시도, 서술 지침', () => {
  it('넓힐 수 없는 작은 전초 기지는 공간 포화로 세지 않는다', () => {
    const r = runSim({ system: 'keiron', year: 2070, seed: 1, months: 12 * 200, story: { chooser: 'affinity' } });
    const s = r.state;
    const space = AGENDAS.find((a) => a.id === 'space')!;
    // 사람이 거의 없는 거점을 모두 가득 채워도 압력이 생기지 않는다
    for (const b of s.bases) if (b.kind !== 'ship' && b.residents < 0.05 * s.people.cohorts.reduce((x, y) => x + y, 0)) b.space = 1;
    s.op.foodNoRoom = 0;
    const big = s.bases.filter((b) => b.residents >= 0.05 * s.people.cohorts.reduce((x, y) => x + y, 0) && b.kind !== 'ship');
    const before = space.pressure(s).P;
    expect(before).toBeLessThan(1);
    expect(big.length).toBeGreaterThan(0);
    // 의제 분포: 200년 동안 공간 포화가 거의 없다
    const n = s.story!.segments.filter((g) => g.agenda?.topic === 'space').length;
    expect(n).toBeLessThan(s.story!.segments.length * 0.1);
  }, 60_000);

  it('서버 과부하면 10초, 30초 기다린 뒤 다시 요청한다(횟수는 그대로)', async () => {
    const { s, series, from } = pausedState();
    const p = buildPacket(s, from, series);
    const waits: number[] = [];
    let n = 0;
    const r = await narrate(MOCK, 'w', p, [], {
      game: 't',
      sleep: async (ms) => void waits.push(ms),
      mock: () => {
        n++;
        throw new AiError('server', 'high demand', 503);
      },
    });
    expect(n).toBe(3);
    expect(waits).toEqual(SERVER_WAIT_MS);
    expect(r.narration.source).toBe('code');
  });

  it('큰 사건에 ★, 지침에 장면 규칙·상투어 금지·지난 제목', () => {
    expect(isBig('risk', '지각 활동(치명) — 새터 정착지: 사망 32834명', 90000)).toBe(true);
    expect(isBig('risk', '생명유지 사고(경미) — 새터: 사망 5명', 90000)).toBe(false);
    expect(isBig('risk', '생명유지 사고(경미) — 새터: 사망 1352명', 90000)).toBe(true);
    expect(isBig('complete', '새터: 거주 시설 +1 완공', 1000)).toBe(false);
    const a = blockA();
    expect(a).toMatch(/2~4문장/);
    expect(a).toMatch(/작은 배경 묘사는 지어내도 된다/);
    for (const w of STOCK_PHRASES) expect(a).toContain(w);
    const { s, series, from } = pausedState();
    const req = buildRequest('w', buildPacket(s, from, series), [], undefined, ['첫 제목', '둘째 제목']);
    expect(req.messages[0].content).toMatch(/\[지난 제목\] '첫 제목', '둘째 제목'/);
  });
});

describe('v0.12.2: 응답 없는 요청, 장면 참조', () => {
  it('응답이 시간 안에 오지 않으면 시간 초과로 보고 다시 요청하고, 끝내 안 오면 코드 문장으로 간다', async () => {
    const { s, series, from } = pausedState();
    const p = buildPacket(s, from, series);
    const waits: number[] = [];
    const r = await narrate(MOCK, 'w', p, [], { game: 't', timeoutMs: 1, sleep: async (ms) => void waits.push(ms) });
    expect(r.narration.source).toBe('code');
    expect(r.narration.attempts).toBe(3);
    expect(r.narration.error).toMatch(/정한 시간/);
    expect(waits).toEqual(SERVER_WAIT_MS);
  });

  it('세션을 끝내면(취소) 시간 초과가 아니라 취소로 멈춘다', async () => {
    const { s, series, from } = pausedState();
    const p = buildPacket(s, from, series);
    const ctl = new AbortController();
    ctl.abort();
    await expect(narrate(MOCK, 'w', p, [], { game: 't', signal: ctl.signal, sleep: async () => undefined })).rejects.toMatchObject({ kind: 'aborted' });
  });

  it("장면 참조는 'E3' 말고도 여러 꼴을 읽는다", () => {
    const refs = new Map([['E1', 0], ['E3', 5], ['E4', 6]]);
    expect(readRef('E3', refs)).toBe('E3');
    expect(readRef('e3', refs)).toBe('E3');
    expect(readRef('E03', refs)).toBe('E3');
    expect(readRef(3, refs)).toBe('E3');
    expect(readRef('E9, E4', refs)).toBe('E4');
    expect(readRef(['E7', 'E1'], refs)).toBe('E1');
    expect(readRef('E9', refs)).toBe('');
    expect(readRef(undefined, refs)).toBe('');
  });
});

// v0.12.3: AI 입력 유지 규칙(개발을 이어 가는 동안 AI 서술이 깨지지 않게).
// 새 사건 종류·평가 지표·방침을 더하면 한국어 이름을 함께 넣고, 상태 요약이 길어지면 여기서 걸린다
describe('v0.12.3: AI 입력 유지 규칙', () => {
  const runs = [
    runSim({ system: 'keiron', year: 2070, seed: 1, months: 12 * 200, story: { chooser: 'affinity', options: 3 } }),
    runSim({ system: 'keiron', year: 2090, seed: 2, months: 12 * 250, story: { chooser: 'affinity', options: 3 } }),
  ];

  it('사건 종류·평가 지표·방침에 모두 한국어 이름이 있다', async () => {
    const { KIND_NAME, METRIC_NAME } = await import('../src/sim/story/engine');
    const { POLICY } = await import('../src/sim/story/policies');
    for (const r of runs) {
      for (const e of r.state.events) expect(KIND_NAME[e.kind], `사건 종류 ${e.kind}`).toBeTruthy();
      for (const g of r.state.story!.segments) {
        if (g.evaluation) expect(METRIC_NAME[g.evaluation.metric], `지표 ${g.evaluation.metric}`).toBeTruthy();
        for (const o of g.options ?? []) expect(POLICY[o.policy], `방침 ${o.policy}`).toBeTruthy();
      }
    }
  }, 120_000);

  it('사건 문장에 내부 영어 이름이 섞이지 않는다', () => {
    for (const r of runs) {
      const bad = r.state.events.map((e) => e.text).filter((t) => /[a-z][A-Za-z]{3,}/.test(t));
      expect(bad.slice(0, 3)).toEqual([]);
    }
  });

  it('AI에 보내는 사용자 메시지(C~F)는 큰 판 후반에도 12,000자 안이다', () => {
    const s = initState({ system: 'keiron', year: 2090, seed: 2, story: { chooser: 'external', options: 3 } });
    const series: MonthSummary[] = [];
    let from = 0;
    while (s.m < 12 * 250 && advance(s, series) === 'choice') {
      from = s.m;
      commitChoice(s, 0, 'x');
    }
    advance(s, series);
    const p = buildPacket(s, from, series);
    const hist = Array.from({ length: 8 }, (_, i) => ({ seg: i, date: '2400년 1월~2402년 3월', summary: '가'.repeat(180) }));
    const req = buildRequest('세계', p, hist, undefined, Array.from({ length: 20 }, () => '열두 글자 남짓한 제목'));
    expect(req.messages[0].content.length).toBeLessThan(12_000);
  }, 120_000);
});
