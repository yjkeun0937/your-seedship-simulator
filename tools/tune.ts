// 자동 운영자 오프라인 튜닝(10-4의 4번). (1+1) 진화 전략(1/5 규칙)으로 OP 조정값을 찾는다.
// 사용:
//   npm run tune -- --evals 20 --out sim-out/tune                 새로 시작
//   npm run tune -- --evals 20 --out sim-out/tune --resume        같은 폴더의 state.json에서 이어서
//   npm run tune -- --validate --out sim-out/tune                  최적값과 기본값을 검증 시나리오로 비교만
// 옵션:
//   --train 2050:1-6,2070:1-2,2090:1     학습 시나리오(출발 연도:시드 범위, 케이론)
//   --valid 2050:7-14,2070:3-5,2090:2-3  검증 시나리오(학습과 다른 시드)
//   --years 400                          한 판 길이
//   --seed 1                             탐색 난수 시드
//   --story                              이야기 엔진을 켜고(성향 확률 선택자) 돌린다(v0.11)
// 결과: state.json(이어서 하기용), best.json(최적값·검증 결과). 검증에서도 기본값보다 좋을 때만 '채택 권장'을 낸다.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runSim } from '../src/sim/sim';
import { OP_DEFAULT, setOp, type OpParams } from '../src/sim/tuning';
import { RES_IDS } from '../src/sim/data';
const FOOD_I = RES_IDS.indexOf('food');

const args = process.argv.slice(2);
const opt = (k: string, d?: string) => {
  const i = args.indexOf(`--${k}`);
  return i >= 0 ? args[i + 1] : d;
};
const has = (k: string) => args.includes(`--${k}`);
const evals = Number(opt('evals', '20'));
const years = Number(opt('years', '400'));
const out = opt('out', 'sim-out/tune')!;
const parse = (spec: string): [number, number][] =>
  spec.split(',').flatMap((x) => {
    const [y, r] = x.split(':');
    const [a, b] = r.split('-').map(Number);
    return Array.from({ length: (b ?? a) - a + 1 }, (_, i) => [Number(y), a + i] as [number, number]);
  });
const train = parse(opt('train', '2050:1-6,2070:1-2,2090:1')!);
const valid = parse(opt('valid', '2050:7-14,2070:3-5,2090:2-3')!);

/** 탐색 범위(이 밖으로는 나가지 않는다). 수용 한계 값은 기획 결정이라 튜닝하지 않는다 */
const RANGE: Partial<Record<keyof OpParams, [number, number]>> = {
  marginBase: [0.15, 0.7],
  marginRisk: [0, 0.4],
  growPerSite: [0.08, 0.4],
  spaceFrac: [0.05, 0.25],
  spaceFracSmall: [0.3, 0.7],
  spaceTrigger: [0.75, 0.95],
  energyValue: [0.05, 0.6],
  machineChipShare: [0.35, 0.85],
  concentrationLimit: [0.4, 0.9],
  concentrationPenalty: [0.5, 1],
  laborSlack: [0.8, 3],
  popPerNewBase: [20, 150],
};
const KEYS = Object.keys(RANGE) as (keyof OpParams)[];

/**
 * 목표 함수(작을수록 좋다). 시나리오마다 더하고 시나리오 수로 나눈다.
 * - 전멸 +100
 * - 성장: 100년 인구와 시대별 기준(2050 500명, 2070 1.5만 명 = 케이론 연대기 162년 10만 명의 곡선, 2090 5만 명)의 log10 차 × 10
 * - 위기 횟수(연당) × 30, 식량 바닥 개월 비율 × 30
 * - 말기 감소(최대 대비 끝 인구 감소율) × 10
 */
