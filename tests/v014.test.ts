// v0.14: 시작 조건(항목 배수·운·카드·등급·D), 거점 본부, 소행성 공간, 일손 ×2·비상 근무·생존 열망, 결말.
// 기획: 프로젝트 문서 `claude/v0.14-기획-결정.md`
import { describe, expect, it } from 'vitest';
import { advance, endByPlayer, initState, runSim, stepMonth } from '../src/sim/sim';
import { FAC, LABOR_MUL } from '../src/sim/data';
import { hqHousing, survivalDrive } from '../src/sim/model';
import { HQ_SPACE } from '../src/sim/sites';
import { gradeOf, GRADE_NAMES, MULT_KEYS, normMult, SHIP_SPACE_OF, applyD } from '../src/sim/start';
import { buildWorld, ASTEROID_TERRAIN } from '../src/sim/world';
import { keironSystem } from '../src/sim/starsystem';
import { OVERWORK, overworkMul } from '../src/sim/overwork';
import { endingSummary } from '../src/sim/ending';
import { KIND_NAME } from '../src/sim/story/engine';
import { POLICY } from '../src/sim/story/policies';
import { buildPacket, isBig } from '../src/narrate/brief';
import { buildRequest } from '../src/narrate/prompt';
import { PlaySession } from '../src/narrate/session';
import { newRecord, SAME_ENGINE, type PlayRecordV4 } from '../src/narrate/record';
import { VERSION } from '../src/version';
import type { AiConfig } from '../src/ai/config';

const MOCK: AiConfig = { provider: 'mock', plan: 'normal', keys: {}, modelOverride: {} };

describe('거점 본부(v0.14 1장)', () => {
  it('개척선이 아닌 새 거점은 본부와 공간 100을 함께 받는다', () => {
    const { state: s } = runSim({ seed: 3, year: 2050, system: 'keiron', months: 36 });
    const ship = s.bases.find((b) => b.kind === 'ship')!;
    expect(ship.fac.hq).toBeUndefined();
    const others = s.bases.filter((b) => b.kind !== 'ship' && b.kind !== 'swarm');
    expect(others.length).toBeGreaterThan(0);
    for (const b of others) expect(b.fac.hq?.cap).toBe(1);
    expect(HQ_SPACE).toBe(100);
  });

  it('본부: 거주 5(T1), 사람만 일손 2, 비용·유지보수 없음, 일손 ×2 예외', () => {
    const s = initState({ seed: 1, year: 2050, system: 'keiron' });
    expect(hqHousing(s)).toBe(5);
    const hq = FAC.hq;
    expect(hq.labor).toBe(2);
    expect(hq.cost).toEqual([0, 0, 0]);
    expect(LABOR_MUL).toBe(2);
    // 일반 시설의 일손은 ×2(온실 기준값 2 → 4)
    expect(FAC.greenhouse.labor).toBeGreaterThanOrEqual(4);
  });
});

describe('소행성 공간(v0.14 1-5)', () => {
  it('소행성 지형 계수는 40(이전 4의 10배)', () => {
    expect(ASTEROID_TERRAIN).toBe(40);
  });
});

