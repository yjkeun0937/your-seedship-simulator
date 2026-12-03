import { describe, expect, it } from 'vitest';
import { generateSystem, keironSystem, habitability } from '../src/engine/starsystem';
import { buildRecord, defaultConfig, drawCards, gradeOf, shipOf, ERAS, LUCK_LEVELS, type StartConfig } from '../src/engine/conditions';
import { GameSession } from '../src/engine/session';
import { validateRecord, checkState } from '../src/core/validate';
import { STAR_BODY } from '../src/core/types';
import { mulberry32 } from '../src/engine/starsystem';
import { buildPrompt, diceOutcome } from '../src/engine/prompt';
import { emptyLedger } from '../src/engine/check';
import { thresholds } from '../src/engine/dice';
import type { AiConfig } from '../src/ai/config';

const mockCfg: AiConfig = { provider: 'mock', plan: 'normal', keys: {}, modelOverride: {} };
const opts = (seed = 7) => ({ id: `t-${seed}`, optionCount: '2-3' as const, segmentYears: [1, 3] as [number, number], autoDecide: 'prob' as const, pregenerate: false, ai: { provider: 'mock', plan: 'normal', model: 'mock' }, seed });

describe('0.3.1: 항성계 만들기', () => {
  it('같은 seed는 같은 항성계, 천체 id는 겹치지 않고 위성의 모천체가 있다', () => {
    for (let s = 1; s < 40; s++) {
      const a = generateSystem(s * 101);
      const b = generateSystem(s * 101);
      expect(JSON.stringify(a)).toBe(JSON.stringify(b));
      const ids = a.bodies.map((x) => x.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const x of a.bodies) if (x.parent) expect(ids).toContain(x.parent);
      expect(ids).toContain(a.home);
      for (const v of Object.values(a.indicators)) expect(v).toBeGreaterThanOrEqual(0);
    }
  });

  it('조건: 별 종류와 거주 영역 행성', () => {
    for (let s = 1; s < 15; s++) {
      const m = generateSystem(s, { starType: 'M', habitable: 'yes' });
      expect(m.star.type.startsWith('M')).toBe(true);
      expect(m.phys[m.home].class).toBe('마스크 행성');
    }
    const none = Array.from({ length: 15 }, (_, s) => generateSystem(s + 500, { habitable: 'no' }));
    expect(none.every((x) => habitability(x, x.home) < 0.75)).toBe(true);
  });

  it('케이론 프리셋: 폐열 상한은 연대기 값, 기본 출발은 보통의 개척, D는 0 근처', () => {
    const k = keironSystem();
    expect(k.phys.saeter.heat_cap_W).toBe(1.2e14);
    const g = gradeOf(k, defaultConfig());
    expect(g.name).toBe('보통의 개척');
    expect(Math.abs(g.D)).toBeLessThanOrEqual(8);
    // 출발 연도가 이야기 성격을 바꾼다
    expect(gradeOf(k, { ...defaultConfig(), era: 2050 }).index).toBeLessThan(g.index);
    expect(gradeOf(k, { ...defaultConfig(), era: 2090 }).index).toBeGreaterThan(g.index);
    expect(gradeOf(k, { ...defaultConfig(), situation: 'emergency', prepYears: 1 }).index).toBeLessThan(g.index);
    // 케이론 2070년: 순항 6% c → 198년 항해
    expect(shipOf(k, defaultConfig()).voyageYears).toBeCloseTo(198.3, 0);
  });
});

