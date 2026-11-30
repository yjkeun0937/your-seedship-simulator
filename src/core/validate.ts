// 플레이 기록 검산 (코드 검산의 0.1 버전)
// 0.2부터는 AI가 만든 구간을 이 검사에 통과시킨 뒤에 재생한다.

import type { PlayRecord, Segment, State } from './types';
import { DAYS_PER_YEAR } from './time';

export interface Issue {
  level: 'error' | 'warn';
  path: string;
  msg: string;
}

const EVENT_KINDS = new Set(['사건', '결정', '추세', '탄생·사망', '지구 소식', '개입', '이정표']);
/** 구간 길이 허용 오차(일). 구간은 대략 설정 범위 안이면 된다. */
const LENGTH_TOLERANCE_DAYS = 45;

export function validateRecord(rec: PlayRecord): Issue[] {
  const issues: Issue[] = [];
  const err = (path: string, msg: string) => issues.push({ level: 'error', path, msg });
  const warn = (path: string, msg: string) => issues.push({ level: 'warn', path, msg });

  if (rec.format !== 'seedship-play') err('format', `알 수 없는 형식: ${String(rec.format)}`);
  if (rec.formatVersion !== 1) err('formatVersion', `지원하지 않는 버전: ${String(rec.formatVersion)}`);
  if (!Array.isArray(rec.segments) || rec.segments.length === 0) {
    err('segments', '구간이 없다');
    return issues;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(rec.start?.arrivalDate ?? '')) err('start.arrivalDate', '도착일 형식이 YYYY-MM-DD가 아니다');

  const bodyIds = new Set(rec.system.bodies.map((b) => b.id));
  for (const b of rec.system.bodies) {
    if (b.parent && !bodyIds.has(b.parent)) err(`system.bodies.${b.id}`, `모천체 ${b.parent}가 없다`);
  }

  checkState(rec.initialState, 'initialState', bodyIds, issues);

  const [minY, maxY] = rec.settings.segmentYears;
  const minDays = minY * DAYS_PER_YEAR - LENGTH_TOLERANCE_DAYS;
  const maxDays = maxY * DAYS_PER_YEAR + LENGTH_TOLERANCE_DAYS;

  let prevEnd = 0;
  let knownSites = new Set(rec.initialState.sites.map((s) => s.id));
  rec.segments.forEach((seg: Segment, i) => {
    const p = `segments[${i}]`;
    if (seg.index !== i) warn(`${p}.index`, `번호가 ${seg.index}인데 순서는 ${i}다`);
    if (Math.abs(seg.startDay - prevEnd) > 0.5) err(`${p}.startDay`, `앞 구간 끝(${prevEnd})과 이어지지 않는다(${seg.startDay})`);
    if (seg.endDay <= seg.startDay) err(`${p}.endDay`, '구간 끝이 시작보다 앞이다');
    const len = seg.endDay - seg.startDay;
    const isLast = i === rec.segments.length - 1;
    if (len < minDays && !isLast) warn(`${p}`, `구간 길이 ${(len / DAYS_PER_YEAR).toFixed(2)}년이 설정 최소 ${minY}년보다 짧다`);
    if (len > maxDays) warn(`${p}`, `구간 길이 ${(len / DAYS_PER_YEAR).toFixed(2)}년이 설정 최대 ${maxY}년보다 길다`);

    const endSites = new Set(seg.endState.sites.map((s) => s.id));
    const allSites = new Set([...knownSites, ...endSites]);
    let prevDay = seg.startDay;
    seg.events.forEach((ev, j) => {
      const ep = `${p}.events[${j}]`;
      if (!EVENT_KINDS.has(ev.kind)) err(ep, `알 수 없는 사건 종류: ${ev.kind}`);
      if (ev.day < seg.startDay || ev.day > seg.endDay) err(ep, `날짜 ${ev.day}가 구간(${seg.startDay}~${seg.endDay}) 밖이다`);
      if (ev.day < prevDay) err(ep, '사건이 날짜순이 아니다');
      prevDay = ev.day;
      if (!ev.title?.trim() || !ev.text?.trim()) err(ep, '제목이나 본문이 비었다');
      for (const s of ev.sites ?? []) if (!allSites.has(s)) err(ep, `없는 거주지·기지 ${s}를 가리킨다`);
      if (ev.roll && (ev.roll.value < 0 || ev.roll.value > 1)) err(ep, '주사위 값이 0~1 밖이다');
    });

    checkState(seg.endState, `${p}.endState`, bodyIds, issues);

    if (seg.choice) {
      const c = seg.choice;
      const n = c.options.length;
      const allowed = rec.settings.optionCount === '2' ? [2] : [2, 3];
      if (!allowed.includes(n)) err(`${p}.choice`, `선택안이 ${n}개다(설정: ${rec.settings.optionCount})`);
      const ids = new Set(c.options.map((o) => o.id));
      if (ids.size !== n) err(`${p}.choice`, '선택안 id가 겹친다');
      if (!ids.has(c.chosen)) err(`${p}.choice`, `고른 선택안 ${c.chosen}이 없다`);
    } else if (!isLast) {
      warn(`${p}`, '마지막이 아닌 구간에 선택지가 없다');
    }

    // 사라진 거주지는 경고만 한다(버려질 수 있다).
    for (const s of knownSites) if (!endSites.has(s)) warn(`${p}.endState`, `거주지·기지 ${s}가 사라졌다`);
    knownSites = endSites;
    prevEnd = seg.endDay;
  });

  if (rec.status === 'finished' && !rec.ending) warn('ending', '끝난 판인데 결말이 없다');
  if (prevEnd > rec.settings.maxYears * DAYS_PER_YEAR + 1) warn('segments', `한 판 상한 ${rec.settings.maxYears}년을 넘었다`);
  return issues;
}

