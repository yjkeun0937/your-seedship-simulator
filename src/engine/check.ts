// AI가 쓴 구간을 기록 형식(v3)으로 옮기고 검산한다.
//
// 검산 결과는 세 가지다.
//   - errors: 규칙 위반. 처음이면 이 목록을 붙여 한 번 다시 요청한다.
//   - warnings: 로그에만 남긴다(다시 요청하지 않는다).
//   - fatal: 상태나 선택지 줄이 없는 등 코드가 고칠 수 없는 문제.
// 두 번째도 errors가 남으면 repair=true로 다시 불러, 수치만 규칙 범위로 잘라 맞추고 문장은 그대로 쓴다.
// (기획서 AI 생성 프롬프트 탭 8절. 숫자는 그 절의 규칙 번호)
//
// 0.3: 장부 숫자만의 문제(글과 무관한 것)는 처음부터 코드가 고치고 다시 요청하지 않는다(repairs에 남긴다).
// 다시 요청은 글과 이어지는 위반(없는 거점·인물, 날짜를 읽을 수 없음, 빈 사건, 선택지 없음, 폐열 상한, 환경 facts)에만 쓴다.
// 실패한 판정의 effect(퇴보 메커니즘)와 식량 수지도 여기서 수치에 적용한다.

import type { AnchorKey, Anchor, BodyEnv, Choice, ChoiceOption, Effect, Ending, EventKind, Fact, GameEvent, Ledger, LedgerItem, PlayRecord, Segment, SegmentFood, Site, SiteKind, State } from '../core/types';
import { STAR_BODY } from '../core/types';
import { checkState, type Issue } from '../core/validate';
import { DAYS_PER_YEAR, parseDate } from '../core/time';
import { Timeline } from '../core/timeline';
import { CATEGORIES, thresholds, type Category } from './dice';
import { applySegmentDemography, previewSegment } from '../core/demography';
import { growthRef, heatCaps } from './growth';
import { hasReachWord, plainNumbers, powerNumber, powersIn } from '../core/numtext';
import { awakeOf, foodParams, foodStep, hasFood, sitesFood, type FoodStep } from '../core/food';
import { biggest, collectEffects, foodLossFrac, LOSS, POP_LOSS, readEffect, type RawEffect } from './effects';
import type { SegmentPlan } from './prompt';
import { applySeedChoice, applySeedState, ensureLaunchEvent, markSeedOffer } from './seedship';

export interface CheckContext {
  rec: PlayRecord;
  /** 이번 구간 시작 상태 */
  base: State;
  baseLedger: Ledger;
  plan: SegmentPlan;
  /** 앞에서 이미 쓴 구간(사실상 rec.segments, 아직 선택이 안 된 마지막 구간 제외 X) */
  history: Segment[];
}

export interface CheckResult {
  segment: Segment | null;
  ending?: Ending;
  ledger: Ledger;
  errors: string[];
  warnings: string[];
  fatal: string[];
  /** 코드가 고친 것(0.3부터 정상 경로에서도) */
  repairs: string[];
  /** 0.3: errors가 모두 선택지 문제(choice 줄 없음·빈 선택안)인가. 그러면 choice 줄만 다시 요청한다 */
  choiceOnly?: boolean;
}

const EVENT_KINDS: EventKind[] = ['사건', '결정', '추세', '탄생·사망', '지구 소식', '이정표'];
/** 0.3: 자주 오는 다른 이름(로그: '판정') */
const KIND_ALIAS: Record<string, EventKind> = { 판정: '사건', 사고: '사건', 재난: '사건', 발견: '사건', 결의: '결정', 표결: '결정', 마일스톤: '이정표', 탄생: '탄생·사망', 출생: '탄생·사망', 사망: '탄생·사망', 소식: '지구 소식', '지구소식': '지구 소식' };
const SITE_KINDS: SiteKind[] = ['거주지', '기지', '광산', '발전소', '정거장', '조선소', '공장', '우주선', '우주 거주지', '우주 엘리베이터', '다이슨 스웜'];
const WEIGHTS = ['사소', '중요', '중대', '비가역'] as const;
const LEDGER_KINDS: (keyof Ledger)[] = ['groups', 'people', 'projects', 'tech_changes', 'threads'];
const MAX_PEOPLE = 12;
const MS_PER_DAY = 86_400_000;
const ECON = ['energyProdW', 'energyUseW', 'resProdTpy', 'resUseTpy', 'indOutTpy', 'indUseTpy', 'industryT', 'drones'] as const;
/** 설비 1톤당 전력 상한(W). 다이슨 스웜(얇은 집광막)은 빼고 센다 */
const MAX_W_PER_T = 3000;
const CHOICE_ERR = /^choice 줄이 없다|^선택지 질문이나 선택안 label이 비었다|^선택안이 \d+개다/;

const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : d);
const isNum = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));
const numMap = (v: unknown): Record<string, number> => {
  const out: Record<string, number> = {};
  if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (isNum(x) && (x as number) >= 0) out[k] = x as number;
  return out;
};
const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
const fmt = (v: number) => (Math.abs(v) >= 1e6 ? v.toExponential(2) : String(Math.round(v * 100) / 100));

export function emptyLedger(): Ledger {
  return { groups: [], people: [], projects: [], tech_changes: [], threads: [] };
}

