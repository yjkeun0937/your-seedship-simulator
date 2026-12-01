// 가운데 줄: 항성계를 일직선 위에 그린다. 확대·축소와 이동이 된다.
//
// 보기 단계(확대 배율에 따라 저절로 바뀐다)
//   개관: 천체, 이름·종류, 표면 시설 수(집 모양), 위성·궤도 시설을 작게 나란히, 천체 사이 흐름. 수치는 마우스를 올릴 때만.
//   천체: 개관 + 천체별 수치(인원·드론, 에너지·자원·산업 생산▲/소비▼)와 기지 배지.
//   상세: 천체마다 표면 시설·위성·위성 시설·궤도 시설을 노드로 나란히 펼치고, 노드마다 수치 카드와 노드 사이 흐름.
//
// 조작: 휠(확대·축소), 끌기(이동), 두 손가락(확대·축소), 천체 두 번 누르기(그 천체 상세), 버튼(−, +, 전체), 키(+, -, 0).
// 에너지·자원 흐름은 거주지별 생산과 소비의 차이로 계산한 '추정'이다(core/flows).

import type { Body, PlayRecord, Site } from '../core/types';
import type { Snapshot } from '../core/timeline';
import { aggregateByBody, deriveFlows, lineBodyId, type DerivedFlow } from '../core/flows';
import { clear, fmtInt, fmtKo, fmtPower, fmtTons, h, s } from './dom';
import { FLOW_COLOR, SITE_ICON, STAT_COLOR, STAT_ICON, starColor, type StatKey } from './icons';
import { attachTip, esc } from './tooltip';

const AU_MIN = 0.18;
const AU_MAX = 9;
const BASE_SPAN = 1000; // 로그 거리 축의 기본 폭(월드 단위)
const MIN_GAP = 190; // 천체 사이 최소 간격(월드 단위)
const TIER1 = 1.6; // 이 배율부터 '천체' 단계
const TIER2 = 4.5; // 이 배율부터 '상세' 단계
const MAX_Z = 16;
const NODE_SP = 178; // 상세 단계 노드 간격(px)
const CLUSTER_PAD = 200; // 상세 단계에서 천체 중심 → 첫 노드(px)
const HOUSE = 'M4 20V10l8-6 8 6v10H4z M10 20v-6h4v6';

type Tier = 0 | 1 | 2;
const TIER_NAME = ['개관', '천체', '상세'];

function bodyRadius(b: Body, tier: Tier): number {
  const big = tier === 2 ? 1.6 : 1;
  switch (b.kind) {
    case '가스 행성':
      return 20 * big;
    case '얼음 행성':
      return 16 * big;
    case '행성':
      return 11 * big;
    default:
      return 8 * big;
  }
}

function bodyFill(b: Body): string {
  if (b.habitable) return 'url(#g-ocean)';
  switch (b.kind) {
    case '가스 행성':
      return 'url(#g-gas)';
    case '얼음 행성':
      return 'url(#g-ice)';
    case '위성':
      return '#9a9690';
    default:
      return '#a89c8e';
  }
}

function svgIcon(k: StatKey, x: number, y: number, size = 13): SVGPathElement {
  return s('path', { d: STAT_ICON[k], transform: `translate(${x},${y}) scale(${size / 24})`, class: 'svg-icon', stroke: STAT_COLOR[k] });
}

function pathIcon(d: string, x: number, y: number, size: number, cls: string): SVGPathElement {
  return s('path', { d, transform: `translate(${x},${y}) scale(${size / 24})`, class: cls });
}

export interface SiteTotals {
  population: number;
  drones: number;
  energyProdW: number;
  energyUseW: number;
  resProdTpy: number;
  resUseTpy: number;
  indOutTpy: number;
  indUseTpy: number;
  industryT: number;
}

export function sumSites(sites: Site[]): SiteTotals {
  const t: SiteTotals = { population: 0, drones: 0, energyProdW: 0, energyUseW: 0, resProdTpy: 0, resUseTpy: 0, indOutTpy: 0, indUseTpy: 0, industryT: 0 };
  for (const x of sites) for (const k of Object.keys(t) as (keyof SiteTotals)[]) t[k] += x[k] ?? 0;
  return t;
}

export function siteDetailHtml(rec: PlayRecord, site: Site): string {
  const body = rec.system.bodies.find((b) => b.id === site.body);
  return `<b>${esc(site.name)}</b> · ${esc(site.kind)}${site.orbital ? ' (궤도)' : ''}<br>위치: ${esc(body?.name ?? (site.body === 'star' ? `${rec.system.star.name} 둘레` : site.body))}
  <table class="tip-table">
    <tr><td>인원</td><td>${site.population > 0 ? fmtInt(site.population) + '명' : '없음'}</td></tr>
    <tr><td>드론</td><td>${fmtKo(site.drones)}기</td></tr>
    <tr><td>에너지</td><td><span class="up">▲ ${fmtPower(site.energyProdW)}</span> <span class="down">▼ ${fmtPower(site.energyUseW)}</span></td></tr>
    <tr><td>자원</td><td><span class="up">▲ ${fmtTons(site.resProdTpy)}</span> <span class="down">▼ ${fmtTons(site.resUseTpy)}</span> /년</td></tr>
    <tr><td>산업</td><td><span class="up">▲ ${fmtTons(site.indOutTpy)}</span> <span class="down">▼ ${fmtTons(site.indUseTpy)}</span> /년</td></tr>
    <tr><td>산업 설비</td><td>${fmtTons(site.industryT)}</td></tr>
  </table>${site.note ? `<div class="tip-desc">${esc(site.note)}</div>` : ''}`;
}