function checkState(st: State, p: string, bodyIds: Set<string>, issues: Issue[]): void {
  const err = (path: string, msg: string) => issues.push({ level: 'error', path, msg });
  const warn = (path: string, msg: string) => issues.push({ level: 'warn', path, msg });
  const pop = st.population;
  for (const [k, v] of Object.entries(pop)) if (!(v >= 0)) err(`${p}.population.${k}`, `음수거나 숫자가 아니다: ${v}`);
  const carers = pop.adults + pop.elderly; // 노년도 양육에 참여한다
  if (pop.children > 2 * carers + 0.5) warn(`${p}.population`, `아동 ${pop.children}명이 양육 비율(성인 1명당 2명) 상한 ${2 * carers}명을 넘는다`);
  for (const k of ['energyW', 'productionTpy', 'industryT'] as const) if (!(st[k] >= 0)) err(`${p}.${k}`, `음수거나 숫자가 아니다: ${st[k]}`);
  for (const k of ['cohesion', 'morale'] as const) {
    const v = st.society[k];
    if (!(v >= 0 && v <= 1)) err(`${p}.society.${k}`, `0~1 밖이다: ${v}`);
  }
  const siteIds = new Set<string>();
  let sitePop = 0;
  for (const s of st.sites) {
    if (siteIds.has(s.id)) err(`${p}.sites`, `거주지·기지 id ${s.id}가 겹친다`);
    siteIds.add(s.id);
    if (!bodyIds.has(s.body)) err(`${p}.sites.${s.id}`, `없는 천체 ${s.body}`);
    sitePop += s.population;
  }
  const awake = pop.adults + pop.children + pop.elderly;
  if (Math.abs(sitePop - awake) > Math.max(2, awake * 0.02)) {
    warn(`${p}.sites`, `거주지 인구 합 ${sitePop}명이 깨어 있는 인구 ${awake}명과 다르다`);
  }
  for (const f of st.flows) {
    if (!siteIds.has(f.from) || !siteIds.has(f.to)) err(`${p}.flows`, `흐름 ${f.from}→${f.to}가 없는 거주지·기지를 가리킨다`);
  }
}
