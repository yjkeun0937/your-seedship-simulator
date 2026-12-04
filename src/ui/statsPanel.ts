// 오른쪽 아래: 탭으로 나뉜 통계 패널(실시간 갱신)
// - 인구: '추이'(성인·아동·노년·동면 + 누적 사망)와 '연령'(연령대별 인원과 비율, 0.2.2)
// - 출생·사망: 1년 단위 인공자궁 출생, 자연 출생, 동면 해제, 사망
// - 에너지·자원·산업: '추이'(그래프)와 '흐름'(생키 다이어그램: 생산처 → 합계 → 용도)
// - 사회: 결속, 사기
// - 식량(0.3): '추이'(생산·수요·비축)와 '자급률'(생산 ÷ 수요, 1이 자급선)
// - 개척상황(0.3.3): 항성계의 모든 천체와 그 천체의 거점·구조물 목록. 누르면 3D 화면에서 누른 것처럼 정보 상자가 열린다
// - 0.3.3: 보기 단추(추이/흐름/연령/자급률)는 탭 줄이 아니라 통계 화면 위쪽에 둔다

import type { Timeline, Snapshot } from '../core/timeline';
import { DAYS_PER_YEAR } from '../core/time';
import { clear, fmtInt, fmtKo, fmtPower, h, s } from './dom';
import { attachTip, esc } from './tooltip';
import { ageBands, demoParams } from '../core/demography';
import { STAR_BODY, type Body, type Site } from '../core/types';
import type { Selection } from './three/system3d';

type Tab = '인구' | '출생·사망' | '에너지' | '자원' | '산업' | '식량' | '사회' | '개척상황';
const TABS: Tab[] = ['인구', '출생·사망', '에너지', '자원', '산업', '식량', '사회', '개척상황'];
type ChartTab = Exclude<Tab, '개척상황'>;
type View = '추이' | '흐름' | '연령' | '자급률';

interface Series {
  name: string;
  color: string;
  dashed?: boolean;
  get: (x: Snapshot, prev: Snapshot) => number;
  /** 값이 모두 0이면 숨긴다(예: 영양 부족 사망이 없던 판) */
  optional?: boolean;
}

interface ChartCfg {
  log: boolean;
  fmt: (n: number) => string;
  series: Series[];
  /** 이 그래프가 '1년 전'과 비교해야 하면 true */
  rate?: boolean;
  /** 기준선(예: 자급률 1) */
  refLine?: number;
  /** 선형 눈금의 최소 상한 */
  minHi?: number;
}

const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
const tons = (n: number) => `${fmtKo(n)} t`;

