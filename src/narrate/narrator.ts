// AI 요청·재요청·코드 문장 대체(결정 8: 처음 + 2회 더, 그래도 실패하면 코드 문장).

import { AI_ERROR_TEXT, AiError, callAi, type AiErrorKind, type Tokens } from '../ai/providers';
import { modelOf, type AiConfig } from '../ai/config';
import { log, type AiCallData } from '../app/log';
import { buildRequest, codeNarration, mockText, parseNarration, PROMPT_VERSION, type HistoryItem } from './prompt';
import type { Narration, Packet } from './types';

export const MAX_ATTEMPTS = 3;
const WAIT_MS = [2000, 5000];
/** 서버 과부하(503 등)일 때의 대기(v0.12.1, 결정 ①-가). 과부하는 몰려서 오므로 길게 기다린다. 그동안 화면은 코드 사건을 재생한다 */
export const SERVER_WAIT_MS = [10_000, 30_000];
/** 시도 하나의 시간 한도(v0.12.2). 응답이 오지 않는 요청을 끝없이 기다려 게임이 멈추던 문제(두 번째 테스트 플레이, 구간 105) */
export const ATTEMPT_TIMEOUT_MS = 90_000;
/** 다시 시도해도 소용없는 오류: 그 판은 AI 설정을 바꿀 때까지 코드 문장으로 간다 */
export const FATAL_KINDS: AiErrorKind[] = ['daily', 'auth', 'credit'];

export interface NarrateOptions {
  game: string;
  signal?: AbortSignal;
  /** 시험에서 기다림을 줄인다 */
  sleep?: (ms: number) => Promise<void>;
  /** 시도마다 알린다(화면의 'AI 문장 기다리는 중 (2/3)') */
  onAttempt?: (attempt: number, problem?: string, waitSec?: number) => void;
  branch?: string;
  /** 시도 하나의 시간 한도(ms, 시험용으로 바꿀 수 있다) */
  timeoutMs?: number;
  /** 모의 AI 응답을 바꾼다(시험용) */
  mock?: (p: Packet, attempt: number) => string;
}

export interface NarrateResult {
  narration: Narration;
  /** 다시 시도해도 소용없는 오류(하루 한도·키·잔액) */
  fatal?: AiErrorKind;
}

const zero = (): Tokens => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
const defaultSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((res, rej) => {
    const t = setTimeout(res, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      rej(new AiError('aborted', '취소'));
    });
  });

export async function narrate(cfg: AiConfig, world: string, p: Packet, history: HistoryItem[], o: NarrateOptions & { titles?: string[] }): Promise<NarrateResult> {
  const fb = codeNarration(p);
  const tokens = zero();
  let cost = 0;
  let ms = 0;
  let note: string | undefined;
  let lastErr = '';
  let fatal: AiErrorKind | undefined;
  let attempt = 0;
  let outMul = 1;
  for (; attempt < MAX_ATTEMPTS; attempt++) {
    o.onAttempt?.(attempt + 1, note);
    const req = buildRequest(world, p, history, note, o.titles ?? []);
    req.mock = (a) => (o.mock ? o.mock(p, a) : cfg.plan === 'flaky' ? flakyMock(p, a) : mockText(p));
    req.attempt = attempt;
    // 끊긴 응답 뒤에는 출력 한도를 늘린다(생각하는 모델은 생각에 출력 토큰을 쓴다)
    req.maxTokens = Math.round(req.maxTokens * outMul);
    let waitMs = WAIT_MS[Math.min(attempt, WAIT_MS.length - 1)];
    // 시도마다 시간 한도: 세션 취소(o.signal)와 시간 초과를 함께 건다
    const ctl = new AbortController();
    const onAbort = () => ctl.abort();
    o.signal?.addEventListener('abort', onAbort);
    if (o.signal?.aborted) ctl.abort();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      ctl.abort();
    }, o.timeoutMs ?? ATTEMPT_TIMEOUT_MS);
    req.signal = ctl.signal;
    try {
      const r = await callAi(cfg, req);
      for (const k of Object.keys(tokens) as (keyof Tokens)[]) tokens[k] += r.tokens[k] ?? 0;
      cost += r.costUsd;
      ms += r.ms;
      const pr = parseNarration(r.text, p, fb);
      logCall(cfg, o, p.seg, r.tokens, r.ms, r.costUsd, attempt, pr.ok, pr.problem);
      if (pr.ok && pr.narration) {
        if (pr.dropped) log.warn('ai', `구간 ${p.seg}: 참조가 맞지 않는 장면 ${pr.dropped}개를 버렸다`);
        return { narration: { ...pr.narration, source: 'ai', attempts: attempt + 1, model: r.model, provider: cfg.provider, tokens, costUsd: cost, ms, prompt: PROMPT_VERSION } };
      }
      note = pr.problem;
      lastErr = `형식 오류: ${pr.problem}`;
    } catch (e) {
      let err = e instanceof AiError ? e : new AiError('network', String((e as Error)?.message ?? e));
      if (err.kind === 'aborted' && timedOut && !o.signal?.aborted) err = new AiError('timeout', `${Math.round((o.timeoutMs ?? ATTEMPT_TIMEOUT_MS) / 1000)}초 안에 응답이 없었다`);
      if (err.kind === 'aborted') throw err;
      if (err.kind === 'cut') outMul = Math.min(4, outMul * 2);
      lastErr = AI_ERROR_TEXT[err.kind];
      logCall(cfg, o, p.seg, zero(), 0, 0, attempt, false, `${err.kind}: ${err.message}`);
      if (FATAL_KINDS.includes(err.kind)) {
        fatal = err.kind;
        attempt++;
        break;
      }
      if (err.kind === 'rate') waitMs = Math.min(20_000, Math.max(waitMs, (err.retryAfterSec ?? 5) * 1000));
      if (err.kind === 'server' || err.kind === 'timeout') waitMs = SERVER_WAIT_MS[Math.min(attempt, SERVER_WAIT_MS.length - 1)];
    } finally {
      clearTimeout(timer);
      o.signal?.removeEventListener('abort', onAbort);
    }
    if (attempt < MAX_ATTEMPTS - 1) {
      o.onAttempt?.(attempt + 1, lastErr, Math.round(waitMs / 1000));
      await (o.sleep ? o.sleep(waitMs) : defaultSleep(waitMs, o.signal));
    }
  }
  log.warn('ai', `구간 ${p.seg}: AI 문장을 얻지 못해 코드 문장으로 진행한다(${attempt}회 시도)`, { error: lastErr });
  return { narration: { ...codeNarration(p, attempt, lastErr), provider: cfg.provider, tokens, costUsd: cost, ms }, fatal };
}

function logCall(cfg: AiConfig, o: NarrateOptions, seg: number, t: Tokens, ms: number, cost: number, retries: number, ok: boolean, error?: string): void {
  const data: AiCallData = { provider: cfg.provider, model: modelOf(cfg), game: o.game, segment: seg, branch: o.branch, tokens: t, ms, costUsd: cost, retries, ok, error };
  if (ok) log.info('ai', `구간 ${seg} 서술 받음`, data);
  else log.warn('ai', `구간 ${seg} 서술 실패`, data);
}

/** 모의 AI '불안정' 플랜: 재요청과 코드 문장 대체를 시험한다(3구간마다 첫 시도 형식 오류, 7구간마다 세 번 모두 실패) */
export function flakyMock(p: Packet, attempt: number): string {
  if (p.seg % 7 === 3) return '형식이 맞지 않는 응답';
  if (p.seg % 3 === 1 && attempt === 0) return '{"title": "끊긴 응답"';
  return mockText(p);
}
