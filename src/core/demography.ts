// 인구 연령 계산(0.2.1)
// AI는 출생·해동·사망(사고·질병 등) 누적값만 정하고, 성인·아동·노년의 나눔과 노화 사망은 코드가 계산한다.
// 사람을 한 명씩 따라가지 않고 '출생 연도 묶음'(1년 단위)의 인원만 센다.
//   - 아동: 성인 나이(기본 18세) 미만 / 노년: 노년 나이(기본 65세) 이상
//   - 해동자는 동면 중에는 나이를 먹지 않으며, 깨어날 때 thawAge 범위의 나이로 고르게 나뉜다.
//   - 노화 사망은 곰페르츠 사망률 μ(x) = A·e^(B·x)로 계산한다. A는 평균 수명에서 정한다.
//   - AI가 적은 사망(사고·질병)은 깨어 있는 사람에서 나이대 가중치로 뺀다.

import type { PlayRecord, State, ThawMix } from './types';
import { FAMINE_WEIGHTS } from './food';

const YEAR = 365.25;
const GOMPERTZ_B = 0.1;
const EULER = 0.5772;

export interface DemoParams {
  adultAge: number;
  elderlyAge: number;
  lifeExpectancy: number;
  thawAge: [number, number];
  /** 0.2.2: 자연 출생 기준 합계출산율(여성 한 명이 20~44세에 낳는 아이 수) */
  fertility: number;
  /** 0.3.2: 해동자 나이 섞임(없으면 thawAge에 고르게) */
  thawMix?: ThawMix;
}

/** 0.3.2: 새 판의 해동자 나이 섞임. 정상 출발 아동 10%, 긴급 도피 20% */
export function defaultThawMix(emergency: boolean): ThawMix {
  return { childShare: emergency ? 0.2 : 0.1, childAge: [6, 18], adultAge: [18, 60], coreAge: [25, 45], coreShare: 0.7 };
}

/** 0.3.2: 씨앗선 승선 인원의 아동 비율(나머지는 성인) */
export const DEPART_CHILD_SHARE = 0.15;

/** 자연 출생을 낳는 나이 범위(여성은 깨어 있는 사람의 절반으로 본다) */
const FERTILE: [number, number] = [20, 45];

export function demoParams(rec: PlayRecord): DemoParams {
  const d = rec.world?.derived;
  return {
    adultAge: d?.yearsToAdult ?? 18,
    elderlyAge: d?.elderlyAge ?? 65,
    lifeExpectancy: d?.lifeExpectancy ?? 90,
    thawAge: d?.thawAge ?? [25, 45],
    fertility: d?.fertility ?? 2.2,
    ...(d?.thawMix ? { thawMix: d.thawMix } : {}),
  };
}

export interface Composition {
  children: number;
  adults: number;
  elderly: number;
}

/** 다음 구간 지시에 넣는 예상치(이번 구간 출생·해동을 빼고 나이만 먹었을 때) */
export interface DemoPreview {
  toAdult: number;
  toElderly: number;
  agingDeaths: number;
  /** 개척지에서 태어난 첫 세대가 이번 구간에 처음 성인이 된다 */
  firstNativeAdults: boolean;
  /** 해동자 첫 세대가 이번 구간에 처음 노년에 든다 */
  firstElderly: boolean;
  /** 0.2.2: 자연 출생 기준(가임 여성 × 합계출산율 ÷ 25년) */
  naturalBirths: number;
  /** 0.2.2: 가임 나이(20~44세) 여성 수(구간 시작) */
  fertileWomen: number;
}

/** 출생 연도 묶음(연 번호 → 인원). 연 번호 y의 대표 출생일은 (y + 0.5)년. 개척지 태생은 y ≥ 0. */
export class Cohorts {
  constructor(
    readonly p: DemoParams,
    readonly b = new Map<number, number>(),
  ) {}

  clone(): Cohorts {
    return new Cohorts(this.p, new Map(this.b));
  }

  private ageOf(y: number, day: number): number {
    return day / YEAR - (y + 0.5);
  }

  private add(y: number, n: number): void {
    if (n > 0) this.b.set(y, (this.b.get(y) ?? 0) + n);
  }

