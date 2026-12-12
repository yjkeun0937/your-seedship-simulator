// 시뮬레이션 상태(기록 v4의 MonthState에 대응). 통합 기획서 v0.10 2·9·10·11·14·15·18장.

import type { BaseKind, EnvGrade, Res, ResId } from './data';
export type { BaseKind };
import type { World } from './world';

export type Loc = 'surface' | 'orbit' | 'star';
export type Limit = 'labor' | 'energy' | 'input' | 'upkeep' | 'cap' | 'idle' | 'outage';

export interface Facility {
  type: string;
  cap: number;
  /** 가동률 0~1 */
  active: number;
  limit?: Limit;
  labor: { h: number; d: number; a: number; ai: number };
  /** 시운전 남은 달 */
  commission?: number;
  /** 자기 생산물로 낸 유지보수 몫(이번 달 산출에서 뺀다). 생산자가 자기 산출물 부족으로 멈추지 않게 한다 */
  selfDebt?: Res;
  /** 파손 용량(v0.15.3): 재해로 잃은 용량. 공간은 그대로 차지하고 산출·유지비는 없다. 복구 공사로 싸게 되살린다 */
  broken?: number;
  /** 유지보수 부족 마모(v0.15.3): 0~0.5. 부족 비율의 절반을 목표로 매달 10%씩 다가가고, 가동률에 (1 − 마모)를 곱한다 */
  wear?: number;
  /** 일시 정지(v0.11.4, 플레어): 이 몫만큼 돌지 못하고 매달 step씩 복구된다 */
  outage?: { frac: number; step: number };
}

export interface Base {
  id: string;
  name: string;
  kind: BaseKind;
  body: string;
  loc: Loc;
  env: EnvGrade;
  space: number;
  maxSpace: number;
  fac: Record<string, Facility>;
  residents: number;
  gravity: number;
  createdM: number;
  /** 우주 조선소 공작 공장이 있는 거점(v0.15): 제련소·첨단 부품 공장 효율 ×1.15 */
  workshop?: boolean;
}

export type SiteKind = 'build' | 'newbase' | 'space' | 'relocate';

/** 약속 공사(v0.14.1): 선택(방침·실행형)이 확정한 공사. 시설을 정하거나(fac), 필요를 정하고 운영자가 시설·자리를 고른다(need) */
export interface Pledge {
  tag: string;
  label: string;
  fac?: string;
  need?: string;
  n?: number;
  /** 대기열에 들어온 달 */
  m: number;
  blocked?: string;
}

export interface Site {
  id: string;
  kind: SiteKind;
  /** 대상 거점(newbase는 완공 때 만든다) */
  base?: string;
  body?: string;
  loc?: Loc;
  baseKind?: BaseKind;
  fac?: string;
  cap: number;
  /** 이전 site: 출발 거점 */
  from?: string;
  need: Res;
  got: Res;
  phase: 'travel' | 'gather' | 'build';
  travelLeft: number;
  monthsTotal: number;
  monthsLeft: number;
  /** 건설 중 필요 관리력(1차) */
  labor: number;
  /** 이번 달 받은 관리력 비율 */
  laborGot: number;
  /** 정전 중 비상 대체 자재를 썼다(v0.11.3) */
  emergency?: boolean;
  /** 파손 용량 복구 공사(v0.15.3) */
  repair?: boolean;
  /** 공사 일손 중 사람 몫(사기 → 건설 속도, v0.11.1) */
  hShare?: number;
  /** 새 거점 인력(이동 중에도 묶인다) */
  crew: { h: number; d: number; a: number };
  reason: string;
  startM: number;
  /** 꾸러미 거점의 추가 공간 */
  kitSpace?: number;
  /** 자재 조달 우선순위(긴급도) */
  pri?: number;
  /** 새 거점이 완공되면 바로 지을 시설 */
  intent?: { fac: string; n: number; pri?: number };
  /** 꾸러미로 채운 용량(취소하면 꾸러미로 되돌린다) */
  kit?: number;
  /** 일손을 거의 못 받은 채 이어진 건설 개월 수(교착 풀기) */
  stallM?: number;
  /** 약속 공사(v0.14.1): 방침·실행형 선택이 확정한 공사(방침 id). 위기·멈춤으로 취소하지 않는다 */
  pledge?: string;
}

export interface Mission {
  id: string;
  kind: 'explore';
  body: string;
  drones: number;
  phase: 'build' | 'travel' | 'survey';
  left: number;
  surveyMonths: number;
  startM: number;
  note: string[];
}

export interface Gestation {
  base: string;
  doneM: number;
  n: number;
}

export interface People {
  /** 깨어 있는 사람의 나이별(0~119세) 인원 */
  cohorts: number[];
  dormant: number;
  thawing: { n: number; doneM: number; children: number }[];
  embryos: { earth: number; local: number };
  vital: {
    born: number; bornWomb: number; birthFail: number; deaths: number; deathsAging: number; deathsFamine: number;
    deathsAccident: number; podLoss: number; thawed: number;
  };
}

