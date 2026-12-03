// 프롬프트 조립: 고정(A) → 판 단위(B) → 구간 단위(C 상태, D 대장, E 히스토리, F 이번 구간 지시)
// 앞부분일수록 덜 바뀌므로 그 순서대로 두면 프롬프트 캐시를 가장 많이 받는다.

import type { Effect, Ledger, PlayRecord, Segment, State } from '../core/types';
import { adDate, colonyLabel, DAYS_PER_YEAR } from '../core/time';
import { FIXED_INSTRUCTIONS } from './promptText';
import { physicsTable } from './world';
import { thresholds } from './dice';
import type { DemoPreview } from '../core/demography';
import { growthLine, type GrowthRef } from './growth';
import { awakeOf, foodParams, hasFood, selfSufficiency, sitesFood } from '../core/food';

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
    // 0.3.1: 지연 공개 카드는 드러나기 전까지 세계 설정에 넣지 않는다
    arrival_cards: (w?.arrivalCards ?? []).filter((c) => c.revealed !== false).map((c) => ({ card: c.card, text: c.text, ...(c.kind ? { kind: c.kind } : {}) })),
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
    ...(hasFood(st) ? { food: foodSummary(rec, st) } : {}),
  };
  return `[현재 상태] 이번 구간 시작 시점이다.\n${JSON.stringify(round3(compact))}`;
}

/** 0.3: 식량 요약(코드 계산) */
export function foodSummary(rec: PlayRecord, st: State) {
  const per = foodParams(rec).perCapitaTpy;
  const demand = awakeOf(st) * per;
  const prod = st.foodProdTpy ?? sitesFood(st);
  const stock = st.foodStockT ?? 0;
  const ratio = selfSufficiency(prod, demand);
  return {
    demandTpy: Math.round(demand * 10) / 10,
    prodTpy: Math.round(prod * 10) / 10,
    stockT: Math.round(stock),
    stockYears: demand > 0 ? Math.round((stock / demand) * 10) / 10 : null,
    selfSufficiency: Number.isFinite(ratio) ? Math.round(ratio * 100) / 100 : null,
  };
}

/** 0.3: 이번 구간 지시의 식량 문장 */
export function foodLine(rec: PlayRecord, st: State, plan: SegmentPlan, prev?: Segment): string {
  if (!hasFood(st)) return '';
  const fp = foodParams(rec);
  const f = foodSummary(rec, st);
  const years = (plan.endDay - plan.startDay) / DAYS_PER_YEAR;
  const parts = [`식량(코드 계산): 수요 ${f.demandTpy} t/년(깨어 있는 ${awakeOf(st)}명 × ${fp.perCapitaTpy} t), 생산 ${f.prodTpy} t/년(거점 foodProdTpy 합), 비축 ${f.stockT} t(수요의 ${f.stockYears ?? '-'}년분, 한도 ${fp.stockMaxYears}년분), 자급률 ${f.selfSufficiency ?? '-'}.`];
  const after = f.stockT + (f.prodTpy - f.demandTpy) * years;
  if (after < 0) parts.push(`생산이 지금 그대로면 이번 구간 안에 비축이 바닥난다.`);
  parts.push('해동·출생으로 깨어 있는 사람이 늘면 수요도 는다. 구간 끝 거점마다 foodProdTpy를 적는다.');
  if ((f.selfSufficiency ?? 9) < 1 || (f.stockYears ?? 9) < 1) parts.push('지금 자급률이 1보다 낮거나 비축이 1년분이 안 된다: 원인과 대응(배급, 시설 확장, 해동 보류 등)을 사건이나 선택지로 써야 한다.');
  const pf = prev?.food;
  if (pf && pf.shortage > 0) {
    parts.push(`직전 구간에 식량이 ${Math.round(pf.shortage * 100)}% 모자라 영양 부족으로 ${pf.famineDeaths}명이 숨졌다. 부족이 이어지면 사기(morale)는 이번 구간 시작값 − 0.3 × 부족률을 넘지 못한다. 배급·폭동·결속 같은 사회 사건으로 쓴다.`);
  }
  return parts.join(' ');
}

