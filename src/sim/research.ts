// 연구(통합 기획서 8-13): AI 미사용 용량의 연구, 피해 무효화, 연구소 피해 손실, 사업 연구 기준.
// 연구소 산출은 생산 단계(economy.ts)에서 더한다.

import { RESEARCH } from './data';
import { popSplit, researchBonus } from './model';
import type { SimState } from './types';

/** 이번 달 연구 내역을 비운다(달 처음) */
export function resetResearchMonth(s: SimState): void {
  s.researchMonth = { lab: 0, ai: 0, earth: 0, discovery: 0, loss: 0 };
}

/** 관리력 배치에서 남은 AI 용량이 연구를 낸다(효율 낮음, 배정 순서 맨 끝) */
export function researchStep(s: SimState): void {
  const idle = s.laborUse.aiIdle ?? 0;
  if (idle <= 0) return;
  let v = idle * RESEARCH.aiPerUnit * s.world.era.e * RESEARCH.aiTier[s.tech.level as 1 | 2 | 3];
  // 연구의 주된 공급처가 되지 않도록(기획자 결정, v0.16.4): AI 몫은 이달 연구의 aiShareMax(10% 미만)까지만
  const lab = s.researchMonth.lab;
  v = Math.min(v, (lab * RESEARCH.aiShareMax) / (1 - RESEARCH.aiShareMax));
  if (v <= 0) return;
  s.research += v;
  s.researchMonth.ai += v;
}

/** 연구로 대비해 피해를 없앨 확률(빗맞음·경미는 판정하지 않는다) */
export function guardChance(s: SimState): number {
  return Math.min(RESEARCH.guardMax, RESEARCH.guardMul * researchBonus(s));
}

/** 연구소 용량을 잃었을 때 연구를 깎는다. lost/total은 잃기 전 기준 */
export function labLoss(s: SimState, lost: number, total: number): number {
  if (lost <= 0 || total <= 0) return 0;
  const v = s.research * RESEARCH.labLoss * Math.min(1, lost / total);
  s.research -= v;
  s.researchMonth.loss += v;
  return v;
}

/** 작은 정착지의 연구소 투입 배율(8-13): 깨어 있는 인구 ÷ 5,000, 0.25~1. 산출은 줄이지 않는다 */
export function labInputMul(s: SimState): number {
  return Math.min(1, Math.max(RESEARCH.smallMin, popSplit(s).awake / RESEARCH.smallPop));
}

/** 연구에 더한다(지구 자료, 탐사 발견) */
export function addResearch(s: SimState, v: number, kind: 'earth' | 'discovery'): void {
  if (v <= 0) return;
  s.research += v;
  s.researchMonth[kind] += v;
}

/** 사업 착수에 필요한 연구. 씨앗선은 긴급 출발이면 더 높다 */
export function researchGate(s: SimState, what: 'atmoplant' | 'seedship'): number {
  if (what === 'seedship') return s.emergency ? RESEARCH.gates.seedshipEmergency : RESEARCH.gates.seedship;
  return RESEARCH.gates.atmoplant;
}

export function totalLabCap(s: SimState): number {
  return s.bases.reduce((a, b) => a + (b.fac.lab?.cap ?? 0), 0);
}