export interface Society {
  morale: number;
  cohesion: number;
  legitimacy: number;
  axes: { expand: number; risk: number; consensus: number; ai: number };
  polarization: number;
}

export interface Modifier {
  id: string;
  source: 'card' | 'earth' | 'event' | 'facility' | 'location' | 'choice' | 'discovery' | 'tech' | 'era' | 'labor' | 'project';
  target: {
    /** harm: 나쁜 효과 감쇄(생존 열망, v0.14). overwork: 비상 근무 부담(채널별 값, 화면·추적용. 효과는 overwork.ts가 건다) */
    kind: 'efficiency' | 'facilityEff' | 'upkeep' | 'leapCost' | 'risk' | 'society' | 'yield' | 'modifier' | 'morale' | 'aiCap' | 'thaw' | 'harm' | 'overwork';
    facility?: string;
    modifierId?: string;
    risk?: string;
  };
  op: 'mul' | 'add';
  value: number;
  duration: 'permanent' | { months: number; startM: number } | { decayPerYear: number; startM: number }
    | { ramp: { from: number; to: number; months: number; startM: number } };
  label: string;
  startM: number;
  /** 목표 추적 모디파이어(v0.14, 비상 근무 부담): 채널별 지금 값 v와 최종값 t */
  channels?: Record<string, { v: number; t: number }>;
}

export interface TraceFactor {
  name: string;
  value: number | string;
  how?: string;
}

export interface Trace {
  base?: number;
  factors: TraceFactor[];
  final?: number;
  roll?: number;
}

export interface CodeEvent {
  id: string;
  m: number;
  kind:
    | 'policy' | 'complete' | 'newbase' | 'thaw' | 'thawEnd' | 'birth' | 'birthFail' | 'podLoss' | 'shortage' | 'blackout' | 'risk' | 'earth'
    | 'explore' | 'discovery' | 'leap' | 'leapEnd' | 'relocate' | 'alert' | 'milestone' | 'capture' | 'ending' | 'choice' | 'judge' | 'social'
    | 'card' | 'labor' | 'project';
  text: string;
  ref?: string;
  data?: Record<string, number | string>;
  trace?: Trace;
}

export interface Decision {
  m: number;
  what: string;
  why: string;
  score?: number;
  trace?: Trace;
}

export interface Weights {
  welfare: number;
  basic: number;
  derived: number;
  energy: number;
  expand: number;
  project: number;
}

export interface MonthSummary {
  m: number;
  pop: [number, number, number, number, number, number]; // 성인, 아동, 노년, 동면, 해동 중, 태아
  vital: [number, number, number, number]; // 이번 달 출생, 사망, 포드 손실, 출산 실패
  stock: number[];
  energy: [number, number, number];
  labor: [number, number, number, number, number]; // 인간, 드론, 안드로이드, AI, 유휴 비율
  society: [number, number, number];
  efficiency: number;
  tech: number;
  bases: number;
  bodies: number;
  sites: number;
  propellant: number;
  /** 연구 누적, 이번 달 연구소·AI 산출, 연구 보너스 b */
  research: [number, number, number, number];
  /** 수용 한계: 지금 최대 인구, 출산 배율 */
  capacity: [number, number];
  /** 화면용(v0.13, 옛 기록에는 없다): 비축 상한(RES_IDS 순서) */
  cap?: number[];
  /** 화면용(v0.13): 양극화, 성향 4축(확장·모험·합의·AI), 쾌적함 비율(%) */
  social?: [number, number, number, number, number, number];
  /** 화면용(v0.13): 이번 달 연구 증감 중 지구 자료, 탐사 발견, 손실 */
  resSrc?: [number, number, number];
  /** 화면용(v0.13): 수송 부족 비율 */
  tshort?: number;
}

