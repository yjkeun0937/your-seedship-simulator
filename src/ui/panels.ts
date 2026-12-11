// v0.13 거점 상세 상자(기획서 19-2), 천체 정보, '개척상황' 목록. 보기 상태(재생 커서 달)를 그린다.

import { BASES, FAC } from '../sim/data';
import type { Base, SimState } from '../sim/types';
import { adDate, num } from '../narrate/brief';
import { h } from './dom';
import { attachTip, esc } from './tooltip';
import { CAT_COLOR, CAT_NAME } from './icons';
import { baseHead, bodyInfo, facilityTip, facView, LIMIT_NAME, siteTip, spaceSegs, traceHtml, type SpaceSeg } from './details';
import { siteFrac, siteTarget } from './sites';
import { PROJ_NAME, SPEED_NAME, projectLine, starLine } from '../sim/projects';

/** 6px 미만(막대 340px 기준 약 1.8%)은 '기타 n'으로 묶는다 */
const MIN_W = 0.018;

export function spaceBar(v: SimState, b: Base, cls = ''): HTMLElement {
  const segs = spaceSegs(v, b);
  const bar = h('div', { class: `spacebar ${cls}` });
  const small: SpaceSeg[] = [];
  const put = (sg: SpaceSeg) => {
    const el = h('span', { class: `seg ${sg.kind}`, style: `width:${(sg.w * 100).toFixed(2)}%;${sg.kind === 'free' ? '' : `--c:${sg.color}`}` });
    attachTip(el, sg.tip);
    bar.append(el);
  };
  for (const sg of segs) {
    if (sg.w < MIN_W && sg.kind !== 'free') small.push(sg);
    else if (sg.kind !== 'free') put(sg);
  }
  if (small.length) {
    const w = small.reduce((a, x) => a + x.w, 0);
    const el = h('span', { class: 'seg other', style: `width:${(w * 100).toFixed(2)}%` });
    attachTip(el, () => `<b>기타 ${small.length}</b><ul class="tip-list">${small.map((x) => `<li>${x.tip().match(/<b>([^<]*)<\/b>/)?.[1] ?? x.key}</li>`).join('')}</ul>`);
    bar.append(el);
  }
  const free = segs.find((x) => x.kind === 'free');
  if (free) put(free);
  return bar;
}

function bodyBar(v: SimState, b: Base): HTMLElement | null {
  const body = v.world.bodies[b.body];
  if (!body || b.loc !== 'surface') return null;
  const same = v.bases.filter((x) => x.body === b.body && x.loc === 'surface');
  if (same.length < 2) return null;
  const bar = h('div', { class: 'spacebar body' });
  const total = Math.max(1, body.space);
  for (const x of same) {
    const el = h('span', { class: `seg fac${x.id === b.id ? ' me' : ''}`, style: `width:${Math.max(0.6, (x.space / total) * 100).toFixed(2)}%;--c:${x.id === b.id ? '#7fb8ff' : '#4d6a95'}` });
    attachTip(el, () => `<b>${esc(x.name)}</b><br>공간 ${num(x.space)} (천체 공간의 ${((x.space / total) * 100).toFixed(1)}%)`);
    bar.append(el);
  }
  return h('div', { class: 'bar-wrap' }, h('small', { class: 'muted' }, `천체 공간 ${num(same.reduce((a, x) => a + x.space, 0))} / ${num(total)}`), bar);
}

export interface PanelCtx {
  onClose: () => void;
  onFocus: () => void;
}

