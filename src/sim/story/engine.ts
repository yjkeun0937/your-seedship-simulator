// 이야기 엔진(v0.11): 구간 진행, 선택지 만들기·고르기·적용, 판정, 기간 끝 평가, 사건 고르기, 안정 정착.
// 기획: 프로젝트 문서 `claude/개발-현황-v0.12-준비.md` 4장. AI는 v0.12에서 붙는다(문장은 지금 코드의 틀).

import { FAC, RES_NAME, type ResId } from '../data';
import { addMod, chipPressure, event, fmt, popSplit } from '../model';
import { pickSev } from '../risks';
import { activeMemories, cohesionSoftenC, defyChoice, promiseBroken, promiseLate, judgeSuccess, leaderResult, provenRight, pushAxis, resolveDisaster } from '../social';
import { SOCIAL } from '../socialTuning';
import { rng } from '../rng';
import { applyD } from '../start';
import type { Base, CodeEvent, SimState, Trace } from '../types';
import { AGENDAS, PEACE, peaceQuestion, pickAgenda, type AgendaDef } from './agenda';
import { placeForced } from '../operator';
import { BASE_STRENGTH, FATIGUE, TAIL, directiveOf, reflectionOf, riskMul, voteDelay, wAt } from './directive';
import { POLICY, metric, type PolicyDef } from './policies';
import type { AxisKey, Directive, JudgeCat, JudgeRecord, OptionView, SegmentRecord, Situation, StoryOptions, StoryState, Weight } from './types';

export const JUDGE_P: Record<JudgeCat, number> = { 거의확실: 0.95, 유력: 0.75, 반반: 0.5, 희박: 0.2, 기적: 0.05 };
const WEIGHT_MUL: Record<Weight, number> = { 사소: 0.5, 중요: 1, 중대: 1.5, 비가역: 2 };
const NEED_NAME: Record<string, string> = {
  ...RES_NAME, energy: '전력', housing: '주거', childcare: '보육', medical: '의료', drones: '드론', androids: '안드로이드', observatory: '관측소', habitat: '회전 거주구', wombs: '인공자궁',
};

export function initStory(opt: StoryOptions): StoryState {
  return { opt, seg: 0, segStart: 0, segEnd: 0, asked: {}, segPrio: { hits: 0, months: 0, blocked: 0 }, judges: [], segments: [], popYear: [], births: [], hist: {}, newbaseStarts: [], promises: [] };
}

function segLength(s: SimState, seg: number): number {
  const o = s.story!.opt.segMonths ?? 'random';
  if (typeof o === 'number') return o;
  if (o === 'random') return 12 + Math.floor(rng(s.seed, '구간', seg)() * 25); // 12~36개월(결정 1)
  // v0.12: 설정의 구간 길이 범위(개월)
  const lo = Math.max(1, Math.round(Math.min(o.min, o.max)));
  const hi = Math.max(lo, Math.round(Math.max(o.min, o.max)));
  return lo + Math.floor(rng(s.seed, '구간', seg)() * (hi - lo + 1));
}

/** 이번 구간의 선택안 수(v0.12: '2-3'이면 구간마다 반반) */
function optionCount(s: SimState, seg: number): number {
  const o = s.story?.opt.options ?? 2;
  if (o === '2-3') return rng(s.seed, '선택안 수', seg)() < 0.5 ? 3 : 2;
  return o;
}

// ---------------------------------------------------------------- 매달

/** 달 맨 앞(자동 운영자 전)에 부른다. lastBirths = 지난달 출생. 한 번에 부르는 헤드리스용 */
export function storyMonth(s: SimState, lastBirths: number): void {
  storyBegin(s, lastBirths);
  storyEnd(s);
}

/**
 * 달 앞부분(v0.12): 기록, 구간 경계라면 구간 닫기와 다음 선택지 만들기.
 * 선택자가 'external'이면 선택을 기다리며 `st.pending.idx`가 비어 있다(시뮬레이터가 멈춘다).
 */