  total(): number {
    let t = 0;
    for (const v of this.b.values()) t += v;
    return t;
  }

  composition(day: number): Composition {
    const c: Composition = { children: 0, adults: 0, elderly: 0 };
    for (const [y, n] of this.b) {
      const a = this.ageOf(y, day);
      if (a < this.p.adultAge) c.children += n;
      else if (a < this.p.elderlyAge) c.adults += n;
      else c.elderly += n;
    }
    return c;
  }

  /** 나이 범위 [lo, hi)로 고르게 n명을 그날 넣는다 */
  addAges(n: number, day: number, lo: number, hi: number): void {
    if (n <= 0) return;
    const span = Math.max(1, Math.round(hi - lo));
    for (let k = 0; k < span; k++) {
      const age = lo + k + 0.5;
      this.add(Math.floor(day / YEAR - age), n / span);
    }
  }

  addBirths(n: number, day: number): void {
    this.add(Math.floor(day / YEAR), n);
  }

  addThawed(n: number, day: number): void {
    const m = this.p.thawMix;
    if (!m) return this.addAges(n, day, this.p.thawAge[0], this.p.thawAge[1]);
    const kids = n * m.childShare;
    const adults = n - kids;
    this.addAges(kids, day, m.childAge[0], m.childAge[1]);
    this.addAges(adults * m.coreShare, day, m.coreAge[0], m.coreAge[1]);
    this.addAges(adults * (1 - m.coreShare), day, m.adultAge[0], m.adultAge[1]);
  }

  /** 0.3.2: 씨앗선 출항. 아동 몫은 아동 묶음에서, 나머지는 성인 묶음에서 고르게 뺀다(모자라면 다른 쪽에서) */
  removeDeparted(n: number, day: number): void {
    if (n <= 0) return;
    const comp = this.composition(day);
    const kids = Math.min(comp.children, n * DEPART_CHILD_SHARE);
    const adults = Math.min(comp.adults, n - kids);
    const rest = Math.max(0, n - kids - adults);
    const take = (want: number, pick: (age: number) => boolean) => {
      if (want <= 0) return;
      let tot = 0;
      for (const [y, c] of this.b) if (pick(this.ageOf(y, day))) tot += c;
      if (tot <= 0) return;
      const f = Math.min(1, want / tot);
      for (const [y, c] of this.b) {
        if (!pick(this.ageOf(y, day))) continue;
        const left = c * (1 - f);
        if (left > 1e-9) this.b.set(y, left);
        else this.b.delete(y);
      }
    };
    take(kids, (a) => a < this.p.adultAge);
    take(adults, (a) => a >= this.p.adultAge && a < this.p.elderlyAge);
    take(rest, (a) => a >= this.p.elderlyAge || a < this.p.adultAge);
  }

  /** 0.3.2: 이번 해동 n명 가운데 아동 수(구간 지시용) */
  thawChildren(n: number): number {
    return Math.round(n * (this.p.thawMix?.childShare ?? 0));
  }

  /** 사고·질병 사망: 아동 0.3, 성인 1, 노년 1.5의 가중치로 나눠 뺀다(0.3: 영양 부족 사망은 다른 가중치) */
  removeDeaths(n: number, day: number, wt: { children: number; adults: number; elderly: number } = { children: 0.3, adults: 1, elderly: 1.5 }): void {
    if (n <= 0) return;
    let wsum = 0;
    const w = new Map<number, number>();
    for (const [y, c] of this.b) {
      const a = this.ageOf(y, day);
      const k = a < this.p.adultAge ? wt.children : a < this.p.elderlyAge ? wt.adults : wt.elderly;
      w.set(y, c * k);
      wsum += c * k;
    }
    if (wsum <= 0) return;
    const take = Math.min(n, this.total());
    for (const [y, c] of this.b) {
      const left = c - (take * (w.get(y) ?? 0)) / wsum;
      if (left > 1e-9) this.b.set(y, left);
      else this.b.delete(y);
    }
  }

