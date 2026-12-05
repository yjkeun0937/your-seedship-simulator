// 자동 운영자 오프라인 튜닝(10-4의 4번). (1+λ) 진화 전략으로 OP 조정값을 찾는다.
// 사용: npm run tune -- --evals 30 --years 250 --out sim-out/tune
//   --scenarios 2050:1,2070:1,2070:2,2090:1   (출발 연도:시드, 케이론)
//   --seed 1                                   (탐색 난수 시드)
// 결과: 평가마다 한 줄(목표값과 구성 요소), 마지막에 최적 조정값과 기본값 대비 비교. best.json에 저장한다.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runSim } from '../src/sim/sim';
import { OP_DEFAULT, setOp, type OpParams } from '../src/sim/tuning';

const args = process.argv.slice(2);
const opt = (k: string, d?: string) => {
  const i = args.indexOf(`--${k}`);
  return i >= 0 ? args[i + 1] : d;
};
const evals = Number(opt('evals', '30'));
const years = Number(opt('years', '250'));
const out = opt('out', 'sim-out/tune')!;
const scen = opt('scenarios', '2050:1,2070:1,2070:2,2090:1')!.split(',').map((x) => x.split(':').map(Number) as [number, number]);
let rs = Number(opt('seed', '1'));
const rand = () => {
  rs = (rs * 1664525 + 1013904223) % 4294967296;
  return rs / 4294967296;
};
const gauss = () => Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand());

/** 탐색 범위(이 밖으로는 나가지 않는다) */
const RANGE: Partial<Record<keyof OpParams, [number, number]>> = {
  marginBase: [0.15, 0.7],
  marginRisk: [0, 0.4],
  growPerSite: [0.05, 0.5],
  spaceFrac: [0.05, 0.4],
  spaceTrigger: [0.7, 0.95],
  energyValue: [0.05, 0.6],
  machineChipShare: [0.3, 0.85],
  concentrationLimit: [0.4, 0.9],
  concentrationPenalty: [0.4, 1],
  laborSlack: [0.8, 3],
  popPerNewBase: [20, 150],
};
const KEYS = Object.keys(RANGE) as (keyof OpParams)[];

/**
 * 목표 함수(작을수록 좋다). 연대기 기준 곡선과 운영 품질을 함께 본다.
 * - 전멸 +100
 * - 성장: 시대별 기준 인구(100년)와 log10 차이 × 10. 2050 500명, 2070 1.5만 명(케이론 연대기 162년 10만 명의 곡선), 2090 5만 명
 * - 위기 개월 비율 × 30, 식량 부족 개월 비율 × 30
 * - 말기 감소(최대 대비 끝 인구 감소율) × 10
 */
const TARGET100: Record<number, number> = { 2050: 500, 2070: 15000, 2090: 50000 };
function evaluate(p: OpParams): { f: number; parts: string } {
  setOp(p);
  let f = 0;
  const parts: string[] = [];
  for (const [year, seed] of scen) {
    const { state: s, series } = runSim({ seed, year: year as 2050, system: 'keiron', months: years * 12 });
    const pop = series.map((x) => x.pop[0] + x.pop[1] + x.pop[2]);
    const at = (y: number) => pop[Math.min(pop.length - 1, y * 12 - 1)] ?? 0;
    const peak = Math.max(...pop);
    const end = pop[pop.length - 1];
    const dead = s.ended?.kind === '전멸' || end < 1;
    const growth = Math.abs(Math.log10(Math.max(1, at(100)) / TARGET100[year])) * 10;
    const crisisM = s.events.filter((e) => e.kind === 'alert').length;
    const foodM = series.filter((x, i) => i > 0 && x.stock[11] < 1).length / series.length;
    const decline = peak > 0 ? Math.max(0, 1 - end / peak) : 1;
    const v = (dead ? 100 : 0) + growth + (crisisM / (years * 12)) * 30 * 12 + foodM * 30 + decline * 10;
    f += v;
    parts.push(`${year}s${seed}:${Math.round(at(100))}/${Math.round(end)}(${v.toFixed(1)})`);
  }
  setOp({});
  return { f, parts: parts.join(' ') };
}

function mutate(p: OpParams, sigma: number): OpParams {
  const q = { ...p };
  for (const k of KEYS) {
    if (rand() > 0.5) continue;
    const [lo, hi] = RANGE[k]!;
    q[k] = Math.min(hi, Math.max(lo, (p[k] as number) + gauss() * sigma * (hi - lo))) as never;
  }
  return q;
}

mkdirSync(out, { recursive: true });
const t0 = Date.now();
const base = evaluate(OP_DEFAULT);
console.log(`기본값 f=${base.f.toFixed(2)} ${base.parts}`);
let best = { p: { ...OP_DEFAULT }, ...base };
let sigma = 0.2;
const log: { i: number; f: number; parts: string; p: OpParams }[] = [];
for (let i = 1; i <= evals; i++) {
  const p = mutate(best.p, sigma);
  const r = evaluate(p);
  log.push({ i, f: r.f, parts: r.parts, p });
  const better = r.f < best.f;
  if (better) best = { p, ...r };
  // 1/5 규칙: 성공하면 넓히고 실패하면 좁힌다
  sigma = Math.min(0.4, Math.max(0.03, sigma * (better ? 1.5 : 0.85)));
  console.log(`${i}/${evals} f=${r.f.toFixed(2)}${better ? ' ★' : ''} σ=${sigma.toFixed(2)} ${r.parts}`);
}
const diff = KEYS.filter((k) => Math.abs((best.p[k] as number) - (OP_DEFAULT[k] as number)) > 1e-9)
  .map((k) => `${k} ${(OP_DEFAULT[k] as number).toFixed(3)} → ${(best.p[k] as number).toFixed(3)}`);
console.log(`\n최적 f=${best.f.toFixed(2)}(기본 ${base.f.toFixed(2)}) ${best.parts}\n바뀐 값: ${diff.join(', ') || '없음'}\n${((Date.now() - t0) / 1000).toFixed(0)}초`);
writeFileSync(join(out, 'best.json'), JSON.stringify({ base: base.f, best: best.f, params: best.p, scenarios: scen, years, log }, null, 2));
