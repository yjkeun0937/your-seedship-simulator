// 한 판의 진행: 구간 계획 → 프롬프트 → AI 호출 → 검산(위반이면 한 번 다시 요청, 그래도 어기면 코드가 수치를 고침) → 기록에 붙이기.
// 선택지가 나오면 플레이어의 선택(또는 자동 결정)을 기다리고, 미리 생성이 켜져 있으면 선택안별 다음 구간을 미리 만든다.

import type { Choice, Ending, Ledger, PlayRecord, Segment, SegmentAi, State } from '../core/types';
import { DAYS_PER_YEAR } from '../core/time';
import { log, type AiCallData } from '../core/log';
import { modelOf, type AiConfig } from '../ai/config';
import { AiError, AI_ERROR_TEXT, callAi, type AiMessage, type Tokens } from '../ai/providers';
import { buildPrompt, foodLine, thawLine, type SegmentPlan } from './prompt';
import { choiceRetryInstruction, retryInstruction } from './promptText';
import { parseJsonLines } from './parse';
import { checkSegment, emptyLedger, type CheckResult } from './check';
import { previewSegment } from '../core/demography';
import { growthRef } from './growth';
import { rollDice, thresholds } from './dice';
import { mockSegmentText } from './mock';
import { cardsRevealing } from './conditions';
import { planSeed } from './seedship';
import { saveRecord } from '../core/store';

export type SessionStatus =
  | { kind: 'generating'; label: string }
  | { kind: 'ready' }
  | {
      kind: 'error';
      message: string;
      detail?: string;
      aiKind?: AiError['kind'];
      retryAfterSec?: number;
      /** 0.2.2: 자동 재시도 예정 시각(ms, Date.now 기준). 없으면 사용자의 결정을 기다린다. */
      autoRetryAt?: number;
      /** 연속 실패 횟수 */
      failCount?: number;
    }
  | { kind: 'ended' };

/** 검산을 끝내 통과하지 못했을 때 */
export class GenError extends Error {
  constructor(message: string, readonly detail: string[]) {
    super(message);
  }
}

interface GenResult {
  segment: Segment;
  ending?: Ending;
  ai: SegmentAi;
  /** 0.3.1: 이 구간에서 드러난 지연 공개 카드 번호 */
  reveals?: number[];
}

const MAX_TOKENS = 16000;
/** '2~3개' 설정에서 선택안을 3개로 내는 구간의 비율(0.2.3: 코드가 굴린다) */
export const THREE_OPTION_RATE = 0.5;
const RAW_LIMIT = 60_000;

export class GameSession {
  status: SessionStatus = { kind: 'ready' };
  private listeners = new Set<() => void>();
  private segListeners = new Set<(seg: Segment) => void>();
  private branches = new Map<string, Promise<GenResult | Error>>();
  private abort = new AbortController();
  private retryFn: (() => void) | null = null;
  private autoTimer: ReturnType<typeof setTimeout> | null = null;
  private destroyed = false;

  /** 0.2.2: 구간 생성이 실패하면 이 시간 뒤 자동으로 다시 시도한다. 연속 MAX_AUTO_FAILS번 실패하면 사용자를 기다린다. */
  static autoRetryMs = 10_000;
  static readonly MAX_AUTO_FAILS = 3;

  constructor(
    readonly rec: PlayRecord,
    private cfg: AiConfig,
  ) {}

