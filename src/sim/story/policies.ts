// 선택안 목록(4-4, 5-8, 6장): 방침형 12개 + 실행형 4개. 효과의 숫자는 모두 여기 있다(AI는 고르기만, v0.12).

import { comfortOf } from '../social';
import { RESEARCH } from '../data';
import { capOf, chipPressure, popSplit, researchNeed } from '../model';
import { balance, placeForced } from '../operator';
import { leapMul, leapPlan, startLeap } from '../people';
import { probeAffordable, startExplore, startNewBase } from '../sites';
import type { SimState } from '../types';
import { PRIO_NEEDS, chipReserveOk, rareBody, settleTargets } from './directive';
import type { AxisKey, DirectiveEffect, JudgeCat, PrioCat } from './types';
import {
  PROJ_KINDS, PROJ_NAME, SPEED_NAME, canExpandTelescope, canStart, pickProbeTarget, probeCandidates, probeWaiting, projState, projects, startProject, startTelescopeExpand,
  gradeName, type ProjKind, type Speed,
} from '../projects';
import { maxPopNow } from '../capacity';

export interface PolicyDef {
  id: string;
  name: string;
  kind: 'directive' | 'action';
  hint: string;
  affinity: Partial<Record<AxisKey, number>>;
  effects: DirectiveEffect[];
  /** 기간 끝 평가 지표(5-9) */
  goal: { metric: string; better: 'up' | 'down' };
  /** 기간 끝 흔적(성향 축 이동, 5-9) */
  trace?: Partial<Record<AxisKey, number>>;
  /** 실행할 수 있나. 실행형은 대상(천체 id)을 돌려준다 */
  feasible: (s: SimState) => false | { target?: string; label?: string };
  /** 효과 여지(3-3) */
  room?: (s: SimState) => { room: number; note?: string };
  /** 실행형: 적용 */
  apply?: (s: SimState, target?: string) => string;
  /** 실행형: 판정(7장). 위험할 때만 */
  judge?: (s: SimState, target?: string) => { category: JudgeCat; why: string } | undefined;
  /**
   * 약속 공사(v0.14.1, 기획자 결정): 방침이 시행되면(표결 지연 뒤) 관련 시설 공사 하나를 필요와 상관없이 확정해 짓는다.
   * fac(시설)이나 need(운영자 필요: 시설·자리는 운영자가 고른다) 중 하나
   */
  pledge?: (s: SimState) => { fac?: string; need?: string; n?: number } | undefined;
  /** 추천 점수 배율(v0.15: 대사업 선택안의 상황 반영, 5-4) */
  boost?: (s: SimState) => number;
}

// ---------------------------------------------------------------- 지표

/** 사람이 원인인 사고 수(최근 24개월) */
function accidents(s: SimState): number {
  return s.events.filter((e) => e.m > s.m - 24 && e.kind === 'risk' && /생명유지 사고|전염병/.test(e.text)).length;
}

export function metric(s: SimState, name: string, target?: string): number {
  const months = (r: 'food' | 'goods') => s.stock[r] / Math.max(1, s.lastFlow[r].use);
  switch (name) {
    case 'explored': return Object.values(s.explored).filter(Boolean).length;
    case 'bases': return s.bases.filter((b) => b.kind !== 'ship' && b.kind !== 'swarm').length;
    case 'foodMonths': return months('food');
    case 'partsMonths': {
      const cp = chipPressure(s);
      return Math.min(s.stock.parts / Math.max(1, cp.partsLoad), s.stock.chip / Math.max(1, cp.load));
    }
    case 'energyMargin': return (s.energy.prod - s.energy.use) / Math.max(1, s.energy.use);
    case 'morale': return s.society.morale;
    case 'fgMonths': return Math.min(months('food'), months('goods'));
    case 'births': {
      const b = s.story?.births ?? [];
      const last = b.slice(-12);
      return last.length ? last.reduce((x, y) => x + y, 0) / last.length : 0;
    }
    case 'childShort': return s.shortage.childcare;
    case 'researchRate': return s.researchMonth.lab + s.researchMonth.ai;
    case 'accidents': return accidents(s);
    case 'polarization': return s.society.polarization;
    case 'targetExplored': return target && s.explored[target] ? 1 : 0;
    case 'targetBase': return target && s.bases.some((b) => b.body === target) ? 1 : 0;
    case 'leap': return s.tech.leap ? s.tech.leap.progress : s.tech.level;
    case 'crisis': return s.op.crisisMonths;
    case 'comfort': return comfortOf(s).ratio;
    case 'newbaseStarts': return s.story?.newbaseStarts.length ?? 0;
    case 'overwork': return s.overwork?.level ?? 0;
    case 'drones': return s.drones;
    case 'androids': return s.androids;
    case 'projStages': return s.proj?.stagesDone ?? 0;
    default: return 0;
  }
}

