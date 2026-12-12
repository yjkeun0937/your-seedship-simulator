// 대사업 리포트(v0.15, 기획 4-4 밸런싱 목표). 케이론·카드 없음·자동 추천으로 여러 판을 돌려 대사업 지표를 모은다.
//
//   npm run mega -- --year 2070 --seed 1 --runs 20 [--years 400] [--json out.json]
//
// 지표: 첫 대사업 착수, 완료 대사업 수와 종류, 씨앗선(첫 출항·척수), 자료를 받은 외부 항성계, 표결(통과/전체),
//       합금·첨단 최대 생산 용량 중 모항 행성 밖 비율(300년), 일손 유휴(200년 이후 평균), 평시 의제 비율(200년 이후), 인구.

import { writeFileSync } from 'node:fs';
import { runSim } from '../src/sim/sim';
import { FAC } from '../src/sim/data';
import { aiTotalCap, facEff, extractCoef, popSplit } from '../src/sim/model';
import { projectStats } from '../src/sim/projects';
import type { SimState } from '../src/sim/types';
import { OP } from '../src/sim/tuning';

const args = process.argv.slice(2);
const opt = (name: string, def?: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const year = Number(opt('year', '2070')) as 2050 | 2070 | 2090;
const seed0 = Number(opt('seed', '1'));
const runs = Number(opt('runs', '10'));
const yearsLen = Number(opt('years', '400'));
const system = opt('system', 'keiron')!;
// --op key=value,…: 운영자 조정값(OP)을 바꿔 비교한다
for (const kv of (opt('op') ?? '').split(',').filter(Boolean)) {
  const [k, v] = kv.split('=');
  (OP as unknown as Record<string, number>)[k] = Number(v);
}
// --mult key=value,…: 시작 조건 배율(예: embryos=2)
const startMult: Record<string, number> = {};
for (const kv of (opt('mult') ?? '').split(',').filter(Boolean)) {
  const [k, v] = kv.split('=');
  startMult[k] = Number(v);
}

function offHome(s: SimState): { alloy: number; chip: number } {
  const tot = { alloy: 0, chip: 0 };
  const off = { alloy: 0, chip: 0 };
  for (const b of s.bases) for (const f of Object.values(b.fac)) {
    const d = FAC[f.type];
    for (const r of ['alloy', 'chip'] as const) {
      const v = (d.outputs?.[r] ?? 0) * f.cap * facEff(s, b, f.type) * extractCoef(s, b, d);
      tot[r] += v;
      if (!(b.body === s.world.home && b.loc === 'surface')) off[r] += v;
    }
  }
  return { alloy: tot.alloy ? off.alloy / tot.alloy : 0, chip: tot.chip ? off.chip / tot.chip : 0 };
}

const rows: Record<string, unknown>[] = [];
for (let i = 0; i < runs; i++) {
  const seed = seed0 + i;
  const andr: number[] = [], aiT: number[] = [], compC: number[] = [];
  let resAi = 0, resLab = 0, aiUsed300 = 0;
  let idleSum = 0, idleN = 0, off300 = { alloy: 0, chip: 0 }, pop200 = 0, pop100 = 0, starveM = 0;
  const { state: s } = runSim({
    seed, year, system: system === 'keiron' ? 'keiron' : Number(system), months: yearsLen * 12, start: { luck: '카드 없음', mult: startMult }, story: { chooser: 'recommend' },
    onMonth: (st) => {
      if (st.m >= 200 * 12) {
        idleSum += st.laborUse.idle;
        idleN += 1;
      }
      resAi += st.researchMonth.ai;
      resLab += st.researchMonth.lab;
      if ((st.m + 1) % (100 * 12) === 0) {
        andr.push(Math.round(st.androids));
        aiT.push(Math.round(aiTotalCap(st)));
        compC.push(Math.round(st.bases.reduce((a, b) => a + (b.fac.compute?.cap ?? 0), 0)));
      }
      if (st.m === 300 * 12 - 1) { aiUsed300 = st.laborUse.ai; }
      if (st.m === 300 * 12 - 1) off300 = offHome(st);
      if (st.m === 200 * 12 - 1) pop200 = popSplit(st).awake;
      if (st.m === 100 * 12 - 1) pop100 = popSplit(st).awake;
      if (st.shortage.food > 0.02) starveM += 1;
    },
  });
  const ps = projectStats(s);
  const segs = s.story?.segments ?? [];
  const late = segs.filter((x) => x.startM >= 200 * 12 && x.agenda);
  const peace = late.filter((x) => x.agenda?.topic === 'peace').length;
  const topics: Record<string, number> = {};
  for (const x of segs) if (x.agenda) topics[x.agenda.topic] = (topics[x.agenda.topic] ?? 0) + 1;
  const row = {
    seed, end: s.ended?.kind, years: Math.round(s.m / 12), pop: Math.round(popSplit(s).awake), pop100: Math.round(pop100), pop200: Math.round(pop200), starveM,
    leap1Y: (() => { const e = s.events.find((x) => x.kind === 'leap'); return e ? Math.round(e.m / 12) : null; })(),
    t3Y: (() => { const e = s.events.filter((x) => x.kind === 'leapEnd')[s.world.era.year === 2050 ? 1 : 0]; return s.world.era.year === 2090 ? 0 : e ? Math.round(e.m / 12) : null; })(), research: Math.round(s.research),
    firstStartY: ps.firstStart !== undefined ? Math.round(ps.firstStart / 12) : null, done: ps.done, doneKinds: ps.doneKinds.join(','), active: ps.active.join(','),
    seeds: ps.seeds, firstSeedY: ps.firstSeed !== undefined ? Math.round(ps.firstSeed / 12) : null, probes: ps.probes, data: ps.data, votes: `${ps.votesPassed}/${ps.votes}`,
    off300: `${Math.round(off300.alloy * 100)}/${Math.round(off300.chip * 100)}`, idle200: idleN ? Math.round((idleSum / idleN) * 100) : null,
    peace200: late.length ? Math.round((peace / late.length) * 100) : null, megaAg: (topics.mega ?? 0) + (topics.megaSpeed ?? 0) + (topics.probe ?? 0),
    andr: andr.join('/'), aiCap: aiT.join('/'), compute: compC.join('/'), aiUsed300: Math.round(aiUsed300), aiRes: resAi + resLab > 0 ? Math.round((resAi / (resAi + resLab)) * 1000) / 10 : 0,
    swarm: Math.round(s.bases.find((b) => b.kind === 'swarm')?.fac.swarm?.cap ?? 0),
    repairs: s.events.filter((e) => e.kind === 'complete' && e.text.endsWith('복구')).length,
    seedYs: s.events.filter((e) => e.kind === 'project' && e.text.startsWith('★ 씨앗선 출항')).map((e) => Math.round(e.m / 12)),
    seedVotes: (s.proj?.votes ?? []).filter((v) => v.kind === 'seedship').map((v) => `${Math.round(v.m / 12)}${v.round === 2 ? 'b' : 'a'}${v.pass ? '+' : '-'}`).join(' '),
  };
  rows.push(row);
  console.log(JSON.stringify(row));
}
const json = opt('json');
if (json) writeFileSync(json, JSON.stringify(rows, null, 1));
