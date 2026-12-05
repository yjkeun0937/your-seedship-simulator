// 헤드리스 시뮬레이터 리포트(HTML 한 장). 판마다 월별 요약을 받아 지표 표와 꺾은선 차트를 그린다.
// 색: 데이터 시각화 기본 팔레트(범주 8색, 고정 순서). 9번째 판부터는 회색 '기타'로 접는다.

import type { MonthSummary } from '../src/sim/types';

export interface RunSummary {
  label: string;
  system: string;
  year: number;
  seed: number;
  ending: string;
  endYear: number;
  ms: number;
  pop: Record<string, number>;
  peak: number;
  peakYear: number;
  energyEnd: number;
  bodies: number;
  bases: number;
  tech: number;
  /** 연구: 100년 값, 마지막 값, 마지막 보너스 b */
  research?: { y100: number; end: number; bonus: number };
  leapYears?: number[];
  crises: number;
  events: Record<string, number>;
  highlights: string[];
}

const LIGHT = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
const DARK = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'];

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const fmt = (v: number) => {
  const a = Math.abs(v);
  if (a >= 1e9) return `${(v / 1e9).toFixed(1)}G`;
  if (a >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (a >= 1e4) return `${(v / 1e3).toFixed(0)}k`;
  if (a >= 1e3) return `${(v / 1e3).toFixed(1)}k`;
  return v >= 10 ? v.toFixed(0) : v.toFixed(2);
};

interface Metric {
  id: string;
  title: string;
  unit: string;
  log?: boolean;
  get: (x: MonthSummary) => number;
}

const METRICS: Metric[] = [
  { id: 'pop', title: '깨어 있는 인구', unit: '명', log: true, get: (x) => x.pop[0] + x.pop[1] + x.pop[2] },
  { id: 'energy', title: '에너지 생산', unit: 'kW', log: true, get: (x) => x.energy[0] },
  { id: 'drones', title: '드론', unit: '대', log: true, get: (x) => x.labor[1] },
  { id: 'bodies', title: '거점이 있는 천체 수', unit: '개', get: (x) => x.bodies },
  { id: 'morale', title: '사기', unit: '0~1', get: (x) => x.society[0] },
  { id: 'tech', title: '기술 수준(도약 진행 포함)', unit: 'T', get: (x) => x.tech },
  { id: 'research', title: '연구 누적', unit: 'RP', log: true, get: (x) => Math.max(1, x.research?.[0] ?? 0) },
];

export function buildReport(title: string, runs: RunSummary[], series: MonthSummary[][]): string {
  // 연 단위로 줄인다(12개월마다 한 점)
  const yearly = series.map((ser) => ser.filter((_, i) => i % 12 === 11));
  const data = METRICS.map((m) => ({ ...m, runs: yearly.map((ys) => ys.map((x) => m.get(x))) }));
  const table = runs
    .map(
      (r, i) => `<tr><td><span class="sw" style="background:var(--s${Math.min(i, 8)})"></span>${esc(r.label)}</td><td>${esc(r.ending)} (${r.endYear}년)</td>
<td class="n">${fmt(r.pop.y10 ?? 0)}</td><td class="n">${fmt(r.pop.y50 ?? 0)}</td><td class="n">${fmt(r.pop.y100 ?? 0)}</td><td class="n">${fmt(r.pop.y200 ?? 0)}</td><td class="n">${fmt(r.pop.y400 ?? 0)}</td>
<td class="n">${fmt(r.peak)} (${r.peakYear}년)</td><td class="n">${fmt(r.energyEnd)}</td><td class="n">${r.bodies}</td><td class="n">${r.bases}</td><td class="n">T${r.tech.toFixed(1)}${r.leapYears?.length ? ` (도약 ${r.leapYears.join('·')}년)` : ''}</td><td class="n">${r.research ? `${fmt(r.research.end)} (b ${r.research.bonus.toFixed(3)})` : '—'}</td><td class="n">${r.crises}</td><td class="n">${(r.ms / 1000).toFixed(1)}s</td></tr>`,
    )
    .join('\n');
  const evKinds = [...new Set(runs.flatMap((r) => Object.keys(r.events)))].sort();
  const evTable = runs
    .map((r) => `<tr><td>${esc(r.label)}</td>${evKinds.map((k) => `<td class="n">${r.events[k] ?? 0}</td>`).join('')}</tr>`)
    .join('\n');
  const highlights = runs
    .slice(0, 8)
    .map((r) => `<details><summary>${esc(r.label)} — 주요 사건 ${r.highlights.length}개</summary><ul>${r.highlights.map((h) => `<li>${esc(h)}</li>`).join('')}</ul></details>`)
    .join('\n');
  const colorVars = (arr: string[]) => arr.map((c, i) => `--s${i}:${c};`).join('') + '--s8:#9a9a9a;';
  return `<!DOCTYPE html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>
.viz-root{color-scheme:light;--surface-1:#ffffff;--surface-2:#f6f6f4;--text-primary:#191919;--text-secondary:#666666;--grid:#e6e6e2;--axis:#bdbdb8;${colorVars(LIGHT)}}
@media (prefers-color-scheme: dark){:root:where(:not([data-theme="light"])) .viz-root{color-scheme:dark;--surface-1:#191919;--surface-2:#222220;--text-primary:#efefef;--text-secondary:#9c9c9c;--grid:#2e2e2c;--axis:#4a4a46;${colorVars(DARK)}}}
:root[data-theme="dark"] .viz-root{color-scheme:dark;--surface-1:#191919;--surface-2:#222220;--text-primary:#efefef;--text-secondary:#9c9c9c;--grid:#2e2e2c;--axis:#4a4a46;${colorVars(DARK)}}
body{margin:0}
.viz-root{background:var(--surface-1);color:var(--text-primary);font:14px/1.5 system-ui,-apple-system,"Apple SD Gothic Neo","Noto Sans KR",sans-serif;padding:24px;min-height:100vh;box-sizing:border-box}
h1{font-size:20px;margin:0 0 4px} h2{font-size:16px;margin:28px 0 8px} p.sub{color:var(--text-secondary);margin:0 0 16px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(420px,1fr));gap:16px}
.card{background:var(--surface-2);border-radius:10px;padding:12px 14px}
.card h3{font-size:13px;font-weight:600;margin:0 0 6px}
.legend{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:12px;color:var(--text-secondary);margin:0 0 8px}
.sw{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:5px;vertical-align:-1px}
table{border-collapse:collapse;font-size:12px;width:100%} th,td{padding:4px 8px;border-bottom:1px solid var(--grid);text-align:left;white-space:nowrap}
th{color:var(--text-secondary);font-weight:600} td.n{text-align:right;font-variant-numeric:tabular-nums}
.tablewrap{overflow-x:auto}
svg text{fill:var(--text-secondary);font-size:11px}
.tip{position:fixed;pointer-events:none;background:var(--surface-1);color:var(--text-primary);border:1px solid var(--axis);border-radius:8px;padding:6px 8px;font-size:12px;box-shadow:0 2px 8px rgba(0,0,0,.15);display:none;z-index:9}
details{margin:4px 0} summary{cursor:pointer} ul{margin:4px 0 8px 18px;padding:0;font-size:12px}
</style></head>
<body><div class="viz-root">
<h1>${esc(title)}</h1>
<p class="sub">판 ${runs.length}개 · 연 단위 점(12개월마다) · 로그 축은 표시됨 · 차트 위에 마우스를 올리면 그해 값</p>
<div class="legend">${runs.map((r, i) => `<span><span class="sw" style="background:var(--s${Math.min(i, 8)})"></span>${esc(r.label)}</span>`).join('')}${runs.length > 8 ? '<span>(9번째 판부터 회색)</span>' : ''}</div>
<div class="grid" id="charts"></div>
<h2>판별 지표</h2>
<div class="tablewrap"><table><thead><tr><th>판</th><th>결말</th><th>10년</th><th>50년</th><th>100년</th><th>200년</th><th>400년</th><th>최대 인구</th><th>마지막 에너지(kW)</th><th>천체</th><th>거점</th><th>기술</th><th>연구(b)</th><th>위기</th><th>계산</th></tr></thead><tbody>${table}</tbody></table></div>
<h2>사건 종류별 횟수</h2>
<div class="tablewrap"><table><thead><tr><th>판</th>${evKinds.map((k) => `<th>${esc(k)}</th>`).join('')}</tr></thead><tbody>${evTable}</tbody></table></div>
<h2>주요 사건(판별)</h2>
${highlights}
<div class="tip" id="tip"></div>
</div>
<script>
const DATA = ${JSON.stringify(data.map((d) => ({ id: d.id, title: d.title, unit: d.unit, log: !!d.log, runs: d.runs.map((r) => r.map((v) => Math.round(v * 1000) / 1000)) })))};
const LABELS = ${JSON.stringify(runs.map((r) => r.label))};
const fmt = ${fmt.toString()};
const W = 420, H = 220, M = { l: 48, r: 12, t: 10, b: 26 };
const root = document.getElementById('charts');
const tip = document.getElementById('tip');
for (const d of DATA) {
  const card = document.createElement('div'); card.className = 'card';
  card.innerHTML = '<h3>' + d.title + ' <span style="font-weight:400;color:var(--text-secondary)">(' + d.unit + (d.log ? ', 로그 축' : '') + ')</span></h3>';
  const n = Math.max(...d.runs.map((r) => r.length));
  const all = d.runs.flat().filter((v) => isFinite(v));
  let lo = d.log ? Math.max(1, Math.min(...all.filter((v) => v > 0))) : Math.min(0, ...all);
  let hi = Math.max(...all, d.log ? 10 : 1);
  if (d.log) { lo = Math.pow(10, Math.floor(Math.log10(lo))); hi = Math.pow(10, Math.ceil(Math.log10(hi))); }
  const x = (i) => M.l + (i / Math.max(1, n - 1)) * (W - M.l - M.r);
  const y = (v) => d.log ? H - M.b - (Math.log10(Math.max(v, lo)) - Math.log10(lo)) / (Math.log10(hi) - Math.log10(lo)) * (H - M.t - M.b) : H - M.b - (v - lo) / (hi - lo || 1) * (H - M.t - M.b);
  let g = '';
  const intAxis = !d.log && hi - lo > 2 && hi <= 50;
  if (intAxis) hi = Math.ceil(hi);
  const ticks = d.log ? Array.from({ length: Math.round(Math.log10(hi / lo)) + 1 }, (_, k) => lo * Math.pow(10, k)) : intAxis ? Array.from(new Set([0, 0.25, 0.5, 0.75, 1].map((t) => Math.round(lo + t * (hi - lo))))) : [0, 0.25, 0.5, 0.75, 1].map((t) => lo + t * (hi - lo));
  for (const t of ticks) g += '<line x1="' + M.l + '" x2="' + (W - M.r) + '" y1="' + y(t) + '" y2="' + y(t) + '" stroke="var(--grid)"/><text x="' + (M.l - 6) + '" y="' + (y(t) + 4) + '" text-anchor="end">' + fmt(t) + '</text>';
  for (const yr of [0, 100, 200, 300, 400]) if (yr <= n) g += '<text x="' + x(Math.max(0, yr - 1)) + '" y="' + (H - 8) + '" text-anchor="' + (yr === 0 ? 'start' : yr >= n ? 'end' : 'middle') + '">' + yr + '년</text>';
  d.runs.forEach((r, ri) => {
    const pts = r.map((v, i) => x(i).toFixed(1) + ',' + y(v).toFixed(1)).join(' ');
    g += '<polyline fill="none" stroke="var(--s' + Math.min(ri, 8) + ')" stroke-width="2" stroke-linejoin="round" points="' + pts + '"/>';
  });
  g += '<line id="ch-' + d.id + '" y1="' + M.t + '" y2="' + (H - M.b) + '" stroke="var(--axis)" visibility="hidden"/>';
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H); svg.setAttribute('width', '100%'); svg.innerHTML = g;
  svg.addEventListener('mousemove', (e) => {
    const r = svg.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width * W;
    const i = Math.max(0, Math.min(n - 1, Math.round((px - M.l) / (W - M.l - M.r) * (n - 1))));
    const ch = svg.querySelector('#ch-' + d.id); ch.setAttribute('x1', x(i)); ch.setAttribute('x2', x(i)); ch.setAttribute('visibility', 'visible');
    tip.style.display = 'block'; tip.style.left = (e.clientX + 14) + 'px'; tip.style.top = (e.clientY + 10) + 'px';
    tip.innerHTML = '<b>' + (i + 1) + '년</b><br>' + d.runs.map((rr, ri) => rr[i] === undefined ? '' : '<span class="sw" style="background:var(--s' + Math.min(ri, 8) + ')"></span>' + LABELS[ri] + ': ' + fmt(rr[i])).filter(Boolean).join('<br>');
  });
  svg.addEventListener('mouseleave', () => { tip.style.display = 'none'; svg.querySelector('#ch-' + d.id).setAttribute('visibility', 'hidden'); });
  card.appendChild(svg); root.appendChild(card);
}
</script>
</body></html>`;
}
