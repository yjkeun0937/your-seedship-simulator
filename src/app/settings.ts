// 설정(v0.12). 선택안 수·구간 길이·자동 결정·미리 생성은 '새 게임의 기본값'이고,
// 판이 시작되면 그 판의 기록(sim.story, settings)에 고정된다. 자동 결정 기준과 시간은 게임 중에도 바꿀 수 있다.

import { log } from './log';

export interface Settings {
  optionCount: '2' | '2-3';
  segmentMinYears: number;
  segmentMaxYears: number;
  /** 재생 속도 단계(1·2·3) */
  defaultSpeed: 1 | 2 | 3;
  fontScale: 1 | 1.15 | 1.3;
  /** 자동 결정 기준(결정 3): 추천안(기본) / 성향 확률 */
  autoDecide: 'recommend' | 'prob';
  /** 자동 결정까지 기다리는 시간(3~60초) */
  holdSec: number;
  /** 무한 대기: 자동 결정을 하지 않는다 */
  holdInfinite: boolean;
  /** 선택안별 다음 구간 미리 생성: 플랜 기본값(유료 켬·무료 끔), 켬, 끔 */
  pregenerate: 'plan' | 'on' | 'off';
}

export const SEGMENT_YEAR_STEPS = [0.5, 1, 1.5, 2, 2.5, 3, 4, 5];
export const HOLD_MIN = 3;
export const HOLD_MAX = 60;

export const DEFAULT_SETTINGS: Settings = {
  optionCount: '2-3',
  segmentMinYears: 1,
  segmentMaxYears: 3,
  defaultSpeed: 2,
  fontScale: 1,
  autoDecide: 'recommend',
  holdSec: 10,
  holdInfinite: false,
  pregenerate: 'plan',
};

const KEY = 'seedship.settings.v2';

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return normalize({ ...DEFAULT_SETTINGS, ...JSON.parse(raw) });
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function normalize(s: Settings): Settings {
  const out = { ...s };
  if (!SEGMENT_YEAR_STEPS.includes(out.segmentMinYears)) out.segmentMinYears = DEFAULT_SETTINGS.segmentMinYears;
  if (!SEGMENT_YEAR_STEPS.includes(out.segmentMaxYears)) out.segmentMaxYears = DEFAULT_SETTINGS.segmentMaxYears;
  if (out.segmentMinYears > out.segmentMaxYears) [out.segmentMinYears, out.segmentMaxYears] = [out.segmentMaxYears, out.segmentMinYears];
  if (out.optionCount !== '2' && out.optionCount !== '2-3') out.optionCount = DEFAULT_SETTINGS.optionCount;
  if (![1, 2, 3].includes(out.defaultSpeed)) out.defaultSpeed = DEFAULT_SETTINGS.defaultSpeed;
  if (![1, 1.15, 1.3].includes(out.fontScale)) out.fontScale = 1;
  if (out.autoDecide !== 'recommend' && out.autoDecide !== 'prob') out.autoDecide = 'recommend';
  out.holdSec = Math.round(Math.min(HOLD_MAX, Math.max(HOLD_MIN, Number(out.holdSec) || DEFAULT_SETTINGS.holdSec)));
  out.holdInfinite = !!out.holdInfinite;
  if (!['plan', 'on', 'off'].includes(out.pregenerate)) out.pregenerate = 'plan';
  return out;
}

export function saveSettings(s: Settings): void {
  const n = normalize(s);
  try {
    localStorage.setItem(KEY, JSON.stringify(n));
  } catch {
    /* 저장 불가 환경 */
  }
  log.info('app', '설정 저장', n);
}

export function applyFontScale(s: Settings): void {
  document.documentElement.style.setProperty('--font-scale', String(s.fontScale));
}

/** 구간 길이(년) → 이야기 엔진의 개월 범위. 기본 1~3년은 0.11과 같은 'random'(12~36개월) */
export function segMonthsOf(s: Settings): 'random' | { min: number; max: number } {
  if (s.segmentMinYears === 1 && s.segmentMaxYears === 3) return 'random';
  return { min: Math.round(s.segmentMinYears * 12), max: Math.round(s.segmentMaxYears * 12) };
}
