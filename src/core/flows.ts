// 에너지·자원 흐름을 거주지별 생산과 소비의 차이로 계산한다.
// - 남는 곳(생산 > 소비)에서 모자라는 곳(소비 > 생산)으로 보낸다.
// - 보낼 곳을 고르는 순서: ① 기록에 적힌 경로 ② 같은 천체(위성·궤도 포함) ③ 궤도가 가까운 곳.
// - 실제 수송 경로는 기록에 없으므로 '추정'이다. 그림과 상세 내역에도 그렇게 적는다.

import { STAR_BODY, type Body, type Flow, type PlayRecord, type Site } from './types';

export type FlowKind = '에너지' | '자원';

export interface DerivedFlow {
  from: string; // site id
  to: string; // site id
  kind: FlowKind;
  amount: number; // W 또는 t/년
  /** 기록에 적힌 경로를 따랐는가 */
  declared: boolean;
}

/** 위성은 모천체로 올린 '선 위 천체' */
export function lineBodyId(rec: PlayRecord, bodyId: string): string {
  const b = rec.system.bodies.find((x) => x.id === bodyId);
  if (b?.kind === '위성' && b.parent) return b.parent;
  return bodyId;
}

function orbitOf(rec: PlayRecord, bodyId: string): number {
  if (bodyId === STAR_BODY) return 0.05; // 항성 둘레
  const b: Body | undefined = rec.system.bodies.find((x) => x.id === lineBodyId(rec, bodyId));
  if (!b) return 1;
  if (b.orbitRangeAU) return Math.sqrt(b.orbitRangeAU[0] * b.orbitRangeAU[1]);
  return b.orbitAU ?? 1;
}

export function deriveFlows(rec: PlayRecord, sites: Site[], declared: Flow[]): DerivedFlow[] {
  const out: DerivedFlow[] = [];
  const kinds: [FlowKind, (s: Site) => number][] = [
    ['에너지', (s) => s.energyProdW - s.energyUseW],
    ['자원', (s) => s.resProdTpy - s.resUseTpy],
  ];
  for (const [kind, net] of kinds) {
    const supply = new Map<string, number>();
    const demand: [Site, number][] = [];
    for (const s of sites) {
      const n = net(s);
      if (n > 0) supply.set(s.id, n);
      else if (n < 0) demand.push([s, -n]);
    }
    demand.sort((p, q) => q[1] - p[1]);
    const routes = new Set(declared.filter((f) => f.kind === kind).map((f) => `${f.from}>${f.to}`));
    const byId = new Map(sites.map((s) => [s.id, s]));
    for (const [dst, need0] of demand) {
      let need = need0;
      const cands = [...supply.keys()]
        .map((id) => byId.get(id)!)
        .sort((p, q) => rank(p) - rank(q) || (supply.get(q.id) ?? 0) - (supply.get(p.id) ?? 0));
      function rank(src: Site): number {
        if (routes.has(`${src.id}>${dst.id}`)) return 0;
        if (lineBodyId(rec, src.body) === lineBodyId(rec, dst.body)) return 1;
        return 2 + Math.abs(Math.log(orbitOf(rec, src.body) / orbitOf(rec, dst.body)));
      }
      for (const src of cands) {
        if (need <= 0) break;
        const have = supply.get(src.id) ?? 0;
        if (have <= 0) continue;
        const x = Math.min(have, need);
        out.push({ from: src.id, to: dst.id, kind, amount: x, declared: routes.has(`${src.id}>${dst.id}`) });
        supply.set(src.id, have - x);
        need -= x;
      }
    }
  }
  // 아주 작은 흐름(해당 종류 전체의 0.5% 미만)은 버린다
  const total = (k: FlowKind) => out.filter((f) => f.kind === k).reduce((a, f) => a + f.amount, 0);
  const te = total('에너지');
  const tr = total('자원');
  return out.filter((f) => f.amount >= (f.kind === '에너지' ? te : tr) * 0.005);
}

/** 선 위 천체끼리 묶은 흐름(같은 천체 안의 흐름은 뺀다) */
export function aggregateByBody(rec: PlayRecord, sites: Site[], flows: DerivedFlow[]): DerivedFlow[] {
  const byId = new Map(sites.map((s) => [s.id, s]));
  const m = new Map<string, DerivedFlow>();
  for (const f of flows) {
    const a = lineBodyId(rec, byId.get(f.from)!.body);
    const b = lineBodyId(rec, byId.get(f.to)!.body);
    if (a === b) continue;
    const k = `${a}>${b}>${f.kind}`;
    const cur = m.get(k);
    if (cur) cur.amount += f.amount;
    else m.set(k, { from: a, to: b, kind: f.kind, amount: f.amount, declared: f.declared });
  }
  return [...m.values()];
}