  /** from~to일 동안 노화 사망을 적용하고 죽은 인원(실수)을 돌려준다 */
  age(from: number, to: number): number {
    if (to <= from) return 0;
    const A = GOMPERTZ_B * Math.exp(-(GOMPERTZ_B * this.p.lifeExpectancy + EULER));
    let dead = 0;
    for (const [y, c] of this.b) {
      const a0 = Math.max(0, this.ageOf(y, from));
      const a1 = Math.max(0, this.ageOf(y, to));
      if (a1 <= a0) continue;
      const h = (A / GOMPERTZ_B) * (Math.exp(GOMPERTZ_B * a1) - Math.exp(GOMPERTZ_B * a0));
      const d = c * (1 - Math.exp(-h));
      dead += d;
      const left = c - d;
      if (left > 1e-9) this.b.set(y, left);
      else this.b.delete(y);
    }
    return dead;
  }

  /** 출생·해동 없이 from~to일 동안 나이만 먹었을 때의 예상 */
  preview(from: number, to: number): DemoPreview {
    let toAdult = 0;
    let toElderly = 0;
    let nativeAdultBefore = false;
    let nativeAdultNow = false;
    let elderlyBefore = false;
    let elderlyNow = false;
    for (const [y, n] of this.b) {
      const a0 = this.ageOf(y, from);
      const a1 = this.ageOf(y, to);
      if (a0 < this.p.adultAge && a1 >= this.p.adultAge) {
        toAdult += n;
        if (y >= 0) nativeAdultNow = true;
      }
      if (y >= 0 && a0 >= this.p.adultAge) nativeAdultBefore = true;
      if (a0 < this.p.elderlyAge && a1 >= this.p.elderlyAge) {
        toElderly += n;
        elderlyNow = true;
      }
      if (a0 >= this.p.elderlyAge) elderlyBefore = true;
    }
    const agingDeaths = this.clone().age(from, to);
    return {
      toAdult: Math.round(toAdult),
      toElderly: Math.round(toElderly),
      agingDeaths: Math.round(agingDeaths),
      firstNativeAdults: nativeAdultNow && !nativeAdultBefore,
      firstElderly: elderlyNow && !elderlyBefore,
      naturalBirths: Math.round(this.naturalBirths(from, to)),
      fertileWomen: Math.round(this.fertileWomen(from)),
    };
  }

  /** 그날 가임 나이 여성 수(깨어 있는 사람의 절반) */
  fertileWomen(day: number): number {
    let n = 0;
    for (const [y, c] of this.b) {
      const a = this.ageOf(y, day);
      if (a >= FERTILE[0] && a < FERTILE[1]) n += c;
    }
    return n / 2;
  }

  /** from~to일의 자연 출생 기준(이번 구간 출생·해동은 빼고 나이만 먹는다고 본다) */
  naturalBirths(from: number, to: number): number {
    if (to <= from) return 0;
    const steps = Math.max(1, Math.ceil((to - from) / 91));
    const dt = (to - from) / steps;
    const perYear = this.p.fertility / (FERTILE[1] - FERTILE[0]);
    let births = 0;
    for (let k = 0; k < steps; k++) births += this.fertileWomen(from + dt * (k + 0.5)) * perYear * (dt / YEAR);
    return births;
  }
}

/** 시작 상태의 깨어 있는 사람으로 묶음을 만든다(성인은 해동 나이, 아동은 0~성인 나이, 노년은 노년 나이~+10세) */
export function initialCohorts(rec: PlayRecord): Cohorts {
  const p = demoParams(rec);
  const c = new Cohorts(p);
  const pop = rec.initialState.population;
  c.addAges(pop.adults, 0, p.thawAge[0], p.thawAge[1]);
  c.addAges(pop.children, 0, 0, p.adultAge);
  c.addAges(pop.elderly, 0, p.elderlyAge, p.elderlyAge + 10);
  return c;
}

export interface SegmentDemography {
  /** 구간 끝 성인·아동·노년(정수, 합 = 깨어 있는 인구) */
  composition: Composition;
  /** 이번 구간 노화 사망(정수) */
  agingDeaths: number;
  /** 이번 구간 AI 사망 가운데 동면 중 사망으로 본 인원 */
  dormantDeaths: number;
}

