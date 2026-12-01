// 설정 메뉴의 값. 선택지 수와 구간 길이는 '새 게임의 기본값'이며,
// 한 판이 시작되면 그 판의 기록(settings)에 고정되어 게임 중에는 바뀌지 않는다.

import { log } from './log';

export interface Settings {
  optionCount: '2' | '2-3';
  segmentMinYears: number;
  segmentMaxYears: number;
  defaultSpeed: 1 | 2 | 3;
  /** 리플레이에서 선택지 카드를 보여 주는 시간(초) */
  choiceHoldSec: number;
  fontScale: 1 | 1.15 | 1.3;
  /** 항성계 화면 방식: 3D(0.1.3) 또는 일직선(0.1.2) */
  screenLayout: '3d' | 'line';
}

export const CHOICE_HOLD_STEPS = [5, 10, 20];
export const SEGMENT_YEAR_STEPS = [0.5, 1, 1.5, 2, 2.5, 3, 4, 5];

export const DEFAULT_SETTINGS: Settings = {
  optionCount: '2-3',
  segmentMinYears: 1,
  segmentMaxYears: 3,
  defaultSpeed: 2,
  choiceHoldSec: 10,
  fontScale: 1,
  screenLayout: '3d',
};

const KEY = 'seedship.settings.v1';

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
  if (out.segmentMinYears > out.segmentMaxYears) {
    [out.segmentMinYears, out.segmentMaxYears] = [out.segmentMaxYears, out.segmentMinYears];
  }
  if (out.optionCount !== '2' && out.optionCount !== '2-3') out.optionCount = DEFAULT_SETTINGS.optionCount;
  if (![1, 2, 3].includes(out.defaultSpeed)) out.defaultSpeed = DEFAULT_SETTINGS.defaultSpeed;
  if (![1, 1.15, 1.3].includes(out.fontScale)) out.fontScale = 1;
  if (out.screenLayout !== '3d' && out.screenLayout !== 'line') out.screenLayout = '3d';
  if (!CHOICE_HOLD_STEPS.includes(out.choiceHoldSec)) out.choiceHoldSec = DEFAULT_SETTINGS.choiceHoldSec;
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
