// v0.13: 화면용 기록(결과 불변), 수송 흐름 어림, 달별 보기 상태, 상세 내용 만들기
import { describe, expect, it } from 'vitest';
import { advance, commitChoice, initState, runSim } from '../src/sim/sim';
import { RES_IDS, RES_MASS } from '../src/sim/data';
import { transportFlows } from '../src/ui/flows';
import { viewOf } from '../src/narrate/views';
import { adoptEngine, newRecord, stateAt } from '../src/narrate/record';
import { PlaySession } from '../src/narrate/session';
import type { AiConfig } from '../src/ai/config';
import {
  alertsOf, axisDetail, comfortDetail, energyDetail, facilityTip, foodDetail, laborDetail, laborInfo, popDetail, resDetail, siteTip, socialDetail,
  spaceSegs, techDetail, traceHtml, transportDetail, bodyInfo,
} from '../src/ui/details';
import { AXES } from '../src/sim/social';
import { siteFrac } from '../src/ui/sites';

const MOCK: AiConfig = { provider: 'mock', plan: 'normal', keys: {}, modelOverride: {} };

describe('화면용 기록(v0.13)', () => {
  it('거점별 순수지를 남기고, 월별 요약에 상한·사회·연구 원천·수송 부족을 더한다', () => {
    const r = runSim({ system: 'keiron', year: 2070, seed: 4, months: 12 * 40, story: { chooser: 'recommend' } });
    const s = r.state;
    expect(s.transport.net).toBeDefined();
    const ids = new Set(s.bases.map((b) => b.id));
    for (const id of Object.keys(s.transport.net!)) expect(ids.has(id)).toBe(true);
    const last = r.series[r.series.length - 1];
    expect(last.cap?.length).toBe(RES_IDS.length);
    expect(last.social?.length).toBe(6);
    expect(last.resSrc?.length).toBe(3);
    expect(last.tshort).toBeGreaterThanOrEqual(0);
  });

  it('수송 흐름은 거점의 순수지를 넘지 않고, 천체계 안에서 먼저 맞춘다', () => {
    const r = runSim({ system: 'keiron', year: 2090, seed: 2, months: 12 * 120, story: { chooser: 'recommend' } });
    const s = r.state;
    const fl = transportFlows(s);
    expect(fl.length).toBeGreaterThan(0);
    const out = new Map<string, number>();
    const inn = new Map<string, number>();
    for (const f of fl) {
      expect(f.from).not.toBe(f.to);
      let t = 0;
      for (const [r2, v] of Object.entries(f.res)) {
        expect(v).toBeGreaterThan(0);
        t += v! * RES_MASS[r2 as keyof typeof RES_MASS];
        out.set(`${f.from}:${r2}`, (out.get(`${f.from}:${r2}`) ?? 0) + v!);
        inn.set(`${f.to}:${r2}`, (inn.get(`${f.to}:${r2}`) ?? 0) + v!);
      }
      expect(f.t).toBeCloseTo(t, 6);
      expect(f.prop).toBeGreaterThanOrEqual(0);
    }
    const net = s.transport.net!;
    for (const [k, v] of out) {
      const [id, r2] = k.split(':');
      expect(v).toBeLessThanOrEqual((net[id]?.[r2 as keyof (typeof net)[string]] ?? 0) + 1e-6);
    }
    for (const [k, v] of inn) {
      const [id, r2] = k.split(':');
      expect(v).toBeLessThanOrEqual(-(net[id]?.[r2 as keyof (typeof net)[string]] ?? 0) + 1e-6);
    }
  }, 60_000);
});

describe('달별 보기 상태', () => {
  it('보기 상태는 지금 상태와 떨어져 있다(쌓이는 기록만 함께 쓴다)', () => {
    const s = initState({ system: 'keiron', year: 2050, seed: 1, story: { chooser: 'external' } });
    advance(s);
    const v = viewOf(s);
    const pop = v.people.cohorts.reduce((a, b) => a + b, 0);
    const space = v.bases[0].space;
    commitChoice(s, 0, 'x');
    advance(s);
    expect(v.people.cohorts.reduce((a, b) => a + b, 0)).toBe(pop);
    expect(v.bases[0].space).toBe(space);
    expect(v.world).toBe(s.world);
    expect(v.events).toBe(s.events);
    expect(v.story?.segments.length).toBe(0);
  });

  it('진행하며 달마다 남기고, 지운 장은 기록으로 다시 계산해 채운다', async () => {
    const rec = newRecord({ seed: 8, year: 2070, system: 'keiron', story: { options: '2-3' } }, { autoDecide: 'recommend', holdSec: 10, holdInfinite: false, pregenerate: false }, { provider: 'mock', model: 'mock' }, 't');
    const ses = new PlaySession(rec, MOCK, { save: async () => undefined, sleep: async () => undefined });
    await ses.start();
    while (rec.chapters.length < 7) await ses.autoChoose();
    const last = rec.chapters[rec.chapters.length - 1];
    for (let m = last.from; m <= last.to; m++) expect(ses.views.has(m)).toBe(true);
    // 앞 장은 지워졌다
    const old = rec.chapters[1];
    expect(ses.views.has(old.from + 1)).toBe(false);
    const m = old.from + 1;
    const v = ses.viewAt(m);
    expect(v.exact).toBe(true);
    expect(v.state.m).toBe(m);
    const ref = stateAt(rec, m).state;
    expect(v.state.bases.map((b) => [b.id, Math.round(b.space)])).toEqual(ref.bases.map((b) => [b.id, Math.round(b.space)]));
    const sm = rec.series.find((x) => x.m === m)!;
    expect(Math.round(v.state.people.cohorts.reduce((a, b) => a + b, 0))).toBe(Math.round(sm.pop[0] + sm.pop[1] + sm.pop[2]));
    ses.destroy();
  }, 60_000);
});

