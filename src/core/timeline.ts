// 재생 중 '지금 이 날'의 상태를 구한다.
// 구간 끝 상태들 사이를 보간한다: 인구는 직선, 에너지·생산·산업은 로그(지수 성장).
// 거주지·기지는 그 거주지를 처음 언급한 사건이 지나간 뒤, 언급이 없으면 구간이 끝날 때 나타난다.

import type { PlayRecord, Site, State, Flow } from './types';

export interface Snapshot {
  day: number;
  segIndex: number;
  population: State['population'];
  awake: number;
  energyW: number;
  productionTpy: number;
  industryT: number;
  society: State['society'];
  sites: Site[];
  flows: Flow[];
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerpLog = (a: number, b: number, t: number) => (a > 0 && b > 0 ? Math.exp(lerp(Math.log(a), Math.log(b), t)) : lerp(a, b, t));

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

    const population = {
      adults: Math.round(lerp(a.population.adults, b.population.adults, t)),
      children: Math.round(lerp(a.population.children, b.population.children, t)),
      dormant: Math.round(lerp(a.population.dormant, b.population.dormant, t)),
      elderly: Math.round(lerp(a.population.elderly, b.population.elderly, t)),
    };
    const awake = population.adults + population.children + population.elderly;

    // 거주지: 시작 상태 + 이미 나타난 새 거주지. 수치는 보간.
    const byIdA = new Map(a.sites.map((s) => [s.id, s]));
    const sites: Site[] = [];
    for (const sb of b.sites) {
      const appear = this.siteAppear.get(sb.id) ?? seg.endDay;
      if (appear > d) continue;
      const sa = byIdA.get(sb.id);
      if (sa) {
        sites.push({
          ...sb,
          population: Math.round(lerp(sa.population, sb.population, t)),
          energyW: lerpLog(sa.energyW, sb.energyW, t),
          industryT: lerpLog(sa.industryT, sb.industryT, t),
        });
      } else {
        // 새로 생긴 곳: 나타난 날부터 끝 상태까지 키운다.
        const t2 = seg.endDay > appear ? (d - appear) / (seg.endDay - appear) : 1;
        sites.push({
          ...sb,
          population: Math.round(sb.population * t2),
          energyW: sb.energyW * Math.max(0.05, t2),
          industryT: sb.industryT * Math.max(0.05, t2),
        });
      }
    }
    // 이번 구간에 사라지는 곳은 구간 끝까지 보인다.
    for (const sa of a.sites) if (!b.sites.some((s) => s.id === sa.id)) sites.push(sa);

    const visible = new Set(sites.map((s) => s.id));
    const flows = (t < 1 ? mergeFlows(a.flows, b.flows) : b.flows).filter((f) => visible.has(f.from) && visible.has(f.to));

    return {
      day: d,
      segIndex: i,
      population,
      awake,
      energyW: lerpLog(a.energyW, b.energyW, t),
      productionTpy: lerpLog(a.productionTpy, b.productionTpy, t),
      industryT: lerpLog(a.industryT, b.industryT, t),
      society: {
        cohesion: lerp(a.society.cohesion, b.society.cohesion, t),
        morale: lerp(a.society.morale, b.society.morale, t),
      },
      sites,
      flows,
    };
  }

  /** 통계 그래프용: 0일부터 day까지 n개 표본 */
  series(day: number, n = 120): Snapshot[] {
    const end = Math.max(1, Math.min(day, this.endDay));
    const out: Snapshot[] = [];
    for (let k = 0; k <= n; k++) out.push(this.at((end * k) / n));
    return out;
  }
}

function mergeFlows(a: Flow[], b: Flow[]): Flow[] {
  const key = (f: Flow) => `${f.from}>${f.to}>${f.kind}`;
  const m = new Map<string, Flow>();
  for (const f of a) m.set(key(f), f);
  for (const f of b) m.set(key(f), f);
  return [...m.values()];
}
