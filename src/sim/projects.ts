// 대사업(v0.15, 통합 기획서 17-2·17-3·17-4, 프로젝트 문서 `claude/v0.15-기획-초안.md` 3·6·7·8장).
// 단계가 있는 장기 공사. 착수는 선택지(실행형·결의)로만, 진행은 여기서 한다.
//   - 자재: 속도(느긋·보통·총력)가 정한 몫을 모든 대사업이 남은 자재 비율로 나눠 가져간다(3-3)
//   - 일손: 1차(드론 가능), 생존 일자리가 아니다(economy.allocateLabor가 사업 일자리를 붙인다)
//   - 진행: 일손 × 사기 출력, 모은 자재 비율을 앞지르지 않는다. 기간 × (1 − 연구 보너스)
//   - 외부 항성계 목록(6장): 판 시작 때 만들고 실제 값은 숨긴다. 망원경은 추정치, 탐사선은 실제 값

import { FAC, RES_IDS, RES_NAME, TECH_VALS, type Res, type ResId } from './data';
import { addMod, event, fmt, popSplit, researchBonus } from './model';
import { OP } from './tuning';
import { addResearch } from './research';
import { rng, between } from './rng';
import { addMemory, moraleOut, activeMemories } from './social';
import { generateSystem, habitability, type StarType } from './starsystem';
import { buildWorld } from './world';
import { GRADE_CUTS, GRADE_NAMES, systemIndicators } from './start';
import { addHQ } from './sites';
import { maxPopNow } from './capacity';
import type { Base, SimState } from './types';

export type ProjKind = 'shipyard' | 'launcher' | 'telescope' | 'probe' | 'swarm' | 'habitat' | 'seedship' | 'elevator';
export const PROJ_KINDS: ProjKind[] = ['shipyard', 'launcher', 'telescope', 'probe', 'swarm', 'habitat', 'seedship', 'elevator'];
export const PROJ_NAME: Record<ProjKind, string> = {
  shipyard: '우주 조선소', launcher: '가속 발사대', telescope: '거대 우주 망원경', probe: '성간 탐사선', swarm: '다이슨 스웜',
  habitat: '거대 우주 거주구', seedship: '씨앗선', elevator: '우주 엘리베이터',
};

export type Speed = 'slow' | 'normal' | 'full';
export const SPEED_NAME: Record<Speed, string> = { slow: '느긋', normal: '보통', full: '총력' };

export interface Project {
  id: string;
  kind: ProjKind;
  /** 단계 순번(0부터) */
  stage: number;
  /** 사업장 천체와 사업을 맡은 거점(자재 수송의 도착지) */
  body: string;
  base: string;
  need: Res;
  got: Res;
  monthsLeft: number;
  monthsTotal: number;
  labor: number;
  laborGot: number;
  hShare?: number;
  startM: number;
  stageM: number;
  /** 기다림: 탐사선 목표 고르기, 2차 표결, 단계 연구 기준 */
  wait?: 'target' | 'vote2' | 'research';
  /** 탐사선 목표·씨앗선 목적지(외부 항성계 id) */
  target?: string;
  /** 스웜: 이번 단계에 만든 구획 */
  segMade?: number;
  /** 1차 표결(두 번 표결) 달 */
  vote1M?: number;
  /** 2차 표결을 다시 할 수 있는 달 */
  vote2After?: number;
  /** 스웜 4단계 2차 표결(구획 배치) 통과 */
  vote2Pass?: boolean;
  /** 스웜 구획 생산 속도의 남는 몫(대사업 배율 시험) */
  segAcc?: number;
  /** 부결 뒤 다시 올릴 달(스웜 1차) */
  retryM?: number;
  /** 거대 거주구 확장 구역 수 */
  zones?: number;
  /** 엘리베이터 중력 배율(자재·기간) */
  gMul?: number;
  /** 망원경 확장(간섭계) */
  expand?: boolean;
  /** 씨앗선 승선 인원(5단계에 정한다) */
  crew?: number;
}

export interface ExtStar {
  id: string;
  name: string;
  dist: number;
  type: StarType;
  lum: number;
  /** 태양계(지구). 목표가 될 수 없다 */
  earth?: boolean;
  /** 숨긴 실제 값(탐사선 자료가 오기 전에는 보이지 않는다) */
  truth?: { grade: number; score: number; hab: boolean; flare: string; planets: number; giant: boolean; belt: boolean; life: boolean; note: string };
  est?: { hab: '보인다' | '흔적' | '안 보인다'; flare: '조용' | '보통' | '활발'; planets: number; giant: boolean; belt: boolean; score: number; lo: number; hi: number; life: boolean; m: number; acc: 0 | 1 };
  status: 'seen' | 'observing' | 'estimated' | 'probe' | 'data' | 'lost';
  probe?: { launchM: number; arriveM: number; dataM: number; lost: boolean };
  dataM?: number;
  seeds?: { launchM: number; arriveM: number; n: number }[];
}

export interface VoteRec {
  m: number;
  kind: ProjKind;
  label: string;
  round: 1 | 2;
  need: number;
  rate: number;
  pass: boolean;
  factors: { name: string; v: number }[];
  roll: number;
}

export interface ProjState {
  speed: Speed;
  pauseUntil?: number;
  done: { kind: ProjKind; body: string; base: string; m: number }[];
  votes: VoteRec[];
  /** 부결 뒤 다시 상정할 수 있는 달(종류 또는 종류:천체) */
  voteWait: Record<string, number>;
  seedLaunchM?: number;
  seeds: number;
  probes: number;
  yard?: string;
  telescope?: { acc: 0 | 1; obs?: { star: string; left: number } };
  laser?: boolean;
  /** 스웜 3단계: 우주 거점 레이저 송전 */
  ring?: boolean;
  segRate: number;
  /** 위기·칩 압박으로 자재를 못 가져간 달 */
  stalledM: number;
  /** 이번 달 가져간 자재(화면·리포트) */
  take: Partial<Record<ResId, number>>;
  stagesDone: number;
  /** 사업 때문에 막힌 보통 공사 개월(의제 '대사업 속도') */
  crowdM: number;
  /** 띄운 스웜 구획 수(재해로 잃은 구획을 공장이 다시 만든다) */
  segBuilt?: number;
  /** 행성 차광(v0.16.2, 13-2): 모항 지표 태양광·온실·개방 농지 산출 −frac, months에 걸쳐 선형 회복 */
  shade?: { frac: number; startM: number; months: number };
}

// ---------------------------------------------------------------- 단계

interface StageDef {
  name: string;
  need: Res;
  months: number;
  /** 완공 사건 문장(★) */
  star?: string;
  /** 스웜 구획 수와 공장 속도(월) */
  segs?: number;
  rate?: number;
  /** 단계 연구 기준 */
  research?: number;
}

const SEG_COST: Res = { alloy: 300, parts: 600 };