export function checkSegment(objects: Record<string, unknown>[], ctx: CheckContext, repair = false): CheckResult {
  const { rec, base, plan } = ctx;
  const errors: string[] = [];
  const warnings: string[] = [];
  const fatal: string[] = [];
  const repairs: string[] = [];
  const fix = (msg: string) => repairs.push(msg);

  const events = objects.filter((o) => o.type === 'event');
  const stateObj = objects.find((o) => o.type === 'state');
  const ledgerObj = objects.find((o) => o.type === 'ledger');
  const choiceObj = objects.find((o) => o.type === 'choice');
  const endingObj = objects.find((o) => o.type === 'ending');
  const th = thresholds(rec.world?.conditions.D ?? 0);

  // ---------------------------------------------------------------- 대장
  const ledger = applyLedger(ctx.baseLedger, ledgerObj, warnings, fix);

  // ---------------------------------------------------------------- 상태
  if (!stateObj) {
    fatal.push('state 줄이 없다');
    return { segment: null, ledger, errors, warnings, fatal, repairs };
  }
  const bodyIds = new Set([...rec.system.bodies.map((b) => b.id), STAR_BODY]);
  const featureIds = new Set(rec.system.bodies.flatMap((b) => (b.features ?? []).map((f) => `${b.id}/${f.id}`)));
  const end = toState(stateObj, base, bodyIds, errors, warnings, repair, fix);
  // 0.3.3: 거점 id 오타(로그: 'mothership'을 'mothersship'으로 써 모선이 사라지고 새 거점이 생겼다)는 원래 id로 되돌린다
  const idFix = fixSiteIdTypos(base, end, fix);

  // 0.3: 실패한 판정의 효과(퇴보 메커니즘). 성패는 코드가 아는 주사위로 정한다.
  const known0 = new Set([...base.sites.map((s) => s.id), ...end.sites.map((s) => s.id)]);
  const raw = collectEffects(events, plan.dice, th);
  for (const r of raw) {
    if (r.effect.target === '거점' && (!r.effect.site || !known0.has(r.effect.site))) {
      fix(`"${r.title}": effect 대상 거점 ${r.effect.site ?? '(없음)'}이 없어 산업 전체(${r.effect.size})로 본다`);
      r.effect = { target: '산업', size: r.effect.size };
    }
    if (r.guessed) fix(`"${r.title}": 실패한 판정에 effect가 없어 문장으로 ${r.effect.target}·${r.effect.size}로 짐작했다`);
  }
  // 0.3.1: 이번 구간에 드러나는 지연 공개 카드(숨은 결함 등)의 효과도 함께 적용한다
  const eff = [...raw.map((r) => r.effect), ...(plan.cardEffects ?? [])];
  for (const ce of plan.cardEffects ?? []) fix(`지연 공개 카드의 효과(${ce.target} ${ce.size})를 적용했다`);

  // 0.3.2: 씨앗선 착공·출항(출항 인원은 vital.departed로 넘기고 연령 계산이 인구에서 뺀다)
  applySeedState(base, end, plan.seed, plan.startDay, fix);

  const years = (plan.endDay - plan.startDay) / DAYS_PER_YEAR;
  const food = checkPopulation(ctx, end, years, eff, errors, warnings, repair, fix);
  checkIndustry(base, end, plan.endDay - plan.startDay, rec.world?.derived.initialDoublingDays ?? 70, errors, repair, fix);
  fitSitePopulation(end, warnings);

  // ---------------------------------------------------------------- 산업 성장 기준(0.2.2)·실패 효과(0.3)·전력 비율
  checkGrowth(ctx, end, eff, errors, warnings, repair, fix);
  capPowerRatio(base, end, fix);

  // 0.3.2: 없는 거점을 가리키는 흐름(로그: 'mothersship' 오타)은 화면용이라 그 흐름만 뺀다
  {
    const ids = new Set(end.sites.map((s) => s.id));
    const bad = end.flows.filter((f) => !ids.has(f.from) || !ids.has(f.to));
    if (bad.length) {
      end.flows = end.flows.filter((f) => ids.has(f.from) && ids.has(f.to));
      fix(`없는 거점을 가리키는 흐름 ${bad.map((f) => `${f.from}→${f.to}`).join(', ')}을 뺐다`);
    }
  }

  // 기록 검산(합계·소비 ≤ 생산·거점 참조 등)
  let issues: Issue[] = [];
  checkState(end, 'state', bodyIds, issues, featureIds);
  // 0.2.3a: '용도·소비 합이 생산보다 많다'는 장부 숫자만의 문제라(글과 무관) 다시 요청하지 않고 코드가 맞춘다.
  // 로그 25구간 중 5구간이 이것 때문에 다시 요청했다.
  if (!repair && issues.some((i) => i.level === 'error' && SUM_OVER.test(i.msg))) {
    capUses(end, fix);
    issues = [];
    checkState(end, 'state', bodyIds, issues, featureIds);
  }
  for (const i of issues) {
    if (i.level === 'warn') {
      warnings.push(`${i.path}: ${i.msg}`);
      continue;
    }
    if (!repair) errors.push(i.msg);
  }
  if (repair && issues.some((i) => i.level === 'error')) repairState(end, bodyIds, featureIds, fix);
  // 거점 인구의 합은 깨어 있는 인구에 맞춘다(화면용, 다시 요청하지 않는다)
  fitSitePopulation(end, warnings);

  // ---------------------------------------------------------------- 사건
  const known = new Set([...base.sites.map((s) => s.id), ...end.sites.map((s) => s.id)]);
  const peopleIds = new Set(ledger.people.map((p) => p.id));
  const evs: GameEvent[] = [];
  const effByIndex = new Map<number, RawEffect>(raw.map((r) => [r.index, r]));
  events.forEach((o, k) => {
    const label = `사건 ${k + 1}(${str(o.title) || '제목 없음'})`;
    let day = dateToDay(rec.start.arrivalDate, str(o.date));
    if (!Number.isFinite(day)) {
      if (repair) {
        day = plan.startDay;
        fix(`${label}: 날짜를 구간 시작일로`);
      } else return void errors.push(`${label}: 날짜 "${str(o.date)}"를 읽을 수 없다(YYYY-MM-DD)`);
    }
    if (day < plan.startDay - 1 || day > plan.endDay + 1) {
      // 0.3.1: 연도만 틀린 오타(로그: 2280을 2380으로)는 구간 안에 드는 연도로 고친다
      const fixedDay = fixYear(rec.start.arrivalDate, str(o.date), plan.startDay, plan.endDay);
      if (fixedDay !== null) {
        fix(`${label}: 날짜 ${str(o.date)}의 연도가 구간 밖이라 구간 안의 같은 월일로 고쳤다`);
        day = fixedDay;
      }
    }
    if (day < plan.startDay - 1 || day > plan.endDay + 1) {
      // 0.3: 구간 경계에서 두 달 안쪽으로 벗어난 날짜는 숫자만의 문제로 보고 잘라 맞춘다
      const near = day >= plan.startDay - 62 && day <= plan.endDay + 62;
      if (repair || near) {
        fix(`${label}: 날짜 ${str(o.date)}를 구간 안으로`);
      } else return void errors.push(`${label}: 날짜 ${str(o.date)}가 구간 밖이다`);
    }
    day = Math.max(plan.startDay, Math.min(plan.endDay, day));
    let kind = str(o.kind).trim() as EventKind;
    if (!EVENT_KINDS.includes(kind)) {
      if (KIND_ALIAS[kind]) kind = KIND_ALIAS[kind];
      else {
        // 0.2.3a: 글자가 깨진 종류(예: "탄생·사궁과 보건 관리")는 제목과 문장으로 짐작해 고친다(다시 요청하지 않음)
        const guess: EventKind = /출생|태어|출산|탄생|사망|노화|성인식|성년/.test(`${str(o.title)}${kind}`) ? '탄생·사망' : '사건';
        fix(`${label}: 종류 "${kind}"를 "${guess}"로`);
        kind = guess;
      }
    }
    let title = plainNumbers(str(o.title).trim());
    const text = plainNumbers(str(o.text).trim());
    // 0.3.2: 빈 사건은 다시 요청하지 않는다. 본문만 있으면 본문 앞부분을 제목으로, 본문이 없으면 그 사건만 뺀다
    if (!text) return void fix(`${label}: 본문이 없어 뺐다`);
    if (!title) {
      title = titleFromText(text);
      fix(`${label}: 제목이 비어 본문 앞부분("${title}")을 제목으로 썼다`);
    }
    const ev: GameEvent = { day, kind, title, text };
    const sites = Array.isArray(o.sites) ? o.sites.map(str).filter(Boolean).map((x) => idFix.get(x) ?? x) : [];
    // 0.3.2: 사건의 거점·인물 참조는 화면용이라 틀린 참조만 빼고 다시 요청하지 않는다
    const badSites = sites.filter((s) => !known.has(s));
    if (badSites.length) fix(`${label}: 상태에 없는 거점 ${badSites.join(', ')} 참조를 뺐다`);
    const okSites = sites.filter((s) => known.has(s));
    if (okSites.length) ev.sites = okSites;
    // 0.3.2: 인물을 id 대신 객체({id, name, role})로 쓴 경우(로그 6구간 연속) id를 꺼내고, 대장에 없으면 대장에 더한다
    const people: string[] = [];
    for (const p of Array.isArray(o.people) ? o.people : []) {
      if (p && typeof p === 'object') {
        const po = p as Record<string, unknown>;
        const id = str(po.id).trim();
        if (!id) continue;
        if (!peopleIds.has(id) && str(po.name).trim()) {
          const item = { ...po, id } as LedgerItem;
          delete (item as Record<string, unknown>).kind;
          ledger.people.push(item);
          peopleIds.add(id);
          fix(`${label}: 인물 객체 ${id}(${str(po.name)})를 대장에 더했다`);
        }
        people.push(id);
      } else if (str(p)) people.push(str(p));
    }
    const badPeople = people.filter((p) => !peopleIds.has(p));
    if (badPeople.length) fix(`${label}: 대장에 없는 인물 ${badPeople.join(', ')} 참조를 뺐다`);
    const okPeople = [...new Set(people.filter((p) => peopleIds.has(p)))];
    if (okPeople.length) ev.people = okPeople;
    // 6. 주사위(0.3: 값과 성패는 코드가 알고 있으므로 고치고 다시 요청하지 않는다)
    const r = o.roll as Record<string, unknown> | null | undefined;
    if (r && typeof r === 'object') {
      const roll = checkRoll(r, plan.dice, th, label, warnings, fix);
      if (roll) {
        const re = effByIndex.get(k);
        if (roll.result === '실패' && re) roll.effect = re.effect;
        else if (roll.result === '성공' && readEffect(r.effect)) warnings.push(`${label}: 성공한 판정의 effect는 쓰지 않는다`);
        ev.roll = roll;
      }
    }
    if (Array.isArray(o.facts)) {
      const facts: Fact[] = o.facts
        .filter((f): f is Record<string, unknown> => !!f && typeof f === 'object')
        .map((f) => ({ path: str(f.path), value: isNum(f.value) ? (f.value as number) : str(f.value) }))
        .filter((f) => f.path);
      if (facts.length) ev.facts = facts;
    }
    evs.push(ev);
  });
  if (evs.length && evs.some((e, i) => i > 0 && e.day < evs[i - 1].day)) {
    warnings.push('사건이 날짜순이 아니어서 코드가 정렬했다');
    evs.sort((a, b) => a.day - b.day);
  }
  if (!evs.length) {
    if (repair) {
      evs.push({ day: plan.endDay, kind: '추세', title: '조용한 시기', text: '기록할 만한 큰 일 없이 시간이 흘렀다.' });
      fix('사건이 없어 추세 사건 하나를 넣었다');
    } else errors.push('사건이 하나도 없다(3~12개)');
  } else if (evs.length < 3 || evs.length > 12) warnings.push(`사건 수 ${evs.length}개(권장 3~12개)`);
  ensureLaunchEvent(evs, plan.seed, fix);
  demoteRepeatedVital(evs, ctx.history, fix);

  // ---------------------------------------------------------------- 선택지·결말
  let ending: Ending | undefined;
  if (endingObj) {
    ending = { type: str(endingObj.ending) || '결말', title: str(endingObj.title) || '이야기의 끝', text: plainNumbers(str(endingObj.text)) };
    // 0.3.2: 씨앗선을 보내도 판은 계속된다. '다음 씨앗' 결말은 받지 않고 선택지를 요구한다
    if (/씨앗|성간|개척선/.test(ending.type)) {
      warnings.push(`결말 "${ending.type}"은 쓰지 않는다(씨앗선 출항 뒤에도 이야기는 이어진다)`);
      ending = undefined;
    }
  }
  let choice: Choice | undefined;
  if (!ending) {
    if (!choiceObj) {
      if (repair) {
        choice = fallbackChoice(plan.optionCount);
        fix('선택지가 없어 코드가 기본 선택지를 넣었다');
      } else errors.push('choice 줄이 없다');
    } else choice = toChoice(choiceObj, plan.optionCount, plan.optionN, errors, warnings, repair, fix);
    if (choice) {
      applySeedChoice(choice, plan.seed, str(choiceObj?.recommended), fix);
      markSeedOffer(end, plan.seed, plan.endDay);
    }
  }

  const segment: Segment = {
    index: plan.index,
    startDay: plan.startDay,
    endDay: plan.endDay,
    events: evs,
    endState: end,
    ...(choice ? { choice } : {}),
    model: '',
    ledger,
    dice: plan.dice,
    ...(food ? { food } : {}),
  };

  // ---------------------------------------------------------------- facts (8, 10)
  checkFacts(segment, ctx, errors, warnings, repair, fix);

  const choiceOnly = !repair && errors.length > 0 && errors.every((e) => CHOICE_ERR.test(e));
  return { segment, ending, ledger, errors, warnings, fatal, repairs, ...(choiceOnly ? { choiceOnly } : {}) };
}

// ================================================================ 세부

/** 0.3.1: 월일은 두고 연도만 바꿔 구간 안에 드는 날이 하나뿐이면 그날 */
function fixYear(arrival: string, date: string, startDay: number, endDay: number): number | null {
  const m = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?/.exec(date.trim());
  if (!m) return null;
  const y0 = Number(arrival.slice(0, 4)) + Math.floor(startDay / DAYS_PER_YEAR) - 1;
  const hits: { d: number; diff: number }[] = [];
  for (let y = y0; y <= y0 + Math.ceil((endDay - startDay) / DAYS_PER_YEAR) + 2; y++) {
    const d = dateToDay(arrival, `${y}-${m[2]}-${m[3] ?? '15'}`);
    // 연도 숫자 가운데 몇 자리가 다른가(오타는 보통 한 자리)
    const diff = [...String(y)].filter((ch, i) => ch !== m[1][i]).length;
    if (d >= startDay - 1 && d <= endDay + 1) hits.push({ d, diff });
  }
  const one = hits.filter((x) => x.diff === 1);
  if (one.length === 1) return one[0].d;
  return hits.length === 1 ? hits[0].d : null;
}