export function storyBegin(s: SimState, lastBirths: number): void {
  const st = s.story;
  if (!st) return;
  st.births.push(lastBirths);
  if (st.births.length > 36) st.births.shift();
  if (s.m % 12 === 0) st.popYear.push(popSplit(s).awake);
  watchNewbase(s);
  // 평가 지표의 달별 값(자연 추세)
  for (const k of Object.keys(EVAL_BANDS)) {
    const h = (st.hist[k] ??= []);
    h.push(metric(s, k));
    if (h.length > 40) h.shift();
  }
  // v0.11의 '출발값 되돌림(월 0.6%)'은 v0.11.1에서 성향 오프셋 감쇠(월 2%)와 세대 기준점으로 바뀌었다(social.ts)
  // 지난달 우선권이 막혔으면 센다
  if (st.prio?.hit && st.prio.blocked) st.segPrio.blocked++;
  // 첫 구간 시작(선택 없음)
  if (s.m === 0) {
    st.segEnd = segLength(s, 0);
    st.cur = { i: 0, startM: 0, endM: st.segEnd, funSlot: null };
  }
  if (s.m === st.segEnd && s.m > 0) boundary(s);
}

/** 달 뒷부분(v0.12): 고른 선택 적용, 판정 결과, 우선권 추첨 */
export function storyEnd(s: SimState): void {
  const st = s.story;
  if (!st) return;
  if (st.pending) {
    if (st.pending.idx === undefined) throw new Error('선택을 기다리는 중이다(commitChoice 먼저)');
    commit(s);
  }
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
  // 안정 정착(17-1, v0.14): 이번 경계에서 처음 판정되면 '여기서 기록을 맺을까?'를 묻는다(자동 결정은 첫째 '계속')
  const choice = st.stable === s.m ? stableChoice(s) : buildChoice(s, st.seg);
  if (!choice) return;
  Object.assign(rec, { agenda: choice.agenda, question: choice.question, weight: choice.weight, options: choice.options, situation: choice.situation });
  st.asked[choice.agenda.topic] = s.m;
  st.pending = { seg: st.seg, m: s.m, len };
  // 모의 선택자는 바로 고른다. 'external'(플레이어·자동 결정)은 commitChoice를 기다린다
  if (st.opt.chooser !== 'external') st.pending.idx = choose(s, st.seg, choice.options);
}

/** 선택을 넣는다(v0.12). by: 'player' | 'auto-recommend' | 'auto-prob' 등 기록용 */
export function commitChoice(s: SimState, idx: number, by: string): void {
  const st = s.story;
  const pend = st?.pending;
  if (!st || !pend) throw new Error('기다리는 선택이 없다');
  const n = st.cur?.options?.length ?? 0;
  if (!Number.isInteger(idx) || idx < 0 || idx >= n) throw new Error(`선택안 번호가 맞지 않다: ${idx}/${n}`);
  pend.idx = idx;
  pend.by = by;
}

/**
 * 약속 공사(v0.14.1, 기획자 결정: 결정된 방침은 관련 건물을 확정적으로 짓는다).
 * 방침이 시행되는 달(표결 지연 뒤)에 그 방침의 약속 공사를 대기열에 넣고, 대기열을 매달 놓아 본다.
 * 같은 방침의 앞 약속 공사가 아직 끝나지 않았으면 겹쳐 놓지 않는다. 36개월 동안 놓지 못하면 거둔다.
 */