// ---------------------------------------------------------------- 대상 고르기

const G: Record<string, number> = { S: 1.5, A: 1.2, B: 1, C: 0.6, D: 0.3, E: 0.1, '-': 0 };

/** 탐사할 만한 천체(가치 순). 칩 압박 중에는 희소 원소 천체만 */
export function exploreTargets(s: SimState): { id: string; v: number }[] {
  const tight = chipPressure(s).tight;
  const out: { id: string; v: number }[] = [];
  for (const b of Object.values(s.world.bodies)) {
    if (s.explored[b.id] || s.missions.some((m) => m.body === b.id)) continue;
    if (tight && !rareBody(s, b.id)) continue;
    let v = 0;
    for (const k of (tight ? ['rare'] : ['base', 'vol', 'rare', 'fis', 'n2']) as ('base' | 'vol' | 'rare' | 'fis' | 'n2')[]) v += G[b.grades[k]] ?? 0;
    if (['mask', 'ocean', 'pressure'].includes(b.type)) v += 1;
    v /= 1 + (s.world.systems[b.system]?.monthsHub ?? 1) / 12;
    out.push({ id: b.id, v });
  }
  if (tight && !chipReserveOk(s)) return [];
  return out.sort((a, b) => b.v - a.v);
}

/** 거점을 세울 만한 탐사 완료 천체(거점 없음, 거대행성·항성 제외) */

const freeDrones = (s: SimState) => s.drones - s.missions.reduce((a, m) => a + m.drones, 0) - s.sites.reduce((a, x) => a + x.crew.d, 0);

function prioRoom(s: SimState, cat: PrioCat): { room: number; note?: string } {
  const urg = s.op.needUrg ?? {};
  const needs = PRIO_NEEDS[cat].filter((n) => urg[n] !== undefined);
  if (!needs.length) return { room: 0.6, note: '지금 모자라지 않다 — 약속 공사 하나와 여유분만 더한다' };
  if (needs.every((n) => (urg[n] ?? 0) >= 3)) return { room: 0.4, note: '이미 최우선으로 짓는 중 — 추가 효과는 여유분 상향·착공 +1' };
  return { room: 1 };
}

/** 생활 개선의 약속 공사: 주거·보육·의료 중 여유가 가장 적은 것 */
function lifePledge(s: SimState): { need: string } {
  const sp = popSplit(s);
  const r = [
    { need: 'housing', v: capOf(s, 'housing') / Math.max(1, sp.awake) },
    { need: 'childcare', v: sp.children > 0 ? (capOf(s, 'childcare') * 20) / sp.children : 9 },
    { need: 'medical', v: (s.bases.reduce((a, b) => a + (b.fac.medical?.cap ?? 0), 0) * 500) / Math.max(1, sp.awake) },
  ].sort((a, b) => a.v - b.v);
  return { need: r[0].need };
}

const fabCap = (s: SimState, fac: string) => s.bases.reduce((a, b) => a + (b.fac[fac]?.cap ?? 0), 0) + s.sites.filter((x) => x.fac === fac).reduce((a, x) => a + x.cap, 0);

// ---------------------------------------------------------------- 목록