export const STAGES: Record<ProjKind, StageDef[]> = {
  shipyard: [
    { name: '궤도 골조', need: { alloy: 6000, parts: 4000 }, months: 12, star: '첫 골조: 트러스와 도킹 허브가 궤도에 섰다' },
    { name: '건조 선대', need: { alloy: 10000, parts: 6000 }, months: 18 },
    { name: '공작 공장', need: { alloy: 4000, parts: 6000, chip: 3000 }, months: 12 },
    { name: '연료 저장·시험 구역', need: { alloy: 3000, parts: 2000, prop: 10000 }, months: 8, star: '조선소 가동: 이제 별 사이를 건널 배를 지을 수 있다' },
  ],
  launcher: [
    { name: '부지 조사·기초', need: { base: 20000, alloy: 2000 }, months: 6 },
    { name: '가속 레일', need: { base: 20000, alloy: 8000, rare: 3000 }, months: 24 },
    { name: '전력·축전 링', need: { alloy: 3000, parts: 6000 }, months: 12 },
    { name: '궤도 포획 장치', need: { alloy: 4000, parts: 3000, prop: 5000 }, months: 12 },
    { name: '시험 발사', need: {}, months: 3, star: '첫 화물이 하늘로: 가속 발사대가 첫 화물을 궤도로 쏘아 올렸다' },
  ],
  telescope: [
    { name: '분할 거울', need: { alloy: 5000, parts: 4000, chip: 6000 }, months: 18 },
    { name: '배치·조립', need: { alloy: 8000, parts: 3000, prop: 15000 }, months: 24, star: '거울을 펼치다: 거대 망원경의 분할 거울이 바깥 궤도에서 펼쳐졌다' },
    { name: '별가림막', need: { alloy: 3000, parts: 2000, prop: 5000 }, months: 12 },
    { name: '분광기·냉각', need: { chip: 4000, vol: 5000 }, months: 12, star: '첫 외계 행성 사진: 이웃 별의 행성이 처음으로 점 하나로 찍혔다' },
    { name: '간섭계 확장', need: { alloy: 13000, parts: 7000, chip: 6000, prop: 15000 }, months: 30, star: '간섭계 완성: 두 번째 망원경이 멀리 떠 해상도가 높아졌다' },
  ],
  probe: [
    { name: '계측기', need: { parts: 2000, chip: 4000 }, months: 12 },
    { name: '선체·먼지 방패', need: { alloy: 2000, parts: 1000, vol: 2000 }, months: 8 },
    { name: '추진부', need: { chip: 1000, ffuel: 500 }, months: 8 },
    { name: '시험·목표 선정', need: {}, months: 2 },
  ],
  swarm: [
    { name: '스웜 공장', need: { base: 10000, alloy: 4000, parts: 6000, chip: 1000 }, months: 12, research: 300000 },
    { name: '시험 구획', need: {}, months: 0, segs: 3, rate: 1, star: '첫 집광기가 펼쳐졌다: 별 둘레에 얇은 거울이 처음 떴다' },
    { name: '첫 고리', need: {}, months: 0, segs: 30, rate: 1, star: '첫 고리: 구획 30개가 별 둘레를 돈다. 우주 거점에 레이저로 전력을 보낸다' },
    { name: '집광 띠', need: { alloy: 10000, parts: 15000 }, months: 0, segs: 300, rate: 5, research: 3000000, star: '레이저 추진 어레이: 집광 띠가 탐사선과 씨앗선을 밀어 줄 수 있다' },
    { name: '스웜', need: { alloy: 30000, parts: 45000 }, months: 0, segs: 3000, rate: 20, research: 10000000, star: '항성이 흐려졌다: 스웜이 별빛의 눈에 띄는 몫을 가린다' },
  ],
  habitat: [
    { name: '소행성 포획', need: { prop: 30000, alloy: 2000 }, months: 24, star: '두 번째 달: 외피 재료로 쓸 소행성이 사업장 궤도에 끌려왔다' },
    { name: '주 골격', need: { alloy: 40000, parts: 20000 }, months: 36 },
    { name: '외피·차폐', need: { base: 150000, alloy: 10000 }, months: 24 },
    { name: '채광창·발전', need: { alloy: 8000, parts: 15000, chip: 3000 }, months: 18 },
    { name: '회전 시작', need: {}, months: 6, star: '하늘이 돌기 시작했다: 거대 거주구가 1 G까지 돈다' },
    { name: '대기 주입', need: { n2: 6000, vol: 10000 }, months: 12 },
    { name: '토양·생태', need: { vol: 10000, food: 50000, base: 20000 }, months: 12, star: '첫 입주: 거대 우주 거주구의 첫 구역에 사람들이 들어갔다' },
  ],
  seedship: [
    { name: '선박 골격', need: { alloy: 30000, parts: 10000 }, months: 24, star: '용골을 놓다: 씨앗선의 용골이 조선소 큰 선대에 놓였다' },
    { name: '동력로·엔진', need: { alloy: 10000, parts: 10000, chip: 30000 }, months: 24 },
    { name: '외장', need: { alloy: 10000, vol: 30000 }, months: 18 },
    { name: '내부 시설', need: { parts: 20000, chip: 70000, goods: 50000 }, months: 30 },
    { name: '화물·개척민 수송', need: { prop: 100000, ffuel: 20000 }, months: 12 },
    { name: '출발', need: {}, months: 1 },
  ],
  elevator: [
    { name: '정점 정거장', need: { alloy: 6000, parts: 4000 }, months: 12 },
    { name: '평형추 소행성 견인', need: { prop: 40000, alloy: 2000 }, months: 30, star: '하늘의 닻: 평형추 소행성이 정지궤도 바깥에 자리를 잡았다' },
    { name: '첫 리본', need: { vol: 20000, chip: 3000, alloy: 2000 }, months: 18 },
    { name: '지상 앵커', need: { base: 30000, alloy: 4000, parts: 4000 }, months: 18 },
    { name: '리본 보강', need: { vol: 60000, alloy: 8000, chip: 2000 }, months: 120 },
    { name: '운용 개시', need: {}, months: 1, star: '하늘로 가는 길: 우주 엘리베이터가 운용을 시작했다' },
  ],
};

/** 거대 거주구 확장 구역(2·3·6·7단계의 절반, 최대 4회) */
const ZONE: StageDef = { name: '확장 구역', need: { alloy: 25000, parts: 10000, base: 85000, n2: 3000, vol: 10000, food: 25000 }, months: 36, star: '' };
const ZONES_MAX = 4;
const MEGAHAB_SPACE = 100000;

/** 등장 조건(3-2): 기술 T3 + 연구 기준 + 선행. 인구는 씨앗선만 */
export const PROJ_GATE: Record<ProjKind, { research: number; after?: ProjKind; pop?: number }> = {
  shipyard: { research: 300000 },
  launcher: { research: 300000 },
  telescope: { research: 500000, after: 'shipyard' },
  probe: { research: 1000000, after: 'shipyard' },
  swarm: { research: 300000, after: 'launcher' },
  habitat: { research: 1000000, after: 'shipyard' },
  seedship: { research: 2000000, after: 'shipyard', pop: 15000 },
  elevator: { research: 3000000 },
};

/** 결의(8-2): 두 번 표결(66.7%)과 한 번 표결(60%) */
const VOTE: Partial<Record<ProjKind, { two: boolean; aff: Partial<Record<'expand' | 'risk' | 'consensus' | 'ai', number>> }>> = {
  seedship: { two: true, aff: { expand: 2, risk: 1 } },
  habitat: { two: false, aff: { expand: 1, consensus: 1 } },
  elevator: { two: false, aff: { risk: 1, expand: 1 } },
};
const SWARM_VOTE_AFF = { expand: 1, ai: 1 };
/**
 * 찬성률의 기준값(2026-12-11 기획자 결정): 처음 사양 50%에서는 씨앗선 1차 표결의 평균 찬성이 55.6%라(2070 3판 51번 중 2번 통과)
 * 평균이 문턱 66.7% 근처에 오도록 +11을 올렸다. 모든 결의에 같이 건다
 */
export const VOTE_BASE = 61;
/** 씨앗선 출항 뒤 다음 씨앗선 결의 감소(%p, 해마다 1%p씩 풀림) */
export const SEED_AFTER = 30;
/** 두 번 표결의 2차 기준(2026-12-11 기획자 결정: 한번 시작된 것은 더 진행하기 쉽게) */
export const VOTE2_NEED = 50;
/** 재투표 대기(부결 뒤 10년), 두 번 표결의 간격(10년) */
const VOTE_WAIT_M = 120;
const VOTE_GAP_M = 120;

/** 속도별 몫(3-3): 최대 생산 용량의 비율과 남길 비축(개월) */
const SHARE: Record<Speed, { frac: number; keep: number }> = { slow: { frac: 0, keep: 0 }, normal: { frac: 0.15, keep: 6 }, full: { frac: 0.35, keep: 3 } };
/** 탐사선 소실 확률(6-3) */
const PROBE_LOSS = 0.15;
/** 순항 속도(광속 비율): 정착지 기술 수준 값(TECH_VALS, 22-4 A). 탐사선은 × 2 */
const cruiseOf = (s: SimState) => TECH_VALS[s.tech.level].cruise;

// ---------------------------------------------------------------- 상태

export function projState(s: SimState): ProjState {
  return (s.proj ??= { speed: 'normal', done: [], votes: [], voteWait: {}, seeds: 0, probes: 0, segRate: 0, stalledM: 0, take: {}, stagesDone: 0, crowdM: 0 });
}

export const projects = (s: SimState) => (s.projects ??= []);
export const isDone = (s: SimState, k: ProjKind, body?: string) => projState(s).done.some((d) => d.kind === k && (!body || d.body === body));
export const active = (s: SimState, k: ProjKind) => projects(s).filter((p) => p.kind === k);

function stageDef(p: Project): StageDef {
  if (p.kind === 'habitat' && p.stage >= STAGES.habitat.length) return ZONE;
  return STAGES[p.kind][p.stage];
}

/** 천체의 엘리베이터 중력 배율(7-6): × (0.3 + 0.7 × 중력) */
export const gravityMul = (g: number) => 0.3 + 0.7 * Math.min(1.5, Math.max(0, g));