export function dateToDay(arrival: string, date: string): number {
  const m = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?/.exec(date.trim());
  if (!m) return NaN;
  const iso = `${m[1]}-${m[2].padStart(2, '0')}-${(m[3] ?? '15').padStart(2, '0')}`;
  return (parseDate(iso) - parseDate(arrival)) / MS_PER_DAY;
}

function toState(o: Record<string, unknown>, base: State, bodyIds: Set<string>, errors: string[], warnings: string[], repair: boolean, fix: (m: string) => void): State {
  void repair;
  const pop = (o.population ?? {}) as Record<string, unknown>;
  const vital = (o.vital ?? {}) as Record<string, unknown>;
  const population = {
    adults: Math.round(num(pop.adults, base.population.adults)),
    children: Math.round(num(pop.children, base.population.children)),
    elderly: Math.round(num(pop.elderly, base.population.elderly)),
    dormant: Math.round(num(pop.dormant, base.population.dormant)),
  };
  for (const k of Object.keys(population) as (keyof typeof population)[]) {
    if (population[k] < 0) {
      population[k] = 0;
      fix(`population.${k} 음수를 0으로`);
    }
  }
  const v = {
    birthsWomb: Math.round(num(vital.birthsWomb, base.vital.birthsWomb)),
    birthsNatural: Math.round(num(vital.birthsNatural, base.vital.birthsNatural)),
    thawed: Math.round(num(vital.thawed, base.vital.thawed)),
    deaths: Math.round(num(vital.deaths, base.vital.deaths)),
  };
  // 0.3: 누적값이 줄었거나 빠졌으면 앞 값으로(로그: thawed 120 → 100, birthsNatural 누락). 다시 요청하지 않는다
  for (const k of Object.keys(v) as (keyof typeof v)[]) {
    if (!isNum(vital[k]) && !(typeof vital[k] === 'string' && isNum(Number(vital[k])))) fix(`vital.${k}가 빠져 앞 값 ${base.vital[k]}로 채웠다`);
    // 0.3.2: 해동을 누적이 아니라 이번 구간 값으로 쓴 경우(로그: 120 → 50, 동면도 50명 줄었다)는 더해서 누적으로 고친다
    const dDormant = base.population.dormant - population.dormant;
    if (k === 'thawed' && v.thawed > 0 && v.thawed < base.vital.thawed && dDormant > 0 && Math.abs(dDormant - v.thawed) <= Math.max(2, 0.15 * v.thawed)) {
      fix(`vital.thawed ${v.thawed}는 이번 구간 해동 수로 보여(동면 ${dDormant}명 감소) 누적 ${base.vital.thawed + v.thawed}로 고쳤다`);
      v.thawed = base.vital.thawed + v.thawed;
      continue;
    }
    if (v[k] < base.vital[k]) {
      fix(`vital.${k}는 누적값인데 ${base.vital[k]}에서 ${v[k]}로 줄어 앞 값으로 되돌렸다`);
      v[k] = base.vital[k];
    }
  }
  const rawSites = Array.isArray(o.sites) ? (o.sites as Record<string, unknown>[]) : [];
  if (!rawSites.length) {
    if (repair) fix('sites가 비어 앞 구간 거점을 그대로 썼다');
    else errors.push('sites가 비었다(모든 거점을 다시 적어야 한다)');
  }
  const baseById = new Map(base.sites.map((s) => [s.id, s]));
  const sites: Site[] = (rawSites.length ? rawSites : (base.sites as unknown as Record<string, unknown>[])).map((x) => {
    const id = str(x.id);
    const prev = baseById.get(id);
    let kind = str(x.kind) as SiteKind;
    if (!SITE_KINDS.includes(kind)) {
      warnings.push(`거점 ${id}의 종류 "${kind}"를 모른다. ${prev?.kind ?? '기지'}로 둔다`);
      kind = prev?.kind ?? '기지';
    }
    // 0.3.2: 이름이 분명한 특수 구조물은 종류를 맞춘다(로그: 궤도 조선소·궤도 태양광을 '기지'·'거주지'로 씀)
    const named = kindFromName(`${str(x.name)} ${id}`, str(x.body) || prev?.body || '', x.orbital === true || prev?.orbital === true);
    if (named && named !== kind) {
      fix(`거점 ${id}(${str(x.name)})의 종류를 이름에 맞게 "${kind}"에서 "${named}"로`);
      kind = named;
    }
    const s: Site = {
      id,
      name: str(x.name) || prev?.name || id,
      body: str(x.body) || prev?.body || '',
      kind,
      population: Math.max(0, Math.round(num(x.population))),
      drones: Math.max(0, Math.round(num(x.drones))),
      energyProdW: Math.max(0, num(x.energyProdW)),
      energyUseW: Math.max(0, num(x.energyUseW)),
      resProdTpy: Math.max(0, num(x.resProdTpy)),
      resUseTpy: Math.max(0, num(x.resUseTpy)),
      indOutTpy: Math.max(0, num(x.indOutTpy)),
      indUseTpy: Math.max(0, num(x.indUseTpy)),
      industryT: Math.max(0, num(x.industryT)),
    };
    // 0.3: 식량 생산. 적지 않은 거점은 앞 값을 잇는다(선택 항목이라 약한 모델이 자주 빠뜨린다)
    const fp = isNum(x.foodProdTpy) ? Math.max(0, x.foodProdTpy as number) : prev?.foodProdTpy;
    if (fp !== undefined) s.foodProdTpy = fp;
    if (x.orbital === true || (x.orbital === undefined && prev?.orbital)) s.orbital = true;
    const feat = str(x.feature) || prev?.feature;
    if (feat) s.feature = feat;
    const note = str(x.note) || prev?.note;
    if (note) s.note = note;
    if (!prev && x.new !== true) warnings.push(`새 거점 ${id}에 new 표시가 없다`);
    return s;
  });
  const env: Record<string, BodyEnv> = structuredClone(base.environment ?? {});
  if (o.environment && typeof o.environment === 'object') {
    for (const [bid, e] of Object.entries(o.environment as Record<string, unknown>)) {
      if (!bodyIds.has(bid)) {
        fix(`environment의 없는 천체 ${bid}를 뺐다`);
        continue;
      }
      if (!e || typeof e !== 'object') continue;
      const merged: BodyEnv = { ...(env[bid] ?? {}) };
      for (const [k, val] of Object.entries(e as Record<string, unknown>)) {
        if (typeof val === 'number' || typeof val === 'string') merged[k] = val;
      }
      env[bid] = merged;
    }
  }
  const soc = (o.society ?? {}) as Record<string, unknown>;
  const clamp01 = (x: number, k: string) => {
    if (x >= 0 && x <= 1) return x;
    fix(`society.${k} ${x}를 0~1로`);
    return Math.max(0, Math.min(1, x));
  };
  const axes = soc.axes && typeof soc.axes === 'object' ? numMapSigned(soc.axes) : base.society.axes;
  const flows = (Array.isArray(o.flows) ? (o.flows as Record<string, unknown>[]) : [])
    .map((f) => ({ from: str(f.from), to: str(f.to), kind: str(f.kind) as State['flows'][number]['kind'], scale: Math.max(1, Math.min(3, Math.round(num(f.scale, 1)))) }))
    .filter((f) => ['자원', '에너지', '사람', '정보'].includes(f.kind));
  const st: State = {
    population,
    vital: v,
    drones: 0,
    energyW: 0,
    productionTpy: 0,
    industryOutTpy: 0,
    industryT: 0,
    energyUse: numMap(o.energyUse),
    resourceUse: numMap(o.resourceUse),
    industryUse: numMap(o.industryUse),
    society: {
      cohesion: clamp01(num(soc.cohesion, base.society.cohesion), 'cohesion'),
      morale: clamp01(num(soc.morale, base.society.morale), 'morale'),
      ...(axes ? { axes } : {}),
    },
    sites,
    flows,
    environment: env,
  };
  // 0.3.2: 출항 누적과 씨앗선 진행은 코드가 관리한다(AI 값은 쓰지 않는다)
  if (base.vital.departed !== undefined) st.vital.departed = base.vital.departed;
  if (base.seed) st.seed = structuredClone(base.seed);
  // 0.3: 식량 비축은 코드가 계산한다(checkPopulation). 시작 상태에 비축이 있는 판만 식량을 다룬다
  if (hasFood(base)) st.foodStockT = base.foodStockT;
  recomputeTotals(st);
  return st;
}

function numMapSigned(v: object): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, x] of Object.entries(v)) if (isNum(x)) out[k] = Math.max(-1, Math.min(1, x as number));
  return out;
}

/** 합계는 거점 값을 더해 코드가 구한다 */
export function recomputeTotals(st: State): void {
  const s = (k: 'energyProdW' | 'resProdTpy' | 'indOutTpy' | 'industryT' | 'drones') => st.sites.reduce((a, x) => a + x[k], 0);
  st.energyW = s('energyProdW');
  st.productionTpy = s('resProdTpy');
  st.industryOutTpy = s('indOutTpy');
  st.industryT = s('industryT');
  st.drones = Math.round(s('drones'));
  if (st.foodStockT !== undefined || st.sites.some((x) => typeof x.foodProdTpy === 'number')) st.foodProdTpy = sitesFood(st);
}

/**
 * 4. 인구 규칙(0.2.1): 인공자궁 출산 상한, 해동·동면, 양육 비율.
 * 성인·아동·노년의 나눔과 노화 사망은 코드가 계산해 end에 덮어쓴다(core/demography).
 * 0.3: 식량 수지(부족하면 자연 출생 감소·영양 부족 사망·사기 상한)와 인구 대상 실패 효과도 여기서 적용한다.
 * 양육 비율 초과도 숫자만의 문제라 처음부터 코드가 출생을 줄인다(로그 2회).
 */
