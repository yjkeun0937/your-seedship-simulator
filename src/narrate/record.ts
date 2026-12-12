// 기록 v4(v0.12, 결정 6): 재실행 + 구간 끝 핵심 스냅숏. 전체·저장점 두 방식을 하나로 합쳤다.
// 기획: `claude/v0.12-기획.md` 5장

import { VERSION } from '../version';
import { advance, commitChoice, initState, type SimOptions } from '../sim/sim';
import { pendingChoice } from '../sim/story/engine';
import type { MonthSummary, SimState } from '../sim/types';
import type { Narration } from './types';
import type { StoryOptions } from '../sim/story/types';

export type AutoRule = 'recommend' | 'prob';

/** 판마다 고정하는 진행 설정 */
export interface PlaySettings {
  /** 자동 결정 기준(결정 3, 기본 추천안) */
  autoDecide: AutoRule;
  /** 자동 결정까지 기다리는 시간(3~60초) */
  holdSec: number;
  /** 무한 대기(자동 결정 안 함) */
  holdInfinite: boolean;
  /** 선택안별 다음 구간 미리 생성 */
  pregenerate: boolean;
  /** AI 없이 바로 보기(v0.14): AI를 부르지 않고 코드 문장으로 진행한다 */
  noAi?: boolean;
}

export type ChoiceBy = 'player' | 'auto-recommend' | 'auto-prob';

export interface ChoiceRec {
  /** 선택이 속한 구간 번호 */
  seg: number;
  m: number;
  idx: number;
  policy: string;
  by: ChoiceBy;
}

/** 서술 단위: 지난 선택(또는 도착)부터 다음 선택(또는 끝)까지 */
export interface Chapter {
  /** 닫은 구간 번호 */
  seg: number;
  from: number;
  to: number;
  narration: Narration;
  /** AI 문장을 기다리는 중 */
  pending?: boolean;
  /** 이 장 끝에 놓인 선택의 구간 번호 */
  choiceSeg?: number;
  ending?: { kind: string; m: number };
}

/** 핵심 스냅숏: 쌓이는 기록(사건·결정·구간 기록)을 뺀 상태. 붙일 때 current에서 잘라 온다 */
export interface Frame {
  seg: number;
  m: number;
  events: number;
  segments: number;
  state: SimState;
}

export interface PlayRecordV4 {
  version: 4;
  id: string;
  title: string;
  createdAt: string;
  savedAt: string;
  /** 엔진 버전. 다르면 재실행할 수 없어 replayFromM 앞의 달은 다시 만들지 않는다 */
  engine: string;
  /** 이 달부터 재실행할 수 있다(엔진이 바뀌면 그때의 달) */
  replayFromM: number;
  sim: SimOptions;
  settings: PlaySettings;
  ai: { provider: string; model: string };
  choices: ChoiceRec[];
  chapters: Chapter[];
  series: MonthSummary[];
  frames: Frame[];
  current: SimState;
  usage: { calls: number; input: number; output: number; costUsd: number; fallbacks: number };
  ended?: { kind: string; m: number };
}

export const FRAME_EVERY = 10;

/**
 * 시뮬레이션 결과가 지금 엔진과 같은 엔진 버전(다시 계산해도 같은 세계가 나온다).
 * v0.14는 시작 조건·거점 본부·일손 ×2·비상 근무로 계산이 바뀌어 목록을 새로 시작한다.
 * v0.14.1은 의제 '인력 부족'·약속 공사·탐사 비용으로, v0.14.2는 드론·안드로이드 방침 분리와 연구소 약속 상한 해제로 계산이 바뀌어 목록을 새로 시작한다.
 */
// v0.14.3·v0.14.4는 화면만 바뀌어(상단 바·화살표 유지·선택 알림, 관리력 수요·부족 기록은 계산에 쓰지 않음) 0.14.2 기록을 그대로 다시 돌릴 수 있다
// v0.15는 대사업·외부 항성계·결의·운영자 사업장 수요·스웜 직접 건설 삭제·2050 인공자궁 확충으로 계산이 바뀌어 목록을 새로 시작한다
// v0.16.1은 새 이야기 창(항성계 미리보기·조건·비공개·개척선 이름)만 바뀌어 0.15.4 기록을 그대로 다시 돌릴 수 있다
// v0.16.2는 대사업의 흔적(엘리베이터 효과·스웜 레이저 송전·플라즈마 정련소 조건)과 새 위험 셋(발사 사고·케이블 사고·행성 차광)으로 계산이 바뀌어 목록을 새로 시작한다
// v0.16.3은 재해 피해에 거점 규모 배율(20-5 ②)이 들어가 계산이 바뀌어 목록을 새로 시작한다. 항성계 직접 설정은 판 설정(customSpec)만 늘렸다
// v0.16.4는 AI 용량 개편(안드로이드 투입 한도, 드론 감독은 사람만, 연산 센터 수요, 남는 용량 연구 차등)으로 계산이 바뀌어 목록을 새로 시작한다
// v0.16.6은 2050 인공자궁 20대, c=1·s=0.1, 안드로이드 칩 유지비 1.5, 연산 센터 전력 1000으로 계산이 바뀌어 목록을 새로 시작한다
// v0.16.5는 드론 감독을 AI 또는 사람이 맡도록(안 B) 바꾸고 연산 센터 AI 용량을 +20으로 낮춰 목록을 새로 시작한다
export const SAME_ENGINE = new Set([VERSION]);