/**
 * 한 구간을 진행한다. c는 구간 시작 묶음이며 끝 묶음으로 바뀐다.
 * base: 시작 상태, endVital·endDormant: AI가 적은 끝 상태(노화 사망을 더하기 전).
 * agingBefore: 시작 시점까지의 노화 사망 누적(실수). 반올림 누적 차이를 없애려고 쓴다.
 */
export function stepSegment(
  c: Cohorts,
  base: State,
  endVital: State['vital'],
  endDormant: number,
  startDay: number,
  endDay: number,
  agingBefore: number,
): SegmentDemography & { agingAfter: number } {
  const births = Math.max(0, endVital.birthsWomb + endVital.birthsNatural - base.vital.birthsWomb - base.vital.birthsNatural);
  const thawed = Math.max(0, endVital.thawed - base.vital.thawed);
  const aiDeaths = Math.max(0, endVital.deaths - base.vital.deaths);
  // 0.3: 영양 부족 사망은 깨어 있는 사람에서 아동·노년 가중으로 뺀다
  const famine = Math.min(aiDeaths, Math.max(0, (endVital.deathsFamine ?? 0) - (base.vital.deathsFamine ?? 0)));
  const otherDeaths = aiDeaths - famine;
  // 동면자가 해동보다 더 줄었으면 그만큼은 동면 중 사망으로 본다
  const dormantDeaths = Math.min(otherDeaths, Math.max(0, base.population.dormant - thawed - endDormant));
  const awakeDeaths = otherDeaths - dormantDeaths;
  // 0.3.2: 씨앗선으로 떠난 사람(구간 끝에 뺀다)
  const departed = Math.max(0, (endVital.departed ?? 0) - (base.vital.departed ?? 0));

  const steps = Math.max(1, Math.ceil((endDay - startDay) / 91));
  const dt = (endDay - startDay) / steps;
  let aging = agingBefore;
  for (let k = 0; k < steps; k++) {
    const d0 = startDay + dt * k;
    const mid = d0 + dt / 2;
    aging += c.age(d0, d0 + dt);
    c.addBirths(births / steps, mid);
    c.addThawed(thawed / steps, mid);
    c.removeDeaths(awakeDeaths / steps, mid);
    c.removeDeaths(famine / steps, mid, FAMINE_WEIGHTS);
  }
  c.removeDeparted(departed, endDay);
  const agingDeaths = Math.round(aging) - Math.round(agingBefore);
  const awake0 = base.population.adults + base.population.children + base.population.elderly;
  const awake = Math.max(0, awake0 + births + thawed - awakeDeaths - famine - agingDeaths - departed);
  const f = c.composition(endDay);
  const children = Math.min(awake, Math.max(0, Math.round(f.children)));
  const elderly = Math.min(awake - children, Math.max(0, Math.round(f.elderly)));
  return { composition: { children, adults: awake - children - elderly, elderly }, agingDeaths, dormantDeaths, agingAfter: aging };
}

/** 앞 구간들을 따라가 n번째 구간 시작 시점의 묶음과 노화 사망 누적(실수)을 구한다 */
export function cohortsBefore(rec: PlayRecord, n: number): { cohorts: Cohorts; aging: number } {
  const c = initialCohorts(rec);
  let aging = 0;
  for (let i = 0; i < n && i < rec.segments.length; i++) {
    const seg = rec.segments[i];
    const base = i === 0 ? rec.initialState : rec.segments[i - 1].endState;
    const end = seg.endState;
    // 기록된 사망에는 노화 사망이 들어 있으므로 빼고 AI 사망만 넘긴다
    const agingSeg = (end.vital.deathsAging ?? 0) - (base.vital.deathsAging ?? 0);
    const v = { ...end.vital, deaths: end.vital.deaths - agingSeg };
    aging = stepSegment(c, base, v, end.population.dormant, seg.startDay, seg.endDay, aging).agingAfter;
  }
  return { cohorts: c, aging };
}

/**
 * 새 구간의 끝 상태(AI가 적은 값)에 연령 계산을 적용한다.
 * end.population의 성인·아동·노년을 바꾸고, 노화 사망을 vital.deaths와 vital.deathsAging에 더한다.
 */