function stageNeed(s: SimState, p: Project): Res {
  const d = stageDef(p);
  const out: Res = {};
  const launcher = projState(s).done.some((x) => x.kind === 'launcher');
  for (const [r, v] of Object.entries(d.need) as [ResId, number][]) {
    let a = v * (p.gMul ?? 1);
    if (r === 'prop' && launcher && ((p.kind === 'habitat' && p.stage === 0) || (p.kind === 'elevator' && p.stage === 1))) a *= 0.5;
    if (r === 'prop' && p.kind === 'seedship' && projState(s).laser) a *= 0.5;
    // 씨앗선 건조 배율(1~4단계, 시험 손잡이): 자재(여기)와 기간(stageMonths)에 같은 배율. 5단계(연료·화물)는 그대로
    if (p.kind === 'seedship' && p.stage <= 3) a *= OP.seedCostMul;
    a *= OP.projCostMul;
    if (r === 'ffuel' && p.kind === 'probe' && projState(s).laser) a = 0;
    out[r] = a;
  }
  // 스웜 구획 자재
  if (d.segs) for (const [r, v] of Object.entries(SEG_COST) as [ResId, number][]) out[r] = (out[r] ?? 0) + v * OP.projCostMul * d.segs;
  return out;
}

function stageMonths(s: SimState, p: Project): number {
  const d = stageDef(p);
  let m = d.months * (p.gMul ?? 1) * (1 - Math.min(0.5, researchBonus(s)));
  // 정점 항구(7-6 ①): 그 천체계 궤도의 엘리베이터가 궤도 대사업 단계 기간을 15% 줄인다
  const host = s.bases.find((b) => b.id === p.base);
  if (host && ['shipyard', 'habitat', 'seedship', 'probe', 'telescope'].includes(p.kind)) {
    const sys = s.world.bodies[host.body]?.system;
    if (projState(s).done.some((x) => x.kind === 'elevator' && s.world.bodies[x.body]?.system === sys)) m *= 0.85;
  }
  // 씨앗선 건조 배율(1~4단계, 시험 손잡이): 자재와 기간에 같은 배율
  if (p.kind === 'seedship' && p.stage <= 3) m *= OP.seedCostMul;
  // 모든 대사업 비용·기간 배율(시험 손잡이)
  m *= OP.projCostMul;
  return Math.max(d.months > 0 ? 1 : 0, m);
}

const massOf = (r: Res) => Object.values(r).reduce((a, v) => a + (v ?? 0), 0);

function beginStage(s: SimState, p: Project): void {
  p.need = stageNeed(s, p);
  p.got = {};
  p.monthsTotal = p.monthsLeft = stageMonths(s, p);
  // 일손: 자재 300당 1(10~1,000). 큰 사업은 노는 일손을 꽤 쓴다(4-4 일손 유휴 목표, 2026-12-11 기획자 결정: 늘려서 시험)
  p.labor = Math.max(10, Math.min(1000, 10 + massOf(p.need) / 300));
  p.stageM = s.m;
  p.segMade = 0;
  const d = stageDef(p);
  if (d.research && s.research < d.research) p.wait = 'research';
}

// ---------------------------------------------------------------- 착수 조건과 자리

export interface StartCheck {
  ok: boolean;
  why?: string;
  host?: Base;
  body?: string;
}

const orbitBases = (s: SimState) => s.bases.filter((b) => b.loc === 'orbit' && (b.kind === 'station' || b.kind === 'deepbase' || b.kind === 'megahab'));

/** 종류 하나의 착수 가능 여부와 사업장. 천체마다 하나인 종류는 가장 나은 천체를 고른다 */
export function canStart(s: SimState, kind: ProjKind): StartCheck {
  const g = PROJ_GATE[kind];
  const ps = projState(s);
  if (s.tech.level < 3) return { ok: false, why: '기술 T3 전' };
  if (s.research < g.research) return { ok: false, why: `연구 ${fmt(g.research)} 필요` };
  if (g.after && !isDone(s, g.after)) return { ok: false, why: `${PROJ_NAME[g.after]}이(가) 먼저 있어야 한다` };
  if (g.pop && popSplit(s).awake < g.pop) return { ok: false, why: `깨어 있는 인구 ${fmt(g.pop)}명 필요` };
  if ((ps.voteWait[kind] ?? -1) > s.m) return { ok: false, why: '부결 뒤 10년 대기' };
  const busy = active(s, kind).length > 0;
  switch (kind) {
    case 'shipyard':
    case 'telescope':
    case 'habitat':
    case 'swarm': {
      if (busy || isDone(s, kind)) return { ok: false, why: '이미 있다' };
      if (kind === 'swarm') {
        const lb = ps.done.filter((d) => d.kind === 'launcher').map((d) => s.bases.find((b) => b.id === d.base)).find((b) => b);
        return lb ? { ok: true, host: lb, body: lb.body } : { ok: false, why: '가속 발사대 거점이 없다' };
      }
      if (kind === 'habitat') {
        const yard = s.bases.find((b) => b.id === ps.yard);
        return yard ? { ok: true, host: yard, body: yard.body } : { ok: false, why: '조선소 거점이 없다' };
      }
      const ob = orbitBases(s);
      if (!ob.length) return { ok: false, why: '궤도 거점이 없다' };
      let host: Base;
      if (kind === 'telescope') host = [...ob].sort((a, b) => (s.world.bodies[b.body]?.au ?? 0) - (s.world.bodies[a.body]?.au ?? 0))[0];
      else host = [...ob].sort((a, b) => Number(b.body === s.world.home) - Number(a.body === s.world.home) || b.residents - a.residents)[0];
      return { ok: true, host, body: host.body };
    }
    case 'probe':
    case 'seedship': {
      if (busy) return { ok: false, why: '이미 짓고 있다' };
      if (kind === 'probe' && !(s.stars ?? []).some((x) => !x.earth && (x.status === 'seen' || x.status === 'estimated' || x.status === 'observing' || x.status === 'lost'))) return { ok: false, why: '보낼 별이 없다' };
      const yard = s.bases.find((b) => b.id === ps.yard);
      return yard ? { ok: true, host: yard, body: yard.body } : { ok: false, why: '조선소 거점이 없다' };
    }
    case 'launcher': {
      const c = launcherSites(s);
      return c.length ? { ok: true, host: c[0], body: c[0].body } : { ok: false, why: '0.4 G 이하·대기 없는 천체의 지표 거점이 없다' };
    }
    case 'elevator': {
      const c = elevatorSites(s);
      return c.length ? { ok: true, host: c[0], body: c[0].body } : { ok: false, why: '엘리베이터를 세울 지표 거점이 없다' };
    }
  }
}

/** 두 번째부터의 발사대·엘리베이터는 쓸모가 있는 천체에만: 그 천체 지표 거점의 올림 추진제가 월 300 이상이거나 사람이 500명 이상 */
function busyBody(s: SimState, body: string): boolean {
  const bs = s.bases.filter((b) => b.body === body && b.loc === 'surface');
  return bs.reduce((a, b) => a + (s.op.liftProp?.[b.id] ?? 0), 0) >= 300 || bs.reduce((a, b) => a + b.residents, 0) >= 500;
}

/** 가속 발사대 후보: 0.4 G 이하·대기 없음, 지표 거점, 그 천체에 발사대가 없음. 사는 사람·공간 순 */
export function launcherSites(s: SimState): Base[] {
  const ps = projState(s);
  const first = !ps.done.some((d) => d.kind === 'launcher') && !active(s, 'launcher').length;
  return s.bases
    .filter((b) => b.loc === 'surface' && b.kind !== 'ship' && b.kind !== 'floatbase')
    .filter((b) => {
      const w = s.world.bodies[b.body];
      return w && !w.giant && w.gravity <= 0.4 && !w.atmosphere && (first || busyBody(s, b.body)) && !ps.done.some((d) => d.kind === 'launcher' && d.body === b.body) && !active(s, 'launcher').some((p) => p.body === b.body) && (ps.voteWait[`launcher:${b.body}`] ?? -1) <= s.m;
    })
    .sort((a, b) => b.residents - a.residents || b.space - a.space)
    .filter((b, i, arr) => arr.findIndex((x) => x.body === b.body) === i);
}

/** 엘리베이터 후보: 지표가 있는 천체마다 하나. (사는 사람 + 100) ÷ 중력 배율이 큰 순(저중력 위성이 먼저) */
export function elevatorSites(s: SimState): Base[] {
  const ps = projState(s);
  const first = !ps.done.some((d) => d.kind === 'elevator') && !active(s, 'elevator').length;
  return s.bases
    .filter((b) => b.loc === 'surface' && b.kind !== 'ship' && b.kind !== 'floatbase')
    .filter((b) => {
      const w = s.world.bodies[b.body];
      return w && !w.giant && w.type !== 'belt' && !w.type.startsWith('ast') && (first || busyBody(s, b.body)) && !ps.done.some((d) => d.kind === 'elevator' && d.body === b.body) && !active(s, 'elevator').some((p) => p.body === b.body) && (ps.voteWait[`elevator:${b.body}`] ?? -1) <= s.m;
    })
    .sort((a, b) => (b.residents + 100) / gravityMul(s.world.bodies[b.body].gravity) - (a.residents + 100) / gravityMul(s.world.bodies[a.body].gravity))
    .filter((b, i, arr) => arr.findIndex((x) => x.body === b.body) === i);
}

