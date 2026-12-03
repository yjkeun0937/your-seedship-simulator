// 상단 바에 마우스를 올리면 보여 줄 상세 내역

import type { PlayRecord, Site } from '../core/types';
import type { Snapshot, Timeline } from '../core/timeline';
import { DAYS_PER_YEAR } from '../core/time';
import { fmtDelta, fmtInt, fmtKo, fmtPower, fmtTons } from './dom';
import { statIcon } from './icons';
import { esc } from './tooltip';

type Fmt = (n: number) => string;

function table(rows: [string, number][], fmt: Fmt, total?: number, max = 8): string {
  const sorted = rows.filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const tot = total ?? sorted.reduce((a, [, v]) => a + v, 0);
  const head = sorted.slice(0, max);
  const rest = sorted.slice(max).reduce((a, [, v]) => a + v, 0);
  if (rest > 0) head.push(['기타', rest]);
  if (!head.length) return '<div class="tip-desc">없음</div>';
  return (
    '<table class="tip-table">' +
    head
      .map(([k, v]) => {
        const pct = tot > 0 ? (v / tot) * 100 : 0;
        return `<tr><td>${esc(k)}</td><td>${fmt(v)}</td><td class="pct">${pct >= 1 ? pct.toFixed(0) + '%' : pct >= 0.1 ? pct.toFixed(1) + '%' : '<0.1%'}</td><td><i class="bar" style="width:${Math.max(2, pct * 0.6)}px"></i></td></tr>`;
      })
      .join('') +
    '</table>'
  );
}

function bySite(sites: Site[], k: keyof Site): [string, number][] {
  return sites.map((x) => [x.name, Number(x[k])]);
}

function sparkline(values: number[], w = 220, h = 40): string {
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const pts = values.map((v, i) => `${((i / (values.length - 1)) * w).toFixed(1)},${(h - ((v - min) / (max - min || 1)) * h).toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><polyline points="${pts}" fill="none" stroke="#7fb8ff" stroke-width="1.6"/></svg>`;
}

export function populationDetail(tl: Timeline, day: number): string {
  const now = tl.at(day);
  const before = tl.at(Math.max(0, day - DAYS_PER_YEAR));
  const dv = (k: keyof Snapshot['vital']) => (now.vital[k] ?? 0) - (before.vital[k] ?? 0);
  const womb = dv('birthsWomb');
  const natural = dv('birthsNatural');
  const thawed = dv('thawed');
  const deaths = dv('deaths');
  const agingDeaths = dv('deathsAging');
  const span = Math.min(10, day / DAYS_PER_YEAR);
  const series: number[] = [];
  for (let i = 0; i <= 40; i++) series.push(tl.at(Math.max(0, day - span * DAYS_PER_YEAR * (1 - i / 40))).awake);
  const p = now.population;
  return `<div class="tip-h">${statIcon('people')} 인구 <b>${fmtInt(now.awake)}명</b> 깨어 있음</div>
  <table class="tip-table">
    <tr><td>성인</td><td>${fmtInt(p.adults)}</td><td>아동</td><td>${fmtInt(p.children)}</td></tr>
    <tr><td>노년</td><td>${fmtInt(p.elderly)}</td><td>동면</td><td>${fmtInt(p.dormant)}</td></tr>
  </table>
  <div class="tip-sub">지난 1년 증감</div>
  <table class="tip-table">
    <tr><td>인공자궁 출생</td><td class="up">+${fmtInt(womb)}</td></tr>
    <tr><td>자연 출생</td><td class="up">+${fmtInt(natural)}</td></tr>
    <tr><td>동면 해제</td><td class="up">+${fmtInt(thawed)}</td></tr>
    <tr><td>사망${agingDeaths > 0.5 ? ` <span class="muted">(노화 ${fmtInt(agingDeaths)})</span>` : ''}</td><td class="down">−${fmtInt(deaths)}</td></tr>
    <tr class="tot-row"><td>깨어 있는 인구 증감</td><td>${fmtDelta(now.awake - before.awake)}</td></tr>
  </table>
  <div class="tip-sub">최근 ${span.toFixed(span < 1 ? 1 : 0)}년 추이</div>${sparkline(series)}
  <div class="tip-desc">도착 이후 누적: 출생 ${fmtInt(now.vital.birthsWomb + now.vital.birthsNatural)}명, 사망 ${fmtInt(now.vital.deaths)}명</div>`;
}

export function energyDetail(snap: Snapshot): string {
  const use = Object.values(snap.energyUse).reduce((a, b) => a + b, 0);
  return `<div class="tip-h">${statIcon('energy')} 에너지 생산 <b>${fmtPower(snap.energyW)}</b></div>
  <div class="tip-sub">생산처</div>${table(bySite(snap.sites, 'energyProdW'), fmtPower, snap.energyW)}
  <div class="tip-sub">소비처</div>${table(bySite(snap.sites, 'energyUseW'), fmtPower, use)}
  <div class="tip-sub">용도</div>${table(Object.entries(snap.energyUse), fmtPower, use)}`;
}

export function resourceDetail(snap: Snapshot): string {
  const use = Object.values(snap.resourceUse).reduce((a, b) => a + b, 0);
  const tpy = (n: number) => `${fmtKo(n)} t`;
  return `<div class="tip-h">${statIcon('resource')} 자원 생산 <b>${fmtTons(snap.productionTpy)}/년</b></div>
  <div class="tip-sub">생산처</div>${table(bySite(snap.sites, 'resProdTpy'), tpy, snap.productionTpy)}
  <div class="tip-sub">소비처</div>${table(bySite(snap.sites, 'resUseTpy'), tpy, use)}
  <div class="tip-sub">용도</div>${table(Object.entries(snap.resourceUse), tpy, use)}`;
}

export function industryDetail(snap: Snapshot): string {
  const tpy = (n: number) => `${fmtKo(n)} t`;
  return `<div class="tip-h">${statIcon('industry')} 산업 생산 <b>${fmtTons(snap.industryOutTpy)}/년</b></div>
  <div class="tip-desc">산업 설비 규모 ${fmtTons(snap.industryT)}</div>
  <div class="tip-sub">생산처</div>${table(bySite(snap.sites, 'indOutTpy'), tpy, snap.industryOutTpy)}
  <div class="tip-sub">소비처</div>${table(bySite(snap.sites, 'indUseTpy'), tpy, snap.industryOutTpy)}
  <div class="tip-sub">용도</div>${table(Object.entries(snap.industryUse), tpy, snap.industryOutTpy)}`;
}

export function droneDetail(snap: Snapshot): string {
  return `<div class="tip-h">${statIcon('drone')} 드론 <b>${fmtInt(snap.drones)}기</b></div>
  <div class="tip-sub">배치</div>${table(bySite(snap.sites, 'drones'), (n) => `${fmtKo(n)}기`, snap.drones)}`;
}

export function dateDetail(rec: PlayRecord): string {
  return `<div class="tip-h">날짜</div><div class="tip-desc">AD는 지구 연월일이다. 개척력은 도착일(${esc(rec.start.arrivalDate)})을 0년 0일로 하고 지구년과 일로 센다.</div>`;
}
