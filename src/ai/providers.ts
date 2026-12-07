// AI 제공자 공통 연결 틀.
// 모든 제공자는 같은 요청(고정 블록들 + 대화)을 받아 같은 응답(본문 + 토큰)을 돌려준다.
// 0.5에서 OpenRouter·로컬(Ollama)을 여기에 더한다.
//
// 프롬프트 캐싱: system 블록(고정 지침 A, 세계 설정 B)을 맨 앞에 둔다.
//   Claude는 cache_control로 두 블록을 표시하고, Gemini는 같은 앞부분을 자동으로 캐시한다.

import { costOf, countCall, modelOf, planOf, type AiConfig } from './config';

export interface AiMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiRequest {
  /** 캐시할 고정 블록(앞에서부터: A 고정 지침, B 세계 설정) */
  system: string[];
  messages: AiMessage[];
  maxTokens: number;
  /** 모의 AI가 쓰는 글쓴이(실제 제공자는 무시) */
  mock?: (attempt: number) => string;
  attempt?: number;
  signal?: AbortSignal;
}

export interface Tokens {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface AiResponse {
  text: string;
  tokens: Tokens;
  ms: number;
  /** 실제로 쓰인 모델(응답이 알려 주면 그 값) */
  model: string;
  costUsd: number;
}

export type AiErrorKind =
  | 'rate' // 요청 한도 초과(429)
  | 'daily' // 하루 한도 도달
  | 'credit' // 잔액 부족
  | 'auth' // 키 오류
  | 'network' // 연결 실패
  | 'server' // 서버 오류·혼잡
  | 'cut' // 출력이 길이 한도에서 끊김
  | 'timeout' // 정한 시간 안에 응답이 없음(v0.12.2)
  | 'bad_request' // 그 밖의 요청 오류
  | 'aborted';

export class AiError extends Error {
  constructor(
    readonly kind: AiErrorKind,
    message: string,
    readonly status?: number,
    readonly retryAfterSec?: number,
  ) {
    super(message);
  }
}

export const AI_ERROR_TEXT: Record<AiErrorKind, string> = {
  rate: '요청 한도를 넘었다. 잠시 기다렸다가 다시 시도한다.',
  daily: '오늘 쓸 수 있는 호출을 다 썼다. 한도가 풀리는 시각(태평양 시각 자정)까지 기다리거나 다른 AI를 쓴다.',
  credit: '계정 잔액이 부족하다. 결제를 확인하거나 다른 AI를 쓴다.',
  auth: '키가 맞지 않거나 권한이 없다. AI 설정에서 키를 확인한다.',
  network: '연결하지 못했다. 인터넷 연결을 확인한다.',
  server: 'AI 서버가 바쁘거나 오류가 났다. 잠시 뒤 다시 시도한다.',
  cut: '응답이 길이 한도에서 끊겼다.',
  timeout: 'AI가 정한 시간 안에 응답하지 않았다. 잠시 뒤 다시 시도한다.',
  bad_request: 'AI가 요청을 받아들이지 않았다.',
  aborted: '요청을 취소했다.',
};

export async function callAi(cfg: AiConfig, req: AiRequest): Promise<AiResponse> {
  const model = modelOf(cfg);
  const t0 = performance.now();
  let out: { text: string; tokens: Tokens; model: string };
  if (cfg.provider === 'mock') out = await callMock(model, req);
  else if (cfg.provider === 'claude') out = await callClaude(cfg.keys.claude ?? '', model, req);
  else out = await callGemini(cfg.keys.gemini ?? '', model, req);
  countCall(cfg.provider, model);
  const ms = Math.round(performance.now() - t0);
  return { ...out, ms, costUsd: costOf(planOf(cfg).price, out.tokens) };
}

/** 키와 모델이 맞는지 아주 짧은 요청으로 확인한다 */
export async function testConnection(cfg: AiConfig): Promise<string> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TEST_TIMEOUT_MS);
  try {
    const r = await callAi(cfg, {
      system: ['연결 시험이다. "확인"이라고만 답하라.'],
      messages: [{ role: 'user', content: '연결 시험' }],
      maxTokens: 64,
      mock: () => '확인',
      signal: ctl.signal,
    });
    return r.model;
  } catch (e) {
    // v0.12.2: 생각(thinking)하는 모델은 짧은 시험 응답이 길이 한도에서 끊긴다. 응답이 왔으니 연결은 된 것이다
    if (e instanceof AiError && e.kind === 'cut') return modelOf(cfg);
    if (e instanceof AiError && e.kind === 'aborted') throw new AiError('timeout', `${TEST_TIMEOUT_MS / 1000}초 안에 응답이 없었다`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** 연결 시험 시간 한도(v0.12.2) */
export const TEST_TIMEOUT_MS = 30_000;

// ---------------------------------------------------------------- 공통

async function post(url: string, headers: Record<string, string>, body: unknown, signal?: AbortSignal): Promise<{ status: number; json: any; headers: Headers }> {
  let res: Response;
  try {
    res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal });
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw new AiError('aborted', '취소');
    throw new AiError('network', String((e as Error)?.message ?? e));
  }
  let json: any = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, json, headers: res.headers };
}

