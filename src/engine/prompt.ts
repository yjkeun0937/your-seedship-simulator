// 프롬프트 조립: 고정(A) → 판 단위(B) → 구간 단위(C 상태, D 대장, E 히스토리, F 이번 구간 지시)
// 앞부분일수록 덜 바뀌므로 그 순서대로 두면 프롬프트 캐시를 가장 많이 받는다.

import type { Ledger, PlayRecord, Segment, State } from '../core/types';
import { adDate, colonyLabel, DAYS_PER_YEAR } from '../core/time';
import { FIXED_INSTRUCTIONS } from './promptText';
import { physicsTable } from './world';
import { thresholds } from './dice';
import type { DemoPreview } from '../core/demography';
import { growthLine, type GrowthRef } from './growth';

/** 숫자를 유효숫자 3자리로 줄여 토큰을 아낀다 */
export function round3(v: unknown): unknown {
  if (typeof v === 'number') {
    if (!Number.isFinite(v) || Number.isInteger(v) && Math.abs(v) < 1e6) return v;
    return Number(v.toPrecision(3));
  }
  if (Array.isArray(v)) return v.map(round3);
  if (v && typeof v === 'object') {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) o[k] = round3(x);
    return o;
  }
  return v;
}

export function blockA(): string {
  return FIXED_INSTRUCTIONS;
}

export function blockB(rec: PlayRecord): string {
  const w = rec.world;
  const sys = {
    star: rec.system.star,
    bodies: rec.system.bodies.map((b) => ({
      id: b.id,
      name: b.name,
      kind: b.kind,
      type: b.typeLabel,
      ...(b.parent ? { parent: b.parent } : {}),
      ...(b.orbitAU ? { orbit_au: b.orbitAU } : {}),
      ...(b.orbitRangeAU ? { orbit_au: b.orbitRangeAU } : {}),
      arrival_desc: b.desc,
      ...(w?.bodies?.[b.id] ?? {}),
      ...(b.features?.length ? { features: b.features.map((f) => ({ id: f.id, name: f.name, desc: f.desc })) } : {}),
    })),
  };
  const ship = {
    name: rec.start.shipName,
    departure_ad: rec.start.departureAD,
    voyage_years: rec.start.voyageYears,
    distance_ly: rec.start.distanceLy,
    arrival_date: rec.start.arrivalDate,
    situation: rec.start.situation,
    ...(w ? w.ship : {}),
  };
  const body = {
    system: sys,
    physics_table: physicsTable(rec),
    ship,
    derived: w?.derived ?? { initialDoublingDays: 70, childRatioCap: 2, yearsToAdult: 18 },
    conditions: { grade: rec.start.grade, arrival_luck: rec.start.arrivalLuck, D: w?.conditions.D ?? 0 },
    arrival_cards: w?.arrivalCards ?? [],
  };
  return `[세계 설정] 한 판 동안 바뀌지 않는다. 천체의 arrival_desc는 도착 당시 값이고, 바뀐 환경은 현재 상태의 environment가 우선한다.
${JSON.stringify(round3(body))}`;
}

/** C: 현재 상태(프롬프트용, 합계는 거점에서 구하므로 뺀다) */
export function blockC(rec: PlayRecord, st: State, day: number): string {
  const compact = {
    date: { ad: adDate(rec.start.arrivalDate, day), colony: colonyLabel(day) },
    population: st.population,
    vital: st.vital,
    sites: st.sites,
    energyUse: st.energyUse,
    resourceUse: st.resourceUse,
    industryUse: st.industryUse,
    society: st.society,
    flows: st.flows,
    environment: st.environment ?? {},
    totals: { energyW: st.energyW, productionTpy: st.productionTpy, industryOutTpy: st.industryOutTpy, industryT: st.industryT, drones: st.drones },
  };
  return `[현재 상태] 이번 구간 시작 시점이다.\n${JSON.stringify(round3(compact))}`;
}

export function blockD(ledger: Ledger): string {
  return `[대장]\n${JSON.stringify(ledger)}`;
}

/** E: 오래된 구간은 한 줄 요약, 최근 2구간은 사건 원문 */
export function blockE(rec: PlayRecord, segs: Segment[]): string {
  if (!segs.length) return '[히스토리]\n도착 직후다. 아직 기록이 없다. 첫 구간은 도착과 첫 해동, 첫 거주지 이야기부터 시작한다.';
  const lines: string[] = [];
  const recent = segs.slice(-2);
  const old = segs.slice(0, -2);
  const label = (d: number) => colonyLabel(d).replace('개척력 ', '');
  const choiceLine = (s: Segment) => {
    const c = s.choice;
    if (!c || !c.chosen) return '';
    const opt = c.options.find((o) => o.id === c.chosen);
    return ` / 선택: ${c.question} → ${opt?.label ?? c.chosen}${c.auto ? '(자동)' : ''}`;
  };
  // 아주 오래된 구간은 이정표·결정만 남긴다(히스토리 접기)
  old.forEach((s, i) => {
    const far = old.length - i > 20;
    const evs = s.events.filter((e) => !far || e.kind === '이정표' || e.kind === '결정' || e.kind === '탄생·사망');
    const titles = evs.map((e) => e.title).join(', ');
    lines.push(`- ${label(s.startDay)}~${label(s.endDay)}: ${titles || '큰 일 없음'}${choiceLine(s)}`);
  });
  const recentText = recent
    .map((s) => {
      const evs = s.events.map((e) => `  ${adDate(rec.start.arrivalDate, e.day)} [${e.kind}] ${e.title}: ${e.text}`).join('\n');
      return `- 구간 ${s.index + 1} (${label(s.startDay)}~${label(s.endDay)})\n${evs}${choiceLine(s) ? `\n ${choiceLine(s).slice(3)}` : ''}`;
    })
    .join('\n');
  return `[히스토리]\n${old.length ? `오래된 시기 요약:\n${lines.join('\n')}\n` : ''}최근 구간 원문:\n${recentText}`;
}