describe('0.12.3 기록', () => {
  // v0.14에서 계산이 바뀌어 같은 엔진 목록을 새로 시작했다: 0.12.3·0.13 기록은 이제 기준을 옮긴다
  it('계산이 다른 엔진(0.12.3) 기록은 기준을 지금 달로 옮기고, 그 앞 달은 가장 가까운 스냅숏을 돌려준다', async () => {
    const rec = newRecord({ seed: 5, year: 2050, system: 'keiron', story: { options: 2 } }, { autoDecide: 'recommend', holdSec: 10, holdInfinite: false, pregenerate: false }, { provider: 'mock', model: 'mock' }, 't');
    const ses = new PlaySession(rec, MOCK, { save: async () => undefined, sleep: async () => undefined });
    await ses.start();
    while (rec.chapters.length < 3) await ses.autoChoose();
    ses.destroy();
    rec.engine = '0.12.3';
    expect(adoptEngine(rec)).toBe(true);
    expect(rec.replayFromM).toBe(rec.current.m);
    expect(stateAt(rec, 7).exact).toBe(false);
  }, 60_000);
});

describe('상세 내용(상단 바 펼침·거점 상세·사회 호버)', () => {
  it('큰 판 후반 상태에서도 모든 상세를 만든다', () => {
    const r = runSim({ system: 'keiron', year: 2090, seed: 3, months: 12 * 150, story: { chooser: 'affinity' } });
    const s = r.state;
    const all = [
      popDetail(s, r.series), resDetail(s, 'basic', r.series), resDetail(s, 'derived', r.series), foodDetail(s), energyDetail(s), laborDetail(s), techDetail(s, r.series), transportDetail(s), comfortDetail(s),
      ...(['morale', 'cohesion', 'legitimacy', 'polarization'] as const).map((k) => socialDetail(s, k)),
      ...AXES.map((k) => axisDetail(s, k)),
      ...Object.keys(s.world.bodies).map((id) => bodyInfo(s, id)),
    ];
    for (const x of all) {
      expect(x.length).toBeGreaterThan(10);
      expect(x).not.toMatch(/NaN|undefined/);
    }
    for (const b of s.bases) {
      for (const f of Object.values(b.fac)) expect(facilityTip(s, b, f)).not.toMatch(/NaN|undefined/);
      const segs = spaceSegs(s, b);
      const w = segs.reduce((a, x) => a + x.w, 0);
      expect(w).toBeGreaterThan(0.5);
    }
    for (const st of s.sites) {
      expect(siteTip(s, st)).not.toMatch(/NaN|undefined/);
      expect(siteFrac(st)).toBeGreaterThanOrEqual(0);
      expect(siteFrac(st)).toBeLessThanOrEqual(1);
    }
    expect(laborInfo(s).free).toBeGreaterThanOrEqual(0);
    expect(laborInfo(s).free).toBeLessThanOrEqual(1);
    expect(Array.isArray(alertsOf(s))).toBe(true);
    const tr = s.events.find((e) => e.trace)?.trace;
    expect(traceHtml(tr)).toMatch(/<table/);
  }, 60_000);

  it('사회 호버는 지표를 만든 항(목표)과 영향을 보인다', () => {
    const r = runSim({ system: 'keiron', year: 2070, seed: 6, months: 12 * 30, story: { chooser: 'affinity' } });
    const s = r.state;
    const m = socialDetail(s, 'morale');
    expect(m).toMatch(/목표/);
    expect(m).toMatch(/산출/);
    expect(socialDetail(s, 'cohesion')).toMatch(/한 단계 낮출 확률/);
    expect(socialDetail(s, 'legitimacy')).toMatch(/반영률/);
    // 항의 합이 목표다
    const t = s.social!.terms!.morale;
    const sum = Math.max(0, Math.min(100, Object.values(t).reduce((a, b) => a + b, 0)));
    expect(m).toContain(sum.toFixed(1));
  });
});

describe('v0.13.1: 자동으로 고른 선택 기록', () => {
  it('기록된 선택마다 질문·선택안(AI 문장)·고른 안·고른 방식을 찾는다', async () => {
    const { choiceView } = await import('../src/ui/choiceLog');
    const rec = newRecord({ seed: 12, year: 2070, system: 'keiron', story: { options: '2-3' } }, { autoDecide: 'prob', holdSec: 10, holdInfinite: false, pregenerate: false }, { provider: 'mock', model: 'mock' }, 't');
    const ses = new PlaySession(rec, MOCK, { save: async () => undefined, sleep: async () => undefined });
    await ses.start();
    while (rec.chapters.length < 5) await ses.autoChoose();
    ses.destroy();
    expect(rec.choices.length).toBe(4);
    for (const c of rec.choices) {
      expect(c.by).toBe('auto-prob');
      const v = choiceView(rec, c);
      expect(v.options.length).toBeGreaterThanOrEqual(2);
      expect(v.options[c.idx]).toBeDefined();
      expect(v.seg?.chosen).toBe(c.policy);
      const ch = rec.chapters.find((x) => x.choiceSeg === c.seg)!;
      expect(v.options[c.idx].label).toBe(ch.narration.options?.[c.idx]?.label ?? v.seg!.options![c.idx].label);
      expect(v.question.length).toBeGreaterThan(0);
    }
  }, 60_000);
});
