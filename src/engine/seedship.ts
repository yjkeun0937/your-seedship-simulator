// 0.3.2: 성간 개척선(씨앗선). 기획자 결정(12/04):
//   - 보내는 인원은 출발 때 깨어 있는 인구의 5% 이하, 최소 200명. 개척력 50년 이후부터 착공 선택지가 나온다.
//   - 착공안이 정해질 확률은 사기의 U자 곡선(아주 높거나 낮으면 높고, 중간이면 낮다). 자동 결정은 설정 모드를 따른다.
//   - 착공 뒤 10년 건조하고 출항한다. 착공안이 뽑히지 않으면 10년 뒤 다시, 출항 뒤 다음 선택지는 20년 뒤부터.
//   - 출항한 사람은 인구에서 빠지고(vital.departed), 판은 계속된다('다음 씨앗' 결말은 없다).
//   - 배아는 재고로 추적하지 않고, 배아 은행을 싣는다는 묘사만 한다.
// 조건 계산과 수치는 코드가 하고, AI는 구간 지시에 적힌 대로 이야기만 쓴다.

import type { Choice, GameEvent, PlayRecord, SeedProgram, Segment, State } from '../core/types';
import { DAYS_PER_YEAR, adDate } from '../core/time';

export const SEED = {
  /** 깨어 있는 인구 대비 승선 인원 상한 */
  share: 0.05,
  minCrew: 200,
  /** 승선 인원 단위(내림) */
  step: 50,
  minYears: 50,
  buildYears: 10,
  /** 착공안이 뽑히지 않았을 때 다시 나오기까지 */
  declineYears: 10,
  /** 출항 뒤 다음 착공 선택지까지 */
  afterLaunchYears: 20,
  /** 출항 때 인원이 모자라면 미루는 기간 */
  delayYears: 2,
} as const;

const Y = DAYS_PER_YEAR;

export const awakeOf = (st: State) => st.population.adults + st.population.children + st.population.elderly;

/** 깨어 있는 인구로 보낼 수 있는 최대 인원(5% 이하, 50명 단위 내림). 200명보다 적으면 0 */
export function crewFor(awake: number): number {
  const n = Math.floor((awake * SEED.share) / SEED.step + 1e-9) * SEED.step;
  return n >= SEED.minCrew ? n : 0;
}

/** 착공안 확률: 사기 0.5에서 0.20, 0.3·0.7에서 0.30, 0.1·0.9에서 0.40, 0·1에서 0.45 */
export function seedProb(morale: number): number {
  const m = Math.max(0, Math.min(1, morale));
  return Math.round((0.2 + 0.5 * Math.abs(m - 0.5)) * 100) / 100;
}

export type SeedMotive = '확장 자신감' | '더 나은 곳을 찾으려는 바람' | '찬반이 갈림';

export function seedMotive(morale: number): SeedMotive {
  if (morale >= 0.65) return '확장 자신감';
  if (morale <= 0.35) return '더 나은 곳을 찾으려는 바람';
  return '찬반이 갈림';
}

/** 구간 계획에 들어가는 씨앗선 정보 */
export interface SeedPlan {
  /** 이번 구간 시작에 착공한 배(방금 착공안이 골라졌다) */
  begin?: { n: number; crew: number; launchDay: number };
  /** 건조 중인 배(이번 구간 시작 기준) */
  building?: { n: number; crew: number; year: number; launchDay: number };
  /** 이번 구간에 출항한다 */
  launch?: { n: number; crew: number; day: number };
  /** 인원이 모자라 출항을 미룬다 */
  delay?: { n: number; crew: number; from: number; to: number };
  /** 이번 구간 끝 선택지가 착공 선택지다 */
  offer?: { n: number; crew: number; p: number; motive: SeedMotive };
  /** 착공 선택지를 낼 수 없는 이유(구간 지시용) */
  blocked?: string;
}

function nextN(prog: SeedProgram | undefined): number {
  return (prog?.ships.length ?? 0) + 2;
}

/**
 * 다음 구간의 씨앗선 계획. base: 구간 시작 상태, last: 앞 구간(선택지가 있으면 chosenId로 착공 여부를 안다).
 * 같은 기록과 같은 선택이면 늘 같은 결과다(미리 생성하는 가지마다 따로 부른다).
 */