export function baseDetailEl(v: SimState, b: Base, ctx: PanelCtx): HTMLElement {
  const close = h('button', { class: 'btn icon small', title: '닫기', 'aria-label': '닫기' }, '×');
  close.addEventListener('click', ctx.onClose);
  const focus = h('button', { class: 'btn small ghost', title: '이 거점을 화면 가운데에 두고 따라간다' }, '따라가기');
  focus.addEventListener('click', ctx.onFocus);
  const head = baseHead(v, b);
  const el = h('div', { class: 'infobox' },
    h('header', {}, h('h3', {}, b.name), focus, close),
    ...head.map((x) => h('p', { class: 'small' }, x)));
  const bb = bodyBar(v, b);
  if (bb) el.append(bb);
  const used = Object.values(b.fac).reduce((a, f) => a + f.cap * FAC[f.type].space, 0) + (b.kind === 'ship' ? v.people.dormant : 0);
  el.append(h('div', { class: 'bar-wrap' }, h('small', { class: 'muted' }, `거점 공간 ${num(used)} / ${num(b.space)}${b.space < b.maxSpace ? ` (최대 ${b.maxSpace >= 1e11 ? '제한 없음' : num(b.maxSpace)})` : ''}`), spaceBar(v, b)));
  // 분류 범례(있는 것만)
  const cats = [...new Set(Object.values(b.fac).map((f) => FAC[f.type].cat))];
  el.append(h('div', { class: 'cat-legend' }, ...cats.map((c) => h('span', {}, h('i', { style: `background:${CAT_COLOR[c]}` }), CAT_NAME[c])), h('span', {}, h('i', { class: 'hatch' }), '공사'), h('span', {}, h('i', { class: 'idle' }), '쉬는 몫')));
  // 시설 목록
  const facs = Object.values(b.fac).filter((f) => f.cap > 0.001).sort((x, y) => facView(v, b, y).space - facView(v, b, x).space);
  if (facs.length) {
    const tb = h('table', { class: 'fac-table' }, h('thead', {}, h('tr', {}, h('th', {}, '시설'), h('th', {}, '용량'), h('th', {}, '가동'), h('th', {}, ''))));
    const body = h('tbody');
    for (const f of facs) {
      const d = FAC[f.type];
      const tr = h('tr', {}, h('td', {}, h('i', { class: 'dot', style: `background:${CAT_COLOR[d.cat]}` }), d.name), h('td', {}, num(f.cap)), h('td', {}, `${Math.round(f.active * 100)}%`), h('td', { class: 'muted small' }, f.limit && f.active < 0.999 ? LIMIT_NAME[f.limit] ?? f.limit : ''));
      attachTip(tr, () => facilityTip(v, b, f));
      body.append(tr);
    }
    tb.append(body);
    el.append(h('details', { class: 'sec', open: true, 'data-key': 'info:facs' }, h('summary', {}, `시설 ${facs.length}종`), tb));
  }
  // 공사 중
  const sites = v.sites.filter((x) => x.base === b.id);
  if (sites.length) {
    const ul = h('ul', { class: 'site-list' });
    for (const st of sites) {
      const li = h('li', {}, h('span', { class: 'prog', style: `--p:${(siteFrac(st) * 100).toFixed(0)}%` }), siteTarget(st), h('small', { class: 'muted' }, ` · ${st.phase === 'gather' ? '자재 모으는 중' : `${Math.ceil(st.monthsLeft)}개월 남음`}`));
      attachTip(li, () => siteTip(v, st));
      ul.append(li);
    }
    el.append(h('details', { class: 'sec', open: true, 'data-key': 'info:sites' }, h('summary', {}, `공사 중 ${sites.length}`), ul));
  }
  // 최근 결정과 이유(왜? = 추적)
  const decs = v.decisions.filter((d) => d.m <= v.m && d.what.startsWith(b.name)).slice(-8).reverse();
  if (decs.length) {
    const ul = h('ul', { class: 'dec-list' });
    for (const d of decs) {
      const why = h('details', { class: 'why', 'data-key': `dec:${d.m}:${d.what}` }, h('summary', {}, '왜?'));
      why.innerHTML += `<p>${esc(d.why)}</p>${d.score !== undefined ? `<p class="muted">점수 ${num(d.score)}</p>` : ''}${traceHtml(d.trace)}`;
      ul.append(h('li', {}, h('span', { class: 'muted small' }, adDate(v, d.m)), ' ', d.what.slice(b.name.length).replace(/^[:\s]+/, ''), why));
    }
    el.append(h('details', { class: 'sec', 'data-key': 'info:decs' }, h('summary', {}, '최근 결정'), ul));
  }
  return el;
}

export function bodyDetailEl(v: SimState, id: string, ctx: PanelCtx): HTMLElement {
  const close = h('button', { class: 'btn icon small', title: '닫기', 'aria-label': '닫기' }, '×');
  close.addEventListener('click', ctx.onClose);
  const focus = h('button', { class: 'btn small ghost' }, '따라가기');
  focus.addEventListener('click', ctx.onFocus);
  const name = id === '__star' ? v.world.spec.star.name : v.world.bodies[id]?.name ?? id;
  const el = h('div', { class: 'infobox' }, h('header', {}, h('h3', {}, name), focus, close));
  const info = h('div', { class: 'small' });
  if (id === '__star') {
    const st = v.world.spec.star;
    info.innerHTML = `<p>${esc(st.type)} · 질량 ${st.massSun} · 광도 ${st.lumSun} · 금속 함량 ${st.metal}</p><p class="muted">${esc(st.desc)}</p>`;
  } else info.innerHTML = bodyInfo(v, id);
  el.append(info);
  const bases = v.bases.filter((b) => b.body === id || (id === '__star' && b.loc === 'star'));
  if (bases.length) el.append(h('p', { class: 'small' }, `거점: ${bases.map((b) => b.name).join(', ')}`));
  const ms = v.missions.filter((x) => x.body === id);
  for (const m of ms) el.append(h('p', { class: 'small warn' }, `탐사 미션: ${m.phase === 'build' ? '탐사선 제작' : m.phase === 'travel' ? '이동' : '조사'} 중 · ${m.left}개월 남음`));
  return el;
}

