// 진행 세션(v0.12): 구간 계산 → AI 서술 → (화면 재생) → 선택 → 다음 구간.
// 결정 1: 장(章)은 계산되자마자 코드 사건으로 보이고, AI 문장은 도착하는 대로 채운다.
// 미리 생성(옵션): 선택 카드가 뜨면 선택안마다 다음 장을 계산·서술해 둔다.

import { modelOf, type AiConfig } from '../ai/config';
import { AiError, type AiErrorKind } from '../ai/providers';
import { log } from '../app/log';
import { advance, commitChoice, endByPlayer } from '../sim/sim';
import { pendingChoice } from '../sim/story/engine';
import { rng } from '../sim/rng';
import type { MonthSummary, SimState } from '../sim/types';
import type { SegmentRecord } from '../sim/story/types';
import { buildPacket, dateLabel, worldBlock } from './brief';
import { narrate, type NarrateOptions } from './narrator';
import { codeNarration } from './prompt';
import { FRAME_EVERY, makeFrame, type Chapter, type ChoiceBy, type PlayRecordV4 } from './record';
import type { Packet } from './types';
import { ViewStore } from './views';

export const HISTORY_CHAPTERS = 8;
/** 반복하지 않도록 AI에 넘기는 지난 제목 수(v0.12.1) */
export const TITLE_CHAPTERS = 20;

export interface SessionDeps {
  save: (rec: PlayRecordV4) => Promise<void>;
  sleep?: NarrateOptions['sleep'];
  mock?: NarrateOptions['mock'];
}

interface Branch {
  idx: number;
  state: SimState;
  series: MonthSummary[];
  views: ViewStore;
  chapter: Chapter;
  packet: Packet;
  narrated: Promise<void>;
}

export type Busy = { kind: 'sim' } | { kind: 'ai'; attempt: number; problem?: string; waitSec?: number } | null;

export class PlaySession {
  /** 다시 시도해도 소용없는 AI 오류(하루 한도·키·잔액): AI 설정을 바꿀 때까지 코드 문장 */
  aiOff?: AiErrorKind;
  busy: Busy = null;
  private listeners = new Set<() => void>();
  private abort = new AbortController();
  private world: string;
  private branches = new Map<number, Promise<Branch>>();
  private branchFor?: number;
  private destroyed = false;
  private working?: Promise<void>;
  /** 달별 보기 상태(v0.13 화면) */
  readonly views = new ViewStore();
  private noFill = new Set<number>();

  constructor(
    readonly rec: PlayRecordV4,
    private cfg: AiConfig,
    private deps: SessionDeps,
  ) {
    this.world = worldBlock(rec.current);
  }

  get state(): SimState {
    return this.rec.current;
  }

  /** 지금 고르기를 기다리는 선택(장이 서술을 받은 뒤에만 고를 수 있다) */
  get pending(): SegmentRecord | undefined {
    return pendingChoice(this.rec.current);
  }

  get ended(): boolean {
    return !!this.rec.ended;
  }