describe('0.3.1: 시작 조건', () => {
  it('케이론 기본 출발: 성장 인자는 연대기 값, 수명 95세, 식량 2년분', () => {
    const rec = buildRecord(keironSystem(), { ...defaultConfig(), luck: '보통' }, opts(3));
    const d = rec.world!.derived;
    expect(d.growth!.boot).toEqual([70, 130]);
    expect(d.initialDoublingDays).toBe(70);
    expect(d.lifeExpectancy).toBe(95);
    const p = rec.initialState.population;
    expect(p.adults).toBeLessThanOrEqual(120 * 1.7);
    expect(p.adults + p.dormant).toBeLessThanOrEqual(500);
    expect(rec.initialState.foodStockT).toBeGreaterThan(0);
    expect(rec.start.arrivalDate.slice(0, 4)).toBe('2268');
  });

  it('출발 연도: 2050은 느리고 적게, 2090은 빠르고 많이', () => {
    const k = keironSystem();
    const a = buildRecord(k, { ...defaultConfig(), era: 2050 }, opts(4));
    const c = buildRecord(k, { ...defaultConfig(), era: 2090 }, opts(4));
    expect(a.world!.derived.growth!.planet[0]).toBeGreaterThan(c.world!.derived.growth!.planet[0]);
    expect(a.world!.ship.colonists).toBeLessThan(c.world!.ship.colonists);
    expect(a.start.voyageYears).toBeGreaterThan(c.start.voyageYears);
    expect(a.world!.derived.lifeExpectancy).toBeLessThan(c.world!.derived.lifeExpectancy!);
  });

  it('도착 운: 카드 총점이 단계 범위에 맞고, 극단이 아니면 행운과 불행이 섞인다', () => {
    const k = keironSystem();
    const cfg = defaultConfig();
    for (const level of LUCK_LEVELS) {
      for (let s = 1; s < 25; s++) {
        const r = mulberry32(s * 31 + level.length);
        const d = drawCards(level, { spec: k, ship: shipOf(k, cfg), cfg, r });
        expect(d.cards.length).toBeGreaterThanOrEqual(2);
        expect(Math.abs(d.total - d.target)).toBeLessThanOrEqual(level === '보통' ? 12 : 32);
        const kinds = new Set(d.cards.map((c) => c.def.kind));
        if (Math.abs(d.target) < 30) expect(kinds.has('행운') && kinds.has('불행')).toBe(true);
      }
    }
  });

  it('시작 상태와 세계 설정이 기록 검산을 통과하고, 무작위 항성계에서도 모의 AI로 판이 돈다', async () => {
    const cfgs: StartConfig[] = [
      defaultConfig(),
      { ...defaultConfig(), era: 2050, situation: 'emergency', prepYears: 1, luck: '참담' },
      { ...defaultConfig(), era: 2090, luck: '축복', mult: { colonists: 2, embryos: 1, wombs: 2, printers: 2, drones: 0.5, cargo: 1.5, power: 2 } },
    ];
    for (let s = 1; s <= 6; s++) {
      const spec = s === 1 ? keironSystem() : generateSystem(s * 977);
      const rec = buildRecord(spec, cfgs[s % 3], opts(s));
      const bodyIds = new Set([...rec.system.bodies.map((b) => b.id), STAR_BODY]);
      const feat = new Set(rec.system.bodies.flatMap((b) => (b.features ?? []).map((f) => `${b.id}/${f.id}`)));
      const issues: ReturnType<typeof validateRecord> = [];
      checkState(rec.initialState, 'init', bodyIds, issues, feat);
      expect(issues.filter((i) => i.level === 'error')).toEqual([]);
      const sess = new GameSession(rec, mockCfg);
      await sess.start();
      for (let i = 0; i < 10; i++) await sess.choose(null);
      expect(rec.segments.length).toBe(11);
      expect(validateRecord(rec).filter((x) => x.level === 'error')).toEqual([]);
    }
  }, 120_000);

  it('지연 공개 카드는 드러나기 전 세계 설정에 없고, 그 구간 지시에 나오며 효과가 적용된다', async () => {
    const rec = buildRecord(keironSystem(), { ...defaultConfig(), situation: 'emergency', prepYears: 1, luck: '참담' }, opts(11));
    rec.world!.arrivalCards.push({ card: '숨은 결함', text: '정련 설비 밸브에 숨은 제조 결함이 있었다.', kind: '불행', revealed: false, revealDay: 400, effect: { target: '산업', size: '중대' } });
    const idx = rec.world!.arrivalCards.length - 1;
    const sess = new GameSession(rec, mockCfg);
    const p0 = buildPrompt(rec, rec.initialState, emptyLedger(), [], sess.planNext());
    expect(p0.system[1]).not.toMatch(/정련 설비 밸브/);
    await sess.start();
    let revealedAt = -1;
    for (let i = 0; i < 4 && revealedAt < 0; i++) {
      const plan = sess.planNext();
      if (plan.reveals?.length) {
        expect(buildPrompt(rec, rec.segments[rec.segments.length - 1].endState, emptyLedger(), rec.segments, plan).user).toMatch(/지연 공개 카드: 숨은 결함/);
        expect(plan.cardEffects).toEqual([{ target: '산업', size: '중대' }]);
      }
      if (rec.world!.arrivalCards[idx].revealed) revealedAt = i;
      else await sess.choose('A');
    }
    expect(rec.world!.arrivalCards[idx].revealed).toBe(true);
  }, 60_000);

  it('주사위 표기: 그 값으로 성공하는 범주', () => {
    const th = thresholds(0);
    expect(diceOutcome(0.85, th)).toBe('거의확실만 성공');
    expect(diceOutcome(0.6, th)).toBe('유력까지 성공');
    expect(diceOutcome(0.97, th)).toBe('모두 실패');
    expect(diceOutcome(0.03, th)).toBe('모두 성공');
  });

  it('ERAS 기본값 표', () => {
    expect(ERAS[2070].colonists).toBe(500);
    expect(ERAS[2050].cruiseC).toBe(0.03);
  });
});
