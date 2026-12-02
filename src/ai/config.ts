// AI 설정: 제공자, 플랜, 키. 브라우저(localStorage)에만 저장하고 로그에는 남기지 않는다.

import models from '../data/models.json';
import { log } from '../core/log';

export type ProviderId = 'claude' | 'gemini' | 'mock';

export interface Price {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface PlanInfo {
  label: string;
  model: string;
  modelName: string;
  price: Price;
  dailyLimit?: number;
  pregenerateDefault: boolean;
  note?: string;
}

export interface ProviderInfo {
  name: string;
  keyUrl: string;
  keyPrefix: string;
  plans: Record<string, PlanInfo>;
}

export const PROVIDERS = models.providers as unknown as Record<ProviderId, ProviderInfo>;
export const PROVIDER_IDS: ProviderId[] = ['claude', 'gemini', 'mock'];

export interface AiConfig {
  provider: ProviderId;
  plan: string;
  keys: Partial<Record<ProviderId, string>>;
  /** 고급: 모델 직접 입력. '제공자/플랜' → 모델 id */
  modelOverride: Record<string, string>;
}

const KEY = 'seedship.ai.v1';
const FIRST_RUN_KEY = 'seedship.ai.firstRunShown';

export const DEFAULT_AI: AiConfig = { provider: 'gemini', plan: 'free', keys: {}, modelOverride: {} };

export function loadAi(): AiConfig {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_AI, keys: {}, modelOverride: {} };
    const c = { ...DEFAULT_AI, ...JSON.parse(raw) } as AiConfig;
    if (!PROVIDERS[c.provider]) c.provider = DEFAULT_AI.provider;
    if (!PROVIDERS[c.provider].plans[c.plan]) c.plan = Object.keys(PROVIDERS[c.provider].plans)[0];
    c.keys ??= {};
    c.modelOverride ??= {};
    return c;
  } catch {
    return { ...DEFAULT_AI, keys: {}, modelOverride: {} };
  }
}

export function saveAi(c: AiConfig): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(c));
  } catch {
    /* 저장 불가 환경 */
  }
  // 키는 남기지 않는다
  log.info('app', 'AI 설정 저장', { provider: c.provider, plan: c.plan, model: modelOf(c), hasKey: !!c.keys[c.provider] });
}

export function planOf(c: AiConfig): PlanInfo {
  return PROVIDERS[c.provider].plans[c.plan];
}

export function modelOf(c: AiConfig): string {
  return c.modelOverride[`${c.provider}/${c.plan}`]?.trim() || planOf(c).model;
}

export function modelNameOf(c: AiConfig): string {
  const o = c.modelOverride[`${c.provider}/${c.plan}`]?.trim();
  return o ? o : planOf(c).modelName;
}

/** 이 설정으로 게임을 시작할 수 있는가(키가 있거나 모의 AI) */
export function isReady(c: AiConfig): boolean {
  return c.provider === 'mock' || !!c.keys[c.provider]?.trim();
}

export function firstRunShown(): boolean {
  try {
    return localStorage.getItem(FIRST_RUN_KEY) === '1';
  } catch {
    return true;
  }
}

export function markFirstRunShown(): void {
  try {
    localStorage.setItem(FIRST_RUN_KEY, '1');
  } catch {
    /* 무시 */
  }
}

export function costOf(price: Price, t: { input: number; output: number; cacheRead: number; cacheWrite: number }): number {
  return (t.input * price.input + t.output * price.output + t.cacheRead * price.cacheRead + t.cacheWrite * price.cacheWrite) / 1e6;
}

// ---------------------------------------------------------------- 오늘 쓴 호출 수(무료 한도 추정)

const USAGE_KEY = 'seedship.ai.daily';

function today(): string {
  // Gemini 무료 한도는 태평양 시각 자정에 풀린다. 시제품에서는 그 날짜로 센다.
  const d = new Date(Date.now() - 8 * 3600_000);
  return d.toISOString().slice(0, 10);
}

export function countCall(provider: string, model: string): void {
  try {
    const raw = JSON.parse(localStorage.getItem(USAGE_KEY) || '{}');
    const day = today();
    const box = raw.day === day ? raw : { day, n: {} };
    const k = `${provider}/${model}`;
    box.n[k] = (box.n[k] ?? 0) + 1;
    localStorage.setItem(USAGE_KEY, JSON.stringify(box));
  } catch {
    /* 무시 */
  }
}

export function callsToday(provider: string, model: string): number {
  try {
    const raw = JSON.parse(localStorage.getItem(USAGE_KEY) || '{}');
    return raw.day === today() ? (raw.n?.[`${provider}/${model}`] ?? 0) : 0;
  } catch {
    return 0;
  }
}

/** 무료 플랜이면 오늘 남은 호출 수 추정. 한도가 없으면 null */
export function freeCallsLeft(c: AiConfig): number | null {
  const p = planOf(c);
  if (!p.dailyLimit) return null;
  return Math.max(0, p.dailyLimit - callsToday(c.provider, modelOf(c)));
}
