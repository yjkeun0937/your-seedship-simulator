// 시뮬레이터 진입점: 한 달 진행(2-4 순서)과 한 판 실행.

import { RES_IDS, type ResId } from './data';
import {
  allocateLabor, capStep, energyStep, newNet, peopleConsumption, productionStep, transportStep, upkeepStep,
} from './economy';
import { initState, type SimOptions } from './init';
import { capOf, event, gestating, modActive, modMul, popSplit, researchBonus, thawingCount } from './model';
import { overworkStep } from './overwork';
import { cardsStep } from './start';
import { ensureHQ } from './sites';
import { researchStep, resetResearchMonth } from './research';
import { maxPopNow } from './capacity';
import { operate } from './operator';
import { peopleStep, societyStep, techStep } from './people';
import { earthStep, risksStep } from './risks';
import { missionsStep, sitesStep } from './sites';
import { projectsStep } from './projects';
import type { MonthSummary, SimState } from './types';
import { commitChoice, pendingChoice, pledgeStep, storyBegin, storyEnd } from './story/engine';

/**
 * 한 달을 계산한다. 이야기 엔진의 선택자가 'external'이면 구간 경계 달의 앞부분에서 멈추고 'choice'를 돌려준다
 * (달 번호는 그대로). commitChoice로 선택을 넣고 다시 부르면 그 달의 나머지를 이어서 계산한다(v0.12).
 */
export function stepMonth(s: SimState): 'choice' | void {
  // 옛 판(v0.14 전 기록)의 거점에 본부를 소급해 붙인다(한 번)
  if (s.hqChecked === undefined) {
    ensureHQ(s);
    s.hqChecked = true;
  }
  if (!s.story?.pending) {
    s.monthEvents = [];
    const lastBirths = s.vitalMonth[0];
    s.vitalMonth = [0, 0, 0, 0];
    s.modifiers = s.modifiers.filter((md) => modActive(md, s.m) || md.duration === 'permanent');
    s.lastFlow = s.flow;
    // 이야기 엔진: 구간 경계의 선택지(앞부분)
    if (s.story) storyBegin(s, lastBirths);
  }
  if (s.story?.pending && s.story.pending.idx === undefined) return 'choice';
  // 이야기 엔진: 고른 선택 적용, 판정 결과, 이번 달 우선권 추첨(자동 운영자 전에)
  if (s.story) storyEnd(s);
  resetResearchMonth(s);
  operate(s);
  // 약속 공사(v0.14.1): 선택이 확정한 공사를 놓는다
  if (s.story || s.op.pledges?.length) pledgeStep(s);
  const before = { ...s.stock } as Record<ResId, number>;
  // 이번 달 흐름은 새로 센다(지난달 값은 자동 운영자가 이미 썼다)
  s.flow = Object.fromEntries(RES_IDS.map((k) => [k, { prod: 0, use: 0 }])) as SimState['flow'];
  const net = newNet();
  allocateLabor(s);
  overworkStep(s);
  energyStep(s, net);
  upkeepStep(s, net);
  productionStep(s, net);
  researchStep(s);
  peopleConsumption(s, net);
  const takeAt = (r: ResId, amt: number, baseId: string) => {
    s.stock[r] -= amt;
    s.flow[r].use += amt;
    const v = net.get(baseId);
    if (v) v[r] -= amt;
  };
  sitesStep(s, takeAt);
  // 대사업(v0.15): 보통 공사 다음에 속도 몫만큼 자재를 가져간다. 사업장으로 가는 화물도 수송비를 낸다
  projectsStep(s, takeAt);
  transportStep(s, net);
  missionsStep(s);
  peopleStep(s);
  societyStep(s);
  techStep(s);
  risksStep(s);
  earthStep(s);
  cardsStep(s);
  // 비축 상한은 달의 모든 수입·지출(도약 비용, 플레어 수리, 포획·지구 보급 포함)을 더한 순변화에 마지막으로 건다.
  // 생산을 먼저 상한으로 자른 뒤 비용을 빼면 같은 달 생산으로 낼 수 있는 비용까지 비축에서 빠진다
  capStep(s, before);
  checkEnd(s);
  s.m += 1;
}