function checkPopulation(ctx: CheckContext, end: State, years: number, eff: Effect[], errors: string[], warnings: string[], repair: boolean, fix: (m: string) => void): SegmentFood | undefined {
  const { rec, base, plan } = ctx;
  void errors;
  void repair;
  const p = end.population;
  const wombs = rec.world?.ship.wombs ?? 40;
  const wombCap = Math.ceil((wombs * years) / 0.75 * 1.05) + 1;
  const dWomb = end.vital.birthsWomb - base.vital.birthsWomb;
  if (dWomb > wombCap) {
    // 0.2.3a: 상한은 물리 한계(인공자궁 대수 × 기간)라 숫자만 줄이고 다시 요청하지 않는다(로그 3회)
    end.vital.birthsWomb -= dWomb - wombCap;
    fix(`인공자궁 출산 ${dWomb}명을 상한 ${wombCap}명(인공자궁 ${wombs}대 × ${years.toFixed(2)}년 ÷ 0.75)으로 줄였다`);
  }
  // 해동과 동면: 동면 감소 = 해동 + 동면 중 사망
  const dThaw = end.vital.thawed - base.vital.thawed;
  if (dThaw > base.population.dormant) {
    end.vital.thawed = base.vital.thawed + base.population.dormant;
    fix(`해동 ${dThaw}명을 남은 동면 인원 ${base.population.dormant}명으로 줄였다`);
  }
  const left = base.population.dormant - Math.min(base.population.dormant, end.vital.thawed - base.vital.thawed);
  const aiDeaths = end.vital.deaths - base.vital.deaths;
  if (p.dormant > left) {
    warnings.push(`동면 ${p.dormant}명이 해동 뒤 남은 ${left}명보다 많아 ${left}명으로 맞췄다`);
    p.dormant = left;
  } else if (left - p.dormant > aiDeaths) {
    warnings.push(`동면이 해동보다 ${left - p.dormant}명 더 줄었는데 사망은 ${aiDeaths}명이라 동면을 ${left - aiDeaths}명으로 맞췄다`);
    p.dormant = left - aiDeaths;
  }

  // 0.3: 식량 수지(먼저 AI가 적은 출생·해동·사망으로 구간 끝 인구를 어림한다)
  const fp = foodParams(rec);
  const foodOn = hasFood(base);
  const awake0 = awakeOf(base);
  const prod0 = base.foodProdTpy ?? sitesFood(base);
  let prod1 = sitesFood(end);
  const lossFrac = foodLossFrac(eff);
  let est: FoodStep | null = null;
  if (foodOn) {
    const births = end.vital.birthsWomb + end.vital.birthsNatural - base.vital.birthsWomb - base.vital.birthsNatural;
    const departed = (end.vital.departed ?? 0) - (base.vital.departed ?? 0);
    const awake1 = Math.max(0, awake0 + births + (end.vital.thawed - base.vital.thawed) - aiDeaths - departed);
    est = foodStep(fp, awake0, awake1, prod0, prod1, base.foodStockT ?? 0, years, lossFrac);
  }
  const short = est?.shortage ?? 0;

  // 0.2.2: 자연 출생은 가임 여성 수에서 구한 기준의 0.5~1.5배 안으로 맞춘다(다시 요청하지 않는다)
  // 0.3: 식량이 모자라면 기준이 (1 − 부족률)배로 준다. 맞춘 것은 경고가 아니라 코드 보정으로 남긴다.
  const ref = (plan.demo ?? previewSegment(rec, plan.index, plan.startDay, plan.endDay)).naturalBirths;
  const refEff = ref * (1 - short);
  let raised = 0;
  if (ref >= 2) {
    const dNat = end.vital.birthsNatural - base.vital.birthsNatural;
    const lo = Math.floor(refEff * 0.5);
    const hi = Math.ceil(refEff * 1.5);
    const why = short > 0 ? `식량 부족 ${Math.round(short * 100)}%로 줄어든 기준(약 ${Math.round(refEff)}명)` : `기준(약 ${ref}명)`;
    if (dNat < lo) {
      raised = lo - dNat;
      end.vital.birthsNatural += raised;
      fix(`자연 출생 ${dNat}명이 ${why}의 절반보다 적어 ${lo}명으로 맞췄다`);
    } else if (dNat > hi) {
      end.vital.birthsNatural -= dNat - hi;
      fix(`자연 출생 ${dNat}명이 ${why}의 1.5배보다 많아 ${hi}명으로 맞췄다`);
    }
  }

  // 0.3: 영양 부족 사망(코드). vital.deaths에 더하고 deathsFamine에 따로 남긴다
  let famine = 0;
  if (foodOn) {
    famine = Math.min(awake0, Math.round(est!.famineDeaths));
    if (famine > 0) {
      end.vital.deaths += famine;
      fix(`식량 부족 ${Math.round(short * 100)}%로 영양 부족 사망 ${famine}명을 더했다`);
    }
    end.vital.deathsFamine = (base.vital.deathsFamine ?? 0) + famine;
  }

  // 0.3: 인구 대상 실패 효과는 사고·질병 사망이 크기별 비율 이상이어야 한다
  const ps = biggest(eff, '인구');
  if (ps) {
    const minD = Math.ceil(awake0 * POP_LOSS[ps][0]);
    const other = end.vital.deaths - base.vital.deaths - famine;
    if (other < minD) {
      end.vital.deaths += minD - other;
      fix(`실패한 판정의 인구 손실(${ps})에 맞게 이번 구간 사망을 ${other}명에서 ${minD}명으로 늘렸다`);
    }
  }

  // 연령 계산
  const written = { ...p };
  let demo = applySegmentDemography(rec, plan.index, base, end, plan.startDay, plan.endDay);
  // 코드가 올린 자연 출생 때문에 양육 비율을 넘으면 그만큼 되돌린다
  const capOf = () => (rec.world?.derived.childRatioCap ?? 2) * (p.adults + p.elderly);
  if (raised > 0 && p.children > capOf() + 0.5) {
    const back = Math.min(raised, Math.ceil(p.children - capOf()));
    end.vital.deaths -= demo.agingDeaths;
    end.vital.birthsNatural -= back;
    demo = applySegmentDemography(rec, plan.index, base, end, plan.startDay, plan.endDay);
  }
  const awakeWritten = written.adults + written.children + written.elderly;
  const awake = p.adults + p.children + p.elderly;
  // 0.3: 코드 계산 인구로 바꾼 값을 로그에 남긴다(로그 구간 9의 아동 출렁임은 값이 없어 원인을 확인하지 못했다)
  if (['adults', 'children', 'elderly'].some((k) => Math.abs(written[k as 'adults'] - p[k as 'adults']) > Math.max(5, p[k as 'adults'] * 0.05))) {
    fix(`인구 나눔을 코드 계산으로: 성인 ${written.adults}→${p.adults}, 아동 ${written.children}→${p.children}, 노년 ${written.elderly}→${p.elderly}(깨어 있는 ${awakeWritten}→${awake})`);
  }
  // 아동 감소가 성인식·사망으로 설명되는지 본다(코드 계산이라 오류가 아니라 진단 경고)
  const dropC = base.population.children - p.children;
  const births = end.vital.birthsWomb + end.vital.birthsNatural - base.vital.birthsWomb - base.vital.birthsNatural;
  if (dropC > 0 && dropC > demo.preview.toAdult + (end.vital.deaths - base.vital.deaths) + 5 - births) {
    warnings.push(`아동이 ${base.population.children}→${p.children}명으로 줄었는데 성인식 약 ${demo.preview.toAdult}명·사망으로 설명되지 않는다`);
  }
  // 양육 비율: 아동은 (성인 + 노년) × 2를 넘지 못한다. 0.3: 처음부터 코드가 출생을 줄인다(자연 출생 먼저)
  const ratio = rec.world?.derived.childRatioCap ?? 2;
  const cap = ratio * (p.adults + p.elderly);
  if (p.children > cap + 0.5) {
    const over = Math.min(births, Math.ceil(p.children - cap));
    if (over > 0) {
      end.vital.deaths -= demo.agingDeaths; // 노화 사망을 되돌리고 다시 계산한다
      const fromNat = Math.min(over, end.vital.birthsNatural - base.vital.birthsNatural);
      end.vital.birthsNatural -= fromNat;
      end.vital.birthsWomb -= over - fromNat;
      demo = applySegmentDemography(rec, plan.index, base, end, plan.startDay, plan.endDay);
      fix(`양육 비율 상한((성인 + 노년) × ${ratio})에 맞게 이번 구간 출생을 ${over}명 줄였다`);
      if (over > Math.max(10, births * 0.2)) warnings.push(`출생을 ${births}명에서 ${births - over}명으로 크게 줄여 사건 문장의 출생 수와 어긋날 수 있다`);
    }
  }

  if (!foodOn) return undefined;
  // 0.3.1: 식량 시설은 수요의 2배까지만 센다(로그: AI가 수요의 5~8배를 써서 식량이 한 번도 문제가 되지 않았다).
  // 넘치는 시설은 일손과 전력만 쓴다. 이미 있던 생산보다 줄이지는 않는다.
  const capFood = Math.max(prod0, FOOD_CAP_RATIO * awakeOf(end) * fp.perCapitaTpy);
  if (prod1 > capFood * 1.01) {
    const f = capFood / prod1;
    for (const x of end.sites) if (x.foodProdTpy) x.foodProdTpy = Math.round(x.foodProdTpy * f * 10) / 10;
    fix(`식량 생산 ${fmt(prod1)} t/년이 수요의 ${FOOD_CAP_RATIO}배를 넘어 ${fmt(capFood)} t/년으로 줄였다`);
    prod1 = sitesFood(end);
  }
  // 0.3: 연령 계산이 끝난 인구로 식량 수지를 다시 계산해 비축을 정한다
  const fin = foodStep(fp, awake0, awakeOf(end), prod0, prod1, base.foodStockT ?? 0, years, lossFrac);
  end.foodStockT = Math.round(fin.stock1 * 10) / 10;
  end.foodProdTpy = prod1;
  if (fin.lostT > 0) fix(`실패한 판정의 식량 손실로 수확 ${Math.round(fin.lostT)} t(${Math.round(lossFrac * 100)}%)을 잃었다`);
  // 부족이 이어지면 사기가 떨어진다: 사기 상한 = 시작 사기 − 0.3 × 부족률
  if (short > 0) {
    const maxMorale = Math.max(0, base.society.morale - 0.3 * short);
    if (end.society.morale > maxMorale + 1e-9) {
      fix(`식량 부족 ${Math.round(short * 100)}%로 사기를 ${end.society.morale.toFixed(2)}에서 ${maxMorale.toFixed(2)}로 낮췄다`);
      end.society.morale = Math.round(maxMorale * 100) / 100;
    }
  }
  const demand1 = awakeOf(end) * fp.perCapitaTpy;
  void demand1;
  return { demandTpy: round2(fin.demandAvg), prodTpy: round2(fin.prodAvg), shortage: Math.round(short * 1000) / 1000, famineDeaths: famine, lostT: Math.round(fin.lostT) };
}

