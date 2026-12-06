// 사회 상태 검증(v0.11.1, 사회 개선 기획 8-2): npm run social -- [--quick] [--out 파일]
// 이야기 엔진(성향 확률 선택자)을 켜고 판마다 사회 지표·성향·사회 기억·결말 카드를 모은다.
import { writeFileSync } from 'node:fs';
import { runSim } from '../src/sim/sim';
import { popSplit } from '../src/sim/model';
import { FAC } from '../src/sim/data';
import type { SimState } from '../src/sim/types';

const quick = process.argv.includes('--quick');
const outIdx = process.argv.indexOf('--out');
const noStory = process.argv.includes('--no-story');
const years: (2050 | 2070 | 2090)[] = [2050, 2070, 2090];
const seeds = quick ? [1, 2] : [1, 2, 3, 4, 5, 6];
const pct = (a: number[], q: number) => { if (!a.length) return NaN; const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(q * b.length))]; };
const avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
const geo = (a: number[]) => Math.exp(a.reduce((x, y) => x + Math.log(Math.max(1, y)), 0) / a.length);
const f1 = (v: number) => (Number.isFinite(v) ? v.toFixed(1) : '-');

const rows: Record<string, unknown>[] = [];
const all = { conc: [] as number[], outage: 0, legBig: [] as number[], legCalm: [] as number[], wCrisis: [] as number[], wCalm: [] as number[], comfort: [] as number[], evals: {} as Record<string, number>, mWidth: [] as number[], mCrisis: [] as number[], mNormal: [] as number[], leg: [] as number[], refl: [] as number[], polGen: [] as number[], polOther: [] as number[], cohSmall: [] as number[], cohLarge: [] as number[],
  extreme: 0, lowMoraleRuns: 0, cards: {} as Record<string, number>, cardRuns: [] as number[], streak3: [] as number[], pop: [] as number[], crisis: [] as number[], dead: 0, baseMove: [] as number[], mem: {} as Record<string, number> };