function checkEnd(s: SimState): void {
  if (s.ended) {
    // 이야기 엔진(안정 정착 '여기서 기록을 맺는다')이나 플레이어 중단이 끝냈다
    if (!s.events.some((e) => e.kind === 'ending')) event(s, 'ending', ENDING_TEXT[s.ended.kind] ?? `결말: ${s.ended.kind}`);
    return;
  }
  const sp = popSplit(s);
  const humans = sp.awake + s.people.dormant + thawingCount(s) + gestating(s);
  const w = (s.endWatch ??= { regressM: 0, asleepM: 0, noHumanM: 0 });
  const machines = s.androids + Object.values(s.aiBase).reduce((a, b) => a + b, 0);
  if (humans < 0.5) {
    // 기계가 아이를 다시 키울 수 있으면(배아·인공자궁·안드로이드나 AI) 10년을 기다린다(기계가 키운 세대, 17-1)
    const canRaise = s.people.embryos.earth + s.people.embryos.local >= 1 && capOf(s, 'wombs') >= 1 && machines > 0;
    w.noHumanM = canRaise ? w.noHumanM + 1 : 999;
    if (w.noHumanM >= 120) {
      const kind = machines > 0 ? 'AI만 생존' : '전멸';
      s.ended = { kind, m: s.m };
      event(s, 'ending', ENDING_TEXT[kind]);
      return;
    }
  } else w.noHumanM = 0;
  // 잠든 배(v0.14): 깨어 있는 사람이 0인 채 10년(동면자만 남음)
  w.asleepM = sp.awake + thawingCount(s) < 0.5 && s.people.dormant > 0 ? w.asleepM + 1 : 0;
  if (w.asleepM >= 120) {
    const kind = machines > 0 ? '잠든 배' : '전멸';
    s.ended = { kind, m: s.m };
    event(s, 'ending', ENDING_TEXT[kind]);
    return;
  }
  // 퇴보 고착(17-1): 효율이 시대값 × 0.6 아래이고 첨단 부품을 자급하지 못하는 상태가 50년
  const eff = s.world.era.e * modMul(s, 'efficiency');
  const chipSelf = s.flow.chip.prod >= s.flow.chip.use * 0.9 && s.flow.chip.prod > 0;
  w.regressM = eff < s.world.era.e * 0.6 && !chipSelf ? w.regressM + 1 : 0;
  if (w.regressM === 1) event(s, 'milestone', `퇴보: 설비 효율이 시대 기준의 60% 아래로 떨어지고 첨단 부품을 자급하지 못한다`);
  if (w.regressM >= 600) {
    s.ended = { kind: '퇴보 고착', m: s.m };
    event(s, 'ending', ENDING_TEXT['퇴보 고착']);
    return;
  }
  if (sp.adults + sp.elders < 0.5 && s.androids + (s.aiBase[s.world.homeSystem] ?? 0) > 0 && (s.people.embryos.earth + s.people.embryos.local > 0 || sp.children > 0)) {
    if (!s.events.some((e) => e.kind === 'milestone' && e.text.startsWith('기계가 키운 세대'))) event(s, 'milestone', '기계가 키운 세대: 성인이 모두 사라졌다. 안드로이드와 관리 AI가 아이들을 키운다');
  }
  if (s.m + 1 >= 400 * 12) {
    s.ended = { kind: '기록 상한', m: s.m };
    event(s, 'ending', ENDING_TEXT['기록 상한']);
  }
}

/** 결말 사건 문장(17-1) */
export const ENDING_TEXT: Record<string, string> = {
  전멸: '전멸: 사람이 모두 사라졌다',
  'AI만 생존': 'AI만 생존: 사람은 모두 사라졌고, 관리 AI와 기계들만 정착지를 지킨다',
  '잠든 배': '잠든 배: 깨어 있는 사람이 모두 사라진 채 10년이 지났다. 개척선 AI가 잠든 사람들을 지킨다',
  '퇴보 고착': '퇴보 고착: 50년 동안 퇴보에서 벗어나지 못했다. 정착지는 낮은 기술에 머문다',
  '안정 정착': '안정 정착: 정착지가 오래 안정되어 여기서 기록을 맺는다',
  중단: '기록 중단: 플레이어가 여기서 기록을 끝냈다',
  '기록 상한': '기록 상한(도착 후 400년)',
};