/** 0.3.1: 식량 생산은 구간 끝 수요의 이 배수까지만 센다 */
export const FOOD_CAP_RATIO = 2;

const round2 = (v: number) => (Math.abs(v) >= 100 ? Math.round(v) : Math.round(v * 100) / 100);

/** 5. 산업 배가 시간 하한(70일) */
function checkIndustry(base: State, end: State, days: number, minDoubling: number, errors: string[], repair: boolean, fix: (m: string) => void): void {
  if (base.industryT <= 0) return;
  const maxRatio = Math.pow(2, days / minDoubling) * 1.05;
  const ratio = end.industryT / base.industryT;
  if (ratio > maxRatio) {
    if (repair) {
      const f = (base.industryT * maxRatio) / end.industryT;
      for (const s of end.sites) s.industryT *= f;
      recomputeTotals(end);
      fix(`산업 설비 증가를 배가 시간 ${minDoubling}일 상한으로 줄였다`);
    } else errors.push(`산업 설비가 ${ratio.toExponential(2)}배로 늘었다. ${days.toFixed(0)}일 동안 배가 시간 ${minDoubling}일 하한으로는 최대 ${maxRatio.toExponential(2)}배다`);
  }
}

/**
 * 0.2.2: 산업 성장 기준. 0.3: 실패한 판정의 효과(퇴보 메커니즘)를 함께 적용한다.
 *   - 산업 효과가 없으면 설비는 기대의 가장 느린 값(minRatio) 아래로 늘 수 없다. 느리면 코드가 그 값까지 키운다
 *     (0.2.4까지는 규칙 위반으로 다시 요청했지만, 약한 모델은 다시 요청해도 따르지 못했다. 로그 4회).
 *   - 산업 효과가 있으면 끝 값을 [가장 느린 기대 × (1 − 최대 손실), 가장 빠른 기대 × (1 − 최소 손실)] 안으로 맞춘다.
 *   - 거점 효과는 그 거점의 설비·전력에 같은 범위를 적용하고, 전체 하한을 그 거점 몫만큼 내린다.
 *   - 전력 효과가 없으면 전력은 직전의 절반 아래로 줄지 않는다(0.2.4의 자릿수 실수 방지).
 * 한 천체 지표 거점의 전력 합이 폐열 상한을 넘는 것은 글(거점 배치)과 이어지므로 규칙 위반으로 다시 요청한다.
 */
function scaleSites(sites: Site[], keys: readonly (typeof ECON)[number][], f: number): void {
  for (const x of sites) {
    for (const k of keys) x[k] *= f;
    x.drones = Math.round(x.drones);
  }
}

function checkGrowth(ctx: CheckContext, end: State, eff: Effect[], errors: string[], warnings: string[], repair: boolean, fix: (m: string) => void): void {
  const { rec, base, plan } = ctx;
  /** 코드가 하한까지 키운 배율(지표 전력의 폐열 상한 판단에 쓴다) */
  let raisedBy = 1;
  if (base.industryT > 0) {
    const g = plan.growth ?? growthRef(rec, base, plan.startDay, plan.endDay);
    const L = g.minRatio;
    const H = g.industryT[1] / Math.max(1, base.industryT);
    const E_KEYS = ['energyProdW', 'energyUseW'] as const;
    const scaleAll = (f: number) => {
      scaleSites(end.sites, ECON, f);
      for (const m of [end.energyUse, end.resourceUse, end.industryUse]) for (const k of Object.keys(m)) m[k] *= f;
      recomputeTotals(end);
    };
    const scaleEnergy = (f: number) => {
      scaleSites(end.sites, E_KEYS, f);
      for (const k of Object.keys(end.energyUse)) end.energyUse[k] *= f;
      recomputeTotals(end);
    };
    // 산업
    const iSize = biggest(eff, '산업');
    let floorI = iSize ? L * (1 - LOSS[iSize][1]) : L;
    const ceilI = iSize ? H * (1 - LOSS[iSize][0]) : Infinity;
    const siteEff = eff.filter((e) => e.target === '거점' && e.site);
    for (const e of siteEff) {
      const bs = base.sites.find((x) => x.id === e.site);
      const w = bs ? bs.industryT / base.industryT : 0;
      floorI *= 1 - w * LOSS[e.size][1];
    }
    const ratio = end.industryT / base.industryT;
    if (ratio < floorI) {
      raisedBy = floorI / Math.max(ratio, 1e-12);
      scaleAll(raisedBy);
      const dbl = ratio > 1 ? `배가 시간 약 ${Math.round(((plan.endDay - plan.startDay) * Math.LN2) / Math.log(ratio))}일` : '늘지 않음';
      fix(iSize || siteEff.length
        ? `산업 설비 ${ratio.toFixed(2)}배를 실패 효과(${iSize ?? '거점'})의 최대 손실을 반영한 하한 ${floorI.toFixed(2)}배로 키웠다`
        : `산업 설비가 ${ratio.toFixed(2)}배(${dbl})로 '${g.phase}' 기준의 가장 느린 값보다 느려 ${floorI.toFixed(2)}배로 키웠다(산업·전력 effect가 있는 실패 판정만 성장을 늦춘다)`);
    } else if (ratio > ceilI) {
      scaleAll(ceilI / ratio);
      fix(`산업 설비 ${ratio.toFixed(2)}배를 실패 효과(산업 ${iSize})의 최소 손실 ${Math.round(LOSS[iSize!][0] * 100)}%가 드러나도록 ${ceilI.toFixed(2)}배로 줄였다`);
    }
    // 거점: 그 거점의 설비·전력 상한
    for (const e of siteEff) {
      const bs = base.sites.find((x) => x.id === e.site);
      const es = end.sites.find((x) => x.id === e.site);
      if (!bs || !es || bs.industryT <= 0) continue;
      const cap = bs.industryT * H * (1 - LOSS[e.size][0]);
      if (es.industryT > cap) {
        const f = cap / es.industryT;
        scaleSites([es], ECON, f);
        recomputeTotals(end);
        fix(`거점 ${es.id}의 설비를 실패 효과(${e.size}) 손실이 드러나도록 ${f.toFixed(2)}배로 줄였다`);
      }
    }
    // 전력
    const eSize = biggest(eff, '전력');
    if (base.energyW > 0) {
      const eRatio = end.energyW / base.energyW;
      const floorE = eSize ? L * (1 - LOSS[eSize][1]) : 0.5;
      const ceilE = eSize ? H * (1 - LOSS[eSize][0]) : Infinity;
      if (eRatio < floorE) {
        raisedBy = Math.max(raisedBy, floorE / Math.max(eRatio, 1e-12));
        scaleEnergy(floorE / Math.max(eRatio, 1e-12));
        fix(eSize
          ? `전력 ${eRatio.toFixed(2)}배를 실패 효과(전력 ${eSize})의 하한 ${floorE.toFixed(2)}배로 키웠다`
          : `전력 실패 효과 없이 직전의 ${eRatio.toFixed(2)}배로 줄어(자릿수 실수일 수 있다) 직전의 절반으로 되돌렸다`);
      } else if (eRatio > ceilE) {
        scaleEnergy(ceilE / eRatio);
        fix(`전력 ${eRatio.toFixed(2)}배를 실패 효과(전력 ${eSize})의 손실이 드러나도록 ${ceilE.toFixed(2)}배로 줄였다`);
      }
    }
  }
  // 한 천체 지표 거점의 전력 합은 폐열 상한을 넘지 못한다
  for (const [body, cap] of heatCaps(rec)) {
    const surf = end.sites.filter((x) => x.body === body && !x.orbital);
    let e = surf.reduce((a, x) => a + x.energyProdW, 0);
    // 코드가 하한까지 키운 탓에 넘었다면(AI가 쓴 값은 넘지 않았다) 코드가 지표 전력을 상한 안으로 되돌린다
    if (e > cap * 1.05 && raisedBy > 1 && e / raisedBy <= cap * 1.05) {
      const f = (cap * 0.98) / e;
      scaleSites(surf, ['energyProdW', 'energyUseW'], f);
      recomputeTotals(end);
      fix(`하한까지 키운 탓에 ${body} 지표 전력이 폐열 상한을 넘어 지표 거점 전력을 ${f.toFixed(2)}배로 줄였다`);
      e = surf.reduce((a, x) => a + x.energyProdW, 0);
    }
    if (e > cap * 1.05) {
      const msg = `${body} 지표 거점의 전력 합 ${e.toExponential(2)} W가 폐열 상한 ${cap.toExponential(2)} W를 넘는다. 늘어난 산업은 궤도(orbital) 거점이나 다른 천체 거점에 둔다`;
      if (repair) warnings.push(msg);
      else errors.push(msg);
    }
  }
}

/**
 * 0.3: 설비 1톤당 전력이 3 kW를 넘으면 전력을 상한으로 줄인다(로그: 구간 9에서 전력만 240배, 9.7 kW/t).
 * 다이슨 스웜은 얇은 집광막이라 빼고 센다. 직전 전력의 절반 아래로는 줄이지 않는다.
 */