export const POLICIES: PolicyDef[] = [
  {
    id: 'explore', name: '탐사 확대', kind: 'directive', hint: '탐사를 자주·멀리 보낸다',
    affinity: { expand: 2, risk: 1 }, effects: [{ ch: 'prio', cat: 'explore' }],
    goal: { metric: 'explored', better: 'up' }, trace: { expand: 0.02 },
    feasible: (s) => (exploreTargets(s).length ? {} : false),
    room: (s) => (chipPressure(s).tight ? { room: 0.8, note: '칩 압박 중에는 희소 원소 천체만 탐사한다' } : { room: 1 }),
  },
  {
    id: 'newbase', name: '새 거점 개척', kind: 'directive', hint: '새 거점을 세우는 기준을 느슨하게 한다',
    affinity: { expand: 2, risk: 1 }, effects: [{ ch: 'prio', cat: 'newbase' }],
    goal: { metric: 'newbaseStarts', better: 'up' }, trace: { expand: 0.03 },
    feasible: (s) => (settleTargets(s).length || s.bases.length < 6 ? {} : false),
    room: (s) => (chipPressure(s).tight ? { room: 0.4, note: '칩 압박 중에는 새 거점이 보류된다' } : { room: 1 }),
  },
  {
    id: 'food', name: '식량 안보', kind: 'directive', hint: '식량 시설을 앞세우고 여유분을 늘린다',
    affinity: { risk: -1, expand: -1 }, effects: [{ ch: 'prio', cat: 'food' }, { ch: 'knob', knob: 'margin', k: 0.25, cat: 'food' }],
    goal: { metric: 'foodMonths', better: 'up' }, trace: { risk: -0.02 },
    feasible: () => ({}), room: (s) => prioRoom(s, 'food'),
    pledge: () => ({ need: 'food' }),
  },
  {
    id: 'parts', name: '부품 자립', kind: 'directive', hint: '부품·첨단 부품·합금 공장을 앞세우고 드론 증산을 미룬다',
    affinity: { risk: -1, ai: 1 }, effects: [{ ch: 'prio', cat: 'parts' }, { ch: 'knob', knob: 'margin', k: 0.25, cat: 'parts' }, { ch: 'knob', knob: 'holdDrones', k: 1, flat: true }],
    goal: { metric: 'partsMonths', better: 'up' },
    feasible: () => ({}), room: (s) => prioRoom(s, 'parts'),
    pledge: (s) => { const cp = chipPressure(s); return { need: s.stock.chip / Math.max(1, cp.load) < s.stock.parts / Math.max(1, cp.partsLoad) ? 'chip' : 'parts' }; },
  },
  {
    id: 'energy', name: '전력 증강', kind: 'directive', hint: '발전 시설을 앞세운다',
    affinity: { expand: 1 }, effects: [{ ch: 'prio', cat: 'energy' }, { ch: 'knob', knob: 'margin', k: 0.25, cat: 'energy' }],
    goal: { metric: 'energyMargin', better: 'up' },
    feasible: () => ({}), room: (s) => prioRoom(s, 'energy'),
    pledge: () => ({ need: 'energy' }),
  },
  {
    id: 'life', name: '생활 개선', kind: 'directive', hint: '주거·보육·의료를 앞세운다',
    affinity: { expand: -2 }, effects: [{ ch: 'prio', cat: 'life' }, { ch: 'society', key: 'morale', a: 4 }],
    goal: { metric: 'morale', better: 'up' }, trace: { expand: -0.02 },
    feasible: () => ({}), room: (s) => prioRoom(s, 'life'),
    pledge: (s) => lifePledge(s),
  },
  {
    // v0.11.3: 생활 개선(기본 생활)과 역할을 나눈 여가 방침. 결의가 생기면 결의 안건으로도 쓴다
    id: 'leisure', name: '여가 확충', kind: 'directive', hint: '쾌적 시설을 늘리고 소비재를 넉넉히 둔다',
    affinity: { expand: -1, consensus: 1 },
    effects: [{ ch: 'prio', cat: 'leisure' }, { ch: 'knob', knob: 'comfort', k: 0.5 }, { ch: 'knob', knob: 'margin', k: 0.25, cat: 'leisure' }],
    goal: { metric: 'comfort', better: 'up' }, trace: { expand: -0.01, consensus: 0.01 },
    feasible: () => ({}), room: (s) => prioRoom(s, 'leisure'),
    pledge: () => ({ need: 'amenity' }),
  },
  {
    id: 'ration', name: '배급제', kind: 'directive', hint: '식량·소비재를 덜 쓰고 불만을 감수한다',
    affinity: { risk: -1, consensus: -1 },
    effects: [{ ch: 'need', res: 'food', k: -0.2, flat: true }, { ch: 'need', res: 'goods', k: -0.2, flat: true }, { ch: 'society', key: 'morale', a: -7.5, flat: true }, { ch: 'society', key: 'polarization', a: 6, flat: true }],
    goal: { metric: 'fgMonths', better: 'up' }, trace: { risk: -0.02 },
    feasible: (s) => {
      const fm = s.stock.food / Math.max(1, s.lastFlow.food.use);
      const gm = s.stock.goods / Math.max(1, s.lastFlow.goods.use);
      return Math.min(fm, gm) < 12 || s.lastFlow.food.prod < s.lastFlow.food.use || s.lastFlow.goods.prod < s.lastFlow.goods.use ? {} : false;
    },
  },
  {
    id: 'births+', name: '출산 장려', kind: 'directive', hint: '해동·출생을 더 과감하게 한다',
    affinity: { expand: 1, risk: 1 }, effects: [{ ch: 'knob', knob: 'caution', k: 0.5 }, { ch: 'knob', knob: 'wombTarget', k: 1 }],
    goal: { metric: 'births', better: 'up' }, trace: { expand: 0.02 },
    feasible: (s) => ((s.op.capF ?? 1) >= 1 && s.people.embryos.earth + s.people.embryos.local > 0 ? {} : false),
  },
  {
    id: 'births-', name: '출산 조절', kind: 'directive', hint: '해동·출생을 늦춘다',
    affinity: { expand: -1, risk: -1 }, effects: [{ ch: 'knob', knob: 'caution', k: -0.5 }],
    // v0.11.3: 보육 부족률은 거의 늘 0이라 자연 추세 대비 평가가 안 돼(434번 중 412번 그대로) 출생 수(줄이기)로 본다
    goal: { metric: 'births', better: 'down' }, trace: { expand: -0.02 },
    feasible: (s) => (popSplit(s).children > 0 ? {} : false),
  },
  {
    // v0.14.1: 의제 '인력 부족'. v0.14.2(기획자 요청): 드론과 안드로이드를 나눴다
    id: 'drones+', name: '드론 우선', kind: 'directive', hint: '드론 공장과 드론 증산, 드론을 감독할 AI 용량을 앞세워 1차 일을 기계에 맡긴다',
    affinity: { ai: 1, expand: 1 }, effects: [{ ch: 'prio', cat: 'drones' }],
    goal: { metric: 'overwork', better: 'down' }, trace: { ai: 0.02 },
    feasible: (s) => ((s.overwork?.level ?? 0) > 0 ? {} : false),
    // 약속 공사: 드론 공장(없으면) → 연산 센터(AI 용량: 드론 감독과 2차 일, 2 + 성인 200명당 1기까지)
    pledge: (s) => (fabCap(s, 'dronefab') < 1 ? { fac: 'dronefab', n: 1 } : fabCap(s, 'compute') < 2 + Math.floor(popSplit(s).adults / 200) ? { fac: 'compute', n: 1 } : undefined),
  },
  {
    id: 'androids+', name: '안드로이드 우선', kind: 'directive', hint: '안드로이드 공장과 증산을 앞세워 2·3차 일(공정·돌봄·연구)을 기계에 맡긴다(T2 이상)',
    affinity: { ai: 2 }, effects: [{ ch: 'prio', cat: 'androids' }],
    goal: { metric: 'overwork', better: 'down' }, trace: { ai: 0.03 },
    feasible: (s) => ((s.overwork?.level ?? 0) > 0 && s.tech.level >= 2 ? {} : false),
    // 약속 공사: 안드로이드 공장 1(1 + 성인 300명당 1기까지)
    pledge: (s) => (fabCap(s, 'androidfab') < 1 + Math.floor(popSplit(s).adults / 300) ? { fac: 'androidfab', n: 1 } : undefined),
  },
  {
    id: 'research', name: '연구 투자', kind: 'directive', hint: '연구 인원을 늘리고 연구소를 서둘러 짓는다',
    affinity: { expand: 1, ai: 1 }, effects: [{ ch: 'knob', knob: 'researchShare', k: 0.5 }, { ch: 'knob', knob: 'labChipMonths', k: -3, flat: true }],
    goal: { metric: 'researchRate', better: 'up' },
    feasible: (s) => (popSplit(s).adults > 50 ? {} : false),
    // v0.15(5-4): T3이면 더 도약할 기술이 없다. 연구는 대사업 기준과 효율에만 쓰인다
    room: (s) => (s.tech.level >= 3 && !s.tech.leap ? { room: 0.2, note: '더 도약할 기술이 없다(대사업 연구 기준·효율에만 쓰인다)' } : { room: 1 }),
    // 약속 공사: 연구소 1. 운영자의 연구소 목표(성인 × 4% ÷ 6)는 그대로 두고, 고른 방침은 그 상한을 넘어 늘 짓는다(v0.14.2, 기획자 결정).
    // 기술 도약이 전반적으로 크게 앞당겨지면 도약 연구 기준을 고친다
    pledge: () => ({ fac: 'lab', n: 1 }),
  },
  {
    id: 'safety', name: '안전 강화', kind: 'directive', hint: '관측·의료를 앞세우고 점검을 늘린다. 새 거점은 미룬다',
    affinity: { risk: -2 },
    effects: [{ ch: 'prio', cat: 'safety' }, { ch: 'knob', knob: 'margin', k: 0.1 }, { ch: 'knob', knob: 'holdNewBase', k: 1, flat: true }, { ch: 'risk', risk: 'lifesupport', k: -0.4 }, { ch: 'risk', risk: 'disease', k: -0.3 }, { ch: 'risk', risk: 'exploreLoss', k: -0.3 }],
    goal: { metric: 'accidents', better: 'down' }, trace: { risk: -0.03 },
    feasible: () => ({}), room: (s) => prioRoom(s, 'safety'),
    pledge: (s) => (s.bases.some((b) => b.fac.observatory) ? { need: 'medical' } : { fac: 'observatory', n: 1 }),
  },
  {
    id: 'consensus', name: '합의 회복', kind: 'directive', hint: '논의를 넓혀 갈등을 줄인다',
    affinity: { consensus: 2 }, effects: [{ ch: 'risk', risk: 'protest', k: -0.5 }, { ch: 'society', key: 'polarization', a: -6 }, { ch: 'society', key: 'legitimacy', a: 4 }],
    goal: { metric: 'polarization', better: 'down' }, trace: { consensus: 0.03 },
    feasible: (s) => (s.society.polarization > 20 || s.society.legitimacy < 65 ? {} : false),
  },
  // ---- 실행형
  {
    id: 'explore!', name: '지정 탐사', kind: 'action', hint: '이 천체에 탐사선을 바로 보낸다',
    affinity: { expand: 1, risk: 2 }, effects: [], goal: { metric: 'targetExplored', better: 'up' }, trace: { expand: 0.01 },
    feasible: (s) => {
      const t = exploreTargets(s)[0];
      if (!t) return false;
      const b = s.world.bodies[t.id];
      const need = b.type.startsWith('ast') ? 5 : b.parent ? 10 : 20;
      if (freeDrones(s) < need + 10 || !probeAffordable(s)) return false;
      return { target: t.id, label: b.name };
    },
    apply: (s, t) => (t && startExplore(s, t, '선택지: 지정 탐사') ? `${s.world.bodies[t].name} 탐사 미션 출발` : '탐사 미션을 보내지 못했다'),
    judge: (s, t) => {
      const b = t ? s.world.bodies[t] : undefined;
      if (!b || !(b.radiation || b.giant)) return undefined;
      return { category: '유력', why: b.giant ? '거대행성 대기 탐침' : '방사선대 안' };
    },
  },
  {
    id: 'settle!', name: '지정 개척', kind: 'action', hint: '이 천체에 새 거점을 바로 세운다',
    affinity: { expand: 2, risk: 1 }, effects: [], goal: { metric: 'targetBase', better: 'up' }, trace: { expand: 0.02 },
    feasible: (s) => {
      if (chipPressure(s).tight) return false;
      const t = settleTargets(s)[0];
      return t ? { target: t, label: s.world.bodies[t].name } : false;
    },
    apply: (s, t) => {
      if (!t) return '대상이 없다';
      const b = s.world.bodies[t];
      const st = startNewBase(s, t, 'surface', 'outpost', '선택지: 지정 개척', { h: s.laborUse.humanAvail * 0.5, d: s.laborUse.droneAvail * 0.5, a: s.laborUse.androidAvail * 0.5 });
      if (st) st.pri = 3;
      return st ? `${b.name}에 기지 착수` : `${b.name}에 거점을 세우지 못했다(자재·인력)`;
    },
    judge: (s, t) => {
      const b = t ? s.world.bodies[t] : undefined;
      if (!b || !['E4', 'E8'].includes(b.env)) return undefined;
      return { category: '반반', why: `환경 ${b.env}` };
    },
  },
  {
    id: 'leap!', name: '무리한 도약', kind: 'action', hint: '잉여가 모자라도 기술 도약을 시작한다',
    affinity: { risk: 2, expand: 1 }, effects: [], goal: { metric: 'leap', better: 'up' }, trace: { risk: 0.02 },
    feasible: (s) => {
      if (s.tech.level >= 3 || s.tech.leap) return false;
      if (s.research < researchNeed(s, Math.max(RESEARCH.packetFloor, leapMul(s)))) return false;
      const r = leapCover(s);
      return r >= 0.5 && r < 1.5 ? {} : false;
    },
    apply: (s) => {
      startLeap(s, '선택지: 무리한 도약(잉여 조건 무시)');
      return `기술 도약 T${s.tech.level}→T${s.tech.level + 1} 시작`;
    },
    judge: (s) => {
      const r = leapCover(s);
      return { category: r >= 1.2 ? '유력' : r >= 0.8 ? '반반' : '희박', why: `잉여 충족률 ${r.toFixed(2)}` };
    },
  },
  {
    // v0.14.1: 의제 '인력 부족'의 실행형. 드론 공장 공사를 약속 공사로 바로 놓는다
    id: 'dronefab!', name: '드론 공장 건설', kind: 'action', hint: '드론 공장을 바로 짓는다(사람 대신 1차 일을 할 드론)',
    affinity: { ai: 1, expand: 1 }, effects: [], goal: { metric: 'drones', better: 'up' }, trace: { ai: 0.02 },
    feasible: (s) => (placeForced(s, { tag: 'dronefab!', label: '드론 공장 건설', fac: 'dronefab', n: 1, m: s.m }, true).ok ? {} : false),
    room: (s) => (fabCap(s, 'dronefab') >= 1 ? { room: 0.6, note: '드론 공장이 이미 있다 — 증설' } : { room: 1 }),
    apply: (s) => queuePledge(s, { tag: 'dronefab!', label: '드론 공장 건설', fac: 'dronefab', n: 1 }),
  },
  {
    id: 'androidfab!', name: '안드로이드 공장 건설', kind: 'action', hint: '안드로이드 공장을 바로 짓는다(2·3차 일도 하는 기계, T2 이상)',
    affinity: { ai: 2 }, effects: [], goal: { metric: 'androids', better: 'up' }, trace: { ai: 0.03 },
    feasible: (s) => (s.tech.level >= 2 && placeForced(s, { tag: 'androidfab!', label: '안드로이드 공장 건설', fac: 'androidfab', n: 1, m: s.m }, true).ok ? {} : false),
    room: (s) => (fabCap(s, 'androidfab') >= 1 ? { room: 0.6, note: '안드로이드 공장이 이미 있다 — 증설' } : { room: 1 }),
    apply: (s) => queuePledge(s, { tag: 'androidfab!', label: '안드로이드 공장 건설', fac: 'androidfab', n: 1 }),
  },
  {
    id: 'cleanup!', name: '공사 정리', kind: 'action', hint: '급하지 않은 공사를 지금 멈추고 자재를 돌려받는다',
    affinity: { risk: -1, consensus: -1 }, effects: [], goal: { metric: 'crisis', better: 'down' },
    feasible: (s) => (s.op.crisisMonths >= 3 && s.sites.some((x) => (x.pri ?? 1) < 3 && x.kind !== 'newbase' && !x.kit && !x.pledge) ? {} : false),
    apply: (s) => {
      const cancel = s.sites.filter((x) => (x.pri ?? 1) < 3 && x.kind !== 'newbase' && !x.kit && !x.pledge);
      for (const st of cancel) for (const r of Object.keys(st.got) as (keyof typeof st.got)[]) s.stock[r] += (st.got[r] ?? 0) * 0.8;
      s.sites = s.sites.filter((x) => !cancel.includes(x));
      return `공사 ${cancel.length}곳 취소(자재 80% 회수)`;
    },
  },
  ...megaPolicies(),
  // 안정 정착 선택지(17-1, v0.14). 의제 목록에는 넣지 않고 안정 정착 판정 때만 쓴다
  {
    id: 'stay', name: '계속 지켜본다', kind: 'directive', hint: '기록을 이어 간다. 정착지의 다음 이야기를 본다',
    affinity: { expand: 1 }, effects: [], goal: { metric: 'morale', better: 'up' }, feasible: () => false,
  },
  {
    id: 'close!', name: '여기서 기록을 맺는다', kind: 'action', hint: '안정 정착으로 이 판의 기록을 끝낸다(결말 화면)',
    affinity: { expand: -1 }, effects: [], goal: { metric: 'morale', better: 'up' }, feasible: () => false,
    apply: (s) => {
      s.ended = { kind: '안정 정착', m: s.m };
      return '안정 정착: 여기서 기록을 맺는다';
    },
  },
];