export function applySegmentDemography(rec: PlayRecord, history: number, base: State, end: State, startDay: number, endDay: number): SegmentDemography & { preview: DemoPreview } {
  const { cohorts, aging } = cohortsBefore(rec, history);
  const preview = cohorts.preview(startDay, endDay);
  const r = stepSegment(cohorts, base, end.vital, end.population.dormant, startDay, endDay, aging);
  end.population.adults = r.composition.adults;
  end.population.children = r.composition.children;
  end.population.elderly = r.composition.elderly;
  end.vital.deathsAging = (base.vital.deathsAging ?? 0) + r.agingDeaths;
  end.vital.deaths += r.agingDeaths;
  return { ...r, preview };
}

/** 다음 구간(history번째)의 예상치 */
export function previewSegment(rec: PlayRecord, history: number, startDay: number, endDay: number): DemoPreview {
  return cohortsBefore(rec, history).cohorts.preview(startDay, endDay);
}

/** 연령 계산 이전(0.2)에 만든 AI 판을 고친다. 이미 고쳤거나 AI 판이 아니면 그대로 둔다. */
export function migrateDemography(rec: PlayRecord): boolean {
  if (!rec.ai || (rec.popModel ?? 0) >= 1) return false;
  const c = initialCohorts(rec);
  let aging = 0;
  let addedAging = 0; // 앞 구간들에서 더한 노화 사망 누적(정수)
  // 원래 값으로 계산해야 하므로 끝 상태의 원래 vital을 먼저 복사해 둔다
  const orig = rec.segments.map((s) => ({ ...s.endState.vital }));
  const origInit = { ...rec.initialState.vital };
  rec.segments.forEach((seg, i) => {
    const base = i === 0 ? rec.initialState : rec.segments[i - 1].endState;
    const baseOrig = { ...base, vital: i === 0 ? origInit : orig[i - 1] };
    // 시작 상태의 인구 나눔은 이미 고친 값이어야 한다(base는 앞 반복에서 고쳐졌다)
    baseOrig.population = base.population;
    const r = stepSegment(c, baseOrig, orig[i], seg.endState.population.dormant, seg.startDay, seg.endDay, aging);
    aging = r.agingAfter;
    addedAging += r.agingDeaths;
    const end = seg.endState;
    end.population.adults = r.composition.adults;
    end.population.children = r.composition.children;
    end.population.elderly = r.composition.elderly;
    end.vital.deaths = orig[i].deaths + addedAging;
    end.vital.deathsAging = addedAging;
    fitSites(end);
    // AI가 적었던 인구 기준점은 코드 계산과 맞지 않으므로 뺀다
    if (seg.anchors) {
      seg.anchors = seg.anchors.filter((a) => !['population.adults', 'population.children', 'population.elderly'].includes(a.key));
      if (!seg.anchors.length) delete seg.anchors;
    }
  });
  rec.popModel = 1;
  return true;
}

/** 거점 인구 합을 깨어 있는 인구에 비례로 맞춘다 */
export function fitSites(st: State): void {
  const awake = st.population.adults + st.population.children + st.population.elderly;
  const sum = st.sites.reduce((a, x) => a + x.population, 0);
  if (!st.sites.length || sum === awake) return;
  if (sum <= 0) {
    (st.sites.find((s) => s.kind === '거주지') ?? st.sites[0]).population = awake;
    return;
  }
  let acc = 0;
  for (const s of st.sites) {
    s.population = Math.round((s.population * awake) / sum);
    acc += s.population;
  }
  st.sites.reduce((a, b) => (b.population > a.population ? b : a), st.sites[0]).population += awake - acc;
}

// ---------------------------------------------------------------- 연령 구조(통계 화면, 0.2.2)

export interface AgeBand {
  label: string;
  lo: number;
  hi: number;
  n: number;
  group: 'children' | 'adults' | 'elderly';
}

const BAND_EDGES: [number, number, string][] = [
  [0, 10, '0~9세'],
  [10, 18, '10~17세'],
  [18, 30, '18~29세'],
  [30, 45, '30~44세'],
  [45, 65, '45~64세'],
  [65, 80, '65~79세'],
  [80, 200, '80세 이상'],
];

const startCache = new WeakMap<PlayRecord, Map<number, { cohorts: Cohorts; aging: number }>>();