/** '개척상황' 탭의 대사업·외부 항성계 칸(v0.15, 3-4·6장) */
function megaEl(v: SimState): HTMLElement | null {
  const list = v.projects ?? [];
  const ps = v.proj;
  const stars = v.stars ?? [];
  if (!list.length && !ps?.done.length && !stars.some((x) => x.status !== 'seen')) {
    return stars.length ? h('div', { class: 'colony-mega' }, h('h4', {}, '외부 항성계'), h('p', { class: 'small muted' }, stars.map((x) => starLine(x)).join(' · '))) : null;
  }
  const el = h('div', { class: 'colony-mega' });
  el.append(h('h4', {}, `대사업${ps ? ` · 속도 ${SPEED_NAME[ps.speed]}${(ps.pauseUntil ?? -1) > v.m ? '(멈춤)' : ''}` : ''}`));
  for (const p of list) el.append(h('p', { class: 'small' }, projectLine(v, p)));
  if (ps?.done.length) el.append(h('p', { class: 'small muted' }, `완료: ${ps.done.map((d) => (d.kind === 'launcher' || d.kind === 'elevator' ? `${v.world.bodies[d.body]?.name ?? d.body} ${PROJ_NAME[d.kind]}` : PROJ_NAME[d.kind])).join(', ')}${ps.probes ? ` · 탐사선 ${ps.probes}척` : ''}${ps.seeds ? ` · 씨앗선 ${ps.seeds}척` : ''}`));
  const lastVote = ps?.votes[ps.votes.length - 1];
  if (lastVote) el.append(h('p', { class: 'small muted' }, `최근 결의: ${lastVote.label} — 찬성 ${lastVote.rate.toFixed(1)}%(기준 ${lastVote.need}%) ${lastVote.pass ? '통과' : '부결'}`));
  if (stars.length) {
    el.append(h('h4', {}, '외부 항성계'));
    for (const st of [...stars].sort((a, b) => a.dist - b.dist)) el.append(h('p', { class: `small${st.status === 'data' ? '' : ' muted'}` }, starLine(st)));
  }
  return el;
}

/** '개척상황' 탭: 거점별 공간 막대 */
export function colonyEl(v: SimState, onPick: (id: string) => void): HTMLElement {
  const wrap = h('div', { class: 'colony' });
  const mega = megaEl(v);
  if (mega) wrap.append(mega);
  const list = [...v.bases].sort((a, b) => b.residents - a.residents || b.space - a.space);
  for (const b of list) {
    const body = v.world.bodies[b.body];
    const name = h('button', { class: 'linklike' }, b.name);
    name.addEventListener('click', () => onPick(b.id));
    const sites = v.sites.filter((x) => x.base === b.id).length;
    wrap.append(h('div', { class: 'colony-row' },
      h('div', { class: 'colony-head' }, name, h('small', { class: 'muted' }, ` ${BASES[b.kind].name} · ${body?.name ?? ''}${b.loc === 'orbit' ? ' 궤도' : ''} · 사람 ${num(b.residents)} · 공간 ${num(b.space)}${sites ? ` · 공사 ${sites}` : ''}`)),
      spaceBar(v, b, 'thin')));
  }
  const nb = v.sites.filter((x) => x.kind === 'newbase');
  if (nb.length) wrap.append(h('p', { class: 'small muted' }, `세우는 중인 새 거점: ${nb.map((x) => `${v.world.bodies[x.body ?? '']?.name ?? x.body} ${BASES[x.baseKind ?? 'outpost'].name}(${x.phase === 'travel' ? `이동 ${x.travelLeft}개월` : x.phase === 'gather' ? '자재 모으는 중' : `${Math.ceil(x.monthsLeft)}개월 남음`})`).join(', ')}`));
  const ms = v.missions;
  if (ms.length) wrap.append(h('p', { class: 'small muted' }, `탐사 미션: ${ms.map((x) => `${v.world.bodies[x.body]?.name ?? x.body}(${x.phase === 'build' ? '탐사선 제작' : x.phase === 'travel' ? '이동' : '조사'} ${x.left}개월)`).join(', ')}`));
  return wrap;
}
