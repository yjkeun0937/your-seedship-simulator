// 헤드리스 시뮬레이터 러너(v0.10). AI를 부르지 않고 게임과 같은 엔진(src/sim)을 돌린다.
//
//   npm run sim -- --system keiron --year 2070 --seed 1 --runs 4 --years 400 --out sim-out/keiron-2070
//   npm run sim -- --system 11,22,33 --year 2050,2070,2090 --runs 2
//
// 옵션
//   --system   keiron 또는 무작위 항성계 시드(쉼표로 여러 개)
//   --year     출발 연도 2050 · 2070 · 2090(쉼표로 여러 개)
//   --seed     첫 내부 시드(기본 1), --runs 판 수(시드 seed, seed+1, …)
//   --years    기간(기본 400년)
//   --emergency 긴급 출발 준비 기간 1 · 3 · 5
//   --luck     도착 운(v0.14): 카드없음 · 참담 · 불운 · 보통 · 다행 · 축복 · 무작위(기본 카드없음)
//   --mult     항목 배수(v0.14): 예) dormant=1.5,stock=0.5 (dormant·embryos·wombs·kit·drones·stock·reactor·foodMonths·hydro)
//   --story    이야기 엔진을 켠다(추천안 자동 선택)
//   --out      출력 폴더(기본 sim-out/<시각>)
//   --no-jsonl 판별 JSONL을 쓰지 않는다
//
// 출력
//   summary.json            판별 지표
//   report.html             차트와 표(브라우저로 연다)
//   <판>.series.jsonl       월별 요약(기록 v4의 series)
//   <판>.events.jsonl       코드 사건(추적 trace 포함)
//   <판>.decisions.jsonl    자동 운영자 결정과 이유

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runSim } from '../src/sim/sim';
import type { LuckLevel } from '../src/sim/start';
import type { MonthSummary } from '../src/sim/types';
import { buildReport, type RunSummary } from './simReport';

const args = process.argv.slice(2);
const opt = (name: string, def?: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const flag = (name: string) => args.includes(`--${name}`);

const systems = (opt('system', 'keiron') ?? 'keiron').split(',');
const years = (opt('year', '2070') ?? '2070').split(',').map(Number) as (2050 | 2070 | 2090)[];
const seed0 = Number(opt('seed', '1'));
const runs = Number(opt('runs', '3'));
const yearsLen = Number(opt('years', '400'));
const emergency = opt('emergency') ? (Number(opt('emergency')) as 1 | 3 | 5) : undefined;
const luckArg = opt('luck', '카드없음')!;
const luck = (luckArg === '카드없음' ? '카드 없음' : luckArg) as LuckLevel | '무작위';
const mult: Record<string, number> = {};
for (const kv of (opt('mult') ?? '').split(',').filter(Boolean)) {
  const [k, v] = kv.split('=');
  mult[k] = Number(v);
}
const story = flag('story') ? { chooser: 'recommend' as const } : undefined;
const out = opt('out', join('sim-out', new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)))!;
const writeJsonl = !flag('no-jsonl');

mkdirSync(out, { recursive: true });
const summaries: RunSummary[] = [];
const allSeries: MonthSummary[][] = [];

for (const sys of systems) {
  for (const year of years) {
    for (let k = 0; k < runs; k++) {
      const seed = seed0 + k;
      const label = `${sys === 'keiron' ? '케이론' : `무작위${sys}`}-${year}${emergency ? `-긴급${emergency}` : ''}-s${seed}`;
      const t0 = Date.now();
      const { state: s, series } = runSim({ seed, year, system: sys === 'keiron' ? 'keiron' : Number(sys), emergency, months: yearsLen * 12, start: { luck, mult }, story });
      const ms = Date.now() - t0;
      const pops = series.map((x) => x.pop[0] + x.pop[1] + x.pop[2]);
      const peak = Math.max(...pops);
      const at = (y: number) => pops[Math.min(pops.length - 1, y * 12 - 1)] ?? 0;
      const last = series[series.length - 1];
      const events: Record<string, number> = {};
      for (const e of s.events) events[e.kind] = (events[e.kind] ?? 0) + 1;
      const highlights = s.events
        .filter((e) => ['newbase', 'leap', 'leapEnd', 'discovery', 'thawEnd', 'ending', 'milestone', 'alert'].includes(e.kind) || (e.kind === 'risk' && /치명|중대|충돌/.test(e.text)))
        .slice(0, 80)
        .map((e) => `${Math.floor(e.m / 12)}년 ${(e.m % 12) + 1}월 · ${e.text}`);
      const sum: RunSummary = {
        label, system: sys, year, seed, ending: s.ended?.kind ?? '진행 중', endYear: Math.round(((s.ended?.m ?? s.m) + 1) / 12), ms,
        pop: { y10: at(10), y50: at(50), y100: at(100), y200: at(200), y400: at(400) }, peak, peakYear: Math.round((pops.indexOf(peak) + 1) / 12),
        research: { y100: series[Math.min(series.length - 1, 1199)]?.research[0] ?? 0, end: last.research[0], bonus: last.research[3] },
        leapYears: s.events.filter((e) => e.kind === 'leap').map((e) => Math.floor(e.m / 12)),
        energyEnd: last.energy[0], bodies: last.bodies, bases: last.bases, tech: last.tech, crises: events.alert ?? 0, events, highlights,
      };
      summaries.push(sum);
      allSeries.push(series);
      if (writeJsonl) {
        writeFileSync(join(out, `${label}.series.jsonl`), series.map((x) => JSON.stringify(x)).join('\n'));
        writeFileSync(join(out, `${label}.events.jsonl`), s.events.map((x) => JSON.stringify(x)).join('\n'));
        writeFileSync(join(out, `${label}.decisions.jsonl`), s.decisions.map((x) => JSON.stringify(x)).join('\n'));
      }
      console.log(`${label}: ${sum.ending}(${sum.endYear}년) 인구 10년 ${Math.round(at(10))} · 100년 ${Math.round(at(100))} · 400년 ${Math.round(at(400))} · 최대 ${Math.round(peak)} · 천체 ${sum.bodies} · T${sum.tech.toFixed(1)}${sum.leapYears.length ? `(도약 ${sum.leapYears.join('·')}년)` : ''} · 연구 ${Math.round(last.research[0]).toLocaleString()}(b ${last.research[3]}) · 위기 ${sum.crises} · 굶주림 ${Math.round(s.people.vital.deathsFamine)} · 비상근무 ${(s.overwork?.hist ?? [0, 0, 0, 0]).map((x) => Math.round((x / Math.max(1, s.m)) * 100)).join('/')}% · 사기10년 ${series[Math.min(series.length - 1, 119)]?.society[0].toFixed(0)} · ${s.start?.grade.name}(D ${s.start?.D}) · ${(ms / 1000).toFixed(1)}s`);
    }
  }
}

writeFileSync(join(out, 'summary.json'), JSON.stringify(summaries, null, 2));
writeFileSync(join(out, 'report.html'), buildReport(`헤드리스 시뮬레이션 리포트 (v0.14) — ${systems.join(', ')} · ${years.join(', ')}`, summaries, allSeries));
console.log(`\n출력: ${out}/report.html, summary.json${writeJsonl ? ', *.jsonl' : ''}`);
