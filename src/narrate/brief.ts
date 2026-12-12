// AI 입력 재료(v0.12): B 세계 설정, C 상태 요약, D 열린 실, F 이번 구간 사건·선택안.
// 기획: `claude/v0.12-기획.md` 3장, 통합 기획서 18-2(0~100 단위로 고침)

import { projectLine } from '../sim/projects';
import { BASES, FAC, RES_NAME, type ResId } from '../sim/data';
import { chipPressure, spaceUsed, gestating, modValue, popSplit, researchBonus, researchNeed, thawingCount } from '../sim/model';
import { activeMemories, axisBase, comfortOf, AXES, AXIS_NAME } from '../sim/social';
import { maxPopNow } from '../sim/capacity';
import { endingSummary } from '../sim/ending';
import { metricName, selectEventItems } from '../sim/story/engine';
import { POLICY } from '../sim/story/policies';
import type { MonthSummary, SimState } from '../sim/types';
import type { Packet, PacketChoice, Thread } from './types';

// ---------------------------------------------------------------- 날짜

const CRUISE: Record<number, number> = { 2050: 0.03, 2070: 0.06, 2090: 0.12 };

/** 거리가 정해지지 않은 무작위 항성계의 거리(광년) */
export const DEFAULT_DISTANCE_LY = 10;

/** 순항 속도(광속 비) */
export const cruiseOf = (year: number): number => CRUISE[year] ?? 0.06;

/** 항해 기간(년): 거리 ÷ 순항 속도 */
export const voyageYears = (year: number, ly: number): number => Math.round(ly / cruiseOf(year));

/** 도착 연도(AD): 출발 연도 + 거리 ÷ 순항 속도 */
export function arrivalYear(s: SimState): number {
  const y = s.world.era.year;
  return y + voyageYears(y, s.world.spec.distanceLy ?? DEFAULT_DISTANCE_LY);
}

/** '2271년 3월' */
export function adDate(s: SimState, m: number): string {
  return `${arrivalYear(s) + Math.floor(m / 12)}년 ${(m % 12) + 1}월`;
}

/** '도착 후 3년 2개월' */
export function sinceArrival(m: number): string {
  const y = Math.floor(m / 12);
  const mo = m % 12;
  if (!y) return `도착 후 ${mo}개월`;
  return `도착 후 ${y}년${mo ? ` ${mo}개월` : ''}`;
}

export const dateLabel = (s: SimState, m: number) => `${adDate(s, m)} · ${sinceArrival(m)}`;

// ---------------------------------------------------------------- 숫자

/** 유효 숫자 2~3자리, k·M·G */
export function num(v: number): string {
  const a = Math.abs(v);
  const sign = v < 0 ? '−' : '';
  if (a >= 1e9) return `${sign}${trim(a / 1e9)}G`;
  if (a >= 1e6) return `${sign}${trim(a / 1e6)}M`;
  if (a >= 1e3) return `${sign}${trim(a / 1e3)}k`;
  if (a >= 10 || a === 0) return `${sign}${Math.round(a)}`;
  return `${sign}${a.toFixed(1)}`;
}
const trim = (x: number) => (x >= 100 ? String(Math.round(x)) : x >= 10 ? x.toFixed(1).replace(/\.0$/, '') : x.toFixed(2).replace(/0$/, '').replace(/\.0$/, ''));
const sgn = (v: number) => (v > 0 ? `+${num(v)}` : v < 0 ? num(v) : '0');
const pct = (v: number) => `${Math.round(v * 100)}%`;

export const ENV_NAME: Record<string, string> = {
  E1: '개방 행성', E2: '마스크 행성', E3: '압력복 행성', E4: '공격적 행성', E5: '진공 표면', E6: '궤도', E7: '심우주', E8: '대기 부유',
};

// ---------------------------------------------------------------- B 세계 설정(캐시)

