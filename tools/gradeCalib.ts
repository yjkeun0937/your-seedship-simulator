// 출발 여건 등급 경계 보정(v0.14): 무작위 항성계 300개(2070 정상·배수 1)의 점수 분포와 케이론 점수를 본다.
//   npm run gradecalib
import { buildWorld } from '../src/sim/world';
import { generateSystem, keironSystem } from '../src/sim/starsystem';
import { GRADE_CUTS, gradeOf, normMult, systemIndicators } from '../src/sim/start';

const m1 = normMult();
const scores: number[] = [];
const ind: Record<string, number[]> = {};
for (let i = 1; i <= 300; i++) {
  const w = buildWorld(generateSystem(i * 7919), 2070);
  const g = gradeOf(w, 2070, m1);
  scores.push(g.score);
  for (const [k, v] of Object.entries(systemIndicators(w))) (ind[k] ??= []).push(v);
}
scores.sort((a, b) => a - b);
const q = (p: number) => scores[Math.min(scores.length - 1, Math.floor(p * scores.length))];
console.log('분위수 1% 5% 32% 50% 93% 99%:', [0.01, 0.05, 0.32, 0.5, 0.93, 0.99].map((p) => q(p).toFixed(3)).join(' '));
for (const [k, v] of Object.entries(ind)) console.log(`${k}: 평균 ${(v.reduce((a, b) => a + b, 0) / v.length).toFixed(2)} 최소 ${Math.min(...v).toFixed(2)} 최대 ${Math.max(...v).toFixed(2)}`);
const counts = new Array(7).fill(0);
for (const s of scores) {
  let i = GRADE_CUTS.findIndex((c) => s < c);
  if (i < 0) i = 6;
  counts[i]++;
}
console.log('지금 경계의 단계 분포(불합리→옆집):', counts.map((c) => `${Math.round((c / 3) * 10) / 10}%`).join(' '));
for (const y of [2050, 2070, 2090] as const) {
  const w = buildWorld(keironSystem(), y);
  for (const em of [undefined, 5, 3, 1] as const) {
    const g = gradeOf(w, y, m1, em);
    console.log(`케이론 ${y}${em ? ` 긴급${em}` : ''}: ${g.score} ${g.name} ${g.bars.map((b) => `${b.label}${b.value}`).join(' ')}`);
  }
}
