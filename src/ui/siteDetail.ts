// 시설 하나의 상세 내용과 시설 수치 합계(정보 상자·호버 공용).
// 0.2에서 일직선 항성계 화면(systemView.ts)을 없애면서 공용 부분만 이 파일로 옮겼다.

import type { PlayRecord, Site } from '../core/types';
import { fmtInt, fmtKo, fmtPower, fmtTons } from './dom';
import { esc } from './tooltip';

export interface SiteTotals {
  population: number;
  drones: number;
  energyProdW: number;
  energyUseW: number;
  resProdTpy: number;
  resUseTpy: number;
  indOutTpy: number;
  indUseTpy: number;
  industryT: number;
}

export function sumSites(sites: Site[]): SiteTotals {
  const t: SiteTotals = { population: 0, drones: 0, energyProdW: 0, energyUseW: 0, resProdTpy: 0, resUseTpy: 0, indOutTpy: 0, indUseTpy: 0, industryT: 0 };
  for (const x of sites) for (const k of Object.keys(t) as (keyof SiteTotals)[]) t[k] += x[k] ?? 0;
  return t;
}

export function siteDetailHtml(rec: PlayRecord, site: Site): string {
  const body = rec.system.bodies.find((b) => b.id === site.body);
  return `<b>${esc(site.name)}</b> · ${esc(site.kind)}${site.orbital ? ' (궤도)' : ''}<br>위치: ${esc(body?.name ?? (site.body === 'star' ? `${rec.system.star.name} 둘레` : site.body))}
  <table class="tip-table">
    <tr><td>인원</td><td>${site.population > 0 ? fmtInt(site.population) + '명' : '없음'}</td></tr>
    <tr><td>드론</td><td>${fmtKo(site.drones)}기</td></tr>
    <tr><td>에너지</td><td><span class="up">▲ ${fmtPower(site.energyProdW)}</span> <span class="down">▼ ${fmtPower(site.energyUseW)}</span></td></tr>
    <tr><td>자원</td><td><span class="up">▲ ${fmtTons(site.resProdTpy)}</span> <span class="down">▼ ${fmtTons(site.resUseTpy)}</span> /년</td></tr>
    <tr><td>산업</td><td><span class="up">▲ ${fmtTons(site.indOutTpy)}</span> <span class="down">▼ ${fmtTons(site.indUseTpy)}</span> /년</td></tr>
    <tr><td>산업 설비</td><td>${fmtTons(site.industryT)}</td></tr>
    ${site.foodProdTpy !== undefined && site.foodProdTpy > 0 ? `<tr><td>식량</td><td><span class="up">▲ ${fmtTons(site.foodProdTpy)}</span> /년 <span class="muted">(약 ${fmtInt(site.foodProdTpy / (rec.world?.derived.food?.perCapitaTpy ?? 0.45))}명분)</span></td></tr>` : ''}
  </table>${site.note ? `<div class="tip-desc">${esc(site.note)}</div>` : ''}`;
}