function capPowerRatio(base: State, end: State, fix: (m: string) => void): void {
  const ss = end.sites.filter((x) => x.kind !== '다이슨 스웜');
  const it = ss.reduce((a, x) => a + x.industryT, 0);
  const e = ss.reduce((a, x) => a + x.energyProdW, 0);
  if (it <= 0 || e <= 0) return;
  const e0 = base.sites.filter((x) => x.kind !== '다이슨 스웜').reduce((a, x) => a + x.energyProdW, 0);
  const max = Math.max(it * MAX_W_PER_T, e0 * 0.5);
  if (e <= max * 1.02) return;
  const f = max / e;
  const total0 = end.energyW;
  for (const x of ss) {
    x.energyProdW *= f;
    x.energyUseW *= f;
  }
  recomputeTotals(end);
  const g = end.energyW / Math.max(total0, 1e-12);
  for (const k of Object.keys(end.energyUse)) end.energyUse[k] *= g;
  fix(`전력이 설비 1톤당 ${(e / it / 1000).toFixed(1)} kW라 ${MAX_W_PER_T / 1000} kW 상한에 맞게 ${f.toFixed(2)}배로 줄였다`);
}

/** repair 모드: 소비가 생산을 넘거나 없는 천체·흐름을 가리키는 것을 고친다 */
const SUM_OVER = /합이 생산\(.*\)보다 많다|합이 생산보다 많다/;

function repairState(st: State, bodyIds: Set<string>, featureIds: Set<string>, fix: (m: string) => void): void {
  const before = st.sites.length;
  st.sites = st.sites.filter((s, i, arr) => bodyIds.has(s.body) && arr.findIndex((x) => x.id === s.id) === i);
  if (st.sites.length !== before) fix('없는 천체에 있거나 id가 겹치는 거점을 뺐다');
  for (const s of st.sites) if (s.feature && !featureIds.has(`${s.body}/${s.feature}`)) delete s.feature;
  const ids = new Set(st.sites.map((s) => s.id));
  st.flows = st.flows.filter((f) => ids.has(f.from) && ids.has(f.to));
  capUses(st, fix);
}

/** 거점·용도별 소비 합을 생산 이하로 줄인다 */
function capUses(st: State, fix: (m: string) => void): void {
  recomputeTotals(st);
  const capSites = (use: 'energyUseW' | 'resUseTpy' | 'indUseTpy', prod: number, name: string) => {
    const u = st.sites.reduce((a, x) => a + x[use], 0);
    if (u > prod && u > 0) {
      const f = (prod * 0.99) / u;
      for (const x of st.sites) x[use] *= f;
      fix(`거점 ${name} 소비 합을 생산 이하로 줄였다`);
    }
  };
  capSites('energyUseW', st.energyW, '에너지');
  capSites('resUseTpy', st.productionTpy, '자원');
  capSites('indUseTpy', st.industryOutTpy, '산업');
  const capMap = (m: Record<string, number>, prod: number, name: string) => {
    const u = sum(m);
    if (u > prod && u > 0) {
      const f = (prod * 0.99) / u;
      for (const k of Object.keys(m)) m[k] *= f;
      fix(`용도별 ${name} 소비 합을 생산 이하로 줄였다`);
    }
  };
  capMap(st.energyUse, st.energyW, '에너지');
  capMap(st.resourceUse, st.productionTpy, '자원');
  capMap(st.industryUse, st.industryOutTpy, '산업');
}

function fitSitePopulation(st: State, warnings: string[]): void {
  const awake = st.population.adults + st.population.children + st.population.elderly;
  const sitePop = st.sites.reduce((a, x) => a + x.population, 0);
  if (sitePop === awake || !st.sites.length) return;
  if (sitePop > 0) {
    const f = awake / sitePop;
    let acc = 0;
    st.sites.forEach((s) => {
      s.population = Math.round(s.population * f);
      acc += s.population;
    });
    // 반올림 차이는 가장 큰 거점에
    const big = st.sites.reduce((a, b) => (b.population > a.population ? b : a), st.sites[0]);
    big.population += awake - acc;
  } else {
    const home = st.sites.find((s) => s.kind === '거주지') ?? st.sites[0];
    home.population = awake;
  }
  void warnings; // 거점 인구는 코드가 계산한 인구에 맞추므로 경고하지 않는다
}

/**
 * 6. 주사위. 0.3: 값과 성패는 코드가 알고 있으므로 AI가 잘못 옮겨도 다시 요청하지 않고 코드 값으로 덮어쓴다.
 * 성패를 반대로 적었으면 문장과 어긋날 수 있어 경고도 남긴다(로그: R값 0.81을 거의확실 0.95의 실패로 적음).
 */
function checkRoll(r: Record<string, unknown>, dice: number[], th: Record<Category, number>, label: string, warnings: string[], fix: (m: string) => void): GameEvent['roll'] | null {
  let category = str(r.category).trim() as Category;
  if (!CATEGORIES.includes(category)) {
    fix(`${label}: 판정 범주 "${category}"를 "반반"으로`);
    category = '반반';
  }
  const m = /^R(\d+)$/.exec(str(r.die).trim());
  const value = num(r.value, NaN);
  let die = m ? Number(m[1]) : NaN;
  if (!(die >= 1 && die <= dice.length)) {
    // 주사위 번호가 없으면 값으로 찾는다
    const idx = dice.findIndex((d) => Math.abs(d - value) < 0.006);
    die = idx >= 0 ? idx + 1 : 1;
    fix(`${label}: 주사위 번호 "${str(r.die)}"를 R${die}로`);
  }
  const v = dice[die - 1];
  // 0.3.2: 프롬프트가 주사위 값을 주지 않으므로 value는 비어 있는 게 정상이다(코드가 채운다)
  if (Number.isFinite(value) && !(Math.abs(v - value) < 0.006)) fix(`${label}: R${die} 값 ${Number.isFinite(value) ? value : '없음'}을 코드 값 ${v.toFixed(2)}로`);
  const should: '성공' | '실패' = v < th[category] ? '성공' : '실패';
  const said = str(r.result);
  if (said !== should) {
    fix(`${label}: ${category}(기준 ${th[category]})에 주사위 ${v.toFixed(2)}이면 "${should}"라 "${said}"를 고쳤다`);
    warnings.push(`${label}: 판정 결과를 "${said}"로 적었는데 코드 판정은 "${should}"다. 문장과 어긋날 수 있다`);
  }
  return { category, value: v, result: should, die: `R${die}` };
}

/**
 * 0.3: 탄생·사망 사건이 앞 두 구간과 같은 제목이면 '추세'로 낮춘다
 * (로그: '인공자궁 출생과 노화 사망' 20건 중 11번. 이벤트 바에서 새 사건처럼 깜빡이지 않게 한다).
 */
function demoteRepeatedVital(evs: GameEvent[], history: Segment[], fix: (m: string) => void): void {
  const norm = (t: string) => t.replace(/[\d,.\s·~()]/g, '');
  const prev = new Set(history.slice(-2).flatMap((sg) => sg.events.filter((e) => e.kind === '탄생·사망' || e.kind === '추세').map((e) => norm(e.title))));
  for (const e of evs) {
    if (e.kind === '탄생·사망' && prev.has(norm(e.title))) {
      e.kind = '추세';
      fix(`"${e.title}": 앞 구간과 같은 제목의 탄생·사망 사건이라 '추세'로 낮췄다`);
    }
  }
}

function toChoice(o: Record<string, unknown>, optionCount: '2' | '2-3', want: 2 | 3 | undefined, errors: string[], warnings: string[], repair: boolean, fix: (m: string) => void): Choice | undefined {
  const question = plainNumbers(str(o.question).trim());
  let weight = str(o.weight) as Choice['weight'] | '사소' | '비가역';
  if (!WEIGHTS.includes(weight as (typeof WEIGHTS)[number])) {
    warnings.push(`선택지 무게 "${weight}"를 몰라 "중요"로 둔다`);
    weight = '중요';
  }
  let options: ChoiceOption[] = (Array.isArray(o.options) ? (o.options as Record<string, unknown>[]) : [])
    .filter((x) => x && typeof x === 'object')
    .map((x) => ({
      id: str(x.id),
      label: plainNumbers(str(x.label).trim()),
      hint: plainNumbers(str(x.hint).trim()),
      p: num(x.p, NaN),
      ...(x.axes && typeof x.axes === 'object' ? { axes: numMap2(x.axes) } : {}),
    }));
  if (!question || options.some((x) => !x.label)) {
    if (!repair) {
      errors.push('선택지 질문이나 선택안 label이 비었다');
      return undefined;
    }
    options = options.filter((x) => x.label);
    fix('비어 있는 선택안을 뺐다');
  }
  const allowed = optionCount === '2' ? [2] : [2, 3];
  const maxN = optionCount === '2' ? 2 : 3;
  if (options.length > maxN) {
    // 0.3: 많이 쓴 것은 코드가 줄인다(다시 요청하지 않는다)
    fix(`선택안 ${options.length}개를 ${maxN}개로 줄였다`);
    options = options.slice(0, maxN);
  }
  if (!allowed.includes(options.length)) {
    if (!repair) errors.push(`선택안이 ${options.length}개다(${optionCount === '2' ? '정확히 2개' : '2~3개'}여야 한다)`);
    else {
      const max = optionCount === '2' ? 2 : 3;
      if (options.length > max) options = options.slice(0, max);
      while (options.length < 2) options.push({ id: '', label: '지금 하던 방식을 유지한다', hint: '큰 변화 없이 다음 몇 해를 보낸다', p: 0.3 });
      fix(`선택안 수를 ${options.length}개로 맞췄다`);
    }
  }
  // 0.2.3: 이번 구간에 코드가 정한 선택안 수. 많이 쓰면 줄이고, 적으면 새로 만들 수 없으니 경고만 남긴다.
  if (want && optionCount !== '2' && options.length !== want && options.length >= 2) {
    if (options.length > want) {
      options = options.slice(0, want);
      fix(`선택안 수를 지시한 ${want}개로 줄였다`);
    } else warnings.push(`선택안을 ${want}개로 지시했는데 ${options.length}개를 썼다`);
  }
  if (!question && repair) fix('질문이 비어 기본 질문을 넣었다');
  // id는 A, B, C로 다시 붙인다. 첫 번째가 AI 추천안이다.
  const ids = ['A', 'B', 'C'];
  options.forEach((x, i) => (x.id = ids[i]));
  // p: 없거나 합이 1이 아니면 코드가 맞춘다
  const ps = options.map((x) => x.p ?? NaN);
  if (ps.some((p) => !(p >= 0))) {
    warnings.push('선택안 p가 없거나 잘못되어 코드가 정했다');
    const def = options.length === 2 ? [0.6, 0.4] : [0.5, 0.3, 0.2];
    options.forEach((x, i) => (x.p = def[i]));
  } else {
    const tot = ps.reduce((a, b) => a + b, 0);
    if (tot <= 0) options.forEach((x) => (x.p = 1 / options.length));
    else if (Math.abs(tot - 1) > 0.01) {
      warnings.push(`선택안 p의 합이 ${tot.toFixed(2)}라 1로 맞췄다`);
      options.forEach((x) => (x.p = (x.p as number) / tot));
    }
  }
  if (options.length && options.slice(1).some((x) => (x.p ?? 0) > (options[0].p ?? 0) + 1e-9)) warnings.push('추천안 A의 p가 가장 크지 않다');
  return {
    question: question || '앞으로 몇 해의 우선순위를 어떻게 둘 것인가?',
    weight: weight as Choice['weight'],
    options,
    chosen: '',
    auto: false,
    recommended: 'A',
  };
}

