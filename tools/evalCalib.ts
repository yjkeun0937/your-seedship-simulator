// 방침 평가 문턱 보정(v0.11.3): npm run evalcalib -- [--quick]
// 판마다 평가 점수(자연 추세 대비)를 모아 지표별로 30%·60% 지점을 낸다. 좋아짐 40%·그대로 30%·나빠짐 30%(기획자 결정 4:3:3)
import { runSim } from '../src/sim/sim';
import { EVAL_BANDS } from '../src/sim/story/engine';

const quick = process.argv.includes('--quick');
const seeds = quick ? [1, 2] : [1, 2, 3, 4, 5, 6];
const sc: Record<string, number[]> = {};
const res: Record<string, Record<string, number>> = {};
for (const year of [2050, 2070, 2090] as const) for (const seed of seeds) {
  const r = runSim({ system: 'keiron', year, seed, story: { chooser: 'affinity', segMonths: 'random' } });
  for (const g of r.state.story!.segments) {
    const e = g.evaluation;
    if (!e) continue;
    (res[e.metric] ??= {})[e.result] = (res[e.metric][e.result] ?? 0) + 1;
    if (e.score !== undefined) (sc[e.metric] ??= []).push(e.score);
  }
}
const q = (a: number[], p: number) => { const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(p * b.length))]; };
const tot: Record<string, number> = {};
for (const [k, r] of Object.entries(res)) {
  for (const [kk, v] of Object.entries(r)) tot[kk] = (tot[kk] ?? 0) + v;
  const a = sc[k] ?? [];
  const b = EVAL_BANDS[k];
  console.log(`${k.padEnd(14)} n=${String(a.length).padStart(4)} 결과 ${JSON.stringify(r)}${a.length ? ` · 제안 bad=q30 ${q(a, 0.3).toFixed(4)} good=q60 ${q(a, 0.6).toFixed(4)} · 지금 ${b ? `${b.bad}/${b.good}` : '-'}` : ''}`);
}
const n = Object.values(tot).reduce((x, y) => x + y, 0);
console.log('전체', Object.entries(tot).map(([k, v]) => `${k} ${v}(${((v / n) * 100).toFixed(0)}%)`).join(', '));