export function worldBlock(s: SimState): string {
  const w = s.world;
  const sp = w.spec;
  const era = w.era;
  const lines: string[] = [];
  lines.push(`[항성] ${sp.star.name} · ${sp.star.type}형 · 광도 ${sp.star.lumSun} · 플레어 ${sp.star.flare} — ${sp.star.desc}`);
  lines.push(`[출발] ${era.year}년 출발(${era.year === 2050 ? '시제품' : era.year === 2070 ? '건설' : '풍요'} 시대, 기술 T${era.level}) · 거리 ${sp.distanceLy ?? '?'}광년 · ${arrivalYear(s)}년 도착${s.emergency ? ` · 긴급 출발(준비 ${s.emergency}년)` : ''}`);
  lines.push(`[개척선] 동면인 ${era.dormant}명 · 배아 ${num(era.embryos)} · 드론 ${era.drones} · 안드로이드 ${era.androids} · 관리 AI 용량 ${era.ai}`);
  lines.push('[천체]');
  for (const b of sp.bodies) {
    const sb = w.bodies[b.id];
    if (!sb) continue;
    const g = Object.entries(sb.grades).filter(([, v]) => v === 'S' || v === 'A').map(([k, v]) => `${GRADE_NAME[k] ?? k} ${v}`);
    const parent = sb.parent ? `(${w.bodies[sb.parent]?.name ?? sb.parent}의 위성)` : '';
    lines.push(`- ${sb.name}${parent}: ${b.typeLabel} · ${ENV_NAME[sb.env] ?? sb.env} · ${sb.gravity ? `${sb.gravity.toFixed(2)}G` : '중력 작음'}${sb.atmosphere ? ' · 대기' : ''}${g.length ? ` · 자원 ${g.join(', ')}` : ''}${sb.microbes ? ' · 미생물 가능성' : ''}`);
  }
  for (const [id, sb] of Object.entries(w.bodies)) {
    if (sp.bodies.some((b) => b.id === id)) continue;
    const g = Object.entries(sb.grades).filter(([, v]) => v === 'S' || v === 'A').map(([k, v]) => `${GRADE_NAME[k] ?? k} ${v}`);
    lines.push(`- ${sb.name}(소천체): ${ENV_NAME[sb.env] ?? sb.env}${g.length ? ` · 자원 ${g.join(', ')}` : ''}`);
  }
  lines.push(`[모항] ${w.bodies[w.home]?.name ?? w.home}`);
  return lines.join('\n');
}

const GRADE_NAME: Record<string, string> = { base: '기반', vol: '휘발물', rare: '희소', fis: '핵원료', n2: '질소', he3: '헬륨-3' };

// ---------------------------------------------------------------- C 상태 요약

const KEY_RES: ResId[] = ['food', 'goods', 'base', 'vol', 'rare', 'alloy', 'parts', 'chip', 'prop', 'fuel', 'ffuel', 'n2'];

