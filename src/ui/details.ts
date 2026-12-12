// v0.13 화면의 상세 내용(기획서 19-1 상단 바 펼침, 19-2 거점 상세, 14-3 추적, 0.11.1 사회 숫자 호버 팝업).
// 모두 '보기 상태'(재생 커서 달의 상태)를 읽기만 한다. 계산식은 엔진과 같은 함수를 부른다.

import { BASES, BASIC, DERIVED, ENV, FAC, RES_IDS, RES_NAME, type FacDef, type ResId } from '../sim/data';
import { aiTotalCap, capOf, chipPressure, extractCoef, facEff, gestating, modActive, popSplit, researchBonus, researchNeed, solarFactor, spaceUsed, thawingCount, tierCoef, modMul } from '../sim/model';
import { OP } from '../sim/tuning';
import { labInputMul } from '../sim/research';
import { maxPopNow } from '../sim/capacity';
import { AXIS_NAME, axisBase, cohesionSoftChance, comfortOf, humanShare, moraleMul, moraleOut, activeMemories, type Axis } from '../sim/social';
import { SOCIAL } from '../sim/socialTuning';
import { reflectionOf, voteDelay } from '../sim/story/directive';
import type { Base, Facility, MonthSummary, SimState, Site, Trace } from '../sim/types';
import { adDate, ENV_NAME, num } from '../narrate/brief';
import { CAT_COLOR, CAT_NAME } from './icons';
import { esc } from './tooltip';
import { gatherFrac, siteLine, siteTarget } from './sites';
import { transportFlows } from './flows';

const pct = (v: number, d = 0) => `${(v * 100).toFixed(d)}%`;
const sgn = (v: number) => (v > 0.0005 ? `+${num(v)}` : v < -0.0005 ? num(v) : '±0');
const sgn1 = (v: number) => (Math.abs(v) < 0.05 ? '0' : `${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}`);
const row = (cells: (string | number)[], cls = '') => `<tr${cls ? ` class="${cls}"` : ''}>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`;
const table = (head: string[], rows: string[]) => `<table class="tip-table"><thead><tr>${head.map((x) => `<th>${x}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;

export const LIMIT_NAME: Record<string, string> = {
  labor: '일손 부족', energy: '전력 부족', input: '투입 부족', upkeep: '유지보수 부족', cap: '비축 상한(만들 필요 없음)', idle: '쉼', outage: '일시 정지(플레어)',
};

// ---------------------------------------------------------------- 미니 그래프(12개월)

export function sparkSvg(vals: number[], w = 36, h = 14, cls = 'spark'): string {
  if (vals.length < 2) return '';
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const span = hi - lo || Math.abs(hi) || 1;
  const pts = vals.map((v, i) => `${((i / (vals.length - 1)) * w).toFixed(1)},${(h - 1 - ((v - lo) / span) * (h - 2)).toFixed(1)}`).join(' ');
  return `<svg class="${cls}" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline points="${pts}"/></svg>`;
}

/** 최근 n개월의 월별 요약(커서 달까지) */
export function recent(series: MonthSummary[], m: number, n = 13): MonthSummary[] {
  let end = series.length;
  while (end > 0 && series[end - 1].m > m) end--;
  return series.slice(Math.max(0, end - n), end);
}

// ---------------------------------------------------------------- 인구

export function popDetail(v: SimState, series: MonthSummary[]): string {
  const sp = popSplit(v);
  const e = v.people.embryos;
  const vm = v.vitalMonth;
  const rec = recent(series, v.m, 13);
  const y = rec.reduce((a, x) => [a[0] + x.vital[0], a[1] + x.vital[1]], [0, 0]);
  return `<b>인구</b>${table(['', '사람'], [
    row(['깨어 있음', num(sp.awake)]),
    row(['· 성인(18~64세)', num(sp.adults)]),
    row(['· 아동(0~17세)', num(sp.children)]),
    row(['· 노년(65세~)', num(sp.elders)]),
    row(['동면', num(v.people.dormant)]),
    row(['해동 중', num(thawingCount(v))]),
    row(['태아(인공자궁)', num(gestating(v))]),
    row(['배아(지구 · 현지)', `${num(e.earth)} · ${num(e.local)}`]),
    row(['이번 달 출생 · 사망', `${num(vm[0])} · ${num(vm[1])}`]),
    row(['최근 12개월 출생 · 사망', `${num(y[0])} · ${num(y[1])}`]),
    row(['수용 한계(지금 최대 인구)', num(maxPopNow(v))]),
  ])}`;
}

// ---------------------------------------------------------------- 자원

export function resSum(v: SimState, ids: ResId[]): number {
  return ids.reduce((a, r) => a + v.stock[r], 0);
}