function numMap2(v: object): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, x] of Object.entries(v)) if (isNum(x)) out[k] = x as number;
  return out;
}

export function fallbackChoice(optionCount: '2' | '2-3'): Choice {
  const options: ChoiceOption[] = [
    { id: 'A', label: '지금 하던 방식을 이어 간다', hint: '익숙한 길이라 안정적이지만 새 기회를 놓칠 수 있다', p: 0.6 },
    { id: 'B', label: '속도를 늦추고 정비와 비축에 힘쓴다', hint: '위기에 강해지지만 성장이 더뎌진다', p: 0.4 },
  ];
  void optionCount;
  return { question: '앞으로 몇 해의 우선순위를 어떻게 둘 것인가?', weight: '중요', options, chosen: '', auto: false, recommended: 'A' };
}

/** 편집 거리(짧은 id 비교용) */
function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)] as number[]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length];
}

/**
 * 0.3.3: 앞 구간에 있던 거점이 사라지고 id가 한두 글자만 다른 새 거점이 생겼으면(같은 이름이거나 같은 천체) 오타로 보고
 * 원래 id로 되돌린다. 흐름의 id도 함께 고친다. 바꾼 id 표(오타 → 원래)를 돌려준다(사건의 거점 참조에 쓴다).
 */
export function fixSiteIdTypos(base: State, end: State, fix: (m: string) => void): Map<string, string> {
  const map = new Map<string, string>();
  const endIds = new Set(end.sites.map((x) => x.id));
  const missing = base.sites.filter((x) => !endIds.has(x.id));
  if (!missing.length) return map;
  const baseIds = new Set(base.sites.map((x) => x.id));
  for (const st of end.sites) {
    if (baseIds.has(st.id)) continue;
    const hit = missing.find((m) => !map.has(st.id) && ![...map.values()].includes(m.id) && editDistance(m.id, st.id) <= Math.max(1, Math.min(2, Math.floor(m.id.length / 4))) && (m.name === st.name || m.body === st.body));
    if (!hit) continue;
    map.set(st.id, hit.id);
    fix(`거점 id "${st.id}"는 앞 구간의 "${hit.id}"(${hit.name})를 잘못 쓴 것으로 보고 되돌렸다`);
    st.id = hit.id;
  }
  if (map.size) for (const f of end.flows) {
    f.from = map.get(f.from) ?? f.from;
    f.to = map.get(f.to) ?? f.to;
  }
  return map;
}

/** 0.3.2: 이름으로 알 수 있는 특수 구조물의 종류. 모르면 null(AI가 쓴 종류를 그대로 쓴다) */
export function kindFromName(name: string, body: string, orbital: boolean): SiteKind | null {
  const n = name.toLowerCase();
  if (/엘리베이터|elevator|궤도\s*승강/.test(n)) return '우주 엘리베이터';
  if (/스웜|swarm|다이슨|dyson/.test(n) || (body === STAR_BODY && /집광|태양광|광포집|솔라/.test(n))) return '다이슨 스웜';
  if (/조선소|shipyard|도크/.test(n)) return '조선소';
  if (orbital && /거주\s*링|회전\s*거주|오닐|실린더|토러스|habitat/.test(n)) return '우주 거주지';
  return null;
}

/** 0.3.2: kind가 없거나 틀린 대장 항목의 종류를 필드 모양으로 짐작한다 */
function guessLedgerKind(o: Record<string, unknown>): keyof Ledger | null {
  const id = str(o.id);
  const k = str(o.kind);
  if (/인물|person|people/.test(k) || /^p-/.test(id) || (o.name && o.role)) return 'people';
  if (/집단|group/.test(k) || /^g-/.test(id) || o.stance || o.relations) return 'groups';
  if (/프로젝트|project/.test(k) || /^pj-/.test(id) || o.goal || o.progress !== undefined) return 'projects';
  if (/기술|tech/.test(k) || o.tech) return 'tech_changes';
  if (/실|thread/.test(k) || /^t-/.test(id) || o.reveal) return 'threads';
  return null;
}

/** 0.3.2: 제목이 빈 사건에 본문 첫 마디로 제목을 만든다 */
export function titleFromText(text: string): string {
  const first = text.split(/[.!?。,]/)[0].trim();
  const t = first.length >= 4 ? first : text;
  return t.length > 18 ? `${t.slice(0, 17)}…` : t;
}

/** 대장 적용: add/update/remove */
function applyLedger(base: Ledger, o: Record<string, unknown> | undefined, warnings: string[], fix: (m: string) => void): Ledger {
  const led: Ledger = structuredClone(base);
  if (!o) {
    warnings.push('ledger 줄이 없다(대장 변경 없음으로 본다)');
    return led;
  }
  const all = () => LEDGER_KINDS.flatMap((k) => led[k]);
  for (const raw of Array.isArray(o.add) ? (o.add as Record<string, unknown>[]) : []) {
    if (!raw || typeof raw !== 'object') continue;
    let kind = str(raw.kind) as keyof Ledger;
    const id = str(raw.id);
    // 0.3.2: 종류가 틀리면 항목의 모양으로 짐작하고, 짐작이 안 되면 그 항목만 뺀다(다시 요청하지 않는다)
    if (id && !LEDGER_KINDS.includes(kind)) {
      const guess = guessLedgerKind(raw);
      if (guess) {
        fix(`대장 항목 ${id}의 종류 "${str(raw.kind)}"를 ${guess}로 짐작했다`);
        kind = guess;
      }
    }
    if (!LEDGER_KINDS.includes(kind) || !id) {
      fix(`대장 항목 ${id || '(id 없음)'}의 종류 "${kind}"를 알 수 없어 뺐다`);
      continue;
    }
    const item: LedgerItem = { ...raw, id } as LedgerItem;
    delete (item as Record<string, unknown>).kind;
    const prev = led[kind].findIndex((x) => x.id === id);
    if (prev >= 0) led[kind][prev] = { ...led[kind][prev], ...item };
    else led[kind].push(item);
  }
  for (const raw of Array.isArray(o.update) ? (o.update as Record<string, unknown>[]) : []) {
    if (!raw || typeof raw !== 'object') continue;
    const id = str(raw.id);
    const target = all().find((x) => x.id === id);
    if (!target) {
      warnings.push(`ledger update: 없는 항목 ${id}`);
      continue;
    }
    Object.assign(target, raw, { id });
    delete (target as Record<string, unknown>).kind;
  }
  for (const raw of Array.isArray(o.remove) ? o.remove : []) {
    const id = str(typeof raw === 'object' && raw ? (raw as Record<string, unknown>).id : raw);
    for (const k of LEDGER_KINDS) led[k] = led[k].filter((x) => x.id !== id);
  }
  // 인물은 최대 12명: 넘치면 생존하지 않는 사람부터, 그다음 오래된 사람부터 접는다
  if (led.people.length > MAX_PEOPLE) {
    const alive = (x: LedgerItem) => !/사망|떠남|은퇴/.test(str(x.status));
    const out = led.people.length - MAX_PEOPLE;
    const order = [...led.people.filter((x) => !alive(x)), ...led.people.filter(alive)].slice(0, out).map((x) => x.id);
    led.people = led.people.filter((x) => !order.includes(x.id));
    warnings.push(`인물 원장이 ${MAX_PEOPLE}명을 넘어 ${out}명을 접었다`);
  }
  return led;
}

// ---------------------------------------------------------------- facts

// 성인·아동·노년·깨어 있는 인구·사망은 코드가 계산하므로 기준점으로 쓰지 않고 경고만 남긴다(0.2.1)
// 0.3: 식량 비축·생산 합·자급률도 코드가 계산한다
const CODE_PATHS = ['population.adults', 'population.children', 'population.elderly', 'population.awake', 'vital.deaths', 'foodStockT', 'foodProdTpy', 'food.stockT', 'food.prodTpy', 'food.selfSufficiency'];
const ANCHORABLE: AnchorKey[] = ['population.dormant', 'energyW', 'productionTpy', 'industryOutTpy', 'industryT', 'drones'];

