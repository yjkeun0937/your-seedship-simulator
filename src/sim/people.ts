// 사람(11장), 사회 지표(14장), 기술 도약(8-11).

import { LEAP, gravityBirthMult, type ResId } from './data';
import { addMod, capOf, event, gravityOf, modAdd, modMul, popSplit } from './model';
import { between, binomial, poisson, rng } from './rng';
import type { SimState } from './types';

/** 곰페르츠 연간 사망 위험 */
function hazard(age: number, lifeExp: number): number {
  const b = 0.085;
  const modal = lifeExp + 6.8;
  return Math.min(1, 0.0008 + b * Math.exp(b * (age - modal)));
}

export function peopleStep(s: SimState): void {
  const p = s.people;
  const c = p.cohorts;
  const era = s.world.era;
  const r = rng(s.seed, '인구', s.m);
  // 나이 들기(연 1회)
  if (s.m > 0 && s.m % 12 === 0) {
    c[119] += c[118];
    for (let a = 118; a > 0; a--) c[a] = c[a - 1];
    c[0] = 0;
  }
  // 사망: 노화 + 영양 부족
  const famine = s.shortage.food;
  let deaths = 0;
  let deathsFam = 0;
  for (let a = 0; a < 120; a++) {
    if (c[a] <= 0) continue;
    const h = hazard(a, era.lifeExp) / 12;
    const fh = famine > 0 ? (0.025 * famine * (a < 18 ? 1.5 : a >= 65 ? 2 : 1)) / 12 : 0;
    const d = c[a] < 50 ? binomial(r, c[a], h) : c[a] * h;
    const df = c[a] < 50 ? binomial(r, c[a], fh) : c[a] * fh;
    const tot = Math.min(c[a], d + df);
    c[a] -= tot;
    deaths += d;
    deathsFam += df;
  }
  p.vital.deathsAging += deaths;
  p.vital.deathsFamine += deathsFam;
  p.vital.deaths += deaths + deathsFam;
  s.vitalMonth[1] += deaths + deathsFam;

  // 자연 출생
  const sp = popSplit(s);
  const housingF = s.shortage.housing > 0.05 ? 0.5 : 1;
  const exp = (sp.women * 2.2) / 25 / 12 * (1 - famine) * housingF;
  const born = poisson(r, exp);
  c[0] += born;
  p.vital.born += born;
  s.vitalMonth[0] += born;

  // 해동 완료
  for (const t of p.thawing) {
    if (t.doneM > s.m) continue;
    const adults = t.n - t.children;
    for (let i = 0; i < Math.round(adults); i++) c[Math.round(r() < 0.7 ? between(r, 25, 45) : between(r, 18, 60))] += 1;
    for (let i = 0; i < Math.round(t.children); i++) c[Math.round(between(r, 6, 17))] += 1;
  }
  p.thawing = p.thawing.filter((t) => t.doneM > s.m);

  // 인공자궁 완료
  for (const g of s.gest) {
    if (g.doneM > s.m) continue;
    const base = s.bases.find((b) => b.id === g.base);
    const prob = era.birthBase * gravityBirthMult(base ? gravityOf(s, base) : 0);
    const ok = binomial(r, g.n, prob);
    c[0] += ok;
    p.vital.born += ok;
    p.vital.bornWomb += ok;
    p.vital.birthFail += g.n - ok;
    s.vitalMonth[0] += ok;
    s.vitalMonth[3] += g.n - ok;
    event(s, ok < g.n ? 'birthFail' : 'birth', `${base?.name ?? '?'}: 인공자궁 출생 ${ok}명${g.n - ok > 0 ? `, 실패 ${g.n - ok}` : ''}`, {
      ref: g.base, trace: { base: era.birthBase, factors: [{ name: '중력 배율', value: gravityBirthMult(base ? gravityOf(s, base) : 0), how: 'mul' }], final: prob },
    });
  }
  s.gest = s.gest.filter((g) => g.doneM > s.m);

  // 배아 수집(11-5): 배아가 '장치 대수 × 5' 아래면 의료 시설에서 모은다
  const devices = s.bases.reduce((a, b) => a + (b.fac.womb?.cap ?? 0) * 4, 0);
  if (devices > 0 && p.embryos.earth + p.embryos.local < devices * 5) {
    const med = s.bases.reduce((a, b) => a + (b.fac.medical?.cap ?? 0) * (b.fac.medical?.active ?? 0), 0);
    const got = Math.min(med * 10, (sp.adults * 0.5) / 12);
    p.embryos.local += got;
  }

  // 포드 노화
  if (p.dormant > 0) {
    const lost = binomial(r, p.dormant, 0.0005);
    if (lost > 0) {
      p.dormant -= lost;
      p.vital.podLoss += lost;
      s.vitalMonth[2] += lost;
      event(s, 'podLoss', `동면 포드 고장: ${lost}명이 깨어나지 못했다`);
    }
  }
}