export function coreState(s: SimState): Frame['state'] {
  const { events: _e, decisions: _d, monthEvents: _me, story, ...rest } = s;
  const c = structuredClone(rest) as SimState;
  c.events = [];
  c.decisions = [];
  c.monthEvents = structuredClone(s.monthEvents);
  if (story) c.story = { ...structuredClone({ ...story, segments: [] }) };
  return c;
}

export function makeFrame(s: SimState, seg: number): Frame {
  return { seg, m: s.m, events: s.events.length, segments: s.story?.segments.length ?? 0, state: coreState(s) };
}

/** 스냅숏에 current의 쌓인 기록을 붙여 이어서 계산할 수 있는 상태로 만든다 */
export function restoreFrame(rec: PlayRecordV4, f: Frame): SimState {
  const s = structuredClone(f.state);
  s.events = rec.current.events.slice(0, f.events);
  s.decisions = rec.current.decisions.filter((d) => d.m <= f.m);
  if (s.story && rec.current.story) s.story.segments = rec.current.story.segments.slice(0, f.segments);
  return s;
}

/**
 * 아무 달의 상태(v0.13 3D·거점 상세용). 가장 가까운 앞 스냅숏에서 기록된 선택으로 다시 계산한다.
 * 엔진 버전이 다르거나 replayFromM보다 앞이면 가장 가까운 스냅숏을 돌려준다(exact: false).
 */
export function stateAt(rec: PlayRecordV4, m: number): { state: SimState; exact: boolean } {
  if (m >= rec.current.m) return { state: rec.current, exact: m === rec.current.m };
  const frames = rec.frames.filter((f) => f.m <= m).sort((a, b) => b.m - a.m);
  const canReplay = SAME_ENGINE.has(rec.engine) && m >= rec.replayFromM;
  let s: SimState;
  if (frames.length) s = restoreFrame(rec, frames[0]);
  else if (canReplay && rec.replayFromM === 0) s = initState({ ...rec.sim, story: { ...rec.sim.story!, chooser: 'external' } });
  else return { state: rec.frames[0] ? restoreFrame(rec, rec.frames[0]) : rec.current, exact: false };
  if (!canReplay) return { state: s, exact: s.m === m };
  for (let guard = 0; guard < 10_000 && s.m < m && !s.ended; guard++) {
    const stop = advance(s, undefined, m);
    if (stop !== 'choice') break;
    const seg = pendingChoice(s)?.i;
    const c = rec.choices.find((x) => x.seg === seg);
    if (!c) break;
    commitChoice(s, c.idx, c.by);
  }
  return { state: s, exact: s.m === m };
}

/** 엔진이 바뀐 기록: current부터 다시 계산할 수 있게 기준을 옮긴다 */
export function adoptEngine(rec: PlayRecordV4): boolean {
  if (rec.engine === VERSION) return false;
  if (SAME_ENGINE.has(rec.engine)) {
    rec.engine = VERSION;
    return false;
  }
  const seg = rec.current.story?.seg ?? 0;
  rec.frames = [makeFrame(rec.current, seg)];
  rec.replayFromM = rec.current.m;
  rec.engine = VERSION;
  return true;
}

export function newRecord(sim: Omit<SimOptions, 'story'> & { story?: Partial<StoryOptions> }, settings: PlaySettings, ai: { provider: string; model: string }, title: string): PlayRecordV4 {
  const now = new Date().toISOString();
  const current = initState({ ...sim, story: { ...(sim.story ?? {}), chooser: 'external' } });
  return {
    version: 4,
    id: `g${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`,
    title,
    createdAt: now,
    savedAt: now,
    engine: VERSION,
    replayFromM: 0,
    sim: { ...sim, story: { ...(sim.story ?? {}), chooser: 'external' } },
    settings,
    ai,
    choices: [],
    chapters: [],
    series: [],
    frames: [],
    current,
    usage: { calls: 0, input: 0, output: 0, costUsd: 0, fallbacks: 0 },
  };
}

/** 기록 형식 검사(가져오기) */
export function checkRecord(x: unknown): string | undefined {
  const r = x as Partial<PlayRecordV4>;
  if (!r || typeof r !== 'object') return '기록 파일이 아니다';
  if (r.version !== 4) return `기록 형식 v${r.version ?? '?'}는 열 수 없다(v0.12부터 기록 v4만 연다)`;
  if (!r.current || !r.sim || !Array.isArray(r.chapters) || !Array.isArray(r.choices)) return '기록이 손상되었다';
  return undefined;
}