/** 대사업을 연다. 결의가 필요한 사업은 1차(또는 한 번) 표결을 먼저 한다. 돌려주는 값은 사건 문장 */
export function startProject(s: SimState, kind: ProjKind, why: string, body?: string): string {
  const c = canStart(s, kind);
  if (!c.ok || !c.host) return `${PROJ_NAME[kind]}을(를) 착수하지 못했다(${c.why ?? '조건'})`;
  let host = c.host;
  if (body && (kind === 'launcher' || kind === 'elevator')) {
    const alt = (kind === 'launcher' ? launcherSites(s) : elevatorSites(s)).find((b) => b.body === body);
    if (alt) host = alt;
  }
  const ps = projState(s);
  const bodyName = s.world.bodies[host.body]?.name ?? host.body;
  const label = kind === 'launcher' || kind === 'elevator' ? `${bodyName} ${PROJ_NAME[kind]}` : PROJ_NAME[kind];
  const v = VOTE[kind];
  let vote1M: number | undefined;
  if (v) {
    const r = holdVote(s, kind, v.two ? `${label} 건조 결의` : `${label} 사업 결의`, v.two ? 66.7 : 60, v.aff, 1);
    if (!r.pass) {
      ps.voteWait[kind === 'elevator' ? `elevator:${host.body}` : kind] = s.m + VOTE_WAIT_M;
      return `${label} 결의안 부결(찬성 ${r.rate.toFixed(1)}%, 기준 ${v.two ? 66.7 : 60}%). 10년 뒤 다시 올릴 수 있다`;
    }
    vote1M = s.m;
  }
  const p: Project = {
    id: `pj${s.nextId++}`, kind, stage: 0, body: host.body, base: host.id, need: {}, got: {}, monthsLeft: 0, monthsTotal: 0, labor: 6, laborGot: 0,
    startM: s.m, stageM: s.m, vote1M,
  };
  if (kind === 'elevator') p.gMul = gravityMul(s.world.bodies[host.body]?.gravity ?? 1);
  beginStage(s, p);
  projects(s).push(p);
  event(s, 'project', `대사업 착수: ${label}(${host.name}) — ${why}. 속도 ${SPEED_NAME[ps.speed]}`, { ref: host.id, data: { kind, star: 1 } });
  return `${label} 착수${vote1M !== undefined ? `(결의 통과 ${ps.votes[ps.votes.length - 1].rate.toFixed(1)}%)` : ''}`;
}

/** 망원경 확장(간섭계, 7-8 5단계) */
export function canExpandTelescope(s: SimState): boolean {
  const ps = projState(s);
  return !!ps.telescope && ps.telescope.acc === 0 && !active(s, 'telescope').length && s.research >= 1000000;
}

export function startTelescopeExpand(s: SimState): string {
  const done = projState(s).done.find((d) => d.kind === 'telescope');
  const host = s.bases.find((b) => b.id === done?.base) ?? orbitBases(s)[0];
  if (!host || !canExpandTelescope(s)) return '망원경을 넓히지 못했다';
  const p: Project = { id: `pj${s.nextId++}`, kind: 'telescope', stage: 4, body: host.body, base: host.id, need: {}, got: {}, monthsLeft: 0, monthsTotal: 0, labor: 6, laborGot: 0, startM: s.m, stageM: s.m, expand: true };
  beginStage(s, p);
  projects(s).push(p);
  event(s, 'project', `대사업 착수: 거대 우주 망원경 간섭계 확장(${host.name})`, { ref: host.id, data: { kind: 'telescope', star: 1 } });
  return '망원경 간섭계 확장 착수';
}

// ---------------------------------------------------------------- 결의(8장)

function recentDisaster(s: SimState): boolean {
  return activeMemories(s).some((m) => m.card === 'disaster-2' || m.card === 'disaster-3');
}

/** 찬성률(20-4 ⑦ + 8-2 ③)과 표결 */
export function voteRate(s: SimState, kind: ProjKind, aff: Partial<Record<'expand' | 'risk' | 'consensus' | 'ai', number>>): { base: number; factors: { name: string; v: number }[]; width: number } {
  const so = s.society;
  const f: { name: string; v: number }[] = [];
  let axis = 0;
  for (const [k, a] of Object.entries(aff) as ['expand' | 'risk' | 'consensus' | 'ai', number][]) axis += (a * so.axes[k]) / 100 * 15;
  f.push({ name: '성향', v: axis });
  f.push({ name: '정당성', v: ((so.legitimacy - 50) / 100) * 25 });
  f.push({ name: '사기', v: ((so.morale - 60) / 100) * 30 });
  const lv = s.overwork?.level ?? 0;
  if (lv >= 2) f.push({ name: `비상 근무 ${lv}단계`, v: lv >= 3 ? -10 : -5 });
  if (recentDisaster(s)) f.push({ name: '최근 큰 재해', v: -5 });
  if ((kind === 'habitat' || kind === 'seedship') && popSplit(s).awake >= 0.7 * maxPopNow(s)) f.push({ name: '수용 한계 70% 이상', v: 8 });
  const ps = projState(s);
  if (kind === 'seedship' && ps.seedLaunchM !== undefined) {
    const y = (s.m - ps.seedLaunchM) / 12;
    // 2026-12-11 기획자 결정(①): −30%p에서 해마다 1%p씩 풀려 30년 뒤 0(처음 −20%p·20년)
    const v = -Math.max(0, SEED_AFTER - Math.floor(y));
    if (v < 0) f.push({ name: '씨앗선 출항 뒤', v });
  }
  const base = VOTE_BASE + f.reduce((a, x) => a + x.v, 0);
  const width = (so.cohesion >= 70 ? 4 : 8) * (1 + so.polarization / 50);
  return { base, factors: f, width };
}

export function holdVote(s: SimState, kind: ProjKind, label: string, need: number, aff: Partial<Record<'expand' | 'risk' | 'consensus' | 'ai', number>>, round: 1 | 2): VoteRec {
  const ps = projState(s);
  const { base, factors, width } = voteRate(s, kind, aff);
  const roll = rng(s.seed, '결의', `${kind}:${s.m}:${round}`)();
  const rate = Math.max(0, Math.min(100, base + (roll * 2 - 1) * width));
  const pass = rate >= need;
  const rec: VoteRec = { m: s.m, kind, label, round, need, rate, pass, factors, roll };
  ps.votes.push(rec);
  const fx = factors.map((x) => `${x.name} ${x.v >= 0 ? '+' : ''}${x.v.toFixed(1)}%p`).join(', ');
  event(s, 'project', `결의 ${round === 2 ? '2차 ' : ''}표결: ${label} — 찬성 ${rate.toFixed(1)}%(기준 ${need}%) ${pass ? '통과' : '부결'}. 기준 ${VOTE_BASE}%, ${fx}, 무작위 ±${width.toFixed(1)}%p`, {
    data: { kind, star: 1, vote: pass ? 1 : 0 },
    trace: { base: VOTE_BASE, factors: [...factors.map((x) => ({ name: x.name, value: x.v.toFixed(1) })), { name: '무작위 폭', value: `±${width.toFixed(1)}` }], final: rate, roll },
  });
  if (pass && rate >= 72) addMemory(s, { card: 'vote-together', label: '함께 고른 미래', years: 10, effects: { cohesion: 3 }, story: `${label}을(를) 큰 표 차로 통과시켰다` });
  else if (pass) addMemory(s, { card: 'vote-split', label: '갈라진 찬성', years: 10, effects: { cohesion: 1, polarization: 3 }, story: `${label}이(가) 근소하게 통과했다` });
  else if (round === 1) addMemory(s, { card: 'vote-fold', label: '접힌 결의안', years: 10, effects: { legitimacy: -3 }, story: `${label}이(가) 부결됐다` });
  else addMemory(s, { card: 'vote-stop', label: '멈춘 준비', years: 10, effects: { legitimacy: -5, polarization: 2 }, story: `${label} 2차 표결이 부결돼 준비만 남았다` });
  return rec;
}

// ---------------------------------------------------------------- 진행(매달)