describe('시작 조건: 항목 배수·여건 등급·운(v0.14 2~4장)', () => {
  it('항목 배수가 개척선 수량에 걸리고, 늘린 만큼 공간이 늘어난다', () => {
    const a = initState({ seed: 5, year: 2050, system: 'keiron' });
    const b = initState({ seed: 5, year: 2050, system: 'keiron', start: { mult: { dormant: 2, drones: 0.5 } } });
    expect(b.people.dormant).toBeGreaterThan(a.people.dormant * 1.6);
    expect(b.drones).toBeLessThan(a.drones * 0.7);
    expect(SHIP_SPACE_OF(2050, normMult({ dormant: 2 }))).toBeGreaterThan(SHIP_SPACE_OF(2050, normMult()));
    // 줄인 항목은 공간을 줄이지 않는다
    expect(SHIP_SPACE_OF(2050, normMult({ hydro: 0.5 }))).toBe(SHIP_SPACE_OF(2050, normMult()));
  });

  it('등급은 일곱 단계 중 하나이고, 많이 실을수록·정상 출발일수록 높다', () => {
    const w = buildWorld(keironSystem(), 2050);
    const lo = gradeOf(w, 2050, normMult(Object.fromEntries(MULT_KEYS.map((k) => [k, 0.5]))), 1);
    const mid = gradeOf(w, 2050, normMult(), undefined);
    const hi = gradeOf(w, 2050, normMult(Object.fromEntries(MULT_KEYS.map((k) => [k, 2]))), undefined);
    expect(lo.score).toBeLessThan(mid.score);
    expect(mid.score).toBeLessThan(hi.score);
    for (const g of [lo, mid, hi]) expect(GRADE_NAMES[g.index]).toBe(g.name);
  });

  it("'카드 없음'은 카드를 뽑지 않고, '보통'은 시드마다 같은 카드를 뽑는다", () => {
    const none = initState({ seed: 8, year: 2050, system: 'keiron', start: { luck: '카드 없음' } });
    expect(none.start?.cards.length).toBe(0);
    const a = initState({ seed: 8, year: 2050, system: 'keiron', start: { luck: '보통' } });
    const b = initState({ seed: 8, year: 2050, system: 'keiron', start: { luck: '보통' } });
    expect(a.start!.cards.length).toBeGreaterThan(0);
    expect(a.start!.cards.map((c) => c.id)).toEqual(b.start!.cards.map((c) => c.id));
    expect(a.events.some((e) => e.kind === 'card')).toBe(true);
  });

  it('D는 −60~80 안이고 판정 확률을 로지트로 옮긴다(D>0이면 낮아진다)', () => {
    for (const em of [undefined, 1, 3, 5] as const) {
      const s = initState({ seed: 2, year: 2050, system: 'keiron', emergency: em, start: { luck: '보통' } });
      expect(s.start!.D).toBeGreaterThanOrEqual(-60);
      expect(s.start!.D).toBeLessThanOrEqual(80);
    }
    expect(applyD(0.6, 30)).toBeLessThan(0.6);
    expect(applyD(0.6, -30)).toBeGreaterThan(0.6);
    expect(applyD(0.6, 0)).toBeCloseTo(0.6, 6);
  });
});

describe('비상 근무와 생존 열망(v0.14 7장)', () => {
  it('단계별 관리력 배율 1 / 1.4 / 1.7 / 2', () => {
    expect(OVERWORK.mul).toEqual([1, 1.4, 1.7, 2]);
    const s = initState({ seed: 1, year: 2050, system: 'keiron' });
    expect(overworkMul(s)).toBe(1);
  });

  it('2050 판 초기에 비상 근무가 선포되고, 부담 모디파이어 채널이 단계 값 쪽으로 움직인다', () => {
    const s = initState({ seed: 4, year: 2050, system: 'keiron' });
    for (let i = 0; i < 60; i++) stepMonth(s);
    expect(s.events.some((e) => e.kind === 'labor')).toBe(true);
    const md = s.modifiers.find((m) => m.id === 'md-overwork');
    expect(md?.channels).toBeDefined();
    if ((s.overwork?.level ?? 0) > 0) expect(md!.channels!.morale.v).toBeLessThan(0);
  });

  it('생존 열망: 긴급 1년 I 75%, 3년 II 65%, 5년 III 55%에서 매달 0.2%p씩 줄어든다', () => {
    for (const [em, v] of [[1, 0.75], [3, 0.65], [5, 0.55]] as const) {
      const s = initState({ seed: 1, year: 2050, system: 'keiron', emergency: em });
      expect(survivalDrive(s)).toBeCloseTo(v, 3);
      s.m = 120;
      expect(survivalDrive(s)).toBeCloseTo(v - 0.24, 3);
    }
    expect(survivalDrive(initState({ seed: 1, year: 2050, system: 'keiron' }))).toBe(0);
  });
});