interface Pt {
  x: number;
  y: number;
  r: number;
}

/** 천체 하나에 딸린 것: 표면 시설, 위성(과 그 시설), 궤도 시설 */
interface ClusterItem {
  type: 'surface' | 'moon' | 'moonSite' | 'orbital';
  site?: Site;
  moon?: Body;
  group: string;
}

export class SystemView {
  readonly el: HTMLDivElement;
  private svg: SVGSVGElement;
  private tierLabel: HTMLSpanElement;
  private snap: Snapshot | null = null;
  private lineBodies: Body[];
  private worldX = new Map<string, number>();
  private worldMin = 0;
  private worldMax = 0;
  private W = 1200;
  private H = 400;
  private k0 = 1;
  private k = 1;
  private cx = 0;
  private oy = 0;
  private fitted = false;
  private renderQueued = false;
  private lastRender = 0;
  private ro: ResizeObserver;
  private onKey = (e: KeyboardEvent) => {
    if (document.querySelector('.modal-back')) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    if (e.key === '=' || e.key === '+') this.zoomBy(1.4);
    else if (e.key === '-' || e.key === '_') this.zoomBy(1 / 1.4);
    else if (e.key === '0') this.fit();
  };

  constructor(private rec: PlayRecord) {
    this.svg = s('svg', { class: 'system-view', role: 'img', 'aria-label': '항성계' });
    this.tierLabel = h('span', { class: 'zoom-tier' });
    const btn = (label: string, title: string, fn: () => void) => {
      const b = h('button', { class: 'btn small', title, 'aria-label': title }, label);
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        fn();
      });
      return b;
    };
    const controls = h('div', { class: 'zoom-controls' },
      btn('−', '축소 (-)', () => this.zoomBy(1 / 1.5)),
      btn('+', '확대 (+)', () => this.zoomBy(1.5)),
      btn('전체', '전체 보기 (0)', () => this.fit()),
      this.tierLabel);
    this.el = h('div', { class: 'system-wrap' }, this.svg, controls);

    this.lineBodies = rec.system.bodies.filter((b) => b.kind !== '위성').sort((a, b) => orbit(a) - orbit(b));
    this.layoutWorld();
    this.bindInput();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this.el);
    document.addEventListener('keydown', this.onKey);
  }

  destroy(): void {
    window.clearTimeout(this.trailing);
    this.ro.disconnect();
    document.removeEventListener('keydown', this.onKey);
  }

  // ---------------------------------------------------------------- 월드 배치
  /** 로그 거리를 기본으로 하되, 상세 단계에서 각 천체의 노드가 다음 천체와 겹치지 않을 만큼 간격을 둔다. */
  private layoutWorld(): void {
    const states = [this.rec.initialState, ...this.rec.segments.map((x) => x.endState)];
    let prev = 0; // 항성
    let prevNeed = MIN_GAP;
    for (const b of this.lineBodies) {
      const logx = 130 + (Math.log(orbit(b) / AU_MIN) / Math.log(AU_MAX / AU_MIN)) * BASE_SPAN;
      const x = Math.max(logx, prev + prevNeed);
      this.worldX.set(b.id, x);
      prev = x;
      let n = 0;
      for (const st of states) n = Math.max(n, this.clusterItems(b, st.sites).length);
      prevNeed = Math.max(MIN_GAP, (CLUSTER_PAD + n * NODE_SP + 120) / TIER2);
    }
    this.worldMin = -60;
    this.worldMax = prev + 90;
  }

  private resize(): void {
    const r = this.el.getBoundingClientRect();
    if (r.width < 10 || r.height < 10) return;
    this.W = r.width;
    this.H = r.height;
    this.svg.setAttribute('viewBox', `0 0 ${this.W} ${this.H}`);
    const k0 = (this.W - 60) / (this.worldMax - this.worldMin);
    if (!this.fitted) {
      this.k0 = k0;
      this.fitted = true;
      this.fit();
    } else {
      const z = this.k / this.k0;
      this.k0 = k0;
      this.k = k0 * z;
      this.render();
    }
  }

  fit(): void {
    this.k = this.k0;
    this.cx = (this.worldMin + this.worldMax) / 2;
    this.oy = 0;
    this.render();
  }

  zoomBy(f: number, atX = this.W / 2): void {
    const wx = this.cx + (atX - this.W / 2) / this.k;
    this.k = Math.max(this.k0 * 0.8, Math.min(this.k0 * MAX_Z, this.k * f));
    this.cx = wx - (atX - this.W / 2) / this.k;
    if (this.tier() < 2) this.oy = 0;
    this.clampCam();
    this.render();
  }

  focusBody(id: string): void {
    const x = this.worldX.get(id);
    if (x === undefined) return;
    this.k = this.k0 * (TIER2 + 0.6);
    // 천체와 그 오른쪽 노드가 화면에 들어오도록 조금 오른쪽을 가운데로
    this.cx = x + (this.W * 0.34) / this.k;
    this.oy = 0;
    this.clampCam();
    this.render();
  }

  private clampCam(): void {
    this.cx = Math.max(this.worldMin, Math.min(this.worldMax, this.cx));
    this.oy = Math.max(-600, Math.min(120, this.oy));
  }

  private tier(): Tier {
    const z = this.k / this.k0;
    return z >= TIER2 ? 2 : z >= TIER1 ? 1 : 0;
  }

  private sx(wx: number): number {
    return (wx - this.cx) * this.k + this.W / 2;
  }

  private bindInput(): void {
    const el = this.svg;
    el.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const r = el.getBoundingClientRect();
        this.zoomBy(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left);
      },
      { passive: false },
    );
    const pts = new Map<number, { x: number; y: number }>();
    let moved = 0;
    let pinchD = 0;
    el.addEventListener('pointerdown', (e) => {
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      moved = 0;
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        pinchD = Math.hypot(a.x - b.x, a.y - b.y);
      }
    });
    el.addEventListener('pointermove', (e) => {
      const p = pts.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
      if (pts.size === 1) {
        moved += Math.abs(dx) + Math.abs(dy);
        if (moved > 4) {
          if (!el.hasPointerCapture(e.pointerId)) el.setPointerCapture(e.pointerId);
          el.classList.add('dragging');
          this.cx -= dx / this.k;
          if (this.tier() === 2) this.oy += dy;
          this.clampCam();
          this.render();
        }
      } else if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinchD > 0) {
          const r = el.getBoundingClientRect();
          this.zoomBy(d / pinchD, (a.x + b.x) / 2 - r.left);
        }
        pinchD = d;
        moved = 99;
      }
    });
    const end = (e: PointerEvent) => {
      pts.delete(e.pointerId);
      el.classList.remove('dragging');
      if (pts.size < 2) pinchD = 0;
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    // 끌기 끝의 click이 말풍선을 고정하지 않게 막는다
    el.addEventListener(
      'click',
      (e) => {
        if (moved > 4) {
          e.stopPropagation();
          e.preventDefault();
        }
      },
      true,
    );
    el.addEventListener('dblclick', (e) => {
      const t = (e.target as Element).closest('[data-body]');
      if (t) this.focusBody(t.getAttribute('data-body')!);
    });
  }

  // ---------------------------------------------------------------- 갱신
  private trailing = 0;
  update(snap: Snapshot): void {
    this.snap = snap;
    // 재생 중에는 0.15초마다 다시 그린다. 건너뛴 갱신은 끝에 한 번 더 그려 멈춘 화면이 늦지 않게 한다.
    const wait = 150 - (performance.now() - this.lastRender);
    if (wait <= 0) this.render();
    else if (!this.trailing) {
      this.trailing = window.setTimeout(() => {
        this.trailing = 0;
        this.render();
      }, wait + 5);
    }
  }

  private render(): void {
    if (this.renderQueued) return;
    this.renderQueued = true;
    requestAnimationFrame(() => {
      this.renderQueued = false;
      this.lastRender = performance.now();
      this.draw();
    });
  }

  private clusterItems(b: Body, sites: Site[]): ClusterItem[] {
    const items: ClusterItem[] = [];
    for (const st of sites) if (st.body === b.id && !st.orbital) items.push({ type: 'surface', site: st, group: `${b.name} 표면` });
    for (const m of this.rec.system.bodies.filter((x) => x.parent === b.id)) {
      items.push({ type: 'moon', moon: m, group: m.name });
      for (const st of sites) if (st.body === m.id) items.push({ type: 'moonSite', site: st, moon: m, group: m.name });
    }
    for (const st of sites) if (st.body === b.id && st.orbital) items.push({ type: 'orbital', site: st, group: `${b.name} 궤도` });
    return items;
  }

  private draw(): void {
    const snap = this.snap;
    clear(this.svg);
    this.svg.append(this.defs());
    const tier = this.tier();
    this.tierLabel.textContent = `보기: ${TIER_NAME[tier]} · ×${(this.k / this.k0).toFixed(1)}`;
    this.el.dataset.tier = String(tier);
    const lineY = (tier === 2 ? Math.max(170, this.H * 0.4) : this.H * 0.4) + this.oy;
    const flowLayer = s('g', { class: 'flows' });
    const bodyLayer = s('g', { class: 'bodies' });

    // 기준선과 항성
    const starX = this.sx(0);
    const starR = 16 * Math.min(1.8, Math.sqrt(this.k / this.k0));
    this.svg.append(
      s('line', { x1: Math.max(0, starX), y1: lineY, x2: this.W, y2: lineY, class: 'axis-line' }),
      s('circle', { cx: starX, cy: lineY, r: starR * 2.8, fill: 'url(#g-star)' }),
      s('circle', { cx: starX, cy: lineY, r: starR, fill: starColor(this.rec.system.star.type) }),
      s('text', { x: starX, y: lineY + starR + 26, class: 'body-name', 'text-anchor': 'middle' }, this.rec.system.star.name),
      s('text', { x: starX, y: lineY + starR + 41, class: 'body-type', 'text-anchor': 'middle' }, `${this.rec.system.star.type} 항성`),
    );
    const starHit = s('circle', { cx: starX, cy: lineY, r: starR + 10, class: 'hit' });
    attachTip(starHit, () => {
      const st = this.rec.system.star;
      return `<b>${esc(st.name)}</b> · ${esc(st.type)}<br>질량 ${st.massSun} M☉ · 광도 ${st.lumSun} L☉<div class="tip-desc">${esc(st.desc)}</div>`;
    });
    this.svg.append(starHit, flowLayer, bodyLayer);

    if (!snap) return;
    const sites = snap.sites;
    const nodePos = new Map<string, Pt>(); // 상세 단계: 거주지 id → 노드 위치
    const bodyPos = new Map<string, Pt>(); // 선 위 천체 위치

    // 화면에서 천체 사이 가장 좁은 간격(좁으면 종류 글씨를 숨긴다)
    const xs = [0, ...this.lineBodies.map((b) => this.worldX.get(b.id)!)].map((w) => this.sx(w));
    let minGap = Infinity;
    for (let i = 1; i < xs.length; i++) minGap = Math.min(minGap, xs[i] - xs[i - 1]);
    for (const b of this.lineBodies) {
      const x = this.sx(this.worldX.get(b.id)!);
      const r = bodyRadius(b, tier);
      bodyPos.set(b.id, { x, y: lineY, r });
      const items = this.clusterItems(b, sites);
      const own = sites.filter((st) => lineBodyId(this.rec, st.body) === b.id);
      const settled = own.length > 0;
      if (tier === 2) {
        items.forEach((it, i) => {
          if (it.site) nodePos.set(it.site.id, { x: x + CLUSTER_PAD + i * NODE_SP, y: lineY, r: 12 });
        });
      }
      // 화면 밖이면 위치만 계산하고 그리지 않는다
      const right = tier === 2 ? x + CLUSTER_PAD + items.length * NODE_SP + 80 : x + 220;
      if (right < -80 || x - 220 > this.W + 80) continue;

      const g = s('g', { class: `body${settled ? '' : ' unsettled'}`, 'data-body': b.id });
      this.drawBody(g, b, x, lineY, r, tier);
      if (tier < 2) {
        // 표면 시설 수(집 모양)
        const surface = items.filter((it) => it.type === 'surface');
        if (surface.length) {
          const half = b.kind === '소행성대' ? (60 * Math.min(1.8, Math.sqrt(this.k / this.k0))) / 2 : r;
          const hx = x - half - 32;
          const house = s('g', { class: 'house-count' });
          house.append(pathIcon(HOUSE, hx, lineY - 7, 14, 'house-icon'), s('text', { x: hx + 16, y: lineY + 5 }, String(surface.length)));
          attachTip(house, () => `<b>${esc(b.name)} 표면 시설 ${surface.length}곳</b><ul class="tip-list">${surface.map((it) => `<li>${esc(it.site!.name)} <span>${esc(it.site!.kind)}</span></li>`).join('')}</ul>`);
          g.append(house);
        }
        // 위성·궤도 시설을 작게 나란히
        items
          .filter((it) => it.type !== 'surface')
          .forEach((it, i) => this.drawGlyph(g, it, x + (b.kind === '소행성대' ? (60 * Math.min(1.8, Math.sqrt(this.k / this.k0))) / 2 : r) + 13 + i * 16, lineY));
        g.append(s('text', { x, y: lineY + 34, class: 'body-name', 'text-anchor': 'middle' }, b.name));
        if (minGap > 110) g.append(s('text', { x, y: lineY + 49, class: 'body-type', 'text-anchor': 'middle' }, b.typeLabel));
        if (!settled) {
          if (minGap > 110) g.append(s('text', { x, y: lineY + 66, class: 'body-unsettled', 'text-anchor': 'middle' }, '미개척'));
        } else if (tier === 1) this.drawBodyStats(g, b, own, x, lineY + 62);
      } else {
        this.drawCluster(g, b, items, x, lineY, r, own);
      }
      bodyLayer.append(g);
    }

    // 흐름
    const derived = deriveFlows(this.rec, sites, snap.flows);
    const people = snap.flows.filter((f) => f.kind === '사람' || f.kind === '정보');
    if (tier < 2) {
      const agg = aggregateByBody(this.rec, sites, derived);
      this.drawFlows(flowLayer, agg, bodyPos, lineY, (f) => this.bodyFlowTip(f, derived, sites));
      const pAgg: DerivedFlow[] = [];
      for (const f of people) {
        const a = lineBodyId(this.rec, bodyOfSite(sites, f.from));
        const bb = lineBodyId(this.rec, bodyOfSite(sites, f.to));
        if (a && bb && a !== bb) pAgg.push({ from: a, to: bb, kind: '자원', amount: 1, declared: true });
      }
      this.drawFlows(flowLayer, pAgg, bodyPos, lineY, () => '<b>사람 흐름</b>', FLOW_COLOR['사람']);
    } else {
      const edgeLabel = (f: DerivedFlow, end: 'from' | 'to') => {
        const id = end === 'from' ? f.from : f.to;
        const st = sites.find((x) => x.id === id);
        const bname = this.rec.system.bodies.find((b) => b.id === (st ? lineBodyId(this.rec, st.body) : ''))?.name ?? '';
        const sname = st?.name ?? '';
        const label = sname.startsWith(bname) ? sname : `${bname} ${sname}`;
        return end === 'from' ? `${label}에서 →` : `→ ${label}`;
      };
      this.drawFlows(flowLayer, derived, nodePos, lineY, (f) => this.siteFlowTip(f, sites), undefined, edgeLabel);
      const pf: DerivedFlow[] = people.map((f) => ({ from: f.from, to: f.to, kind: '자원', amount: 1, declared: true }));
      this.drawFlows(flowLayer, pf, nodePos, lineY, (f) => `<b>사람 흐름</b><br>${esc(nameOf(sites, f.from))} → ${esc(nameOf(sites, f.to))}`, FLOW_COLOR['사람']);
    }

    // 범례
    const lg = s('text', { x: this.W - 12, y: this.H - 10, 'text-anchor': 'end', class: 'legend-svg' },
      s('tspan', { class: 'up' }, '▲ 생산'), '  ', s('tspan', { class: 'down' }, '▼ 소비'), '    흐름: ',
      s('tspan', { fill: FLOW_COLOR['에너지'] }, '━ 에너지'), '  ', s('tspan', { fill: FLOW_COLOR['자원'] }, '━ 자원'), '  ',
      s('tspan', { fill: FLOW_COLOR['사람'] }, '━ 사람'), '  (생산·소비 차이로 추정)');
    this.svg.append(lg);
  }

  private defs(): SVGDefsElement {
    const defs = s('defs');
    const sc = starColor(this.rec.system.star.type);
    defs.innerHTML = `
      <radialGradient id="g-star"><stop offset="0" stop-color="#fff"/><stop offset="0.35" stop-color="${sc}"/><stop offset="1" stop-color="${sc}" stop-opacity="0"/></radialGradient>
      <radialGradient id="g-ocean" cx="0.35" cy="0.35"><stop offset="0" stop-color="#9fe3ff"/><stop offset="0.6" stop-color="#2f7fb5"/><stop offset="1" stop-color="#173f63"/></radialGradient>
      <radialGradient id="g-ice" cx="0.35" cy="0.35"><stop offset="0" stop-color="#e6fbff"/><stop offset="0.6" stop-color="#8fc8dc"/><stop offset="1" stop-color="#3f6f85"/></radialGradient>
      <linearGradient id="g-gas" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e8c79a"/><stop offset="0.35" stop-color="#c9935e"/><stop offset="0.55" stop-color="#e3b886"/><stop offset="1" stop-color="#8f5f3a"/></linearGradient>
      <marker id="m-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="4.5" markerHeight="4.5" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="context-stroke"/></marker>`;
    return defs;
  }

  private drawBody(g: SVGGElement, b: Body, x: number, y: number, r: number, tier: Tier): void {
    if (b.kind === '소행성대' && b.orbitRangeAU) {
      const w = tier === 2 ? 96 : 60 * Math.min(1.8, Math.sqrt(this.k / this.k0));
      g.append(s('rect', { x: x - w / 2, y: y - 7, width: w, height: 14, rx: 7, class: 'belt' }));
      for (let i = 0; i < 16; i++) {
        const px = x - w / 2 + (((i * 37) % 100) / 100) * w;
        const py = y - 5 + ((i * 53) % 10);
        g.append(s('circle', { cx: px, cy: py, r: 1.2 + (i % 3) * 0.5, fill: '#b9ab98' }));
      }
      const hit = s('rect', { x: x - w / 2, y: y - 16, width: w, height: 32, class: 'hit' });
      attachTip(hit, () => this.bodyTip(b.id));
      g.append(hit);
    } else {
      g.append(s('circle', { cx: x, cy: y, r, fill: bodyFill(b), class: 'planet' }));
      const hit = s('circle', { cx: x, cy: y, r: Math.max(16, r + 6), class: 'hit' });
      attachTip(hit, () => this.bodyTip(b.id));
      g.append(hit);
    }
  }

  /** 개관·천체 단계: 위성·궤도 시설을 작은 기호로 */
  private drawGlyph(g: SVGGElement, it: ClusterItem, x: number, y: number): void {
    const gg = s('g', { class: 'glyph' });
    if (it.type === 'moon') {
      gg.append(s('circle', { cx: x, cy: y, r: 5, fill: bodyFill(it.moon!), class: 'planet' }));
      attachTip(gg, () => `<b>${esc(it.moon!.name)}</b> · ${esc(it.moon!.typeLabel)}<div class="tip-desc">${esc(it.moon!.desc)}</div>`);
    } else if (it.site) {
      gg.append(s('rect', { x: x - 6.5, y: y - 6.5, width: 13, height: 13, rx: 3, class: 'glyph-bg' }), pathIcon(SITE_ICON[it.site.kind], x - 5, y - 5, 10, 'badge-icon'));
      const id = it.site.id;
      attachTip(gg, () => {
        const cur = this.snap?.sites.find((q) => q.id === id);
        return cur ? siteDetailHtml(this.rec, cur) : '';
      });
    }
    g.append(gg);
  }

  /** 천체 단계: 천체별 수치와 기지 배지 */
  private drawBodyStats(g: SVGGElement, b: Body, own: Site[], x: number, y0: number): void {
    let y = y0;
    const badges = own.filter((st) => st.orbital || st.body !== b.id);
    for (const site of badges) {
      const bw = Math.max(122, site.name.length * 11.5 + 30);
      const bx = x - bw / 2;
      const badge = s('g', { class: 'badge' });
      badge.append(
        s('rect', { x: bx, y, width: bw, height: 33, rx: 8 }),
        pathIcon(SITE_ICON[site.kind], bx + 6, y + 3.5, 12, 'badge-icon'),
        s('text', { x: bx + 21, y: y + 14, class: 'badge-text' }, site.name),
        svgIcon('people', bx + 7, y + 18, 12),
        s('text', { x: bx + 22, y: y + 28.5, class: 'badge-num' }, fmtInt(site.population)),
        svgIcon('drone', bx + bw / 2 + 2, y + 18, 12),
        s('text', { x: bx + bw / 2 + 17, y: y + 28.5, class: 'badge-num drone' }, fmtKo(site.drones)),
      );
      const id = site.id;
      attachTip(badge, () => {
        const cur = this.snap?.sites.find((q) => q.id === id);
        return cur ? siteDetailHtml(this.rec, cur) : '';
      });
      g.append(badge);
      y += 37;
    }
    this.statLines(g, sumSites(own), x - 75, y + 16);
  }

  /** 수치 4줄: 인원·드론 / 에너지 / 자원 / 산업 */
  private statLines(g: SVGGElement, t: SiteTotals, lx: number, y: number): void {
    const upDown = (ty: number, up: string, down: string) =>
      s('text', { x: lx + 18, y: ty, class: 'stat-text' }, s('tspan', { class: 'up' }, `▲${up}`), ' ', s('tspan', { class: 'down' }, `▼${down}`));
    g.append(
      svgIcon('people', lx, y - 10, 13), s('text', { x: lx + 18, y, class: 'stat-text' }, fmtInt(t.population)),
      svgIcon('drone', lx + 70, y - 10, 13), s('text', { x: lx + 88, y, class: 'stat-text' }, fmtKo(t.drones)),
      svgIcon('energy', lx, y + 7, 13), upDown(y + 17, fmtPower(t.energyProdW), fmtPower(t.energyUseW)),
      svgIcon('resource', lx, y + 24, 13), upDown(y + 34, fmtKo(t.resProdTpy), fmtKo(t.resUseTpy)),
      svgIcon('industry', lx, y + 41, 13), upDown(y + 51, fmtKo(t.indOutTpy), fmtKo(t.indUseTpy)),
    );
  }

  /** 상세 단계: 천체 + 노드(표면 시설, 위성, 위성 시설, 궤도 시설)와 노드별 카드 */
  private drawCluster(g: SVGGElement, b: Body, items: ClusterItem[], x: number, y: number, r: number, own: Site[]): void {
    g.append(
      s('text', { x, y: y + r + 20, class: 'body-name', 'text-anchor': 'middle' }, b.name),
      s('text', { x, y: y + r + 35, class: 'body-type', 'text-anchor': 'middle' }, b.typeLabel),
    );
    if (own.length) {
      g.append(s('text', { x, y: y + r + 56, class: 'card-title', 'text-anchor': 'middle' }, '천체 합계'));
      this.statLines(g, sumSites(own), x - 80, y + r + 76);
    } else {
      g.append(s('text', { x, y: y + r + 56, class: 'body-unsettled', 'text-anchor': 'middle' }, '미개척'));
    }

    // 묶음 배경(표면 / 위성 / 궤도)
    const groups: { name: string; from: number; to: number }[] = [];
    items.forEach((it, i) => {
      const last = groups[groups.length - 1];
      if (last && last.name === it.group) last.to = i;
      else groups.push({ name: it.group, from: i, to: i });
    });
    for (const gr of groups) {
      const x0 = x + CLUSTER_PAD + gr.from * NODE_SP - NODE_SP / 2 + 5;
      const x1 = x + CLUSTER_PAD + gr.to * NODE_SP + NODE_SP / 2 - 5;
      g.append(
        s('rect', { x: x0, y: y - 24, width: x1 - x0, height: 162, rx: 10, class: 'group-bg' }),
        s('text', { x: x0 + 8, y: y + 132, class: 'group-label' }, gr.name),
      );
    }

    items.forEach((it, i) => {
      const nx = x + CLUSTER_PAD + i * NODE_SP;
      const ng = s('g', { class: 'node' });
      if (it.type === 'moon') {
        const m = it.moon!;
        ng.append(
          s('circle', { cx: nx, cy: y, r: 10, fill: bodyFill(m), class: 'planet' }),
          s('text', { x: nx, y: y + 30, class: 'node-name', 'text-anchor': 'middle' }, m.name),
          s('text', { x: nx, y: y + 45, class: 'body-type', 'text-anchor': 'middle' }, m.typeLabel),
        );
        attachTip(ng, () => `<b>${esc(m.name)}</b> · ${esc(m.typeLabel)}<div class="tip-desc">${esc(m.desc)}</div>`);
      } else if (it.site) {
        const st = it.site;
        ng.append(
          s('circle', { cx: nx, cy: y, r: 12, class: `node-bg${it.type === 'surface' ? ' surface' : ''}` }),
          pathIcon(it.type === 'surface' && st.kind === '거주지' ? HOUSE : SITE_ICON[st.kind], nx - 8, y - 8, 16, 'badge-icon'),
          s('text', { x: nx, y: y + 30, class: 'node-name', 'text-anchor': 'middle' }, st.name),
          s('text', { x: nx, y: y + 45, class: 'body-type', 'text-anchor': 'middle' }, `${st.kind}${st.orbital ? ' · 궤도' : ''}`),
        );
        this.statLines(ng, sumSites([st]), nx - NODE_SP / 2 + 12, y + 66);
        const id = st.id;
        attachTip(ng, () => {
          const cur = this.snap?.sites.find((q) => q.id === id);
          return cur ? siteDetailHtml(this.rec, cur) : '';
        });
      }
      g.append(ng);
    });
  }

  /** 흐름 곡선. 한 점에 닿는 끝점을 상대 방향 순으로 벌린다. */
  private drawFlows(layer: SVGGElement, flows: DerivedFlow[], pos0: Map<string, Pt>, lineY: number, tip: (f: DerivedFlow) => string, colorOverride?: string, edgeLabel?: (f: DerivedFlow, end: 'from' | 'to') => string): void {
    // 한쪽 끝이 화면 밖 멀리 있으면 그 끝을 화면 가장자리로 옮긴다(긴 곡선이 화면을 덮지 않게).
    const pos = new Map(pos0);
    const M = 60;
    const edgeSlots = { left: 0, right: 0 };
    const edgeNames = new Map<string, { x: number; y: number; text: string; anchor: string }>();
    const list: DerivedFlow[] = [];
    for (const f of flows) {
      const a = pos0.get(f.from);
      const b = pos0.get(f.to);
      if (!a || !b || f.from === f.to) continue;
      const offA = a.x < -M || a.x > this.W + M;
      const offB = b.x < -M || b.x > this.W + M;
      if (offA && offB) continue;
      if (offA || offB) {
        const far = offA ? a : b;
        const side = far.x < 0 ? 'left' : 'right';
        const key = `${side}:${offA ? f.from : f.to}`;
        let anchor = edgeNames.get(key);
        if (!anchor) {
          const slot = edgeSlots[side]++;
          const label = edgeLabel ? edgeLabel(f, offA ? 'from' : 'to') : '';
          anchor = { x: side === 'left' ? 8 : this.W - 8, y: Math.max(66, lineY - 96) + slot * 18, text: label, anchor: side === 'left' ? 'start' : 'end' };
          edgeNames.set(key, anchor);
        }
        const id = `edge:${key}`;
        pos.set(id, { x: anchor.x, y: anchor.y + 6, r: 0 });
        list.push(offA ? { ...f, from: id } : { ...f, to: id });
      } else {
        list.push(f);
      }
    }
    for (const a of edgeNames.values()) {
      if (a.text) layer.append(s('text', { x: a.x, y: a.y, class: 'edge-label', 'text-anchor': a.anchor }, a.text));
    }
    const ends = new Map<string, { idx: number; side: 'a' | 'b'; dir: number }[]>();
    list.forEach((f, idx) => {
      const a = pos.get(f.from)!;
      const b = pos.get(f.to)!;
      const push = (id: string, side: 'a' | 'b', dir: number) => {
        if (!ends.has(id)) ends.set(id, []);
        ends.get(id)!.push({ idx, side, dir });
      };
      push(f.from, 'a', b.x - a.x);
      push(f.to, 'b', a.x - b.x);
    });
    const off = new Map<string, number>();
    ends.forEach((arr) => {
      arr.sort((p, q) => p.dir - q.dir || p.idx - q.idx);
      arr.forEach((e, k) => off.set(`${e.idx}-${e.side}`, (k - (arr.length - 1) / 2) * 8));
    });
    const maxBy = new Map<string, number>();
    for (const f of list) maxBy.set(f.kind, Math.max(maxBy.get(f.kind) ?? 0, f.amount));
    const phase = -((performance.now() / 1000) % 1.2);

    list.forEach((f, idx) => {
      const a = pos.get(f.from)!;
      const b = pos.get(f.to)!;
      const xa = a.x + (off.get(`${idx}-a`) ?? 0);
      const xb = b.x + (off.get(`${idx}-b`) ?? 0);
      const ya = a.y - a.r - 5;
      const yb = b.y - b.r - 5;
      // 에너지와 자원은 높이를 달리해 겹치지 않게
      const fromEdge = f.from.startsWith('edge:') || f.to.startsWith('edge:');
      const lift = fromEdge ? 10 : Math.max(12, Math.min((lineY - 40) * 0.9, 22 + Math.abs(xb - xa) * 0.2 + (f.kind === '에너지' ? 0 : 16)));
      const cx = (xa + xb) / 2;
      const d = `M${xa} ${ya} Q ${cx} ${Math.min(ya, yb) - lift * 2}, ${xb} ${yb}`;
      const max = maxBy.get(f.kind) || 1;
      const w = 1 + 3.5 * Math.sqrt(Math.max(0, f.amount) / max);
      const color = colorOverride ?? FLOW_COLOR[f.kind] ?? '#ccc';
      layer.append(s('path', { d, class: 'flow', stroke: color, 'stroke-width': w.toFixed(2), 'marker-end': 'url(#m-arrow)', style: `animation-delay:${phase.toFixed(3)}s` }));
      const hit = s('path', { d, class: 'flow-hit' });
      attachTip(hit, () => tip(f));
      layer.append(hit);
    });
  }

  private bodyFlowTip(f: DerivedFlow, derived: DerivedFlow[], sites: Site[]): string {
    const fmt = f.kind === '에너지' ? fmtPower : (n: number) => `${fmtTons(n)}/년`;
    const parts = derived.filter(
      (x) => x.kind === f.kind && lineBodyId(this.rec, bodyOfSite(sites, x.from)) === f.from && lineBodyId(this.rec, bodyOfSite(sites, x.to)) === f.to,
    );
    const name = (id: string) => this.rec.system.bodies.find((b) => b.id === id)?.name ?? id;
    return `<b>${esc(f.kind)} 흐름 (추정)</b><br>${esc(name(f.from))} → ${esc(name(f.to))} · <b>${fmt(f.amount)}</b>
      <table class="tip-table">${parts.map((x) => `<tr><td>${esc(nameOf(sites, x.from))} → ${esc(nameOf(sites, x.to))}</td><td>${fmt(x.amount)}</td><td>${x.declared ? '기록된 경로' : ''}</td></tr>`).join('')}</table>
      <div class="tip-desc">거주지별 생산과 소비의 차이로 계산한 흐름이다.</div>`;
  }

  private siteFlowTip(f0: DerivedFlow, sites: Site[]): string {
    const strip = (id: string) => (id.startsWith('edge:') ? id.slice(id.indexOf(':', 5) + 1) : id);
    const f = { ...f0, from: strip(f0.from), to: strip(f0.to) };
    const fmt = f.kind === '에너지' ? fmtPower : (n: number) => `${fmtTons(n)}/년`;
    return `<b>${esc(f.kind)} 흐름 (추정)</b><br>${esc(nameOf(sites, f.from))} → ${esc(nameOf(sites, f.to))} · <b>${fmt(f.amount)}</b>${f.declared ? '<br>기록된 경로' : ''}<div class="tip-desc">거주지별 생산과 소비의 차이로 계산한 흐름이다.</div>`;
  }

  private bodyTip(id: string): string {
    const b = this.rec.system.bodies.find((x) => x.id === id);
    if (!b) return '';
    const orbitTxt = b.orbitRangeAU ? `${b.orbitRangeAU[0]}~${b.orbitRangeAU[1]} AU` : `${b.orbitAU} AU`;
    const sites = (this.snap?.sites ?? []).filter((st) => lineBodyId(this.rec, st.body) === b.id);
    const moons = this.rec.system.bodies.filter((m) => m.parent === b.id);
    let body = '<div class="tip-desc">아직 시설이 없다(미개척).</div>';
    if (sites.length) {
      const row = (name: string, x: SiteTotals, cls = '') =>
        `<tr class="${cls}"><td>${esc(name)}</td><td>${fmtInt(x.population)}</td><td><span class="up">${fmtPower(x.energyProdW)}</span> / <span class="down">${fmtPower(x.energyUseW)}</span></td><td><span class="up">${fmtKo(x.resProdTpy)}</span> / <span class="down">${fmtKo(x.resUseTpy)}</span></td><td><span class="up">${fmtKo(x.indOutTpy)}</span> / <span class="down">${fmtKo(x.indUseTpy)}</span></td></tr>`;
      body = `<table class="tip-table">
        <tr><th>시설</th><th>인원</th><th>에너지 ▲/▼</th><th>자원 ▲/▼ (t/년)</th><th>산업 ▲/▼ (t/년)</th></tr>
        ${sites.map((x) => row(x.name, sumSites([x]))).join('')}
        ${row('합계', sumSites(sites), 'tot-row')}
      </table>`;
    }
    return `<b>${esc(b.name)}</b> · ${esc(b.typeLabel)} · ${orbitTxt}${moons.length ? `<br>위성: ${moons.map((m) => `${esc(m.name)}(${esc(m.typeLabel)})`).join(', ')}` : ''}<div class="tip-desc">${esc(b.desc)}</div>${body}<div class="tip-desc">두 번 누르면 이 천체를 크게 본다.</div>`;
  }
}

function orbit(b: Body): number {
  if (b.orbitRangeAU) return Math.sqrt(b.orbitRangeAU[0] * b.orbitRangeAU[1]);
  return b.orbitAU ?? 1;
}

function nameOf(sites: Site[], id: string): string {
  return sites.find((x) => x.id === id)?.name ?? id;
}

function bodyOfSite(sites: Site[], id: string): string {
  return sites.find((x) => x.id === id)?.body ?? '';
}