const CHART: Record<ChartTab, ChartCfg> = {
  인구: {
    log: false,
    fmt: fmtInt,
    series: [
      { name: '성인', color: 'var(--c-chart-1)', get: (x) => x.population.adults },
      { name: '아동', color: 'var(--c-chart-2)', get: (x) => x.population.children },
      { name: '노년', color: 'var(--c-chart-3)', get: (x) => x.population.elderly },
      { name: '동면', color: 'var(--c-chart-4)', get: (x) => x.population.dormant },
      { name: '사망(누적)', color: 'var(--c-death)', dashed: true, get: (x) => x.vital.deaths },
      // 0.3.2: 씨앗선으로 떠난 사람(누적). 출항한 판에만 보인다
      { name: '출항(누적)', color: 'var(--c-chart-5)', dashed: true, optional: true, get: (x) => x.vital.departed ?? 0 },
    ],
  },
  '출생·사망': {
    log: false,
    rate: true,
    fmt: (n) => `${fmtInt(n)}/년`,
    series: [
      { name: '인공자궁 출생', color: 'var(--c-chart-2)', get: (x, p) => x.vital.birthsWomb - p.vital.birthsWomb },
      { name: '자연 출생', color: 'var(--c-chart-5)', get: (x, p) => x.vital.birthsNatural - p.vital.birthsNatural },
      { name: '동면 해제', color: 'var(--c-chart-4)', get: (x, p) => x.vital.thawed - p.vital.thawed },
      { name: '사망', color: 'var(--c-death)', get: (x, p) => x.vital.deaths - p.vital.deaths },
      { name: '영양 부족 사망', color: 'var(--c-chart-3)', dashed: true, optional: true, get: (x, p) => (x.vital.deathsFamine ?? 0) - (p.vital.deathsFamine ?? 0) },
      { name: '씨앗선 출항', color: 'var(--c-chart-1)', dashed: true, optional: true, get: (x, p) => (x.vital.departed ?? 0) - (p.vital.departed ?? 0) },
    ],
  },
  에너지: {
    log: true,
    fmt: fmtPower,
    series: [
      { name: '생산', color: 'var(--c-up)', get: (x) => x.energyW },
      { name: '소비', color: 'var(--c-down)', dashed: true, get: (x) => sum(x.energyUse) - (x.energyUse['송전·변환 손실'] ?? 0) },
    ],
  },
  자원: {
    log: true,
    fmt: tons,
    series: [
      { name: '생산(연)', color: 'var(--c-up)', get: (x) => x.productionTpy },
      { name: '소비(연)', color: 'var(--c-down)', dashed: true, get: (x) => sum(x.resourceUse) - (x.resourceUse['비축'] ?? 0) },
    ],
  },
  산업: {
    log: true,
    fmt: tons,
    series: [
      { name: '산업 생산(연)', color: 'var(--c-chart-1)', get: (x) => x.industryOutTpy },
      { name: '설비 규모', color: 'var(--c-chart-3)', dashed: true, get: (x) => x.industryT },
    ],
  },
  식량: {
    log: true,
    fmt: tons,
    series: [
      { name: '생산(연)', color: 'var(--c-up)', get: (x) => x.food?.prodTpy ?? 0 },
      { name: '수요(연)', color: 'var(--c-down)', dashed: true, get: (x) => x.food?.demandTpy ?? 0 },
      { name: '비축', color: 'var(--c-chart-3)', get: (x) => x.food?.stockT ?? 0 },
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

const FLOW_TABS: Tab[] = ['에너지', '자원', '산업'];

const orbitAUOf = (b: Body) => (b.orbitRangeAU ? Math.sqrt(b.orbitRangeAU[0] * b.orbitRangeAU[1]) : (b.orbitAU ?? 1));

/** 식량 탭의 '자급률' 보기 */
const RATIO_CHART: ChartCfg = {
  log: false,
  fmt: (n) => n.toFixed(2),
  refLine: 1,
  minHi: 2,
  series: [{ name: '자급률', color: 'var(--c-chart-1)', get: (x) => Math.min(5, Number.isFinite(x.food?.ratio ?? 0) ? (x.food?.ratio ?? 0) : 5) }],
};

export class StatsPanel {
  readonly el: HTMLElement;
  private tab: Tab = '인구';
  private view: View = '추이';
  private body: HTMLElement;
  private viewBar: HTMLElement;
  private tabButtons = new Map<Tab, HTMLButtonElement>();
  private viewButtons = new Map<View, HTMLButtonElement>();
  private lastDay = 0;
  /** 흐름 그림 오른쪽: 소비 지역(거주지·기지) 또는 용도 */
  private sinkMode: '지역' | '용도' = '지역';
  /** 0.3.3: 보기 단추 줄(통계 화면 위쪽) */
  private subBar: HTMLElement;
  /** 0.3.3: 개척상황 목록. 거점 구성이 바뀔 때만 다시 만들고, 수치는 그 자리에서 바꾼다 */
  private colonyKey = '';
  private colonyEl: HTMLElement | null = null;
  private colonyNums = new Map<string, HTMLElement>();
  /** 0.3.3: 개척상황 목록에서 누른 것을 게임 화면에 알린다 */
  onPick: ((sel: Selection) => void) | null = null;

  constructor(private tl: Timeline) {
    const bar = h('div', { class: 'tabs', role: 'tablist' });
    for (const t of TABS) {
      const b = h('button', { class: 'tab', role: 'tab', onclick: () => this.select(t) }, t);
      this.tabButtons.set(t, b);
      bar.append(b);
    }
    this.viewBar = h('div', { class: 'view-toggle' });
    for (const v of ['추이', '흐름', '연령', '자급률'] as View[]) {
      const b = h('button', { class: 'btn small', onclick: () => this.setView(v) }, v);
      this.viewButtons.set(v, b);
      this.viewBar.append(b);
    }
    this.subBar = h('div', { class: 'stats-sub' }, this.viewBar);
    this.body = h('div', { class: 'stats-body' });
    this.el = h('section', { class: 'panel stats-panel', 'aria-label': '통계' }, bar, this.subBar, this.body);
    this.select('인구');
    this.setView('추이');
  }

  /** 0.2: 실시간 플레이에서 구간이 붙을 때마다 타임라인을 바꾼다 */
  setTimeline(tl: Timeline): void {
    this.tl = tl;
  }

  select(t: Tab): void {
    this.tab = t;
    this.tabButtons.forEach((b, k) => b.setAttribute('aria-selected', String(k === t)));
    this.viewBar.hidden = !FLOW_TABS.includes(t) && t !== '인구' && t !== '식량';
    this.subBar.hidden = this.viewBar.hidden;
    this.colonyKey = '';
    // 탭마다 보이는 보기 단추: 에너지·자원·산업은 추이/흐름, 인구는 추이/연령, 식량은 추이/자급률
    this.viewButtons.get('흐름')!.hidden = !FLOW_TABS.includes(t);
    this.viewButtons.get('연령')!.hidden = t !== '인구';
    this.viewButtons.get('자급률')!.hidden = t !== '식량';
    if ((this.view === '흐름' && !FLOW_TABS.includes(t)) || (t !== '인구' && this.view === '연령') || (t !== '식량' && this.view === '자급률')) this.view = '추이';
    this.viewButtons.forEach((b, k) => b.setAttribute('aria-pressed', String(k === this.view)));
    this.update(this.lastDay);
  }

  setView(v: View): void {
    this.view = v;
    this.viewButtons.forEach((b, k) => b.setAttribute('aria-pressed', String(k === v)));
    this.update(this.lastDay);
  }

  update(day: number): void {
    this.lastDay = day;
    if (this.tab === '개척상황') {
      this.colony(day);
      return;
    }
    clear(this.body);
    if (FLOW_TABS.includes(this.tab) && this.view === '흐름') {
      this.body.append(this.flow(this.tl.at(day)));
      return;
    }
    if (this.tab === '인구' && this.view === '연령') {
      this.body.append(this.ages(day));
      return;
    }
    if (this.tab === '식량' && !this.tl.at(day).food) {
      this.body.append(h('p', { class: 'muted small stats-empty' }, '이 기록에는 식량 기록이 없다. 식량 자급률은 0.3부터 새로 시작한 판에서 계산한다.'));
      return;
    }
    const base = this.tab === '식량' && this.view === '자급률' ? RATIO_CHART : CHART[this.tab as ChartTab];
    const data = this.tl.series(day, 160);
    const cfg: ChartCfg = { ...base, series: base.series.filter((se) => !se.optional || data.some((d, i) => i > 0 && se.get(d, data[i - 1]) > 0)) };
    const prevOf = (d: Snapshot) => this.tl.at(Math.max(0, d.day - DAYS_PER_YEAR));
    const prevs = cfg.rate ? data.map(prevOf) : data;
    const now = data[data.length - 1];
    const nowPrev = prevs[prevs.length - 1];

    const legend = h('div', { class: 'legend' });
    for (const se of cfg.series) {
      legend.append(
        h('span', { class: 'legend-item' }, h('i', { style: `--lc:${se.color};background:${se.color}`, class: se.dashed ? 'dashed' : '' }), `${se.name} `, h('b', {}, cfg.fmt(se.get(now, nowPrev)))),
      );
    }
    this.body.append(legend, this.chart(data, prevs, cfg));
  }

  /** 0.3.3: 개척상황 — 항성 → 행성(궤도 순) → 위성·큰 소행성, 그 아래에 거점·구조물 */
  private colony(day: number): void {
    const rec = this.tl.rec;
    const snap = this.tl.at(day);
    const sites = snap.sites;
    const key = sites.map((x) => `${x.id}:${x.kind}:${x.body}:${x.feature ?? ''}:${x.name}`).join('|');
    if (key !== this.colonyKey || !this.colonyEl || !this.body.contains(this.colonyEl)) {
      this.colonyKey = key;
      this.colonyNums.clear();
      clear(this.body);
      this.colonyEl = this.colonyList(rec.system.bodies, rec.system.star.name, rec.system.star.type, sites);
      this.body.append(this.colonyEl);
    }
    for (const st of sites) {
      const el = this.colonyNums.get(st.id);
      if (el) el.textContent = siteNums(st);
    }
  }

  private colonyList(bodies: Body[], starName: string, starType: string, sites: Site[]): HTMLElement {
    const list = h('div', { class: 'colony-list' });
    const used = new Set<string>();
    const pick = (sel: Selection) => this.onPick?.(sel);
    const bodyRow = (name: string, type: string, sel: Selection, depth: number, count: number) => {
      const b = h('button', { class: `colony-row body d${depth}`, title: `${name} 정보 보기` },
        h('span', { class: 'c-name' }, name), h('span', { class: 'c-type' }, type), h('span', { class: 'c-count' }, count ? `거점 ${count}` : ''));
      b.addEventListener('click', () => pick(sel));
      list.append(b);
    };
    const siteRows = (ss: Site[], depth: number) => {
      for (const st of ss) {
        used.add(st.id);
        const nums = h('span', { class: 'c-nums' }, siteNums(st));
        this.colonyNums.set(st.id, nums);
        const b = h('button', { class: `colony-row site d${depth}`, title: `${st.name} 정보 보기` },
          h('span', { class: 'c-name' }, `${st.name}`), h('span', { class: 'c-type' }, `${st.kind}${st.orbital ? ' · 궤도' : ''}`), nums);
        b.addEventListener('click', () => pick({ type: 'site', id: st.id }));
        list.append(b);
      }
    };
    const on = (bid: string, f?: (x: Site) => boolean) => sites.filter((x) => x.body === bid && (!f || f(x)));
    // 항성
    const starSites = on(STAR_BODY);
    bodyRow(starName, `항성 · ${starType}`, { type: 'star' }, 0, starSites.length);
    siteRows(starSites, 1);
    // 행성·소행성대(궤도 순), 위성과 큰 소행성은 그 아래
    const line = bodies.filter((b) => b.kind !== '위성').sort((a, b) => orbitAUOf(a) - orbitAUOf(b));
    for (const b of line) {
      const moons = bodies.filter((m) => m.parent === b.id);
      const feats = b.features ?? [];
      const own = on(b.id, (x) => !x.feature || !feats.some((f) => f.id === x.feature));
      const total = own.length + moons.reduce((a, m) => a + on(m.id).length, 0) + feats.reduce((a, f) => a + on(b.id, (x) => x.feature === f.id).length, 0);
      bodyRow(b.name, b.typeLabel || b.kind, { type: 'body', id: b.id }, 0, total);
      siteRows(own, 1);
      for (const f of feats) {
        const fs = on(b.id, (x) => x.feature === f.id);
        bodyRow(f.name, f.kind, { type: 'feature', body: b.id, id: f.id }, 1, fs.length);
        siteRows(fs, 2);
      }
      for (const m of moons) {
        const ms = on(m.id);
        bodyRow(m.name, m.typeLabel || '위성', { type: 'moon', id: m.id }, 1, ms.length);
        siteRows(ms, 2);
      }
    }
    // 어느 천체에도 붙지 않은 거점(기록의 천체 id가 틀린 경우)
    const rest = sites.filter((x) => !used.has(x.id));
    if (rest.length) {
      list.append(h('div', { class: 'colony-row head d0' }, h('span', { class: 'c-name muted' }, '위치를 알 수 없는 거점')));
      siteRows(rest, 1);
    }
    return list;
  }

  private chart(data: Snapshot[], prevs: Snapshot[], cfg: ChartCfg): SVGSVGElement {
    // 그릴 자리 크기에 맞춘다(펼친 통계 바에서 글자가 늘어나지 않게)
    const W = Math.max(320, Math.round(this.body.clientWidth - 20) || 420);
    const H = Math.max(150, Math.round(this.body.clientHeight - 44) || 170);
    const L = 50;
    const R = 8;
    const T = 8;
    const B = 22;
    const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart' });
    const x1 = Math.max(data[data.length - 1].day, 1);
    const vals = cfg.series.map((se) => data.map((d, i) => Math.max(0, se.get(d, prevs[i]))));
    let lo = Infinity;
    let hi = -Infinity;
    for (const arr of vals)
      for (const v of arr) {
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
      hi = Math.max(hi * 1.1, cfg.minHi ?? (this.tab === '사회' ? 1 : 10));
      // 기준선이 있는 그래프(자급률)는 눈금이 0.5 단위가 되게 2의 배수로 올린다
      if (cfg.refLine !== undefined) hi = Math.ceil(hi / 2) * 2;
    } else {
      lo = Math.pow(10, Math.floor(Math.log10(lo)));
      hi = Math.pow(10, Math.ceil(Math.log10(hi * 1.01)));
    }
    const fx = (v: number) => L + (v / x1) * (W - L - R);
    const fy = (v: number) => {
      const f = cfg.log ? (Math.log10(Math.max(v, lo)) - Math.log10(lo)) / (Math.log10(hi) - Math.log10(lo)) : (v - lo) / (hi - lo);
      return H - B - f * (H - T - B);
    };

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
        s('text', { x: L - 4, y: fy(t) + 3, class: 'tick', 'text-anchor': 'end' }, cfg.fmt(t).replace('/년', '')),
      );
    }
    const yrs = x1 / DAYS_PER_YEAR;
    const ystep = yrs > 40 ? 10 : yrs > 15 ? 5 : yrs > 4 ? 1 : 0.5;
    for (let y = 0; y <= yrs + 1e-9; y += ystep) {
      svg.append(s('text', { x: fx(y * DAYS_PER_YEAR), y: H - 6, class: 'tick', 'text-anchor': 'middle' }, `${y}년`));
    }
    if (cfg.refLine !== undefined && cfg.refLine >= lo && cfg.refLine <= hi) {
      svg.append(s('line', { x1: L, x2: W - R, y1: fy(cfg.refLine), y2: fy(cfg.refLine), class: 'ref-line' }));
    }
    cfg.series.forEach((se, k) => {
      const pts = data.map((d, i) => `${fx(d.day).toFixed(1)},${fy(vals[k][i]).toFixed(1)}`).join(' ');
      svg.append(
        s('polyline', {
          points: pts,
          fill: 'none',
          stroke: se.color,
          'stroke-width': 2,
          'stroke-dasharray': se.dashed ? '5 4' : undefined,
          'vector-effect': 'non-scaling-stroke',
        }),
      );
    });
    return svg;
  }

  /** 연령 구조: 연령대별 인원(가로 막대)과 아동·성인·노년 비율. 출생 연도별 계산으로 구한다. */
  private ages(day: number): HTMLElement {
    const rec = this.tl.rec;
    const snap = this.tl.at(day);
    const p = snap.population;
    const bands = ageBands(rec, day, p);
    const awake = p.adults + p.children + p.elderly;
    const pct = (n: number) => (awake > 0 ? (n / awake) * 100 : 0);
    const color = { children: 'var(--c-chart-2)', adults: 'var(--c-chart-1)', elderly: 'var(--c-chart-3)' } as const;
    const max = Math.max(1, ...bands.map((b) => b.n));
    const dp = demoParams(rec);
    const legend = h('div', { class: 'legend' },
      h('span', { class: 'legend-item' }, h('i', { style: `background:${color.children}` }), `아동 `, h('b', {}, `${pct(p.children).toFixed(0)}%`)),
      h('span', { class: 'legend-item' }, h('i', { style: `background:${color.adults}` }), `성인 `, h('b', {}, `${pct(p.adults).toFixed(0)}%`)),
      h('span', { class: 'legend-item' }, h('i', { style: `background:${color.elderly}` }), `노년 `, h('b', {}, `${pct(p.elderly).toFixed(0)}%`)),
      h('span', { class: 'legend-item muted' }, `깨어 있는 ${fmtInt(awake)}명${p.dormant ? ` · 동면 ${fmtInt(p.dormant)}명` : ''}`));
    const rows = h('div', { class: 'age-rows' });
    for (const b of [...bands].reverse()) {
      const row = h('div', { class: 'age-row' },
        h('span', { class: 'age-label' }, b.label),
        h('span', { class: 'age-track' }, h('i', { style: `width:${((b.n / max) * 100).toFixed(1)}%;background:${color[b.group]}` })),
        h('span', { class: 'age-val' }, `${fmtInt(Math.round(b.n))}명 · ${pct(b.n).toFixed(1)}%`));
      attachTip(row, () => `<b>${esc(b.label)}</b> ${fmtInt(Math.round(b.n))}명 (${pct(b.n).toFixed(1)}%)`);
      rows.append(row);
    }
    const tm = dp.thawMix;
    const thawNote = tm
      ? `첫 각성 인원은 성인, 이후 해동자는 ${Math.round(tm.childShare * 100)}%가 ${tm.childAge[0]}~${tm.childAge[1] - 1}세 아동이고 성인은 ${tm.adultAge[0]}~${tm.adultAge[1]}세(주로 ${tm.coreAge[0]}~${tm.coreAge[1]}세)로 본다`
      : `해동자는 깨어날 때 ${dp.thawAge[0]}~${dp.thawAge[1]}세로 본다`;
    const note = h('div', { class: 'age-note muted' }, `아동 ${dp.adultAge}세 미만 · 노년 ${dp.elderlyAge}세 이상 · ${thawNote}`);
    return h('div', { class: 'age-wrap' }, legend, rows, note);
  }

  /** 생키 다이어그램: 생산처(거주지) → 합계 → 소비 지역(거주지·기지) 또는 용도 */
  private flow(snap: Snapshot): HTMLElement {
    const byUse = this.sinkMode === '용도';
    let left: [string, number][];
    let right: [string, number][];
    let fmt: (n: number) => string;
    let title: string;
    if (this.tab === '에너지') {
      left = snap.sites.map((x) => [x.name, x.energyProdW]);
      right = byUse ? Object.entries(snap.energyUse) : withRest(snap.sites.map((x) => [x.name, x.energyUseW]), snap.energyW, '송전·변환 손실');
      fmt = fmtPower;
      title = `에너지 ${fmtPower(snap.energyW)}`;
    } else if (this.tab === '자원') {
      left = snap.sites.map((x) => [x.name, x.resProdTpy]);
      right = byUse ? Object.entries(snap.resourceUse) : withRest(snap.sites.map((x) => [x.name, x.resUseTpy]), snap.productionTpy, '비축');
      fmt = tons;
      title = `자원 ${tons(snap.productionTpy)}/년`;
    } else {
      left = snap.sites.map((x) => [x.name, x.indOutTpy]);
      right = byUse ? Object.entries(snap.industryUse) : withRest(snap.sites.map((x) => [x.name, x.indUseTpy]), snap.industryOutTpy, '비축');
      fmt = tons;
      title = `산업 ${tons(snap.industryOutTpy)}/년`;
    }
    const mode = h('span', { class: 'sink-toggle' }, '소비 쪽: ');
    for (const m of ['지역', '용도'] as const) {
      const b = h('button', { class: 'btn small', 'aria-pressed': String(this.sinkMode === m) }, m);
      b.addEventListener('click', () => {
        this.sinkMode = m;
        this.update(this.lastDay);
      });
      mode.append(b);
    }
    const wrap = h('div', { class: 'sankey-wrap' });
    wrap.append(
      h('div', { class: 'legend sankey-head' }, h('span', {}, `생산처 → ${title} → ${byUse ? '용도' : '소비처'}`), mode),
      sankey(group(left), group(right), fmt),
    );
    return wrap;
  }
}

/** 소비처 합이 생산보다 적으면 남는 몫을 따로 적는다(손실·비축) */
function withRest(items: [string, number][], total: number, restName: string): [string, number][] {
  const used = items.reduce((a, [, v]) => a + v, 0);
  return total - used > total * 0.001 ? [...items, [restName, total - used]] : items;
}

/** 작은 항목(3% 미만)은 '기타'로 묶는다 */
function group(items: [string, number][], maxItems = 7): [string, number][] {
  const pos = items.filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const tot = pos.reduce((a, [, v]) => a + v, 0);
  const out: [string, number][] = [];
  let rest = 0;
  for (const [k, v] of pos) {
    if (out.length < maxItems && v / tot >= 0.03) out.push([k, v]);
    else rest += v;
  }
  if (rest > 0) out.push(['기타', rest]);
  return out;
}

const PALETTE = ['#7fb8ff', '#f39ac0', '#ffd86b', '#8fd9a8', '#c9a46b', '#d6a2ff', '#9fd3e6', '#ffb36b', '#8a9bb5'];

function sankey(left: [string, number][], right: [string, number][], fmt: (n: number) => string): SVGSVGElement {
  const W = 420;
  const H = 180;
  const T = 6;
  const B = 6;
  const GAP = 4;
  const NW = 8;
  const xL = 112;
  const xM = 206;
  const xR = 300;
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'sankey' });
  const totL = left.reduce((a, [, v]) => a + v, 0);
  const totR = right.reduce((a, [, v]) => a + v, 0);
  const tot = Math.max(totL, totR, 1e-9);
  const avail = (n: number) => H - T - B - GAP * Math.max(0, n - 1);
  const scale = Math.min(avail(left.length), avail(right.length)) / tot;

  const layout = (items: [string, number][]) => {
    let y = T;
    const out = items.map(([name, v]) => {
      const hgt = Math.max(1.5, v * scale);
      const r = { name, v, y, h: hgt };
      y += hgt + GAP;
      return r;
    });
    // 세로 가운데 정렬
    const used = y - GAP - T;
    const shift = (H - T - B - used) / 2;
    out.forEach((r) => (r.y += shift));
    return out;
  };
  const L = layout(left);
  const R = layout(right);
  const midH = tot * scale;
  const midY = (H - midH) / 2;

  const band = (x0: number, y0: number, h0: number, x1: number, y1: number, color: string, tip: string) => {
    const c = (x0 + x1) / 2;
    const d = `M${x0} ${y0} C ${c} ${y0}, ${c} ${y1}, ${x1} ${y1} L ${x1} ${y1 + h0} C ${c} ${y1 + h0}, ${c} ${y0 + h0}, ${x0} ${y0 + h0} Z`;
    const p = s('path', { d, fill: color, class: 'sankey-band' });
    attachTip(p, () => tip);
    svg.append(p);
  };

  // 왼쪽 → 가운데
  let my = midY;
  L.forEach((n, i) => {
    const col = PALETTE[i % PALETTE.length];
    band(xL + NW, n.y, n.h, xM, my, col, `<b>${esc(n.name)}</b><br>${fmt(n.v)} (${((n.v / totL) * 100).toFixed(1)}%)`);
    my += n.h;
  });
  // 가운데 → 오른쪽
  my = midY;
  R.forEach((n, i) => {
    const col = PALETTE[(i + 3) % PALETTE.length];
    band(xM + NW, my, n.h, xR, n.y, col, `<b>${esc(n.name)}</b><br>${fmt(n.v)} (${((n.v / totR) * 100).toFixed(1)}%)`);
    my += n.h;
  });
  // 노드
  L.forEach((n) => {
    svg.append(
      s('rect', { x: xL, y: n.y, width: NW, height: n.h, class: 'sankey-node' }),
      s('text', { x: xL - 4, y: n.y + n.h / 2 + 3.5, 'text-anchor': 'end', class: 'sankey-label' }, `${n.name} ${fmt(n.v)}`),
    );
  });
  svg.append(s('rect', { x: xM, y: midY, width: NW, height: midH, class: 'sankey-node mid' }));
  R.forEach((n) => {
    svg.append(
      s('rect', { x: xR, y: n.y, width: NW, height: n.h, class: 'sankey-node' }),
      s('text', { x: xR + NW + 4, y: n.y + n.h / 2 + 3.5, class: 'sankey-label' }, `${n.name} ${fmt(n.v)}`),
    );
  });
  return svg;
}

/** 0.3.3: 개척상황 목록의 거점 수치(인원 · 전력) */
function siteNums(st: Site): string {
  const parts: string[] = [];
  if (st.population > 0) parts.push(`${fmtInt(st.population)}명`);
  if (st.energyProdW > 0) parts.push(fmtPower(st.energyProdW));
  if (!parts.length && st.drones > 0) parts.push(`드론 ${fmtKo(st.drones)}`);
  return parts.join(' · ');
}
