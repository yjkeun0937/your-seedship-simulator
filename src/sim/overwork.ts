// 비상 근무(v0.14, 기획자 결정 2026-12-09, 프로젝트 문서 `claude/v0.14-기획-결정.md` 7-2·7-4).
//
// 시설 일손을 ×2로 올렸으므로(data.ts LABOR_MUL) 개척 초반에는 사람이 모자란다. 사람 1명의 관리력 1은 6시간 근무로 본 값이라
// 생존 일자리가 모자라면 '비상 근무'로 근무 시간을 늘린다: 평시 1(6시간) · 1단계 1.4(8시간) · 2단계 1.7(10시간) · 3단계 2.0(12시간).
// - 올림: 생존 일자리(발전·식량·거주·본부·보육 최소·생존 공사) 일손이 1% 넘게 모자라면 다음 달 한 단계.
//   '비축 6개월 미만' 버팀 예외(산업 시설)는 넣지 않는다(v0.14 구현: 넣으면 추진제 공장 같은 산업 부족에도 비상 근무가 걸려 끝나지 않았다).
// - 내림: 한 단계 낮춰도 남는 일손이 있는 달이 6개월 이어지면 한 단계.
// - 자동 운영자의 착공 계획에는 비상 근무로 늘어난 일손을 넣지 않는다(laborUse.humanAvail에서 뺀다).
// 불이익은 '비상 근무 부담' 모디파이어(채널 넷)로, 채널 값이 매달 지금 단계의 최종값으로 다가간다(7-4 ②).
// 끝나면 조건에 따라 사회 기억을 남긴다(7-4 ④).

import { addMemory, activeMemories } from './social';
import { event, popSplit } from './model';
import type { Modifier, SimState } from './types';

export const OVERWORK = {
  /** 단계별 사람 1명의 관리력 */
  mul: [1, 1.4, 1.7, 2] as const,
  hours: [6, 8, 10, 12] as const,
  /** 생존 일자리 부족 비율이 이보다 크면 올린다 */
  raiseAt: 0.01,
  /** 내릴 수 있는 달이 이만큼 이어지면 내린다 */
  lowerAfter: 6,
  /** 채널: 단계별 최종값, 다가가는 속도(월), 회복 속도(월) */
  ch: {
    morale: { t: [0, -6, -15, -25], up: 0.05, down: 0.1, name: '사기' },
    legitimacy: { t: [0, 0, -5, -10], up: 0.04, down: 0.02, name: '정당성' },
    birth: { t: [0, 0, -0.1, -0.2], up: 0.05, down: 0.1, name: '자연 출생' },
    accident: { t: [0, 0.1, 0.25, 0.5], up: 0.1, down: 0.2, name: '생명유지 사고' },
  } as Record<string, { t: number[]; up: number; down: number; name: string }>,
  /** 한 차례가 끝났다고 보는 평시 개월 */
  episodeGap: 12,
};

export type OwChannel = 'morale' | 'legitimacy' | 'birth' | 'accident';

export interface OverworkState {
  level: 0 | 1 | 2 | 3;
  /** 내릴 수 있는 달이 이어진 개월 */
  down: number;
  /** 단계별 개월 누계(통계·결말) */
  hist: [number, number, number, number];
  /** 진행 중인 한 차례 */
  ep?: { startM: number; lastOnM: number; on: number; lv3: number; B: number; famine0: number; act: boolean; winter: boolean };
  episodes: number;
}

export const owState = (s: SimState): OverworkState => (s.overwork ??= { level: 0, down: 0, hist: [0, 0, 0, 0], episodes: 0 });

/** 이번 달 사람 1명의 관리력 배율 */
export function overworkMul(s: SimState): number {
  return OVERWORK.mul[s.overwork?.level ?? 0];
}

