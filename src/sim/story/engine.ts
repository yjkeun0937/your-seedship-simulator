// 이야기 엔진(v0.11): 구간 진행, 선택지 만들기·고르기·적용, 판정, 기간 끝 평가, 사건 고르기, 안정 정착.
// 기획: 프로젝트 문서 `claude/이야기-엔진-기획-초안.md`. AI는 v0.12에서 붙는다(문장은 지금 코드의 틀).

import { FAC, RES_NAME, type ResId } from '../data';
import { addMod, chipPressure, event, fmt, popSplit } from '../model';
import { pickSev } from '../risks';
import { activeMemories, cohesionSoftenC, defyChoice, judgeSuccess, leaderResult, provenRight, pushAxis, resolveDisaster } from '../social';
import { SOCIAL } from '../socialTuning';
import { rng } from '../rng';
import type { Base, CodeEvent, SimState, Trace } from '../types';
import { AGENDAS, PEACE, pickAgenda, type AgendaDef } from './agenda';
import { BASE_STRENGTH, FATIGUE, TAIL, directiveOf, reflectionOf, riskMul, voteDelay, wAt } from './directive';
import { POLICY, metric, type PolicyDef } from './policies';
import type { AxisKey, Directive, JudgeCat, JudgeRecord, OptionView, SegmentRecord, Situation, StoryOptions, StoryState, Weight } from './types';

export const JUDGE_P: Record<JudgeCat, number> = { 거의확실: 0.95, 유력: 0.75, 반반: 0.5, 희박: 0.2, 기적: 0.05 };
const WEIGHT_MUL: Record<Weight, number> = { 사소: 0.5, 중요: 1, 중대: 1.5, 비가역: 2 };
const NEED_NAME: Record<string, string> = {
  ...RES_NAME, energy: '전력', housing: '주거', childcare: '보육', medical: '의료', drones: '드론', androids: '안드로이드', observatory: '관측소', habitat: '회전 거주구', wombs: '인공자궁',
};

export function initStory(opt: StoryOptions): StoryState {
  return { opt, seg: 0, segStart: 0, segEnd: 0, asked: {}, segPrio: { hits: 0, months: 0, blocked: 0 }, judges: [], segments: [], popYear: [], births: [] };
}

function segLength(s: SimState, seg: number): number {
  const o = s.story!.opt.segMonths ?? 'random';
  if (typeof o === 'number') return o;
  return 12 + Math.floor(rng(s.seed, '구간', seg)() * 25); // 12~36개월(결정 1)
}

// ---------------------------------------------------------------- 매달

/** 달 맨 앞(자동 운영자 전)에 부른다. lastBirths = 지난달 출생 */
export function storyMonth(s: SimState, lastBirths: number): void {
  const st = s.story;
  if (!st) return;
  st.births.push(lastBirths);
  if (st.births.length > 36) st.births.shift();
  if (s.m % 12 === 0) st.popYear.push(popSplit(s).awake);
  // v0.11의 '출발값 되돌림(월 0.6%)'은 v0.11.1에서 성향 오프셋 감쇠(월 2%)와 세대 기준점으로 바뀌었다(social.ts)
  // 지난달 우선권이 막혔으면 센다
  if (st.prio?.hit && st.prio.blocked) st.segPrio.blocked++;
  // 첫 구간 시작(선택 없음)
  if (s.m === 0) {
    st.segEnd = segLength(s, 0);
    st.cur = { i: 0, startM: 0, endM: st.segEnd, funSlot: null };
  }
  if (s.m === st.segEnd && s.m > 0) boundary(s);
  // 판정 결과가 드러나는 달
  for (const j of st.judges) if (!j.applied && j.applyM <= s.m) applyJudge(s, j);
  // 우선권 추첨(5-4 ①): '방침' 전용 난수 줄기
  const d = directiveOf(s);
  if (d) {
    const w = wAt(d, s.m);
    const u = rng(s.seed, '방침', s.m)();
    st.prio = { w, u, hit: u < w };
    st.segPrio.months++;
    if (st.prio.hit) st.segPrio.hits++;
  } else st.prio = undefined;
}

// ---------------------------------------------------------------- 구간 경계

