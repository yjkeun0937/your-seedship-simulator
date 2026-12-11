// 결말 화면의 통계·태그·개척 기록 점수(v0.14, 프로젝트 문서 `claude/v0.14-기획-결정.md` 5-2·5-3).
// 점수는 결말 화면의 요약일 뿐 게임 진행에는 영향을 주지 않는다(기획자 결정).

import { ERAS } from './data';
import { popSplit } from './model';
import type { MonthSummary, SimState } from './types';

export interface ScorePart { name: string; value: number; max: number; note: string }

export interface EndingSummary {
  kind: string;
  months: number;
  tags: string[];
  stats: { label: string; value: string }[];
  score: { parts: ScorePart[]; base: number; mul: { name: string; value: number }[]; M: number; final: number };
}

/** 출발 여건 등급별 보정(어려울수록 크게): 불합리 … 옆집 이사 */
export const GRADE_SCORE_MUL = [2.2, 1.7, 1.3, 1.0, 0.9, 0.8, 0.7];

const r0 = (v: number) => Math.round(v);

export function endingSummary(s: SimState, series: MonthSummary[] = []): EndingSummary {
  const sp = popSplit(s);
  const era = ERAS[s.world.era.year];
  const humans = sp.awake + s.people.dormant;
  const pops = series.map((x) => x.pop[0] + x.pop[1] + x.pop[2]);
  const peak = pops.length ? Math.max(...pops) : sp.awake;
  const peakM = pops.length ? pops.indexOf(peak) : s.m;
  const nonShip = s.bases.filter((b) => b.kind !== 'ship');
  const bodies = new Set(nonShip.filter((b) => b.loc !== 'star').map((b) => b.body));
  const systems = new Set(nonShip.filter((b) => b.loc !== 'star').map((b) => s.world.bodies[b.body]?.system).filter(Boolean));
  const spaceKinds = new Set(nonShip.filter((b) => ['station', 'deepbase', 'floatbase', 'habitat', 'swarm'].includes(b.kind)).map((b) => b.kind));
  const leaps = s.events.filter((e) => e.kind === 'leapEnd').length;
  const startResearch = { 2050: 5000, 2070: 20000, 2090: 200000 }[s.world.era.year] ?? 5000;
  const seedships: number = s.proj?.seeds ?? 0;
  const terraform: number = 0;

  // ---- 기본 점수(최종 상태)
  const growth = 300 * Math.min(1, Math.max(0, Math.log10(Math.max(1, humans) / Math.max(1, era.dormant))) / 3);
  const tech = 100 * Math.min(1, Math.max(0, 0.4 * leaps + 0.1 * Math.log2(Math.max(1, s.research) / startResearch)));
  const homeSys = s.world.homeSystem;
  const pioneer = Math.min(300,
    Math.min(150, 30 * Math.max(0, bodies.size - (bodies.has(s.world.home) ? 1 : 0)))
    + Math.min(60, 30 * [...systems].filter((x) => x !== homeSys).length)
    + Math.min(50, 10 * spaceKinds.size)
    + Math.min(40, 20 * terraform));
  const seed = seedships >= 3 ? 300 : seedships === 2 ? 250 : seedships === 1 ? 150 : 0;
  const parts: ScorePart[] = [
    { name: '성장', value: r0(growth), max: 300, note: `최종 인구 ${r0(humans)}명 ÷ 출발 동면인 ${era.dormant}명` },
    { name: '기술', value: r0(tech), max: 100, note: `도약 ${leaps}회, 연구 ${r0(s.research).toLocaleString()}` },
    { name: '개척', value: r0(pioneer), max: 300, note: `천체 ${bodies.size}곳, 천체계 ${systems.size}곳, 우주 거점 ${spaceKinds.size}종` },
    { name: '씨앗선', value: seed, max: 300, note: `씨앗선 ${seedships}척` },
  ];
  const base = parts.reduce((a, p) => a + p.value, 0);
  // ---- 출발 보정
  const gi = s.start?.grade.index ?? 3;
  const gm = GRADE_SCORE_MUL[gi] ?? 1;
  const L = s.start?.luck && s.start.luck !== '카드 없음' ? s.start.cardTotal : 0;
  const lm = Math.round((1 - L / 200) * 100) / 100;
  const M = Math.max(0.6, Math.min(3, gm * lm));
  const mul = [
    { name: `출발 여건: ${s.start?.grade.name ?? '보통의 개척'}`, value: gm },
    ...(L ? [{ name: `도착 운(카드 총점 ${L > 0 ? '+' : ''}${L})`, value: lm }] : []),
  ];
  const final = r0(base * M);

  // ---- 태그
  const tags: string[] = [];
  if (seedships) tags.push(`씨앗선 ${seedships}척`);
  tags.push(`개척 천체 ${bodies.size}곳`);
  if (spaceKinds.has('swarm')) tags.push('스웜');
  // v0.15 대사업 태그(점수는 씨앗선 칸 그대로)
  const done = s.proj?.done ?? [];
  if (done.some((d) => d.kind === 'elevator')) tags.push('우주 엘리베이터');
  if (done.some((d) => d.kind === 'habitat') || s.bases.some((b) => b.kind === 'megahab')) tags.push('거대 우주 거주구');
  if (s.proj?.probes) tags.push(`탐사선 ${s.proj.probes}척`);
  tags.push(`지구 링크 ${s.earth.silentUntil > s.m ? '침묵' : ['낮음', '중간', '높음'][Math.min(2, s.world.era.link - 1 + (s.start?.linkBonus ?? 0))]}`);
  if (s.events.some((e) => e.kind === 'milestone' && e.text.startsWith('기계가 키운 세대'))) tags.push('기계가 키운 세대');
  if (s.emergency) tags.push(`긴급 출발(준비 ${s.emergency}년)`);
  if ((s.overwork?.episodes ?? 0) > 0 || (s.overwork?.level ?? 0) > 0) tags.push('비상 근무를 겪음');

  const big = s.events.filter((e) => e.kind === 'risk' && /(중대|치명)/.test(e.text)).length;
  const segs = s.story?.segments ?? [];
  const chosen = segs.filter((g) => g.chosen);
  const byPlayer = chosen.filter((g) => g.chooser === 'player').length;
  const defy = s.social?.stats.mem.defy ?? 0;
  const ow = s.overwork?.hist ?? [0, 0, 0, 0];
  const yrs = (m: number) => `${Math.floor(m / 12)}년${m % 12 ? ` ${m % 12}개월` : ''}`;
  const stats = [
    { label: '도착 후 기간', value: yrs(s.m) },
    { label: '최종 인구(깨어 있음 / 동면)', value: `${r0(sp.awake).toLocaleString()} / ${s.people.dormant.toLocaleString()}` },
    { label: '최대 인구', value: `${r0(peak).toLocaleString()}명(${Math.floor(peakM / 12)}년째)` },
    { label: '출생 / 사망 누계', value: `${r0(s.people.vital.born).toLocaleString()} / ${r0(s.people.vital.deaths).toLocaleString()}` },
    { label: '거점 / 천체 / 천체계', value: `${nonShip.length} / ${bodies.size} / ${systems.size}` },
    { label: '기술 등급 · 연구', value: `T${s.tech.level} · ${r0(s.research).toLocaleString()}` },
    { label: '최대 에너지', value: `${r0(Math.max(...series.map((x) => x.energy[0]), s.energy.prod)).toLocaleString()}` },
    { label: '사기 · 결속 · 정당성 · 양극화', value: `${r0(s.society.morale)} · ${r0(s.society.cohesion)} · ${r0(s.society.legitimacy)} · ${r0(s.society.polarization)}` },
    { label: '성향(확장 · 모험 · 합의 · AI)', value: `${r0(s.society.axes.expand)} · ${r0(s.society.axes.risk)} · ${r0(s.society.axes.consensus)} · ${r0(s.society.axes.ai)}` },
    { label: '큰 재해(중대·치명)', value: `${big}번` },
    { label: '선택(직접 / 자동)', value: `${byPlayer} / ${chosen.length - byPlayer}` },
    { label: '민심을 거스른 결정', value: `${defy}번` },
    { label: '비상 근무(1 / 2 / 3단계)', value: `${yrs(ow[1])} / ${yrs(ow[2])} / ${yrs(ow[3])}` },
  ];
  return { kind: s.ended?.kind ?? '진행 중', months: s.m, tags, stats, score: { parts, base, mul, M: Math.round(M * 100) / 100, final } };
}
