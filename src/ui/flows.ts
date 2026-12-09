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

/**
 * 수송 화살표 유지(v0.14.3 → v0.14.4).
 * 엔진의 수송은 달마다 켜졌다 꺼지는 경로·자원이 많아(자재 조달·비축 출입) 화살표가 깜빡였다.
 * v0.14.3은 경로 단위로만 유지해, 같은 경로에서 자원 묶음(기본·파생·식량)이 달마다 바뀌면 여전히 깜빡였다.
 * 지금은 '경로 × 자원'마다 기억한다:
 * - 그 달 질량이 HOLD_MIN_T(t/월) 이상일 때만 '보였다'로 새로 기록한다(문턱 근처의 오락가락을 막는다)
 * - 마지막으로 보인 달부터 HOLD개월 동안 마지막 양으로 계속 그린다
 * - 반대 방향 같은 자원이 REV개월 이어지면 방향이 바뀐 것으로 보고 버린다
 * - 커서가 뒤로 가거나 한 번에 24개월 넘게 건너뛰면 기억을 비운다
 */
export class FlowHold {
  static HOLD = 3;
  static REV = 2;
  static HOLD_MIN_T = 0.05;
  private held = new Map<string, { m: number; amt: number; from: string; to: string; r: ResId }>();
  private run = new Map<string, { m: number; n: number }>();
  private lastM = -1;

  step(s: SimState): RouteFlow[] {
    if (s.m < this.lastM || s.m - this.lastM > 24) {
      this.held.clear();
      this.run.clear();
    }
    const newMonth = s.m !== this.lastM;
    this.lastM = s.m;
    for (const f of transportFlows(s)) {
      for (const [r, amt] of Object.entries(f.res) as [ResId, number][]) {
        if (amt * RES_MASS[r] < FlowHold.HOLD_MIN_T) continue;
        const k = `${f.from}>${f.to}|${r}`;
        this.held.set(k, { m: s.m, amt, from: f.from, to: f.to, r });
        if (newMonth) {
          const q = this.run.get(k);
          this.run.set(k, { m: s.m, n: q && q.m === s.m - 1 ? q.n + 1 : 1 });
        }
      }
    }
    const ids = new Set(s.bases.map((b) => b.id));
    const out = new Map<string, RouteFlow>();
    for (const [k, h] of this.held) {
      const rev = this.run.get(`${h.to}>${h.from}|${h.r}`);
      const flipped = h.m < s.m && !!rev && rev.m === s.m && rev.n >= FlowHold.REV;
      if (s.m - h.m > FlowHold.HOLD || flipped || !ids.has(h.from) || !ids.has(h.to)) {
        this.held.delete(k);
        continue;
      }
      const rk = `${h.from}>${h.to}`;
      let f = out.get(rk);
      if (!f) out.set(rk, (f = { from: h.from, to: h.to, res: {}, t: 0, prop: 0, cross: false }));
      f.res[h.r] = h.amt;
      f.t += h.amt * RES_MASS[h.r];
    }
    for (const k of [...this.run.keys()]) if (this.run.get(k)!.m < s.m - 1) this.run.delete(k);
    return [...out.values()].sort((a, b) => b.t - a.t);
  }
}