export interface SegmentPlan {
  index: number;
  startDay: number;
  endDay: number;
  dice: number[];
  lastChoice?: { question: string; label: string; auto: boolean; weight: string };
  optionCount: '2' | '2-3';
  /** 0.2.3: 이번 구간 선택안 수. '2~3개' 설정이면 코드가 굴려 정한다(AI에게 맡기면 거의 2개만 낸다) */
  optionN?: 2 | 3;
  lastSegment: boolean;
  /** 0.2.1: 나이만 먹었을 때의 이번 구간 인구 변화 예상(코드 계산) */
  demo?: DemoPreview;
  /** 0.2.2: 산업 성장 기준(코드 계산) */
  growth?: GrowthRef;
  /** 0.2.2: 이번 구간 인공자궁 출생 상한 */
  wombMax?: number;
}

/** 이번 구간 인구 변화 예상 문장 */
export function demoLine(d: DemoPreview | undefined, wombMax?: number): string {
  if (!d) return '';
  const births = `출생 기준: 자연 출생 약 ${d.naturalBirths}명(가임 나이 여성 약 ${d.fertileWomen}명, 합계출산율 기준), 사회 상황에 따라 0.5~1.5배 안에서 정한다${wombMax !== undefined ? `. 인공자궁 출생은 최대 ${wombMax}명` : ''}. 아동은 (성인+노년)×2를 넘지 못한다.`;
  const parts = [`아동 약 ${d.toAdult}명이 성인이 되고`, `약 ${d.toElderly}명이 노년에 들며`, `노화로 약 ${d.agingDeaths}명이 숨진다`];
  const notes: string[] = [];
  if (d.firstNativeAdults) notes.push('개척지에서 태어난 첫 세대가 이번 구간에 처음 성인이 된다.');
  if (d.firstElderly) notes.push('해동 세대가 이번 구간에 처음 노년에 들기 시작한다.');
  return `인구 변화(코드 계산, 상태에 자동 반영): 이번 구간에 ${parts.join(', ')}(이번 구간 출생·해동 제외).${notes.length ? ' ' + notes.join(' ') : ''}\n${births}`;
}

export function blockF(rec: PlayRecord, plan: SegmentPlan): string {
  const s = adDate(rec.start.arrivalDate, plan.startDay);
  const e = adDate(rec.start.arrivalDate, plan.endDay);
  const months = ((plan.endDay - plan.startDay) / DAYS_PER_YEAR) * 12;
  const th = thresholds(rec.world?.conditions.D ?? 0);
  const dice = plan.dice.map((v, i) => `R${i + 1}=${v.toFixed(2)}`).join(', ');
  const choice = plan.lastChoice
    ? `"${plan.lastChoice.label}" (질문: ${plan.lastChoice.question} / ${plan.lastChoice.weight}, ${plan.lastChoice.auto ? '방치되어 자동 결정' : '플레이어 결정'})`
    : '없음(첫 구간)';
  return `[이번 구간]
구간 번호: ${plan.index + 1}
시작: ${s} (${colonyLabel(plan.startDay)}) / 종료: ${e} (${colonyLabel(plan.endDay)}) (${months.toFixed(1)}개월)
방금의 선택: ${choice}
범주별 성공 기준: 거의확실 ${th.거의확실} / 유력 ${th.유력} / 반반 ${th.반반} / 희박 ${th.희박} / 기적 ${th.기적}
주사위: ${dice}
${demoLine(plan.demo, plan.wombMax)}
${growthLine(plan.growth)}
외부 사건: 없음
강제 개입: 없음
선택안 수: 정확히 ${plan.optionN ?? 2}개
${plan.lastSegment ? '이번 구간으로 한 판의 기록 상한(400년)에 닿는다. 선택지 대신 ending 줄을 쓰되, 결말이 아니면 ending을 "기록 상한"으로 한다.' : ''}
위 형식대로 이번 구간의 JSON Lines만 출력하라.`.trim();
}

export function buildPrompt(rec: PlayRecord, base: State, ledger: Ledger, history: Segment[], plan: SegmentPlan) {
  return {
    system: [blockA(), blockB(rec)],
    user: [blockC(rec, base, plan.startDay), blockD(ledger), blockE(rec, history), blockF(rec, plan)].join('\n\n'),
  };
}
