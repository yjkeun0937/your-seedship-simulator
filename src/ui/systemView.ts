// 가운데 줄: 항성계를 일직선 위에 그린다.
// - 모든 천체를 보여 주되, 시설이 없는 천체는 흐리게 '미개척'으로 표시한다(위성은 모천체 밑 배지).
// - 천체 이름 아래에 천체 종류를 작게 적는다.
// - 선 아래: 위성·궤도·소행성 기지 배지, 인원·드론, 에너지와 자원의 생산(▲)·소비(▼), 산업 생산.
// - 선 위: 이동 경로를 곡선으로 그린다. 한 천체에 닿는 곡선은 끝점을 조금씩 벌려 겹치지 않게 한다.

import type { Body, PlayRecord, Site } from '../core/types';
import type { Snapshot } from '../core/timeline';
import { clear, fmtInt, fmtKo, fmtPower, fmtTons, s } from './dom';
import { FLOW_COLOR, SITE_ICON, STAT_COLOR, STAT_ICON, starColor, type StatKey } from './icons';
import { attachTip, esc } from './tooltip';

const W = 1200;
const H = 410;
const LINE_Y = 130;
const AU_MIN = 0.18;
const AU_MAX = 9;
const X0 = 150;
const X1 = W - 70;
const STAT_W = 150;

function auToX(au: number): number {
  const f = (Math.log(au) - Math.log(AU_MIN)) / (Math.log(AU_MAX) - Math.log(AU_MIN));
  return X0 + Math.max(0, Math.min(1, f)) * (X1 - X0);
}

/** 선 위에 놓이는 천체(위성은 모천체로 올린다) */
function lineBodyOf(rec: PlayRecord, bodyId: string): Body | undefined {
  const b = rec.system.bodies.find((x) => x.id === bodyId);
  if (!b) return undefined;
  if (b.kind === '위성' && b.parent) return rec.system.bodies.find((x) => x.id === b.parent);
  return b;
}

function bodyX(b: Body): number {
  if (b.orbitRangeAU) return auToX(Math.sqrt(b.orbitRangeAU[0] * b.orbitRangeAU[1]));
  return auToX(b.orbitAU ?? 1);
}

function bodyRadius(b: Body): number {
  switch (b.kind) {
    case '가스 행성':
      return 20;
    case '얼음 행성':
      return 16;
    case '행성':
      return 11;
    case '소행성대':
      return 8;
    default:
      return 8;
  }
}

function bodyFill(b: Body): string {
  if (b.habitable) return 'url(#g-ocean)';
  switch (b.kind) {
    case '가스 행성':
      return 'url(#g-gas)';
    case '얼음 행성':
      return 'url(#g-ice)';
    default:
      return '#a89c8e';
  }
}

/** 배지로 보여 줄 시설: 위성, 궤도 시설, 소행성대 */
function isBadgeSite(rec: PlayRecord, site: Site): boolean {
  const b = rec.system.bodies.find((x) => x.id === site.body);
  return !!site.orbital || b?.kind === '위성' || b?.kind === '소행성대';
}

/** SVG 안에 수치 아이콘 하나 */
function svgIcon(k: StatKey, x: number, y: number, size = 13): SVGPathElement {
  return s('path', {
    d: STAT_ICON[k],
    transform: `translate(${x},${y}) scale(${size / 24})`,
    class: 'svg-icon',
    stroke: STAT_COLOR[k],
  });
}

export interface SiteTotals {
  population: number;
  drones: number;
  energyProdW: number;
  energyUseW: number;
  resProdTpy: number;
  resUseTpy: number;
  indOutTpy: number;
  industryT: number;
}

export function sumSites(sites: Site[]): SiteTotals {
  const t: SiteTotals = { population: 0, drones: 0, energyProdW: 0, energyUseW: 0, resProdTpy: 0, resUseTpy: 0, indOutTpy: 0, industryT: 0 };
  for (const x of sites) for (const k of Object.keys(t) as (keyof SiteTotals)[]) t[k] += x[k];
  return t;
}

