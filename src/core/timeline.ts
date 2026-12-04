// 재생 중 '지금 이 날'의 상태를 구한다.
// 구간 끝 상태들 사이를 보간한다: 인구는 직선, 에너지·생산·산업은 로그(지수 성장).
// 거주지·기지는 그 거주지를 처음 언급한 사건이 지나간 뒤, 언급이 없으면 구간이 끝날 때 나타난다.

import type { AnchorKey, BodyEnv, PlayRecord, Site, State, Flow, Vital } from './types';
import { foodParams, sitesFood } from './food';

export interface Snapshot {
  day: number;
  segIndex: number;
  population: State['population'];
  awake: number;
  vital: Vital;
  drones: number;
  energyW: number;
  productionTpy: number;
  industryOutTpy: number;
  industryT: number;
  energyUse: Record<string, number>;
  resourceUse: Record<string, number>;
  industryUse: Record<string, number>;
  society: State['society'];
  sites: Site[];
  flows: Flow[];
  /** 0.2: 천체별 현재 환경 */
  environment: Record<string, BodyEnv>;
  /** 0.3: 식량(식량을 다루는 판만). 생산·수요 t/년, 비축 t, 자급률 = 생산 ÷ 수요 */
  food?: { prodTpy: number; demandTpy: number; stockT: number; ratio: number; shortage: number };
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerpLog = (a: number, b: number, t: number) => (a > 0 && b > 0 ? Math.exp(lerp(Math.log(a), Math.log(b), t)) : lerp(a, b, t));
const lerpMap = (a: Record<string, number>, b: Record<string, number>, t: number) => {
  const out: Record<string, number> = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) out[k] = lerpLog(a[k] ?? 0, b[k] ?? 0, t);
  return out;
};
const SITE_NUM = ['energyProdW', 'energyUseW', 'resProdTpy', 'resUseTpy', 'indOutTpy', 'indUseTpy', 'industryT', 'drones'] as const;

export class Timeline {
  readonly endDay: number;
  /** 구간 i 시작 상태 = i-1 구간 끝 상태 */
  private starts: State[];
  /** 거주지 id → 처음 나타나는 날 */
  private siteAppear = new Map<string, number>();

  constructor(readonly rec: PlayRecord) {
    this.starts = rec.segments.map((_, i) => (i === 0 ? rec.initialState : rec.segments[i - 1].endState));
    this.endDay = rec.segments[rec.segments.length - 1].endDay;
    for (const s of rec.initialState.sites) this.siteAppear.set(s.id, 0);
    for (const seg of rec.segments) {
      for (const ev of seg.events) {
        for (const id of ev.sites ?? []) if (!this.siteAppear.has(id)) this.siteAppear.set(id, ev.day);
      }
      for (const s of seg.endState.sites) if (!this.siteAppear.has(s.id)) this.siteAppear.set(s.id, seg.endDay);
    }
  }

  /**
   * 구간 i 안에서 key 값의 보간. 기준점(anchors)이 있으면 그 점들을 차례로 지난다.
   * logScale이면 로그 보간(지수 성장), 아니면 직선 보간.
   */
  private curve(i: number, key: AnchorKey, d: number, va: number, vb: number, logScale: boolean): number {
    const seg = this.rec.segments[i];
    const pts: [number, number][] = [[seg.startDay, va]];
    for (const an of (seg.anchors ?? []).filter((x) => x.key === key).sort((x, y) => x.day - y.day)) {
      if (an.day > seg.startDay && an.day < seg.endDay) pts.push([an.day, an.value]);
    }
    pts.push([seg.endDay, vb]);
    for (let k = 0; k < pts.length - 1; k++) {
      const [d0, v0] = pts[k];
      const [d1, v1] = pts[k + 1];
      if (d <= d1 || k === pts.length - 2) {
        const tt = d1 > d0 ? Math.max(0, Math.min(1, (d - d0) / (d1 - d0))) : 1;
        return logScale ? lerpLog(v0, v1, tt) : lerp(v0, v1, tt);
      }
    }
    return vb;
  }

  segmentIndexAt(day: number): number {
    const segs = this.rec.segments;
    for (let i = 0; i < segs.length; i++) if (day < segs[i].endDay) return i;
    return segs.length - 1;
  }

