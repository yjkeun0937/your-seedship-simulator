// 가운데 줄: 항성계를 일직선 위에 그린다.
// - 거주할 수 있거나 시설이 있는 천체만 보인다(위성은 모천체 밑에 배지로).
// - 선 아래: 천체 이름, 위성·궤도·소행성 기지 배지 '(기지)(숫자)', 인원·에너지·산업.
// - 선 위: 이동 경로를 곡선으로 그린다.

import type { Body, PlayRecord, Site } from '../core/types';
import type { Snapshot } from '../core/timeline';
import { clear, fmtInt, fmtPower, fmtTons, s } from './dom';
import { FLOW_COLOR, SITE_ICON, starColor } from './icons';
import { attachTip, esc } from './tooltip';

const W = 1200;
const H = 330;
const LINE_Y = 150;
const AU_MIN = 0.18;
const AU_MAX = 9;
const X0 = 150;
const X1 = W - 50;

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
      return '#9fd3e6';
    default:
      return '#a89c8e';
  }
}

/** 배지로 보여 줄 시설: 위성, 궤도 시설, 소행성대 */
function isBadgeSite(rec: PlayRecord, site: Site): boolean {
  const b = rec.system.bodies.find((x) => x.id === site.body);
  return !!site.orbital || b?.kind === '위성' || b?.kind === '소행성대';
}

export class SystemView {
  readonly el: SVGSVGElement;
  private layerFlows: SVGGElement;
  private layerBodies: SVGGElement;
  private lastKey = '';
  private snap: Snapshot | null = null;