// ---------------------------------------------------------------- 대사업(v0.15, 5장)

/** 대사업 선택안의 추천 배율(5-4): × (1 + 일손 유휴 + 상한에 닿은 비축 비율) */
export function megaBoost(s: SimState): number {
  const rs = ['alloy', 'parts', 'chip', 'prop', 'base', 'vol'] as const;
  const full = rs.filter((r) => s.stock[r] >= s.cap[r] * 0.95).length / rs.length;
  return 1 + Math.min(1, s.laborUse.idle) + full;
}

function megaPolicies(): PolicyDef[] {
  const MEGA_AFF: Record<ProjKind, Partial<Record<AxisKey, number>>> = {
    shipyard: { expand: 1 }, launcher: { risk: 1, expand: 1 }, telescope: { risk: 1, expand: 1 }, probe: { risk: 1, expand: 1 },
    swarm: { expand: 1, ai: 1 }, habitat: { expand: 1, consensus: 1 }, seedship: { expand: 2, risk: 1 }, elevator: { risk: 1, expand: 1 },
  };
  const MEGA_HINT: Record<ProjKind, string> = {
    shipyard: '궤도에 큰 배를 짓는 조선소를 세운다(탐사선·씨앗선·거대 거주구의 선행)',
    launcher: '저중력 천체 지표에 화물을 궤도로 쏘아 올리는 발사대를 세운다(스웜의 선행)',
    telescope: '바깥 궤도에 이웃 별의 행성을 보는 망원경을 세운다(추정치, 틀릴 수 있다)',
    probe: '이웃 별로 작은 탐사선을 보낸다. 자료는 수십 년 뒤에 온다',
    swarm: '스웜 공장에서 집광기 구획을 만들어 별 둘레에 띄운다',
    habitat: '1 G로 도는 거대한 원통 거주구를 궤도에 짓는다(결의 60%)',
    seedship: '탐사한 별로 개척민과 배아를 보낼 씨앗선을 짓는다(결의 두 번, 66.7%)',
    elevator: '지표와 궤도를 잇는 케이블을 세운다(결의 60%)',
  };
  const VOTED: ProjKind[] = ['seedship', 'habitat', 'elevator'];
  const out: PolicyDef[] = PROJ_KINDS.map((kind): PolicyDef => ({
    id: `${kind}!`, name: VOTED.includes(kind) ? `${PROJ_NAME[kind]} 결의안 상정` : `${PROJ_NAME[kind]} 착수`, kind: 'action', hint: MEGA_HINT[kind],
    affinity: MEGA_AFF[kind], effects: [], goal: { metric: 'projStages', better: 'up' }, trace: { expand: 0.02 },
    feasible: (s) => {
      const c = canStart(s, kind);
      if (!c.ok) return false;
      return kind === 'launcher' || kind === 'elevator' ? { target: c.body, label: s.world.bodies[c.body!]?.name } : {};
    },
    apply: (s, t) => startProject(s, kind, '선택지: 다음 세대의 목표', t),
    // 천체마다 하나인 사업(발사대·엘리베이터)의 두 번째부터는 추천을 낮춘다(새 종류를 먼저)
    room: (s) => {
      if (kind !== 'launcher' && kind !== 'elevator') return { room: 1 };
      const n = (s.proj?.done ?? []).filter((d) => d.kind === kind).length + projects(s).filter((p) => p.kind === kind).length;
      return n ? { room: kind === 'launcher' ? 0.3 : 0.5, note: `이미 ${n}곳에 있다` } : { room: 1 };
    },
    boost: megaBoost,
  }));
  out.push({
    id: 'telescope+!', name: '망원경 간섭계 확장', kind: 'action', hint: '두 번째 망원경을 멀리 띄워 추정치를 더 정확하게 한다',
    affinity: { risk: -1, expand: 1 }, effects: [], goal: { metric: 'projStages', better: 'up' },
    feasible: (s) => (canExpandTelescope(s) ? {} : false), apply: (s) => startTelescopeExpand(s), boost: megaBoost,
  });
  const speeds: [string, Speed | 'pause', string, Partial<Record<AxisKey, number>>][] = [
    ['megaFull!', 'full', '대사업에 최대 생산 용량의 35%까지 쓴다(비축 3개월분은 남긴다). 사기가 조금 깎인다', { expand: 2, risk: 1 }],
    ['megaNormal!', 'normal', '대사업에 최대 생산 용량의 15%까지 쓴다(비축 6개월분은 남긴다)', { expand: 1 }],
    ['megaSlow!', 'slow', '비축이 상한의 80%를 넘는 몫과 노는 일손만 쓴다', { expand: -1, risk: -1 }],
    ['megaPause!', 'pause', '12개월 동안 대사업을 멈춘다(모은 자재는 남는다)', { expand: -2 }],
  ];
  for (const [id, sp, hint, aff] of speeds) {
    out.push({
      id, name: sp === 'pause' ? '대사업 잠시 멈춤' : `대사업 속도 ${SPEED_NAME[sp]}`, kind: 'action', hint, affinity: aff, effects: [], goal: { metric: 'projStages', better: 'up' },
      // 총력은 비상 근무가 없고 사기 55 이상일 때만 고를 수 있다
      feasible: (s) => (projects(s).length && (sp === 'pause' ? (projState(s).pauseUntil ?? -1) <= s.m : projState(s).speed !== sp) && (sp !== 'full' || ((s.overwork?.level ?? 0) === 0 && s.society.morale >= 55)) ? {} : false),
      apply: (s) => {
        const ps = projState(s);
        if (sp === 'pause') {
          ps.pauseUntil = s.m + 12;
          return '대사업 12개월 멈춤';
        }
        ps.pauseUntil = undefined;
        ps.speed = sp;
        return `대사업 속도 ${SPEED_NAME[sp]}`;
      },
    });
  }
  for (let i = 0; i < 3; i++) {
    out.push({
      id: `probeT${i + 1}!`, name: '탐사선 목표', kind: 'action', hint: '이 별로 성간 탐사선을 보낸다', affinity: i === 0 ? { risk: -1 } : { risk: 1, expand: 1 }, effects: [],
      goal: { metric: 'projStages', better: 'up' },
      feasible: (s) => {
        if (!probeWaiting(s)) return false;
        const st = probeCandidates(s)[i];
        if (!st) return false;
        const e = st.est;
        return { target: st.id, label: `${st.name}(${st.dist.toFixed(1)}광년 ${st.type}형${e ? `, 추정 ${gradeName(e.lo)}~${gradeName(e.hi)}, 거주 가능 행성 ${e.hab}` : ', 추정 없음'})` };
      },
      apply: (s, t) => {
        const p = probeWaiting(s);
        return p ? pickProbeTarget(s, p, t, '선택지: 탐사선 목표') : '기다리는 탐사선이 없다';
      },
    });
  }
  return out;
}