function boundary(s: SimState): void {
  const st = s.story!;
  // 1) 지난 구간 닫기: 방침·실행형 평가, 사건 고르기
  const cur = st.cur!;
  cur.endM = s.m;
  cur.prio = { ...st.segPrio };
  evaluate(s, cur);
  cur.summary = selectEvents(s, cur.startM, s.m);
  st.segments.push(cur);
  st.directive = undefined;
  st.segPrio = { hits: 0, months: 0, blocked: 0 };
  // 2) 안정 정착(17-1) 판정
  checkStable(s);
  // 3) 새 구간과 선택지
  st.seg++;
  const len = segLength(s, st.seg);
  st.segStart = s.m;
  st.segEnd = s.m + len;
  const rec: SegmentRecord = { i: st.seg, startM: s.m, endM: st.segEnd, funSlot: null };
  st.cur = rec;
  const choice = buildChoice(s, st.seg);
  if (!choice) return;
  Object.assign(rec, { agenda: choice.agenda, question: choice.question, weight: choice.weight, options: choice.options, situation: choice.situation });
  st.asked[choice.agenda.topic] = s.m;
  const idx = choose(s, st.seg, choice.options);
  const opt = choice.options[idx];
  rec.chosen = opt.policy;
  rec.chooser = st.opt.chooser;
  applyChoice(s, rec, opt, len, choice.weight);
}

// ---------------------------------------------------------------- 선택지 만들기(4장)

const dot = (a: OptionView['affinity'], b: OptionView['affinity']) => (['expand', 'risk', 'consensus', 'ai'] as AxisKey[]).reduce((v, k) => v + (a[k] ?? 0) * (b[k] ?? 0), 0);

export function buildChoice(s: SimState, seg: number): { agenda: NonNullable<SegmentRecord['agenda']>; question: string; weight: Weight; options: OptionView[]; situation: Situation } | undefined {
  const pick = pickAgenda(s, seg);
  let def: AgendaDef = pick.def;
  const want = s.story?.opt.options ?? 2;
  const last = s.story?.last?.policy;
  const cand = (d: AgendaDef) => d.options.flatMap((id, i) => {
    const p = POLICY[id];
    if (!p) return [];
    const f = p.feasible(s);
    if (!f) return [];
    const room = p.room?.(s) ?? { room: 1 };
    const score = (1 - i * 0.1) * room.room * (id === last ? 0.6 : 1);
    return [{ p, f, room, score }];
  });
  let list = cand(def);
  // 의제의 선택안이 모자라면 평시 선택안으로 채운다
  if (list.length < want) {
    const extra = cand(PEACE).filter((x) => !list.some((y) => y.p.id === x.p.id)).map((x) => ({ ...x, score: x.score * 0.5 }));
    list = [...list, ...extra];
    if (!cand(def).length) def = PEACE;
  }
  if (list.length < 2) return undefined;
  list.sort((a, b) => b.score - a.score);
  // 첫째는 추천(점수 최고), 나머지는 그와 성향이 가장 다른 것부터
  const chosen = [list[0]];
  while (chosen.length < want && chosen.length < list.length) {
    const rest = list.filter((x) => !chosen.includes(x));
    rest.sort((a, b) => dot(a.p.affinity, chosen[0].p.affinity) - dot(b.p.affinity, chosen[0].p.affinity) || b.score - a.score);
    chosen.push(rest[0]);
  }
  // 성향 확률(8장): s_i = Σ 친화도 × 축 ÷ 100 + 상황 점수(v0.11.1, 상한 +1), p ∝ e^(1.5 s)
  const ax = s.society.axes;
  const sc = chosen.map((c) => (Object.entries(c.p.affinity) as [AxisKey, number][]).reduce((v, [k, a]) => v + (a * ax[k]) / 100, 0) + situational(s, c.p.id).v);
  const ex = sc.map((v) => Math.exp(1.5 * v));
  const tot = ex.reduce((a, b) => a + b, 0);
  const pr = pick.def.pressure(s);
  const options: OptionView[] = chosen.map((c, i) => {
    const target = c.f.target;
    const j = c.p.judge?.(s, target);
    return {
      policy: c.p.id, kind: c.p.kind, label: c.f.label ? `${c.p.name}: ${c.f.label}` : c.p.name, hint: c.p.hint,
      affinity: c.p.affinity, p: ex[i] / tot, score: c.score, room: c.room.room, roomNote: c.room.note, target,
      judge: j ? { category: j.category, base: JUDGE_P[j.category] } : undefined,
    };
  });
  const isAction = options.some((o) => o.kind === 'action');
  const weight: Weight = options.some((o) => o.policy === 'leap!') ? '중대' : pr.U >= 2 && isAction ? '중대' : pr.U >= 1.5 ? '중요' : '사소';
  return {
    agenda: { topic: def.id, label: def.label, score: pick.score, trace: pick.trace },
    question: `${def.question}${pr.why && def !== PEACE ? ` (${pr.why})` : ''}`,
    weight, options, situation: situationOf(s, options),
  };
}