/** 자원별 이번 달 대사업 몫(3-3). 위기·칩 압박·멈춤이면 0 */
function shareOf(s: SimState, r: ResId): number {
  const ps = projState(s);
  let sp = ps.speed;
  if (s.tech.leap && sp === 'full') sp = 'normal';
  const use = s.lastFlow[r].use;
  const stock = s.stock[r];
  if (sp === 'slow') return Math.max(0, stock - 0.8 * s.cap[r]);
  const sh = SHARE[sp];
  const prodCap = s.cap[r] / 6;
  return Math.max(0, Math.min(sh.frac * prodCap, stock - sh.keep * use));
}

/** 속도 몫의 상한(최대 생산 용량 × 비율): 운영자 설계 수요용 */
export function projShareCap(s: SimState, r: ResId): number {
  const sp = projState(s).speed;
  return sp === 'slow' ? 0 : SHARE[sp].frac * (s.cap[r] / 6);
}

/** 진행 중인 대사업의 다음 자재(운영자 설계 수요·수요 중심용): 자원별 월 기대량과 사업장 거점 */
export function projectDemand(s: SimState): { r: ResId; base: string; v: number }[] {
  const out: { r: ResId; base: string; v: number }[] = [];
  const ps = projState(s);
  if (ps.pauseUntil !== undefined && ps.pauseUntil > s.m) return out;
  for (const p of projects(s)) {
    if (p.wait === 'research' || p.wait === 'vote2' || p.wait === 'target') continue;
    const left = Math.max(24, p.monthsLeft || 24);
    for (const r of RES_IDS) {
      const rem = Math.max(0, (p.need[r] ?? 0) - (p.got[r] ?? 0));
      if (rem > 0) out.push({ r, base: p.base, v: rem / left });
    }
  }
  return out;
}

export function projectsStep(s: SimState, take: (r: ResId, amt: number, baseId: string) => void): void {
  const ps = projState(s);
  ps.take = {};
  ensureStars(s);
  // 망원경 관측과 외부 항성계 소식은 사업이 없어도 돈다
  telescopeStep(s);
  starsStep(s);
  const list = projects(s);
  if (!list.length) return;
  // 기다림 풀기
  for (const p of list) {
    const d = stageDef(p);
    if (p.wait === 'research' && (!d.research || s.research >= d.research) && (p.retryM ?? -1) <= s.m) {
      p.wait = undefined;
      if (p.kind === 'swarm' && p.stage === 3) swarmVote(s, p, 1);
    }
    if (p.wait === 'vote2') tryVote2(s, p);
    if (p.wait === 'target' && p.stageM + 36 <= s.m) pickProbeTarget(s, p, recommendTarget(s)?.id, '자동(36개월 동안 선택이 없었다)');
  }
  const paused = (ps.pauseUntil ?? -1) > s.m;
  // 위기·칩 압박·추진제 부족(수송이 모자라거나 추진제 비축이 6개월분 아래)이면 자재를 가져가지 않는다.
  // 사업장으로 가는 화물의 추진제가 추진제 산업을 키워 보육 일손까지 빼앗던 판(2050 시드 3)
  const propLow = s.transport.short > 0.02 || s.stock.prop < 6 * s.lastFlow.prop.use;
  const blocked = s.op.crisis || s.op.chipTight || propLow || (s.overwork?.level ?? 0) >= 3;
  ps.stalledM = blocked ? ps.stalledM + 1 : 0;
  // 자재: 몫을 남은 자재 비율로 나눈다
  if (!paused && !blocked) {
    const gathering = list.filter((p) => !p.wait);
    for (const r of RES_IDS) {
      const rem = gathering.map((p) => Math.max(0, (p.need[r] ?? 0) - (p.got[r] ?? 0)));
      const tot = rem.reduce((a, b) => a + b, 0);
      if (tot <= 1e-6) continue;
      const amt = Math.min(tot, shareOf(s, r));
      if (amt <= 1e-6) continue;
      gathering.forEach((p, i) => {
        if (rem[i] <= 0) return;
        const t = (amt * rem[i]) / tot;
        take(r, t, p.base);
        p.got[r] = (p.got[r] ?? 0) + t;
      });
      ps.take[r] = amt;
    }
  }
  swarmRepair(s, take);
  // 사업 때문에 막힌 보통 공사(의제 '대사업 속도')
  const took = Object.values(ps.take).some((v) => (v ?? 0) > 0);
  ps.crowdM = took && s.sites.some((x) => x.phase === 'gather' && (x.stallM ?? 0) > 0 && (x.pri ?? 1) < 3) ? ps.crowdM + 1 : 0;
  // 총력은 비상 근무 2단계 이상이면 보통으로 내린다(사업 때문에 생존이 흔들리지 않게)
  if (ps.speed === 'full' && (s.overwork?.level ?? 0) >= 2) {
    ps.speed = 'normal';
    event(s, 'project', '대사업 속도를 총력에서 보통으로 내렸다: 비상 근무 2단계 이상', { data: { kind: 'speed' } });
  }
  // 총력: 사기 −3(3-3)
  if (ps.speed === 'full' && !paused) addMod(s, { source: 'project', target: { kind: 'morale' }, op: 'add', value: -3, duration: { months: 1, startM: s.m }, label: '대사업 총력' });
  // 진행
  const done: Project[] = [];
  for (const p of list) {
    if (p.wait) continue;
    const d = stageDef(p);
    if (d.segs) {
      swarmSegments(s, p, d);
      if ((p.segMade ?? 0) >= d.segs) done.push(p);
      continue;
    }
    const gotFrac = fracGot(p);
    const prog = p.laborGot * moraleOut(s, p.hShare ?? 0);
    if (p.monthsTotal <= 0) {
      if (gotFrac >= 1 - 1e-6) done.push(p);
      continue;
    }
    const doneFrac = 1 - p.monthsLeft / p.monthsTotal;
    const cap = Math.max(0, gotFrac - doneFrac) * p.monthsTotal;
    p.monthsLeft -= Math.min(prog, cap);
    if (p.monthsLeft <= 1e-6 && gotFrac >= 1 - 1e-6) done.push(p);
  }
  for (const p of done) stageComplete(s, p);
  s.projects = list.filter((p) => !(p as Project & { _end?: boolean })._end);
}

function fracGot(p: Project): number {
  let f = 1;
  for (const [r, v] of Object.entries(p.need) as [ResId, number][]) if (v > 0) f = Math.min(f, (p.got[r] ?? 0) / v);
  return f;
}

/** 스웜 구획: 공장 속도 안에서, 모은 자재만큼 만든다. 증설 자재(단계 고정분)를 다 모으기 전에는 앞 단계 속도 */
function swarmSegments(s: SimState, p: Project, d: StageDef): void {
  const ps = projState(s);
  const fixed = d.need;
  const fixedGot = Object.entries(fixed).every(([r, v]) => (p.got[r as ResId] ?? 0) >= (v ?? 0) * OP.projCostMul - 1e-6);
  // 구획 1개의 자재·시간은 대사업 배율을 따른다(속도 ÷ 배율, 남는 몫은 다음 달로)
  const mul = OP.projCostMul;
  const rate = ((fixedGot ? d.rate ?? 1 : Math.max(1, ps.segRate)) * Math.min(1, p.laborGot * moraleOut(s, p.hShare ?? 0) + 0.2)) / mul;
  let can = Infinity;
  for (const [r, v0] of Object.entries(SEG_COST) as [ResId, number][]) {
    const v = v0 * mul;
    const avail = (p.got[r] ?? 0) - (fixed[r] ?? 0) * mul * (fixedGot ? 1 : 0) - (p.segMade ?? 0) * v;
    can = Math.min(can, Math.floor(avail / v));
  }
  const acc = (p.segAcc ?? 0) + rate;
  const want = mul === 1 ? Math.floor(rate + 1e-9) || (rate > 0 ? 1 : 0) : Math.floor(acc + 1e-9);
  const n = Math.max(0, Math.min(want, can, (d.segs ?? 0) - (p.segMade ?? 0)));
  if (mul !== 1) p.segAcc = acc - n;
  if (n <= 0) return;
  // 4단계: 1차 표결(공장 증설·구획 생산) 뒤 10년이 지나 2차 표결(구획 배치)을 통과해야 띄운다. 그때까지 자재는 모은다
  if (p.stage === 3) {
    if (p.vote1M === undefined) return;
    if (!p.vote2Pass) {
      if (s.m >= (p.vote2After ?? Infinity)) {
        if (swarmVote(s, p, 2)) p.vote2Pass = true;
        else p.vote2After = s.m + VOTE_WAIT_M;
      }
      if (!p.vote2Pass) return;
    }
  }
  p.segMade = (p.segMade ?? 0) + n;
  ps.segBuilt = (ps.segBuilt ?? 0) + n;
  ps.segRate = Math.max(ps.segRate, fixedGot ? d.rate ?? 1 : ps.segRate);
  const sw = swarmBase(s);
  const f = (sw.fac.swarm ??= { type: 'swarm', cap: 0, active: 1, labor: { h: 0, d: 0, a: 0, ai: 0 } });
  f.cap += n;
}