function retryAfter(h: Headers): number | undefined {
  const v = h.get('retry-after');
  const n = v ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

// ---------------------------------------------------------------- Claude

async function callClaude(key: string, model: string, req: AiRequest) {
  if (!key) throw new AiError('auth', 'Claude 키가 없다');
  const system = req.system.map((text) => ({ type: 'text', text, cache_control: { type: 'ephemeral' } }));
  const r = await post(
    'https://api.anthropic.com/v1/messages',
    {
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    { model, max_tokens: req.maxTokens, system, messages: req.messages },
    req.signal,
  );
  if (r.status !== 200) {
    const msg = String(r.json?.error?.message ?? `HTTP ${r.status}`);
    if (r.status === 429) throw new AiError('rate', msg, 429, retryAfter(r.headers));
    if (r.status === 401 || r.status === 403) throw new AiError('auth', msg, r.status);
    if (r.status === 402 || /credit balance|billing/i.test(msg)) throw new AiError('credit', msg, r.status);
    if (r.status === 529 || r.status >= 500) throw new AiError('server', msg, r.status);
    throw new AiError('bad_request', msg, r.status);
  }
  const j = r.json;
  const text = (j.content ?? []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('');
  const u = j.usage ?? {};
  const tokens: Tokens = {
    input: u.input_tokens ?? 0,
    output: u.output_tokens ?? 0,
    cacheRead: u.cache_read_input_tokens ?? 0,
    cacheWrite: u.cache_creation_input_tokens ?? 0,
  };
  if (j.stop_reason === 'max_tokens') throw Object.assign(new AiError('cut', '출력이 max_tokens에서 끊겼다'), { partial: { text, tokens } });
  return { text, tokens, model: String(j.model ?? model) };
}

// ---------------------------------------------------------------- Gemini

async function callGemini(key: string, model: string, req: AiRequest) {
  if (!key) throw new AiError('auth', 'Gemini 키가 없다');
  const contents = req.messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
  const r = await post(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    { 'x-goog-api-key': key },
    {
      systemInstruction: { parts: req.system.map((text) => ({ text })) },
      contents,
      generationConfig: { maxOutputTokens: req.maxTokens, temperature: 1 },
    },
    req.signal,
  );
  if (r.status !== 200) {
    const msg = String(r.json?.error?.message ?? `HTTP ${r.status}`);
    if (r.status === 429) {
      const daily = /per ?day|PerDay|daily/i.test(msg);
      throw new AiError(daily ? 'daily' : 'rate', msg, 429, retryAfter(r.headers));
    }
    if (r.status === 401 || r.status === 403 || /API key/i.test(msg)) throw new AiError('auth', msg, r.status);
    if (r.status >= 500) throw new AiError('server', msg, r.status);
    throw new AiError('bad_request', msg, r.status);
  }
  const j = r.json;
  const cand = j.candidates?.[0];
  const text = (cand?.content?.parts ?? []).filter((p: any) => !p.thought && typeof p.text === 'string').map((p: any) => p.text).join('');
  const u = j.usageMetadata ?? {};
  const cached = u.cachedContentTokenCount ?? 0;
  const tokens: Tokens = {
    input: Math.max(0, (u.promptTokenCount ?? 0) - cached),
    // 생각 토큰도 출력 요금으로 센다
    output: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0),
    cacheRead: cached,
    cacheWrite: 0,
  };
  if (cand?.finishReason === 'MAX_TOKENS') throw Object.assign(new AiError('cut', '출력이 maxOutputTokens에서 끊겼다'), { partial: { text, tokens } });
  if (!text && cand?.finishReason && cand.finishReason !== 'STOP') throw new AiError('bad_request', `응답이 비었다(${cand.finishReason})`);
  return { text, tokens, model: String(j.modelVersion ?? model) };
}

// ---------------------------------------------------------------- 모의 AI

async function callMock(model: string, req: AiRequest) {
  // 시험(vitest)에서는 기다리지 않는다
  const wait = import.meta.env?.MODE === 'test' ? 5 : 500 + Math.random() * 900;
  await new Promise((r) => setTimeout(r, wait));
  if (req.signal?.aborted) throw new AiError('aborted', '취소');
  const text = req.mock ? req.mock(req.attempt ?? 0) : '확인';
  // 토큰은 글자 수로 어림한다(한국어는 대략 2글자에 1토큰)
  const inChars = req.system.join('').length + req.messages.reduce((a, m) => a + m.content.length, 0);
  const sysChars = req.system.join('').length;
  const tokens: Tokens = {
    input: Math.round((inChars - sysChars) / 2),
    output: Math.round(text.length / 2),
    cacheRead: Math.round(sysChars / 2),
    cacheWrite: 0,
  };
  return { text, tokens, model };
}