/** 상황 친화도(사회 개선 기획 6장): 사회 상태가 맞는 선택안에 점수를 더한다(상한 +1) */
export function situational(s: SimState, policy: string): { v: number; tags: string[] } {
  const so = s.society;
  const mem = new Set(activeMemories(s).map((m) => m.card));
  const tags: string[] = [];
  let v = 0;
  if (['life', 'ration', 'food'].includes(policy) && so.morale < 40) {
    v += Math.min(1, (40 - so.morale) / 20);
    tags.push('살림');
  }
  if (['safety', 'cleanup!'].includes(policy) && (s.op.crisis || mem.has('disaster-2') || mem.has('disaster-3'))) {
    v += 0.5;
    tags.push('안전');
  }
  if (policy === 'consensus' && (so.legitimacy < 45 || so.polarization > 35)) {
    v += 0.5;
    tags.push('화합');
  }
  if (['explore', 'newbase', 'leap!', 'explore!', 'settle!'].includes(policy) && (mem.has('disaster+3') || mem.has('era'))) {
    v += 0.3;
    tags.push('도전');
  }
  return { v: Math.min(1, v), tags };
}

/** 선택 시점의 상황 표시(4-5) */
export function situationOf(s: SimState, options: OptionView[]): Situation {
  const cp = chipPressure(s);
  const crisis = s.op.crisis ? `위기 ${s.op.crisisMonths}개월째${s.op.energyCut > 0 ? ': 정전' : ''}${s.shortage.food > 0.02 ? `: 식량 부족 ${Math.round(s.shortage.food * 100)}%` : ''}${s.op.upkeepShort > 0 ? ': 유지보수 부족' : ''}` : undefined;
  const survivalNeeds = Object.entries(s.op.needUrg ?? {}).filter(([, u]) => u >= 3).map(([n]) => NEED_NAME[n] ?? n);
  const deferred: string[] = [];
  if (cp.tight) deferred.push(`${cp.partsTight ? '부품' : '첨단 부품'} 압박: 탐사·드론 생산·새 거점 보류`);
  if (s.op.crisis) deferred.push('긴급하지 않은 공사 중지');
  const perOption: Record<string, string> = {};
  for (const o of options) if (o.roomNote) perOption[o.policy] = o.roomNote;
  return { crisis, survivalNeeds, deferred, perOption };
}

// ---------------------------------------------------------------- 고르기(모의 선택자, 8장)

export function choose(s: SimState, seg: number, options: OptionView[]): number {
  const st = s.story!;
  const r = rng(s.seed, '선택', seg);
  switch (st.opt.chooser) {
    case 'random': return Math.floor(r() * options.length);
    case 'recommend': return 0;
    case 'fixed': return Math.min(options.length - 1, Math.max(0, st.opt.fixed?.(seg, options) ?? 0));
    case 'affinity':
    default: {
      const u = r();
      let acc = 0;
      for (let i = 0; i < options.length; i++) {
        acc += options[i].p;
        if (u < acc) return i;
      }
      return options.length - 1;
    }
  }
}

// ---------------------------------------------------------------- 적용(5·6·7장)

