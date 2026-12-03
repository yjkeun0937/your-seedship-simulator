// 주사위: 코드가 미리 굴려 프롬프트에 넣고, AI가 쓴 판정을 코드가 다시 확인한다.

export const CATEGORIES = ['거의확실', '유력', '반반', '희박', '기적'] as const;
export type Category = (typeof CATEGORIES)[number];

const BASE: Record<Category, number> = { 거의확실: 0.95, 유력: 0.75, 반반: 0.5, 희박: 0.2, 기적: 0.05 };

const logit = (p: number) => Math.log(p / (1 - p));
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

/** 범주별 성공 기준. 여건 보정 D만큼 로지트 척도에서 옮긴다(D>0이면 혹독). */
export function thresholds(D: number): Record<Category, number> {
  const out = {} as Record<Category, number>;
  for (const c of CATEGORIES) out[c] = Number(sigmoid(logit(BASE[c]) - D / 100).toFixed(2));
  return out;
}

/**
 * 주사위를 굴린다. 0.2.3a: 값이 성공 기준과 정확히 같으면('작으면 성공'인데 AI는 같으면 성공으로 읽는다)
 * 로그에서 한 판에 3번의 재요청이 났으므로, 기준과 같은 값은 0.01 비켜 둔다.
 */
export function rollDice(n = 10, rnd: () => number = Math.random, avoid: number[] = []): number[] {
  return Array.from({ length: n }, () => {
    let v = Number(rnd().toFixed(2));
    if (avoid.some((a) => Math.abs(a - v) < 0.005)) v = Number((v >= 0.5 ? v - 0.01 : v + 0.01).toFixed(2));
    return v;
  });
}

/** 같은 dice에서 같은 값이 나오도록 쓰는 작은 난수(모의 AI용) */
export function seeded(seed: number): () => number {
  let s = Math.floor(seed * 2147483646) + 1;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}