export function pledgeStep(s: SimState): void {
  const d = directiveOf(s);
  if (d && !d.pledge && s.m >= d.startM + d.delayM) {
    const p = POLICY[d.policy];
    const spec = p?.pledge?.(s);
    const busy = s.sites.some((x) => x.pledge === d.policy) || (s.op.pledges ?? []).some((x) => x.tag === d.policy);
    if (!spec) d.pledge = { done: true };
    else if (busy) d.pledge = { done: true, blocked: '앞 약속 공사가 아직 진행 중' };
    else {
      (s.op.pledges ??= []).push({ tag: d.policy, label: `${p.name} 방침`, ...spec, m: s.m });
      d.pledge = { ...spec, placedM: s.m, done: true };
    }
  }
  const q = s.op.pledges;
  if (!q?.length) return;
  for (const pl of [...q]) {
    const r = placeForced(s, pl);
    if (r.ok && r.site) {
      q.splice(q.indexOf(pl), 1);
      const base = s.bases.find((b) => b.id === r.site!.base);
      event(s, 'policy', `약속 공사 착공: ${base?.name ?? ''} ${FAC[r.site.fac!]?.name ?? r.site.fac} +${r.site.cap} — ${pl.label}`, { ref: base?.id });
    } else if (s.m - pl.m >= 36) {
      q.splice(q.indexOf(pl), 1);
      event(s, 'policy', `약속 공사를 놓지 못했다: ${pl.label}(${r.why ?? '자리 없음'})`);
    } else pl.blocked = r.why;
  }
}

/** 지금 기다리는 선택(없으면 undefined) */
export function pendingChoice(s: SimState): SegmentRecord | undefined {
  const st = s.story;
  return st?.pending && st.pending.idx === undefined ? st.cur : undefined;
}

function commit(s: SimState): void {
  const st = s.story!;
  const pend = st.pending!;
  const rec = st.cur!;
  const opt = rec.options![pend.idx!];
  rec.chosen = opt.policy;
  rec.chooser = pend.by ?? st.opt.chooser;
  st.pending = undefined;
  applyChoice(s, rec, opt, pend.len, rec.weight!);
}

// ---------------------------------------------------------------- 선택지 만들기(4장)

const dot = (a: OptionView['affinity'], b: OptionView['affinity']) => (['expand', 'risk', 'consensus', 'ai'] as AxisKey[]).reduce((v, k) => v + (a[k] ?? 0) * (b[k] ?? 0), 0);