function applyChoice(s: SimState, rec: SegmentRecord, opt: OptionView, months: number, weight: Weight): void {
  const st = s.story!;
  const p = POLICY[opt.policy];
  const so = s.society;
  const reflection = reflectionOf(so.legitimacy);
  // 반발(14-2): 정당성 40 미만이면 선택 때 반발이 인다(합의 회복 방침 중이면 덜하다)
  if (so.legitimacy < 40 && rng(s.seed, '반발', st.seg)() < 0.8 * riskMul(s, 'protest')) {
    addMod(s, { source: 'event', target: { kind: 'morale' }, op: 'add', value: -3, duration: { months: 12, startM: s.m }, label: '결정에 대한 반발' });
    so.polarization = Math.min(100, so.polarization + 5);
    event(s, 'policy', `결정에 대한 반발: 정당성 ${so.legitimacy.toFixed(0)} — 사기 −3(12개월), 양극화 +5`);
  }
  // 민심을 거스른 결정(결정 6): 고른 안의 가능성이 30% 미만
  const defy = defyChoice(s, opt.p, opt.label);
  st.defy = defy ? { memId: defy, label: opt.label } : undefined;
  const streak = st.last?.policy === p.id ? st.last.streak + 1 : 0;
  st.last = { policy: p.id, streak };
  const trace: Trace = {
    factors: [
      { name: '정당성', value: so.legitimacy.toFixed(0) },
      { name: '반영률', value: `${Math.round(reflection * 100)}%`, how: '0.5 + 0.5 × clamp((정당성 − 40) ÷ 30)' },
      { name: '연속 선택', value: streak, how: streak ? `× ${FATIGUE}^${streak}` : '' },
      { name: '선택자', value: st.opt.chooser },
    ],
  };
  if (p.kind === 'directive') {
    const delayM = Math.min(months - 1, voteDelay(so.axes.consensus));
    const d: Directive = {
      id: `dir${s.nextId++}`, policy: p.id, label: opt.label, startM: s.m, delayM, months, w0: BASE_STRENGTH * reflection * FATIGUE ** streak,
      tail: TAIL, reflection, effects: p.effects, goal: { metric: p.goal.metric, start: metric(s, p.goal.metric), better: p.goal.better }, weight, trace,
    };
    trace.final = d.w0;
    st.directive = d;
    rec.directive = { policy: p.id, w0: d.w0, reflection, delayM, months };
    event(s, 'choice', `선택: ${opt.label} — ${months}개월 방침(시작 세기 ${d.w0.toFixed(2)}${delayM ? `, 표결 ${delayM}개월 뒤 시행` : ''})`, { data: { policy: p.id }, trace });
    return;
  }
  // 실행형: 지금 실행하고 평가 기준만 남긴다
  const start = metric(s, p.goal.metric, opt.target);
  const text = p.apply?.(s, opt.target) ?? '';
  st.directive = undefined;
  rec.directive = undefined;
  (rec as SegmentRecord & { action?: unknown }).action = { policy: p.id, target: opt.target, start, text };
  event(s, 'choice', `선택: ${opt.label} — ${text}`, { data: { policy: p.id }, trace });
  if (opt.judge) rec.judge = rollJudge(s, p, opt, reflection);
  // 실행형 평가용 임시 방침(효과 없음, 세기 0)
  st.directive = {
    id: `act${s.nextId++}`, policy: p.id, label: opt.label, startM: s.m, delayM: 0, months, w0: 0, tail: TAIL, reflection, effects: [],
    goal: { metric: p.goal.metric, start, better: p.goal.better }, weight, trace,
  };
  (st.directive as Directive & { target?: string }).target = opt.target;
}

function rollJudge(s: SimState, p: PolicyDef, opt: OptionView, reflection: number): JudgeRecord {
  const st = s.story!;
  const cat = opt.judge!.category;
  const r = rng(s.seed, '판정', st.seg);
  const die = r();
  const pBase = JUDGE_P[cat];
  const success = die < pBase;
  const delay = p.id === 'leap!' ? 6 : p.id === 'settle!' ? 4 : 3;
  const j: JudgeRecord = {
    id: `J${st.seg}`, policy: p.id, category: cat, p: pBase, die, success, applyM: s.m + delay,
    trace: { base: pBase, factors: [{ name: '범주', value: cat }, { name: '근거', value: p.judge?.(s, opt.target)?.why ?? '' }, { name: '여건 보정 D', value: 0, how: '시작 조건 화면(v0.14) 전에는 0' }, { name: '반영률', value: reflection.toFixed(2), how: '판정 확률에는 곱하지 않는다' }], final: pBase, roll: die },
  };
  st.judges.push(j);
  event(s, 'judge', `판정 ${j.id} '${opt.label}' ${cat}(${Math.round(pBase * 100)}%) · 주사위 ${die.toFixed(2)} → ${success ? '성공' : '실패'}${success ? '' : `(결과는 ${delay}개월 뒤 드러난다)`}`, { trace: j.trace });
  return j;
}