  onChange(l: () => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  private notify(): void {
    if (!this.destroyed) this.listeners.forEach((l) => l());
  }

  destroy(): void {
    this.destroyed = true;
    this.abort.abort();
  }

  setConfig(cfg: AiConfig): void {
    this.cfg = cfg;
    this.aiOff = undefined;
    this.rec.ai = { provider: cfg.provider, model: modelOf(cfg) };
    this.notify();
  }

  /** 새 판이면 첫 장을, 이어서 하는 판이면 서술을 못 받은 마지막 장을 채운다 */
  start(): Promise<void> {
    return this.run(async () => {
      const last = this.rec.chapters[this.rec.chapters.length - 1];
      if (!last) return this.produce();
      if (last.pending) {
        const packet = buildPacket(this.state, last.from, this.rec.series);
        await this.narrateChapter(last, packet);
      }
      if (!this.ended && !this.pending) return this.produce();
      this.maybeBranches();
    });
  }

  private async run(fn: () => Promise<void>): Promise<void> {
    if (this.working) await this.working.catch(() => undefined);
    this.working = fn().catch((e) => {
      if (e instanceof AiError && e.kind === 'aborted') return;
      log.error('app', `진행 오류: ${(e as Error)?.message ?? e}`, { stack: (e as Error)?.stack });
      throw e;
    });
    return this.working;
  }

  // ---------------------------------------------------------------- 선택

  /** 선택(플레이어 또는 자동). 다음 장을 만들고 서술을 받을 때까지 기다린다 */
  choose(idx: number, by: ChoiceBy): Promise<void> {
    return this.run(async () => {
      const rec = this.pending;
      if (!rec?.options || this.ended) return;
      const opt = rec.options[idx];
      if (!opt) throw new Error(`선택안 ${idx}가 없다`);
      this.rec.choices.push({ seg: rec.i, m: this.state.m, idx, policy: opt.policy, by });
      log.info('app', `선택: 구간 ${rec.i} ${opt.label} (${by})`);
      const branch = this.branchFor === rec.i ? this.branches.get(idx) : undefined;
      this.branches.clear();
      this.branchFor = undefined;
      if (branch) {
        const b = await branch;
        this.adoptBranch(b, by, rec.i);
        await b.narrated;
        this.rec.chapters[this.rec.chapters.length - 1] = b.chapter;
        this.notify();
        await this.save();
        this.maybeBranches();
        return;
      }
      commitChoice(this.state, idx, by);
      await this.produce();
    });
  }

  /** 자동 결정의 선택안 번호(결정 3): 추천안 = 첫째, 성향 확률 = p로 주사위 */
  autoIndex(): { idx: number; by: ChoiceBy } {
    const rec = this.pending;
    if (!rec?.options) return { idx: 0, by: 'auto-recommend' };
    if (this.rec.settings.autoDecide !== 'prob') return { idx: 0, by: 'auto-recommend' };
    const u = rng(this.state.seed, '자동 결정', rec.i)();
    let acc = 0;
    for (let i = 0; i < rec.options.length; i++) {
      acc += rec.options[i].p;
      if (u < acc) return { idx: i, by: 'auto-prob' };
    }
    return { idx: rec.options.length - 1, by: 'auto-prob' };
  }

  autoChoose(): Promise<void> {
    const a = this.autoIndex();
    return this.choose(a.idx, a.by);
  }

  /**
   * 여기서 끝내기(v0.14 결말 '중단'): 기다리던 선택을 거두고 결말 장을 만든다.
   * 결말 장은 선택 없이 AI가 마지막 장면과 에필로그를 쓴다.
   */
  endHere(): Promise<void> {
    return this.run(async () => {
      if (this.ended) return;
      const s = this.state;
      if (s.story?.pending && s.story.pending.idx === undefined) s.story.pending = undefined;
      this.branches.clear();
      this.branchFor = undefined;
      endByPlayer(s);
      log.info('app', `여기서 끝내기: ${dateLabel(s, s.m)}`);
      await this.produce();
    });
  }

  // ---------------------------------------------------------------- 장 만들기

  private async produce(): Promise<void> {
    this.busy = { kind: 'sim' };
    this.notify();
    const s = this.state;
    const from = this.lastTo();
    const t0 = performance.now();
    if (!this.views.has(s.m)) this.views.put(s);
    advance(s, this.rec.series, Infinity, (st) => this.views.put(st));
    this.pruneViews();
    const { chapter, packet } = this.makeChapter(s, from, this.rec.chapters.length);
    // 여기서 끝내기로 만든 결말 장은 앞 장과 같은 구간 번호를 받을 수 있다(장 번호는 겹치지 않게)
    const prevSeg = this.rec.chapters[this.rec.chapters.length - 1]?.seg;
    if (prevSeg !== undefined && chapter.seg <= prevSeg) chapter.seg = packet.seg = prevSeg + 1;
    if (chapter.choiceSeg !== undefined && this.rec.chapters.length % FRAME_EVERY === 0) this.rec.frames.push(makeFrame(s, chapter.choiceSeg));
    this.rec.chapters.push(chapter);
    if (s.ended) this.rec.ended = { ...s.ended };
    log.info('app', `장 ${chapter.seg}: ${dateLabel(s, from)} ~ ${dateLabel(s, packet.to - 1)} 계산 ${Math.round(performance.now() - t0)}ms`);
    this.notify();
    await this.save();
    await this.narrateChapter(chapter, packet);
    this.maybeBranches();
  }

  private lastTo(): number {
    return this.rec.chapters[this.rec.chapters.length - 1]?.to ?? 0;
  }

  private makeChapter(s: SimState, from: number, _n: number): { chapter: Chapter; packet: Packet } {
    const packet = buildPacket(s, from, this.rec.series);
    const chapter: Chapter = {
      seg: packet.seg,
      from,
      to: packet.to,
      narration: codeNarration(packet),
      pending: true,
      choiceSeg: packet.choice?.seg,
      ending: packet.ending,
    };
    return { chapter, packet };
  }

  private titles(before: number): string[] {
    return this.rec.chapters
      .filter((c) => c.to <= before && !c.pending && c.narration.source === 'ai')
      .slice(-TITLE_CHAPTERS)
      .map((c) => c.narration.title);
  }

  private history(before: number): { seg: number; date: string; summary: string }[] {
    const s = this.state;
    return this.rec.chapters
      .filter((c) => c.to <= before && !c.pending)
      .slice(-HISTORY_CHAPTERS)
      .map((c) => ({ seg: c.seg, date: `${dateLabel(s, c.from).split(' · ')[0]}~${dateLabel(s, Math.max(c.from, c.to - 1)).split(' · ')[0]}`, summary: c.narration.summary }));
  }

  private async narrateChapter(ch: Chapter, packet: Packet, branch?: string): Promise<void> {
    if (this.rec.settings.noAi) {
      ch.narration = codeNarration(packet, 0, 'AI 없이 보기');
      ch.pending = false;
      if (!branch) this.busy = null;
      this.notify();
      if (!branch) await this.save();
      return;
    }
    if (this.aiOff) {
      ch.narration = codeNarration(packet, 0, `AI를 쓰지 않는다(${this.aiOff})`);
      ch.pending = false;
      this.rec.usage.fallbacks++;
      if (!branch) this.busy = null;
      this.notify();
      await this.save();
      return;
    }
    if (!branch) {
      this.busy = { kind: 'ai', attempt: 1 };
      this.notify();
    }
    const res = await narrate(this.cfg, this.world, packet, this.history(packet.from), {
      titles: this.titles(packet.from),
      game: this.rec.id,
      signal: this.abort.signal,
      sleep: this.deps.sleep,
      mock: this.deps.mock,
      branch,
      onAttempt: (attempt, problem, waitSec) => {
        if (branch) return;
        this.busy = { kind: 'ai', attempt, problem, waitSec };
        this.notify();
      },
    });
    ch.narration = res.narration;
    ch.pending = false;
    const u = this.rec.usage;
    const t = res.narration.tokens;
    u.calls += res.narration.attempts;
    if (t) {
      u.input += t.input + t.cacheRead + t.cacheWrite;
      u.output += t.output;
    }
    u.costUsd += res.narration.costUsd ?? 0;
    if (res.narration.source === 'code') u.fallbacks++;
    if (res.fatal) this.aiOff = res.fatal;
    if (!branch) this.busy = null;
    this.notify();
    if (!branch) await this.save();
  }

  // ---------------------------------------------------------------- 미리 생성(옵션)

  private maybeBranches(): void {
    const rec = this.pending;
    if (!this.rec.settings.pregenerate || !rec?.options || this.aiOff || this.destroyed) return;
    if (this.branchFor === rec.i) return;
    this.branchFor = rec.i;
    this.branches.clear();
    const n = this.rec.chapters.length;
    rec.options.forEach((_, idx) => {
      const p = new Promise<Branch>((resolve) => {
        // 화면이 먼저 그려지도록 한 박자 뒤에 계산한다
        setTimeout(() => resolve(this.makeBranch(idx, n)), 0);
      });
      p.catch(() => undefined);
      this.branches.set(idx, p);
    });
  }

  private makeBranch(idx: number, n: number): Branch {
    const s = structuredClone(this.state);
    const series: MonthSummary[] = [];
    const views = new ViewStore();
    commitChoice(s, idx, 'player');
    const from = this.lastTo();
    advance(s, series, Infinity, (st) => views.put(st));
    const fullSeries = [...this.rec.series, ...series];
    const packet = buildPacket(s, from, fullSeries);
    const chapter: Chapter = { seg: packet.seg, from, to: packet.to, narration: codeNarration(packet), pending: true, choiceSeg: packet.choice?.seg, ending: packet.ending };
    const b: Branch = { idx, state: s, series, views, chapter, packet, narrated: Promise.resolve() };
    b.narrated = this.narrateChapter(chapter, packet, `미리 생성 ${String.fromCharCode(65 + idx)}`).catch(() => {
      chapter.pending = false;
    });
    void n;
    return b;
  }

  private adoptBranch(b: Branch, by: ChoiceBy, seg: number): void {
    // 미리 생성한 줄기는 'player'로 넣었다. 실제로 고른 방식으로 고쳐 적는다
    const st = b.state.story;
    const segRec = st?.segments.find((x) => x.i === seg) ?? (st?.cur?.i === seg ? st.cur : undefined);
    if (segRec) segRec.chooser = by;
    const n = this.rec.chapters.length;
    this.rec.current = b.state;
    this.rec.series.push(...b.series);
    this.views.merge(b.views);
    this.pruneViews();
    if (b.chapter.choiceSeg !== undefined && n % FRAME_EVERY === 0) this.rec.frames.push(makeFrame(b.state, b.chapter.choiceSeg));
    this.rec.chapters.push(b.chapter);
    if (b.state.ended) this.rec.ended = { ...b.state.ended };
    this.notify();
  }

  // ---------------------------------------------------------------- 달별 보기 상태(v0.13)

  /** 최근 장 몇 개의 보기 상태만 남긴다 */
  private pruneViews(): void {
    const ch = this.rec.chapters;
    const keep = ch[Math.max(0, ch.length - 3)]?.from ?? 0;
    this.views.prune(keep);
  }

  /**
   * 화면이 그릴 달 m의 상태. 남겨 둔 것이 없으면 기록으로 다시 계산한다(이어서 하기).
   * exact: false면 그 달을 다시 만들 수 없어 가장 가까운 상태(대개 장 끝)를 돌려준 것이다.
   */
  viewAt(m: number): { state: SimState; exact: boolean } {
    const v = this.views.get(m);
    if (v) return { state: v, exact: true };
    // 결말 장은 끝난 달 다음 달까지 덮는다(끝난 상태가 곧 그 달의 상태다)
    if (m >= this.state.m) return { state: this.state, exact: m === this.state.m || !!this.state.ended };
    const ch = this.rec.chapters.find((c) => c.from <= m && m <= c.to);
    if (ch && !this.noFill.has(ch.seg)) {
      const t0 = performance.now();
      const ok = this.views.fill(this.rec, ch.from, ch.to);
      log.info('app', `보기 상태 다시 계산: ${ch.from}~${ch.to}개월 ${ok ? '완료' : '불가'} ${Math.round(performance.now() - t0)}ms`);
      if (!ok) this.noFill.add(ch.seg);
      const v2 = this.views.get(m);
      if (v2) return { state: v2, exact: true };
    }
    return { state: this.state, exact: false };
  }

  private async save(): Promise<void> {
    this.rec.savedAt = new Date().toISOString();
    try {
      await this.deps.save(this.rec);
    } catch (e) {
      log.error('app', `저장 실패: ${(e as Error)?.message ?? e}`);
    }
  }
}
