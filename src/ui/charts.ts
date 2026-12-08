// 통계 탭의 작은 선 그래프(SVG). 월 값을 그대로 찍는다(보간 없음, 기획서 2-5). 점이 많으면 고르게 솎는다.

import { s as svg } from './dom';
import { esc, hideTip, showTip } from './tooltip';
import { num } from '../narrate/brief';

export interface Line {
  name: string;
  color: string;
  vals: (number | undefined)[];
  dash?: boolean;
  /** 오른쪽 축(0~100 따위 다른 단위) */
  fmt?: (v: number) => string;
}

export interface ChartOpts {
  /** 각 점의 달 번호 */
  ms: number[];
  label: (m: number) => string;
  /** x축 눈금 글자(해) */
  yearOf: (m: number) => number;
  height?: number;
  min?: number;
  max?: number;
  log?: boolean;
  /** 마지막에 그릴 세로선(커서 달) */
  title?: string;
}

const W = 400;

export function lineChart(lines: Line[], o: ChartOpts): SVGSVGElement {
  const H = o.height ?? 130;
  const padL = 40, padR = 8, padT = 8, padB = 18;
  const n = o.ms.length;
  const step = Math.max(1, Math.ceil(n / 400));
  const idx: number[] = [];
  for (let i = 0; i < n; i += step) idx.push(i);
  if (n && idx[idx.length - 1] !== n - 1) idx.push(n - 1);
  const all = lines.flatMap((l) => idx.map((i) => l.vals[i]).filter((x): x is number => x !== undefined && Number.isFinite(x)));
  let lo = o.min ?? Math.min(0, ...all);
  let hi = o.max ?? Math.max(1, ...all);
  if (o.log) {
    lo = Math.max(1, Math.min(...all.filter((x) => x > 0), hi));
    hi = Math.max(lo * 10, hi);
  }
  if (hi <= lo) hi = lo + 1;
  const tx = (i: number) => padL + (n > 1 ? (i / (n - 1)) * (W - padL - padR) : 0);
  const ty = (v: number) => {
    const f = o.log ? (Math.log10(Math.max(lo, v)) - Math.log10(lo)) / (Math.log10(hi) - Math.log10(lo)) : (v - lo) / (hi - lo);
    return padT + (1 - Math.max(0, Math.min(1, f))) * (H - padT - padB);
  };
  const el = svg('svg', { class: 'chart', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': o.title ?? '' });
  // 가로 눈금 3개
  const ticks = o.log ? [lo, Math.sqrt(lo * hi), hi] : [lo, (lo + hi) / 2, hi];
  for (const t of ticks) {
    const y = ty(t);
    el.append(svg('line', { x1: padL, x2: W - padR, y1: y.toFixed(1), y2: y.toFixed(1), class: 'grid' }));
    const tt = svg('text', { x: padL - 4, y: (y + 3).toFixed(1), class: 'tick', 'text-anchor': 'end' });
    tt.textContent = lines[0]?.fmt ? lines[0].fmt(t) : num(t);
    el.append(tt);
  }
  // 세로 눈금: 해
  if (n > 1) {
    const y0 = o.yearOf(o.ms[0]);
    const y1 = o.yearOf(o.ms[n - 1]);
    const span = Math.max(1, y1 - y0);
    const every = [1, 2, 5, 10, 20, 25, 50, 100].find((k) => span / k <= 6) ?? 100;
    for (let i = 0; i < n; i++) {
      const yr = o.yearOf(o.ms[i]);
      if (yr % every !== 0 || (i > 0 && o.yearOf(o.ms[i - 1]) === yr)) continue;
      const x = tx(i);
      const t = svg('text', { x: x.toFixed(1), y: H - 4, class: 'tick', 'text-anchor': 'middle' });
      t.textContent = String(yr);
      el.append(t);
    }
  }
  for (const l of lines) {
    let d = '';
    let pen = false;
    for (const i of idx) {
      const v = l.vals[i];
      if (v === undefined || !Number.isFinite(v)) {
        pen = false;
        continue;
      }
      d += `${pen ? 'L' : 'M'}${tx(i).toFixed(1)} ${ty(v).toFixed(1)}`;
      pen = true;
    }
    el.append(svg('path', { d, class: `ln${l.dash ? ' dash' : ''}`, stroke: l.color }));
  }
  const cursor = svg('line', { y1: padT, y2: H - padB, class: 'cursor', visibility: 'hidden' });
  el.append(cursor);
  el.addEventListener('pointermove', (e) => {
    const r = el.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * W;
    const i = Math.max(0, Math.min(n - 1, Math.round(((x - padL) / (W - padL - padR)) * (n - 1))));
    if (!n) return;
    cursor.setAttribute('x1', tx(i).toFixed(1));
    cursor.setAttribute('x2', tx(i).toFixed(1));
    cursor.setAttribute('visibility', 'visible');
    const rows = lines
      .filter((l) => l.vals[i] !== undefined)
      .map((l) => `<li><i class="sw" style="background:${l.color}"></i>${esc(l.name)} <b>${l.fmt ? l.fmt(l.vals[i]!) : num(l.vals[i]!)}</b></li>`)
      .join('');
    showTip(`<b>${esc(o.label(o.ms[i]))}</b><ul class="tip-list">${rows}</ul>`, e.clientX, e.clientY);
  });
  el.addEventListener('pointerleave', () => {
    cursor.setAttribute('visibility', 'hidden');
    hideTip();
  });
  return el;
}

export function legend(lines: Line[]): HTMLElement {
  const d = document.createElement('div');
  d.className = 'chart-legend';
  d.innerHTML = lines.map((l) => `<span><i class="sw${l.dash ? ' dash' : ''}" style="background:${l.color}"></i>${esc(l.name)}</span>`).join('');
  return d;
}
