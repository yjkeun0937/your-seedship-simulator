// 이야기 엔진(v0.11) 상태 타입. 기획: 프로젝트 문서 `claude/개발-현황-v0.12-준비.md` 4장

import type { ResId } from '../data';
import type { Trace } from '../types';

/** 우선권 범주(5-4). 건설 범주는 운영자 필요(Need) 묶음, 탐사·새 거점은 따로 */
export type PrioCat = 'food' | 'parts' | 'energy' | 'life' | 'leisure' | 'safety' | 'explore' | 'newbase' | 'drones' | 'androids';

/** 운영자 손잡이(연속 보정) */
export type OpKnob = 'caution' | 'wombTarget' | 'researchShare' | 'labChipMonths' | 'margin' | 'holdDrones' | 'holdNewBase' | 'comfort';

/** 사람이 원인인 사건(5-5). 자연 사건은 방침으로 바뀌지 않는다 */
export type HumanRisk = 'lifesupport' | 'disease' | 'exploreLoss' | 'protest';

export type SocietyKey = 'morale' | 'cohesion' | 'legitimacy' | 'polarization';
export type AxisKey = 'expand' | 'risk' | 'consensus' | 'ai';

export type DirectiveEffect =
  | { ch: 'prio'; cat: PrioCat }
  | { ch: 'knob'; knob: OpKnob; k: number; cat?: PrioCat; flat?: boolean }
  | { ch: 'risk'; risk: HumanRisk; k: number }
  | { ch: 'society'; key: SocietyKey; a: number; flat?: boolean }
  | { ch: 'need'; res: Extract<ResId, 'food' | 'goods'>; k: number; flat?: boolean };

/** 방침 모디파이어(5-1). 영구 모디파이어와 다른 부류. 동시에 하나만 산다 */
export interface Directive {
  id: string;
  policy: string;
  label: string;
  startM: number;
  /** 합의 성향의 표결 지연(10-2). 곡선은 지연 뒤에 시작하고 끝은 그대로(결정 4) */
  delayM: number;
  /** 기간(구간 길이). 끝 = startM + months */
  months: number;
  /** 시작 세기 = 기준 0.8 × 반영률 × 반복 피로 */
  w0: number;
  tail: number;
  reflection: number;
  effects: DirectiveEffect[];
  /** trend: 방침이 없었다면 기간 동안 변했을 양(직전 같은 길이의 변화, v0.11.3 '자연 추세 대비') */
  goal: { metric: string; start: number; better: 'up' | 'down'; trend?: number };
  weight: Weight;
  trace: Trace;
  /** 약속 공사(v0.14.1): 방침이 시행되면 관련 시설 공사 하나를 확정해 착공한다 */
  pledge?: { fac?: string; n?: number; site?: string; placedM?: number; blocked?: string; done?: boolean };
}

export type Weight = '사소' | '중요' | '중대' | '비가역';

export interface OptionView {
  policy: string;
  kind: 'directive' | 'action';
  label: string;
  hint: string;
  /** 성향 친화도(−2~+2) */
  affinity: Partial<Record<AxisKey, number>>;
  /** 개척민이 고를 가능성(성향 확률, 8장) */
  p: number;
  /** 추천 점수(4-2) */
  score: number;
  /** 효과 여지(3-3): 0~1, 사유 */
  room: number;
  roomNote?: string;
  /** 실행형 대상(천체 등) */
  target?: string;
  judge?: { category: JudgeCat; base: number };
}

export type JudgeCat = '거의확실' | '유력' | '반반' | '희박' | '기적';

export interface Situation {
  crisis?: string;
  survivalNeeds: string[];
  deferred: string[];
  perOption: Record<string, string>;
}

export interface JudgeRecord {
  id: string;
  policy: string;
  category: JudgeCat;
  p: number;
  die: number;
  success: boolean;
  applyM: number;
  effect?: string;
  trace: Trace;
  applied?: boolean;
}

export interface SegmentRecord {
  i: number;
  startM: number;
  endM: number;
  agenda?: { topic: string; label: string; score: number; trace: Trace };
  question?: string;
  weight?: Weight;
  options?: OptionView[];
  chosen?: string;
  chooser?: string;
  situation?: Situation;
  directive?: { policy: string; w0: number; reflection: number; delayM: number; months: number };
  judge?: JudgeRecord;
  evaluation?: { policy: string; metric: string; start: number; end: number; trend?: number; score?: number; result: '좋아짐' | '그대로' | '나빠짐'; legitimacyDelta: number; traceAxes?: Partial<Record<AxisKey, number>> };
  /** 우선권 추첨 기록(달, w, 주사위, 쓰임) */
  prio?: { hits: number; months: number; blocked: number };
  /** 사건 고르기(9장): AI(v0.12)에 넘길 구간 요약 */
  summary?: string[];
  /** 재미 이벤트 슬롯(v0.11은 비어 있음) */
  funSlot?: null;
}

export type ChooserKind = 'random' | 'recommend' | 'affinity' | 'fixed' | 'external';

export interface StoryOptions {
  chooser: ChooserKind;
  /** 구간 길이(개월) 또는 'random'(12~36, 결정 1) */
  segMonths?: number | 'random' | { min: number; max: number };
  /** 선택안 수(2 또는 3, v0.12: '2-3'은 구간마다 반반) */
  options?: 2 | 3 | '2-3';
  /** 'fixed' 선택자: 구간 번호 → 고를 선택안 순번(0부터). 검증(A/B)용 */
  fixed?: (seg: number, opts: OptionView[]) => number;
}

export interface StoryState {
  opt: StoryOptions;
  seg: number;
  segStart: number;
  segEnd: number;
  directive?: Directive;
  /** 주제별 마지막으로 물은 달 */
  asked: Record<string, number>;
  /** 직전 방침과 연속 횟수(결정 8) */
  last?: { policy: string; streak: number };
  /** 이번 달 우선권 추첨 */
  prio?: { w: number; u: number; hit: boolean; blocked?: string };
  segPrio: { hits: number; months: number; blocked: number };
  judges: JudgeRecord[];
  segments: SegmentRecord[];
  /** 출발 때 성향 축(세대 교체에 따른 되돌림의 기준) */
  axes0?: Record<AxisKey, number>;
  /** 이번 구간의 '민심을 거스른 결정' 기억(성공하면 '결과로 증명'으로 바뀐다) */
  defy?: { memId: string; label: string };
  /** 최근 달별 출생(평가 지표, 36개월) */
  births: number[];
  /** 해마다 깨어 있는 인구(안정 정착 판정) */
  popYear: number[];
  stable?: number;
  /** 고르기를 기다리는 선택(v0.12). idx가 비어 있으면 시뮬레이터가 멈춘다 */
  pending?: { seg: number; m: number; len: number; idx?: number; by?: string };
  /** 이번 구간에 쓴 진행 중 기록 */
  cur?: SegmentRecord;
  /** 평가 지표의 달별 값(최근 40개월, 자연 추세 계산) */
  hist: Record<string, number[]>;
  /** 새 거점 공사의 착공(처음 본 달, 예정 개월) */
  newbaseStarts: { id: string; m: number; plan: number }[];
  /** 새 거점 약속: 착공으로 얻은 '약속 이행' 기억과 지켜볼 공사 */
  promises: { memId: string; sites: string[]; weightMul: number; late?: boolean }[];
}