for (const year of years) for (const seed of seeds) {
  const M: number[] = [];
  const L: number[] = [];
  let crisis = 0, low = 0, lowRun = 0, extreme = false, conc = 0, concN = 0;
  const r = runSim({ system: 'keiron', year, seed, story: noStory ? undefined : { chooser: 'affinity', segMonths: 'random' }, onMonth: (s: SimState) => {
    const so = s.society;
    M.push(so.morale);
    L.push(so.legitimacy);
    if (s.op.crisis) { crisis++; all.mCrisis.push(so.morale); } else all.mNormal.push(so.morale);
    low = so.morale < 20 ? low + 1 : 0;
    lowRun = Math.max(lowRun, low);
    if (Object.values(so.axes).some((v) => Math.abs(v) >= 90)) extreme = true;
    if (s.m % 12 === 0) {
      // 발전 집중(v0.11.4): 플레어에 드러난 한 천체(대기 없는 표면)에 몰린 발전 용량의 몫, 10년 이후 해마다 평균
      const byBody: Record<string, number> = {};
      let tot = 0;
      for (const b of s.bases) for (const f of Object.values(b.fac)) {
        const e = (FAC[f.type].energyOut ?? 0) * f.cap;
        if (!e) continue;
        tot += e;
        if (b.loc === 'surface' && !s.world.bodies[b.body]?.atmosphere) byBody[b.body] = (byBody[b.body] ?? 0) + e;
      }
      if (tot > 0 && s.m >= 120) { conc += Math.max(0, ...Object.values(byBody).map((v) => v / tot)); concN++; }
      for (const b of s.bases) for (const f of Object.values(b.fac)) if (f.outage && f.outage.frac > 0.3) { all.outage++; break; }
      if (s.social?.comfort && s.m > 0) all.comfort.push(s.social.comfort.ratio);
      all.leg.push(so.legitimacy);
      const c = s.people.cohorts; const yrs = Math.floor(s.m / 12);
      let ad = 0, lo = 0; for (let a = 18; a < c.length; a++) { ad += c[a]; if (a < yrs) lo += c[a]; }
      const sh = ad > 0 ? lo / ad : 0;
      (sh >= 0.3 && sh <= 0.7 ? all.polGen : all.polOther).push(so.polarization);
      const awake = popSplit(s).awake;
      if (awake > 0) (awake < 3000 && s.bases.length <= 2 ? all.cohSmall : awake > 30000 ? all.cohLarge : []).push(so.cohesion);
    }
  } });
  const st = r.state;
  const last = r.series[r.series.length - 1];
  const pop = last.pop[0] + last.pop[1] + last.pop[2];
  all.pop.push(pop); all.crisis.push(crisis); all.conc.push(concN ? conc / concN : 0);
  if (st.ended && st.ended.kind !== '기록 상한') all.dead++;
  if (extreme) all.extreme++;
  if (lowRun > 6) all.lowMoraleRuns++;
  const width = pct(M, 0.9) - pct(M, 0.1);
  all.mWidth.push(width);
  (crisis >= 24 ? all.wCrisis : all.wCalm).push(width);
  const so = st.social!;
  // 큰 사건이 있었던 판(정당성 검증 나눔, v0.11.4): 위기 24개월 이상, 추모(대량 사망), 저주받은 땅
  const big = crisis >= 24 || !!so.stats.mem.mourning || !!so.stats.mem['disaster-3'];
  (big ? all.legBig : all.legCalm).push(pct(L, 0.1), pct(L, 0.9));
  const nCards = Object.entries(so.stats.cards).reduce((a, [k, v]) => a + (k === 'plain' ? 0 : v), 0);
  for (const [k, v] of Object.entries(so.stats.cards)) all.cards[k] = (all.cards[k] ?? 0) + v;
  all.cardRuns.push(nCards);
  const s3 = (so.stats.mem['disaster+3'] ?? 0) + (so.stats.mem['disaster-3'] ?? 0);
  all.streak3.push(s3);
  for (const [k, v] of Object.entries(so.stats.mem)) all.mem[k] = (all.mem[k] ?? 0) + v;
  const segs = st.story?.segments ?? [];
  for (const g of segs) {
    if (g.directive) all.refl.push(g.directive.reflection);
    if (g.evaluation) all.evals[g.evaluation.result] = (all.evals[g.evaluation.result] ?? 0) + 1;
  }
  const move = Object.keys(so.found).map((k) => Math.abs(st.society.axes[k as 'expand'] - so.found[k as 'expand'] - so.offset[k as 'expand'])).reduce((a, b) => Math.max(a, b), 0);
  all.baseMove.push(move);
  rows.push({ year, seed, pop: Math.round(pop), crisis, end: st.ended?.kind ?? '', 사기폭: +width.toFixed(1), 사기: +st.society.morale.toFixed(0), 결속: +st.society.cohesion.toFixed(0), 정당성: +st.society.legitimacy.toFixed(0), 양극화: +st.society.polarization.toFixed(0),
    성향: Object.values(st.society.axes).map((v) => v.toFixed(0)).join('/'), 카드: nCards, 연속3: s3, 기준점이동: +move.toFixed(1) });
}
console.table(rows);
const cardTot = Object.values(all.cards).reduce((a, b) => a + b, 0);
const lines = [
  `판 ${rows.length}개${noStory ? '(이야기 엔진 끔)' : '(성향 확률 선택자)'}`,
  `인구 기하평균 ${Math.round(geo(all.pop))} · 위기 개월 평균 ${f1(avg(all.crisis))} · 전멸 ${all.dead}`,
  `사기 판 안 10~90% 폭: 위기 판(위기 24개월 이상) ${f1(avg(all.wCrisis))}(${all.wCrisis.length}판, 바람 25 이상) · 평온한 판 ${f1(avg(all.wCalm))}(${all.wCalm.length}판, 바람 10 이상)`,
  `쾌적함 비율(해마다): p10/p50/p90 ${f1(pct(all.comfort, 0.1) * 100)}/${f1(pct(all.comfort, 0.5) * 100)}/${f1(pct(all.comfort, 0.9) * 100)}%`,
  `방침 평가: ${Object.entries(all.evals).map(([k, v]) => `${k} ${v}`).join(', ')}`,
  `사기 평균: 위기 달 ${f1(avg(all.mCrisis))} / 평상시 ${f1(avg(all.mNormal))} (바람: 15 이상 차이)`,
  `결속: 작은 정착지 ${f1(avg(all.cohSmall))} / 큰 정착지(3만+) ${f1(avg(all.cohLarge))} (바람: 작은 쪽이 높음)`,
  `정당성 p10/p50/p90 ${f1(pct(all.leg, 0.1))}/${f1(pct(all.leg, 0.5))}/${f1(pct(all.leg, 0.9))} (바람: 45~80 안팎) · 반영률 100% 미만 선택 ${f1(all.refl.filter((x) => x < 0.999).length / Math.max(1, all.refl.length) * 100)}% (바람: 30% 이상)`,
  `정당성(판 안 p10~p90): 큰 사건 판 ${(() => { const a = all.legBig; const lo = a.filter((_, i) => i % 2 === 0), hi = a.filter((_, i) => i % 2 === 1); return `${a.length / 2}판 평균 ${f1(avg(lo))}~${f1(avg(hi))}, 가장 낮은 p10 ${f1(Math.min(...lo))}, 가장 높은 p90 ${f1(Math.max(...hi))}`; })()} (바람: 45~80 안팎) · 평온한 판 ${(() => { const a = all.legCalm; const w = a.filter((_, i) => i % 2 === 1).map((v, i) => v - a[i * 2]); return `${w.length}판 폭 평균 ${f1(avg(w))}`; })()} (바람: 15 이상)`,
  `양극화: 세대 교체기 ${f1(avg(all.polGen))} / 그 밖 ${f1(avg(all.polOther))} (바람: 교체기가 높음)`,
  `발전 집중(대기 없는 한 천체의 발전 몫, 10년 이후 평균): 판 평균 ${f1(avg(all.conc) * 100)}%, 가장 높은 판 ${f1(Math.max(...all.conc) * 100)}% · 30% 넘는 일시 정지가 있던 해 ${all.outage}`,
  `성향: ±90에 닿은 판 ${all.extreme} · 기준점 이동(최대 축) 평균 ${f1(avg(all.baseMove))}`,
  `악순환: 사기 20 미만 6개월 넘는 판 ${all.lowMoraleRuns}`,
  `결말 카드: 판당 ${f1(avg(all.cardRuns))} (바람: 10~30) · 평범한 수습 ${f1((all.cards.plain ?? 0) / Math.max(1, cardTot) * 100)}% (바람: 30% 안팎) · ${Object.entries(all.cards).map(([k, v]) => `${k} ${v}`).join(', ')}`,
  `연속 3단계: 판당 ${f1(avg(all.streak3))} (바람: 0~3)`,
  `사회 기억 종류별: ${Object.entries(all.mem).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ')}`,
];
console.log(lines.join('\n'));
if (outIdx > 0) writeFileSync(process.argv[outIdx + 1], JSON.stringify({ rows, lines }, null, 1));