export function planSeed(rec: PlayRecord, base: State, last: Segment | undefined, chosenId: string | undefined, startDay: number, endDay: number, lastSegment: boolean): SeedPlan | undefined {
  if (!rec.world) return undefined; // 샘플·0.1 판은 다루지 않는다
  const plan: SeedPlan = {};
  const prog = base.seed;
  const awake = awakeOf(base);
  const ships = (prog?.ships ?? []).map((s) => ({ ...s }));

  const sc = last?.choice?.seed;
  if (sc && chosenId === sc.option) {
    const b = { n: sc.n, crew: sc.crew, startDay, launchDay: Math.round(startDay + SEED.buildYears * Y) };
    plan.begin = { n: b.n, crew: b.crew, launchDay: b.launchDay };
    ships.push(b);
  }
  const pending = ships.find((s) => s.launchedDay === undefined);
  if (pending) {
    if (pending.launchDay <= endDay) {
      const crew = Math.min(pending.crew, crewFor(awake));
      if (crew >= SEED.minCrew) plan.launch = { n: pending.n, crew, day: Math.max(startDay, pending.launchDay) };
      else plan.delay = { n: pending.n, crew: pending.crew, from: pending.launchDay, to: Math.round(Math.max(pending.launchDay, endDay) + SEED.delayYears * Y) };
    } else if (!plan.begin) {
      plan.building = { n: pending.n, crew: pending.crew, year: Math.floor((startDay - pending.startDay) / Y) + 1, launchDay: pending.launchDay };
    }
    return plan;
  }

  // 착공 선택지를 낼 수 있는가
  const crew = crewFor(awake);
  const lastLaunch = Math.max(-Infinity, ...ships.map((s) => s.launchedDay ?? -Infinity));
  const why: string[] = [];
  if (endDay < SEED.minYears * Y) why.push(`개척력 ${SEED.minYears}년 전`);
  if (!crew) why.push(`깨어 있는 ${awake.toLocaleString()}명 < ${(SEED.minCrew / SEED.share).toLocaleString()}명(최소 ${SEED.minCrew}명이 5% 이하여야 한다)`);
  if (prog?.lastOfferDay !== undefined && endDay < prog.lastOfferDay + SEED.declineYears * Y) why.push(`지난 착공 논의(${adDate(rec.start.arrivalDate, prog.lastOfferDay).slice(0, 4)}년)에서 ${SEED.declineYears}년이 지나지 않음`);
  if (Number.isFinite(lastLaunch) && endDay < lastLaunch + SEED.afterLaunchYears * Y) why.push(`지난 출항에서 ${SEED.afterLaunchYears}년이 지나지 않음`);
  if (lastSegment) why.push('기록 상한');
  if (why.length) {
    plan.blocked = why.join(', ');
    return plan;
  }
  const m = base.society.morale;
  plan.offer = { n: nextN(prog), crew, p: seedProb(m), motive: seedMotive(m) };
  return plan;
}

/** 구간 지시(F)의 씨앗선 문장 */
export function seedLine(rec: PlayRecord, sp: SeedPlan | undefined): string {
  if (!sp) return '';
  const d = (day: number) => adDate(rec.start.arrivalDate, day);
  const head = '성간 개척선(다른 항성계로 사람을 보내는 씨앗선): ';
  const embryo = '씨앗선에는 사람과 함께 배아 은행(복제본)과 인공자궁을 싣는다. 배아 수는 쓰지 않는다.';
  if (sp.launch) {
    return `${head}이번 구간 ${d(sp.launch.day)}에 씨앗 ${sp.launch.n}호가 ${sp.launch.crew}명을 태우고 출항한다(코드가 인구에서 뺀다). 출항을 kind "이정표" 사건으로 그 날짜에 쓴다. ${embryo} vital과 population에 출항 인원을 따로 빼지 않는다.`;
  }
  if (sp.delay) {
    return `${head}씨앗 ${sp.delay.n}호는 건조를 마쳤지만 깨어 있는 인구가 줄어 승선 인원(5% 이하, 최소 ${SEED.minCrew}명)을 채우지 못해 출항을 ${d(sp.delay.to)}로 미룬다. 이 사정을 사건으로 쓴다.`;
  }
  if (sp.begin) {
    return `${head}방금의 선택으로 씨앗 ${sp.begin.n}호 건조가 시작되었다. 승선 예정 ${sp.begin.crew}명, ${SEED.buildYears}년 건조 뒤 ${d(sp.begin.launchDay)}에 출항한다. 착공을 사건으로 쓰고, 건조에 드는 설비·자원 일부를 energyUse·industryUse에 '씨앗선 건조'로 적는다.`;
  }
  if (sp.building) {
    return `${head}씨앗 ${sp.building.n}호 건조 ${sp.building.year}년차(승선 예정 ${sp.building.crew}명, 출항 예정 ${d(sp.building.launchDay)}). 진척이나 문제를 필요하면 사건으로 쓴다. 출항 전에는 출항 장면을 쓰지 않는다.`;
  }
  if (sp.offer) {
    return `${head}이번 구간 끝 선택지는 씨앗 ${sp.offer.n}호 착공 여부다(weight "비가역"). A는 착공안이다: ${sp.offer.crew}명(깨어 있는 인구의 5% 이하)을 태울 씨앗선을 ${SEED.buildYears}년 동안 지어 보낸다. B는 미루는 안(C가 있으면 다른 대안)이다. 지금 개척민의 분위기는 '${sp.offer.motive}'이다. 질문과 선택안을 그 분위기에 맞게 쓰고, 그 논의가 이번 구간의 사건에서 나오게 한다. choice 줄에 "recommended"로 개척민이 더 기울어 있는 안의 id를 적는다. A의 p는 코드가 정한다.`;
  }
  return `${head}아직 불가(${sp.blocked ?? '조건 미달'}). 다른 항성계로 사람을 보내는 배의 건조·발사를 쓰지 않는다(행성계 안 무인 탐사선은 된다).`;
}