/** 재해로 잃은 스웜 구획을 공장이 다시 만든다(공장 속도 안, 비축 6개월분은 남긴다) */
function swarmRepair(s: SimState, take: (r: ResId, amt: number, baseId: string) => void): void {
  const ps = projState(s);
  const sw = s.bases.find((b) => b.kind === 'swarm');
  const fac = ps.done.find((d) => d.kind === 'launcher' && s.bases.some((b) => b.id === d.base));
  if (!sw || !fac || !ps.segRate || s.op.crisis) return;
  const lost = (ps.segBuilt ?? 0) - (sw.fac.swarm?.cap ?? 0);
  if (lost < 1) return;
  let n = Math.min(ps.segRate, Math.floor(lost));
  for (const [r, v] of Object.entries(SEG_COST) as [ResId, number][]) n = Math.min(n, Math.floor(Math.max(0, s.stock[r] - 6 * s.lastFlow[r].use) / (v * OP.projCostMul)));
  if (n <= 0) return;
  const host = active(s, 'swarm')[0]?.base ?? fac.base;
  for (const [r, v] of Object.entries(SEG_COST) as [ResId, number][]) take(r, v * OP.projCostMul * n, host);
  sw.fac.swarm!.cap += n;
}

function swarmBase(s: SimState): Base {
  let b = s.bases.find((x) => x.kind === 'swarm');
  if (!b) {
    b = { id: `b${s.nextId++}`, name: '스웜', kind: 'swarm', body: 'star', loc: 'star', env: 'E7', space: 1e12, maxSpace: 1e12, fac: {}, residents: 0, gravity: 0, createdM: s.m };
    s.bases.push(b);
    event(s, 'newbase', '새 거점: 스웜(다이슨 스웜 구획이 별 둘레를 돈다)', { ref: b.id });
  }
  return b;
}

function swarmVote(s: SimState, p: Project, round: 1 | 2): boolean {
  const r = holdVote(s, 'swarm', round === 1 ? '스웜 집광 띠 결의(공장 증설·구획 생산)' : '스웜 집광 띠 결의(구획 배치)', round === 1 ? 66.7 : VOTE2_NEED, SWARM_VOTE_AFF, round);
  if (round === 1) {
    if (!r.pass) {
      // 부결: 10년 뒤 다시 올린다(그동안 3단계까지의 스웜은 그대로 돈다)
      p.wait = 'research';
      p.vote2After = undefined;
      p.vote1M = undefined;
      p.retryM = s.m + VOTE_WAIT_M;
      return false;
    }
    p.vote1M = s.m;
    p.vote2After = s.m + VOTE_GAP_M;
  }
  return r.pass;
}

function tryVote2(s: SimState, p: Project): void {
  if (p.kind !== 'seedship' || p.vote2After === undefined || s.m < p.vote2After) return;
  const dest = bestDestination(s);
  if (!dest) return;
  const r = holdVote(s, 'seedship', `씨앗선 출항 결의(목적지 ${dest.name})`, VOTE2_NEED, VOTE.seedship!.aff, 2);
  if (!r.pass) {
    p.vote2After = s.m + VOTE_WAIT_M;
    return;
  }
  p.target = dest.id;
  p.wait = undefined;
  p.stage = 4;
  beginStage(s, p);
}

// ---------------------------------------------------------------- 단계 완공

function stageComplete(s: SimState, p: Project): void {
  const ps = projState(s);
  const d = stageDef(p);
  const host = s.bases.find((b) => b.id === p.base);
  const bodyName = s.world.bodies[p.body]?.name ?? p.body;
  const label = p.kind === 'launcher' || p.kind === 'elevator' ? `${bodyName} ${PROJ_NAME[p.kind]}` : PROJ_NAME[p.kind];
  ps.stagesDone += 1;
  event(s, 'project', `${label} ${p.stage + 1}단계 완공: ${d.name}${d.star ? ` — ★ ${d.star}` : ''}`, { ref: host?.id, data: { kind: p.kind, stage: p.stage + 1, ...(d.star ? { star: 1 } : {}) } });
  // 단계 효과
  switch (p.kind) {
    case 'shipyard':
      if (p.stage === 2 && host) host.workshop = true;
      break;
    case 'swarm':
      if (p.stage === 2) ps.ring = true;
      if (p.stage === 3) ps.laser = true;
      break;
    case 'habitat':
      if (p.stage === 6) makeMegahab(s, p);
      else if (p.stage >= STAGES.habitat.length) {
        const mh = s.bases.find((b) => b.kind === 'megahab');
        if (mh) {
          mh.maxSpace += MEGAHAB_SPACE;
          mh.space += MEGAHAB_SPACE;
        }
        p.zones = (p.zones ?? 0) + 1;
      }
      break;
    case 'probe':
      if (p.stage === 3) {
        p.wait = 'target';
        p.stageM = s.m;
        const rec = recommendTarget(s);
        if (!rec) return finish(s, p, '보낼 별이 없어 탐사선을 창고에 둔다');
        if (!s.story) pickProbeTarget(s, p, rec.id, '자동');
        return;
      }
      break;
    case 'seedship':
      if (p.stage === 3) {
        p.stage += 1;
        p.wait = 'vote2';
        p.vote2After = Math.max(s.m, (p.vote1M ?? s.m) + VOTE_GAP_M);
        p.stageM = s.m;
        return;
      }
      if (p.stage === 4) loadSeedship(s, p);
      if (p.stage === 5) return launchSeedship(s, p);
      break;
    case 'telescope':
      if (p.expand) {
        ps.telescope = { acc: 1, obs: ps.telescope?.obs };
        // 다시 본다: 추정치가 있는 별을 정확도 높게 다시 관측한다
        for (const st of s.stars ?? []) if (st.status === 'estimated') st.status = 'seen';
        return finish(s, p, '');
      }
      if (p.stage === 3) ps.telescope = { acc: 0 };
      break;
    case 'elevator':
      if (p.stage === 5 && host) {
        host.fac.elevator = { type: 'elevator', cap: 1, active: 1, labor: { h: 0, d: 0, a: 0, ai: 0 } };
        if (!ps.done.some((x) => x.kind === 'elevator')) {
          addMemory(s, { card: 'elevator', label: '하늘로 가는 길', years: 30, effects: { morale: 3, cohesion: 2 }, story: '첫 우주 엘리베이터가 열렸다. 하늘이 걸어서 갈 수 있는 곳이 됐다' });
        }
      }
      break;
    case 'launcher':
      break;
  }
  const last = p.kind === 'habitat' ? STAGES.habitat.length + ZONES_MAX - 1 : p.kind === 'telescope' ? 3 : STAGES[p.kind].length - 1;
  if (p.stage >= last) return finish(s, p, `${label} 완료`);
  p.stage += 1;
  beginStage(s, p);
  if (p.kind === 'swarm' && p.stage === 3 && !p.wait) swarmVote(s, p, 1);
}

function finish(s: SimState, p: Project, text: string): void {
  const ps = projState(s);
  (p as Project & { _end?: boolean })._end = true;
  if (p.kind !== 'probe' && p.kind !== 'seedship' && !p.expand) ps.done.push({ kind: p.kind, body: p.body, base: p.base, m: s.m });
  if (p.kind === 'shipyard') ps.yard = p.base;
  if (text) event(s, 'project', `대사업 완료: ${text}`, { ref: p.base, data: { kind: p.kind, star: 1 } });
  if (p.kind === 'habitat') addMemory(s, { card: 'megahab', label: '새 하늘 아래', years: 20, effects: { morale: 3 }, story: '거대 거주구의 마지막 구역까지 사람이 들어갔다' });
}

function makeMegahab(s: SimState, p: Project): void {
  const host = s.bases.find((b) => b.id === p.base);
  const body = host?.body ?? s.world.home;
  const base: Base = {
    id: `b${s.nextId++}`, name: `${s.world.bodies[body]?.name ?? body} 거대 거주구`, kind: 'megahab', body, loc: 'orbit', env: 'E6',
    space: MEGAHAB_SPACE, maxSpace: MEGAHAB_SPACE, fac: {}, residents: 0, gravity: 1, createdM: s.m,
  };
  addHQ(base);
  s.bases.push(base);
  event(s, 'newbase', `새 거점: ${base.name}(공간 ${fmt(MEGAHAB_SPACE)}, 1 G 회전)`, { ref: base.id });
}

// ---------------------------------------------------------------- 씨앗선

function loadSeedship(s: SimState, p: Project): void {
  const awake = popSplit(s).awake;
  p.crew = Math.round(Math.max(200, Math.min(awake * 0.05, 750)));
}