describe('결말(v0.14 5장)', () => {
  it('여기서 끝내기: 결말 중단과 결말 사건, 결말 요약(태그·통계·점수 0.6~3.0 보정)', () => {
    const { state: s, series } = runSim({ seed: 6, year: 2050, system: 'keiron', months: 120 });
    endByPlayer(s);
    expect(s.ended?.kind).toBe('중단');
    expect(s.events.some((e) => e.kind === 'ending')).toBe(true);
    const sum = endingSummary(s, series);
    expect(sum.tags.length).toBeGreaterThan(0);
    expect(sum.stats.length).toBeGreaterThan(5);
    expect(sum.score.M).toBeGreaterThanOrEqual(0.6);
    expect(sum.score.M).toBeLessThanOrEqual(3);
    expect(sum.score.final).toBe(Math.round(sum.score.base * sum.score.M));
    // AI 묶음의 결말 블록에도 태그·통계가 간다
    const p = buildPacket(s, s.m - 1, series);
    expect(p.ending?.tags?.length).toBeGreaterThan(0);
    expect(JSON.stringify(buildRequest('w', p, []))).toContain('결말 태그');
  });

  it('안정 정착 선택지의 두 방침에 한국어 이름이 있다', () => {
    expect(POLICY.stay.name).toBeTruthy();
    expect(POLICY['close!'].name).toBeTruthy();
  });
});

describe('AI 연결(v0.14)', () => {
  it('새 사건 종류(도착 점검, 비상 근무)에 한국어 이름이 있고 큰 사건으로 고른다', () => {
    expect(KIND_NAME.card).toBe('도착 점검');
    expect(KIND_NAME.labor).toBe('비상 근무');
    expect(isBig('card', '도착 점검 보고서', 40)).toBe(true);
    expect(isBig('labor', '비상 근무 3단계 선포: …', 40)).toBe(true);
    expect(isBig('labor', '비상 근무 1단계 선포: …', 40)).toBe(false);
  });

  it('엔진 목록: v0.15에서 새로 시작했고 v0.16.1은 화면만 바뀌어 0.15.4 기록을 이어 쓴다', () => {
    expect(VERSION).toBe('0.16.1');
    expect([...SAME_ENGINE].sort()).toEqual(['0.15.4', '0.16.1']);
  });

  const settings = { autoDecide: 'recommend' as const, holdSec: 10, holdInfinite: false, pregenerate: false };
  it('세션: 시작 조건이 기록에 남고, 여기서 끝내기가 결말 장을 만든다', async () => {
    const rec = newRecord({ seed: 9, year: 2050, system: 'keiron', start: { luck: '보통', mult: { drones: 1.5 } }, story: { options: '2-3' } }, settings, { provider: 'mock', model: 'mock' }, 't');
    expect(rec.sim.start?.luck).toBe('보통');
    const saved: PlayRecordV4[] = [];
    const ses = new PlaySession(rec, MOCK, { save: async (r) => void saved.push(r), sleep: async () => undefined });
    await ses.start();
    await ses.autoChoose();
    const n = rec.chapters.length;
    await ses.endHere();
    expect(rec.ended?.kind).toBe('중단');
    expect(rec.chapters.length).toBe(n + 1);
    const last = rec.chapters[rec.chapters.length - 1];
    expect(last.ending?.kind).toBe('중단');
    expect(last.narration.ending).toBeTruthy();
    expect(new Set(rec.chapters.map((c) => c.seg)).size).toBe(rec.chapters.length);
    ses.destroy();
  }, 60_000);

  it('AI 없이 바로 보기: AI를 부르지 않고 코드 문장으로 진행한다', async () => {
    const rec = newRecord({ seed: 9, year: 2050, system: 'keiron', story: { options: '2-3' } }, { ...settings, noAi: true }, { provider: 'mock', model: 'mock' }, 't');
    const ses = new PlaySession(rec, MOCK, { save: async () => undefined, sleep: async () => undefined });
    await ses.start();
    await ses.autoChoose();
    expect(rec.usage.calls).toBe(0);
    expect(ses.busy).toBeNull();
    expect(rec.chapters.every((c) => c.narration.source === 'code')).toBe(true);
    ses.destroy();
  }, 60_000);
});

describe('2050 기준(헤드리스, 카드 없음)', () => {
  it('정상 출발 3시드: 60년 동안 전멸하지 않는다', () => {
    for (const seed of [1, 2, 3]) {
      const s = initState({ seed, year: 2050, system: 'keiron' });
      advance(s, undefined, 720);
      expect(s.ended).toBeUndefined();
    }
  }, 120_000);
});