/** 자원별 표: 이름, 비축, 상한 대비 막대, 월 변동, 생산, 소비, 비고(부족 예상 개월) */
export function resTable(v: SimState, ids: ResId[], series: MonthSummary[]): string {
  const rec = recent(series, v.m, 2);
  const prev = rec.length >= 2 ? rec[0] : undefined;
  const rows = ids.map((r) => {
    const i = RES_IDS.indexOf(r);
    const st = v.stock[r];
    const cap = v.cap[r];
    const ch = prev ? st - prev.stock[i] : 0;
    const f = v.flow[r];
    const net = f.prod - f.use;
    const note = net < 0 && st > 0 ? (st / -net < 12 ? `<span class="warn">${Math.max(0, Math.floor(st / -net))}개월 뒤 바닥</span>` : '') : st >= cap * 0.999 ? '<span class="muted">상한</span>' : '';
    const bar = `<span class="capbar"><i style="width:${Math.min(100, (st / Math.max(1, cap)) * 100).toFixed(0)}%"></i></span>`;
    return row([esc(RES_NAME[r]), num(st), `${bar} ${num(cap)}`, sgn(ch), num(f.prod), num(f.use), note]);
  });
  return table(['자원', '비축', '상한', '월 변동', '생산', '소비', '비고'], rows);
}

export function resDetail(v: SimState, kind: 'basic' | 'derived', series: MonthSummary[]): string {
  const ids = kind === 'basic' ? BASIC : DERIVED;
  return `<b>${kind === 'basic' ? '기본 자원' : '파생 자원'}</b> <span class="muted">· 칸의 합계는 서로 다른 자원을 단순히 더한 값</span>${resTable(v, ids, series)}`;
}

/** 칸 색: 12개월 안에 부족이 예상되면 주황, 상한에 닿으면 회색 */
export function resState(v: SimState, ids: ResId[]): 'warn' | 'cap' | '' {
  let warn = false;
  let capped = true;
  for (const r of ids) {
    const f = v.flow[r];
    const net = f.prod - f.use;
    if (net < 0 && v.stock[r] / -net < 12) warn = true;
    if (v.stock[r] < v.cap[r] * 0.999) capped = false;
  }
  return warn ? 'warn' : capped ? 'cap' : '';
}

// ---------------------------------------------------------------- 식량

export function foodInfo(v: SimState): { months: number; self: number; prod: number; use: number } {
  const f = v.flow.food;
  const use = Math.max(1, f.use);
  return { months: v.stock.food / use, self: f.prod / use, prod: f.prod, use: f.use };
}

export function foodDetail(v: SimState): string {
  const fi = foodInfo(v);
  let farms = 0;
  const byType = new Map<string, number>();
  for (const b of v.bases) for (const f of Object.values(b.fac)) {
    const d = FAC[f.type];
    if (!d.outputs?.food) continue;
    const out = d.outputs.food * f.cap * f.active * facEff(v, b, f.type) * moraleOut(v, humanShare(f));
    farms += out;
    byType.set(d.name, (byType.get(d.name) ?? 0) + out);
  }
  return `<b>식량</b>${table(['', ''], [
    row(['비축', `${num(v.stock.food)} (${fi.months.toFixed(1)}개월분, 상한 ${num(v.cap.food)})`]),
    row(['생산 / 수요', `${num(fi.prod)} / ${num(fi.use)}`]),
    row(['자급률', pct(fi.self)]),
    row(['부족률(이번 달)', pct(v.shortage.food, 1)]),
    ...[...byType].sort((a, b) => b[1] - a[1]).map(([k, x]) => row([`· ${esc(k)}`, `${num(x)} (${pct(x / Math.max(1, farms))})`])),
  ])}<span class="muted">1명의 1개월 소비 = 100</span>`;
}

// ---------------------------------------------------------------- 에너지

export function energyDetail(v: SimState): string {
  const gen = new Map<string, number>();
  const use = new Map<string, number>();
  for (const b of v.bases) for (const f of Object.values(b.fac)) {
    const d = FAC[f.type];
    const eff = facEff(v, b, f.type);
    if (d.energyOut) {
      const out = (f.type === 'shipreactor' ? v.world.era.reactorE : d.energyOut) * f.cap * f.active * eff * solarFactor(v, b, d);
      gen.set(d.name, (gen.get(d.name) ?? 0) + out);
    }
    if (d.energy) {
      let dem = (d.energy * f.cap * f.active) / eff;
      if (d.standby) dem += d.standby * f.cap * (1 - f.active);
      const k = CAT_NAME[d.cat];
      use.set(k, (use.get(k) ?? 0) + dem);
    }
  }
  let fixed = v.bases.reduce((a, b) => a + BASES[b.kind].upkeepEnergy, 0);
  use.set('거점 유지', fixed);
  use.set('드론·안드로이드', v.drones + v.androids * 3);
  if (v.tech.leap) use.set('기술 도약', v.tech.leap.energy);
  fixed = 0;
  // 천체별 폐열 여유(지표 발전 합 ÷ 폐열 상한)
  const heat = new Map<string, number>();
  for (const b of v.bases) if (b.loc === 'surface') for (const f of Object.values(b.fac)) {
    const d = FAC[f.type];
    if (!d.energyOut) continue;
    heat.set(b.body, (heat.get(b.body) ?? 0) + d.energyOut * f.cap * f.active * facEff(v, b, f.type) * solarFactor(v, b, d));
  }
  const heatRows = [...heat].map(([id, e]) => {
    const cap = v.world.bodies[id]?.heatCap ?? 0;
    return row([esc(v.world.bodies[id]?.name ?? id), cap > 0 ? `${pct(e / cap, 2)} 사용` : '—']);
  });
  const sorted = (m: Map<string, number>) => [...m].filter(([, x]) => x > 0.5).sort((a, b) => b[1] - a[1]);
  return `<b>에너지</b> <span class="muted">· 1 = 1 kW 상시 출력</span>${table(['', ''], [
    row(['생산 / 사용', `${num(v.energy.prod)} / ${num(v.energy.use)}`]),
    row(['저장(생산의 20%까지)', num(v.energyStored)]),
    row(['정전량', v.op.energyCut > 0 ? `<span class="warn">${num(v.op.energyCut)}</span>` : '0']),
  ])}<b class="sub">발전별 생산</b>${table(['', ''], sorted(gen).map(([k, x]) => row([esc(k), num(x)])))}<b class="sub">용도별 사용</b>${table(['', ''], sorted(use).map(([k, x]) => row([esc(k), num(x)])))}${heatRows.length ? `<b class="sub">천체별 폐열(지표 발전 ÷ 상한)</b>${table(['', ''], heatRows)}` : ''}`;
}