/** C 상태 요약(목표 1.5k 토큰). prev: 구간 시작 때 월별 요약(변화 계산) */
export function stateBrief(s: SimState, prev?: MonthSummary): string {
  const sp = popSplit(s);
  const so = s.society;
  const L: string[] = [];
  const e = s.world.era.e;
  const b = researchBonus(s);
  const need = researchNeed(s);
  const leap = s.tech.leap ? ` · T${s.tech.leap.to} 도약 ${Math.round(s.tech.leap.progress * 100)}%` : '';
  L.push(`[개요] ${dateLabel(s, s.m)} · 설비 효율 ${e.toFixed(2)}(+연구 ${b.toFixed(3)}) · 기술 T${s.tech.level}${leap} · 연구 ${num(s.research)}${Number.isFinite(need) ? ` / 다음 도약 기준 ${num(need)}` : ''}`);
  L.push(`[인구] 깨어 있음 ${num(sp.awake)}(성인 ${num(sp.adults)} · 아동 ${num(sp.children)} · 노년 ${num(sp.elders)}) · 동면 ${num(s.people.dormant)} · 해동 중 ${num(thawingCount(s))} · 태아 ${num(gestating(s))} · 배아 ${num(s.people.embryos.earth + s.people.embryos.local)} · 수용 한계 ${num(maxPopNow(s))}`);
  const ai = Object.values(s.aiBase).reduce((a, v) => a + v, 0);
  L.push(`[관리력] 사람 ${num(s.laborUse.human)} · 드론 ${num(s.drones)} · 안드로이드 ${num(s.androids)} · 관리 AI ${num(ai)} · 놀고 있음 ${pct(s.laborUse.idle)}`);
  const cf = comfortOf(s);
  const arrow = (now: number, before?: number) => (before === undefined ? '' : now - before >= 3 ? '▲' : before - now >= 3 ? '▼' : '');
  const pv = prev?.society;
  L.push(`[사회] 사기 ${Math.round(so.morale)}${arrow(so.morale, pv?.[0])} · 결속 ${Math.round(so.cohesion)}${arrow(so.cohesion, pv?.[1])} · 정당성 ${Math.round(so.legitimacy)}${arrow(so.legitimacy, pv?.[2])} · 양극화 ${Math.round(so.polarization)} · 쾌적함 ${pct(cf.ratio)} (0~100, 중립 50)`);
  L.push(`[성향] ${AXES.map((k) => `${AXIS_NAME[k]} ${sgnAxis(so.axes[k])}(문화 기준점 ${sgnAxis(axisBase(s, k))})`).join(' · ')} (−100~+100: 보존↔확장, 신중↔모험, 위임↔합의, 인간↔AI)`);
  const seenMem = new Set<string>();
  const mems = activeMemories(s)
    .map((m) => ({ m, w: Object.values(m.effects).reduce((a, v) => a + Math.abs(v ?? 0), 0) }))
    .sort((a, c) => c.w - a.w || c.m.startM - a.m.startM)
    .filter(({ m }) => (seenMem.has(m.label) ? false : (seenMem.add(m.label), true)))
    .slice(0, 5);
  if (mems.length) L.push(`[사회 기억] ${mems.map(({ m }) => `'${m.label}'(${effText(m.effects)}, ${Math.max(0, Math.round((m.endM ?? m.startM + m.months) - s.m))}개월 남음)`).join(' · ')}`);
  // 자원
  const res: string[] = [];
  for (const r of KEY_RES) {
    const st = s.stock[r];
    const f = s.flow[r];
    const net = f.prod - f.use;
    if (st < 1 && f.prod < 1 && f.use < 1) continue;
    let warn = '';
    if (net < 0 && st > 0 && st / -net < 12) warn = ` ⚠ ${Math.max(0, Math.round(st / -net))}개월 뒤 바닥`;
    if (r === 'food') warn += ` (${Math.round(st / Math.max(1, f.use))}개월분)`;
    res.push(`${RES_NAME[r]} ${num(st)} ${sgn(net)}/월${warn}`);
  }
  L.push(`[자원] ${res.join(' | ')}`);
  L.push(`[에너지] 생산 ${num(s.energy.prod)} · 사용 ${num(s.energy.use)} · 저장 ${num(s.energyStored)}`);
  // 거점
  const bases = [...s.bases].filter((x) => x.kind !== 'swarm').sort((a, c) => c.residents - a.residents || c.space - a.space);
  L.push('[거점]');
  for (const bs of bases.slice(0, 6)) {
    const body = s.world.bodies[bs.body]?.name ?? bs.body;
    const used = spaceUsed(s, bs);
    const facs = Object.values(bs.fac)
      .filter((f) => f.cap > 0)
      .sort((a, c) => c.cap - a.cap)
      .slice(0, 6)
      .map((f) => `${FAC[f.type]?.name ?? f.type} ${num(f.cap)}`);
    const sites = s.sites.filter((x) => x.base === bs.id).length;
    L.push(`- ${bs.name}(${BASES[bs.kind]?.name ?? bs.kind}, ${body}, ${ENV_NAME[bs.env] ?? bs.env}): ${num(bs.residents)}명${bs.kind === 'ship' ? '' : ` · 공간 ${pct(Math.min(1, used / Math.max(1, bs.space)))}`} · ${facs.join(', ')}${sites ? ` · 공사 ${sites}` : ''}`);
  }
  if (bases.length > 6) {
    const rest = bases.slice(6);
    L.push(`- 그 밖 ${rest.length}곳(${num(rest.reduce((a, x) => a + x.residents, 0))}명)`);
  }
  const newSites = s.sites.filter((x) => x.kind === 'newbase').length;
  if (newSites) L.push(`- 세우는 중인 새 거점 ${newSites}곳`);
  // 변화
  if (prev) {
    const popNow = sp.awake;
    const popPrev = prev.pop[0] + prev.pop[1] + prev.pop[2];
    const ch: string[] = [];
    if (popPrev > 0) ch.push(`인구 ${chg(popNow / popPrev - 1)}`);
    if (prev.energy[0] > 0) ch.push(`에너지 생산 ${chg(s.energy.prod / prev.energy[0] - 1)}`);
    const nb = s.bases.length - prev.bases;
    if (nb) ch.push(`거점 ${nb > 0 ? '+' : ''}${nb}`);
    ch.push(`연구 ${sgn(s.research - prev.research[0])}`);
    L.push(`[변화] 구간 시작 대비: ${ch.join(' · ')}`);
  }
  // 경보
  const al: string[] = [];
  if (s.op.crisis) al.push(`위기 ${s.op.crisisMonths}개월째`);
  if (s.op.energyCut > 0) al.push('정전');
  if (s.shortage.food > 0.005) al.push(`식량 부족 ${pct(s.shortage.food)}`);
  if (s.shortage.housing > 0.02) al.push(`주거 부족 ${pct(s.shortage.housing)}`);
  if (s.shortage.childcare > 0.02) al.push(`보육 부족 ${pct(s.shortage.childcare)}`);
  if (chipPressure(s).tight) al.push('부품 압박');
  if (s.transport.short > 0.05) al.push(`수송 부족 ${pct(s.transport.short)}`);
  if (s.earth.silentUntil > s.m) al.push('지구 침묵');
  L.push(`[경보] ${al.length ? al.join(' · ') : '없음'}`);
  return L.join('\n');
}