/** 해동 시작(자동 운영자가 정한 인원) */
export function startThaw(s: SimState, n: number, emergency: boolean): void {
  if (n <= 0) return;
  const r = rng(s.seed, '해동', s.m);
  const children = Math.round(n * (emergency ? 0.2 : 0.1) * (0.5 + r()));
  s.people.dormant -= n;
  s.people.thawing.push({ n, doneM: s.m + 2, children: Math.min(n, children) });
  s.people.vital.thawed += n;
  if (s.people.dormant <= 0) event(s, 'thawEnd', '마지막 동면자가 깨어나기 시작했다. 이제 인공자궁을 쓸 수 있다');
}

/** 인공자궁 site 시작 */
export function startWombs(s: SimState, baseId: string, n: number): void {
  if (n <= 0) return;
  const take = Math.min(n, s.people.embryos.earth + s.people.embryos.local);
  const fromEarth = Math.min(take, s.people.embryos.earth);
  s.people.embryos.earth -= fromEarth;
  s.people.embryos.local -= take - fromEarth;
  s.gest.push({ base: baseId, doneM: s.m + 10, n: take });
}

// ---------------------------------------------------------------- 사회(14장)

export function societyStep(s: SimState): void {
  const so = s.society;
  const sh = s.shortage;
  const target = Math.max(0, Math.min(1, 0.7 - 0.4 * sh.food - 0.2 * sh.housing - 0.2 * sh.goods - 0.1 * sh.childcare + modAdd(s, 'morale')));
  so.morale += (target - so.morale) * 0.07;
  const systems = new Set(s.bases.map((b) => s.world.bodies[b.body]?.system ?? 'star')).size;
  const cohT = Math.max(0.1, 0.78 - 0.3 * so.polarization - 0.03 * Math.max(0, systems - 1) + (so.morale - 0.6) * 0.2);
  so.cohesion += (cohT - so.cohesion) * 0.02;
  const legT = 0.68 + (so.morale - 0.6) * 0.2;
  so.legitimacy += (legT - so.legitimacy) * 0.01;
  const r = rng(s.seed, '여론', s.m);
  const polT = 0.15 + (so.morale < 0.45 ? 0.2 : 0) + sh.food * 0.3;
  so.polarization += (polT - so.polarization) * 0.02 + (r() - 0.5) * 0.004;
  for (const k of ['expand', 'risk', 'consensus', 'ai'] as const) {
    so.axes[k] = Math.max(0.05, Math.min(0.95, so.axes[k] + (r() - 0.5) * 0.004 * (1 + so.polarization)));
  }
  if (sh.food > 0.1) so.axes.risk = Math.max(0.05, so.axes.risk - 0.002);
  for (const k of ['morale', 'cohesion', 'legitimacy', 'polarization'] as const) so[k] = Math.max(0, Math.min(1, so[k]));
}

// ---------------------------------------------------------------- 기술 도약(8-11)

/** 도약 비용·기간 배율. 여러 패킷이 겹쳐도 0.3 아래로 내려가지 않는다 */
export function leapMul(s: SimState): number {
  return Math.max(0.3, modMul(s, 'leapCost'));
}

export function techStep(s: SimState): void {
  const lp = s.tech.leap;
  if (!lp) return;
  const def = LEAP[(lp.to - 1) as 1 | 2];
  const mul = leapMul(s);
  let ok = true;
  for (const [r, v] of Object.entries(def.cost) as [ResId, number][]) if (s.stock[r] < v * mul) ok = false;
  if (!ok || s.energy.use > s.energy.prod + s.energyStored + 1) return;
  for (const [r, v] of Object.entries(def.cost) as [ResId, number][]) {
    s.stock[r] -= v * mul;
    s.flow[r].use += v * mul;
  }
  lp.progress = Math.min(1, lp.progress + 1 / lp.months);
  if (lp.progress >= 1) {
    s.tech.level = lp.to;
    s.tech.leap = undefined;
    event(s, 'leapEnd', `기술 도약 완료: T${lp.to} 시설을 제 효율로 쓸 수 있다`);
  }
}

export function startLeap(s: SimState, why: string): void {
  const to = (s.tech.level + 1) as 2 | 3;
  const def = LEAP[s.tech.level as 1 | 2];
  const months = Math.max(6, Math.round(def.months * leapMul(s)));
  s.tech.leap = { to, startM: s.m, months, progress: 0 };
  addMod(s, {
    source: 'tech', target: { kind: 'efficiency' }, op: 'mul', value: 1, duration: 'permanent',
    label: `기술 도약 T${s.tech.level}→T${to}(${months}개월, 등급 계수 선형 상승)`,
  });
  event(s, 'leap', `기술 도약 시작: T${s.tech.level} → T${to}, ${months}개월`, { trace: { factors: [{ name: '이유', value: why }] } });
}

export function humansTotal(s: SimState): number {
  return popSplit(s).awake;
}

export function childcareShort(s: SimState): number {
  const sp = popSplit(s);
  return Math.max(0, sp.children - capOf(s, 'childcare'));
}