function checkFacts(seg: Segment, ctx: CheckContext, errors: string[], warnings: string[], repair: boolean, fix: (m: string) => void): void {
  const facts = seg.events.flatMap((e) => (e.facts ?? []).map((f) => ({ e, f })));
  const textNums = seg.events.length > 0;
  if (!facts.length && !textNums) return;
  // 임시 기록으로 그날의 상태를 구한다
  const tmp: PlayRecord = { ...ctx.rec, segments: [...ctx.history, seg] };
  const tl = new Timeline(tmp);
  const base = ctx.base;
  const anchors: Anchor[] = [];
  // 0.2.3: '…에 도달했다' 사건의 수치가 그 날짜 상태와 다르고 기준점으로 맞출 수 없는 경로(코드 계산 인구, 거점, 환경 등)면,
  // 구간 안에서 그 값에 처음 닿는 날로 사건 날짜를 옮긴다.
  const relocate = (e: GameEvent, f: Fact): boolean => {
    if (typeof f.value !== 'number' || !hasReachWord(e.text)) return false;
    const target = f.value;
    const N = 90;
    const span = seg.endDay - seg.startDay;
    let prevDay = seg.startDay;
    let prev = valueAt(tl.at(seg.startDay), f.path);
    if (prev === undefined) return false;
    for (let i = 1; i <= N; i++) {
      const d = seg.startDay + (span * i) / N;
      const cur = valueAt(tl.at(Math.min(d, seg.endDay - 0.001)), f.path);
      if (cur === undefined) return false;
      if ((prev - target) * (cur - target) <= 0 && prev !== cur) {
        const found = prevDay + ((target - prev) / (cur - prev)) * (d - prevDay);
        if (Math.abs(found - e.day) <= span * 0.04) return true; // 이미 맞는 날짜
        fix(`"${e.title}": ${f.path} ${f.value}에 닿는 날(${Math.round(found - seg.startDay)}일째)로 사건 날짜를 옮겼다`);
        e.day = found;
        return true;
      }
      prev = cur;
      prevDay = d;
    }
    return false;
  };
  for (const { e, f } of facts) {
    if (typeof f.value !== 'number') continue;
    // 0.3.1: 현재 상태 블록의 totals.* 경로를 그대로 쓰는 일이 있다(로그 5회)
    if (f.path.startsWith('totals.')) f.path = f.path.slice(7);
    const snap = tl.at(e.day);
    const got = valueAt(snap, f.path);
    if (got === undefined) {
      warnings.push(`facts 경로를 모른다: ${f.path}`);
      continue;
    }
    const rel = Math.abs(f.value - got) / Math.max(Math.abs(got), 1);
    if (rel <= 0.02 || Math.abs(f.value - got) <= 1) continue;
    const key = f.path as AnchorKey;
    if (ANCHORABLE.includes(key)) {
      const va = valueAtState(base, key);
      const vb = valueAtState(seg.endState, key);
      const lo = Math.min(va, vb) * 0.5;
      const hi = Math.max(va, vb) * 1.5 + 2;
      if (f.value >= lo && f.value <= hi) {
        anchors.push({ day: e.day, key, value: f.value });
        continue; // 작은 차이: 보간 기준점으로 맞춘다
      }
      // 0.3: 큰 차이도 다시 요청하지 않고, 구간 시작~끝 범위로 잘라 기준점으로 맞춘다(로그: 재요청 원인 1위)
      const clamped = Math.max(Math.min(va, vb), Math.min(Math.max(va, vb), f.value));
      if (!(Math.abs(clamped - got) / Math.max(Math.abs(got), 1) <= 0.02)) anchors.push({ day: e.day, key, value: clamped });
      fix(`"${e.title}"의 ${f.path}=${round(f.value)}가 구간 범위(${round(Math.min(va, vb))}~${round(Math.max(va, vb))}) 밖이라 ${round(clamped)}로 잘라 기준점을 두었다`);
      continue;
    } else if (relocate(e, f)) {
      continue;
    } else if (CODE_PATHS.includes(f.path)) {
      warnings.push(`"${e.title}"의 ${f.path}=${f.value}가 코드가 계산한 값(${round(got)})과 다르다`);
      continue;
    } else if (f.path.startsWith('vital.')) {
      // 0.3.1: 누적 출생·해동은 구간 안에서 직선 보간이라 사건 날짜의 값과 어긋나기 쉽다(로그 재요청 2회). 경고만
      warnings.push(`"${e.title}"의 ${f.path}=${f.value}가 그날 보간 값(${round(got)})과 다르다`);
      continue;
    } else if (rel <= 0.5) {
      warnings.push(`"${e.title}"의 ${f.path}=${f.value}가 상태(${round(got)})와 조금 다르다`);
      continue;
    } else if (f.path.startsWith('sites.')) {
      // 0.3: 거점 하나의 값은 보간 기준점이 없어 그날 값과 크게 다를 수 있다(로그: sites.chutter.industryT 5건).
      // 문장은 그대로 두고 facts만 뺀다(화면 수치는 언제나 상태를 따른다).
      e.facts = (e.facts ?? []).filter((x) => x !== f);
      fix(`"${e.title}"의 ${f.path}=${round(f.value)}가 그날 상태 ${round(got)}와 크게 달라 facts를 뺐다(문장은 그대로)`);
      continue;
    }
    const msg = `"${e.title}"의 facts ${f.path}=${f.value}가 그날 상태 ${round(got)}와 크게 다르다`;
    if (repair) {
      e.facts = (e.facts ?? []).filter((x) => x !== f);
      fix(`${msg} → facts를 뺐다(문장은 그대로)`);
    } else errors.push(msg);
  }
  // 0.2.3: facts에 없어도, '도달' 문장에 전체 전력 값이 있으면 그 날짜의 전력으로 기준점을 둔다(구간 끝에서야 그 값이 되는 문제)
  for (const e of seg.events) {
    if (e.facts?.some((f) => f.path === 'energyW') || !hasReachWord(e.text) || !/전력|에너지|발전/.test(e.text)) continue;
    const vals = [...new Set(powersIn(e.text).map((v) => Number(v.toPrecision(3))))];
    if (vals.length !== 1) continue;
    const va = base.energyW;
    const vb = seg.endState.energyW;
    const v = vals[0];
    if (v < Math.min(va, vb) * 0.7 || v > Math.max(va, vb) * 1.3) continue; // 거점 하나의 값 등 전체 전력이 아닌 경우
    const got = tl.at(e.day).energyW;
    if (Math.abs(v - got) / Math.max(got, 1) <= 0.05) continue;
    if (!anchors.some((x) => x.key === 'energyW' && Math.abs(x.day - e.day) < 1)) {
      anchors.push({ day: e.day, key: 'energyW', value: v });
      fix(`"${e.title}": 문장의 전력 ${powerNumber(v)}가 그날 상태가 되도록 기준점을 두었다`);
    }
  }
  if (seg.events.some((e, i) => i > 0 && e.day < seg.events[i - 1].day)) seg.events.sort((a, b) => a.day - b.day);
  if (anchors.length) seg.anchors = anchors;
  // 10. 문장 속 '숫자+명'을 상태와 대조해 경고만 남긴다
  const tl2 = anchors.length ? new Timeline({ ...ctx.rec, segments: [...ctx.history, seg] }) : tl;
  const b0 = base.vital;
  const awake0 = base.population.adults + base.population.children + base.population.elderly;
  const ve = seg.endState.vital;
  for (const e of seg.events) {
    const snap = tl2.at(e.day);
    const births = (v: { birthsWomb: number; birthsNatural: number }) => v.birthsWomb + v.birthsNatural;
    const pool = [
      snap.awake, snap.population.adults, snap.population.children, snap.population.elderly, snap.population.dormant,
      snap.vital.deaths, births(snap.vital), snap.vital.thawed,
      ...snap.sites.map((s) => s.population),
      ...(e.facts ?? []).map((f) => (typeof f.value === 'number' ? f.value : NaN)),
      // 이번 구간 동안의 변화량(출생·사망·해동·인구 증감)도 맞는 값으로 본다
      births(ve) - births(b0), ve.deaths - b0.deaths, ve.thawed - b0.thawed, ve.birthsWomb - b0.birthsWomb,
      births(snap.vital) - births(b0), snap.vital.deaths - b0.deaths, snap.vital.thawed - b0.thawed, Math.abs(snap.awake - awake0),
    ];
    for (const m of e.text.matchAll(/(\d[\d,]*)\s*명/g)) {
      const n = Number(m[1].replace(/,/g, ''));
      if (!(n >= 20)) continue;
      // 0.2.3a: 한 사건이 구간 출생·성인식·사망의 일부만 말하는 문장은 대조 대상이 아니다(로그 경고의 절반이 이것)
      const around = e.text.slice(Math.max(0, (m.index ?? 0) - 24), (m.index ?? 0) + m[0].length + 14);
      if (/태어|출생|출산|탄생|성인이|성년|노년|노화|숨|사망|해동|파견|배치|이주|이송/.test(around)) continue;
      const ok = pool.some((v) => Number.isFinite(v) && Math.abs(v - n) <= Math.max(2, v * 0.1));
      if (!ok) warnings.push(`"${e.title}" 문장의 ${n}명이 그날 상태의 인구 값과 맞는 것이 없다`);
    }
  }
}

function round(v: number): string {
  return Math.abs(v) >= 1000 ? v.toPrecision(3) : String(Math.round(v * 100) / 100);
}

function valueAtState(st: State, key: AnchorKey): number {
  if (key.startsWith('population.')) return st.population[key.slice(11) as keyof State['population']];
  return st[key as 'energyW'];
}

function valueAt(snap: ReturnType<Timeline['at']>, path: string): number | undefined {
  const parts = path.split('.');
  if (parts[0] === 'population') {
    if (parts[1] === 'awake') return snap.awake;
    const v = snap.population[parts[1] as keyof typeof snap.population];
    return typeof v === 'number' ? v : undefined;
  }
  if (parts[0] === 'vital') {
    const v = snap.vital[parts[1] as keyof typeof snap.vital];
    return typeof v === 'number' ? v : undefined;
  }
  if (['energyW', 'productionTpy', 'industryOutTpy', 'industryT', 'drones'].includes(parts[0]) && parts.length === 1) return snap[parts[0] as 'energyW'];
  if (path === 'foodStockT' || path === 'food.stockT') return snap.food?.stockT;
  if (path === 'foodProdTpy' || path === 'food.prodTpy') return snap.food?.prodTpy;
  if (path === 'food.selfSufficiency') return snap.food?.ratio;
  if (parts[0] === 'sites' && parts.length === 3) {
    const s = snap.sites.find((x) => x.id === parts[1]);
    const v = s?.[parts[2] as keyof Site];
    return typeof v === 'number' ? v : undefined;
  }
  if (parts[0] === 'environment' && parts.length === 3) {
    const v = snap.environment[parts[1]]?.[parts[2]];
    return typeof v === 'number' ? v : undefined;
  }
  if (parts[0] === 'society' && parts.length === 2) {
    const v = snap.society[parts[1] as 'cohesion'];
    return typeof v === 'number' ? v : undefined;
  }
  return undefined;
}