// ---------------------------------------------------------------- 관리력

export function laborInfo(v: SimState): { free: number; total: number; used: number; short: number; need: number; margin: number } {
  // humanAvail 따위는 '배치하고 남은 몫'이다(economy.allocateLabor). 드론·안드로이드 1대 = 관리력 4
  const L = v.laborUse;
  const left = L.humanAvail + L.droneAvail * 4 + L.androidAvail * 4;
  const used = L.human + L.drone * 4 + L.android * 4;
  const total = used + left;
  const short = L.short ?? 0;
  const need = L.need ?? used;
  // 여유는 +(남은 몫 ÷ 총량), 부족은 −(못 채운 일자리 ÷ 수요). 드론이 놀아도 사람 일자리가 비면 부족으로 본다(v0.14.4)
  const margin = short > 0.5 && need > 0 ? -short / need : total > 0 ? left / total : 0;
  return { free: total > 0 ? left / total : 0, total, used, short, need, margin };
}

/** 비상 근무(v0.14): 단계·하루 근무 시간·사람 1명 관리력 */
export function overworkText(v: SimState): string {
  const lv = v.overwork?.level ?? 0;
  const hours = [6, 8, 10, 12][lv];
  const mul = [1, 1.4, 1.7, 2][lv];
  return lv ? `비상 근무 ${lv}단계 — 하루 ${hours}시간, 사람 1명 관리력 ×${mul}(사기·정당성·출생·사고에 부담)` : `평시 — 하루 ${hours}시간`;
}

export function laborDetail(v: SimState): string {
  const L = v.laborUse;
  const byJob = new Map<string, { h: number; d: number; a: number; ai: number }>();
  for (const b of v.bases) for (const f of Object.values(b.fac)) {
    const d = FAC[f.type];
    const k = CAT_NAME[d.cat];
    const cur = byJob.get(k) ?? { h: 0, d: 0, a: 0, ai: 0 };
    cur.h += f.labor.h;
    cur.d += f.labor.d;
    cur.a += f.labor.a;
    cur.ai += f.labor.ai;
    byJob.set(k, cur);
  }
  const siteL = v.sites.reduce((a, x) => a + x.labor * x.laborGot, 0);
  const rows = [...byJob].filter(([, x]) => x.h + x.d + x.a + x.ai > 0.05).sort((a, b) => b[1].h + b[1].d * 4 - (a[1].h + a[1].d * 4)).map(([k, x]) => row([esc(k), num(x.h), num(x.d), num(x.a), num(x.ai)]));
  return `<b>관리력(일손)</b>${table(['', '쓴 양 / 있는 양'], [
    row(['사람(성인 1, 노년 0.5)', `${num(L.human)} / ${num(L.human + L.humanAvail)}`]),
    row(['드론(1대 = 4, 1차 일만)', `${num(L.drone)} / ${num(L.drone + L.droneAvail)}대`]),
    row(['안드로이드(1기 = 4)', `${num(L.android)} / ${num(L.android + L.androidAvail)}기`]),
    row(['AI 용량(안드로이드 투입 한도)', `${num(L.ai)} / ${num(aiTotalCap(v))} · 안드로이드 감독 용량 비용(c) ${OP.aiPerAndroid}${L.aiIdle ? ` · 남은 ${num(L.aiIdle)}은 연구` : ''}`]),
    row(['드론 감독(AI 먼저, 모자라면 사람)', `감독 1자리가 ${v.world.era.droneSpan}대 · 드론 감독 용량 비용(s) ${OP.aiPerSup}`]),
    row(['공사에 쓴 일손', num(siteL)]),
    row(['총량 / 사용량', `${num(laborInfo(v).total)} / ${num(laborInfo(v).used)}(드론·안드로이드 1대 = 4)`]),
    row(['여유(쓰지 않은 몫)', pct(laborInfo(v).free)]),
    row(['못 채운 일자리', laborInfo(v).short > 0.5 ? `${num(laborInfo(v).short)} / 수요 ${num(laborInfo(v).need)}(${pct(laborInfo(v).short / Math.max(1, laborInfo(v).need))})` : '없음']),
    row(['근무', overworkText(v)]),
  ])}<b class="sub">투입처</b>${table(['분류', '사람', '드론', '안드로이드', 'AI'], rows)}`;
}

