// 내부 시드(18-1). 판마다 시드 하나, 용도별 스트림으로 나눈다.
// rng(seed, '포드', 월)처럼 시드·용도·번호를 해시해 각자의 난수열을 만든다.
// 그래서 한 규칙이 난수를 더 써도 다른 규칙의 결과가 밀리지 않는다.

/** 문자열·숫자 조각을 32비트 해시로(cyrb53 변형) */
export function hash32(...parts: (string | number)[]): number {
  const s = parts.join('\u0001');
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h1 ^ h2) >>> 0;
}

/** sfc32 난수 생성기 */
export function sfc32(a: number, b: number, c: number, d: number): () => number {
  return () => {
    a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
}

/** 시드·용도·번호로 만든 난수열 */
export function rng(seed: number, stream: string, idx: number | string = 0): () => number {
  const r = sfc32(hash32(seed, stream, idx, 1), hash32(seed, stream, idx, 2), hash32(seed, stream, idx, 3), hash32(seed, stream, idx, 4));
  for (let i = 0; i < 8; i++) r();
  return r;
}

export const between = (r: () => number, a: number, b: number) => a + (b - a) * r();

/** 푸아송 표본(작은 λ는 Knuth, 큰 λ는 기대값) */
export function poisson(r: () => number, lambda: number): number {
  if (lambda <= 0) return 0;
  if (lambda > 30) return lambda;
  const L = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= r();
  } while (p > L);
  return k - 1;
}

/** 이항 분포 근사(작은 n은 직접, 큰 n은 정규 근사) */
export function binomial(r: () => number, n: number, p: number): number {
  if (n <= 0 || p <= 0) return 0;
  if (p >= 1) return n;
  const ni = Math.round(n);
  if (ni < 60) {
    let k = 0;
    for (let i = 0; i < ni; i++) if (r() < p) k++;
    return k;
  }
  const mean = ni * p;
  const sd = Math.sqrt(ni * p * (1 - p));
  const u1 = Math.max(1e-12, r());
  const u2 = r();
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  return Math.max(0, Math.min(ni, Math.round(mean + sd * z)));
}
