// 수용 한계(11-8, v0.11 기획자 제안): 판을 시작할 때 그 항성계가 먹여 살릴 수 있는 최대 인구를 어림하고,
// 인구가 그 값에 가까워지면 출산을 조금씩 줄인다. 천체 공간이 다 차서 농장을 더 못 짓는데 인구가 계속 늘어
// 굶는 순환을 미리 막는 장치다. (가까워지면 씨앗선 건조에 비중을 더 주는 것은 씨앗선 구현 때 함께 넣는다)
//
// 어림 방법(시작 때 한 번, capMode 'start'의 첫 구현. 기본은 'final': 400년 완주 판의 식량 공간 비율 × 시대별 400년 효율):
//   쓸 수 있는 공간 = 거대행성·소행성대를 뺀 천체 공간 합 + 천체마다 궤도 정거장 상한(3,000)
//   식량 공간 비율 = 시작 시설(개척선 + 꾸러미) 중 식량 시설이 차지하는 공간 비율
//   공간당 식량 = 그 식량 시설들의 최대 산출(× 시대 e) ÷ 그 공간
//   최대 인구 = 쓸 수 있는 공간 × 식량 공간 비율 × 공간당 식량 ÷ 100(1명 1개월 식량)

import { BASES, FAC, TECH_VALS } from './data';
import { modMul, researchBonus } from './model';
import { OP } from './tuning';
import type { SimState } from './types';

export interface Capacity {
  space: number;
  foodShare: number;
  foodPerSpace: number;
  maxPop: number;
  /** 시작 때 효율(시대 e + 연구 보너스, 효율 모디파이어 포함) */
  eff0: number;
}

function effNow(s: SimState): number {
  return (s.world.era.e + researchBonus(s)) * modMul(s, 'efficiency');
}

export function estimateCapacity(s: SimState): Capacity {
  let space = 0;
  for (const b of Object.values(s.world.bodies)) {
    if (!b.giant && b.type !== 'belt') space += b.space;
    space += typeof BASES.station.maxSpace === 'number' ? BASES.station.maxSpace : 3000;
  }
  const facs: Record<string, number> = {};
  for (const b of s.bases) for (const f of Object.values(b.fac)) facs[f.type] = (facs[f.type] ?? 0) + f.cap;
  for (const [k, v] of Object.entries(s.kits)) facs[k] = (facs[k] ?? 0) + v;
  let tot = 0;
  let food = 0;
  let foodOut = 0;
  for (const [k, v] of Object.entries(facs)) {
    const d = FAC[k];
    if (!d) continue;
    tot += d.space * v;
    if (d.outputs?.food) {
      food += d.space * v;
      foodOut += d.outputs.food * v * s.world.era.e;
    }
  }
  let foodShare = tot > 0 ? food / tot : 0.4;
  let foodPerSpace = food > 0 ? foodOut / food : 5;
  if (OP.capMode === 'final') {
    // 400년 완주 판의 마지막 식량 시설 공간 비율 × (식량 시설 기본 산출/공간 × 그 시대의 400년 효율)
    foodShare = OP.capFoodShare;
    // v0.15(22-4 A): 400년 효율은 출발 연도가 아니라 T3 효율 기준(모든 연도가 같은 규칙)
    foodPerSpace = ((FAC.hydro.outputs?.food ?? 500) / FAC.hydro.space) * TECH_VALS[3].e * OP.capFoodEffMul;
  }
  return { space, foodShare, foodPerSpace, maxPop: (space * foodShare * foodPerSpace) / 100, eff0: effNow(s) };
}

/** 지금 쓰는 최대 인구. OP.capacityDynamic이면 효율이 오른 만큼 함께 키운다 */
export function maxPopNow(s: SimState): number {
  const c = s.capacity;
  if (!c) return Infinity;
  return OP.capacityDynamic && OP.capMode !== 'final' ? c.maxPop * (effNow(s) / c.eff0) : c.maxPop;
}

/**
 * 출산 배율: 깨어 있는 인구가 최대 인구의 capStart를 넘으면, 출생 목표를 '최근 사망 × (1 + capGain × (capTarget − 비율))'
 * (사망의 capMin~2배)로 두고 자연 출생 기대값이 그보다 크면 그만큼 줄인다.
 * 인구 비율로만 출산을 깎으면 성장기에 태어난 큰 세대가 늙어 사망이 늘 때 출산이 모자라 인구가 크게 꺼진다(관성).
 * 사망을 따라 출생 목표를 잡으면 capTarget 근처에서 대체 출산으로 머문다.
 */
export function capacityBirthFactor(s: SimState, awake: number, expBirths: number): number {
  const mp = maxPopNow(s);
  if (!Number.isFinite(mp) || mp <= 0 || expBirths <= 0) return 1;
  const r = awake / mp;
  if (r <= OP.capStart) return 1;
  const deaths = s.op.deathAvg ?? 0;
  const target = deaths * Math.min(2, Math.max(OP.capMin, 1 + OP.capGain * (OP.capTarget - r)));
  return Math.min(1, target / expBirths);
}