/** 플레이어 중단(메뉴 '여기서 끝내기', v0.14) */
export function endByPlayer(s: SimState): void {
  if (s.ended) return;
  s.ended = { kind: '중단', m: s.m };
  event(s, 'ending', ENDING_TEXT['중단']);
}

export function summarize(s: SimState): MonthSummary {
  const sp = popSplit(s);
  const bodies = new Set(s.bases.filter((b) => b.loc !== 'star').map((b) => b.body)).size;
  const ai = Object.values(s.aiBase).reduce((a, b) => a + b, 0);
  return {
    m: s.m,
    pop: [r1(sp.adults), r1(sp.children), r1(sp.elders), s.people.dormant, thawingCount(s), r1(gestating(s))],
    vital: s.vitalMonth.map(r1) as MonthSummary['vital'],
    stock: RES_IDS.map((k) => r1(s.stock[k])),
    energy: [r1(s.energy.prod), r1(s.energy.use), r1(s.energyStored)],
    labor: [r1(s.laborUse.human), r1(s.drones), r1(s.androids), ai, Math.round(s.laborUse.idle * 1000) / 1000],
    society: [r3(s.society.morale), r3(s.society.cohesion), r3(s.society.legitimacy)],
    efficiency: r3(s.world.era.e),
    tech: s.tech.level + (s.tech.leap?.progress ?? 0),
    bases: s.bases.length,
    bodies,
    sites: s.sites.length,
    capacity: [Math.round(maxPopNow(s)), Math.round((s.op.capF ?? 1) * 1000) / 1000],
    research: [Math.round(s.research), r1(s.researchMonth.lab), r1(s.researchMonth.ai), Math.round(researchBonus(s) * 1000) / 1000],
    propellant: r1(s.transport.prop),
    cap: RES_IDS.map((k) => Math.round(s.cap[k])),
    social: [r1(s.society.polarization), r1(s.society.axes.expand), r1(s.society.axes.risk), r1(s.society.axes.consensus), r1(s.society.axes.ai), Math.round((s.social?.comfort?.ratio ?? 0) * 1000) / 10],
    resSrc: [r1(s.researchMonth.earth), r1(s.researchMonth.discovery), r1(s.researchMonth.loss)],
    tshort: Math.round(s.transport.short * 1000) / 1000,
  };
}

const r1 = (v: number) => Math.round(v * 10) / 10;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

export interface RunResult {
  state: SimState;
  series: MonthSummary[];
}

export type AdvanceStop = 'choice' | 'end' | 'limit';

/**
 * 다음 선택(또는 끝)까지 진행한다(v0.12). 다 계산한 달마다 월별 요약을 series에 붙인다.
 * untilM: 이 달 번호에 닿으면 멈춘다(아무 달 상태 다시 만들기용). onMonth: 달을 다 계산할 때마다 부른다(v0.13 화면의 달별 보기 상태)
 */
export function advance(s: SimState, series?: MonthSummary[], untilM = Infinity, onMonth?: (s: SimState) => void): AdvanceStop {
  while (!s.ended) {
    if (s.m >= untilM) return 'limit';
    if (stepMonth(s) === 'choice') return 'choice';
    series?.push(summarize(s));
    onMonth?.(s);
  }
  return 'end';
}

export { commitChoice, pendingChoice };

export function runSim(opt: SimOptions & { months?: number; onMonth?: (s: SimState) => void }): RunResult {
  const s = initState(opt);
  const months = opt.months ?? 400 * 12;
  const series: MonthSummary[] = [];
  for (let i = 0; i < months && !s.ended; i++) {
    stepMonth(s);
    series.push(summarize(s));
    opt.onMonth?.(s);
  }
  return { state: s, series };
}

export { initState };
export type { SimOptions };
