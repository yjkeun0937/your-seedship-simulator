// 식량 자급률(0.3)
// 산업이 지수적으로 커지면 식량 톤수는 금방 전체 생산의 아주 작은 몫이 된다. 그래서 톤수 대신
// '자급률(생산 ÷ 수요)'과 '비축'을 중심으로 다룬다. 식량이 이야기에서 중요한 때는 초반과 재난 직후다.
//   - 수요는 코드가 계산한다: 깨어 있는 인구 × 1인당 연간 소요(케이론 0.45 t, 원료 질량). 동면 인구는 0.
//   - 공급은 AI가 거점마다 foodProdTpy로 적는다. 거점 합이 전체 생산이다.
//   - 자급률이 1 이상이면 비축이 늘고(한도: 수요의 N년분), 1 미만이면 비축을 쓴다.
//   - 비축이 바닥나면 채우지 못한 몫(부족률 s)이 자연 출생을 (1 − s)배로 줄이고 영양 부족 사망을 낳는다.

import type { FoodParams, PlayRecord, State } from './types';

export const DEFAULT_FOOD: FoodParams = { perCapitaTpy: 0.45, stockMaxYears: 3, famineDeathRate: 0.025 };

export function foodParams(rec: PlayRecord): FoodParams {
  return { ...DEFAULT_FOOD, ...(rec.world?.derived.food ?? {}) };
}

/** 식량을 다루는 상태인가(0.2 판에는 비축 값이 없다) */
export function hasFood(st: State | undefined): boolean {
  return !!st && typeof st.foodStockT === 'number';
}

export function awakeOf(st: State): number {
  return st.population.adults + st.population.children + st.population.elderly;
}

export function sitesFood(st: State): number {
  return st.sites.reduce((a, s) => a + (s.foodProdTpy ?? 0), 0);
}

/** 두 양수 사이의 로그 평균(지수 성장 구간의 평균). 하나가 0이면 산술 평균 */
export function logMean(a: number, b: number): number {
  if (a <= 0 || b <= 0) return (a + b) / 2;
  if (Math.abs(a - b) < 1e-9 * Math.max(a, b)) return a;
  return (b - a) / Math.log(b / a);
}

export interface FoodStep {
  years: number;
  demand0: number;
  demand1: number;
  demandAvg: number;
  prodAvg: number;
  stock0: number;
  stock1: number;
  /** 채우지 못한 비율 0~1 */
  shortage: number;
  deficitT: number;
  /** 잃은 수확(t) */
  lostT: number;
  /** 영양 부족 사망(실수) */
  famineDeaths: number;
}

/**
 * 한 구간의 식량 수지. 인구와 생산은 구간 동안 고르게 바뀐다고 본다.
 * lossFrac: 실패한 판정(식량)으로 잃는 수확 비율.
 */
export function foodStep(p: FoodParams, awake0: number, awake1: number, prod0: number, prod1: number, stock0: number, years: number, lossFrac = 0): FoodStep {
  const demand0 = awake0 * p.perCapitaTpy;
  const demand1 = awake1 * p.perCapitaTpy;
  const demandAvg = (demand0 + demand1) / 2;
  const prodAvg = logMean(prod0, prod1);
  const harvest = prodAvg * years;
  const lostT = harvest * Math.max(0, Math.min(1, lossFrac));
  const need = demandAvg * years;
  const net = stock0 + harvest - lostT - need;
  let stock1: number;
  let shortage = 0;
  let deficitT = 0;
  if (net >= 0) {
    // 비축 한도는 수요의 N년분. 처음 싣고 온 비축이 한도보다 많으면 줄어들 뿐 더 늘지 않는다
    stock1 = Math.min(net, Math.max(p.stockMaxYears * demand1, Math.min(stock0, net)));
  } else {
    stock1 = 0;
    deficitT = -net;
    shortage = need > 0 ? Math.min(1, deficitT / need) : 0;
  }
  const famineDeaths = ((awake0 + awake1) / 2) * shortage * p.famineDeathRate * years;
  return { years, demand0, demand1, demandAvg, prodAvg, stock0, stock1, shortage, deficitT, lostT, famineDeaths };
}

/** 자급률(생산 ÷ 수요). 수요가 0이면 Infinity */
export function selfSufficiency(prod: number, demand: number): number {
  return demand > 0 ? prod / demand : Infinity;
}

/** 영양 부족 사망의 나이대 가중치: 아동·노년이 더 약하다 */
export const FAMINE_WEIGHTS = { children: 1.5, adults: 1, elderly: 2 } as const;