/** 다음 세대의 목표(5-1) 압력: 조건을 채운 대사업이 있어야 한다 */
export function megaPressure(s: SimState): { P: number; U: number; why: string } {
  const open = PROJ_KINDS.filter((k) => canStart(s, k).ok);
  if (!open.length && !canExpandTelescope(s)) return { P: 0, U: 1, why: '착수할 수 있는 대사업이 없다' };
  const rs = ['alloy', 'parts', 'chip', 'prop', 'base', 'vol'] as const;
  const full = rs.filter((r) => s.stock[r] >= s.cap[r] * 0.95).length / rs.length;
  const idle = s.laborUse.idle;
  const capHi = popSplit(s).awake >= 0.7 * maxPopNow(s) ? 1 : 0;
  let P = 0.15 + 0.15 * Math.min(1, idle / 0.3) + 0.1 * full + 0.1 * capHi;
  if (projects(s).length) P *= 0.5;
  return { P, U: 1.5, why: `착수 가능 ${open.map((k) => PROJ_NAME[k]).join('·') || '망원경 확장'}, 일손 유휴 ${Math.round(idle * 100)}%, 상한 비축 ${Math.round(full * 100)}%` };
}

/** 대사업 속도(5-2) 압력 */
export function megaSpeedPressure(s: SimState): { P: number; U: number; why: string } {
  if (!projects(s).length) return { P: 0, U: 1, why: '진행 중인 대사업이 없다' };
  const ps = projState(s);
  const idle = s.laborUse.idle;
  if ((ps.crowdM >= 12 || s.society.morale < 50) && ps.speed !== 'slow') return { P: 0.45, U: 1.5, why: `대사업 때문에 막힌 공사 ${ps.crowdM}개월, 사기 ${s.society.morale.toFixed(0)}` };
  if (idle >= 0.3 && ps.speed !== 'full') return { P: 0.35, U: 1, why: `일손 유휴 ${Math.round(idle * 100)}%, 속도 ${SPEED_NAME[ps.speed]}` };
  return { P: 0, U: 1, why: '' };
}