// ---------------------------------------------------------------- 기술·연구

export function techDetail(v: SimState, series: MonthSummary[]): string {
  const b = researchBonus(v);
  const lp = v.tech.leap;
  const rows = [
    row(['기술 수준', `T${v.tech.level}`]),
    row(['등급 계수(T1 · T2 · T3)', [1, 2, 3].map((t) => tierCoef(v, t).toFixed(2)).join(' · ')]),
    row(['연구 누적', num(v.research)]),
    row(['다음 도약 기준', v.tech.level >= 3 ? '— (T3)' : num(researchNeed(v))]),
    row(['연구 보너스 b', `+${b.toFixed(3)} (효율 e에 더함, 수명 +${(70 * b).toFixed(1)}년, 큰 피해 대비 ${pct(Math.min(0.5, b))})`]),
  ];
  if (lp) rows.push(row(['도약 진행', `T${lp.to} ${pct(lp.progress)} · 남은 ${Math.max(0, Math.ceil(lp.months * (1 - lp.progress)))}개월 · 월 비용 합금 ${num(lp.cost.alloy)} · 부품 ${num(lp.cost.parts ?? 0)} · 첨단 ${num(lp.cost.chip)} · 에너지 ${num(lp.energy)}`]));
  else if (v.op.leapWait) rows.push(row(['도약 대기', '<span class="warn">자원 조건은 됐는데 연구가 모자라다</span>']));
  const rm = v.researchMonth;
  const y = recent(series, v.m, 12).reduce((a, x) => a + x.research[1] + x.research[2] + (x.resSrc?.[0] ?? 0) + (x.resSrc?.[1] ?? 0) - (x.resSrc?.[2] ?? 0), 0);
  return `<b>기술·연구</b>${table(['', ''], rows)}<b class="sub">이번 달 연구 산출</b>${table(['원천', '양'], [
    row(['연구소', num(rm.lab)]),
    row(['남는 AI 용량', num(rm.ai)]),
    row(['탐사 발견', num(rm.discovery)]),
    row(['지구 연구 자료', num(rm.earth)]),
    row(['손실(연구소 피해)', rm.loss ? `<span class="warn">−${num(rm.loss)}</span>` : '0']),
    row(['최근 12개월 합', num(y)]),
  ])}`;
}

// ---------------------------------------------------------------- 수송

export function transportDetail(v: SimState): string {
  const fl = transportFlows(v);
  const name = (id: string) => esc(v.bases.find((b) => b.id === id)?.name ?? id);
  const top = [...fl].sort((a, b) => b.prop - a.prop).slice(0, 5);
  return `<b>수송</b>${table(['', ''], [
    row(['추진제 사용/월', num(v.transport.prop)]),
    row(['수송 부족', v.transport.short > 0.001 ? `<span class="warn">${pct(v.transport.short, 1)}</span>` : '없음']),
    row(['추진제 비축', `${num(v.stock.prop)} (${(v.stock.prop / Math.max(1, v.transport.prop)).toFixed(1)}개월분)`]),
  ])}<b class="sub">주요 경로 상위 5(추진제 어림)</b>${top.length ? table(['경로', '물동량 t/월', '추진제'], top.map((f) => row([`${name(f.from)} → ${name(f.to)}`, num(f.t), num(f.prop)]))) : '<p class="muted">거점 사이 수송 없음</p>'}<span class="muted">경로는 거점별 순수지로 어림했다(비축으로 넣고 빼는 몫은 빠짐)</span>`;
}

// ---------------------------------------------------------------- 알림

export interface Alert {
  text: string;
  base?: string;
}

export function alertsOf(v: SimState): Alert[] {
  const out: Alert[] = [];
  if (v.op.energyCut > 0) out.push({ text: `블랙아웃: 전력 ${num(v.op.energyCut)} 부족` });
  const fi = foodInfo(v);
  if (v.shortage.food > 0.005) out.push({ text: `식량 부족 ${pct(v.shortage.food, 1)}` });
  else if (fi.prod < fi.use && fi.months < 6) out.push({ text: `식량 고갈 임박(${fi.months.toFixed(1)}개월분)` });
  if (v.transport.short > 0.01) out.push({ text: `수송 부족 ${pct(v.transport.short)}` });
  for (const b of v.bases) {
    if (b.kind === 'ship' || b.kind === 'swarm' || b.residents < 1) continue;
    const used = spaceUsed(v, b);
    if (used >= b.space * 0.95 && b.space >= b.maxSpace * 0.999) out.push({ text: `공간 포화: ${b.name}`, base: b.id });
  }
  const cp = chipPressure(v);
  if (cp.tight) out.push({ text: `${cp.chipTight ? '첨단 부품' : '부품'} 고갈 임박(${cp.months.toFixed(1)}개월분)` });
  if (v.op.crisis) out.push({ text: `위기 ${v.op.crisisMonths}개월째` });
  if (v.shortage.housing > 0.02) out.push({ text: `주거 부족 ${pct(v.shortage.housing)}` });
  if (v.shortage.childcare > 0.02) out.push({ text: `보육 부족 ${pct(v.shortage.childcare)}` });
  if (v.earth.silentUntil > v.m) out.push({ text: '지구 침묵' });
  return out;
}

