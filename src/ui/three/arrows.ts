// 이동 화살표: 화면 좌표에서 곡선을 고르고 SVG로 그린다.
// 겹침을 줄이려고, 화살표마다 휘는 정도와 방향 후보 몇 가지를 시험해
// 이미 그린 곡선과의 교차, 다른 천체에 가까이 지나감, 같은 두 점을 잇는 곡선과 겹침이 가장 적은 것을 고른다.

import { s } from '../dom';
import { attachTip } from '../tooltip';

export interface ScreenNode {
  x: number;
  y: number;
  r: number; // 화면에서의 반지름(px)
}

export interface ArrowSpec {
  from: string;
  to: string;
  color: string;
  /** 굵기 기준값(같은 종류끼리 비교) */
  weight: number;
  group: string; // 굵기를 비교할 묶음(에너지, 자원, 사람)
  tip: () => string;
}

type P = [number, number];

function quad(a: P, c: P, b: P, n: number): P[] {
  const out: P[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    out.push([u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]);
  }
  return out;
}

function segIntersect(p1: P, p2: P, p3: P, p4: P): boolean {
  const d = (p2[0] - p1[0]) * (p4[1] - p3[1]) - (p2[1] - p1[1]) * (p4[0] - p3[0]);
  if (Math.abs(d) < 1e-9) return false;
  const ua = ((p4[0] - p3[0]) * (p1[1] - p3[1]) - (p4[1] - p3[1]) * (p1[0] - p3[0])) / d;
  const ub = ((p2[0] - p1[0]) * (p1[1] - p3[1]) - (p2[1] - p1[1]) * (p1[0] - p3[0])) / d;
  return ua > 0.02 && ua < 0.98 && ub > 0.02 && ub < 0.98;
}

function crossings(a: P[], b: P[]): number {
  let n = 0;
  for (let i = 1; i < a.length; i++) for (let j = 1; j < b.length; j++) if (segIntersect(a[i - 1], a[i], b[j - 1], b[j])) n++;
  return n;
}

function meanDist(a: P[], b: P[]): number {
  let sum = 0;
  for (const p of a) {
    let m = Infinity;
    for (const q of b) m = Math.min(m, Math.hypot(p[0] - q[0], p[1] - q[1]));
    sum += m;
  }
  return sum / a.length;
}

/** 점 목록의 앞뒤를 노드 가장자리까지 잘라 낸다 */
function trim(pts: P[], a: ScreenNode, b: ScreenNode): P[] {
  const ra = a.r + 6;
  const rb = b.r + 8;
  let i0 = 0;
  while (i0 < pts.length - 2 && Math.hypot(pts[i0][0] - a.x, pts[i0][1] - a.y) < ra) i0++;
  let i1 = pts.length - 1;
  while (i1 > i0 + 1 && Math.hypot(pts[i1][0] - b.x, pts[i1][1] - b.y) < rb) i1--;
  return pts.slice(i0, i1 + 1);
}

const K = [0.22, 0.38, -0.22, 0.55, -0.38, 0.72, -0.55];

export function drawArrows(layer: SVGGElement, arrows: ArrowSpec[], nodes: Map<string, ScreenNode>, center: P): void {
  const placed: { pts: P[]; pair: string; k: number }[] = [];
  const maxBy = new Map<string, number>();
  for (const a of arrows) maxBy.set(a.group, Math.max(maxBy.get(a.group) ?? 0, a.weight));
  const order = [...arrows].sort((p, q) => q.weight / (maxBy.get(q.group) || 1) - p.weight / (maxBy.get(p.group) || 1));
  const phase = -((performance.now() / 1000) % 1.2);

  for (const ar of order) {
    const A = nodes.get(ar.from);
    const B = nodes.get(ar.to);
    if (!A || !B) continue;
    const ax = A.x;
    const ay = A.y;
    const bx = B.x;
    const by = B.y;
    const L = Math.hypot(bx - ax, by - ay);
    if (L < A.r + B.r + 12) continue;
    const mx = (ax + bx) / 2;
    const my = (ay + by) / 2;
    let nx = -(by - ay) / L;
    let ny = (bx - ax) / L;
    // 기본 방향: 항성(화면 중심 기준점)에서 먼 쪽으로 휜다
    if (nx * (mx - center[0]) + ny * (my - center[1]) < 0) {
      nx = -nx;
      ny = -ny;
    }
    const pair = [ar.from, ar.to].sort().join('|');
    let best: { pts: P[]; score: number; k: number } | null = null;
    for (const k of K) {
      if (placed.some((p) => p.pair === pair && Math.abs(p.k - k) < 0.05)) continue;
      const c: P = [mx + nx * k * L, my + ny * k * L];
      const pts = quad([ax, ay], c, [bx, by], 24);
      let score = Math.abs(k) * 2;
      for (const p of placed) {
        score += crossings(pts, p.pts) * 10;
        if (meanDist(pts, p.pts) < 10) score += 12;
      }
      for (const [id, n] of nodes) {
        if (id === ar.from || id === ar.to) continue;
        for (const q of pts) if (Math.hypot(q[0] - n.x, q[1] - n.y) < n.r + 10) score += 3;
      }
      if (!best || score < best.score) best = { pts, score, k };
    }
    if (!best) continue;
    placed.push({ pts: best.pts, pair, k: best.k });
    const pts = trim(best.pts, A, B);
    const d = 'M' + pts.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' L');
    const w = 1.3 + 3.2 * Math.sqrt(Math.max(0, ar.weight) / (maxBy.get(ar.group) || 1));
    layer.append(
      s('path', { d, class: 'flow', stroke: ar.color, 'stroke-width': w.toFixed(2), 'marker-end': 'url(#m-arrow3d)', style: `animation-delay:${phase.toFixed(3)}s` }),
    );
    const hit = s('path', { d, class: 'flow-hit' });
    attachTip(hit, ar.tip);
    layer.append(hit);
  }
}