export interface SimState {
  seed: number;
  world: World;
  m: number;
  /** 긴급 출발 준비 기간(년). 없으면 정상 출발 */
  emergency?: number;
  /** 수용 한계 어림(11-8, 시작 때 한 번) */
  capacity?: import('./capacity').Capacity;
  /** 연구 누적값(8-13). 쓰지 않는다 */
  research: number;
  /** 이번 달 연구 증감 내역 */
  researchMonth: { lab: number; ai: number; earth: number; discovery: number; loss: number };
  stock: Record<ResId, number>;
  cap: Record<ResId, number>;
  baseCap: Record<ResId, number>;
  energyStored: number;
  bases: Base[];
  sites: Site[];
  missions: Mission[];
  gest: Gestation[];
  people: People;
  drones: number;
  androids: number;
  /** 천체계별 메인 AI 용량(개척선 AI) */
  aiBase: Record<string, number>;
  society: Society;
  tech: {
    level: 1 | 2 | 3;
    /** cost·energy는 시작 때 정해 고정한 월 비용 */
    leap?: { to: 2 | 3; startM: number; months: number; progress: number; cost: { alloy: number; parts?: number; chip: number }; energy: number };
  };
  modifiers: Modifier[];
  explored: Record<string, boolean>;
  policy: Weights;
  /** 이번 달 계산 결과(화면·리포트용) */
  flow: Record<ResId, { prod: number; use: number }>;
  /** 지난달 흐름(자동 운영자·상한 판단용) */
  lastFlow: Record<ResId, { prod: number; use: number }>;
  /** laser: 스웜 첫 고리가 우주 거점에 보낸 전력(v0.16.2). use에는 들지 않는다 */
  energy: { prod: number; use: number; laser?: number };
  laborUse: {
    /** 감독·일을 배정하고 남은 AI 용량 */
    aiIdle?: number;
    /** 이번 달 일자리 수요 합과 못 채운 몫(관리력 단위, v0.14.4 화면용, 계산에 쓰지 않음) */
    need?: number; short?: number;
    human: number; drone: number; android: number; ai: number; idle: number; humanAvail: number; droneAvail: number; androidAvail: number };
  /** net: 화면용 거점별 순수지(v0.13, 계산에 쓰지 않음) */
  transport: { prop: number; short: number; net?: Record<string, Partial<Record<ResId, number>>> };
  shortage: { food: number; goods: number; housing: number; childcare: number };
  events: CodeEvent[];
  decisions: Decision[];
  /** 이번 달 사건(달마다 비운다) */
  monthEvents: CodeEvent[];
  vitalMonth: [number, number, number, number];
  nextId: number;
  /** 사회 상태 내부(v0.11.1: 기대 수준, 사회 기억, 성향 기준점·오프셋) */
  social?: import('./social').SocialState;
  /** 취소된 공사 id(최근 것, 이야기 엔진이 새 거점 약속의 뒤탈을 본다. v0.11.3) */
  siteCancelled?: string[];
  ended?: { kind: string; m: number };
  /** 자동 운영자 내부 기억 */
  op: {
    surplusMonths: Partial<Record<ResId, number>>; lastExploreM: number; thawPlan: number; wantDrones: number; wantAndroids: number; aiGap?: number; transportPenalty: number; droneIdle: number; idleDroneMonths?: number;
    /** 위기 상태: 정전량, 유지보수 부족, 위기 지속 개월 */
    energyCut: number; upkeepShort: number; crisisMonths: number; crisis: boolean;
    /** 지난달 운영자 필요의 긴급도(이야기 엔진의 효과 여지·상황 표시) */
    needUrg?: Record<string, number>;
    /** 자원 조건은 됐는데 연구가 모자라 도약을 못 함 */
    leapWait?: boolean;
    /** 비상 근무로 메운 일손(v0.14) */
    otExtraUsed?: number;
    chipTight?: boolean; energyPlan?: number; foodNoRoom?: number; seedshipPush?: boolean; deathAvg?: number; capF?: number;
    /** 자재가 모자라 막힌 양(다음 달 그 자재의 생산을 늘린다) */
    blocked: Partial<Record<ResId, number>>;
    /** 지표 거점별 올림 추진제 12개월 평균(v0.15, 질량 투사기) */
    liftProp?: Record<string, number>;
    /** 약속 공사 대기열(v0.14.1): 선택이 확정한 공사. 자리가 없으면 넓히며 다음 달 다시 놓는다 */
    pledges?: Pledge[];
  };
  /** 개척선 화물의 시설 꾸러미(자재가 이미 있는 site) */
  kits: Record<string, number>;
  kitBases: BaseKind[];
  /** 지구 링크 */
  earth: { silentUntil: number; frontier: number; universal: number };
  /** 이야기 엔진(v0.11). 없으면 선택 없이 진행한다 */
  story?: import('./story/types').StoryState;
  /** 시작 조건(v0.14): 항목 배수·운·카드·출발 여건 등급·여건 보정 D */
  start?: import('./start').StartInfo;
  /** 지연 공개 카드(v0.14) */
  cardQueue?: import('./start').QueuedCard[];
  /** 비상 근무(v0.14) */
  overwork?: import('./overwork').OverworkState;
  /** 개척선에 싣고 온 탐사선(v0.14.1). 다 쓰면 탐사선을 만든다 */
  probes?: number;
  /** 대사업(v0.15) */
  projects?: import('./projects').Project[];
  proj?: import('./projects').ProjState;
  /** 외부 항성계 목록(v0.15). 실제 값은 숨긴다 */
  stars?: import('./projects').ExtStar[];
  /** 거점 본부 소급 확인을 했다(v0.14) */
  hqChecked?: boolean;
  /** 결말 판정용 카운터(v0.14): 퇴보 개월, 깨어 있는 사람 0 개월, 사람 0 개월 */
  endWatch?: { regressM: number; asleepM: number; noHumanM: number };
}