/**
 * 관리력 배치가 끝난 뒤(economy.allocateLabor) 다음 달 단계를 정한다.
 * survNeed·survShort: 생존 일자리의 필요·모자란 일손, spare: 남은 사람 일손(이번 달 배율 포함), baseH: 배율 전 사람 일손
 */
export function overworkDecide(s: SimState, survNeed: number, survShort: number, spare: number, baseH: number): void {
  const o = owState(s);
  const lv = o.level;
  if (survNeed > 0 && survShort > survNeed * OVERWORK.raiseAt && lv < 3) {
    setLevel(s, (lv + 1) as 1 | 2 | 3, `생존 일자리 일손 ${Math.round((survShort / survNeed) * 100)}% 부족`);
    o.down = 0;
    return;
  }
  if (lv > 0) {
    // 한 단계 낮추면 줄어드는 일손보다 남는 일손이 많으면 내릴 수 있다
    const cut = baseH * (OVERWORK.mul[lv] - OVERWORK.mul[lv - 1]);
    o.down = spare >= cut ? o.down + 1 : 0;
    if (o.down >= OVERWORK.lowerAfter) {
      setLevel(s, (lv - 1) as 0 | 1 | 2, `${OVERWORK.lowerAfter}개월 동안 한 단계 낮춰도 일손이 남았다`);
      o.down = 0;
    }
  }
}

function setLevel(s: SimState, lv: 0 | 1 | 2 | 3, why: string): void {
  const o = owState(s);
  const old = o.level;
  o.level = lv;
  if (lv > 0) event(s, 'labor', `비상 근무 ${lv}단계${lv > old ? ' 선포' : '로 완화'}: 하루 ${OVERWORK.hours[lv]}시간 근무(사람 1명 관리력 ×${OVERWORK.mul[lv]}) — ${why}`, { data: { level: lv } });
  else event(s, 'labor', `비상 근무 해제: 평시 근무(하루 ${OVERWORK.hours[0]}시간)로 돌아왔다 — ${why}`, { data: { level: 0 } });
}

/** 비상 근무 부담 모디파이어(화면·추적용 거울). 효과는 overworkEffect로 건다 */
function burdenMod(s: SimState, create: boolean): Modifier | undefined {
  let md = s.modifiers.find((m) => m.id === 'md-overwork');
  if (!md && create) {
    md = {
      id: 'md-overwork', source: 'labor', target: { kind: 'overwork' }, op: 'add', value: 0, duration: 'permanent', label: '비상 근무 부담', startM: s.m,
      channels: Object.fromEntries(Object.keys(OVERWORK.ch).map((k) => [k, { v: 0, t: 0 }])),
    };
    s.modifiers.push(md);
  }
  return md;
}

/** 채널의 지금 값(없으면 0). 사기·정당성은 음수(목표 항에 더함), 출생은 배율 − 1, 사고는 배율 − 1 */
export function overworkEffect(s: SimState, ch: OwChannel): number {
  return s.modifiers.find((m) => m.id === 'md-overwork')?.channels?.[ch]?.v ?? 0;
}