  onChange(l: () => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  onSegment(l: (seg: Segment) => void): () => void {
    this.segListeners.add(l);
    return () => this.segListeners.delete(l);
  }

  private set(st: SessionStatus) {
    this.status = st;
    this.listeners.forEach((l) => l());
  }

  get pendingChoice(): Choice | null {
    const last = this.rec.segments[this.rec.segments.length - 1];
    return last?.choice && !last.choice.chosen ? last.choice : null;
  }

  get ended(): boolean {
    return this.rec.status === 'finished';
  }

  destroy(): void {
    this.destroyed = true;
    this.clearAutoRetry();
    this.abort.abort();
  }

  private clearAutoRetry(): void {
    if (this.autoTimer) clearTimeout(this.autoTimer);
    this.autoTimer = null;
  }

  // ---------------------------------------------------------------- 시작·선택·재시도

  /** 첫 구간을 만든다 */
  async start(): Promise<void> {
    if (this.rec.segments.length) return;
    await this.advance(undefined);
  }

  /** 선택(optionId가 없으면 자동 결정). 다음 구간이 붙거나 오류가 나면 끝난다. */
  async choose(optionId: string | null): Promise<void> {
    const last = this.rec.segments[this.rec.segments.length - 1];
    const c = last?.choice;
    if (!c || c.chosen) return;
    if (optionId) {
      c.chosen = optionId;
      c.auto = false;
    } else {
      const rule = this.rec.settings.autoDecide ?? 'prob';
      c.auto = true;
      c.autoRule = rule;
      if (rule === 'ai') c.chosen = c.recommended ?? c.options[0].id;
      else {
        const roll = Math.random();
        c.autoRoll = Number(roll.toFixed(3));
        let acc = 0;
        c.chosen = c.options[c.options.length - 1].id;
        for (const o of c.options) {
          acc += o.p ?? 1 / c.options.length;
          if (roll < acc) {
            c.chosen = o.id;
            break;
          }
        }
      }
    }
    log.info('ai', c.auto ? '자동 결정' : '플레이어 선택', { game: this.rec.id, segment: last.index, chosen: c.chosen, rule: c.autoRule, roll: c.autoRoll });
    void this.save();
    await this.advance(c.chosen);
  }

  /** AI 설정을 바꿨을 때(키 갱신 등). 바뀐 모델은 구간마다 기록된다. */
  setConfig(cfg: AiConfig): void {
    this.cfg = cfg;
  }

  get config(): AiConfig {
    return this.cfg;
  }

  /** 지금 다시 시도(자동 재시도를 기다리지 않는다). 연속 실패 횟수는 처음부터 센다. */
  retry(): void {
    this.clearAutoRetry();
    const f = this.retryFn;
    this.retryFn = null;
    f?.();
  }

  /** '이 판 여기서 끝내기' */
  finish(): void {
    this.clearAutoRetry();
    this.retryFn = null;
    this.abort.abort();
    this.abort = new AbortController();
    const last = this.rec.segments[this.rec.segments.length - 1];
    if (last?.choice && !last.choice.chosen) delete last.choice;
    this.discardBranches(null);
    this.rec.ending = { type: '중단', title: '여기서 멈춘 이야기', text: '관전자가 이 연대기를 여기서 덮었다. 개척민의 삶은 기록 밖에서 이어진다.' };
    this.rec.status = 'finished';
    log.info('ai', '판 끝내기', { game: this.rec.id, segments: this.rec.segments.length });
    void this.save();
    this.set({ kind: 'ended' });
  }

  // ---------------------------------------------------------------- 진행

  private async advance(chosen: string | undefined): Promise<void> {
    let fails = 0;
    const run = async (): Promise<void> => {
      try {
        let res: GenResult | Error | undefined;
        if (chosen && this.branches.has(chosen)) {
          this.set({ kind: 'generating', label: '미리 만든 다음 구간을 확인하는 중' });
          res = await this.branches.get(chosen)!;
          if (res instanceof Error) log.warn('ai', '미리 만든 분기가 실패해 다시 만든다', { branch: chosen, err: res.message });
        }
        this.discardBranches(chosen ?? null);
        if (!res || res instanceof Error) {
          const plan = this.planNext();
          this.set({ kind: 'generating', label: `구간 ${plan.index + 1} 생성 중` });
          res = await this.generate(plan, chosen ? 'main' : 'first');
        }
        if (this.destroyed) return;
        this.append(res);
      } catch (e) {
        if (this.destroyed || (e instanceof AiError && e.kind === 'aborted')) return;
        fails++;
        const st = errorStatus(e) as Extract<SessionStatus, { kind: 'error' }>;
        st.failCount = fails;
        // 기다려서 나아질 수 있는 실패면 10초 뒤 자동으로 다시 시도한다(연속 3번째 실패부터는 사용자를 기다린다)
        const waitMs = Math.max(GameSession.autoRetryMs, (e instanceof AiError && e.retryAfterSec ? e.retryAfterSec : 0) * 1000);
        if (fails < GameSession.MAX_AUTO_FAILS && autoRetryable(e) && waitMs <= 120_000) {
          st.autoRetryAt = Date.now() + waitMs;
          log.warn('ai', `구간 생성 실패 ${fails}회: ${Math.round(waitMs / 1000)}초 뒤 자동 재시도`, { game: this.rec.id, err: st.detail?.slice(0, 200) ?? st.message });
          this.retryFn = () => {
            fails = 0;
            void run();
          };
          this.clearAutoRetry();
          this.autoTimer = setTimeout(() => {
            this.autoTimer = null;
            if (this.destroyed || this.status !== st) return;
            this.retryFn = null;
            void run();
          }, waitMs);
          this.set(st);
          return;
        }
        if (fails >= GameSession.MAX_AUTO_FAILS) log.warn('ai', `구간 생성 ${fails}회 연속 실패: 사용자의 결정을 기다린다`, { game: this.rec.id });
        this.retryFn = () => {
          fails = 0;
          void run();
        };
        this.set(st);
      }
    };
    await run();
  }

  /** 다음 구간 계획: 길이(설정 범위 안에서 무작위), 주사위, 방금의 선택 */
  planNext(branchChoice?: string): SegmentPlan {
    const segs = this.rec.segments;
    const last = segs[segs.length - 1];
    const startDay = last ? last.endDay : 0;
    const [minY, maxY] = this.rec.settings.segmentYears;
    const years = minY + Math.random() * (maxY - minY);
    const limit = this.rec.settings.maxYears * DAYS_PER_YEAR;
    let endDay = Math.round(startDay + years * DAYS_PER_YEAR);
    let lastSegment = false;
    if (endDay >= limit - 30) {
      endDay = Math.round(limit);
      lastSegment = true;
    }
    const c = last?.choice;
    const chosenId = branchChoice ?? c?.chosen;
    const opt = c?.options.find((o) => o.id === chosenId);
    const base = last ? last.endState : this.rec.initialState;
    const plan0 = { index: segs.length, startDay, endDay } as SegmentPlan;
    return {
      index: segs.length,
      startDay,
      endDay,
      dice: rollDice(10, Math.random, Object.values(thresholds(this.rec.world?.conditions.D ?? 0))),
      ...(c && opt ? { lastChoice: { question: c.question, label: opt.label, auto: branchChoice ? false : c.auto, weight: c.weight } } : {}),
      optionCount: this.rec.settings.optionCount,
      optionN: this.rec.settings.optionCount === '2' ? 2 : Math.random() < THREE_OPTION_RATE ? 3 : 2,
      lastSegment,
      demo: previewSegment(this.rec, segs.length, startDay, endDay),
      growth: growthRef(this.rec, last ? last.endState : this.rec.initialState, startDay, endDay),
      wombMax: Math.floor(((this.rec.world?.ship.wombs ?? 40) * (endDay - startDay)) / DAYS_PER_YEAR / 0.75),
      food: foodLine(this.rec, base, plan0, last),
      thaw: thawLine(this.rec, base),
      ...(() => {
        const sp = planSeed(this.rec, base, last, chosenId, startDay, endDay, lastSegment);
        return sp ? { seed: sp } : {};
      })(),
      ...(() => {
        const rv = cardsRevealing(this.rec, startDay, endDay);
        if (!rv.length) return {};
        return {
          reveals: rv.map(({ c, i }) => ({ index: i, card: c.card, text: c.text })),
          cardEffects: rv.flatMap(({ c }) => (c.effect ? [c.effect] : [])),
        };
      })(),
    };
  }

  private baseState(): State {
    const segs = this.rec.segments;
    return segs.length ? segs[segs.length - 1].endState : this.rec.initialState;
  }

  private baseLedger(): Ledger {
    const segs = this.rec.segments;
    for (let i = segs.length - 1; i >= 0; i--) if (segs[i].ledger) return segs[i].ledger!;
    return emptyLedger();
  }

  /** AI를 불러 한 구간을 만든다. 규칙 위반이면 한 번 다시 요청하고, 그래도 어기면 코드가 수치를 고친다. */
  async generate(plan: SegmentPlan, branch: string): Promise<GenResult> {
    const rec = this.rec;
    const base = this.baseState();
    const ledger = this.baseLedger();
    // 선택이 아직 안 된 마지막 구간(미리 생성 중)도 이야기와 상태의 앞 구간이므로 넣는다
    const history = rec.segments.slice();
    const prompt = buildPrompt(rec, base, ledger, history, plan);
    const ctx = { rec, base, baseLedger: ledger, plan, history };
    const messages: AiMessage[] = [{ role: 'user', content: prompt.user }];
    const total: Tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    let cost = 0;
    let ms = 0;
    let model = modelOf(this.cfg);
    let retries = 0;
    let result: CheckResult | null = null;
    const signal = this.abort.signal;
    // 0.3: 첫 시도에서 choice 줄만 문제였으면 choice 줄만 다시 받아 첫 출력에 붙인다
    let firstObjects: Record<string, unknown>[] | null = null;

    for (let attempt = 0; attempt < 2; attempt++) {
      const resp = await this.callWithServerRetry({
        system: prompt.system,
        messages,
        maxTokens: MAX_TOKENS,
        attempt,
        signal,
        mock: (a) => mockSegmentText({ rec, base, ledger, plan }, a, this.cfg.plan === 'flaky', firstObjects !== null),
      }, plan, branch, attempt);
      total.input += resp.tokens.input;
      total.output += resp.tokens.output;
      total.cacheRead += resp.tokens.cacheRead;
      total.cacheWrite += resp.tokens.cacheWrite;
      cost += resp.costUsd;
      ms += resp.ms;
      model = resp.model;
      const parsed = parseJsonLines(resp.text);
      if (parsed.fixed?.length) log.warn('validate', `구간 ${plan.index + 1}: AI 출력의 JSON 문법 실수를 고쳐 읽었다`, { branch, fixed: parsed.fixed });
      if (firstObjects && !parsed.objects.some((o) => o.type === 'state')) {
        // choice 줄만 다시 받았다: 첫 출력의 사건·상태·대장에 새 choice(또는 ending)를 붙인다
        const tail = parsed.objects.filter((o) => o.type === 'choice' || o.type === 'ending');
        parsed.objects = [...firstObjects.filter((o) => o.type !== 'choice' && o.type !== 'ending'), ...tail];
        parsed.errors = parsed.errors.filter(() => !tail.length);
      }
      // 0.3.1: 사건 줄 하나를 읽지 못한 것(로그: 따옴표 실수)은 그 사건만 빼고 다시 요청하지 않는다
      const lostEvents = parsed.objects.some((o) => o.type === 'state') ? parsed.errors.filter((e) => /^JSON 객체를 읽지 못했다: \{\s*"type"\s*:\s*"event"/.test(e)) : [];
      if (lostEvents.length) parsed.errors = parsed.errors.filter((e) => !lostEvents.includes(e));
      result = checkSegment(parsed.objects, ctx, false);
      if (lostEvents.length) result.repairs.push(...lostEvents.map((e) => `읽지 못한 사건 줄을 뺐다: ${e.slice(18, 120)}`));
      const errs = [...parsed.errors, ...result.fatal, ...result.errors];
      log.info('validate', `구간 ${plan.index + 1} 검산(${attempt === 0 ? '첫 시도' : '다시 요청'})`, {
        game: rec.id, segment: plan.index, branch, errors: errs.length, warnings: result.warnings.length,
      });
      if (errs.length) log.warn('validate', `구간 ${plan.index + 1} 규칙 위반 ${errs.length}건`, { branch, errors: errs.slice(0, 20) });
      if (!errs.length) break;
      if (attempt === 0) {
        retries = 1;
        if (result.choiceOnly && !result.fatal.length && result.segment) {
          firstObjects = parsed.objects;
          log.info('validate', `구간 ${plan.index + 1}: choice 줄만 다시 요청한다`, { branch });
          messages.push({ role: 'assistant', content: resp.text }, { role: 'user', content: choiceRetryInstruction(errs.slice(0, 5), plan.optionN ?? 2) });
        } else messages.push({ role: 'assistant', content: resp.text }, { role: 'user', content: retryInstruction(errs.slice(0, 15)) });
        continue;
      }
      // 두 번째도 어겼다: 고칠 수 있는 것은 코드가 고친다
      if (result.fatal.length || !parsed.objects.length) throw new GenError('AI 출력을 기록으로 옮기지 못했다', [...parsed.errors, ...result.fatal]);
      result = checkSegment(parsed.objects, ctx, true);
      if (!result.segment) throw new GenError('AI 출력을 기록으로 옮기지 못했다', result.fatal);
      log.warn('validate', `구간 ${plan.index + 1}: 코드가 수치를 고쳤다`, { branch, repairs: result.repairs });
    }
    if (!result?.segment) throw new GenError('AI 출력을 기록으로 옮기지 못했다', result?.fatal ?? []);
    if (result.repairs.length) log.info('validate', `구간 ${plan.index + 1} 코드 보정 ${result.repairs.length}건`, { branch, repairs: result.repairs.slice(0, 30) });
    if (result.warnings.length) log.info('validate', `구간 ${plan.index + 1} 경고 ${result.warnings.length}건`, { branch, warnings: result.warnings.slice(0, 30) });
    const seg = result.segment;
    seg.model = model;
    const ai: SegmentAi = {
      provider: this.cfg.provider,
      model,
      tokens: total,
      costUsd: cost,
      ms,
      retries,
      ...(result.repairs.length ? { repaired: true } : {}),
      warnings: result.warnings.length,
    };
    seg.ai = ai;
    return { segment: seg, ending: result.ending, ai, ...(plan.reveals?.length ? { reveals: plan.reveals.map((x) => x.index) } : {}) };
  }

  /** 서버 혼잡·연결 실패는 3초 뒤 한 번 더 시도한다(규칙 위반 재요청과는 별개) */
  private async callWithServerRetry(req: Parameters<typeof callAi>[1], plan: SegmentPlan, branch: string, attempt: number) {
    for (let k = 0; ; k++) {
      try {
        const r = await callAi(this.cfg, req);
        this.account(r.tokens, r.costUsd, r.ms, plan, branch, attempt, r.model, true);
        log.debug('ai', 'AI 원문', {
          segment: plan.index,
          branch,
          prompt: req.messages[req.messages.length - 1].content.slice(0, RAW_LIMIT),
          response: r.text.slice(0, RAW_LIMIT),
        });
        return r;
      } catch (e) {
        const err = e instanceof AiError ? e : new AiError('network', String(e));
        if (err.kind !== 'aborted') {
          const partial = (e as { partial?: { tokens: Tokens } }).partial;
          this.account(partial?.tokens ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, 0, 0, plan, branch, attempt, modelOf(this.cfg), false, err);
        }
        if (k === 0 && (err.kind === 'server' || err.kind === 'network')) {
          await new Promise((r) => setTimeout(r, 3000));
          if (req.signal?.aborted) throw new AiError('aborted', '취소');
          continue;
        }
        throw err;
      }
    }
  }

  private account(t: Tokens, cost: number, ms: number, plan: SegmentPlan, branch: string, attempt: number, model: string, ok: boolean, err?: AiError) {
    const u = (this.rec.usage ??= { calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0, unusedCostUsd: 0, ms: 0 });
    u.calls++;
    u.input += t.input;
    u.output += t.output;
    u.cacheRead += t.cacheRead;
    u.cacheWrite += t.cacheWrite;
    u.costUsd += cost;
    u.ms += ms;
    const data: AiCallData = {
      provider: this.cfg.provider,
      model,
      game: this.rec.id,
      segment: plan.index,
      branch,
      tokens: t,
      ms,
      costUsd: Number(cost.toFixed(6)),
      retries: attempt,
      ok,
      ...(err ? { error: `${err.kind}: ${err.message}` } : {}),
    };
    if (ok) log.info('ai', 'AI 호출', data);
    else log.error('ai', 'AI 호출 실패', data);
    this.listeners.forEach((l) => l());
  }

  private append(res: GenResult): void {
    const rec = this.rec;
    const seg = res.segment;
    rec.segments.push(seg);
    for (const i of res.reveals ?? []) {
      const c = rec.world?.arrivalCards[i];
      if (c) c.revealed = true;
    }
    if (res.reveals?.length) log.info('ai', '지연 공개 카드가 드러났다', { game: rec.id, segment: seg.index, cards: res.reveals.map((i) => rec.world?.arrivalCards[i]?.card) });
    let ending = res.ending;
    const p = seg.endState.population;
    if (!ending && p.adults + p.children + p.elderly + p.dormant === 0) {
      ending = { type: '전멸', title: '마지막 기록', text: '살아남은 사람이 없다. 이 연대기는 여기서 끝난다.' };
    }
    if (!ending && seg.endDay >= rec.settings.maxYears * DAYS_PER_YEAR - 1) {
      ending = { type: '기록 상한', title: `${rec.settings.maxYears}년의 기록`, text: '기록이 상한에 닿았다. 개척민의 이야기는 이어지지만 이 연대기는 여기서 덮는다.' };
    }
    if (ending) {
      delete seg.choice;
      rec.ending = ending;
      rec.status = 'finished';
    }
    log.info('ai', `구간 ${seg.index + 1} 추가`, { game: rec.id, days: [Math.round(seg.startDay), Math.round(seg.endDay)], events: seg.events.length, ending: ending?.type });
    void this.save();
    this.segListeners.forEach((l) => l(seg));
    if (ending) {
      this.set({ kind: 'ended' });
      return;
    }
    this.set({ kind: 'ready' });
    if (rec.settings.pregenerate && seg.choice) this.pregenerate(seg.choice);
  }

  /** 선택안별 다음 구간을 미리 만든다 */
  private pregenerate(c: Choice): void {
    for (const o of c.options) {
      const plan = this.planNext(o.id);
      const p = this.generate(plan, `pre-${o.id}`).catch((e: unknown) => (e instanceof Error ? e : new Error(String(e))));
      this.branches.set(o.id, p);
    }
    log.info('ai', '선택안별 다음 구간 미리 생성 시작', { game: this.rec.id, segment: this.rec.segments.length, branches: c.options.map((o) => o.id) });
  }

  /** 고르지 않은 분기의 비용을 '쓰이지 않은 분기'로 셈하고 버린다 */
  private discardBranches(keep: string | null): void {
    for (const [id, p] of this.branches) {
      if (id === keep) continue;
      void p.then((r) => {
        if (!(r instanceof Error) && this.rec.usage) {
          this.rec.usage.unusedCostUsd += r.ai.costUsd;
          void this.save();
        }
      });
    }
    this.branches.clear();
  }

  async save(): Promise<void> {
    try {
      await saveRecord(this.rec);
    } catch (e) {
      log.error('app', '기록 저장 실패', { err: String(e) });
    }
  }
}

/** 시간이 지나면 나아질 수 있는 실패인가(키·잔액·일일 한도·잘못된 요청은 아니다) */
function autoRetryable(e: unknown): boolean {
  if (e instanceof AiError) return e.kind === 'server' || e.kind === 'network' || e.kind === 'rate' || e.kind === 'cut';
  return true; // 검산을 끝내 통과하지 못한 출력, 알 수 없는 오류
}

function errorStatus(e: unknown): SessionStatus {
  if (e instanceof AiError) {
    return { kind: 'error', message: AI_ERROR_TEXT[e.kind], detail: e.message, aiKind: e.kind, retryAfterSec: e.retryAfterSec };
  }
  if (e instanceof GenError) {
    return { kind: 'error', message: '두 번 시도했지만 AI 출력을 기록으로 옮기지 못했다.', detail: e.detail.slice(0, 8).join('\n') };
  }
  return { kind: 'error', message: '알 수 없는 오류로 구간을 만들지 못했다.', detail: String((e as Error)?.message ?? e) };
}