  at(day: number): Snapshot {
    const d = Math.max(0, Math.min(day, this.endDay));
    const i = this.segmentIndexAt(d);
    const seg = this.rec.segments[i];
    const a = this.starts[i];
    const b = seg.endState;
    const t = (d - seg.startDay) / (seg.endDay - seg.startDay);

    const pc = (k: 'adults' | 'children' | 'dormant' | 'elderly') =>
      Math.round(this.curve(i, `population.${k}`, d, a.population[k], b.population[k], false));
    const population = { adults: pc('adults'), children: pc('children'), dormant: pc('dormant'), elderly: pc('elderly') };
    const awake = population.adults + population.children + population.elderly;

    // 거주지: 시작 상태 + 이미 나타난 새 거주지. 수치는 보간.
    const byIdA = new Map(a.sites.map((s) => [s.id, s]));
    const sites: Site[] = [];
    for (const sb of b.sites) {
      const appear = this.siteAppear.get(sb.id) ?? seg.endDay;
      if (appear > d) continue;
      const sa = byIdA.get(sb.id);
      if (sa) {
        const x: Site = { ...sb, population: Math.round(lerp(sa.population, sb.population, t)) };
        for (const k of SITE_NUM) x[k] = lerpLog(sa[k], sb[k], t);
        if (sb.foodProdTpy !== undefined || sa.foodProdTpy !== undefined) x.foodProdTpy = lerpLog(sa.foodProdTpy ?? 0, sb.foodProdTpy ?? 0, t);
        x.drones = Math.round(x.drones);
        sites.push(x);
      } else {
        // 새로 생긴 곳: 나타난 날부터 끝 상태까지 키운다.
        const t2 = seg.endDay > appear ? (d - appear) / (seg.endDay - appear) : 1;
        const x: Site = { ...sb, population: Math.round(sb.population * t2) };
        for (const k of SITE_NUM) x[k] = sb[k] * Math.max(0.05, t2);
        if (sb.foodProdTpy !== undefined) x.foodProdTpy = sb.foodProdTpy * Math.max(0.05, t2);
        x.drones = Math.round(x.drones);
        sites.push(x);
      }
    }
    // 이번 구간에 사라지는 곳은 구간 끝까지 보인다.
    for (const sa of a.sites) if (!b.sites.some((s) => s.id === sa.id)) sites.push(sa);

    // 생산은 전체 합계(양 끝 사이 로그 보간)에 맞춰 거주지 값을 비례 조정한다.
    // 새 거주지가 구간 중간에 나타나도 합계가 출렁이지 않는다.
    const norm = (k: 'energyProdW' | 'resProdTpy' | 'indOutTpy' | 'drones' | 'industryT', total: number) => {
      const cur = sites.reduce((acc, x) => acc + x[k], 0);
      if (cur > 0 && total > 0) for (const x of sites) x[k] *= total / cur;
    };
    const eInterp = this.curve(i, 'energyW', d, a.energyW, b.energyW, true);
    const rInterp = this.curve(i, 'productionTpy', d, a.productionTpy, b.productionTpy, true);
    const iInterp = this.curve(i, 'industryOutTpy', d, a.industryOutTpy, b.industryOutTpy, true);
    norm('energyProdW', eInterp);
    norm('resProdTpy', rInterp);
    norm('indOutTpy', iInterp);
    norm('industryT', this.curve(i, 'industryT', d, a.industryT, b.industryT, true));
    norm('drones', this.curve(i, 'drones', d, a.drones, b.drones, true));
    for (const x of sites) x.drones = Math.round(x.drones);

    // 소비/생산 비율을 양 끝 상태 사이에서 보간해, 거주지 소비 합이 생산을 넘지 않게 맞춘다.
    const ratio = (st: State, use: 'energyUseW' | 'resUseTpy' | 'indUseTpy', prod: 'energyProdW' | 'resProdTpy' | 'indOutTpy') => {
      const u = st.sites.reduce((acc, x) => acc + (x[use] ?? 0), 0);
      const p = st.sites.reduce((acc, x) => acc + x[prod], 0);
      return p > 0 ? Math.min(1, u / p) : 0;
    };
    const fit = (use: 'energyUseW' | 'resUseTpy' | 'indUseTpy', prod: 'energyProdW' | 'resProdTpy' | 'indOutTpy') => {
      const target = lerp(ratio(a, use, prod), ratio(b, use, prod), t) * sites.reduce((acc, x) => acc + x[prod], 0);
      const cur = sites.reduce((acc, x) => acc + x[use], 0);
      if (cur > 0 && target > 0) for (const x of sites) x[use] *= target / cur;
    };
    fit('energyUseW', 'energyProdW');
    fit('resUseTpy', 'resProdTpy');
    fit('indUseTpy', 'indOutTpy');

    // 합계는 거주지 값의 합으로 맞춘다(보간 방식 차이로 생기는 어긋남을 없앤다).
    const sumOf = (k: (typeof SITE_NUM)[number]) => sites.reduce((acc, x) => acc + x[k], 0);
    const energyW = sumOf('energyProdW');
    const productionTpy = sumOf('resProdTpy');
    const industryOutTpy = sumOf('indOutTpy');
    const scaleMap = (m: Record<string, number>, total: number) => {
      const tot = Object.values(m).reduce((x, y) => x + y, 0);
      if (tot <= 0) return m;
      const f = total / tot;
      const out: Record<string, number> = {};
      for (const [k, v] of Object.entries(m)) out[k] = v * f;
      return out;
    };
    const eUseA = lerpMap(a.energyUse, b.energyUse, t);
    const rUseA = lerpMap(a.resourceUse, b.resourceUse, t);
    const iUseA = lerpMap(a.industryUse, b.industryUse, t);
    const shareOf = (m: Record<string, number>, prod: number) => Object.values(m).reduce((x, y) => x + y, 0) / Math.max(prod, 1e-12);

    const visible = new Set(sites.map((s) => s.id));
    const flows = (t < 1 ? mergeFlows(a.flows, b.flows) : b.flows).filter((f) => visible.has(f.from) && visible.has(f.to));

    return {
      day: d,
      segIndex: i,
      population,
      awake,
      vital: {
        birthsWomb: lerp(a.vital.birthsWomb, b.vital.birthsWomb, t),
        birthsNatural: lerp(a.vital.birthsNatural, b.vital.birthsNatural, t),
        thawed: lerp(a.vital.thawed, b.vital.thawed, t),
        deaths: lerp(a.vital.deaths, b.vital.deaths, t),
        ...(b.vital.deathsAging !== undefined ? { deathsAging: lerp(a.vital.deathsAging ?? 0, b.vital.deathsAging, t) } : {}),
        ...(b.vital.departed !== undefined ? { departed: lerp(a.vital.departed ?? 0, b.vital.departed, t) } : {}),
      },
      drones: Math.round(sumOf('drones')),
      energyW,
      productionTpy,
      industryOutTpy,
      industryT: sumOf('industryT'),
      energyUse: scaleMap(eUseA, energyW * Math.min(1, shareOf(eUseA, eInterp))),
      resourceUse: scaleMap(rUseA, productionTpy * Math.min(1, shareOf(rUseA, rInterp))),
      industryUse: scaleMap(iUseA, industryOutTpy * Math.min(1, shareOf(iUseA, iInterp))),
      society: {
        cohesion: lerp(a.society.cohesion, b.society.cohesion, t),
        morale: lerp(a.society.morale, b.society.morale, t),
        ...(b.society.axes ? { axes: b.society.axes } : {}),
      },
      sites,
      flows,
      environment: lerpEnv(a.environment ?? {}, b.environment ?? {}, t),
      ...(b.foodStockT !== undefined ? { food: this.foodAt(a, b, t, awake, sites, seg.food?.shortage ?? 0) } : {}),
    };
  }