// ---------------------------------------------------------------- 사회 숫자 호버(0.11.1 결정)

const SOC_NAME = { morale: '사기', cohesion: '결속', legitimacy: '정당성', polarization: '양극화' } as const;
export type SocKey = keyof typeof SOC_NAME;
const RATE: Record<SocKey, number> = { morale: SOCIAL.morale.rate, cohesion: SOCIAL.cohesion.rate, legitimacy: SOCIAL.legitimacy.rate, polarization: SOCIAL.polarization.rate };

function termsTable(t: Record<string, number> | undefined): string {
  if (!t) return '<p class="muted">아직 계산 전</p>';
  const tot = Math.max(0, Math.min(100, Object.values(t).reduce((a, b) => a + b, 0)));
  return table(['항', '값'], [...Object.entries(t).filter(([k, x]) => k === '기본' || Math.abs(x) >= 0.05).map(([k, x]) => row([esc(k), k === '기본' ? x.toFixed(0) : sgn1(x)])), row(['<b>목표</b>', `<b>${tot.toFixed(1)}</b>`], 'sum')]);
}

function memRows(v: SimState, key: SocKey): string {
  const now = v.m;
  const list = activeMemories(v).filter((m) => m.effects[key]);
  if (!list.length) return '';
  const val = (e: number, m: (typeof list)[number]) => {
    const end = m.endM ?? m.startM + m.months;
    const t = (now - m.startM) / m.months;
    if (now >= end) return 0;
    return m.decay === 'flat' ? e : m.decay === 'linear' ? e * (1 - t) : e * 0.5 ** (t * 3);
  };
  return `<b class="sub">사회 기억(합 ±${SOCIAL.memoryCap} 상한)</b>${table(['기억', '지금', '남은'], list.map((m) => row([esc(m.label), sgn1(val(m.effects[key]!, m)), `${Math.max(0, Math.round(((m.endM ?? m.startM + m.months) - now) / 12))}년`])))}`;
}

/** 사회 지표 숫자의 호버: 만든 항과 주는 영향 */
export function socialDetail(v: SimState, key: SocKey): string {
  const so = v.society;
  const t = v.social?.terms?.[key];
  const val = so[key];
  const eff: string[] = [];
  if (key === 'morale') {
    const mm = moraleMul(v);
    eff.push(`사람이 맡은 몫의 산출(생산·연구·건설) ×${mm.toFixed(3)} (사기 50이면 ×1, 0이면 ×0.9, 100이면 ×1.1)`);
    eff.push(`결속 목표 ${sgn1(SOCIAL.cohesion.morale * (val - 50))}, 정당성 목표 ${sgn1(SOCIAL.legitimacy.morale * (val - 50))}`);
    if (val < 50) eff.push(`양극화 목표 +${(SOCIAL.polarization.lowMorale * (50 - val)).toFixed(1)}`);
    if (val < 40) eff.push('살림 쪽 선택안(생활 개선·여가 확충·배급제·식량 안보)의 가능성이 오른다');
  } else if (key === 'cohesion') {
    eff.push(`재해 피해를 한 단계 낮출 확률 ${pct(cohesionSoftChance(v))} ((결속 − 50)%, 최대 40%)`);
    eff.push(`위기 때 사기 하락 배율 ×${Math.max(0.5, Math.min(1.2, SOCIAL.cohesion.bufA - val / 100)).toFixed(2)}`);
    if (val < SOCIAL.cohesion.split) eff.push('<span class="warn">30 미만: 분열·자치 요구가 사회 불안 의제를 밀어 올린다</span>');
    if (val < SOCIAL.cohesion.split) eff.push(`양극화 목표 +${(SOCIAL.polarization.lowCohesion * (SOCIAL.cohesion.split - val)).toFixed(1)}`);
  } else if (key === 'legitimacy') {
    eff.push(`선택 반영률 ${pct(reflectionOf(val))} (정당성 40 이하 50%, 70 이상 100%)`);
    if (val < 40) eff.push('<span class="warn">40 미만: 선택할 때 반발(사기 −3, 양극화 +5)이 일어날 수 있다</span>');
    if (val < 45) eff.push('화합 쪽 선택안(합의 회복)의 가능성이 오른다');
  } else {
    eff.push(`결속 목표 −${(SOCIAL.cohesion.polarization * val).toFixed(1)}`);
    eff.push(`성향 흔들림 ×${(1 + val / 100).toFixed(2)}`);
    if (val > 35) eff.push('35 초과: 사회 불안 의제, 화합 쪽 선택안 가능성 +');
  }
  return `<b>${SOC_NAME[key]} ${val.toFixed(1)}</b> <span class="muted">· 0~100 · 목표를 향해 매달 ${pct(RATE[key], 1)}씩 다가간다</span>${termsTable(t)}${memRows(v, key)}<b class="sub">영향</b><ul class="tip-list">${eff.map((x) => `<li>${x}</li>`).join('')}</ul>`;
}

