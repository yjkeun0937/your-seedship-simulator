// 사회 상태(v0.11.1): 사회 지표 4개(0~100)와 성향 4축(−100~+100), 사회 기억(사건 모디파이어), 재해 결말 카드.
// 기획: 프로젝트 문서 `claude/개발-현황-v0.12-준비.md` 5장. 조정값은 `socialTuning.ts`.

import { FAC, type ResId, type Sev } from './data';
import { capOf, event, modAdd, popSplit, survivalDrive } from './model';
import { overworkEffect } from './overwork';
import { guardChance } from './research';
import { disasterScale, lossAt } from './risks';
import { liveWeight } from './economy';
import { rng } from './rng';
import { SOCIAL } from './socialTuning';
import { societyAdd } from './story/directive';
import type { Base, Facility, SimState, Trace } from './types';

export type Axis = 'expand' | 'risk' | 'consensus' | 'ai';
export const AXES: Axis[] = ['expand', 'risk', 'consensus', 'ai'];
type Key = 'morale' | 'cohesion' | 'legitimacy' | 'polarization';
const KEYS: Key[] = ['morale', 'cohesion', 'legitimacy', 'polarization'];

export interface SocialMemory {
  id: string;
  card: string;
  label: string;
  effects: Partial<Record<Key, number>>;
  axes?: Partial<Record<Axis, number>>;
  startM: number;
  months: number;
  decay: 'flat' | 'linear' | 'exp';
  streak?: { key: string; level: number; good: boolean };
  /** 이야기의 인물 자리(이름은 저장하지 않는다. 기획자 결정 9) */
  role?: string;
  story: string;
  /** 일찍 끝난 달(연속형 단계 바뀜 등) */
  endM?: number;
}