export function siteDetailHtml(rec: PlayRecord, site: Site): string {
  const body = rec.system.bodies.find((b) => b.id === site.body);
  return `<b>${esc(site.name)}</b> · ${esc(site.kind)}${site.orbital ? ' (궤도)' : ''}<br>위치: ${esc(body?.name ?? site.body)}
  <table class="tip-table">
    <tr><td>인원</td><td>${site.population > 0 ? fmtInt(site.population) + '명' : '없음'}</td></tr>
    <tr><td>드론</td><td>${fmtKo(site.drones)}기</td></tr>
    <tr><td>에너지</td><td><span class="up">▲ ${fmtPower(site.energyProdW)}</span> <span class="down">▼ ${fmtPower(site.energyUseW)}</span></td></tr>
    <tr><td>자원</td><td><span class="up">▲ ${fmtTons(site.resProdTpy)}</span> <span class="down">▼ ${fmtTons(site.resUseTpy)}</span> /년</td></tr>
    <tr><td>산업 생산</td><td>${fmtTons(site.indOutTpy)}/년</td></tr>
    <tr><td>산업 설비</td><td>${fmtTons(site.industryT)}</td></tr>
  </table>${site.note ? `<div class="tip-desc">${esc(site.note)}</div>` : ''}`;
}

export class SystemView {
  readonly el: SVGSVGElement;
  private layerFlows: SVGGElement;
  private layerBodies: SVGGElement;
  private lastKey = '';
  private snap: Snapshot | null = null;
  private lineBodies: Body[];