  /** 0.3: 식량. 생산은 거점 합(로그 보간), 수요는 그날 깨어 있는 인구 × 1인당 소요, 비축은 직선 보간 */
  private foodAt(a: State, b: State, t: number, awake: number, sites: Site[], shortage: number) {
    const per = foodParams(this.rec).perCapitaTpy;
    const prodTpy = sites.some((x) => x.foodProdTpy !== undefined) ? sitesFood({ sites } as State) : lerpLog(a.foodProdTpy ?? 0, b.foodProdTpy ?? 0, t);
    const demandTpy = awake * per;
    const stockT = lerp(a.foodStockT ?? b.foodStockT ?? 0, b.foodStockT ?? 0, t);
    return { prodTpy, demandTpy, stockT, ratio: demandTpy > 0 ? prodTpy / demandTpy : Infinity, shortage: stockT <= 0.5 ? shortage : 0 };
  }

  /** 통계 그래프용: 0일부터 day까지 n개 표본 */
  series(day: number, n = 120): Snapshot[] {
    const end = Math.max(1, Math.min(day, this.endDay));
    const out: Snapshot[] = [];
    for (let k = 0; k <= n; k++) out.push(this.at((end * k) / n));
    return out;
  }
}

/** 환경 보간: 숫자는 직선으로, 말은 구간 절반을 지나면 바뀐다 */
function lerpEnv(a: Record<string, BodyEnv>, b: Record<string, BodyEnv>, t: number): Record<string, BodyEnv> {
  const out: Record<string, BodyEnv> = {};
  for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const ea = a[id] ?? {};
    const eb = b[id] ?? ea;
    const e: BodyEnv = {};
    for (const k of new Set([...Object.keys(ea), ...Object.keys(eb)])) {
      const va = ea[k] ?? eb[k];
      const vb = eb[k] ?? ea[k];
      e[k] = typeof va === 'number' && typeof vb === 'number' ? lerp(va, vb, t) : t < 0.5 ? va : vb;
    }
    out[id] = e;
  }
  return out;
}

function mergeFlows(a: Flow[], b: Flow[]): Flow[] {
  const key = (f: Flow) => `${f.from}>${f.to}>${f.kind}`;
  const m = new Map<string, Flow>();
  for (const f of a) m.set(key(f), f);
  for (const f of b) m.set(key(f), f);
  return [...m.values()];
}