export function blockD(ledger: Ledger): string {
  return `[대장]\n${JSON.stringify(ledger)}`;
}

/** E: 오래된 구간은 한 줄 요약, 최근 2구간은 사건 원문 */
export function blockE(rec: PlayRecord, segs: Segment[]): string {
  if (!segs.length) return '[히스토리]\n도착 직후다. 아직 기록이 없다. 첫 구간은 도착과 첫 해동, 첫 거주지 이야기부터 시작한다. 첫 사건은 \'도착 점검 보고서\'다: 관리 AI가 승무원을 깨우며 세계 설정의 arrival_cards(행운·불행)를 읽어 준다. 카드의 수치는 이미 시작 상태에 들어 있다.';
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
  /** 0.3: 식량 문장(코드 계산) */
  food?: string;
  /** 0.3.1: 이번 구간에 드러나는 지연 공개 카드(arrivalCards 번호)와 그 효과 */
  reveals?: { index: number; card: string; text: string }[];
  cardEffects?: Effect[];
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

/** 이 주사위 값으로 성공하는 범주: '거의확실만 성공', '유력까지 성공', '모두 실패' … */
export function diceOutcome(v: number, th: Record<string, number>): string {
  const order = ['거의확실', '유력', '반반', '희박', '기적'];
  const ok = order.filter((c) => v < th[c]);
  if (!ok.length) return '모두 실패';
  if (ok.length === order.length) return '모두 성공';
  if (ok.length === 1) return '거의확실만 성공';
  return `${ok[ok.length - 1]}까지 성공`;
}

export function blockF(rec: PlayRecord, plan: SegmentPlan): string {
  const s = adDate(rec.start.arrivalDate, plan.startDay);
  const e = adDate(rec.start.arrivalDate, plan.endDay);
  const months = ((plan.endDay - plan.startDay) / DAYS_PER_YEAR) * 12;
  const th = thresholds(rec.world?.conditions.D ?? 0);
  // 0.3.1: 주사위마다 성공하는 범주를 함께 적는다(로그: 거의확실 0.95에 0.85를 '실패'로 읽은 것이 4회)
  const dice = plan.dice.map((v, i) => `R${i + 1}=${v.toFixed(2)}(${diceOutcome(v, th)})`).join(', ');
  const choice = plan.lastChoice
    ? `"${plan.lastChoice.label}" (질문: ${plan.lastChoice.question} / ${plan.lastChoice.weight}, ${plan.lastChoice.auto ? '방치되어 자동 결정' : '플레이어 결정'})`
    : '없음(첫 구간)';
  return `[이번 구간]
구간 번호: ${plan.index + 1}
시작: ${s} (${colonyLabel(plan.startDay)}) / 종료: ${e} (${colonyLabel(plan.endDay)}) (${months.toFixed(1)}개월)
방금의 선택: ${choice}
범주별 성공 기준: 거의확실 ${th.거의확실} / 유력 ${th.유력} / 반반 ${th.반반} / 희박 ${th.희박} / 기적 ${th.기적} (주사위 값이 기준보다 작으면 성공)
주사위(괄호는 그 값으로 성공하는 범주): ${dice}
${demoLine(plan.demo, plan.wombMax)}
${growthLine(plan.growth)}
${plan.food ?? ''}
실패한 판정에서 손실이 생기면 roll에 effect(대상·크기)를 적는다. 산업 성장 기준의 하한은 effect 대상이 산업·전력·거점인 실패만 낮춘다.
외부 사건: 없음
지연 공개 카드: ${plan.reveals?.length ? plan.reveals.map((x) => `${x.card} — ${x.text}`).join(' / ') + ' (이번 구간에 이 일이 드러나는 사건을 판정 없이 쓴다. 수치 손실은 코드가 적용한다)' : '없음'}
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
