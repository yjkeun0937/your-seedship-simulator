// 작은 DOM 도우미와 숫자 표기

type Attrs = Record<string, string | number | boolean | undefined | null | EventListener>;
type Child = Node | string | number | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  setAttrs(el, attrs);
  append(el, children);
  return el;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
export function s<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  setAttrs(el, attrs);
  append(el, children);
  return el;
}

function setAttrs(el: Element, attrs: Attrs): void {
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') {
      el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    } else if (k === 'class') {
      el.setAttribute('class', String(v));
    } else if (v === true) {
      el.setAttribute(k, '');
    } else {
      el.setAttribute(k, String(v));
    }
  }
}

function append(el: Element, children: Child[]): void {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

/**
 * 펼침 상태 기억(v0.13.1): 화면을 다시 그려도 사용자가 펼치거나 접은 상태를 유지한다.
 * root 안의 details[data-key]에 기억한 상태를 입히고, 바뀌면 store에 적는다.
 */
export function keepDetails(root: Element, store: Map<string, boolean>): void {
  root.querySelectorAll<HTMLDetailsElement>('details[data-key]').forEach((d) => {
    const k = d.dataset.key!;
    const v = store.get(k);
    if (v !== undefined && d.open !== v) d.open = v;
    d.addEventListener('toggle', () => store.set(k, d.open));
  });
}

export function clear(el: Element): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}

/** 사람 수: 1,234 */
export function fmtInt(n: number): string {
  return Math.round(n).toLocaleString('ko-KR');
}

/** 부호 있는 변화량: +12, −3 */
export function fmtDelta(n: number): string {
  const r = Math.round(n);
  if (r === 0) return '±0';
  return (r > 0 ? '+' : '−') + Math.abs(r).toLocaleString('ko-KR');
}

/** 전력: W → kW, MW, GW, TW, PW, EW */
export function fmtPower(w: number): string {
  const units = ['W', 'kW', 'MW', 'GW', 'TW', 'PW', 'EW', 'ZW'];
  let v = w;
  let i = 0;
  while (v >= 1000 && i < units.length - 1) {
    v /= 1000;
    i++;
  }
  return `${v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)} ${units[i]}`;
}

/** 큰 수를 만·억·조·경으로 */
export function fmtKo(n: number): string {
  const units: [number, string][] = [
    [1e16, '경'],
    [1e12, '조'],
    [1e8, '억'],
    [1e4, '만'],
  ];
  for (const [base, name] of units) {
    if (n >= base) {
      const v = n / base;
      return `${v >= 100 ? Math.round(v).toLocaleString('ko-KR') : v >= 10 ? v.toFixed(1) : v.toFixed(2)}${name}`;
    }
  }
  return Math.round(n).toLocaleString('ko-KR');
}

export function fmtTons(t: number): string {
  return `${fmtKo(t)} t`;
}