/** 성향 축 호버: 문화 기준점 + 상황 오프셋, 영향 */
export function axisDetail(v: SimState, k: Axis): string {
  const val = v.society.axes[k];
  const base = v.social ? axisBase(v, k) : val;
  const off = v.social?.offset[k] ?? 0;
  const eff: string[] = [];
  const u = (val + 100) / 200;
  if (k === 'expand') eff.push(`확장·사업 방침 가중, 연구 인원 ×${(1 + 0.25 * val / 100).toFixed(2)}, 새 거점 인구 기준 ×${(1 - 0.2 * val / 100).toFixed(2)}`);
  if (k === 'risk') eff.push(`여유분 ${pct(0.4 - 0.4 * u)} (모험 쪽일수록 적게 남긴다), 해동·출생 신중도`);
  if (k === 'consensus') eff.push(`방침 반영 표결 지연 ${voteDelay(val)}개월, 양극화 목표 −${(SOCIAL.polarization.consensus * Math.max(0, val)).toFixed(1)}`);
  if (k === 'ai') eff.push(val > 20 ? `AI +20 초과: 연구소·보육에 안드로이드 먼저, 안드로이드 공장 긴급도 +${(0.3 * val / 100).toFixed(2)}` : '연구소·보육에 사람을 먼저 둔다(AI +20 초과면 안드로이드 먼저)');
  eff.push('선택안 가능성(성향 친화도)');
  const names: Record<Axis, string> = { expand: '보존 ↔ 확장', risk: '신중 ↔ 모험', consensus: '위임 ↔ 합의', ai: '인간 ↔ AI' };
  return `<b>${AXIS_NAME[k]} ${val >= 0 ? '+' : '−'}${Math.abs(val).toFixed(0)}</b> <span class="muted">· ${names[k]} · −100~+100</span>${table(['', ''], [
    row(['문화 기준점(출발 세대 ↔ 이곳 세대)', sgn1(base)]),
    row(['상황 오프셋(사건·방침·압력, 월 2% 감쇠)', sgn1(off)]),
  ])}<b class="sub">영향</b><ul class="tip-list">${eff.map((x) => `<li>${x}</li>`).join('')}</ul>`;
}

export function comfortDetail(v: SimState): string {
  const c = v.social?.comfort ?? comfortOf(v);
  return `<b>쾌적함 ${pct(c.ratio)}</b>${table(['', ''], [
    row(['쾌적 시설 산출', num(c.prod)]),
    row(['보정한 사람(거주지 계수)', num(c.need)]),
  ])}<b class="sub">영향</b><ul class="tip-list"><li>사기 목표 +${(SOCIAL.morale.comfort * Math.min(1, c.ratio)).toFixed(1)} (최대 +${SOCIAL.morale.comfort})</li><li>70% 아래면 '여가 부족' 의제</li></ul>`;
}

// ---------------------------------------------------------------- 추적(14-3)

export function traceHtml(tr: Trace | undefined): string {
  if (!tr) return '';
  const rows: string[] = [];
  if (tr.base !== undefined) rows.push(row(['기준', fmtV(tr.base), '']));
  for (const f of tr.factors) rows.push(row([esc(f.name), esc(fmtV(f.value)), esc(f.how ?? '')]));
  if (tr.final !== undefined) rows.push(row(['<b>최종</b>', `<b>${fmtV(tr.final)}</b>`, '']));
  if (tr.roll !== undefined) rows.push(row(['주사위', fmtV(tr.roll), '']));
  return table(['요인', '값', '적용'], rows);
}

const fmtV = (x: number | string) => (typeof x === 'number' ? (Math.abs(x) >= 100 ? num(x) : String(Math.round(x * 1000) / 1000)) : x);

// ---------------------------------------------------------------- 시설·공사(19-2)

export interface FacView {
  def: FacDef;
  f: Facility;
  space: number;
  eff: number;
  ins: [ResId, number][];
  outs: [ResId, number][];
  energyUse: number;
  energyOut: number;
}

export function facView(v: SimState, b: Base, f: Facility): FacView {
  const def = FAC[f.type];
  const eff = facEff(v, b, f.type);
  const ex = extractCoef(v, b, def);
  const mo = moraleOut(v, humanShare(f));
  const inMul = def.research ? labInputMul(v) : 1;
  const ins = (Object.entries(def.inputs ?? {}) as [ResId, number][]).map(([r, x]) => [r, (x * inMul * f.cap * f.active) / eff] as [ResId, number]);
  const outs = (Object.entries(def.outputs ?? {}) as [ResId, number][]).map(([r, x]) => [r, x * f.cap * f.active * eff * ex * mo] as [ResId, number]);
  let energyUse = def.energy ? (def.energy * f.cap * f.active) / eff : 0;
  if (def.standby) energyUse += def.standby * f.cap * (1 - f.active);
  const energyOut = def.energyOut ? (f.type === 'shipreactor' ? v.world.era.reactorE : def.energyOut) * f.cap * f.active * eff * solarFactor(v, b, def) : 0;
  return { def, f, space: f.cap * def.space, eff, ins, outs, energyUse, energyOut };
}