export interface SocialState {
  expect: number;
  memories: SocialMemory[];
  found: Record<Axis, number>;
  offset: Record<Axis, number>;
  /** 해마다 경험(최근 18년) */
  exp: Record<Axis, number[]>;
  /** 해마다 성향 스냅숏(최근 6년, 급격한 변화 계산) */
  axHist: Record<Axis, number>[];
  popHist: number[];
  accHist: number[];
  accLast: number;
  year: { disasters: number; crisisM: number; grow0: number; finds: number; legSum: number; n: number };
  streak: Record<string, { good: boolean; level: number; lastM: number; memId: string }>;
  leader: { good: number; bad: number };
  cardLast: Record<string, number>;
  seenRisk: Record<string, boolean>;
  flags: { firstBirth?: boolean; localAdult?: boolean; famine: number; famineAct?: boolean; quietM: number; popMs: number; silent?: boolean; massM: number };
  /** 쾌적함(v0.11.2): 이번 달 산출, 보정한 사람(필요), 비율. 쌓이지 않는다 */
  comfort?: { prod: number; need: number; ratio: number };
  /** 검증용 집계: 결말 카드(평범한 수습 포함) */
  stats: { cards: Record<string, number>; mem: Record<string, number> };
  /** 이번 달 구조 항(추적·화면 '왜?'용) */
  terms?: Record<Key, Record<string, number>>;
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

// ---------------------------------------------------------------- 시작

export function initSocial(s: SimState): SocialState {
  return {
    expect: 1,
    memories: [],
    found: { ...s.society.axes },
    offset: { expand: 0, risk: 0, consensus: 0, ai: 0 },
    exp: { expand: [], risk: [], consensus: [], ai: [] },
    axHist: [],
    popHist: [],
    accHist: [],
    accLast: 0,
    year: { disasters: 0, crisisM: 0, grow0: 0, finds: 0, legSum: 0, n: 0 },
    streak: {},
    leader: { good: 0, bad: 0 },
    cardLast: {},
    seenRisk: {},
    flags: { famine: 0, quietM: 0, popMs: 0, massM: -999 },
    stats: { cards: {}, mem: {} },
  };
}

const soc = (s: SimState): SocialState => (s.social ??= initSocial(s));

/** 예전 0~1 단위가 필요한 곳(운영자 손잡이)에서 쓴다: −100~+100 → 0~1 */
export const ax01 = (s: SimState, k: Axis) => (s.society.axes[k] + 100) / 200;

// ---------------------------------------------------------------- 사회 기억

function memVal(m: SocialMemory, now: number, v: number): number {
  const end = m.endM ?? m.startM + m.months;
  if (now >= end || now < m.startM) return 0;
  const t = (now - m.startM) / m.months;
  if (m.decay === 'flat') return v;
  if (m.decay === 'linear') return v * (1 - t);
  return v * 0.5 ** (t * 3);
}

/**
 * 한 지표에 걸린 사회 기억의 합(상한 ±25). negMul: 나쁜 기억(음수)에 곱하는 배율(생존 열망, v0.14)
 */
export function memSum(s: SimState, key: Key, negMul = 1): number {
  let v = 0;
  for (const m of soc(s).memories) {
    const e = m.effects[key];
    if (e) v += memVal(m, s.m, e) * (e < 0 ? negMul : 1);
  }
  return clamp(v, -SOCIAL.memoryCap, SOCIAL.memoryCap);
}

export function activeMemories(s: SimState): SocialMemory[] {
  return soc(s).memories.filter((m) => s.m < (m.endM ?? m.startM + m.months));
}

interface MemDef {
  card: string;
  label: string;
  years: number;
  decay?: SocialMemory['decay'];
  effects?: Partial<Record<Key, number>>;
  axes?: Partial<Record<Axis, number>>;
  role?: string;
  story?: string;
}

export function addMemory(s: SimState, d: MemDef, extra?: Partial<SocialMemory>): SocialMemory {
  const st = soc(s);
  const m: SocialMemory = {
    id: `mem${s.nextId++}`, card: d.card, label: d.label, effects: d.effects ?? {}, axes: d.axes, startM: s.m, months: Math.round(d.years * 12),
    decay: d.decay ?? 'linear', role: d.role, story: d.story ?? d.label, ...extra,
  };
  st.memories.push(m);
  const sk = m.streak ? `${d.card}` : d.card;
  st.stats.mem[sk] = (st.stats.mem[sk] ?? 0) + 1;
  for (const [k, v] of Object.entries(d.axes ?? {}) as [Axis, number][]) pushAxis(s, k, v);
  const eff = [
    ...Object.entries(m.effects).map(([k, v]) => `${NAME[k as Key]} ${v > 0 ? '+' : ''}${v}`),
    ...Object.entries(d.axes ?? {}).map(([k, v]) => `${AXIS_NAME[k as Axis]} ${v! > 0 ? '+' : ''}${v}`),
  ].join(', ');
  event(s, 'social', `사회 기억 '${m.label}'(${d.years}년${m.decay === 'flat' ? '' : ' 감쇠'})${eff ? `: ${eff}` : ''} — ${m.story}`, { data: { card: m.card } });
  return m;
}

const NAME: Record<Key, string> = { morale: '사기', cohesion: '결속', legitimacy: '정당성', polarization: '양극화' };
export const AXIS_NAME: Record<Axis, string> = { expand: '확장', risk: '모험', consensus: '합의', ai: 'AI' };

/** 성향 오프셋을 민다(사건·방침 흔적) */
export function pushAxis(s: SimState, k: Axis, v: number): void {
  const st = soc(s);
  st.offset[k] = clamp(st.offset[k] + v, -150, 150);
  s.society.axes[k] = clamp(axisBase(s, k) + st.offset[k], -SOCIAL.axes.clamp, SOCIAL.axes.clamp);
}

// ---------------------------------------------------------------- 연속형 기억(4-2)

const STREAKS: Record<string, { good: MemDef[]; bad: MemDef[] }> = {
  disaster: {
    good: [
      { card: 'disaster+1', label: '재해를 잘 막음', years: 2, decay: 'flat', story: '재해를 피해 없이 넘겼다' },
      { card: 'disaster+2', label: '연속으로 재해를 잘 막음', years: 3, effects: { morale: 3, cohesion: 4, legitimacy: 3 }, story: '잇따른 재해를 모두 막아 냈다' },
      { card: 'disaster+3', label: '재해에 강한 공동체', years: 5, effects: { morale: 5, cohesion: 6, legitimacy: 4 }, axes: { risk: 4 }, story: '어떤 재해도 이겨 낸다는 자신감이 생겼다' },
    ],
    bad: [
      { card: 'disaster-1', label: '재해 피해', years: 2, decay: 'flat', effects: { morale: -2 }, story: '재해를 막지 못했다' },
      { card: 'disaster-2', label: '잇따른 재해', years: 3, decay: 'flat', effects: { morale: -4, legitimacy: -4 }, story: '재해가 잇따르며 불안이 퍼졌다' },
      { card: 'disaster-3', label: '저주받은 땅', years: 5, effects: { morale: -6, polarization: 5 }, axes: { risk: -8, expand: -6 }, story: '이 땅이 우리를 거부한다는 말이 돌기 시작했다' },
    ],
  },
};

export function streakEvent(s: SimState, key: string, good: boolean): void {
  const st = soc(s);
  const cur = st.streak[key];
  const defs = STREAKS[key];
  // 한 달에 한 번(한 사건이 여러 거점을 쳐도 한 번으로 센다)
  if (cur && cur.lastM === s.m) return;
  const within = !!cur && cur.good === good && s.m - cur.lastM <= SOCIAL.streakWindow;
  const level = within ? Math.min(3, cur!.level + 1) : 1;
  // 3단계에서 또 같은 결과면 새 기억 없이 그 기억을 늘린다(같은 기억이 계속 다시 생기지 않게)
  if (within && cur!.level === 3) {
    const old = st.memories.find((m) => m.id === cur!.memId);
    if (old && s.m < (old.endM ?? old.startM + old.months)) {
      old.startM = s.m;
      cur!.lastM = s.m;
      return;
    }
  }
  if (cur) {
    const old = st.memories.find((m) => m.id === cur.memId);
    if (old && s.m < old.startM + old.months) old.endM = s.m;
  }
  const d = (good ? defs.good : defs.bad)[level - 1];
  const mem = addMemory(s, d, { streak: { key, level, good } });
  st.streak[key] = { good, level, lastM: s.m, memId: mem.id };
}

// ---------------------------------------------------------------- 재해와 결말 카드(4-3)

interface CardDef {
  id: string;
  label: string;
  role?: string;
  weight: (s: SimState, sev: Sev, ctx: { preventable: boolean }) => number;
  mul: number;
  mem?: MemDef;
  deaths?: number;
  story: string;
}

const CARDS: CardDef[] = [
  { id: 'citizens', label: '시민의 활약', role: '시민', weight: (s) => 3 + s.society.cohesion / 30, mul: 0.7, story: '시민들이 스스로 나서 피해를 줄였다',
    mem: { card: 'citizens', label: '시민의 활약', years: 5, effects: { morale: 4, cohesion: 5, legitimacy: -2 } } },
  { id: 'hero', label: '영웅의 선물', role: '정비 담당', weight: (s, sev) => (sev === 'fatal' ? 1 + s.society.cohesion / 50 : 0), mul: 0.5, deaths: 1, story: '한 사람이 목숨을 걸고 재해를 막아 냈다',
    mem: { card: 'hero', label: '영웅의 선물', years: 10, effects: { cohesion: 12, legitimacy: -6, morale: -2 } } },
  { id: 'leader', label: '참 리더', role: '지도자', weight: (s) => 0.5 + s.society.legitimacy / 50, mul: 0.8, story: '지도자가 앞장서 수습을 이끌었다',
    mem: { card: 'leader', label: '참 리더', years: 30, effects: { cohesion: 4, legitimacy: 6 } } },
  { id: 'inept', label: '무능한 지도부', role: '지도부', weight: (s, _sev, c) => 1 + Math.max(0, 60 - s.society.legitimacy) / 20 + (c.preventable ? 2 : 0), mul: 1.15, story: '지도부의 오판으로 피해가 커졌다',
    mem: { card: 'inept', label: '무능한 지도부', years: 10, effects: { legitimacy: -8, polarization: 5 } } },
  { id: 'mutual', label: '서로 돕기', role: '이웃들', weight: (s) => 2 + s.society.cohesion / 40, mul: 0.85, story: '이웃끼리 서로 도우며 버텼다',
    mem: { card: 'mutual', label: '서로 돕기', years: 5, effects: { cohesion: 6, polarization: -3 } } },
  { id: 'blame', label: '책임 공방', role: '위원회', weight: (s) => 1 + s.society.polarization / 20, mul: 1, story: '누구 책임인가를 두고 다툼이 벌어졌다',
    mem: { card: 'blame', label: '책임 공방', years: 5, effects: { polarization: 6, cohesion: -4, legitimacy: -3 } } },
  { id: 'machine', label: '기계의 판단', role: '관리 AI', weight: (s) => (s.androids + Object.values(s.aiBase).reduce((a, b) => a + b, 0) > 0 ? 1 + Math.max(0, s.society.axes.ai) / 50 : 0), mul: 0.75, story: '관리 AI의 빠른 판단이 피해를 줄였다',
    mem: { card: 'machine', label: '기계의 판단', years: 5, effects: { morale: 2, legitimacy: -2 }, axes: { ai: 6 } } },
  { id: 'plain', label: '평범한 수습', weight: () => 4, mul: 1, story: '' },
];

/** 그 위험의 대비 시설 */
const DEFENSE: Record<string, string[]> = { asteroid: ['defense', 'observatory'], flare: ['observatory'], lifesupport: ['medical'], crust: [], judge: [] };

function drawCard(s: SimState, sev: Sev, kind: string, base: Base): CardDef {
  const st = soc(s);
  const has = (t: string) => s.bases.some((b) => (b.fac[t]?.cap ?? 0) > 0);
  const preventable = !!st.seenRisk[kind] && (DEFENSE[kind] ?? []).length > 0 && !(DEFENSE[kind] ?? []).some(has);
  const r = rng(s.seed, `사회카드${base.id}`, s.m);
  // 이야기가 되는 결말은 드물게: 마지막 결말 카드 뒤 cardGap개월 안에는 평범한 수습
  const lastAny = Math.max(-1e9, ...Object.values(st.cardLast));
  if (s.m - lastAny < SOCIAL.cardGap) return CARDS[CARDS.length - 1];
  const ws = CARDS.map((c) => (st.cardLast[c.id] !== undefined && s.m - st.cardLast[c.id] < SOCIAL.cardCooldown && c.id !== 'plain' ? 0 : Math.max(0, c.weight(s, sev, { preventable }))));
  const tot = ws.reduce((a, b) => a + b, 0);
  let u = r() * tot;
  for (let i = 0; i < CARDS.length; i++) {
    u -= ws[i];
    if (u <= 0) return CARDS[i];
  }
  return CARDS[CARDS.length - 1];
}

const SEV_RANK: Record<Sev, number> = { minor: 0, major: 1, fatal: 2 };

/**
 * 재해 한 건의 처리(위험 사건·판정 실패 공통): 결속으로 피해 낮춤 → (중대·치명이면) 결말 카드 → 손실 → 재해 대응 연속 기억.
 * 결말 카드는 사건마다 하나(allowCard), 'sev0'은 굴린 피해 크기
 */
export function resolveDisaster(
  s: SimState, r: () => number, base: Base, sev0: Sev, tr: Trace, kind: string,
  opts: Parameters<typeof lossAt>[4] | ((sev: Sev) => Parameters<typeof lossAt>[4]), allowCard = true,
): { sev: Sev; out: string[]; card?: string; mul?: number } {
  const st = soc(s);
  const sev = cohesionSoftenC(s, r, sev0, tr);
  if (sev !== 'minor') {
    const g = guardChance(s);
    if (g > 0 && r() < g) {
      st.seenRisk[kind] = true;
      if (base.residents >= popSplit(s).awake * SOCIAL.streakShare) {
        st.year.disasters++;
        streakEvent(s, 'disaster', true);
      }
      return { sev, out: [`연구로 대비해 피해 없음(확률 ${(g * 100).toFixed(0)}%)`] };
    }
  }
  let card: CardDef | undefined;
  if (allowCard && sev !== 'minor') {
    card = drawCard(s, sev, kind, base);
    st.stats.cards[card.id] = (st.stats.cards[card.id] ?? 0) + 1;
  }
  const o = typeof opts === 'function' ? opts(sev) : opts;
  // 큰 거점일수록 피해 비율이 준다(v0.16.3, 20-5 ②): 인구·시설·드론 모두
  const sc = disasterScale(base, kind);
  if (sc.mul < 0.995 || sc.mul > 1.005) {
    tr.factors.push({ name: `${base.name} 규모 배율`, value: sc.mul.toFixed(2), how: `거점 인구 ${Math.round(base.residents)}명 → min(1, √(5000÷인구)) = ${sc.size.toFixed(2)}${sc.env !== 1 ? ` × ${base.loc === 'surface' ? '지표 0.9' : '우주 1.1'}` : ''}` });
  }
  const out = lossAt(s, r, base, sev, { ...o, mul: (o.mul ?? 1) * (card?.mul ?? 1) * sc.mul, noGuard: true });
  if (sc.size < 0.995) out.unshift(`큰 거점이라 피해 ×${sc.size.toFixed(2)}`);
  if (card && card.id !== 'plain') {
    st.cardLast[card.id] = s.m;
    if (card.deaths) {
      const c = s.people.cohorts;
      for (let a = 30; a < 60; a++) if (c[a] >= 1) { c[a] -= 1; s.people.vital.deaths += 1; s.people.vital.deathsAccident += 1; s.vitalMonth[1] += 1; break; }
    }
    if (card.mem) addMemory(s, { ...card.mem, role: card.role, story: `${base.name}: ${card.story}(${card.role ?? ''}${card.deaths ? ', 1명 희생' : ''}, 피해 ×${card.mul})` });
    out.push(`결말 '${card.label}'(피해 ×${card.mul})`);
  }
  st.seenRisk[kind] = true;
  // 사회 전체의 일로 느끼는 재해만 연속 기억에 센다: 깨어 있는 사람의 5% 이상이 사는 거점이거나 사망자가 났을 때
  const wide = base.residents >= popSplit(s).awake * SOCIAL.streakShare || out.some((x) => x.startsWith('사망'));
  if (wide) {
    st.year.disasters++;
    if (SEV_RANK[sev] < SEV_RANK[sev0]) streakEvent(s, 'disaster', true);
    else if (sev !== 'minor') streakEvent(s, 'disaster', false);
  }
  return { sev, out, card: card?.id, mul: (card?.mul ?? 1) * sc.mul };
}

/** 결속의 피해 낮춤(연속): (결속 − 50) × 1%, 최대 40% */
export function cohesionSoftChance(s: SimState): number {
  const c = SOCIAL.cohesion;
  return clamp((s.society.cohesion - c.softFrom) * c.softPer, 0, c.softMax);
}

export function cohesionSoftenC(s: SimState, r: () => number, sev: Sev, tr: Trace): Sev {
  const p = cohesionSoftChance(s);
  if (sev === 'minor' || p <= 0) return sev;
  const x = r();
  tr.factors.push({ name: `결속 ${s.society.cohesion.toFixed(0)}`, value: x.toFixed(2), how: `${(p * 100).toFixed(0)}% 미만이면 한 단계 낮춤` });
  return x < p ? (sev === 'fatal' ? 'major' : 'minor') : sev;
}

/** 재해 없이 지나간 대비(행성 방어가 비껴 냄 등) */
export function disasterAverted(s: SimState): void {
  streakEvent(s, 'disaster', true);
  soc(s).year.disasters++;
}

// ---------------------------------------------------------------- 지도부 성과(4-2)와 선택

export function leaderResult(s: SimState, result: '좋아짐' | '그대로' | '나빠짐', weightMul: number, policy: string): string | undefined {
  const st = soc(s);
  if (result === '그대로') return undefined;
  let id: string;
  if (result === '좋아짐') {
    st.leader.good++;
    st.leader.bad = 0;
    id = addMemory(s, { card: 'promise+', label: '약속 이행', years: 10, effects: { legitimacy: Math.round(SOCIAL.promise.good * weightMul * 10) / 10 }, story: `'${policy}' 방침이 목표를 이뤘다` }).id;
    if (st.leader.good >= 3) {
      st.leader.good = 0;
      addMemory(s, { card: 'able', label: '유능한 지도부', years: 10, effects: { legitimacy: SOCIAL.promise.able, cohesion: 2 }, story: '방침이 세 번 잇따라 성공했다' });
    }
  } else {
    st.leader.bad++;
    st.leader.good = 0;
    id = addMemory(s, { card: 'promise-', label: '약속 불이행', years: 10, effects: { legitimacy: -Math.round(SOCIAL.promise.bad * weightMul * 10) / 10 }, story: `'${policy}' 방침이 목표를 이루지 못했다` }).id;
    if (st.leader.bad >= 3) {
      st.leader.bad = 0;
      addMemory(s, { card: 'shaky', label: '흔들리는 지도부', years: 10, effects: { legitimacy: -SOCIAL.promise.shaky, polarization: 5 }, story: '방침이 세 번 잇따라 실패했다' });
    }
  }
  return id;
}

/**
 * 새 거점 약속의 뒤탈(v0.11.3): 착공으로 얻은 '약속 이행' 기억을
 * 늦은 완공(예정의 2배 넘게)이면 남은 값의 절반으로, 취소면 끝내고 '약속 불이행'(25% 크기)을 남긴다
 */
export function promiseLate(s: SimState, memId: string, where: string): void {
  const m = soc(s).memories.find((x) => x.id === memId);
  if (!m || s.m >= (m.endM ?? m.startM + m.months)) return;
  if (m.effects.legitimacy) m.effects.legitimacy /= 2;
  m.story += ` — ${where} 완공이 크게 늦어 기대가 꺾였다`;
  event(s, 'social', `사회 기억 '${m.label}' 절반으로: ${where} 개척지 완공이 예정의 두 배 넘게 걸렸다`);
}

export function promiseBroken(s: SimState, memId: string, where: string, weightMul: number): void {
  const m = soc(s).memories.find((x) => x.id === memId);
  if (m && s.m < (m.endM ?? m.startM + m.months)) m.endM = s.m;
  addMemory(s, { card: 'promise-', label: '약속 불이행(개척 취소)', years: 10, effects: { legitimacy: -Math.round(SOCIAL.promise.bad * weightMul * SOCIAL.brokenShare * 10) / 10 }, story: `착공했던 ${where} 개척지 공사가 취소되었다` });
}

/** 민심을 거스른 결정(결정 6): 고른 안의 p가 30% 미만 */
export function defyChoice(s: SimState, p: number, label: string): string | undefined {
  if (p >= 0.3) return undefined;
  const v = Math.round(((0.3 - p) / 0.3) * 6 * 10) / 10;
  return addMemory(s, { card: 'defy', label: '민심을 거스른 결정', years: 5, effects: { legitimacy: -v, polarization: 3 }, story: `개척민 다수가 원하지 않은 '${label}'(가능성 ${Math.round(p * 100)}%)을 택했다` }).id;
}

/** 거스른 결정이 성공으로 끝나면 '결과로 증명'으로 바꾼다 */
export function provenRight(s: SimState, memId: string, label: string): void {
  const m = soc(s).memories.find((x) => x.id === memId);
  if (m && s.m < m.startM + m.months) m.endM = s.m;
  addMemory(s, { card: 'proven', label: '결과로 증명', years: 5, effects: { legitimacy: 2 }, story: `반대를 무릅쓴 '${label}'이 성과를 냈다` });
}

export function judgeSuccess(s: SimState, label: string): void {
  addMemory(s, { card: 'bold', label: '과감한 결단의 성공', years: 5, effects: { legitimacy: 3 }, axes: { risk: 3 }, story: `위험을 무릅쓴 '${label}'이 성공했다` });
}

export function leapDone(s: SimState): void {
  addMemory(s, { card: 'era', label: '새 시대', years: 5, effects: { legitimacy: 3 }, axes: { ai: 3 }, story: '기술 도약을 마쳤다' });
  addMemory(s, { card: 'era', label: '새 시대의 기쁨', years: 3, effects: { morale: 4 }, story: '새 설비가 돌기 시작했다' });
}

export function lifeFound(s: SimState, where: string): void {
  addMemory(s, { card: 'life', label: '우리만이 아니다', years: 5, effects: { morale: 3, polarization: 8 }, axes: { expand: -4 }, story: `${where}에서 생명의 흔적을 찾았다. 어떻게 대할지를 두고 논쟁이 일었다` });
}

/** 지구 소식(대칭, 문제 3) */
export function earthNews(s: SimState, kind: 'good' | 'bad'): void {
  const a = SOCIAL.axes.earthNews;
  if (kind === 'good') addMemory(s, { card: 'earth+', label: '지구의 좋은 소식', years: 2, effects: { morale: 3, cohesion: 2, legitimacy: 2 }, axes: { expand: a }, story: '지구에서 반가운 소식이 왔다' });
  else addMemory(s, { card: 'earth-', label: '지구의 나쁜 소식', years: 2, effects: { morale: -4, legitimacy: -2 }, axes: { expand: -a }, story: '지구에서 나쁜 소식이 왔다' });
}

// ---------------------------------------------------------------- 사기 → 생산성(2-1)

export function moraleMul(s: SimState): number {
  return 1 + SOCIAL.moraleProd * (s.society.morale - 50) / 50;
}

/** 시설에 배치된 일손 중 사람 몫(드론·안드로이드·AI는 효율을 곱한 일손으로 센다) */
export function humanShare(f: Pick<Facility, 'type' | 'labor'>): number {
  const L = f.labor;
  const aEff = f.type === 'lab' || FAC[f.type]?.care ? 2 : 4;
  const tot = L.h + L.d * 4 + L.a * aEff + L.ai;
  return tot > 0 ? L.h / tot : 0;
}

/** 산출 배율: 1 + (사기 배율 − 1) × 사람 몫 */
export function moraleOut(s: SimState, share: number): number {
  return 1 + (moraleMul(s) - 1) * share;
}

// ---------------------------------------------------------------- 상태 모으기

function localAdultShare(s: SimState): number {
  const c = s.people.cohorts;
  const yrs = Math.floor(s.m / 12);
  let adults = 0, local = 0;
  for (let a = 18; a < c.length; a++) {
    adults += c[a];
    if (a < yrs) local += c[a];
  }
  return adults > 0 ? local / adults : 0;
}

function harshShare(s: SimState): number {
  let tot = 0, harsh = 0;
  for (const b of s.bases) {
    tot += b.residents;
    const body = s.world.bodies[b.body];
    if (b.kind === 'ship' || ['E4', 'E7', 'E8'].includes(b.env) || body?.radiation) harsh += b.residents;
  }
  return tot > 0 ? harsh / tot : 0;
}

function machineShare(s: SimState): number {
  const L = s.laborUse;
  const m = L.drone * 4 + L.android * 4 + L.ai;
  const tot = L.human + m;
  return tot > 0 ? m / tot : 0;
}

function androidCareShare(s: SimState): number {
  let a = 0, tot = 0;
  for (const b of s.bases) {
    const f = b.fac.childcare;
    if (!f) continue;
    a += f.labor.a * 2;
    tot += f.labor.h + f.labor.a * 2;
  }
  return tot > 0 ? a / tot : 0;
}

/** 쾌적함: 쾌적 시설 산출(가동분) ÷ 거주지 종류로 보정한 사람 수. 사람은 비용 없이 바로 옮겨 다니므로(게임적 허용) 정착지 전체로 센다 */
export function comfortOf(s: SimState): { prod: number; need: number; ratio: number } {
  // 모항 행성에 우주 엘리베이터가 있으면 쾌적함 +5%(v0.16.2, 17-2 추가 효과)
  const homeElev = (s.proj?.done ?? []).some((d) => d.kind === 'elevator' && d.body === s.world.home);
  const prod = capOf(s, 'comfort') * (homeElev ? 1.05 : 1);
  let need = 0;
  for (const b of s.bases) need += b.residents * liveWeight(s, b);
  return { prod, need, ratio: need > 0 ? prod / need : 0 };
}

function laborShortFrac(s: SimState): number {
  let need = 0, miss = 0;
  for (const b of s.bases) for (const f of Object.values(b.fac)) {
    const d = FAC[f.type];
    if (!d?.labor) continue;
    need += d.labor * f.cap;
    if (f.limit === 'labor') miss += d.labor * f.cap * (1 - f.active);
  }
  return need > 0 ? miss / need : 0;
}

export function axisBase(s: SimState, k: Axis): number {
  const st = soc(s);
  const sh = localAdultShare(s);
  const ex = st.exp[k];
  const X = ex.length ? ex.reduce((a, b) => a + b, 0) / ex.length : st.found[k];
  const local = SOCIAL.axes.inherit * st.found[k] + (1 - SOCIAL.axes.inherit) * X;
  return (1 - sh) * st.found[k] + sh * local;
}

// ---------------------------------------------------------------- 매달 사회 단계(7장)

export function societyStep(s: SimState): void {
  const st = soc(s);
  const so = s.society;
  const sh = s.shortage;
  const sp = popSplit(s);
  const awake = Math.max(1, sp.awake);
  const M = SOCIAL.morale, C = SOCIAL.cohesion, G = SOCIAL.legitimacy, P = SOCIAL.polarization;
  // 1) 상태
  st.popHist.push(awake);
  if (st.popHist.length > 61) st.popHist.shift();
  const accNow = s.people.vital.deathsAccident;
  st.accHist.push(accNow - st.accLast);
  st.accLast = accNow;
  if (st.accHist.length > 24) st.accHist.shift();
  const harsh = harshShare(s);
  const localSh = localAdultShare(s);
  if (s.op.crisis) st.year.crisisM++;
  st.year.legSum += so.legitimacy;
  st.year.n++;
  // 2) 사회 기억 정리(1년 넘게 지난 기억은 기록만 남기고 목록 끝으로)
  if (s.m % 12 === 0) st.memories = st.memories.filter((m) => s.m < (m.endM ?? m.startM + m.months) + 12);

  // 3-1) 사기
  const buf = clamp(C.bufA - so.cohesion / 100, 0.5, 1.2);
  const goodsMonths = s.stock.goods / Math.max(1, s.lastFlow.goods.use);
  const q = 1 - sh.goods + M.plenty * clamp((goodsMonths - 6) / 18, 0, 1);
  st.expect += (q - st.expect) * M.expectRate;
  // capOf('housing')는 이미 사람 수다(v0.14: 예전 식은 20을 한 번 더 곱해 과밀 항이 걸리지 않았다)
  const occ = awake / Math.max(1, capOf(s, 'housing'));
  // 생존 열망(v0.14, 긴급 출발): 사람의 마음에 걸리는 나쁜 효과 × (1 − sd)
  const sd = survivalDrive(s);
  const harmMul = 1 - sd;
  const growth = st.popHist.length > 1 ? st.popHist[st.popHist.length - 1] / Math.max(1, st.popHist[0]) - 1 : 0;
  const acc = st.accHist.reduce((a, b) => a + b, 0) / awake;
  const cf = comfortOf(s);
  st.comfort = cf;
  const mt: Record<string, number> = {
    기본: M.base,
    쾌적: M.comfort * clamp(cf.ratio, 0, 1),
    부족: -(M.short.food * sh.food + M.short.housing * sh.housing + M.short.goods * sh.goods + M.short.childcare * sh.childcare) * buf,
    생활: M.living * clamp(q - st.expect, -0.5, 0.5),
    환경: -M.harsh * harsh,
    과밀: -M.crowd * clamp((occ - 0.9) / 0.1, 0, 1),
    노동: -M.overwork * clamp(laborShortFrac(s) * 2, 0, 1) + (s.laborUse.idle > 0.1 && !s.op.crisis && !(s.overwork?.level) ? M.leisure : 0),
    '비상 근무': overworkEffect(s, 'morale'),
    안전: -Math.min(M.deathMax, M.death * acc),
    전망: M.outlook * clamp(growth / 0.1, -1, 1),
    위기: -Math.min(M.crisisMax, M.crisisPerMonth * s.op.crisisMonths) * buf,
    지구: s.earth.silentUntil > s.m ? -M.earthSilent : M.earthLink,
    기억: memSum(s, 'morale') + modAdd(s, 'morale'),
    방침: societyAdd(s, 'morale'),
  };
  if (sd > 0) {
    // 기억은 좋은 기억과 나쁜 기억을 나눠 나쁜 쪽만 줄인다. 나머지 음수 항은 통째로 줄인다.
    // 각 항은 그대로 보이고, 줄인 몫을 '생존 열망' 항 하나로 더한다(합은 같다, 호버에서 크기가 보이게)
    let relief = memSum(s, 'morale', harmMul) - memSum(s, 'morale');
    for (const k of Object.keys(mt)) if (k !== '기억' && mt[k] < 0) relief += -mt[k] * sd;
    mt['생존 열망'] = relief;
  }
  const mT = clamp(Object.values(mt).reduce((a, b) => a + b, 0), 0, 100);
  so.morale += (mT - so.morale) * M.rate;

  // 3-2) 결속
  const shares = s.bases.map((b) => b.residents / awake);
  const disp = 1 - shares.reduce((a, x) => a + x * x, 0);
  const systems = new Set(s.bases.filter((b) => b.residents > 0).map((b) => s.world.bodies[b.body]?.system)).size;
  const ct: Record<string, number> = {
    기본: C.base,
    규모: C.size * clamp(1 - Math.log10(awake / 300) / 2, -0.5, 1),
    분산: -C.dispersion * disp - C.perSystem * Math.max(0, systems - 1),
    양극화: -C.polarization * so.polarization,
    사기: C.morale * (so.morale - 50),
    고향: C.home * localSh,
    기억: memSum(s, 'cohesion', harmMul),
    방침: societyAdd(s, 'cohesion'),
  };
  const cT = clamp(Object.values(ct).reduce((a, b) => a + b, 0), 0, 100);
  so.cohesion += (cT - so.cohesion) * C.rate;

  // 3-3) 정당성
  const gt: Record<string, number> = {
    기본: G.base,
    사기: G.morale * (so.morale - 50),
    위기: -Math.min(G.crisisMax, G.crisisPerMonth * s.op.crisisMonths),
    기억: memSum(s, 'legitimacy', harmMul),
    방침: societyAdd(s, 'legitimacy'),
    '비상 근무': overworkEffect(s, 'legitimacy') * harmMul,
  };
  const gT = clamp(Object.values(gt).reduce((a, b) => a + b, 0), 0, 100);
  so.legitimacy += (gT - so.legitimacy) * G.rate;

  // 3-4) 양극화
  const r = rng(s.seed, '여론', s.m);
  const old = st.axHist[0];
  const change = old ? AXES.reduce((a, k) => a + Math.abs(so.axes[k] - old[k]), 0) : 0;
  const pt: Record<string, number> = {
    기본: P.base,
    사기: P.lowMorale * Math.max(0, 50 - so.morale),
    식량: P.famine * sh.food,
    격차: P.gap * 4 * harsh * (1 - harsh),
    세대: P.generation * 4 * localSh * (1 - localSh),
    변화: P.axisChange * change,
    결속: P.lowCohesion * Math.max(0, C.split - so.cohesion),
    합의: -P.consensus * Math.max(0, so.axes.consensus),
    기억: memSum(s, 'polarization'),
    방침: societyAdd(s, 'polarization'),
  };
  const pT = clamp(Object.values(pt).reduce((a, b) => a + b, 0), 0, 100);
  so.polarization += (pT - so.polarization) * P.rate + (r() - 0.5) * 2 * P.noise;
  st.terms = { morale: mt, cohesion: ct, legitimacy: gt, polarization: pt };

  // 4) 성향: 해마다 경험·기준점, 매달 오프셋
  if (s.m > 0 && s.m % 12 === 0) yearlyAxes(s, localSh);
  const A = SOCIAL.axes;
  for (const k of AXES) {
    st.offset[k] *= 1 - A.offsetDecay;
    st.offset[k] += (r() - 0.5) * 2 * A.noise * (1 + so.polarization / 100);
  }
  if (sh.food > 0.1) st.offset.risk -= A.faminePush;
  if (s.op.crisis) st.offset.consensus -= A.crisisConsensus;
  if ((s.op.foodNoRoom ?? 0) > 0) st.offset.expand += A.crowdExpand;
  if (st.flags.quietM > 120) st.offset.risk += A.peaceRisk;
  for (const k of AXES) so.axes[k] = clamp(axisBase(s, k) + st.offset[k], -A.clamp, A.clamp);
  for (const k of KEYS) so[k] = clamp(so[k], 0, 100);

  // 5) 그 밖의 사회 기억(4-4)
  milestones(s, awake, localSh);
}

function yearlyAxes(s: SimState, localSh: number): void {
  const st = soc(s);
  const y = st.year;
  const awake = Math.max(1, popSplit(s).awake);
  const growth = y.grow0 > 0 ? awake / y.grow0 - 1 : 0;
  const crisisF = y.crisisM / 12;
  const finds = s.events.filter((e) => e.m > s.m - 12 && (e.kind === 'newbase' || e.kind === 'discovery')).length;
  const leg = y.n ? y.legSum / y.n : s.society.legitimacy;
  const e: Record<Axis, number> = {
    expand: 50 * clamp(growth / 0.03, -1, 1) + (finds ? 30 : 0) - 30 * crisisF,
    risk: 30 - 60 * Math.min(1, y.disasters / 2) - 40 * crisisF,
    consensus: (50 - leg) - 20 * crisisF + (awake < 3000 ? 20 : 0),
    ai: 200 * (machineShare(s) - 0.3) + 30 * androidCareShare(s),
  };
  for (const k of AXES) {
    st.exp[k].push(clamp(e[k], -100, 100));
    if (st.exp[k].length > 18) st.exp[k].shift();
  }
  st.axHist.push({ ...s.society.axes });
  if (st.axHist.length > 6) st.axHist.shift();
  st.year = { disasters: 0, crisisM: 0, grow0: awake, finds: 0, legSum: 0, n: 0 };
  void localSh;
}

function milestones(s: SimState, awake: number, localSh: number): void {
  const st = soc(s);
  const f = st.flags;
  if (st.year.grow0 === 0) st.year.grow0 = awake;
  if (!f.firstBirth && s.m > 0 && s.people.vital.born > 0) {
    f.firstBirth = true;
    addMemory(s, { card: 'firstborn', label: '우리 땅의 아이', years: 10, effects: { cohesion: 4 }, axes: { expand: 4 }, story: '새 땅에서 첫 아이가 태어났다' });
    addMemory(s, { card: 'firstborn', label: '첫 울음소리', years: 3, effects: { morale: 5 }, story: '모두가 첫 아이의 탄생을 축하했다' });
  }
  if (!f.localAdult && localSh > 0) {
    f.localAdult = true;
    addMemory(s, { card: 'generation', label: '이곳의 세대', years: 20, effects: { cohesion: 5 }, story: '이곳에서 태어난 세대가 처음 어른이 되었다' });
  }
  // 대량 사망
  const dead = s.vitalMonth[1];
  if (dead >= awake * 0.02 && s.m - f.massM > 60) {
    f.massM = s.m;
    addMemory(s, { card: 'mourning', label: '추모', years: 30, effects: { cohesion: 3 }, story: `한 달 사이 ${Math.round(dead)}명을 잃었다` });
    addMemory(s, { card: 'mourning', label: '깊은 슬픔', years: 2, effects: { morale: -4 }, story: '슬픔이 정착지를 덮었다' });
    addMemory(s, { card: 'mourning', label: '누구의 탓인가', years: 3, effects: { polarization: 3 }, story: '희생의 책임을 묻는 목소리가 나왔다' });
  }
  // 기근 극복
  if (s.shortage.food > 0.02) {
    f.famine++;
    const pol = s.story?.directive?.policy;
    if (pol === 'food' || pol === 'ration') f.famineAct = true;
  } else {
    if (f.famine >= 6) {
      addMemory(s, { card: 'winter', label: '함께 넘긴 겨울', years: 5, effects: { cohesion: 5 }, story: `${f.famine}개월의 굶주림을 함께 넘겼다` });
      addMemory(s, { card: 'winter', label: f.famineAct ? '지도부가 겨울을 이끌었다' : '지도부는 무엇을 했나', years: 5, effects: { legitimacy: f.famineAct ? 3 : -3 }, story: f.famineAct ? '식량 방침이 굶주림을 끝냈다' : '굶주림 동안 식량 방침이 없었다' });
    }
    f.famine = 0;
    f.famineAct = false;
  }
  // 고요한 시절
  if (s.op.crisis) f.quietM = 0;
  else f.quietM++;
  if (f.quietM === 120) addMemory(s, { card: 'quiet', label: '느슨해진 공동체', years: 10, effects: { cohesion: -2 }, axes: { risk: 5 }, story: '10년 동안 큰일이 없었다. 긴장이 풀렸다' });
  // 인구 이정표
  const ms = [1000, 10000, 100000, 1000000];
  if (f.popMs < ms.length && awake >= ms[f.popMs]) {
    addMemory(s, { card: 'pop', label: `${ms[f.popMs].toLocaleString()}명`, years: 2, effects: { morale: 3 }, story: `깨어 있는 사람이 ${ms[f.popMs].toLocaleString()}명을 넘었다` });
    f.popMs++;
  }
  // 지구 링크 회복
  const silent = s.earth.silentUntil > s.m;
  if (f.silent && !silent) addMemory(s, { card: 'earth', label: '다시 이어진 목소리', years: 2, effects: { morale: 4, legitimacy: 2 }, story: '지구와의 연락이 다시 이어졌다' });
  f.silent = silent;
}

/** 사기·정당성 등이 영향을 주는 곳에서 쓰는 사기 배율·결속 완충 따위의 설명(화면 '왜?'용) */
export function socialTrace(s: SimState): Record<string, Record<string, number>> {
  return soc(s).terms ?? {};
}

export type { ResId };