export function buildChoice(s: SimState, seg: number): { agenda: NonNullable<SegmentRecord['agenda']>; question: string; weight: Weight; options: OptionView[]; situation: Situation } | undefined {
  const pick = pickAgenda(s, seg);
  let def: AgendaDef = pick.def;
  const want = optionCount(s, seg);
  const last = s.story?.last?.policy;
  const cand = (d: AgendaDef) => (d.order?.(s) ?? d.options).flatMap((id, i) => {
    const p = POLICY[id];
    if (!p) return [];
    const f = p.feasible(s);
    if (!f) return [];
    const room = p.room?.(s) ?? { room: 1 };
    const score = (1 - i * 0.1) * room.room * (id === last ? 0.6 : 1) * (p.boost?.(s) ?? 1);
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
  const weight: Weight = options.some((o) => o.policy === 'leap!' || o.policy === 'seedship!' || o.policy === 'habitat!' || o.policy === 'elevator!') ? '중대' : pr.U >= 2 && isAction ? '중대' : pr.U >= 1.5 ? '중요' : '사소';
  return {
    agenda: { topic: def.id, label: def.label, score: pick.score, trace: pick.trace },
    question: def === PEACE ? peaceQuestion(s) : `${def.question}${pr.why ? ` (${pr.why})` : ''}`,
    weight, options, situation: situationOf(s, options),
  };
}

/** 상황 친화도(사회 개선 기획 6장): 사회 상태가 맞는 선택안에 점수를 더한다(상한 +1) */
export function situational(s: SimState, policy: string): { v: number; tags: string[] } {
  const so = s.society;
  const mem = new Set(activeMemories(s).map((m) => m.card));
  const tags: string[] = [];
  let v = 0;
  if (['life', 'leisure', 'ration', 'food'].includes(policy) && so.morale < 40) {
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
    case 'recommend':
    case 'external':
      return 0;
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
      { name: '선택자', value: rec.chooser ?? st.opt.chooser },
    ],
  };
  if (p.kind === 'directive') {
    const delayM = Math.min(months - 1, voteDelay(so.axes.consensus));
    const d: Directive = {
      id: `dir${s.nextId++}`, policy: p.id, label: opt.label, startM: s.m, delayM, months, w0: BASE_STRENGTH * reflection * FATIGUE ** streak,
      tail: TAIL, reflection, effects: p.effects, goal: { metric: p.goal.metric, start: metric(s, p.goal.metric), better: p.goal.better, trend: trendOf(s, p.goal.metric, months) }, weight, trace,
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
    goal: { metric: p.goal.metric, start, better: p.goal.better, trend: opt.target ? undefined : trendOf(s, p.goal.metric, months) }, weight, trace,
  };
  (st.directive as Directive & { target?: string }).target = opt.target;
}

function rollJudge(s: SimState, p: PolicyDef, opt: OptionView, reflection: number): JudgeRecord {
  const st = s.story!;
  const cat = opt.judge!.category;
  const r = rng(s.seed, '판정', st.seg);
  const die = r();
  const p0 = JUDGE_P[cat];
  // 여건 보정 D(16-3, v0.14): logit(p') = logit(p) − D/100
  const D = s.start?.D ?? 0;
  const pBase = applyD(p0, D);
  const success = die < pBase;
  const delay = p.id === 'leap!' ? 6 : p.id === 'settle!' ? 4 : 3;
  const j: JudgeRecord = {
    id: `J${st.seg}`, policy: p.id, category: cat, p: pBase, die, success, applyM: s.m + delay,
    trace: { base: p0, factors: [{ name: '범주', value: cat }, { name: '근거', value: p.judge?.(s, opt.target)?.why ?? '' }, { name: '여건 보정 D', value: D, how: `logit(p) − D/100 → ${pBase.toFixed(2)}` }, ...(s.start?.dParts ?? []).map((x) => ({ name: `  D: ${x.name}`, value: x.value })), { name: '반영률', value: reflection.toFixed(2), how: '판정 확률에는 곱하지 않는다' }], final: pBase, roll: die },
  };
  st.judges.push(j);
  event(s, 'judge', `판정 ${j.id} '${opt.label}' ${cat}(${Math.round(pBase * 100)}%${D ? `, 여건 보정 D ${D > 0 ? '+' : ''}${D}` : ''}) · 주사위 ${die.toFixed(2)} → ${success ? '성공' : '실패'}${success ? '' : `(결과는 ${delay}개월 뒤 드러난다)`}`, { trace: j.trace });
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

/**
 * 자연 추세 대비 평가의 지표별 폭과 문턱(v0.11.3).
 * 점수 = (끝 값 − (시작 값 + 추세)) × 방향 ÷ max(|시작 값|, floor)(개수 지표는 그대로).
 * 점수 > good이면 좋아짐, < bad이면 나빠짐. 문턱은 tools/evalCalib.ts로 보정한다
 */
export const EVAL_BANDS: Record<string, { floor: number; good: number; bad: number; count?: boolean }> = {
  explored: { floor: 1, good: 0, bad: -1, count: true },
  foodMonths: { floor: 1, good: 0.88, bad: 0.73 },
  partsMonths: { floor: 1, good: 0.77, bad: 0.12 },
  energyMargin: { floor: 0.05, good: 24.6, bad: 15.8 },
  morale: { floor: 10, good: 0.023, bad: -0.024 },
  fgMonths: { floor: 1, good: 0.14, bad: -0.11 },
  births: { floor: 1, good: 0.005, bad: -0.016 },
  childShort: { floor: 0.02, good: 0.02, bad: -0.02 },
  researchRate: { floor: 1, good: 0.004, bad: -0.0098 },
  polarization: { floor: 5, good: 0.052, bad: -0.008 },
  comfort: { floor: 0.1, good: 0.3, bad: 0.16 },
  accidents: { floor: 1, good: 0, bad: -0.5, count: true },
  newbaseStarts: { floor: 1, good: 0, bad: 0, count: true },
};

/** 직전 months개월 동안의 변화(기록이 짧으면 있는 만큼으로 늘려 어림) */
function trendOf(s: SimState, k: string, months: number): number | undefined {
  const h = s.story!.hist[k];
  if (!h || h.length < 2) return undefined;
  const now = h[h.length - 1];
  if (h.length > months) return now - h[h.length - 1 - months];
  return ((now - h[0]) * months) / (h.length - 1);
}

/** 새 거점 착공을 기록하고, 약속한 공사의 늦은 완공·취소를 살핀다(v0.11.3) */
function watchNewbase(s: SimState): void {
  const st = s.story!;
  const seen = new Set(st.newbaseStarts.map((x) => x.id));
  for (const x of s.sites) if (x.kind === 'newbase' && !seen.has(x.id)) st.newbaseStarts.push({ id: x.id, m: s.m, plan: Math.max(1, x.travelLeft + x.monthsLeft) });
  if (!st.promises.length) return;
  const live = new Set(s.sites.map((x) => x.id));
  const cancelled = new Set(s.siteCancelled ?? []);
  for (const pr of st.promises) {
    for (const id of [...pr.sites]) {
      const rec = st.newbaseStarts.find((x) => x.id === id);
      const where = rec ? `${Math.floor(rec.m / 12)}년 착공` : '';
      if (live.has(id)) {
        // 아직 공사 중인데 예정의 두 배를 넘겼으면 늦은 완공으로 본다(한 번)
        if (rec && !pr.late && s.m - rec.m > 2 * rec.plan) {
          pr.late = true;
          promiseLate(s, pr.memId, where);
        }
        continue;
      }
      pr.sites = pr.sites.filter((x) => x !== id);
      if (cancelled.has(id)) {
        promiseBroken(s, pr.memId, where, pr.weightMul);
        pr.sites = [];
      }
    }
  }
  st.promises = st.promises.filter((p) => p.sites.length > 0);
}

function evaluate(s: SimState, rec: SegmentRecord): void {
  const d = s.story!.directive;
  if (!d) return;
  const target = (d as Directive & { target?: string }).target;
  const end = metric(s, d.goal.metric, target);
  const start = d.goal.start;
  const sign = d.goal.better === 'up' ? 1 : -1;
  let result: '좋아짐' | '그대로' | '나빠짐';
  let score: number | undefined;
  const band = EVAL_BANDS[d.goal.metric];
  if (d.goal.metric === 'newbaseStarts') {
    // 새 거점(v0.11.3): 기간 안에 착공했고 자연 추세(직전 같은 기간의 착공 수)보다 적지 않으면 좋아짐, 착공도 추세도 없으면 그대로, 추세보다 적으면 나빠짐
    const n = end - start;
    const tr = d.goal.trend ?? 0;
    score = n - tr;
    result = n >= 1 && n >= tr ? '좋아짐' : n < tr - 0.5 ? '나빠짐' : '그대로';
  } else if (band && !target) {
    // 자연 추세 대비(v0.11.3): 방침이 없었다면 변했을 양(직전 같은 길이의 변화)을 빼고, 지표별 폭으로 나눈 점수를 지표별 문턱과 견준다.
    // 문턱은 18판 보정에서 좋아짐 40%·그대로 30%·나빠짐 30%가 되게 잡았다(기획자 결정 4:3:3)
    const expected = start + (d.goal.trend ?? 0);
    score = ((end - expected) * sign) / (band.count ? 1 : Math.max(Math.abs(start), band.floor));
    result = score > band.good ? '좋아짐' : score < band.bad ? '나빠짐' : '그대로';
  } else {
    // 대상이 있는 실행형(지정 탐사·개척)과 도약: 이뤘으면 좋아짐, 아니면 그대로
    const diff = (end - start) * sign;
    result = diff > 0.5 ? '좋아짐' : diff < -0.5 ? '나빠짐' : '그대로';
  }
  // 실행형 판정 실패는 결과와 상관없이 나빠짐
  if (rec.judge && !rec.judge.success) result = '나빠짐';
  // 정당성은 값에 바로 더하지 않고 '성과 기억'으로 남긴다(좋아짐 +5, 나빠짐 −8 × 무게 배율, 10년 감쇠. v0.11.4에서 +3/−5에서 키움)
  const wm = WEIGHT_MUL[d.weight];
  const delta = result === '좋아짐' ? SOCIAL.promise.good * wm : result === '나빠짐' ? -SOCIAL.promise.bad * wm : 0;
  const p = POLICY[d.policy];
  const memId = leaderResult(s, result, wm, p?.name ?? d.policy);
  const st = s.story!;
  // 새 거점 약속: 이번 기간에 착공한 공사를 지켜본다(늦은 완공·취소면 상쇄)
  if (d.goal.metric === 'newbaseStarts' && result === '좋아짐' && memId) {
    const sites = st.newbaseStarts.filter((x) => x.m >= d.startM).map((x) => x.id);
    st.promises.push({ memId, sites, weightMul: wm });
  }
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
  rec.evaluation = { policy: d.policy, metric: d.goal.metric, start, end, trend: d.goal.trend, score, result, legitimacyDelta: delta, traceAxes };
  event(s, 'choice', `평가: ${p?.name ?? d.policy} — ${metricName(d.goal.metric)} ${fmtV(start)} → ${fmtV(end)}${d.goal.trend !== undefined ? `(추세라면 ${fmtV(start + d.goal.trend)})` : ''}, ${result}(성과 기억 정당성 ${delta >= 0 ? '+' : ''}${delta.toFixed(1)})`);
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
  event(s, 'milestone', `안정 정착: 30년 동안 인구가 10년마다 ±1% 안에 머물렀다. '여기서 기록을 맺을까?'를 묻는다(자동 결정은 계속)`);
}

/** 안정 정착 선택지(v0.14): 계속 지켜본다(추천·자동) / 여기서 기록을 맺는다 */
function stableChoice(s: SimState): ReturnType<typeof buildChoice> {
  const mk = (id: string, i: number): OptionView => {
    const p = POLICY[id];
    return { policy: id, kind: p.kind, label: p.name, hint: p.hint, affinity: p.affinity, p: i === 0 ? 0.7 : 0.3, score: i === 0 ? 1 : 0.5, room: 1 };
  };
  const options = [mk('stay', 0), mk('close!', 1)];
  return {
    agenda: { topic: 'stable', label: '안정 정착', score: 1, trace: { factors: [{ name: '판정', value: '30년 동안 10년마다 인구 ±1%, 공사 수 ≤ 거점 수, 사기 60 이상' }] } },
    question: '정착지가 오래 안정되었다. 여기서 기록을 맺을까?',
    weight: '중대', options, situation: situationOf(s, options),
  };
}

// ---------------------------------------------------------------- 사건 고르기(9장)

const KIND_SCORE: Partial<Record<CodeEvent['kind'], number>> = {
  ending: 10, milestone: 6, alert: 5, discovery: 5, leap: 5, leapEnd: 5, risk: 4, earth: 4, blackout: 4, choice: 8, judge: 8,
  project: 6, newbase: 3, shortage: 3, capture: 3, policy: 3, explore: 2, birthFail: 2, podLoss: 2, thaw: 1, thawEnd: 1, relocate: 1, complete: 0.5, birth: 0.3,
};

/** 평가 지표의 한국어 이름(v0.12: 사건 문장에 내부 이름이 섞이지 않게) */
export const METRIC_NAME: Record<string, string> = {
  explored: '탐사 완료 수', foodMonths: '식량 비축(개월)', partsMonths: '부품·첨단 비축(개월)', energyMargin: '전력 여유율(%)', morale: '사기',
  fgMonths: '식량·소비재 비축(개월)', births: '월 출생', childShort: '보육 부족률', researchRate: '연구 속도(월)', polarization: '양극화',
  comfort: '쾌적함 비율', accidents: '사고 건수', projStages: '대사업 완공 단계 수', newbaseStarts: '새 거점 착공 수', leap: '기술 도약', crisis: '위기 개월', targetBase: '지정 거점 착공', targetExplored: '지정 천체 탐사', overwork: '비상 근무 부담',
};
export const metricName = (k: string) => METRIC_NAME[k] ?? k;

/** 고른 사건 한 줄(v0.12: AI에 E 번호로 넘긴다). n > 1이면 같은 종류를 묶은 줄 */
export interface EventItem {
  m: number;
  kind: CodeEvent['kind'];
  text: string;
  n: number;
  score: number;
}

/** 사건 고르기(4-8): 중요도 = 종류 기본값 × 새로움(첫 발생 ×2), 같은 종류 3건 이상은 묶고, 선택·판정·평가는 늘 넣는다 */
export function selectEventItems(s: SimState, from: number, to: number, max = 12, groupAt: (kind: string) => number = () => 3, keep: (e: CodeEvent) => boolean = () => true): EventItem[] {
  const evs = s.events.filter((e) => e.m >= from && e.m < to && keep(e));
  const seenBefore = new Set<string>(s.events.filter((e) => e.m < from).map((e) => e.kind));
  const byKind = new Map<string, CodeEvent[]>();
  for (const e of evs) byKind.set(e.kind, [...(byKind.get(e.kind) ?? []), e]);
  const items: EventItem[] = [];
  for (const [kind, arr] of byKind) {
    const k = kind as CodeEvent['kind'];
    const base = KIND_SCORE[k] ?? 1;
    const novel = seenBefore.has(kind) ? 1 : 2;
    const always = kind === 'choice' || kind === 'judge';
    if (arr.length >= groupAt(kind) && !always) {
      items.push({ score: base * novel * 1.2, m: arr[0].m, kind: k, n: arr.length, text: `${kindName(kind)} ${arr.length}건(${arr.slice(0, 3).map((e) => short(e.text)).join(' / ')} …)` });
    } else for (const e of arr) items.push({ score: always ? 100 : base * novel, m: e.m, kind: k, n: 1, text: e.text });
  }
  return items.sort((a, b) => b.score - a.score).slice(0, max).sort((a, b) => a.m - b.m);
}

export function selectEvents(s: SimState, from: number, to: number, max = 12): string[] {
  return selectEventItems(s, from, to, max).map((x) => (x.n > 1 ? x.text : `${ym(s, x.m)} ${x.text}`));
}

export const KIND_NAME: Record<string, string> = {
  complete: '완공', birth: '출생', birthFail: '인공자궁 출산 실패', podLoss: '동면 포드 손실', risk: '위험 사건', explore: '탐사', discovery: '발견', newbase: '새 거점',
  thaw: '해동', thawEnd: '해동 마침', shortage: '부족', blackout: '정전', policy: '운영', earth: '지구 소식', alert: '위기', milestone: '이정표', capture: '포획',
  leap: '기술 도약', leapEnd: '기술 도약 완료', relocate: '이전', choice: '선택', judge: '판정', social: '사회', ending: '결말',
  card: '도착 점검', labor: '비상 근무', project: '대사업',
};
const kindName = (k: string) => KIND_NAME[k] ?? k;
const short = (t: string) => (t.length > 24 ? `${t.slice(0, 24)}…` : t);
const ym = (_s: SimState, m: number) => `[${Math.floor(m / 12)}년 ${(m % 12) + 1}월]`;

export { AGENDAS };
