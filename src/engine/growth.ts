// 산업 성장 기준(0.2.2)
// 0.2까지는 '배가 시간이 X일보다 짧을 수 없다'는 하한만 있어서, AI가 설비를 아주 느리게 늘려도 막을 수 없었다
// (Gemini 판: 45년 동안 설비 1.6천 t → 5.9만 t, 전력 2 MW → 29 MW. 배가 시간 약 9년).
// 기획서의 단계별 배가 시간(부트스트랩 70~130일, 행성 산업 확장기 170~250일)을 '기대 범위'로 쓰고,
// 코드가 구간 끝 설비·전력의 기대 범위를 계산해 구간 지시에 넣는다. 검산은 기대보다 크게 느린 성장을 잡는다.

import type { GrowthParams, PlayRecord, State } from '../core/types';
import { DAYS_PER_YEAR } from '../core/time';

export interface GrowthRef {
  phase: string;
  /** 기대 배가 시간(일) [짧은 쪽, 긴 쪽] */
  doubling: [number, number];
  /** 구간 끝 설비(t) 기대 범위 */
  industryT: [number, number];
  /** 구간 끝 전력(W) 기대 범위(설비 1톤당 약 1 kW) */
  energyW: [number, number];
  /** 원인 사건 없이 허용하는 가장 느린 성장 배율(기대 배가 시간의 긴 쪽 × 2) */
  minRatio: number;
  /** 행성별 폐열 상한 대비 지금 지표 전력 비율(높은 순 하나) */
  heat?: { body: string; ratio: number; capW: number };
}

/**
 * 우주 산업 확장기: 지표 전력이 폐열 상한의 30%를 넘으면 늘어나는 산업은 궤도·다른 천체에 둔다.
 * 운반 거리와 재료 조달이 길어져 느려지며, 규모가 커질수록 더 느려진다:
 * 배가 시간 = [400, 900]일 × (전력 ÷ 1e14 W)^0.15 (연대기 근사: 1e14 → 1e17 W에 약 30년)
 */
/**
 * 0.2.3: 이 값들은 케이론 연대기에 맞춘 기본값이다. 0.3의 시작 조건(프린터 수, AI 수준, 연구 속도, 시작 설비)이
 * world.derived.growth로 덮어쓰면 판마다 다른 성장 속도를 갖는다. 코드 바깥에 상수로 박아 두지 않는다.
 */
export const DEFAULT_GROWTH: GrowthParams = {
  boot: [70, 130],
  planet: [170, 250],
  space: [400, 900],
  spaceE0: 1e14,
  spaceExp: 0.15,
  spaceHeatRatio: 0.3,
};

export function growthParams(rec: PlayRecord): GrowthParams {
  return { ...DEFAULT_GROWTH, ...(rec.world?.derived.growth ?? {}) };
}

export function heatCaps(rec: PlayRecord): Map<string, number> {
  const out = new Map<string, number>();
  for (const [id, v] of Object.entries(rec.world?.bodies ?? {})) {
    const cap = Number((v as Record<string, unknown>).heat_cap_W);
    if (cap > 0) out.set(id, cap);
  }
  return out;
}

export function growthRef(rec: PlayRecord, base: State, startDay: number, endDay: number): GrowthRef {
  const days = Math.max(1, endDay - startDay);
  const gp = growthParams(rec);
  let heat: GrowthRef['heat'];
  for (const [body, capW] of heatCaps(rec)) {
    const e = base.sites.filter((s) => s.body === body && !s.orbital).reduce((a, s) => a + s.energyProdW, 0);
    const ratio = e / capW;
    if (!heat || ratio > heat.ratio) heat = { body, ratio, capW };
  }
  let phase = '행성 산업 확장기';
  let doubling = gp.planet;
  if (startDay < 2 * DAYS_PER_YEAR) {
    phase = '착륙 직후 부트스트랩';
    doubling = gp.boot;
  } else if ((heat && heat.ratio >= gp.spaceHeatRatio) || base.energyW >= gp.spaceE0) {
    phase = '우주 산업 확장기(지표는 폐열 상한, 늘어나는 산업은 궤도·다른 천체에)';
    const f = Math.pow(Math.max(1, base.energyW / gp.spaceE0), gp.spaceExp);
    doubling = [Math.round(gp.space[0] * f), Math.round(gp.space[1] * f)];
  }
  const it0 = Math.max(1, base.industryT);
  const lo = it0 * Math.pow(2, days / doubling[1]);
  const hi = it0 * Math.pow(2, days / doubling[0]);
  return {
    phase,
    doubling,
    industryT: [lo, hi],
    energyW: [lo * 1000 * 0.7, hi * 1000 * 1.3],
    minRatio: Math.pow(2, days / (doubling[1] * 2)),
    ...(heat ? { heat } : {}),
  };
}

const sig = (v: number) => (v >= 1e6 ? v.toExponential(1).replace('e+', 'e') : String(Math.round(v)));

/** 구간 지시에 넣는 문장 */
export function growthLine(g: GrowthRef | undefined): string {
  if (!g) return '';
  const heat = g.heat
    ? ` 지표 전력은 ${g.heat.body}의 폐열 상한(${sig(g.heat.capW)} W)의 ${(g.heat.ratio * 100).toFixed(g.heat.ratio < 0.01 ? 3 : 1)}%다. 한 천체 지표 거점의 전력 합은 그 상한을 넘지 못하므로, 상한에 가까우면 늘어나는 산업은 궤도·다른 천체 거점에 둔다.`
    : '';
  return `산업 성장 기준(코드 계산): 지금은 '${g.phase}'로 설비 배가 시간 ${g.doubling[0]}~${g.doubling[1]}일이 보통이다. 이번 구간 끝 industryT 약 ${sig(g.industryT[0])}~${sig(g.industryT[1])} t, 전력 약 ${sig(g.energyW[0])}~${sig(g.energyW[1])} W(설비 1톤당 약 1 kW). 이보다 느리면 원인(판정 실패, 자원 부족, 사고, 선택의 결과)을 사건으로 쓴다.${heat}`;
}
