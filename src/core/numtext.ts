// 문장 속 수치 표기(0.2.3)
// - AI가 사건 문장에 1.6e13, 5×10^16 같은 과학 표기를 쓰는 일이 있어 코드가 일반 표기(만·억·조·경, W 단위)로 바꾼다.
// - 문장에서 전력(W) 값을 읽어 '그 값에 도달했다'는 사건의 날짜를 상태와 맞추는 데 쓴다.

const KO_UNITS: [number, string][] = [
  [1e24, '자'],
  [1e20, '해'],
  [1e16, '경'],
  [1e12, '조'],
  [1e8, '억'],
  [1e4, '만'],
];
const SI = ['W', 'kW', 'MW', 'GW', 'TW', 'PW', 'EW', 'ZW', 'YW'];

const trim = (v: number, digits: number) => String(Number(v.toFixed(digits)));

/** 큰 수를 만·억·조·경·해로. 3자리 정도의 유효 숫자만 남긴다. */
export function koNumber(n: number): string {
  const a = Math.abs(n);
  for (const [base, name] of KO_UNITS) {
    if (a >= base) {
      const v = n / base;
      return `${Math.abs(v) >= 100 ? Math.round(v).toLocaleString('ko-KR') : Math.abs(v) >= 10 ? trim(v, 1) : trim(v, 2)}${name}`;
    }
  }
  if (a >= 1000) return Math.round(n).toLocaleString('ko-KR');
  if (a === 0) return '0';
  if (a >= 1) return trim(n, 2);
  if (a >= 1e-6) return n.toFixed(Math.min(10, Math.ceil(-Math.log10(a)) + 2)).replace(/0+$/, '');
  return n.toPrecision(2);
}

/** 전력 W → "16 TW" */
export function powerNumber(w: number): string {
  let v = w;
  let i = 0;
  while (Math.abs(v) >= 1000 && i < SI.length - 1) {
    v /= 1000;
    i++;
  }
  return `${Math.abs(v) >= 100 ? Math.round(v) : Math.abs(v) >= 10 ? trim(v, 1) : trim(v, 2)} ${SI[i]}`;
}

const SUP: Record<string, string> = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁻': '-', '⁺': '+' };

// 1.6e13 · 1.6E+13 · 1.6×10^13 · 1.6x10^13 · 1.6 × 10¹³ (지수 앞뒤 공백 허용)
const SCI = /(?<![\w.])(\d+(?:\.\d+)?)\s*(?:[eE]\s*([+-]?\d{1,3})|[×xX*]\s*10\s*(?:\^\s*\(?([+-]?\d{1,3})\)?|([⁻⁺]?[⁰¹²³⁴⁵⁶⁷⁸⁹]+)))(?![\d_A-VX-Za-z])/g;

/** 문장 속 과학 표기를 일반 표기로 바꾼다. W가 붙으면 TW 같은 전력 단위로, 아니면 만·억·조로 쓴다. */
export function plainNumbers(text: string): string {
  if (!text) return text;
  // 1단계: 과학 표기를 \0값\0 표지로 바꾸고, 2단계에서 바로 뒤의 W 유무에 따라 전력 단위나 만·억·조로 쓴다
  return text.replace(SCI, (m, mant: string, e1?: string, e2?: string, sup?: string) => {
    const expStr = e1 ?? e2 ?? (sup ? [...sup].map((c) => SUP[c] ?? '').join('') : '');
    const v = Number(mant) * Math.pow(10, Number(expStr));
    return Number.isFinite(v) ? `\u0000${v}\u0000` : m;
  }).replace(/\u0000([^\u0000]+)\u0000(\s*)(W)(?![A-Za-z])/g, (_m, v: string, _sp: string, _w: string) => powerNumber(Number(v)))
    .replace(/\u0000([^\u0000]+)\u0000/g, (_m, v: string) => koNumber(Number(v)));
}

const POWER_RE = /(?<![\w.])(\d[\d,]*(?:\.\d+)?)\s*(k|M|G|T|P|E|Z)?W(?![A-Za-z])/g;
const POWER_EXP: Record<string, number> = { '': 0, k: 3, M: 6, G: 9, T: 12, P: 15, E: 18, Z: 21 };

/** 문장에서 전력 값(W)을 모두 읽는다. 일반 표기로 바꾼 문장에서 쓴다. */
export function powersIn(text: string): number[] {
  const out: number[] = [];
  for (const m of plainNumbers(text).matchAll(POWER_RE)) {
    const v = Number(m[1].replace(/,/g, '')) * Math.pow(10, POWER_EXP[m[2] ?? ''] ?? 0);
    if (Number.isFinite(v) && v > 0) out.push(v);
  }
  return out;
}

/** '어떤 값에 닿았다'는 뜻의 낱말이 있는 문장인가 */
export function hasReachWord(text: string): boolean {
  return /도달|돌파|넘어섰|넘어서|넘었|넘겼|달성|이르렀|이르러|이르게|기록했|기록하며|처음으로/.test(text);
}