/** 착공 선택지에 착공안 표시·확률·추천안을 적용한다 */
export function applySeedChoice(choice: Choice, sp: SeedPlan | undefined, recommended: string, fix: (m: string) => void): void {
  if (!sp?.offer) return;
  const o = sp.offer;
  const a = choice.options[0];
  if (!a) return;
  choice.seed = { n: o.n, crew: o.crew, option: a.id };
  choice.weight = '비가역';
  const rest = choice.options.slice(1);
  const restSum = rest.reduce((s, x) => s + (x.p ?? 0), 0);
  a.p = o.p;
  for (const x of rest) x.p = restSum > 0 ? ((x.p ?? 0) / restSum) * (1 - o.p) : (1 - o.p) / rest.length;
  choice.recommended = choice.options.some((x) => x.id === recommended) ? recommended : o.p >= 0.4 ? a.id : (rest[0]?.id ?? a.id);
  fix(`씨앗 ${o.n}호 착공 선택지: 착공안 확률을 사기(${o.motive})에 따라 ${o.p}로 정했다`);
}

/** 구간 끝 상태에 씨앗선 진행을 적용한다(출항 인원은 vital.departed로, 인구에서는 연령 계산이 뺀다) */
export function applySeedState(base: State, end: State, sp: SeedPlan | undefined, startDay: number, fix: (m: string) => void): void {
  if (!sp || (!sp.begin && !sp.delay && !sp.launch)) return;
  const prog: SeedProgram = end.seed ?? { ships: [] };
  if (sp.begin && !prog.ships.some((x) => x.n === sp.begin!.n)) prog.ships.push({ n: sp.begin.n, crew: sp.begin.crew, startDay, launchDay: sp.begin.launchDay });
  if (sp.delay) {
    const s = prog.ships.find((x) => x.n === sp.delay!.n);
    if (s) s.launchDay = sp.delay.to;
    fix(`씨앗 ${sp.delay.n}호: 깨어 있는 인구가 모자라 출항을 미뤘다`);
  }
  if (sp.launch) {
    const s = prog.ships.find((x) => x.n === sp.launch!.n);
    if (s) {
      s.launchedDay = sp.launch.day;
      s.launchedCrew = sp.launch.crew;
    }
    end.vital.departed = (base.vital.departed ?? 0) + sp.launch.crew;
    fix(`씨앗 ${sp.launch.n}호 출항: ${sp.launch.crew}명을 인구에서 뺐다`);
  }
  end.seed = prog;
}

/** 착공 선택지를 낸 구간이면 그날을 남긴다(착공안이 뽑히지 않으면 10년 뒤 다시) */
export function markSeedOffer(end: State, sp: SeedPlan | undefined, day: number): void {
  if (!sp?.offer) return;
  end.seed = end.seed ?? { ships: [] };
  end.seed.lastOfferDay = day;
}

const LAUNCH_RE = /출항|발사|출발|떠났|떠나/;

/** 출항 구간에 출항 사건이 없으면 이정표를 넣고, 있으면 이정표로 올린다 */
export function ensureLaunchEvent(evs: GameEvent[], sp: SeedPlan | undefined, fix: (m: string) => void): void {
  if (!sp?.launch) return;
  const l = sp.launch;
  const hit = evs.find((e) => LAUNCH_RE.test(`${e.title} ${e.text}`) && /씨앗|개척선|성간/.test(`${e.title} ${e.text}`));
  if (hit) {
    if (hit.kind !== '이정표') {
      hit.kind = '이정표';
      fix(`"${hit.title}": 씨앗선 출항 사건을 이정표로 올렸다`);
    }
    return;
  }
  evs.push({ day: l.day, kind: '이정표', title: `씨앗 ${l.n}호 출항`, text: `씨앗 ${l.n}호가 ${l.crew}명과 배아 은행을 싣고 다른 별을 향해 떠났다. 남은 사람들은 이 항성계에서의 삶을 이어 간다.` });
  evs.sort((a, b) => a.day - b.day);
  fix(`씨앗 ${l.n}호 출항 사건이 없어 이정표를 넣었다`);
}

/** 연대기 지표(결말 화면): 출항한 씨앗선 수와 인원 */
export function seedSummary(st: State | undefined): { ships: number; crew: number } {
  const launched = (st?.seed?.ships ?? []).filter((s) => s.launchedDay !== undefined);
  return { ships: launched.length, crew: launched.reduce((a, s) => a + (s.launchedCrew ?? 0), 0) };
}
