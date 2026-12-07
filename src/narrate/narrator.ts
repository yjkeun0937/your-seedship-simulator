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
  for (; attempt < MAX_ATTEMPTS; attempt++) {
    o.onAttempt?.(attempt + 1, note);
    const req = buildRequest(world, p, history, note, o.titles ?? []);
    req.mock = (a) => (o.mock ? o.mock(p, a) : cfg.plan === 'flaky' ? flakyMock(p, a) : mockText(p));
    req.attempt = attempt;
    req.signal = o.signal;
    let waitMs = WAIT_MS[Math.min(attempt, WAIT_MS.length - 1)];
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
      const err = e instanceof AiError ? e : new AiError('network', String((e as Error)?.message ?? e));
      if (err.kind === 'aborted') throw err;
      lastErr = AI_ERROR_TEXT[err.kind];
      logCall(cfg, o, p.seg, zero(), 0, 0, attempt, false, `${err.kind}: ${err.message}`);
      if (FATAL_KINDS.includes(err.kind)) {
        fatal = err.kind;
        attempt++;
        break;
      }
      if (err.kind === 'rate') waitMs = Math.min(20_000, Math.max(waitMs, (err.retryAfterSec ?? 5) * 1000));
      if (err.kind === 'server') waitMs = SERVER_WAIT_MS[Math.min(attempt, SERVER_WAIT_MS.length - 1)];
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
