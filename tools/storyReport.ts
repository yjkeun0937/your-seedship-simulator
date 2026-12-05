// 이야기 엔진 헤드리스 검증(v0.11, 기획 12-2): npm run story -- [--quick]
// 1) 선택 없음 vs 모의 선택자 3종: 인구·위기·의제/방침 분포·반복·정당성·우선권
// 2) A/B: 같은 시드에서 첫 선택만 바꿔 24개월 뒤와 120개월 뒤의 차이(선택이 세계를 바꾸는가, 묻히는가)
import { writeFileSync } from 'node:fs';
import { runSim } from '../src/sim/sim';
import { popSplit } from '../src/sim/model';
import type { SimState } from '../src/sim/types';
import type { ChooserKind } from '../src/sim/story/types';

const quick = process.argv.includes('--quick');
const cases: [2050 | 2070 | 2090, number][] = quick ? [[2050, 1], [2070, 1]] : [[2050, 1], [2050, 2], [2050, 3], [2050, 4], [2070, 1], [2070, 2], [2090, 1]];
const choosers: (ChooserKind | 'none')[] = ['none', 'random', 'recommend', 'affinity'];
const pct = (a: number[], q: number) => { const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(q * b.length))]; };
const geo = (a: number[]) => Math.exp(a.reduce((x, y) => x + Math.log(Math.max(1, y)), 0) / a.length);

const rows: Record<string, unknown>[] = [];
const agg: Record<string, { pop: number[]; crisis: number[]; leg: number[]; repeatAg: number; repeatPol: number; segs: number; agenda: Record<string, number>; policy: Record<string, number>; hits: number; months: number; blocked: number; evals: Record<string, number>; refl: number[] }> = {};
for (const ch of choosers) {
  const A = (agg[ch] = { pop: [], crisis: [], leg: [], repeatAg: 0, repeatPol: 0, segs: 0, agenda: {}, policy: {}, hits: 0, months: 0, blocked: 0, evals: {}, refl: [] });
  for (const [year, seed] of cases) {
    let crisis = 0;
    const r = runSim({ system: 'keiron', year, seed, story: ch === 'none' ? undefined : { chooser: ch, segMonths: 'random' }, onMonth: (s: SimState) => { if (s.op.crisis) crisis++; if (s.m % 12 === 0) A.leg.push(s.society.legitimacy); } });
    const last = r.series[r.series.length - 1];
    const pop = last.pop[0] + last.pop[1] + last.pop[2];
    A.pop.push(pop); A.crisis.push(crisis);
    const segs = r.state.story?.segments ?? [];
    for (let i = 1; i < segs.length; i++) {
      const g = segs[i];
      if (!g.agenda) continue;
      A.segs++;
      A.agenda[g.agenda.label] = (A.agenda[g.agenda.label] ?? 0) + 1;
      if (g.chosen) A.policy[g.chosen] = (A.policy[g.chosen] ?? 0) + 1;
      if (segs[i - 1].agenda?.topic === g.agenda.topic) A.repeatAg++;
      if (segs[i - 1].chosen && segs[i - 1].chosen === g.chosen) A.repeatPol++;
      if (g.prio) { A.hits += g.prio.hits; A.months += g.prio.months; A.blocked += g.prio.blocked; }
      if (g.evaluation) A.evals[g.evaluation.result] = (A.evals[g.evaluation.result] ?? 0) + 1;
      if (g.directive) A.refl.push(g.directive.reflection);
    }
    rows.push({ chooser: ch, year, seed, pop: Math.round(pop), crisis, segs: segs.length, legEnd: +r.state.society.legitimacy.toFixed(3), axes: Object.values(r.state.society.axes).map((v) => v.toFixed(2)).join('/') });
  }
}
console.table(rows);
for (const [ch, A] of Object.entries(agg)) {
  const top = (o: Record<string, number>) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => `${k} ${v}`).join(', ');
  console.log(`\n[${ch}] 인구 기하평균 ${Math.round(geo(A.pop))} · 위기 개월 평균 ${(A.crisis.reduce((a, b) => a + b, 0) / A.crisis.length).toFixed(0)} · 정당성 p10/p50/p90 ${pct(A.leg, 0.1).toFixed(2)}/${pct(A.leg, 0.5).toFixed(2)}/${pct(A.leg, 0.9).toFixed(2)}`);
  if (ch === 'none') continue;
  console.log(`  선택 ${A.segs}회 · 같은 의제 연속 ${(A.repeatAg / A.segs * 100).toFixed(0)}% · 같은 방침 연속 ${(A.repeatPol / A.segs * 100).toFixed(0)}% · 우선권 달 ${(A.hits / A.months * 100).toFixed(0)}%(막힘 ${(A.blocked / Math.max(1, A.hits) * 100).toFixed(0)}%) · 반영률 p10/p50 ${pct(A.refl, 0.1).toFixed(2)}/${pct(A.refl, 0.5).toFixed(2)}`);
  console.log(`  의제: ${top(A.agenda)}`);
  console.log(`  고른 안: ${top(A.policy)}`);
  console.log(`  평가: ${JSON.stringify(A.evals)}`);
}

// ---- A/B
console.log('\n[A/B] 첫 선택만 바꾸고 나머지는 추천안. 차이 = B − A');
const ab: Record<string, unknown>[] = [];
for (const [year, seed] of (quick ? [[2070, 1]] : [[2050, 1], [2050, 2], [2070, 1], [2070, 2]]) as [2050 | 2070, number][]) {
  const run = (pick: number) => {
    const marks: Record<string, Record<string, number>> = {};
    let firstEnd = -1, opts = '';
    const r = runSim({ system: 'keiron', year, seed, story: { chooser: 'fixed', segMonths: 24, fixed: (seg, o) => { if (seg === 1) opts = o.map((x) => x.label).join(' vs '); return seg === 1 ? pick : 0; } }, months: 24 * 1 + 24 + 120 + 1, onMonth: (s: SimState) => {
      if (firstEnd < 0 && s.story!.segments.length >= 2) firstEnd = s.m;
      const snap = () => ({ awake: Math.round(popSplit(s).awake), explored: Object.values(s.explored).filter(Boolean).length, bases: s.bases.length, research: Math.round(s.research), food: Math.round(s.stock.food / Math.max(1, s.lastFlow.food.use)), drones: Math.round(s.drones) });
      if (s.m === 48) marks['24'] = snap();
      if (s.m === 144) marks['120'] = snap();
    } });
    return { marks, opts, chosen: r.state.story!.segments[1]?.chosen };
  };
  const A = run(0), B = run(1);
  for (const k of ['24', '120']) {
    const a = A.marks[k], b = B.marks[k];
    if (!a || !b) continue;
    ab.push({ case: `${year}/${seed}`, after: `${k}개월`, 선택: `${A.chosen} | ${B.chosen}`, 깨어있음: `${a.awake} | ${b.awake}`, 탐사: `${a.explored} | ${b.explored}`, 거점: `${a.bases} | ${b.bases}`, 연구: `${a.research} | ${b.research}`, 식량개월: `${a.food} | ${b.food}`, 드론: `${a.drones} | ${b.drones}` });
  }
}
console.table(ab);
writeFileSync('/tmp/story-report.json', JSON.stringify({ rows, agg, ab }, null, 1));