function applyJudge(s: SimState, j: JudgeRecord): void {
  j.applied = true;
  if (j.success) {
    judgeSuccess(s, POLICY[j.policy]?.name ?? j.policy);
    return;
  }
  const r = rng(s.seed, '판정결과', j.id);
  const tr: Trace = { factors: [] };
  const sev0 = pickSev(r, [0.6, 0.32, 0.08]);
  // 도약 실패는 재해 처리(결속·결말 카드)를 거치고, 나머지는 결속으로만 낮춘다
  let sev = j.policy === 'leap!' ? sev0 : cohesionSoftenC(s, r, sev0, tr);
  const frac = sev === 'minor' ? 0.15 : sev === 'major' ? 0.35 : 0.65;
  let out = '';
  if (j.policy === 'leap!') {
    const base = [...s.bases].filter((b) => b.kind !== 'ship').sort((a, b) => facCount(b) - facCount(a))[0];
    if (base) {
      const res = resolveDisaster(s, r, base, sev0, tr, 'judge', { facs: (t) => (FAC[t].cat === 'industry' ? 1 : 0) });
      sev = res.sev;
      out = `${base.name}: ${res.out.join(', ') || '피해 경미'}`;
    }
  } else if (j.policy === 'explore!') {
    const ms = s.missions[s.missions.length - 1];
    const lost = Math.round((ms?.drones ?? 10) * frac);
    s.drones = Math.max(0, s.drones - lost);
    if (ms) ms.drones = Math.max(0, ms.drones - lost);
    out = `탐사 드론 ${lost}대 손실`;
  } else if (j.policy === 'settle!') {
    const site = s.sites.find((x) => x.kind === 'newbase' && x.reason.includes('지정 개척'));
    if (site) {
      for (const k of Object.keys(site.got) as ResId[]) site.got[k] = (site.got[k] ?? 0) * (1 - frac);
      if (site.phase === 'build') site.phase = 'gather';
    }
    addMod(s, { source: 'event', target: { kind: 'morale' }, op: 'add', value: -2, duration: { months: 12, startM: s.m }, label: '개척 사고' });
    out = `새 거점 자재 ${Math.round(frac * 100)}% 손실, 사기 −2`;
  }
  j.trace.factors.push(...tr.factors, { name: '피해 크기', value: sev });
  j.effect = out;
  event(s, 'judge', `판정 ${j.id} 결과(${sev === 'minor' ? '경미' : sev === 'major' ? '중대' : '치명'}): ${out}`, { trace: j.trace });
}

const facCount = (b: Base) => Object.values(b.fac).reduce((a, f) => a + f.cap, 0);

// ---------------------------------------------------------------- 기간 끝 평가와 흔적(5-9)

/** 평가의 '나빠짐' 기준(지표가 이만큼 넘게 나빠지면) */
export const EVAL_BAD_TOL = 0.01;

function evaluate(s: SimState, rec: SegmentRecord): void {
  const d = s.story!.directive;
  if (!d) return;
  const target = (d as Directive & { target?: string }).target;
  const end = metric(s, d.goal.metric, target);
  const start = d.goal.start;
  const counts = ['explored', 'bases', 'targetExplored', 'targetBase', 'accidents', 'crisis', 'leap'].includes(d.goal.metric);
  // '그대로' 기준: 좋아짐은 지표가 2% 넘게 좋아질 때(v0.11). 나빠짐은 v0.11.2부터 1% 넘게 나빠질 때(예전 2%, 기획자: 실패를 조금 더)
  const tol = counts ? 0.5 : Math.max(Math.abs(start) * 0.02, 1e-3);
  const tolBad = counts ? 0.5 : Math.max(Math.abs(start) * EVAL_BAD_TOL, 1e-3);
  const diff = (end - start) * (d.goal.better === 'up' ? 1 : -1);
  let result: '좋아짐' | '그대로' | '나빠짐' = diff > tol ? '좋아짐' : diff < -tolBad ? '나빠짐' : '그대로';
  // 실행형 판정 실패는 결과와 상관없이 나빠짐
  if (rec.judge && !rec.judge.success) result = '나빠짐';
  // 정당성은 값에 바로 더하지 않고 '성과 기억'으로 남긴다(v0.11.1: 좋아짐 +3, 나빠짐 −5 × 무게 배율, 10년 감쇠)
  const wm = WEIGHT_MUL[d.weight];
  const delta = result === '좋아짐' ? 3 * wm : result === '나빠짐' ? -5 * wm : 0;
  const p = POLICY[d.policy];
  leaderResult(s, result, wm, p?.name ?? d.policy);
  const st = s.story!;
  if (st.defy) {
    if (result === '좋아짐') provenRight(s, st.defy.memId, st.defy.label);
    st.defy = undefined;
  }
  // 방침의 흔적: 성향 오프셋을 민다(예전 0~1 단위 × 200)
  const traceAxes: Partial<Record<AxisKey, number>> = {};
  for (const [k, v] of Object.entries(p?.trace ?? {}) as [AxisKey, number][]) {
    const dv = v * d.reflection * SOCIAL.axes.traceMul;
    pushAxis(s, k, dv);
    traceAxes[k] = Math.round(dv * 10) / 10;
  }
  rec.evaluation = { policy: d.policy, metric: d.goal.metric, start, end, result, legitimacyDelta: delta, traceAxes };
  event(s, 'choice', `평가: ${p?.name ?? d.policy} — ${d.goal.metric} ${fmtV(start)} → ${fmtV(end)}, ${result}(성과 기억 정당성 ${delta >= 0 ? '+' : ''}${delta.toFixed(1)})`);
}