function launchSeedship(s: SimState, p: Project): void {
  const ps = projState(s);
  const dest = (s.stars ?? []).find((x) => x.id === p.target) ?? bestDestination(s);
  const crew = Math.min(p.crew ?? 200, popSplit(s).adults * 0.1);
  // 승선: 성인 85%·아동 15%(죽음이 아니라 떠남)
  const c = s.people.cohorts;
  const take = (lo: number, hi: number, n: number) => {
    let tot = 0;
    for (let a = lo; a <= hi; a++) tot += c[a];
    if (tot <= 0) return 0;
    const k = Math.min(1, n / tot);
    let out = 0;
    for (let a = lo; a <= hi; a++) {
      const d = c[a] * k;
      c[a] -= d;
      out += d;
    }
    return out;
  };
  const left = take(20, 45, crew * 0.85) + take(3, 14, crew * 0.15);
  const emb = Math.min(20000, s.people.embryos.local + s.people.embryos.earth);
  const fromLocal = Math.min(s.people.embryos.local, emb);
  s.people.embryos.local -= fromLocal;
  s.people.embryos.earth -= emb - fromLocal;
  const drones = Math.min(200, s.drones * 0.1);
  s.drones -= drones;
  const v = cruiseOf(s) * (ps.laser ? 1.5 : 1);
  const dist = dest?.dist ?? 8;
  const arriveM = s.m + Math.round((dist / v) * 12);
  if (dest) (dest.seeds ??= []).push({ launchM: s.m, arriveM, n: Math.round(left) });
  ps.seeds += 1;
  ps.seedLaunchM = s.m;
  event(s, 'project', `★ 씨앗선 출항: ${dest?.name ?? '먼 별'} 행, 개척민 ${Math.round(left)}명·배아 ${fmt(emb)}·드론 ${Math.round(drones)}기. 도착 예정 ${Math.round(arriveM / 12)}년째(광속 ${Math.round(v * 100)}%)`, { data: { kind: 'seedship', star: 1 } });
  addMemory(s, { card: 'seed-left', label: '떠난 이들', years: 20, effects: { cohesion: -2, morale: 3 }, axes: { expand: 3 }, story: `씨앗선이 ${dest?.name ?? '먼 별'}로 떠났다` });
  finish(s, p, '');
}

/** 씨앗선 목적지: 자료가 온 별 가운데 실제 적합도 − 0.02 × 거리가 가장 높은 곳 */
export function bestDestination(s: SimState): ExtStar | undefined {
  return (s.stars ?? []).filter((x) => x.status === 'data' && x.truth).sort((a, b) => b.truth!.score - 0.02 * b.dist - (a.truth!.score - 0.02 * a.dist))[0];
}

// ---------------------------------------------------------------- 탐사선

/** 탐사선 목표 후보(6-3): 아직 자료가 없고 항해 중도 아닌 별. 예상 점수 − 0.02 × 거리 순 */
export function probeCandidates(s: SimState): ExtStar[] {
  const prior: Record<string, number> = { G: 0.66, K: 0.64, F: 0.6, M: 0.55 };
  const val = (x: ExtStar) => (x.est ? x.est.score : prior[x.type] ?? 0.6) - 0.02 * x.dist;
  return (s.stars ?? []).filter((x) => !x.earth && (x.status === 'seen' || x.status === 'estimated' || x.status === 'observing' || x.status === 'lost')).sort((a, b) => val(b) - val(a));
}

export const recommendTarget = (s: SimState) => probeCandidates(s)[0];

export function probeWaiting(s: SimState): Project | undefined {
  return projects(s).find((p) => p.kind === 'probe' && p.wait === 'target');
}

export function pickProbeTarget(s: SimState, p: Project, star: string | undefined, why: string): string {
  const ps = projState(s);
  const st = (s.stars ?? []).find((x) => x.id === star);
  if (!st) {
    finish(s, p, '');
    return '보낼 별이 없다';
  }
  const v = cruiseOf(s) * 2 * (ps.laser ? 1.5 : 1);
  const travelM = Math.round((st.dist / v) * 12);
  const lost = rng(s.seed, '탐사선', `${st.id}:${s.m}`)() < PROBE_LOSS;
  st.probe = { launchM: s.m, arriveM: s.m + travelM, dataM: s.m + travelM + Math.round(st.dist * 12), lost };
  st.status = 'probe';
  ps.probes += 1;
  p.target = st.id;
  event(s, 'project', `★ 탐사선 출발: ${st.name}(${st.dist.toFixed(1)}광년) 행, 광속 ${Math.round(v * 100)}%. 도착 예정 ${Math.round(st.probe.arriveM / 12)}년째, 자료 ${Math.round(st.probe.dataM / 12)}년째 — ${why}`, { data: { kind: 'probe', star: 1 } });
  finish(s, p, '');
  return `탐사선 출발: ${st.name}`;
}

// ---------------------------------------------------------------- 외부 항성계(6장)

const STAR_NAMES = ['아련', '미리내', '가람', '윤슬', '라온', '다솜', '새벽빛', '온누리', '희나', '보람', '해솔', '여울', '나린', '시나브로'];

/** 판 시작 때(또는 옛 판을 처음 볼 때) 이웃 별 목록을 만든다. 실제 항성계는 숨겨 둔다 */
export function ensureStars(s: SimState): ExtStar[] {
  if (s.stars) return s.stars;
  const r = rng(s.seed, '이웃 별');
  const n = 4 + Math.floor(r() * 4);
  const out: ExtStar[] = [];
  const names = [...STAR_NAMES];
  const pickName = () => names.splice(Math.floor(r() * names.length), 1)[0] ?? `별 ${out.length + 1}`;
  const dists: number[] = [];
  if (s.world.spec.preset === 'keiron') dists.push(8.7);
  while (dists.length < n) dists.push(Math.round(between(r, 4, 12) * 10) / 10);
  dists.sort((a, b) => a - b);
  dists.forEach((dist, i) => {
    const seed = (s.seed * 7919 + i * 104729 + 17) >>> 0;
    const spec = generateSystem(seed);
    const w = buildWorld(spec, 2070);
    const ind = systemIndicators(w);
    // 개척 적합도: 출발 여건 등급(16-3)의 지표 몫 + 2070 표준 개척선·정상 출발
    const score = 0.2 * ind.거주성 + 0.08 * ind.자원 + 0.08 * ind.에너지 + 0.08 * ind.접근성 + 0.1 * ind.안전 + 0.06 * ind.확장성 + 0.25 * 0.55 + 0.15 * 0.6;
    let grade = GRADE_CUTS.findIndex((c) => score < c);
    if (grade < 0) grade = GRADE_CUTS.length;
    const hab = spec.bodies.some((b) => habitability(spec, b.id) >= 0.5);
    const planets = spec.bodies.filter((b) => b.kind === '행성' || b.kind === '가스 행성' || b.kind === '얼음 행성').length;
    const home = spec.bodies.find((b) => b.id === spec.home);
    const isNeoul = s.world.spec.preset === 'keiron' && dist === 8.7 && !out.some((x) => x.name === '너울');
    out.push({
      id: `star${i}`, name: isNeoul ? '너울' : pickName(), dist, type: spec.star.type.charAt(0) as StarType, lum: spec.star.lumSun,
      truth: {
        grade, score: Math.round(score * 1000) / 1000, hab, flare: spec.star.flare, planets, giant: spec.bodies.some((b) => b.kind === '가스 행성' || b.kind === '얼음 행성'),
        belt: spec.bodies.some((b) => b.kind === '소행성대'), life: r() < 0.05, note: home ? `${home.typeLabel}${hab ? '(거주 가능)' : ''}` : '',
      },
      status: 'seen',
    });
  });
  const sol: ExtStar = { id: 'sol', name: '태양(지구)', dist: s.world.spec.distanceLy ?? 20, type: 'G', lum: 1, earth: true, status: 'seen' };
  s.stars = [...out, sol];
  return s.stars;
}

export const gradeName = (i: number) => GRADE_NAMES[Math.max(0, Math.min(GRADE_NAMES.length - 1, i))];
const gradeIdx = (score: number) => {
  const i = GRADE_CUTS.findIndex((c) => score < c);
  return i < 0 ? GRADE_CUTS.length : i;
};

function pick3(r: () => number, p: [number, number, number]): 0 | 1 | 2 {
  const u = r();
  return u < p[0] ? 0 : u < p[0] + p[1] ? 1 : 2;
}

