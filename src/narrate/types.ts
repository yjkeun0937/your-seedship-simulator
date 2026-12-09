// v0.12 AI 연결의 자료 형식. 기획: 프로젝트 문서 `claude/v0.12-기획.md` 3·4장

import type { Tokens } from '../ai/providers';

/** AI에 E 번호로 넘기는 코드 사건 한 줄 */
export interface PacketEvent {
  id: string; // E1, E2 …
  m: number;
  /** '2271년 3월' */
  date: string;
  kind: string;
  text: string;
  n: number;
  /** 큰 사건(★): 많은 사망, 중대·치명 재해, 처음 있는 일 */
  big?: boolean;
}

/** AI에 넘기는 선택안(효과·확률은 코드 값 그대로) */
export interface PacketOption {
  id: string; // A, B, C
  policy: string;
  label: string;
  hint: string;
  /** 개척민이 고를 가능성(0~1) */
  p: number;
  recommended: boolean;
  kind: 'directive' | 'action';
  judge?: string;
  room?: string;
}

export interface PacketChoice {
  /** 선택이 속한 구간(새 구간) 번호 */
  seg: number;
  m: number;
  agenda: string;
  question: string;
  weight: string;
  months: number;
  options: PacketOption[];
  situation: string[];
}

/** 열린 실(결정 4): 진행 중인 이야기. 집단은 역할 이름만, 개인은 이름 없이 역할로만 넘긴다 */
export interface Thread {
  id: string; // T1 …
  who: '집단' | '개인';
  text: string;
  sinceM: number;
}

/** 한 구간을 닫은 뒤 AI에 넘기는 묶음 */
export interface Packet {
  /** 닫은 구간 번호 */
  seg: number;
  from: number;
  to: number;
  dateFrom: string;
  dateTo: string;
  events: PacketEvent[];
  /** 지난 방침 평가 한 줄 */
  evaluation?: string;
  choice?: PacketChoice;
  /** 결말(v0.14: 태그와 결말 통계를 함께 넘긴다) */
  ending?: { kind: string; m: number; tags?: string[]; stats?: string[] };
  /** C 상태 요약 */
  brief: string;
  threads: Thread[];
}

export interface Scene {
  ref: string;
  m: number;
  text: string;
}

/** 구간 서술(AI 출력 또는 코드 문장) */
export interface Narration {
  seg: number;
  source: 'ai' | 'code';
  title: string;
  summary: string;
  scenes: Scene[];
  question?: string;
  options?: { id: string; label: string; hint: string }[];
  ending?: string;
  /** 몇 번째 시도에서 얻었나(코드 문장이면 실패한 시도 수) */
  attempts: number;
  error?: string;
  model?: string;
  provider?: string;
  tokens?: Tokens;
  costUsd?: number;
  ms?: number;
  /** 프롬프트 판(4, 4.1 …) */
  prompt?: number;
}