export function facilityTip(v: SimState, b: Base, f: Facility): string {
  const x = facView(v, b, f);
  const d = x.def;
  const e = v.world.era.e;
  const rb = researchBonus(v);
  const tc = tierCoef(v, d.tier);
  const mods = modMul(v, 'efficiency') * modMul(v, 'facilityEff', f.type);
  const micro = (f.type === 'smelter' || f.type === 'chipfab') && (b.env === 'E6' || b.env === 'E7');
  const L = f.labor;
  const need = d.labor * f.cap;
  const lines = [
    row(['용량 · 공간', `${num(f.cap)} · ${num(x.space)}`]),
    row(['가동률', `${pct(f.active)}${f.limit && f.active < 0.999 ? ` <span class="warn">(${LIMIT_NAME[f.limit] ?? f.limit})</span>` : ''}`]),
  ];
  if (f.outage) lines.push(row(['일시 정지', `${pct(f.outage.frac)} (매달 ${pct(f.outage.step)}씩 복구)`]));
  if (f.commission) lines.push(row(['시운전', `${f.commission}개월 남음`]));
  if (need > 0) lines.push(row(['관리력 필요 / 투입', `${num(need)} / ${num(L.h + L.d * 4 + L.a * (d.care ? 2 : 4) + L.ai)} (사람 ${num(L.h)} · 드론 ${num(L.d)} · 안드로이드 ${num(L.a)} · AI ${num(L.ai)}) · ${d.job}차 일`]));
  if (x.ins.length || x.energyUse) lines.push(row(['소비/월', [...x.ins.map(([r, a]) => `${esc(RES_NAME[r])} ${num(a)}`), x.energyUse ? `에너지 ${num(x.energyUse)}` : ''].filter(Boolean).join(' · ')]));
  const prod: string[] = x.outs.map(([r, a]) => `${esc(RES_NAME[r])} ${num(a)}`);
  if (x.energyOut) prod.push(`에너지 ${num(x.energyOut)}`);
  if (d.housing) prod.push(`주거 ${num(d.housing * f.cap * f.active)}명`);
  if (d.childcare) prod.push(`보육 ${num(d.childcare * f.cap * f.active)}명`);
  if (d.medical) prod.push(`의료 ${num(d.medical * f.cap * f.active)}명 담당`);
  if (d.comfort) prod.push(`쾌적함 ${num(d.comfort * f.cap * f.active)}`);
  if (d.research) prod.push(`연구 ${num(d.research * f.cap * f.active * x.eff * moraleOut(v, humanShare(f)))}`);
  if (d.wombs) prod.push(`인공자궁 장치 ${num(d.wombs * f.cap)}대`);
  if (d.ai) prod.push(`AI 용량 +${num(d.ai * f.cap)}`);
  if (prod.length) lines.push(row(['생산/월', prod.join(' · ')]));
  const ex = extractCoef(v, b, d);
  const effParts = [`시대 ${e.toFixed(2)}`, `연구 +${rb.toFixed(3)}`, `등급 T${d.tier} ×${tc.toFixed(2)}`, mods !== 1 ? `모디파이어 ×${mods.toFixed(3)}` : '', micro ? '미세중력 ×1.3' : ''].filter(Boolean).join(' · ');
  lines.push(row(['설비 효율', `${x.eff.toFixed(3)} <span class="muted">(${effParts}; 하한 ${(e * 0.5).toFixed(2)}·상한 ${(e * 1.6).toFixed(2)})</span>`]));
  if (d.extract) lines.push(row(['채취 계수', `×${ex.toFixed(1)}`]));
  const mo = moraleOut(v, humanShare(f));
  if (Math.abs(mo - 1) > 0.0005) lines.push(row(['사기(사람 몫)', `×${mo.toFixed(3)}`]));
  return `<b>${esc(d.name)}</b> <span class="muted">· ${CAT_NAME[d.cat]} · T${d.tier}</span>${table(['', ''], lines)}`;
}

export function siteTip(v: SimState, st: Site): string {
  const rows = [
    row(['목표', esc(siteTarget(st))]),
    row(['단계', st.phase === 'travel' ? '이동' : st.phase === 'gather' ? '자재 모으기' : '건설']),
  ];
  if (st.phase === 'travel') rows.push(row(['남은 이동', `${st.travelLeft}개월`]));
  rows.push(row(['남은 기간', `${Math.ceil(st.monthsLeft)} / ${st.monthsTotal}개월`]));
  rows.push(row(['자재 조달', pct(gatherFrac(st))]));
  rows.push(row(['관리력', `${num(st.labor)} 중 ${pct(st.laborGot)} 받음`]));
  rows.push(row(['착공', adDate(v, st.startM)]));
  const need = (Object.entries(st.need) as [ResId, number][]).filter(([, x]) => x > 0).map(([r, x]) => `${esc(RES_NAME[r])} ${num(st.got[r] ?? 0)}/${num(x)}`).join(' · ');
  if (need) rows.push(row(['자재', need]));
  return `<b>공사: ${esc(siteTarget(st))}</b>${table(['', ''], rows)}<span class="muted">이유: ${esc(st.reason)}</span>`;
}

// ---------------------------------------------------------------- 거점·천체 정보

