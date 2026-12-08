// 이동 화살표: 화면 좌표에서 곡선을 고르고 SVG로 그린다.
// 겹침을 줄이려고, 화살표마다 휘는 정도와 방향 후보 몇 가지를 시험해
// 이미 그린 곡선과의 교차, 다른 천체에 가까이 지나감이 가장 적은 것을 고른다.
// 같은 두 점을 잇는 화살표 여럿은 한 곡선을 기준으로 나란히(평행하게) 그린다.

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

const K = [0.18, 0.32, -0.18, 0.48, -0.32, 0.66, -0.48];
const KIND_ORDER = ['기본 자원', '파생 자원', '식량·소비재', '사람', '탐사'];

/** 곡선을 법선 방향으로 d만큼 평행 이동한다 */
function offsetCurve(pts: P[], d: number): P[] {
  if (Math.abs(d) < 0.01) return pts.map((p) => [p[0], p[1]] as P);
  return pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [p[0] - ((b[1] - a[1]) / L) * d, p[1] + ((b[0] - a[0]) / L) * d] as P;
  });
}

const widthOf = (ar: ArrowSpec, maxBy: Map<string, number>) => 1.3 + 3.2 * Math.sqrt(Math.max(0, ar.weight) / (maxBy.get(ar.group) || 1));

/**
 * 0.3.3: 묶음마다 지난번에 휜 쪽(a→b 기준 왼쪽 +1 / 오른쪽 −1)을 기억한다.
 * 공전·포커스로 화면 위치가 조금씩 움직이면 '중심에서 먼 쪽' 판정이 곡선 바로 위에서 오락가락해
 * 화살표가 짧은 주기로 위·아래로 번갈아 휘었다. 지난번과 반대로 휘려면 점수가 충분히 나아야 한다.
 */
const lastSide = new Map<string, { side: number; at: number }>();
const SIDE_KEEP = 8;

export function drawArrows(layer: SVGGElement, arrows: ArrowSpec[], nodes: Map<string, ScreenNode>, center: P): void {
  const placed: P[][] = [];
  const maxBy = new Map<string, number>();
  for (const a of arrows) maxBy.set(a.group, Math.max(maxBy.get(a.group) ?? 0, a.weight));
  const rel = (a: ArrowSpec) => a.weight / (maxBy.get(a.group) || 1);

  // 같은 두 점을 잇는 화살표(방향·종류가 달라도)는 한 묶음으로 나란히 그린다
  const pairs = new Map<string, { a: string; b: string; list: ArrowSpec[] }>();
  for (const ar of arrows) {
    if (!nodes.has(ar.from) || !nodes.has(ar.to)) continue;
    const [a, b] = [ar.from, ar.to].sort();
    const key = `${a}|${b}`;
    if (!pairs.has(key)) pairs.set(key, { a, b, list: [] });
    pairs.get(key)!.list.push(ar);
  }
  const groups = [...pairs.values()].sort((p, q) => Math.max(...q.list.map(rel)) - Math.max(...p.list.map(rel)));
  const phase = -((performance.now() / 1000) % 1.2);

  for (const g of groups) {
    const A = nodes.get(g.a)!;
    const B = nodes.get(g.b)!;
    const ax = A.x;
    const ay = A.y;
    const bx = B.x;
    const by = B.y;
    const L = Math.hypot(bx - ax, by - ay);
    if (L < A.r + B.r + 12) continue;
    const mx = (ax + bx) / 2;
    const my = (ay + by) / 2;
    const n0x = -(by - ay) / L;
    const n0y = (bx - ax) / L;
    const key = `${g.a}|${g.b}`;
    const prev = lastSide.get(key);
    // 기본 방향: 항성(화면 중심 기준점)에서 먼 쪽으로 휜다. 지난번에 휜 쪽이 있으면 그쪽을 기본으로 둔다
    const away = n0x * (mx - center[0]) + n0y * (my - center[1]) < 0 ? -1 : 1;
    const base = prev ? prev.side : away;
    const nx = n0x * base;
    const ny = n0y * base;
    // 묶음의 가운데 곡선을 고른다
    let best: { pts: P[]; score: number; side: number } | null = null;
    for (const k of K) {
      const c: P = [mx + nx * k * L, my + ny * k * L];
      const pts = quad([ax, ay], c, [bx, by], 24);
      const side = Math.sign(k) * base;
      let score = Math.abs(k) * 2;
      if (side !== away) score += 1; // 중심 쪽으로 휘는 것은 조금 덜 좋다
      if (prev && side !== prev.side) score += SIDE_KEEP;
      for (const p of placed) {
        score += crossings(pts, p) * 10;
        if (meanDist(pts, p) < 10) score += 12;
      }
      for (const [id, n] of nodes) {
        if (id === g.a || id === g.b) continue;
        for (const q of pts) if (Math.hypot(q[0] - n.x, q[1] - n.y) < n.r + 10) score += 3;
      }
      if (!best || score < best.score) best = { pts, score, side };
    }
    if (!best) continue;
    lastSide.set(key, { side: best.side, at: performance.now() });

    // 묶음 안 순서: 종류, 방향
    const list = [...g.list].sort(
      (p, q) => KIND_ORDER.indexOf(p.group) - KIND_ORDER.indexOf(q.group) || (p.from === g.a ? 0 : 1) - (q.from === g.a ? 0 : 1),
    );
    const widths = list.map((ar) => widthOf(ar, maxBy));
    const GAP = 5;
    const total = widths.reduce((s0, w) => s0 + w, 0) + GAP * (list.length - 1);
    let cursor = -total / 2;
    list.forEach((ar, i) => {
      const off = cursor + widths[i] / 2;
      cursor += widths[i] + GAP;
      let pts = offsetCurve(best!.pts, off);
      placed.push(pts);
      const forward = ar.from === g.a;
      if (!forward) pts = pts.slice().reverse();
      pts = trim(pts, forward ? A : B, forward ? B : A);
      const d = 'M' + pts.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' L');
      layer.append(
        s('path', { d, class: 'flow', stroke: ar.color, 'stroke-width': widths[i].toFixed(2), 'marker-end': 'url(#m-arrow3d)', style: `animation-delay:${phase.toFixed(3)}s` }),
      );
      const hit = s('path', { d, class: 'flow-hit' });
      attachTip(hit, ar.tip);
      layer.append(hit);
    });
  }
}