/** i번째 구간 시작 묶음(캐시). 앞 구간은 바뀌지 않으므로 다시 계산하지 않는다. */
function startOf(rec: PlayRecord, i: number): Cohorts {
  let m = startCache.get(rec);
  if (!m) startCache.set(rec, (m = new Map()));
  let hit = m.get(i);
  if (!hit) {
    // 가장 가까운 앞 캐시에서 이어 계산한다
    let k = i;
    while (k > 0 && !m.has(k)) k--;
    const from = m.get(k);
    const c = from ? from.cohorts.clone() : initialCohorts(rec);
    let aging = from ? from.aging : 0;
    if (!from) k = 0;
    for (let j = k; j < i; j++) {
      const seg = rec.segments[j];
      const base = j === 0 ? rec.initialState : rec.segments[j - 1].endState;
      const end = seg.endState;
      const agingSeg = (end.vital.deathsAging ?? 0) - (base.vital.deathsAging ?? 0);
      const v = { ...end.vital, deaths: end.vital.deaths - agingSeg };
      aging = stepSegment(c, base, v, end.population.dormant, seg.startDay, seg.endDay, aging).agingAfter;
      m.set(j + 1, { cohorts: c.clone(), aging });
    }
    hit = m.get(i) ?? { cohorts: c, aging };
  }
  return hit.cohorts.clone();
}

/**
 * 그날의 연령대별 인원. 구간 중간이면 그 구간의 출생·해동·사망을 지난 비율만큼 넣는다.
 * 나눔(아동·성인·노년)의 합은 그날 상태 값에 맞춘다(샘플처럼 코드가 계산하지 않은 기록도 모양은 같게 보인다).
 */
export function ageBands(rec: PlayRecord, day: number, target?: { children: number; adults: number; elderly: number }): AgeBand[] {
  const p = demoParams(rec);
  const segs = rec.segments;
  let i = segs.findIndex((s) => day < s.endDay);
  if (i < 0) i = segs.length - 1;
  const c = i >= 0 ? startOf(rec, i) : initialCohorts(rec);
  if (i >= 0) {
    const seg = segs[i];
    const base = i === 0 ? rec.initialState : segs[i - 1].endState;
    const end = seg.endState;
    const t = Math.max(0, Math.min(1, (day - seg.startDay) / Math.max(1, seg.endDay - seg.startDay)));
    const lerp = (a: number, b: number) => a + (b - a) * t;
    const agingSeg = (end.vital.deathsAging ?? 0) - (base.vital.deathsAging ?? 0);
    const v = {
      birthsWomb: lerp(base.vital.birthsWomb, end.vital.birthsWomb),
      birthsNatural: lerp(base.vital.birthsNatural, end.vital.birthsNatural),
      thawed: lerp(base.vital.thawed, end.vital.thawed),
      deaths: lerp(base.vital.deaths, end.vital.deaths - agingSeg),
      deathsFamine: lerp(base.vital.deathsFamine ?? 0, end.vital.deathsFamine ?? 0),
      // 0.3.2: 출항은 구간 끝에 한 번에 빠진다
      departed: day >= seg.endDay ? (end.vital.departed ?? 0) : (base.vital.departed ?? 0),
    };
    stepSegment(c, base, v, lerp(base.population.dormant, end.population.dormant), seg.startDay, Math.max(seg.startDay, day), 0);
  }
  const out: AgeBand[] = BAND_EDGES.map(([lo, hi, label]) => ({
    label,
    lo,
    hi,
    n: 0,
    group: hi <= p.adultAge ? 'children' : lo >= p.elderlyAge ? 'elderly' : 'adults',
  }));
  for (const [y, n] of c.b) {
    const a = day / YEAR - (y + 0.5);
    const band = out.find((x) => a >= x.lo && a < x.hi) ?? out[out.length - 1];
    band.n += n;
  }
  if (target) {
    for (const g of ['children', 'adults', 'elderly'] as const) {
      const sum = out.filter((x) => x.group === g).reduce((a, x) => a + x.n, 0);
      const want = target[g];
      if (sum > 0) out.filter((x) => x.group === g).forEach((x) => (x.n *= want / sum));
    }
  }
  return out;
}
