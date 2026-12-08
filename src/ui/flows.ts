// 수송 흐름(v0.13): 엔진이 남긴 거점별 순수지(transport.net)로 '어디서 어디로 얼마나'를 어림한다.
// 엔진의 수송 계산(7-2)과 같은 순서로 맞춘다: 천체계 안에서 잉여와 부족을 비율대로 맞추고, 남는 것은 천체계 사이에서 맞춘다.
// 비축에서 꺼내거나 비축으로 넣는 몫(맞출 상대가 없는 몫)은 화살표로 그리지 않는다.
// 추진제는 화물 1당 경로 비용(올림 u + 내림 d, 천체계를 넘으면 전이 t)으로 어림한다(엘리베이터·질량 투사기는 무시).

import { RES_IDS, RES_MASS, type ResId } from '../sim/data';
import { locKey, systemOf } from '../sim/model';
import type { Base, SimState } from '../sim/types';

export interface RouteFlow {
  from: string;
  to: string;
  /** 자원별 양(월) */
  res: Partial<Record<ResId, number>>;
  /** 질량(t/월) */
  t: number;
  /** 추진제 어림(월) */
  prop: number;
  /** 천체계를 넘는다 */
  cross: boolean;
}

export function transportFlows(s: SimState): RouteFlow[] {
  const net = s.transport.net;
  if (!net) return [];
  const byId = new Map(s.bases.map((b) => [b.id, b]));
  const routes = new Map<string, RouteFlow>();
  const w = s.world;
  const cost = (b: Base, dir: 'u' | 'd') => w.cost[locKey(b)]?.[dir] ?? 0;
  const add = (a: Base, b: Base, r: ResId, amt: number, cross: boolean) => {
    if (amt < 1e-6 || a.id === b.id) return;
    const key = `${a.id}>${b.id}`;
    let f = routes.get(key);
    if (!f) routes.set(key, (f = { from: a.id, to: b.id, res: {}, t: 0, prop: 0, cross }));
    const t = amt * RES_MASS[r];
    f.res[r] = (f.res[r] ?? 0) + amt;
    f.t += t;
    const sa = systemOf(s, a);
    const sb = systemOf(s, b);
    f.prop += t * (cost(a, 'u') + cost(b, 'd') + (sa === sb ? 0 : (w.transfer[sa] ?? 0) + (w.transfer[sb] ?? 0)));
  };
  for (const r of RES_IDS) {
    const bySys = new Map<string, { b: Base; n: number }[]>();
    for (const [id, row] of Object.entries(net)) {
      const n = row[r];
      const b = byId.get(id);
      if (!n || !b) continue;
      const sys = systemOf(s, b);
      const arr = bySys.get(sys) ?? [];
      arr.push({ b, n });
      bySys.set(sys, arr);
    }
    const left: { b: Base; n: number; sys: string }[] = [];
    for (const [sys, arr] of bySys) {
      const pos = arr.filter((x) => x.n > 0);
      const neg = arr.filter((x) => x.n < 0);
      const P = pos.reduce((a, x) => a + x.n, 0);
      const N = -neg.reduce((a, x) => a + x.n, 0);
      const matched = Math.min(P, N);
      if (matched > 0) for (const p of pos) for (const q of neg) add(p.b, q.b, r, (matched * (p.n / P) * -q.n) / N, false);
      // 천체계 사이로 넘길 몫: 잉여는 잉여 거점에, 부족은 부족 거점에 비율대로
      if (P > N) for (const p of pos) left.push({ b: p.b, n: ((P - N) * p.n) / P, sys });
      else if (N > P) for (const q of neg) left.push({ b: q.b, n: ((N - P) * q.n) / N, sys });
    }
    const sup = left.filter((x) => x.n > 0);
    const dem = left.filter((x) => x.n < 0);
    const S = sup.reduce((a, x) => a + x.n, 0);
    const D = -dem.reduce((a, x) => a + x.n, 0);
    const m2 = Math.min(S, D);
    if (m2 > 0) for (const p of sup) for (const q of dem) if (p.sys !== q.sys) add(p.b, q.b, r, (m2 * (p.n / S) * -q.n) / D, true);
  }
  return [...routes.values()].sort((a, b) => b.t - a.t);
}