  constructor(private rec: PlayRecord) {
    this.el = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'system-view', role: 'img', 'aria-label': '항성계' });
    const defs = s('defs');
    defs.innerHTML = `
      <radialGradient id="g-star"><stop offset="0" stop-color="#fff"/><stop offset="0.45" stop-color="${starColor(rec.system.star.type)}"/><stop offset="1" stop-color="${starColor(rec.system.star.type)}" stop-opacity="0"/></radialGradient>
      <radialGradient id="g-ocean" cx="0.35" cy="0.35"><stop offset="0" stop-color="#9fe3ff"/><stop offset="0.6" stop-color="#2f7fb5"/><stop offset="1" stop-color="#173f63"/></radialGradient>
      <linearGradient id="g-gas" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e8c79a"/><stop offset="0.35" stop-color="#c9935e"/><stop offset="0.55" stop-color="#e3b886"/><stop offset="1" stop-color="#8f5f3a"/></linearGradient>
      <marker id="m-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="context-stroke"/></marker>`;
    this.el.append(defs);

    // 기준선과 항성
    this.el.append(
      s('line', { x1: 40, y1: LINE_Y, x2: W - 20, y2: LINE_Y, class: 'axis-line' }),
      s('circle', { cx: 60, cy: LINE_Y, r: 46, fill: 'url(#g-star)' }),
      s('circle', { cx: 60, cy: LINE_Y, r: 16, fill: starColor(rec.system.star.type) }),
    );
    const starLabel = s('text', { x: 60, y: LINE_Y + 42, class: 'body-name', 'text-anchor': 'middle' }, rec.system.star.name);
    const starHit = s('circle', { cx: 60, cy: LINE_Y, r: 30, class: 'hit' });
    attachTip(starHit, () => {
      const st = rec.system.star;
      return `<b>${esc(st.name)}</b> · ${esc(st.type)}<br>질량 ${st.massSun} M☉ · 광도 ${st.lumSun} L☉<div class="tip-desc">${esc(st.desc)}</div>`;
    });
    this.el.append(starLabel, starHit);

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

  private visibleBodies(snap: Snapshot): Body[] {
    const ids = new Set<string>();
    for (const b of this.rec.system.bodies) if (b.habitable) ids.add(b.id);
    for (const site of snap.sites) {
      const lb = lineBodyOf(this.rec, site.body);
      if (lb) ids.add(lb.id);
    }
    return this.rec.system.bodies.filter((b) => ids.has(b.id)).sort((a, b) => bodyX(a) - bodyX(b));
  }

  private rebuild(snap: Snapshot): void {
    clear(this.layerBodies);
    clear(this.layerFlows);
    const bodies = this.visibleBodies(snap);

    for (const b of bodies) {
      const x = bodyX(b);
      const g = s('g', { class: 'body', 'data-body': b.id });
      if (b.kind === '소행성대' && b.orbitRangeAU) {
        const xa = auToX(b.orbitRangeAU[0]);
        const xb = auToX(b.orbitRangeAU[1]);
        g.append(s('rect', { x: xa, y: LINE_Y - 7, width: xb - xa, height: 14, rx: 7, class: 'belt' }));
        for (let i = 0; i < 18; i++) {
          const px = xa + ((i * 37) % 100) / 100 * (xb - xa);
          const py = LINE_Y - 5 + ((i * 53) % 10);
          g.append(s('circle', { cx: px, cy: py, r: 1.2 + (i % 3) * 0.5, fill: '#b9ab98' }));
        }
      } else {
        g.append(s('circle', { cx: x, cy: LINE_Y, r: bodyRadius(b), fill: bodyFill(b), class: 'planet' }));
      }
      g.append(s('text', { x, y: LINE_Y + 34, class: 'body-name', 'text-anchor': 'middle' }, b.name));

      // 배지: 위성·궤도·소행성 기지
      const badges = snap.sites.filter((site) => lineBodyOf(this.rec, site.body)?.id === b.id && isBadgeSite(this.rec, site));
      badges.forEach((site, i) => {
        const by = LINE_Y + 46 + i * 20;
        const badge = s('g', { class: 'badge', 'data-site': site.id });
        const label = `${site.name}`;
        const w = 22 + label.length * 12 + 30;
        badge.append(
          s('rect', { x: x - w / 2, y: by, width: w, height: 17, rx: 8.5 }),
          s('path', { d: SITE_ICON[site.kind], transform: `translate(${x - w / 2 + 5},${by + 2.5}) scale(0.5)`, class: 'badge-icon' }),
          s('text', { x: x - w / 2 + 19, y: by + 12.5, class: 'badge-text' }, label),
          s('text', { x: x + w / 2 - 6, y: by + 12.5, class: 'badge-num', 'text-anchor': 'end', 'data-num': site.id }, ''),
        );
        attachTip(badge, () => this.siteTip(site.id));
        g.append(badge);
      });

      // 수치 3줄
      const sy = LINE_Y + 52 + badges.length * 20;
      const stats = s('g', { class: 'body-stats', 'data-stats': b.id });
      stats.append(
        s('text', { x, y: sy + 4, 'text-anchor': 'middle', 'data-k': 'pop' }),
        s('text', { x, y: sy + 21, 'text-anchor': 'middle', 'data-k': 'energy' }),
        s('text', { x, y: sy + 38, 'text-anchor': 'middle', 'data-k': 'ind' }),
      );
      g.append(stats);

      const hit = b.kind === '소행성대' && b.orbitRangeAU
        ? s('rect', { x: auToX(b.orbitRangeAU[0]), y: LINE_Y - 16, width: auToX(b.orbitRangeAU[1]) - auToX(b.orbitRangeAU[0]), height: 32, class: 'hit' })
        : s('circle', { cx: x, cy: LINE_Y, r: Math.max(16, bodyRadius(b) + 6), class: 'hit' });
      attachTip(hit, () => this.bodyTip(b.id));
      g.append(hit);
      this.layerBodies.append(g);
    }

    // 흐름 곡선
    const siteById = new Map(snap.sites.map((x) => [x.id, x]));
    const pairCount = new Map<string, number>();
    for (const f of snap.flows) {
      const a = siteById.get(f.from);
      const b = siteById.get(f.to);
      if (!a || !b) continue;
      const ba = lineBodyOf(this.rec, a.body);
      const bb = lineBodyOf(this.rec, b.body);
      if (!ba || !bb) continue;
      const xa = bodyX(ba);
      const xb = bodyX(bb);
      const k = [ba.id, bb.id].sort().join('-');
      const n = pairCount.get(k) ?? 0;
      pairCount.set(k, n + 1);
      let d: string;
      if (ba.id === bb.id) {
        // 같은 천체 안(위성 ↔ 궤도): 작은 고리
        const r = 18 + n * 8;
        d = `M${xa - 6} ${LINE_Y - 14} C ${xa - r} ${LINE_Y - 30 - r}, ${xa + r} ${LINE_Y - 30 - r}, ${xa + 6} ${LINE_Y - 14}`;
      } else {
        const lift = 30 + Math.abs(xb - xa) * 0.28 + n * 12;
        const cx = (xa + xb) / 2;
        d = `M${xa} ${LINE_Y - 14} Q ${cx} ${LINE_Y - 14 - lift * 2}, ${xb} ${LINE_Y - 14}`;
      }
      const path = s('path', {
        d,
        class: `flow flow-${f.kind}`,
        stroke: FLOW_COLOR[f.kind] ?? '#ccc',
        'stroke-width': 1 + f.scale * 0.8,
        'marker-end': 'url(#m-arrow)',
      });
      const hit = s('path', { d, class: 'flow-hit' });
      attachTip(hit, () => `<b>${esc(f.kind)} 흐름</b><br>${esc(a.name)} → ${esc(b.name)}<br>규모 ${f.scale}`);
      this.layerFlows.append(path, hit);
    }
  }

  private updateNumbers(snap: Snapshot): void {
    for (const b of this.visibleBodies(snap)) {
      const g = this.layerBodies.querySelector(`[data-stats="${b.id}"]`);
      if (!g) continue;
      const own = snap.sites.filter((site) => lineBodyOf(this.rec, site.body)?.id === b.id);
      const pop = own.reduce((a, x) => a + x.population, 0);
      const e = own.reduce((a, x) => a + x.energyW, 0);
      const ind = own.reduce((a, x) => a + x.industryT, 0);
      const set = (k: string, v: string) => {
        const t = g.querySelector(`[data-k="${k}"]`);
        if (t && t.textContent !== v) t.textContent = v;
      };
      set('pop', own.length ? `인원 ${fmtInt(pop)}` : '미개척');
      set('energy', own.length ? `에너지 ${fmtPower(e)}` : '');
      set('ind', own.length ? `산업 ${fmtTons(ind)}` : '');
    }
    for (const site of snap.sites) {
      const t = this.layerBodies.querySelector(`[data-num="${site.id}"]`);
      if (t) {
        const v = site.population > 0 ? fmtInt(site.population) : '드론';
        if (t.textContent !== v) t.textContent = v;
      }
    }
  }

  private siteTip(id: string): string {
    const site = this.snap?.sites.find((x) => x.id === id);
    if (!site) return '';
    const body = this.rec.system.bodies.find((b) => b.id === site.body);
    return `<b>${esc(site.name)}</b> · ${esc(site.kind)}${site.orbital ? ' (궤도)' : ''}<br>위치: ${esc(body?.name ?? site.body)}<br>인원 ${site.population > 0 ? fmtInt(site.population) + '명' : '없음(드론)'}<br>에너지 ${fmtPower(site.energyW)}<br>산업 설비 ${fmtTons(site.industryT)}${site.note ? `<div class="tip-desc">${esc(site.note)}</div>` : ''}`;
  }

  private bodyTip(id: string): string {
    const b = this.rec.system.bodies.find((x) => x.id === id);
    if (!b) return '';
    const orbit = b.orbitRangeAU ? `${b.orbitRangeAU[0]}~${b.orbitRangeAU[1]} AU` : `${b.orbitAU} AU`;
    const sites = (this.snap?.sites ?? []).filter((site) => lineBodyOf(this.rec, site.body)?.id === b.id);
    const moons = this.rec.system.bodies.filter((m) => m.parent === b.id);
    const list = sites.length
      ? '<ul class="tip-list">' + sites.map((x) => `<li>${esc(x.name)} <span>${esc(x.kind)}${x.population ? ' · ' + fmtInt(x.population) + '명' : ''}</span></li>`).join('') + '</ul>'
      : '<div class="tip-desc">아직 시설이 없다.</div>';
    return `<b>${esc(b.name)}</b> · ${esc(b.kind)} · ${orbit}${moons.length ? `<br>위성: ${moons.map((m) => esc(m.name)).join(', ')}` : ''}<div class="tip-desc">${esc(b.desc)}</div>${list}`;
  }
}