/** 매달(관리력 배치 뒤): 부담 채널 이동, 단계 통계, 한 차례의 시작·끝과 끝 기억 */
export function overworkStep(s: SimState): void {
  const o = owState(s);
  const lv = o.level;
  o.hist[lv]++;
  // 1) 부담 채널: 최종값으로 매달 다가간다
  const md = burdenMod(s, lv > 0);
  if (md?.channels) {
    let alive = lv > 0;
    for (const [k, c] of Object.entries(OVERWORK.ch)) {
      const ch = (md.channels[k] ??= { v: 0, t: 0 });
      ch.t = c.t[lv];
      const rate = Math.abs(ch.t) > Math.abs(ch.v) ? c.up : c.down;
      ch.v += (ch.t - ch.v) * rate;
      if (Math.abs(ch.v) < (k === 'birth' || k === 'accident' ? 0.002 : 0.05) && ch.t === 0) ch.v = 0;
      if (ch.v !== 0) alive = true;
    }
    md.value = md.channels.morale.v;
    md.label = lv > 0 ? `비상 근무 부담(${lv}단계, 하루 ${OVERWORK.hours[lv]}시간)` : '비상 근무 부담(회복 중)';
    if (!alive) s.modifiers = s.modifiers.filter((m) => m !== md);
  }
  // 2) 한 차례
  const sp = popSplit(s);
  if (lv > 0) {
    if (!o.ep) o.ep = { startM: s.m, lastOnM: s.m, on: 0, lv3: 0, B: 0, famine0: s.people.vital.deathsFamine, act: false, winter: false };
    o.ep.lastOnM = s.m;
    o.ep.on++;
    o.ep.B += lv;
    if (lv === 3) o.ep.lv3++;
    const pol = s.story?.directive?.policy;
    if (pol === 'ration' || pol === 'cleanup!') o.ep.act = true;
    if (s.monthEvents.some((e) => e.kind === 'social' && e.data?.card === 'winter')) o.ep.winter = true;
  } else if (o.ep && s.m - o.ep.lastOnM >= OVERWORK.episodeGap) {
    endEpisode(s, sp.awake);
  }
}

function endEpisode(s: SimState, awake: number): void {
  const o = owState(s);
  const ep = o.ep!;
  o.ep = undefined;
  o.episodes++;
  const D = ep.lastOnM - ep.startM + 1;
  if (o.episodes === 1) event(s, 'milestone', `첫 교대가 끝난 날: 도착 뒤의 비상 근무가 ${fmtYM(D)} 만에 끝났다`);
  if (D < 24 && ep.lv3 <= 6) return;
  const k = Math.round(Math.min(1.5, ep.B / 48) * 100) / 100;
  const r1 = (v: number) => Math.round(v * 10) / 10;
  const famine = s.people.vital.deathsFamine - ep.famine0;
  const active = new Set(activeMemories(s).map((m) => m.label));
  const add = (label: string, d: Parameters<typeof addMemory>[1]) => {
    if (!active.has(label)) addMemory(s, d);
  };
  // 공동체 기억
  if (s.society.cohesion >= 50 && famine < awake * 0.01) {
    const coh = 4 * k * (ep.winter ? 0.5 : 1);
    add('함께 버틴 교대', { card: 'shift+', label: '함께 버틴 교대', years: 10, effects: { cohesion: r1(coh), morale: r1(2 * k) }, story: `${fmtYM(D)}의 비상 근무를 함께 버텼다` });
  } else {
    add('지친 사람들', { card: 'shift-', label: '지친 사람들', years: 3, effects: { morale: r1(-3 * k), polarization: r1(3 * k) }, story: `${fmtYM(D)}의 비상 근무가 사람들을 지치게 했다` });
  }
  // 지도부 기억
  if (D > 96 || ep.lv3 > 36) {
    add('끝나지 않던 교대', { card: 'shiftLeader-', label: '끝나지 않던 교대', years: 10, decay: 'exp', effects: { legitimacy: r1(-4 * k), polarization: r1(2 * k) }, story: `지도부는 ${fmtYM(D)} 동안 비상 근무를 끝내지 못했다(12시간 근무 ${ep.lv3}개월)` });
  } else if (D <= 60 && ep.lv3 / Math.max(1, D) < 0.3) {
    add('약속된 휴식', { card: 'shiftLeader+', label: '약속된 휴식', years: 5, effects: { legitimacy: r1(3 * k) }, story: `지도부가 약속대로 ${fmtYM(D)} 만에 평시 근무를 되찾았다${ep.act ? '(배급·공사 정리)' : ''}` });
  }
}

const fmtYM = (m: number) => (m >= 12 ? `${Math.floor(m / 12)}년${m % 12 ? ` ${m % 12}개월` : ''}` : `${m}개월`);
