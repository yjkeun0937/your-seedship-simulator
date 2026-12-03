// 3D 화면 왼쪽 아래 정보 상자: 누른 천체나 구조물 하나의 상세 내용

import { STAR_BODY, type PlayRecord, type Site } from '../core/types';
import type { Snapshot } from '../core/timeline';
import { fmtInt, fmtKo, fmtPower } from './dom';
import { siteDetailHtml, sumSites } from './siteDetail';
import type { Selection } from './three/system3d';
import { esc } from './tooltip';

function sitesTable(sites: Site[]): string {
  if (!sites.length) return '<div class="tip-desc">시설이 없다.</div>';
  const row = (name: string, kind: string, t: ReturnType<typeof sumSites>, cls = '') =>
    `<tr class="${cls}"><td>${esc(name)}</td><td>${esc(kind)}</td><td>${fmtInt(t.population)}</td><td>${fmtKo(t.drones)}</td><td><span class="up">▲${fmtPower(t.energyProdW)}</span><br><span class="down">▼${fmtPower(t.energyUseW)}</span></td><td><span class="up">▲${fmtKo(t.resProdTpy)}</span><br><span class="down">▼${fmtKo(t.resUseTpy)}</span></td><td><span class="up">▲${fmtKo(t.indOutTpy)}</span><br><span class="down">▼${fmtKo(t.indUseTpy)}</span></td></tr>`;
  return `<table class="tip-table info-table">
    <tr><th>시설</th><th>종류</th><th>인원</th><th>드론</th><th>에너지</th><th>자원 (t/년)</th><th>산업 (t/년)</th></tr>
    ${sites.map((x) => row(x.name, x.kind, sumSites([x]))).join('')}
    ${sites.length > 1 ? row('합계', '', sumSites(sites), 'tot-row') : ''}
  </table>`;
}

const ENV_LABEL: Record<string, [string, string]> = {
  pressure_bar: ['기압', ' bar'],
  n2_pct: ['질소', '%'],
  o2_pct: ['산소', '%'],
  o2_bar: ['산소 분압', ' bar'],
  co2_pct: ['이산화탄소', '%'],
  temp_c: ['평균 기온', '°C'],
  ocean_pct: ['바다', '%'],
  ozone: ['오존층', ''],
  life: ['생물권', ''],
};

/** 0.2: 천체의 현재 환경(도착 당시 설명보다 우선) */
function envTable(env: Record<string, number | string> | undefined): string {
  if (!env || !Object.keys(env).length) return '';
  const fmt = (v: number | string) =>
    typeof v === 'number' ? (Number.isInteger(v) || Math.abs(v) >= 100 ? String(Math.round(v)) : Math.abs(v) >= 1 ? v.toFixed(1) : v === 0 ? '0' : v.toPrecision(2)) : v;
  const items = Object.entries(env)
    .map(([k, v]) => {
      const [name, unit] = ENV_LABEL[k] ?? [k, ''];
      return `<span>${esc(name)} <b>${esc(String(fmt(v)))}${unit}</b></span>`;
    })
    .join('');
  return `<div class="tip-sub">현재 환경</div><div class="env-chips">${items}</div>`;
}

export function infoTitle(rec: PlayRecord, sel: Selection): string {
  if (sel.type === 'star') return rec.system.star.name;
  if (sel.type === 'site') return '시설';
  if (sel.type === 'feature') return rec.system.bodies.find((b) => b.id === sel.body)?.features?.find((f) => f.id === sel.id)?.name ?? sel.id;
  return rec.system.bodies.find((b) => b.id === sel.id)?.name ?? sel.id;
}

export function infoHtml(rec: PlayRecord, snap: Snapshot, sel: Selection): string {
  if (sel.type === 'star') {
    const st = rec.system.star;
    const around = snap.sites.filter((x) => x.body === STAR_BODY);
    return `<b>${esc(st.name)}</b> · ${esc(st.type)} 항성<br>질량 ${st.massSun} M☉ · 광도 ${st.lumSun} L☉<div class="tip-desc">${esc(st.desc)}</div>${around.length ? `<div class="tip-sub">항성 둘레 시설</div>${sitesTable(around)}` : ''}`;
  }
  if (sel.type === 'site') {
    const site = snap.sites.find((x) => x.id === sel.id);
    return site ? siteDetailHtml(rec, site) : '<div class="tip-desc">이 시점에는 없는 시설이다.</div>';
  }
  if (sel.type === 'feature') {
    const b = rec.system.bodies.find((x) => x.id === sel.body);
    const f = b?.features?.find((x) => x.id === sel.id);
    const sites = snap.sites.filter((x) => x.body === sel.body && x.feature === sel.id);
    return `<b>${esc(f?.name ?? sel.id)}</b> · ${esc(f?.kind ?? '')} · ${esc(b?.name ?? '')}<div class="tip-desc">${esc(f?.desc ?? '')}</div>${sitesTable(sites)}`;
  }
  const b = rec.system.bodies.find((x) => x.id === sel.id);
  if (!b) return '';
  const orbit = b.orbitRangeAU ? `${b.orbitRangeAU[0]}~${b.orbitRangeAU[1]} AU` : b.orbitAU ? `${b.orbitAU} AU` : '';
  const moons = rec.system.bodies.filter((m) => m.parent === b.id);
  // 행성은 표면 정착지를 함께, 위성은 그 위성의 시설을 보여 준다(궤도 시설·위성 시설은 각각 눌러서 본다)
  const sites = snap.sites.filter((x) => x.body === b.id && !x.orbital && !x.feature);
  const orbitalCount = snap.sites.filter((x) => x.body === b.id && x.orbital).length;
  const extra = [
    moons.length ? `위성: ${moons.map((m) => esc(m.name)).join(', ')}` : '',
    orbitalCount ? `궤도 시설 ${orbitalCount}곳(각각 눌러서 본다)` : '',
    b.features?.length ? `큰 소행성: ${b.features.map((f) => esc(f.name)).join(', ')}` : '',
  ].filter(Boolean);
  // 0.3.1: 세계 설정의 물리 보조값(행성 등급, 중력, Δv, 농경 가능 면적, 자원)
  const ph = (rec.world?.bodies?.[b.id] ?? {}) as Record<string, unknown>;
  const physLine = [
    typeof ph.class === 'string' && ph.class !== '거대 행성' ? esc(ph.class) : '',
    typeof ph.gravity_g === 'number' ? `중력 ${ph.gravity_g}G` : '',
    typeof ph.dv_surface_orbit_kms === 'number' ? `궤도까지 Δv ${ph.dv_surface_orbit_kms} km/s` : '',
    typeof ph.arable_km2 === 'number' ? `농경 가능 ${fmtKo(ph.arable_km2)} km²` : '',
    Array.isArray(ph.resources) ? `자원: ${(ph.resources as string[]).map(esc).join(', ')}` : '',
  ].filter(Boolean);
  if (physLine.length) extra.push(physLine.join(' · '));
  return `<b>${esc(b.name)}</b> · ${esc(b.typeLabel)}${orbit ? ` · ${orbit}` : ''}${extra.length ? `<br>${extra.join('<br>')}` : ''}
    ${envTable(snap.environment?.[b.id])}
    <div class="tip-desc">${snap.environment?.[b.id] ? '도착 당시: ' : ''}${esc(b.desc)}</div>
    <div class="tip-sub">${b.kind === '소행성대' ? '소행성대 시설' : '표면 시설'}</div>${sitesTable(b.kind === '소행성대' ? snap.sites.filter((x) => x.body === b.id) : sites)}`;
}