const TARGET100: Record<number, number> = { 2050: 500, 2070: 15000, 2090: 50000 };
function evaluate(p: OpParams, scen: [number, number][]): { f: number; parts: string } {
  setOp(p);
  let f = 0;
  const parts: string[] = [];
  for (const [year, seed] of scen) {
    const { state: s, series } = runSim({ seed, year: year as 2050, system: 'keiron', months: years * 12, story: has('story') ? { chooser: 'affinity', segMonths: 'random' } : undefined });
    const pop = series.map((x) => x.pop[0] + x.pop[1] + x.pop[2]);
    const at = (y: number) => pop[Math.min(pop.length - 1, y * 12 - 1)] ?? 0;
    const peak = Math.max(...pop);
    const end = pop[pop.length - 1];
    const dead = s.ended?.kind === '전멸' || end < 1;
    const growth = Math.abs(Math.log10(Math.max(1, at(100)) / TARGET100[year])) * 10;
    const crises = s.events.filter((e) => e.kind === 'alert').length / years;
    const foodM = series.filter((x, i) => i > 0 && x.stock[FOOD_I] < 1).length / series.length;
    const decline = peak > 0 ? Math.max(0, 1 - end / peak) : 1;
    const v = (dead ? 100 : 0) + growth + crises * 30 + foodM * 30 + decline * 10;
    f += v;
    parts.push(`${year}s${seed}:${Math.round(end)}`);
  }
  setOp({});
  return { f: f / scen.length, parts: parts.join(' ') };
}

interface State { best: { p: OpParams; f: number }; base: number; sigma: number; rs: number; i: number; log: { i: number; f: number; better: boolean; p: OpParams }[] }
mkdirSync(out, { recursive: true });
const statePath = join(out, 'state.json');
const t0 = Date.now();

if (!has('validate')) {
  let st: State;
  if (has('resume') && existsSync(statePath)) {
    st = JSON.parse(readFileSync(statePath, 'utf8'));
    console.log(`이어서: ${st.i}회까지, 최적 f=${st.best.f.toFixed(3)}(기본 ${st.base.toFixed(3)}), σ=${st.sigma.toFixed(3)}`);
  } else {
    const base = evaluate(OP_DEFAULT, train);
    console.log(`기본값 f=${base.f.toFixed(3)} ${base.parts}`);
    st = { best: { p: { ...OP_DEFAULT }, f: base.f }, base: base.f, sigma: 0.2, rs: Number(opt('seed', '1')), i: 0, log: [] };
  }
  const rand = () => {
    st.rs = (st.rs * 1664525 + 1013904223) % 4294967296;
    return st.rs / 4294967296;
  };
  const gauss = () => Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand());
  for (let k = 0; k < evals; k++) {
    st.i++;
    const p = { ...st.best.p };
    for (const key of KEYS) {
      if (rand() > 0.5) continue;
      const [lo, hi] = RANGE[key]!;
      p[key] = Math.min(hi, Math.max(lo, (st.best.p[key] as number) + gauss() * st.sigma * (hi - lo))) as never;
    }
    const r = evaluate(p, train);
    const better = r.f < st.best.f;
    if (better) st.best = { p, f: r.f };
    st.sigma = Math.min(0.4, Math.max(0.03, st.sigma * (better ? 1.5 : 0.85)));
    st.log.push({ i: st.i, f: r.f, better, p });
    writeFileSync(statePath, JSON.stringify(st, null, 2));
    console.log(`${st.i} f=${r.f.toFixed(3)}${better ? ' ★' : ''} σ=${st.sigma.toFixed(2)} ${r.parts}`);
  }
  console.log(`학습 최적 f=${st.best.f.toFixed(3)}(기본 ${st.base.toFixed(3)}), ${((Date.now() - t0) / 1000).toFixed(0)}초`);
}

if (has('validate') || has('final')) {
  const st: State = JSON.parse(readFileSync(statePath, 'utf8'));
  const vb = evaluate(OP_DEFAULT, valid);
  const vt = evaluate(st.best.p, valid);
  const diff = KEYS.filter((k) => Math.abs((st.best.p[k] as number) - (OP_DEFAULT[k] as number)) > 1e-9)
    .map((k) => `${k} ${(OP_DEFAULT[k] as number).toFixed(3)} → ${(st.best.p[k] as number).toFixed(3)}`);
  const adopt = vt.f < vb.f * 0.95;
  console.log(`검증: 기본 f=${vb.f.toFixed(3)} [${vb.parts}]\n      최적 f=${vt.f.toFixed(3)} [${vt.parts}]\n바뀐 값: ${diff.join(', ') || '없음'}\n${adopt ? '채택 권장(검증에서 5% 넘게 좋음)' : '채택하지 않음(검증에서 충분히 좋지 않음)'}`);
  writeFileSync(join(out, 'best.json'), JSON.stringify({ trainBase: st.base, trainBest: st.best.f, validBase: vb.f, validBest: vt.f, adopt, params: st.best.p, diff, train, valid, years }, null, 2));
}