const sgnAxis = (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(Math.round(v))}`;
const chg = (r: number) => `${r >= 0 ? '+' : '−'}${Math.abs(Math.round(r * 100))}%`;
const SOC_NAME: Record<string, string> = { morale: '사기', cohesion: '결속', legitimacy: '정당성', polarization: '양극화' };
const effText = (e: Partial<Record<string, number>>) =>
  Object.entries(e)
    .filter(([, v]) => v)
    .map(([k, v]) => `${SOC_NAME[k] ?? k} ${v! > 0 ? '+' : '−'}${Math.abs(Math.round(v! * 10) / 10)}`)
    .join(' ') || '효과 없음';

// ---------------------------------------------------------------- D 열린 실(결정 4)

/** 개인으로 읽는 역할(결말 카드). 나머지 역할은 집단이다 */
const INDIVIDUAL_ROLES = new Set(['정비 담당', '지도자']);

export function threadsOf(s: SimState): Thread[] {
  const out: Omit<Thread, 'id'>[] = [];
  const st = s.story;
  const seen = new Set<string>();
  for (const m of [...activeMemories(s)].sort((a, b) => b.startM - a.startM)) {
    if (seen.has(m.label)) continue;
    seen.add(m.label);
    const who: Thread['who'] = m.role && INDIVIDUAL_ROLES.has(m.role) ? '개인' : '집단';
    const streak = m.streak ? ` · 연속 ${m.streak.level}단계` : '';
    const role = m.role ? ` · 역할: ${m.role}` : '';
    out.push({ who, sinceM: m.startM, text: `'${m.label}'${streak}${role} — ${m.story}${who === '개인' ? ' (이름은 기록되지 않았다. 역할로 부른다)' : ''}` });
  }
  if (st) {
    for (const j of st.judges.filter((x) => !x.applied)) out.push({ who: '집단', sinceM: j.applyM - 6, text: `결과를 기다리는 판정: '${POLICY[j.policy]?.name ?? j.policy}'(${j.category}) — ${adDate(s, j.applyM)}에 드러난다` });
    const nb = s.sites.filter((x) => x.kind === 'newbase');
    for (const x of nb.slice(0, 3)) out.push({ who: '집단', sinceM: x.startM, text: `세우는 중인 새 거점: ${s.world.bodies[x.body ?? '']?.name ?? x.body} ${BASES[x.baseKind ?? 'outpost']?.name ?? ''} (${adDate(s, x.startM)} 착수, ${x.phase === 'travel' ? '이동 중' : x.phase === 'gather' ? '자재 모으는 중' : '건설 중'})` });
    if (s.tech.leap) out.push({ who: '집단', sinceM: s.tech.leap.startM, text: `기술 도약 T${s.tech.leap.to} 진행 ${Math.round(s.tech.leap.progress * 100)}%` });
    if (s.earth.silentUntil > s.m) out.push({ who: '집단', sinceM: s.m, text: '지구와의 연락이 끊겨 있다' });
    // v0.14.1: 약속 공사(선택이 확정한 공사)
    for (const st of s.sites.filter((x) => x.pledge)) {
      const b = s.bases.find((x) => x.id === st.base);
      out.push({ who: '집단', sinceM: st.startM, text: `약속 공사: ${b?.name ?? ''} ${FAC[st.fac ?? '']?.name ?? st.fac} 짓는 중(${st.reason.replace(/^약속 공사: /, '')}, ${st.phase === 'gather' ? '자재를 모으는 중' : '건설 중'})` });
    }
    // v0.15: 대사업·결의·항해 중인 탐사선과 씨앗선(열린 실)
    for (const p of s.projects ?? []) {
      const vote = p.wait === 'vote2' && p.vote2After !== undefined ? ` — 결의: 2차 표결까지 ${Math.max(0, Math.ceil((p.vote2After - s.m) / 12))}년` : '';
      out.push({ who: '집단', sinceM: p.startM, text: `대사업: ${projectLine(s, p)}${vote}` });
    }
    for (const x of s.stars ?? []) {
      if (x.status === 'probe' && x.probe) out.push({ who: '집단', sinceM: x.probe.launchM, text: `항해 중인 탐사선: ${x.name}(${x.dist.toFixed(1)}광년) 행, 자료 ${adDate(s, x.probe.dataM)} 예정` });
      if (x.status === 'observing') out.push({ who: '집단', sinceM: s.m, text: `망원경 관측 중: ${x.name}` });
      for (const sd of x.seeds ?? []) if (sd.arriveM > s.m) out.push({ who: '집단', sinceM: sd.launchM, text: `항해 중인 씨앗선: ${x.name} 행, 개척민 ${sd.n}명, 도착 예정 ${adDate(s, sd.arriveM)}` });
    }
    // v0.14: 비상 근무와 생존 열망
    const ow = s.overwork;
    if (ow && ow.level > 0) out.push({ who: '집단', sinceM: ow.ep?.startM ?? s.m, text: `비상 근무 ${ow.level}단계 중(하루 ${[6, 8, 10, 12][ow.level]}시간 근무, ${adDate(s, ow.ep?.startM ?? s.m)}부터) — 지친 사람들이 교대를 버티고 있다` });
    const sv = s.modifiers.find((x) => x.id === 'md-survival');
    if (sv) { const v = modValue(sv, s.m); if (v > 0.05) out.push({ who: '집단', sinceM: 0, text: `생존 열망(긴급 출발로 떠나온 사람들의 버팀, 나쁜 일의 영향 −${Math.round(v * 100)}%) — 해마다 조금씩 옅어진다` }); }
  }
  return out
    .sort((a, b) => b.sinceM - a.sinceM)
    .slice(0, 10)
    .map((t, i) => ({ ...t, id: `T${i + 1}` }));
}

// ---------------------------------------------------------------- 묶음(F 포함)

const EVENT_MAX = 12;
/** 늘 일어나는 종류는 3건부터 묶고, 드문 사건은 5건까지 하나씩 넘긴다(AI가 장면으로 쓸 재료) */
const ROUTINE = new Set(['complete', 'birth', 'birthFail', 'social', 'thaw', 'thawEnd', 'podLoss', 'capture', 'relocate']);
/** v0.12.1: 출생·출산 실패·완공은 2건부터 묶는다(첫 테스트 플레이에서 장면의 35%가 이 사건이었다) */
const COLLAPSE = new Set(['complete', 'birth', 'birthFail']);
const groupAt = (kind: string) => (COLLAPSE.has(kind) ? 2 : ROUTINE.has(kind) ? 3 : 6);
/** 처음 있는 일이나 사회에 깊게 남는 일(사회 기억 이름) */
const BIG_SOCIAL = /추모|깊은 슬픔|누구의 탓|첫 울음|우리 땅의 아이|이곳의 세대|저주받은 땅|재해에 강한|우리만이 아니다|새 시대|함께 넘긴 겨울|영웅의 선물|참 리더|무능한 지도부|함께 버틴 교대|지친 사람들|약속된 휴식|끝나지 않던 교대/;

/** ★ 큰 사건(v0.12.1): 중대·치명 재해, 깨어 있는 인구의 1% 이상(또는 30명 이상) 사망, 처음 있는 일 */
export function isBig(kind: string, text: string, awake: number): boolean {
  if (/\((중대|치명)\)/.test(text)) return true;
  const d = text.match(/사망 ([\d,]+)명/);
  if (d && Number(d[1].replace(/,/g, '')) >= Math.max(30, awake * 0.01)) return true;
  if (['newbase', 'leap', 'leapEnd', 'discovery', 'ending', 'blackout'].includes(kind)) return true;
  // v0.14: 도착 점검 보고서(카드), 지연 카드가 드러난 날, 비상 근무 3단계와 해제
  if (kind === 'card') return true;
  if (kind === 'labor' && /3단계 선포|해제/.test(text)) return true;
  return kind === 'social' && BIG_SOCIAL.test(text);
}

/**
 * 멈춘 상태(선택 대기 또는 끝)에서 AI에 넘길 묶음을 만든다.
 * from: 지난 묶음이 끝난 달(선택 없이 지나간 구간까지 함께 서술한다)
 */
export function buildPacket(s: SimState, from: number, series?: MonthSummary[]): Packet {
  const st = s.story;
  const pending = st?.pending && st.pending.idx === undefined;
  const closed = pending ? st!.segments[st!.segments.length - 1] : st?.cur;
  const to = pending ? s.m : s.m + 1;
  const seg = closed?.i ?? 0;
  // 빗맞은 근접 소천체는 장면 재료가 되기 어려워 뺀다(C 블록·사건 목록에는 남는다)
  const items = selectEventItems(s, from, to, EVENT_MAX, groupAt, (e) => !(e.kind === 'risk' && /빗맞음/.test(e.text)));
  const awake = popSplit(s).awake;
  const events = items.map((x, i) => ({ id: `E${i + 1}`, m: x.m, date: adDate(s, x.m), kind: x.kind, text: x.text, n: x.n, big: x.n === 1 && isBig(x.kind, x.text, awake) }));
  const ev = closed?.evaluation;
  const evaluation = ev
    ? `${POLICY[ev.policy]?.name ?? ev.policy}: ${metricName(ev.metric)} ${num(ev.start)} → ${num(ev.end)}${ev.trend !== undefined ? `(방침이 없었다면 ${num(ev.start + ev.trend)})` : ''} — ${ev.result}`
    : undefined;
  let choice: PacketChoice | undefined;
  if (pending && st?.cur?.options) {
    const rec = st.cur;
    const sit = rec.situation;
    const situation: string[] = [];
    if (sit?.crisis) situation.push(`긴급 상황: ${sit.crisis}`);
    if (sit?.survivalNeeds.length) situation.push(`생존급 필요: ${sit.survivalNeeds.join(', ')}`);
    if (sit?.deferred.length) situation.push(`미뤄지는 일: ${sit.deferred.join(', ')}`);
    choice = {
      seg: rec.i,
      m: s.m,
      agenda: rec.agenda?.label ?? '평시',
      question: rec.question ?? '',
      weight: rec.weight ?? '사소',
      months: st.pending!.len,
      situation,
      options: (rec.options ?? []).map((o, i) => ({
        id: String.fromCharCode(65 + i),
        policy: o.policy,
        label: o.label,
        hint: o.hint,
        p: o.p,
        recommended: i === 0,
        kind: o.kind,
        judge: o.judge ? `${o.judge.category}(${Math.round(o.judge.base * 100)}%)` : undefined,
        room: [...new Set([o.roomNote, sit?.perOption[o.policy]].filter(Boolean))].join(' / ') || undefined,
      })),
    };
  }
  const prev = series?.find((x) => x.m === from) ?? series?.[0];
  return {
    seg,
    from,
    to,
    dateFrom: dateLabel(s, from),
    dateTo: dateLabel(s, Math.max(from, to - 1)),
    events,
    evaluation,
    choice,
    ending: s.ended ? endingBlock(s, series) : undefined,
    brief: stateBrief(s, prev),
    threads: threadsOf(s),
  };
}

/** 결말 블록(v0.14): 결말 화면과 같은 태그·통계를 AI에 넘긴다(에필로그 재료) */
function endingBlock(s: SimState, series?: MonthSummary[]): NonNullable<Packet['ending']> {
  const e = endingSummary(s, series);
  return { ...s.ended!, tags: e.tags, stats: e.stats.map((x) => `${x.label} ${x.value}`) };
}

export const policyName = (id: string) => POLICY[id]?.name ?? id;