const fmtV = (v: number) => (Math.abs(v) >= 100 ? fmt(v) : v.toFixed(2));

// ---------------------------------------------------------------- 안정 정착(17-1)

function checkStable(s: SimState): void {
  const st = s.story!;
  if (st.stable !== undefined) return;
  const y = st.popYear;
  if (y.length < 31) return;
  const n = y.length - 1;
  for (let k = 0; k < 3; k++) {
    const a = y[n - 10 * (k + 1)], b = y[n - 10 * k];
    if (!(a > 0) || Math.abs(b / a - 1) > 0.01) return;
  }
  const nb = s.bases.filter((b) => b.kind !== 'ship').length;
  if (s.sites.length > nb || s.society.morale < 60) return;
  st.stable = s.m;
  event(s, 'milestone', `안정 정착: 30년 동안 인구가 10년마다 ±1% 안에 머물렀다. '여기서 기록을 맺을까?' — 자동 결정: 계속`);
}

// ---------------------------------------------------------------- 사건 고르기(9장)

const KIND_SCORE: Partial<Record<CodeEvent['kind'], number>> = {
  ending: 10, milestone: 6, alert: 5, discovery: 5, leap: 5, leapEnd: 5, risk: 4, earth: 4, blackout: 4, choice: 8, judge: 8,
  newbase: 3, shortage: 3, capture: 3, policy: 3, explore: 2, birthFail: 2, podLoss: 2, thaw: 1, thawEnd: 1, relocate: 1, complete: 0.5, birth: 0.3,
};

export function selectEvents(s: SimState, from: number, to: number, max = 12): string[] {
  const evs = s.events.filter((e) => e.m >= from && e.m < to);
  const seenBefore = new Set<string>(s.events.filter((e) => e.m < from).map((e) => e.kind));
  const byKind = new Map<string, CodeEvent[]>();
  for (const e of evs) byKind.set(e.kind, [...(byKind.get(e.kind) ?? []), e]);
  const lines: { score: number; m: number; text: string }[] = [];
  for (const [kind, arr] of byKind) {
    const base = KIND_SCORE[kind as CodeEvent['kind']] ?? 1;
    const novel = seenBefore.has(kind) ? 1 : 2;
    const always = kind === 'choice' || kind === 'judge';
    if (arr.length > 2 && !always) {
      lines.push({ score: base * novel * 1.2, m: arr[0].m, text: `${kindName(kind)} ${arr.length}건(${arr.slice(0, 3).map((e) => short(e.text)).join(' / ')} …)` });
    } else for (const e of arr) lines.push({ score: always ? 100 : base * novel, m: e.m, text: `${ym(s, e.m)} ${e.text}` });
  }
  return lines.sort((a, b) => b.score - a.score).slice(0, max).sort((a, b) => a.m - b.m).map((x) => x.text);
}

const KIND_NAME: Record<string, string> = { complete: '완공', birth: '출생', risk: '위험 사건', explore: '탐사', newbase: '새 거점', thaw: '해동', shortage: '부족', policy: '운영', earth: '지구 소식', alert: '위기' };
const kindName = (k: string) => KIND_NAME[k] ?? k;
const short = (t: string) => (t.length > 24 ? `${t.slice(0, 24)}…` : t);
const ym = (_s: SimState, m: number) => `[${Math.floor(m / 12)}년 ${(m % 12) + 1}월]`;

export { AGENDAS };