  constructor(private rec: PlayRecord) {
    this.el = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'system-view', role: 'img', 'aria-label': '항성계' });
    const defs = s('defs');
    const sc = starColor(rec.system.star.type);
    defs.innerHTML = `
      <radialGradient id="g-star"><stop offset="0" stop-color="#fff"/><stop offset="0.45" stop-color="${sc}"/><stop offset="1" stop-color="${sc}" stop-opacity="0"/></radialGradient>
      <radialGradient id="g-ocean" cx="0.35" cy="0.35"><stop offset="0" stop-color="#9fe3ff"/><stop offset="0.6" stop-color="#2f7fb5"/><stop offset="1" stop-color="#173f63"/></radialGradient>
      <radialGradient id="g-ice" cx="0.35" cy="0.35"><stop offset="0" stop-color="#e6fbff"/><stop offset="0.6" stop-color="#8fc8dc"/><stop offset="1" stop-color="#3f6f85"/></radialGradient>
      <linearGradient id="g-gas" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e8c79a"/><stop offset="0.35" stop-color="#c9935e"/><stop offset="0.55" stop-color="#e3b886"/><stop offset="1" stop-color="#8f5f3a"/></linearGradient>
      <marker id="m-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="4.5" markerHeight="4.5" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="context-stroke"/></marker>`;
    this.el.append(defs);

    this.el.append(
      s('line', { x1: 40, y1: LINE_Y, x2: W - 20, y2: LINE_Y, class: 'axis-line' }),
      s('circle', { cx: 60, cy: LINE_Y, r: 46, fill: 'url(#g-star)' }),
      s('circle', { cx: 60, cy: LINE_Y, r: 16, fill: sc }),
      s('text', { x: 60, y: LINE_Y + 42, class: 'body-name', 'text-anchor': 'middle' }, rec.system.star.name),
      s('text', { x: 60, y: LINE_Y + 57, class: 'body-type', 'text-anchor': 'middle' }, `${rec.system.star.type} 항성`),
    );
    const starHit = s('circle', { cx: 60, cy: LINE_Y, r: 30, class: 'hit' });
    attachTip(starHit, () => {
      const st = rec.system.star;
      return `<b>${esc(st.name)}</b> · ${esc(st.type)}<br>질량 ${st.massSun} M☉ · 광도 ${st.lumSun} L☉<div class="tip-desc">${esc(st.desc)}</div>`;
    });
    this.el.append(starHit);

    // 범례
    const lg = s('g', { class: 'legend-svg', transform: `translate(${W - 250},${H - 14})` });
    lg.append(
      s('text', { x: 0, y: 0 }, s('tspan', { class: 'up' }, '▲ 생산'), '  ', s('tspan', { class: 'down' }, '▼ 소비'), '  · 자원·산업은 연간 t'),
    );
    this.el.append(lg);

    this.lineBodies = rec.system.bodies.filter((b) => b.kind !== '위성').sort((a, b) => bodyX(a) - bodyX(b));
    this.layerFlows = s('g', { class: 'flows' });
    this.layerBodies = s('g', { class: 'bodies' });
    this.el.append(this.layerFlows, this.layerBodies);
  }

  update(snap: Snapshot): void {
    this.snap = snap;
    const key = snap.sites.map((x) => x.id).join(',') + '|' + snap.flows.map((f) => f.from + f.to).join(',');
    if (key !== this.lastKey) {
      this.lastKey = key;
      this.rebuild(snap);
    }
    this.updateNumbers(snap);
  }

  private sitesOf(snap: Snapshot, bodyId: string): Site[] {
    return snap.sites.filter((site) => lineBodyOf(this.rec, site.body)?.id === bodyId);
  }

  private rebuild(snap: Snapshot): void {
    clear(this.layerBodies);
    clear(this.layerFlows);

    for (const b of this.lineBodies) {
      const x = bodyX(b);
      const own = this.sitesOf(snap, b.id);
      const settled = own.length > 0;
      const g = s('g', { class: `body${settled ? '' : ' unsettled'}`, 'data-body': b.id });
      if (b.kind === '소행성대' && b.orbitRangeAU) {
        const xa = auToX(b.orbitRangeAU[0]);
        const xb = auToX(b.orbitRangeAU[1]);
        g.append(s('rect', { x: xa, y: LINE_Y - 7, width: xb - xa, height: 14, rx: 7, class: 'belt' }));
        for (let i = 0; i < 18; i++) {
          const px = xa + (((i * 37) % 100) / 100) * (xb - xa);
          const py = LINE_Y - 5 + ((i * 53) % 10);
          g.append(s('circle', { cx: px, cy: py, r: 1.2 + (i % 3) * 0.5, fill: '#b9ab98' }));
        }
      } else {
        g.append(s('circle', { cx: x, cy: LINE_Y, r: bodyRadius(b), fill: bodyFill(b), class: 'planet' }));
      }
      const moons = this.rec.system.bodies.filter((m) => m.parent === b.id);
      g.append(
        s('text', { x, y: LINE_Y + 36, class: 'body-name', 'text-anchor': 'middle' }, b.name),
        s('text', { x, y: LINE_Y + 51, class: 'body-type', 'text-anchor': 'middle' }, b.typeLabel + (moons.length ? ` · 위성 ${moons.length}` : '')),
      );

      let y = LINE_Y + 62;
      if (!settled) {
        g.append(s('text', { x, y: y + 12, class: 'body-unsettled', 'text-anchor': 'middle' }, '미개척'));
      } else {
        // 배지: 위성·궤도·소행성 기지
        const badges = own.filter((site) => isBadgeSite(this.rec, site));
        badges.forEach((site) => {
          // 두 줄 배지: 윗줄 시설 이름, 아랫줄 인원·드론
          const bw = Math.max(122, site.name.length * 11.5 + 30);
          const bx = x - bw / 2;
          const badge = s('g', { class: 'badge', 'data-site': site.id });
          badge.append(
            s('rect', { x: bx, y, width: bw, height: 33, rx: 8 }),
            s('path', { d: SITE_ICON[site.kind], transform: `translate(${bx + 6},${y + 3.5}) scale(0.5)`, class: 'badge-icon' }),
            s('text', { x: bx + 21, y: y + 14, class: 'badge-text' }, site.name),
            svgIcon('people', bx + 7, y + 18, 12),
            s('text', { x: bx + 22, y: y + 28.5, class: 'badge-num', 'data-pop': site.id }, ''),
            svgIcon('drone', bx + bw / 2 + 2, y + 18, 12),
            s('text', { x: bx + bw / 2 + 17, y: y + 28.5, class: 'badge-num drone', 'data-drone': site.id }, ''),
          );
          attachTip(badge, () => {
            const cur = this.snap?.sites.find((q) => q.id === site.id);
            return cur ? siteDetailHtml(this.rec, cur) : '';
          });
          g.append(badge);
          y += 37;
        });

        // 수치 4줄(왼쪽 정렬, 아이콘 + 값)
        const lx = x - STAT_W / 2;
        const stats = s('g', { class: 'body-stats', 'data-stats': b.id });
        const row = (k: StatKey, ry: number, key: string) => {
          stats.append(svgIcon(k, lx, ry - 10, 13), s('text', { x: lx + 18, y: ry, 'data-k': key }));
        };
        y += 16;
        stats.append(svgIcon('people', lx, y - 10, 13), s('text', { x: lx + 18, y, 'data-k': 'pop' }));
        stats.append(svgIcon('drone', lx + 78, y - 10, 13), s('text', { x: lx + 96, y, 'data-k': 'drone' }));
        row('energy', y + 17, 'energy');
        row('resource', y + 34, 'res');
        row('industry', y + 51, 'ind');
        g.append(stats);
      }

      const hit =
        b.kind === '소행성대' && b.orbitRangeAU
          ? s('rect', { x: auToX(b.orbitRangeAU[0]), y: LINE_Y - 16, width: auToX(b.orbitRangeAU[1]) - auToX(b.orbitRangeAU[0]), height: 32, class: 'hit' })
          : s('circle', { cx: x, cy: LINE_Y, r: Math.max(16, bodyRadius(b) + 6), class: 'hit' });
      attachTip(hit, () => this.bodyTip(b.id));
      g.append(hit);
      this.layerBodies.append(g);
    }

    this.drawFlows(snap);
  }

  /** 흐름 곡선. 한 천체에 닿는 끝점들을 상대 방향 순으로 정렬해 9px 간격으로 벌린다. */
  private drawFlows(snap: Snapshot): void {
    const siteById = new Map(snap.sites.map((x) => [x.id, x]));
    type F = { f: Snapshot['flows'][number]; a: Body; b: Body; from: Site; to: Site };
    const list: F[] = [];
    for (const f of snap.flows) {
      const from = siteById.get(f.from);
      const to = siteById.get(f.to);
      if (!from || !to) continue;
      const a = lineBodyOf(this.rec, from.body);
      const b = lineBodyOf(this.rec, to.body);
      if (a && b) list.push({ f, a, b, from, to });
    }
    // 천체별 끝점 모으기
    const ends = new Map<string, { idx: number; side: 'a' | 'b'; dir: number }[]>();
    list.forEach((it, idx) => {
      const xa = bodyX(it.a);
      const xb = bodyX(it.b);
      const push = (id: string, side: 'a' | 'b', dir: number) => {
        if (!ends.has(id)) ends.set(id, []);
        ends.get(id)!.push({ idx, side, dir });
      };
      if (it.a.id === it.b.id) return;
      push(it.a.id, 'a', xb - xa);
      push(it.b.id, 'b', xa - xb);
    });
    const offset = new Map<string, number>(); // `${idx}-${side}` → dx
    ends.forEach((arr) => {
      arr.sort((p, q) => p.dir - q.dir || p.idx - q.idx);
      arr.forEach((e, k) => offset.set(`${e.idx}-${e.side}`, (k - (arr.length - 1) / 2) * 13));
    });

    const selfCount = new Map<string, number>();
    list.forEach((it, idx) => {
      const ra = bodyRadius(it.a);
      const rb = bodyRadius(it.b);
      let d: string;
      if (it.a.id === it.b.id) {
        // 같은 천체 안(위성 ↔ 궤도): 천체 위의 작은 고리, 여러 개면 겹치지 않게 키운다
        const n = selfCount.get(it.a.id) ?? 0;
        selfCount.set(it.a.id, n + 1);
        const x = bodyX(it.a);
        const r = 16 + n * 9;
        const top = LINE_Y - ra - 6;
        d = `M${x - 5 - n * 3} ${top} C ${x - r} ${top - 12 - r}, ${x + r} ${top - 12 - r}, ${x + 5 + n * 3} ${top}`;
      } else {
        const xa = bodyX(it.a) + (offset.get(`${idx}-a`) ?? 0);
        const xb = bodyX(it.b) + (offset.get(`${idx}-b`) ?? 0);
        const ya = LINE_Y - ra - 5;
        const yb = LINE_Y - rb - 5;
        const lift = 26 + Math.abs(xb - xa) * 0.26 + (idx % 3) * 8;
        const cx = (xa + xb) / 2;
        d = `M${xa} ${ya} Q ${cx} ${Math.min(ya, yb) - lift * 2}, ${xb} ${yb}`;
      }
      const path = s('path', {
        d,
        class: 'flow',
        stroke: FLOW_COLOR[it.f.kind] ?? '#ccc',
        'stroke-width': 0.8 + it.f.scale * 0.7,
        'marker-end': 'url(#m-arrow)',
      });
      const hit = s('path', { d, class: 'flow-hit' });
      attachTip(hit, () => `<b>${esc(it.f.kind)} 흐름</b><br>${esc(it.from.name)} → ${esc(it.to.name)}<br>규모 ${it.f.scale}`);
      this.layerFlows.append(path, hit);
    });
  }

  private updateNumbers(snap: Snapshot): void {
    for (const b of this.lineBodies) {
      const g = this.layerBodies.querySelector(`[data-stats="${b.id}"]`);
      if (!g) continue;
      const t = sumSites(this.sitesOf(snap, b.id));
      const set = (k: string, v: string) => {
        const el = g.querySelector(`[data-k="${k}"]`);
        if (el && el.textContent !== v) el.textContent = v;
      };
      set('pop', fmtInt(t.population));
      set('drone', fmtKo(t.drones));
      setUpDown(g.querySelector('[data-k="energy"]'), fmtPower(t.energyProdW), fmtPower(t.energyUseW));
      setUpDown(g.querySelector('[data-k="res"]'), fmtKo(t.resProdTpy), fmtKo(t.resUseTpy));
      set('ind', `${fmtKo(t.indOutTpy)} t/년`);
    }
    for (const site of snap.sites) {
      const p = this.layerBodies.querySelector(`[data-pop="${site.id}"]`);
      if (p) {
        const v = fmtInt(site.population);
        if (p.textContent !== v) p.textContent = v;
      }
      const d = this.layerBodies.querySelector(`[data-drone="${site.id}"]`);
      if (d) {
        const v = fmtKo(site.drones);
        if (d.textContent !== v) d.textContent = v;
      }
    }
  }

  private bodyTip(id: string): string {
    const b = this.rec.system.bodies.find((x) => x.id === id);
    if (!b) return '';
    const orbit = b.orbitRangeAU ? `${b.orbitRangeAU[0]}~${b.orbitRangeAU[1]} AU` : `${b.orbitAU} AU`;
    const sites = this.snap ? this.sitesOf(this.snap, b.id) : [];
    const moons = this.rec.system.bodies.filter((m) => m.parent === b.id);
    let body = '<div class="tip-desc">아직 시설이 없다(미개척).</div>';
    if (sites.length) {
      const t = sumSites(sites);
      body = `<table class="tip-table">
        <tr><th>시설</th><th>인원</th><th>에너지 ▲/▼</th><th>자원 ▲/▼ (t/년)</th></tr>
        ${sites
          .map(
            (x) =>
              `<tr><td>${esc(x.name)}</td><td>${fmtInt(x.population)}</td><td><span class="up">${fmtPower(x.energyProdW)}</span> / <span class="down">${fmtPower(x.energyUseW)}</span></td><td><span class="up">${fmtKo(x.resProdTpy)}</span> / <span class="down">${fmtKo(x.resUseTpy)}</span></td></tr>`,
          )
          .join('')}
        <tr class="sum"><td>합계</td><td>${fmtInt(t.population)}</td><td><span class="up">${fmtPower(t.energyProdW)}</span> / <span class="down">${fmtPower(t.energyUseW)}</span></td><td><span class="up">${fmtKo(t.resProdTpy)}</span> / <span class="down">${fmtKo(t.resUseTpy)}</span></td></tr>
      </table>`;
    }
    return `<b>${esc(b.name)}</b> · ${esc(b.typeLabel)} · ${orbit}${moons.length ? `<br>위성: ${moons.map((m) => `${esc(m.name)}(${esc(m.typeLabel)})`).join(', ')}` : ''}<div class="tip-desc">${esc(b.desc)}</div>${body}`;
  }
}

function setUpDown(el: Element | null, up: string, down: string): void {
  if (!el) return;
  const key = `${up}|${down}`;
  if ((el as SVGTextElement).dataset.v === key) return;
  (el as SVGTextElement).dataset.v = key;
  clear(el);
  el.append(s('tspan', { class: 'up' }, `▲${up}`), ' ', s('tspan', { class: 'down' }, `▼${down}`));
}