/** 망원경 추정치(7-8 표) */
function estimate(s: SimState, st: ExtStar, acc: 0 | 1): NonNullable<ExtStar['est']> {
  const t = st.truth!;
  const r = rng(s.seed, '망원경', `${st.id}:${acc}`);
  const habP: [number, number, number] = t.hab ? (acc ? [0.85, 0.12, 0.03] : [0.7, 0.2, 0.1]) : acc ? [0.02, 0.08, 0.9] : [0.05, 0.15, 0.8];
  const hab = (['보인다', '흔적', '안 보인다'] as const)[pick3(r, habP)];
  const fl = ['조용', '보통', '활발'] as const;
  let fi = t.flare === '낮음' ? 0 : t.flare === '보통' ? 1 : 2;
  if (r() > (acc ? 0.95 : 0.85)) fi = fi === 0 ? 1 : fi === 2 ? 1 : r() < 0.5 ? 0 : 2;
  const pe = acc ? 1 : 2;
  const planets = Math.max(1, t.planets + Math.round(between(r, -pe, pe)));
  const giant = r() < (acc ? 0.97 : 0.9) ? t.giant : !t.giant;
  const belt = r() < (acc ? 0.8 : 0.6) ? t.belt : !t.belt;
  const sd = acc ? 0.04 : 0.07;
  // 정규 근사(무작위 셋의 합)
  const z = (r() + r() + r() - 1.5) * 2;
  const score = t.score + z * sd;
  const life = t.life && r() < (acc ? 0.75 : 0.5);
  return { hab, flare: fl[fi], planets, giant, belt, score: Math.round(score * 1000) / 1000, lo: gradeIdx(score - sd), hi: gradeIdx(score + sd), life, m: s.m, acc };
}

function telescopeStep(s: SimState): void {
  const ps = projState(s);
  const tel = ps.telescope;
  if (!tel) return;
  const stars = ensureStars(s);
  if (!tel.obs) {
    // 탐사선 목표를 고르는 중이면 그 후보를 먼저, 아니면 가까운 별부터
    const wait = probeWaiting(s);
    const pool = stars.filter((x) => !x.earth && (x.status === 'seen' || x.status === 'lost') && (!x.est || x.est.acc < tel.acc));
    const next = (wait ? probeCandidates(s).find((x) => pool.includes(x)) : undefined) ?? pool.sort((a, b) => a.dist - b.dist)[0];
    if (!next) return;
    tel.obs = { star: next.id, left: 12 + 2 * next.dist };
    if (next.status === 'seen') next.status = 'observing';
    return;
  }
  tel.obs.left -= 1;
  if (tel.obs.left > 0) return;
  const st = stars.find((x) => x.id === tel.obs!.star);
  tel.obs = undefined;
  if (!st || !st.truth) return;
  const e = estimate(s, st, tel.acc);
  st.est = e;
  if (st.status === 'observing' || st.status === 'seen') st.status = 'estimated';
  const range = e.lo === e.hi ? gradeName(e.lo) : `${gradeName(e.lo)}~${gradeName(e.hi)}`;
  event(s, 'project', `망원경 관측: ${st.name}(${st.dist.toFixed(1)}광년, ${st.type}형) — 거주 가능 행성 ${e.hab}, 항성 ${e.flare}, 행성 ${e.planets}개 안팎${e.giant ? ', 거대행성 있음' : ''}${e.belt ? ', 소행성대 있음' : ''}. 예상 개척 적합도 ${range}`, { data: { kind: 'telescope' } });
  if (e.life) {
    event(s, 'project', `★ ${st.name} 하늘의 산소: 대기 분광에서 산소와 메탄이 함께 보인다`, { data: { kind: 'telescope', star: 1 } });
    addMemory(s, { card: 'not-alone', label: '우리만이 아니다', years: 15, effects: { morale: 2 }, story: `${st.name}의 행성 대기에서 생명의 흔적이 보였다` });
  }
}

function starsStep(s: SimState): void {
  for (const st of s.stars ?? []) {
    const pr = st.probe;
    if (!pr || st.status !== 'probe') continue;
    if (pr.lost && s.m >= pr.arriveM) {
      st.status = 'lost';
      st.probe = undefined;
      event(s, 'project', `침묵한 탐사선: ${st.name}로 가던 탐사선의 신호가 끊겼다. 그 별은 다시 보낼 수 있다`, { data: { kind: 'probe' } });
      continue;
    }
    if (!pr.lost && s.m === pr.arriveM) event(s, 'project', `탐사선 도착: ${st.name}. 자료가 빛의 속도로 돌아오는 데 ${st.dist.toFixed(1)}년이 걸린다`, { data: { kind: 'probe' } });
    if (!pr.lost && s.m >= pr.dataM) {
      st.status = 'data';
      st.dataM = s.m;
      const t = st.truth!;
      addResearch(s, 20000, 'discovery');
      addMemory(s, { card: 'star-data', label: '먼 별의 소식', years: 5, effects: { morale: 3 }, story: `${st.name}에서 첫 자료가 왔다` });
      event(s, 'project', `★ ${st.name}에서 온 첫 자료: 개척 적합도 ${gradeName(t.grade)}, ${t.note || '대표 천체 없음'}${t.life ? ', 생명 흔적' : ''}${t.belt ? ', 소행성대' : ''}. 연구 +2만`, { data: { kind: 'probe', star: 1 } });
      if (st.est && Math.abs(st.est.score - t.score) > 0.1) event(s, 'project', `예상과 달랐다: ${st.name}의 망원경 추정(${gradeName(st.est.lo)}~${gradeName(st.est.hi)})이 실제(${gradeName(t.grade)})와 크게 달랐다`, { data: { kind: 'telescope' } });
    }
  }
}

// ---------------------------------------------------------------- 요약(화면·AI·리포트)

export function projectLine(s: SimState, p: Project): string {
  const d = stageDef(p);
  const bodyName = s.world.bodies[p.body]?.name ?? p.body;
  const label = p.kind === 'launcher' || p.kind === 'elevator' ? `${bodyName} ${PROJ_NAME[p.kind]}` : p.expand ? '망원경 간섭계 확장' : PROJ_NAME[p.kind];
  const total = p.kind === 'habitat' ? STAGES.habitat.length + ZONES_MAX : STAGES[p.kind].length;
  const wait = p.wait === 'target' ? ' — 목표를 고르는 중' : p.wait === 'vote2' ? ` — 2차 표결 대기${p.vote2After !== undefined ? `(${Math.max(0, Math.ceil((p.vote2After - s.m) / 12))}년 뒤)` : ''}` : p.wait === 'research' ? ` — 연구 ${fmt(d.research ?? 0)} 대기` : '';
  const prog = d.segs ? `구획 ${p.segMade ?? 0}/${d.segs}` : `자재 ${Math.round(fracGot(p) * 100)}% · 공사 ${p.monthsTotal > 0 ? Math.round((1 - p.monthsLeft / p.monthsTotal) * 100) : 100}%`;
  return `${label} ${p.stage + 1}/${total}단계 ${d.name}: ${prog}${wait}`;
}

export function starLine(st: ExtStar): string {
  if (st.earth) return `${st.name} ${st.dist.toFixed(1)}광년(고향)`;
  const head = `${st.name} ${st.dist.toFixed(1)}광년 ${st.type}형`;
  switch (st.status) {
    case 'data': return `${head}: 자료 있음 — 적합도 ${gradeName(st.truth!.grade)}, ${st.truth!.note}${st.seeds?.length ? `, 씨앗선 ${st.seeds.length}척(도착 ${Math.round(st.seeds[st.seeds.length - 1].arriveM / 12)}년째)` : ''}`;
    case 'probe': return `${head}: 탐사선 항해 중(자료 ${Math.round(st.probe!.dataM / 12)}년째 예정)`;
    case 'lost': return `${head}: 탐사선 소실`;
    case 'observing': return `${head}: 망원경 관측 중`;
    case 'estimated': return `${head}: 추정 — 적합도 ${gradeName(st.est!.lo)}~${gradeName(st.est!.hi)}, 거주 가능 행성 ${st.est!.hab}`;
    default: return `${head}: 관측만`;
  }
}

/** 리포트 지표 */
export function projectStats(s: SimState) {
  const ps = projState(s);
  return {
    done: ps.done.length, doneKinds: ps.done.map((d) => d.kind), active: projects(s).map((p) => `${p.kind}:${p.stage}`),
    seeds: ps.seeds, probes: ps.probes, data: (s.stars ?? []).filter((x) => x.status === 'data').length,
    votes: ps.votes.length, votesPassed: ps.votes.filter((v) => v.pass).length, firstStart: s.events.find((e) => e.kind === 'project' && e.text.startsWith('대사업 착수'))?.m,
    firstSeed: s.events.find((e) => e.kind === 'project' && e.text.startsWith('★ 씨앗선 출항'))?.m,
  };
}

export { RES_NAME, FAC };
