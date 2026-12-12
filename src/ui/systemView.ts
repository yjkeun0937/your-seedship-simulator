// 항성계 미리보기(0.3.3의 systemView를 옮김, v0.16.1): 별 정보 줄 + 로그 거리 그림(SVG) + 천체 표.
// 읽기 전용이다. 시뮬레이션 값은 건드리지 않는다.

import type { SystemSpec } from '../sim/starsystem';
import { fmtKo, h, s } from './dom';

/** 분광형 첫 글자로 별 색 */
function starColor(type: string): string {
  const c = type.trim().charAt(0).toUpperCase();
  return ({ F: '#f8f7ff', G: '#fff4ea', K: '#ffd2a1', M: '#ffb56c' } as Record<string, string>)[c] ?? '#ffe9c4';
}

export function systemView(sp: SystemSpec): HTMLElement {
  const W = 900;
  const H = 120;
  const line = sp.bodies.filter((b) => b.kind !== '위성' && b.kind !== '항성');
  const au = (b: (typeof line)[number]) => (b.orbitRangeAU ? Math.sqrt(b.orbitRangeAU[0] * b.orbitRangeAU[1]) : (b.orbitAU ?? 1));
  const minA = Math.min(...line.map(au)) * 0.6;
  const maxA = Math.max(...line.map(au)) * 1.4;
  const x = (a: number) => 70 + ((Math.log(a) - Math.log(minA)) / (Math.log(maxA) - Math.log(minA))) * (W - 100);
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'sys-svg' });
  const hz = Math.sqrt(sp.star.lumSun);
  svg.append(
    s('rect', { x: x(hz * 0.85), y: 10, width: Math.max(4, x(hz * 1.35) - x(hz * 0.85)), height: H - 34, class: 'hz-band' }),
    s('text', { x: x(hz), y: 22, class: 'sys-note', 'text-anchor': 'middle' }, '거주 가능 영역'),
    s('line', { x1: 30, x2: W - 10, y1: 56, y2: 56, class: 'sys-axis' }),
    s('circle', { cx: 28, cy: 56, r: 16, fill: starColor(sp.star.type) }),
    s('text', { x: 28, y: 96, class: 'sys-label', 'text-anchor': 'middle' }, sp.star.name),
  );
  for (const b of line) {
    const cx = x(au(b));
    if (b.kind === '소행성대' && b.orbitRangeAU) {
      const [a0, a1] = b.orbitRangeAU;
      svg.append(s('line', { x1: x(a0), x2: x(a1), y1: 56, y2: 56, class: 'sys-belt' }));
    } else {
      const g = Number(sp.phys[b.id]?.gravity_g ?? 1);
      const r = b.kind === '가스 행성' ? 9 : b.kind === '얼음 행성' ? 7 : 4 + Math.min(3, g * 2.5);
      const cls = b.habitable ? 'p-ocean' : b.kind === '가스 행성' ? 'p-gas' : b.kind === '얼음 행성' ? 'p-ice' : 'p-rock';
      svg.append(s('circle', { cx, cy: 56, r, class: `${cls}${b.id === sp.home ? ' p-home' : ''}` }));
      sp.bodies.filter((mn) => mn.parent === b.id).forEach((mn, i) => svg.append(s('circle', { cx: cx + (i - 0.5) * 7, cy: 56 + r + 7, r: 2.2, class: 'p-moon' }, s('title', {}, mn.name))));
    }
    svg.append(s('text', { x: cx, y: 96, class: `sys-label${b.id === sp.home ? ' home' : ''}`, 'text-anchor': 'middle' }, b.name));
    svg.append(s('text', { x: cx, y: 110, class: 'sys-note', 'text-anchor': 'middle' }, `${Math.round(au(b) * 100) / 100} AU`));
  }
  const rows = sp.bodies.filter((b) => b.kind !== '항성').map((b) => {
    const ph = sp.phys[b.id] ?? {};
    const facts = [
      ph.class && ph.class !== '거대 행성' ? ph.class : '',
      ph.gravity_g ? `${ph.gravity_g}G` : '',
      ph.dv_surface_orbit_kms ? `궤도까지 Δv ${ph.dv_surface_orbit_kms} km/s` : '',
      ph.arable_km2 ? `농경 가능 ${fmtKo(ph.arable_km2)} km²` : '',
      (ph.resources ?? []).join('·'),
    ].filter(Boolean).join(' · ');
    return h('tr', { class: b.id === sp.home ? 'home' : '' },
      h('td', {}, `${b.kind === '위성' ? '└ ' : ''}${b.name}${b.id === sp.home ? ' ★' : ''}`),
      h('td', {}, b.typeLabel),
      h('td', { class: 'muted' }, facts));
  });
  return h('div', { class: 'sys-view' },
    h('p', {}, h('b', {}, sp.star.name), ` · ${sp.star.type} · 질량 ${sp.star.massSun} M☉ · 광도 ${sp.star.lumSun} L☉ — `, h('span', { class: 'muted' }, sp.star.desc)),
    svg,
    h('table', { class: 'body-table' }, ...rows),
    h('p', { class: 'muted small' }, '★ 첫 거주지 후보. 실제 첫 거주지는 이야기 속에서 정해질 수도 있다.'));
}