export function baseHead(v: SimState, b: Base): string[] {
  const body = v.world.bodies[b.body];
  const g = b.kind === 'habitat' ? 1 : b.loc === 'surface' ? body?.gravity ?? 0 : 0;
  const housing = (b.fac.housing?.cap ?? 0) * (FAC.housing.housing ?? 20) * (b.fac.housing?.active ?? 0);
  return [
    `${BASES[b.kind].name} · ${body?.name ?? b.body}${b.loc === 'orbit' ? ' 궤도' : b.loc === 'star' ? ' (항성 둘레)' : ''}`,
    `${b.env} ${ENV_NAME[b.env] ?? ''} · 중력 ${g.toFixed(2)}G · 거주 배수 ×${(b.kind === 'ship' ? 1.5 : ENV[b.env].live).toFixed(1)}`,
    `사는 사람 ${num(b.residents)} / 주거 정원 ${num(housing)}`,
  ];
}

/** 공간 막대 조각: 시설(가동·쉼), 공사(빗금), 동면 구역, 빈 공간 */
export interface SpaceSeg {
  key: string;
  color: string;
  w: number;
  kind: 'fac' | 'idle' | 'site' | 'dorm' | 'free' | 'other';
  tip: () => string;
}

export function spaceSegs(v: SimState, b: Base): SpaceSeg[] {
  const total = Math.max(1, b.space);
  const segs: SpaceSeg[] = [];
  const facs = Object.values(b.fac).filter((f) => FAC[f.type].space * f.cap > 0).sort((x, y) => CAT_ORDER.indexOf(FAC[x.type].cat) - CAT_ORDER.indexOf(FAC[y.type].cat));
  for (const f of facs) {
    const d = FAC[f.type];
    const sp = f.cap * d.space;
    const run = sp * f.active;
    if (run > 0) segs.push({ key: f.type, color: CAT_COLOR[d.cat], w: run / total, kind: 'fac', tip: () => facilityTip(v, b, f) });
    if (sp - run > 0) segs.push({ key: `${f.type}-idle`, color: CAT_COLOR[d.cat], w: (sp - run) / total, kind: 'idle', tip: () => facilityTip(v, b, f) });
  }
  for (const st of v.sites.filter((x) => x.base === b.id && (x.kind === 'build' || x.kind === 'relocate'))) {
    const d = FAC[st.fac ?? ''];
    if (!d) continue;
    segs.push({ key: st.id, color: CAT_COLOR[d.cat], w: (st.cap * d.space) / total, kind: 'site', tip: () => siteTip(v, st) });
  }
  if (b.kind === 'ship' && v.people.dormant > 0) segs.push({ key: 'dorm', color: '#2b3a8f', w: v.people.dormant / total, kind: 'dorm', tip: () => `<b>동면 구역</b><br>동면자 ${num(v.people.dormant)}명 · 공간 ${num(v.people.dormant)}` });
  // 6px 미만은 '기타 n'으로 묶는다(화면에서 묶음)
  const used = segs.reduce((a, x) => a + x.w, 0);
  if (used < 1) segs.push({ key: 'free', color: 'transparent', w: 1 - used, kind: 'free', tip: () => `<b>빈 공간</b><br>${num((1 - used) * total)} / ${num(total)}` });
  return segs;
}

const CAT_ORDER = ['energy', 'resource', 'industry', 'bio', 'life', 'care', 'science', 'obs', 'transport', 'terra'];

export function bodyInfo(v: SimState, id: string): string {
  const b = v.world.bodies[id];
  if (!b) return '';
  const spec = v.world.spec.bodies.find((x) => x.id === id) ?? v.world.spec.bodies.flatMap((x) => x.features ?? []).find((f) => f.id === id);
  const typeLabel = spec && 'typeLabel' in spec ? spec.typeLabel : '큰 소행성';
  const g = b.grades;
  const gr = (k: keyof typeof g, name: string) => `${name} <b>${g[k]}</b>`;
  const bases = v.bases.filter((x) => x.body === id);
  const used = bases.filter((x) => x.loc === 'surface').reduce((a, x) => a + x.space, 0);
  const lines = [
    `${esc(typeLabel)} · ${b.env} ${ENV_NAME[b.env] ?? ''} · 중력 ${b.gravity.toFixed(2)}G · ${b.au.toFixed(2)} AU`,
    `${v.explored[id] ? '탐사 완료' : '<span class="warn">미탐사(탐사를 마쳐야 거점을 세울 수 있다)</span>'}`,
    `자원 등급: ${[gr('base', '기반'), gr('vol', '휘발물'), gr('rare', '희소'), gr('fis', '핵원료'), gr('n2', '질소'), gr('he3', '헬륨-3')].join(' · ')}`,
    b.giant ? '지표 없음(대기 부유 기지만)' : `지표 공간 ${num(used)} / ${num(b.space)}`,
    `별빛 ×${b.flux.toFixed(2)} · 수송(올림 · 내림) ${(v.world.cost[`surface:${id}`]?.u ?? 0).toFixed(2)} · ${(v.world.cost[`surface:${id}`]?.d ?? 0).toFixed(2)}${b.radiation ? ' · 방사선대' : ''}${b.tectonic ? ` · 지각 활동 연 ${b.tectonic}` : ''}`,
  ];
  if (spec?.desc) lines.push(`<span class="muted">${esc(spec.desc)}</span>`);
  return lines.map((x) => `<p>${x}</p>`).join('');
}

export { siteLine, capOf, modActive };
