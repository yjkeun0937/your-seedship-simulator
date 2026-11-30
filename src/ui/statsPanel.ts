// 오른쪽 아래: 탭으로 나뉜 통계 패널(실시간 갱신)

import type { Timeline, Snapshot } from '../core/timeline';
import { DAYS_PER_YEAR } from '../core/time';
import { clear, fmtInt, fmtKo, fmtPower, h, s } from './dom';

type Tab = '인구' | '에너지' | '산업' | '사회';
const TABS: Tab[] = ['인구', '에너지', '산업', '사회'];

interface Series {
  name: string;
  color: string;
  get: (x: Snapshot) => number;
}

const SERIES: Record<Tab, { log: boolean; series: Series[]; fmt: (n: number) => string }> = {
  인구: {
    log: false,
    fmt: fmtInt,
    series: [
      { name: '성인', color: 'var(--c-chart-1)', get: (x) => x.population.adults },
      { name: '아동', color: 'var(--c-chart-2)', get: (x) => x.population.children },
      { name: '노년', color: 'var(--c-chart-3)', get: (x) => x.population.elderly },
      { name: '동면', color: 'var(--c-chart-4)', get: (x) => x.population.dormant },
    ],
  },
  에너지: { log: true, fmt: fmtPower, series: [{ name: '총 에너지', color: 'var(--c-chart-energy)', get: (x) => x.energyW }] },
  산업: {
    log: true,
    fmt: (n) => fmtKo(n) + ' t',
    series: [
      { name: '산업 설비', color: 'var(--c-chart-1)', get: (x) => x.industryT },
      { name: '자원 생산(연)', color: 'var(--c-chart-2)', get: (x) => x.productionTpy },
    ],
  },
  사회: {
    log: false,
    fmt: (n) => n.toFixed(2),
    series: [
      { name: '결속', color: 'var(--c-chart-1)', get: (x) => x.society.cohesion },
      { name: '사기', color: 'var(--c-chart-2)', get: (x) => x.society.morale },
    ],
  },
};

export class StatsPanel {
  readonly el: HTMLElement;
  private tab: Tab = '인구';
  private body: HTMLElement;
  private tabButtons = new Map<Tab, HTMLButtonElement>();

  constructor(private tl: Timeline) {
    const bar = h('div', { class: 'tabs', role: 'tablist' });
    for (const t of TABS) {
      const b = h('button', { class: 'tab', role: 'tab', onclick: () => this.select(t) }, t);
      this.tabButtons.set(t, b);
      bar.append(b);
    }
    this.body = h('div', { class: 'stats-body' });
    this.el = h('section', { class: 'panel stats-panel', 'aria-label': '통계' }, bar, this.body);
    this.select('인구');
  }

  select(t: Tab): void {
    this.tab = t;
    this.tabButtons.forEach((b, k) => b.setAttribute('aria-selected', String(k === t)));
  }

  update(day: number): void {
    const cfg = SERIES[this.tab];
    const data = this.tl.series(day, 160);
    const now = data[data.length - 1];
    clear(this.body);

    const legend = h('div', { class: 'legend' });
    for (const se of cfg.series) {
      legend.append(
        h('span', { class: 'legend-item' }, h('i', { style: `background:${se.color}` }), `${se.name} `, h('b', {}, cfg.fmt(se.get(now)))),
      );
    }
    this.body.append(legend, this.chart(data, cfg));
  }

  private chart(data: Snapshot[], cfg: (typeof SERIES)[Tab]): SVGSVGElement {
    const W = 420;
    const H = 170;
    const L = 46;
    const R = 8;
    const T = 8;
    const B = 22;
    const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', preserveAspectRatio: 'none' });
    const xs = data.map((d) => d.day);
    const x0 = 0;
    const x1 = Math.max(xs[xs.length - 1], 1);
    let lo = Infinity;
    let hi = -Infinity;
    for (const se of cfg.series)
      for (const d of data) {
        const v = se.get(d);
        if (cfg.log && v <= 0) continue;
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
    if (!isFinite(lo)) {
      lo = 0;
      hi = 1;
    }
    if (!cfg.log) {
      lo = 0;
      hi = Math.max(hi * 1.1, this.tab === '사회' ? 1 : 10);
    } else {
      lo = Math.pow(10, Math.floor(Math.log10(lo)));
      hi = Math.pow(10, Math.ceil(Math.log10(hi * 1.01)));
    }
    const fx = (v: number) => L + ((v - x0) / (x1 - x0)) * (W - L - R);
    const fy = (v: number) => {
      const f = cfg.log ? (Math.log10(Math.max(v, lo)) - Math.log10(lo)) / (Math.log10(hi) - Math.log10(lo)) : (v - lo) / (hi - lo);
      return H - B - f * (H - T - B);
    };

    // 눈금
    const ticks: number[] = [];
    if (cfg.log) {
      const step = Math.max(1, Math.ceil((Math.log10(hi) - Math.log10(lo)) / 4));
      for (let e = Math.log10(lo); e <= Math.log10(hi) + 1e-9; e += step) ticks.push(Math.pow(10, e));
    } else {
      for (let i = 0; i <= 4; i++) ticks.push(lo + ((hi - lo) * i) / 4);
    }
    for (const t of ticks) {
      svg.append(
        s('line', { x1: L, x2: W - R, y1: fy(t), y2: fy(t), class: 'grid' }),
        s('text', { x: L - 4, y: fy(t) + 3, class: 'tick', 'text-anchor': 'end' }, cfg.fmt(t)),
      );
    }
    const yrs = x1 / DAYS_PER_YEAR;
    const ystep = yrs > 40 ? 10 : yrs > 15 ? 5 : yrs > 4 ? 1 : 0.5;
    for (let y = 0; y <= yrs + 1e-9; y += ystep) {
      svg.append(s('text', { x: fx(y * DAYS_PER_YEAR), y: H - 6, class: 'tick', 'text-anchor': 'middle' }, `${y}년`));
    }

    for (const se of cfg.series) {
      const pts = data.map((d) => `${fx(d.day).toFixed(1)},${fy(se.get(d)).toFixed(1)}`).join(' ');
      svg.append(s('polyline', { points: pts, fill: 'none', stroke: se.color, 'stroke-width': 2, 'vector-effect': 'non-scaling-stroke' }));
    }
    return svg;
  }
}