/** 약속 공사를 대기열에 넣고 바로 한 번 놓아 본다(실행형). 자리가 없으면 다음 달부터 다시 놓는다 */
export function queuePledge(s: SimState, pl: { tag: string; label: string; fac?: string; need?: string; n?: number }): string {
  const item = { ...pl, m: s.m };
  const r = placeForced(s, item);
  if (r.ok && r.site) return `약속 공사 착공: ${pl.label}`;
  (s.op.pledges ??= []).push({ ...item, blocked: r.why });
  return `약속 공사 예정: ${pl.label}(${r.why})`;
}

export const POLICY: Record<string, PolicyDef> = Object.fromEntries(POLICIES.map((p) => [p.id, p]));

/** 기술 도약 잉여 충족률: 합금·부품·첨단·에너지 잉여 ÷ 월 비용 중 최소 */
export function leapCover(s: SimState): number {
  const L = leapPlan(s);
  const bal = balance(s);
  const sur = (sup: number, dem: number, prep: number) => sup - (dem - prep);
  const parts = [
    sur(bal.supply.alloy, bal.demand.alloy, bal.prep.alloy) / Math.max(1, L.cost.alloy),
    sur(bal.supply.parts, bal.demand.parts, bal.prep.parts) / Math.max(1, L.cost.parts),
    sur(bal.supply.chip, bal.demand.chip, bal.prep.chip) / Math.max(1, L.cost.chip),
    sur(bal.energySupply, bal.energyDemand, bal.prep.energy) / Math.max(1, L.energy),
  ];
  return Math.max(0, Math.min(...parts));
}

export const fmtPolicy = (id: string) => POLICY[id]?.name ?? id;
