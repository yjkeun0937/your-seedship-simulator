// 게임 화면(v0.13). 기획: 통합 기획서 19장, `claude/v0.12-기획.md` 2·6장.
// - 맨 위: 상단 바(19-1). 칸에 마우스를 올리면 펼침, 누르면 고정. 사회 숫자는 숫자마다 만든 항과 영향(0.11.1 결정).
// - 가운데: 3D 항성계(보관 브랜치의 0.3.3 화면을 새 엔진에 연결). 천체·거점을 누르면 왼쪽 아래 상세 상자(19-2).
// - 오른쪽 칸(접을 수 있음): 이야기(v0.12 이야기 창 + 사건의 '왜?' 펼침) · 통계(19-3) · 개척상황(거점별 공간 막대).
// - 선택 카드는 3D 화면 아래 가운데에 뜬다. 장(章)은 계산되자마자 코드 사건으로 재생하고 AI 장면은 도착하는 대로 끼운다(결정 1).
// 3D·상세·통계는 재생 커서 달의 '보기 상태'(session.viewAt)를 그린다.

import { freeCallsLeft, loadAi, modelNameOf, PROVIDERS } from '../ai/config';
import { AI_ERROR_TEXT } from '../ai/providers';
import { loadSettings } from '../app/settings';
import { downloadRecord } from '../app/store';
import { log } from '../app/log';
import { BASIC, DERIVED } from '../sim/data';
import { AXES, AXIS_NAME } from '../sim/social';
import { KIND_NAME } from '../sim/story/engine';
import type { CodeEvent, MonthSummary, SimState } from '../sim/types';
import { adDate, dateLabel, num, policyName, sinceArrival, threadsOf } from '../narrate/brief';
import type { Chapter } from '../narrate/record';
import type { PlaySession } from '../narrate/session';
import { openAiSettings } from './aiSettingsView';
import { clear, h, keepDetails } from './dom';
import { choiceLogEl, choiceToastEl, choiceView } from './choiceLog';
import { openLogViewer } from './logViewer';
import { openSettings } from './settingsView';
import { attachTip, esc, hideTip } from './tooltip';
import {
  alertsOf, axisDetail, comfortDetail, energyDetail, foodDetail, foodInfo, laborDetail, laborInfo, popDetail, recent, resDetail, resState, resSum,
  socialDetail, sparkSvg, techDetail, traceHtml, transportDetail, type SocKey,
} from './details';
import { baseDetailEl, bodyDetailEl, colonyEl } from './panels';
import { StatsPanel } from './statsPanel';
import type { Selection, SystemView3D } from './three/system3d';
import { popSplit, researchBonus, researchNeed } from '../sim/model';
import { endingSummary } from '../sim/ending';
import { openModal } from './modal';

/** 재생 속도(개월/초): 1배 1개월/1.5초, 2배 2개월/초, 3배 4개월/초 */
const SPEEDS = [0, 1 / 1.5, 2, 4];
/** 같은 달에 묶어 보이는 늘 있는 사건 */
const ROUTINE = new Set(['complete', 'birth', 'birthFail', 'thaw', 'thawEnd', 'podLoss', 'relocate']);
const PREF = 'seedship.view.v13';
type Tab = '이야기' | '선택 기록' | '통계' | '개척상황';

interface ViewPrefs {
  arrows: boolean;
  orbit: boolean;
  panel: boolean;
  wide: boolean;
  tab: Tab;
  /** 상단 바 추이 그래프 펴기(v0.14.3) */
  trend: boolean;
}

function loadPrefs(): ViewPrefs {
  const def: ViewPrefs = { arrows: true, orbit: true, panel: true, wide: false, tab: '이야기', trend: true };
  try {
    return { ...def, ...JSON.parse(localStorage.getItem(PREF) ?? '{}') };
  } catch {
    return def;
  }
}

function savePrefs(p: ViewPrefs): void {
  try {
    localStorage.setItem(PREF, JSON.stringify(p));
  } catch {
    /* 무시 */
  }
}

export interface PlayScreenOptions {
  session: PlaySession;
  onExit: () => void;
}

export function mountPlay(root: HTMLElement, opts: PlayScreenOptions): () => void {
  const ses = opts.session;
  const rec = ses.rec;
  const settings = loadSettings();
  const prefs = loadPrefs();
  if (window.innerWidth < 900) prefs.panel = false;
  let speed = settings.defaultSpeed as number;
  // 새 판은 멈춘 채로 시작한다(v0.14.1, 기획자 요청): 도착 점검 보고서와 첫 화면을 볼 시간을 준다. 이어서 하기는 그대로 재생
  let playing = rec.chapters.length > 0;
  const lastCh = rec.chapters[rec.chapters.length - 1];
  let cursor = lastCh ? lastCh.from : 0;
  let acc = 0;
  let error: string | null = null;
  let countdown: { left: number; seg: number } | null = null;
  let selected: Selection | null = null;
  let view: { state: SimState; exact: boolean } = ses.viewAt(cursor);
  let viewM = -1;

  // ---------------------------------------------------------------- 뼈대
  const top = h('header', { class: 'p-top' });
  const stage = h('div', { class: 'p-stage' });
  const info = h('div', { class: 'p-info', hidden: true });
  const card = h('div', { class: 'p-card-slot' });
  const toastSlot = h('div', { class: 'p-toast-slot' });
  const br = h('div', { class: 'p-br' }, toastSlot, card);
  const notice = h('div', { class: 'p-notice', hidden: true });
  stage.append(info, br, notice);
  /** 펼침 상태 기억(v0.13.1): 다시 그려도 사용자가 접거나 펼친 상태를 유지한다 */
  const openStore = new Map<string, boolean>();
  const choiceBox = h('div', { class: 'p-choicelog' });
  let autoOnly = false;
  const story = h('section', { class: 'p-story', 'aria-live': 'polite' });
  const side = h('div', { class: 'p-side' });
  const stats = new StatsPanel(() => renderPanel(), openStore);
  const colony = h('div', { class: 'p-colony' });
  const tabs = h('div', { class: 'p-tabs', role: 'tablist' });
  const tabBody = h('div', { class: 'p-tab-body' });
  const right = h('aside', { class: 'p-right' }, tabs, tabBody);
  const main = h('div', { class: 'p-main' }, stage, right);
  const screen = h('div', { class: 'play' }, top, main);
  clear(root);
  root.append(screen);

  // ---------------------------------------------------------------- 3D
  let sys3d: SystemView3D | null = null;
  const stageMsg = h('div', { class: 'p-stage-msg muted' }, '항성계 화면을 여는 중…');
  stage.prepend(stageMsg);
  void import('./three/system3d')
    .then(({ SystemView3D }) => {
      if (destroyed) return;
      try {
        sys3d = new SystemView3D(ses.state.world, {
          onSelect: (sel) => {
            selected = sel;
            renderInfo();
          },
        });
        stageMsg.remove();
        stage.prepend(sys3d.el);
        sys3d.setArrows(prefs.arrows);
        sys3d.setOrbit(prefs.orbit);
        sys3d.setDay(cursor * 30, true);
        sys3d.update(view.state);
      } catch (e) {
        stageMsg.textContent = `3D 항성계를 열 수 없다(${(e as Error)?.message ?? e}). 이야기·통계 칸은 그대로 쓸 수 있다.`;
        log.warn('app', `3D 화면 실패: ${(e as Error)?.message ?? e}`);
      }
    })
    .catch((e) => {
      stageMsg.textContent = `3D 항성계를 불러오지 못했다: ${(e as Error)?.message ?? e}`;
    });

  // ---------------------------------------------------------------- 상단 바
  const menuBtn = h('button', { class: 'btn small', 'aria-label': '메뉴' }, '☰');
  const menu = h('div', { class: 'p-menu', hidden: true });
  const item = (label: string, fn: () => void) => {
    const b = h('button', { class: 'btn small ghost' }, label);
    b.addEventListener('click', () => {
      menu.hidden = true;
      fn();
    });
    return b;
  };
  menu.append(
    item('처음으로', () => opts.onExit()),
    item('설정', () => openSettings({ inGame: true, onClose: (st) => {
      rec.settings.autoDecide = st.autoDecide;
      rec.settings.holdSec = st.holdSec;
      rec.settings.holdInfinite = st.holdInfinite;
      countdown = null;
      render();
    } })),
    item('AI 설정', () => openAiSettings({ onClose: (cfg) => ses.setConfig(cfg) })),
    item('기록 내보내기(.json.gz)', () => void downloadRecord(rec)),
    item('분석용 로그', () => openLogViewer()),
    item('여기서 끝내기', () => confirmEnd()),
  );
  function confirmEnd(): void {
    if (rec.ended) return;
    const md = openModal('여기서 끝내기');
    if (ses.busy) {
      md.body.append(h('p', {}, '지금 이 장을 계산하거나 서술을 받는 중이다. 끝난 뒤에 다시 고른다.'));
      return;
    }
    const yes = h('button', { class: 'btn primary' }, '기록을 맺는다');
    const no = h('button', { class: 'btn' }, '계속 지켜본다');
    yes.addEventListener('click', () => {
      md.close();
      countdown = null;
      playing = true;
      ses.endHere().catch(onErr);
      render();
    });
    no.addEventListener('click', () => md.close());
    md.body.append(h('p', {}, `${adDate(ses.state, ses.state.m)}에서 이 판의 기록을 맺는다. 결말은 '중단'이고, AI가 마지막 장면과 에필로그를 쓴다. 되돌릴 수 없다.`), h('div', { class: 'row' }, no, yes));
  }
  menuBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    menu.hidden = !menu.hidden;
  });
  const closeMenu = (e: MouseEvent) => {
    if (!menu.contains(e.target as Node)) menu.hidden = true;
  };
  document.addEventListener('click', closeMenu);

  // 칸 만들기: 내용은 render마다 바꾸고, 말풍선은 지금 보기 상태로 만든다
  // v0.14.3(기획자 요청): 칸마다 고정 폭(em)이라 숫자 자릿수가 바뀌어도 위치가 흔들리지 않는다.
  // trend가 있는 칸은 펴기 상태에서 추이 그래프를 칸 오른쪽에, 말풍선에서는 제목 아래에 보인다
  const TREND_TIP_N = 37;
  const cell = (label: string, w: number, tip?: () => string, cls = '', trend?: (rs: MonthSummary[]) => number[]) => {
    const val = h('span', { class: 'v' });
    const spark = h('span', { class: 'cell-spark' });
    const lab = h('small', {}, label);
    // v0.14.4(기획자 요청): 추이 그래프를 값 앞에 둔다
    const el = h('span', { class: `p-stat fixed ${cls}${trend ? ' has-trend' : ''}`, style: `--w:${w}em` }, lab, h('span', { class: 'v-row' }, spark, val));
    if (tip) attachTip(el, () => (trend ? withTrend(tip(), trend(recent(rec.series, cursor, TREND_TIP_N))) : tip()));
    return { el, val, spark, trend, lab };
  };
  /** 말풍선 제목(첫 </b>) 아래에 추이 그래프(폭은 상자에 맞추고 높이는 두 줄 정도) */
  const withTrend = (html: string, vals: number[]) => {
    if (vals.length < 2) return html;
    const svgS = sparkSvg(vals, 240, 26, 'spark tip-spark').replace('<svg ', '<svg preserveAspectRatio="none" ');
    const i = html.indexOf('</b>');
    return i < 0 ? svgS + html : `${html.slice(0, i + 4)}<div class="tip-trend">${svgS}<span class="muted small">최근 ${vals.length - 1}개월</span></div>${html.slice(i + 4)}`;
  };
  const V = () => view.state;
  const awakeOf = (rs: MonthSummary[]) => rs.map((x) => x.pop[0] + x.pop[1] + x.pop[2]);
  const RES_ORDER = ['base', 'vol', 'rare', 'fis', 'n2', 'alloy', 'prop', 'fuel', 'ffuel', 'goods', 'parts', 'chip', 'food'];
  const sumOfIds = (rs: MonthSummary[], ids: readonly string[]) => {
    const ix = ids.map((r) => RES_ORDER.indexOf(r));
    return rs.map((x) => ix.reduce((a, i) => a + x.stock[i], 0));
  };
  const cDate = cell('날짜', 7.4, () => `<b>${esc(dateLabel(V(), cursor))}</b><br>${view.exact ? '' : '<span class="warn">이 달의 상세 상태를 다시 만들 수 없어 장 끝 상태를 보인다</span>'}`, 'date');
  const cPop = cell('인구', 14.2, () => popDetail(V(), rec.series), '', awakeOf);
  const cBasic = cell('기본 자원', 7.2, () => resDetail(V(), 'basic', rec.series), '', (rs) => sumOfIds(rs, BASIC));
  const cDerived = cell('파생 자원', 7.2, () => resDetail(V(), 'derived', rec.series), '', (rs) => sumOfIds(rs, DERIVED));
  const cFood = cell('식량', 8.2, () => foodDetail(V()), '', (rs) => sumOfIds(rs, ['food']));
  const cEnergy = cell('에너지', 7.6, () => energyDetail(V()), '', (rs) => rs.map((x) => x.energy[0]));
  const cLabor = cell('관리력', 10, () => laborDetail(V()), 'labor', (rs) => rs.map((x) => 100 * (1 - x.labor[4])));
  const cTech = cell('기술', 9.6, () => techDetail(V(), rec.series));
  const cTrans = cell('추진제', 6, () => transportDetail(V()));
  // 사회(v0.14.3): 지표마다 칸을 나눴다(어느 숫자가 어느 지표인지 바로 보이게)
  const SOC_NAME: Record<SocKey, string> = { morale: '사기', cohesion: '결속', legitimacy: '정당성', polarization: '양극화' };
  const socCells = (['morale', 'cohesion', 'legitimacy', 'polarization'] as SocKey[]).map((k) => cell(SOC_NAME[k], 3.6, () => socialDetail(V(), k), 'soc1'));
  const axCells = AXES.map((k) => cell(AXIS_NAME[k], 3.6, () => axisDetail(V(), k), 'soc1'));
  const cComfort = cell('쾌적', 3.6, () => comfortDetail(V()), 'soc1');
  const cAlert = cell('알림', 3.6, () => {
    const al = alertsOf(V());
    return `<b>알림 ${al.length}</b>${al.length ? `<ul class="tip-list">${al.map((a) => `<li>${esc(a.text)}${a.base ? ' <span class="muted">(누르면 거점으로)</span>' : ''}</li>`).join('')}</ul>` : '<p class="muted">없음</p>'}`;
  }, 'alert');
  cAlert.el.addEventListener('click', () => {
    const a = alertsOf(V()).find((x) => x.base);
    if (a?.base) pickBase(a.base);
  });
  const cAi = cell('AI', 7.8, () => {
    const cfg = loadAi();
    const u = rec.usage;
    return `<b>${esc(PROVIDERS[cfg.provider].name)}</b> · ${esc(modelNameOf(cfg))}<br>호출 ${u.calls} · 입력 ${num(u.input)} · 출력 ${num(u.output)} 토큰 · 약 $${u.costUsd.toFixed(3)} · 코드 문장 ${u.fallbacks}회`;
  });
  const grp = (...els: HTMLElement[]) => h('span', { class: 'p-stat-grp' }, ...els);
  const stats1 = h('div', { class: 'p-stats' }, cDate.el, cPop.el, cBasic.el, cDerived.el, cFood.el, cEnergy.el, cLabor.el, cTech.el, cTrans.el,
    grp(...socCells.map((c) => c.el)), grp(...axCells.map((c) => c.el), cComfort.el), cAlert.el, cAi.el);
  if (prefs.trend) stats1.classList.add('trend');

  // 시간·보기 단추
  const ppBtn = h('button', { class: 'btn small', title: '일시정지·재생 (Space)' });
  ppBtn.addEventListener('click', () => {
    playing = !playing;
    render();
  });
  const speedBtns = [1, 2, 3].map((sp) => {
    const b = h('button', { class: 'btn small', title: `${sp}배속` }, `${sp}×`);
    b.addEventListener('click', () => {
      speed = sp;
      playing = true;
      render();
    });
    return b;
  });
  const skipBtn = h('button', { class: 'btn small', title: '이 장의 끝으로' }, '⏭');
  skipBtn.addEventListener('click', () => {
    const last = rec.chapters[rec.chapters.length - 1];
    if (last) cursor = Math.max(cursor, last.to);
    render();
  });
  const toggle = (label: string, title: string, get: () => boolean, set: (v: boolean) => void) => {
    const b = h('button', { class: 'btn small icon', title, 'aria-pressed': String(get()) }, label);
    b.addEventListener('click', () => {
      set(!get());
      b.setAttribute('aria-pressed', String(get()));
      savePrefs(prefs);
    });
    return b;
  };
  const arrowsBtn = toggle('⇄', '수송 화살표 켜기/끄기', () => prefs.arrows, (v) => {
    prefs.arrows = v;
    sys3d?.setArrows(v);
  });
  const orbitBtn = toggle('◌', '공전 켜기/끄기 (O)', () => prefs.orbit, (v) => {
    prefs.orbit = v;
    sys3d?.setOrbit(v);
  });
  const resetBtn = h('button', { class: 'btn small icon', title: '항성계 화면 처음 시점 (0)' }, '⟲');
  resetBtn.addEventListener('click', () => sys3d?.resetView());
  const panelBtn = toggle('▤', '오른쪽 칸(이야기·통계·개척상황) 열기/닫기', () => prefs.panel, (v) => {
    prefs.panel = v;
    layout();
  });
  const fsBtn = h('button', { class: 'btn small icon', title: '전체 화면 (F)' }, '⛶');
  fsBtn.addEventListener('click', toggleFullscreen);
  const trendBtn = toggle('∿', '상단 바 추이 그래프 펴기/접기', () => prefs.trend, (v) => {
    prefs.trend = v;
    stats1.classList.toggle('trend', v);
    drawTop();
  });
  // v0.14.4(기획자 요청): 추이 단추를 재생 단추 앞으로
  const ctl = h('div', { class: 'p-ctl' }, trendBtn, ppBtn, ...speedBtns, skipBtn, h('span', { class: 'sep' }), arrowsBtn, orbitBtn, resetBtn, panelBtn, fsBtn);
  top.append(h('div', { class: 'p-menu-wrap' }, menuBtn, menu), stats1, ctl);

  function toggleFullscreen(): void {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => undefined);
  }

  function drawTop(): void {
    const v = V();
    cDate.val.textContent = adDate(v, cursor);
    cDate.el.title = sinceArrival(cursor);
    const sp = popSplit(v);
    // v0.14.4(기획자 요청): 사람 + 드론·안드로이드. 동면은 이름 줄로
    cPop.lab.textContent = v.people.dormant ? `인구 · 동면 ${num(v.people.dormant)}` : '인구';
    cPop.val.innerHTML = `${num(sp.awake)} <small>드론 ${num(v.drones)} · 안드로이드 ${num(v.androids)}</small>`;
    const rs = recent(rec.series, cursor, 13);
    for (const [c, ids] of [[cBasic, BASIC], [cDerived, DERIVED]] as const) {
      const arr = sumOfIds(rs, ids);
      const ch = arr.length >= 2 ? arr[arr.length - 1] - arr[arr.length - 2] : 0;
      c.val.innerHTML = `${num(resSum(v, ids))} <small class="${ch < 0 ? 'down' : 'up'}">${ch >= 0 ? '+' : ''}${num(ch)}</small>`;
      c.el.dataset.state = resState(v, ids);
    }
    // 추이 그래프(펴기 상태에서만 그린다)
    for (const c of [cPop, cBasic, cDerived, cFood, cEnergy, cLabor]) c.spark.innerHTML = prefs.trend && c.trend ? sparkSvg(c.trend(rs)) : '';
    const fi = foodInfo(v);
    cFood.val.textContent = `${fi.months.toFixed(fi.months < 10 ? 1 : 0)}개월 · ${Math.round(fi.self * 100)}%`;
    cFood.el.dataset.state = v.shortage.food > 0.005 ? 'bad' : fi.self < 1 && fi.months < 12 ? 'warn' : '';
    cEnergy.val.textContent = `${num(v.energy.prod)}/${num(v.energy.use)}`;
    cEnergy.el.dataset.state = v.op.energyCut > 0 ? 'bad' : '';
    const owLv = v.overwork?.level ?? 0;
    // v0.14.4(기획자 요청): 총량/사용량 ±% (+ 여유, − 부족). 비상 단계는 이름 줄에
    const li = laborInfo(v);
    const mg = Math.round(li.margin * 100);
    cLabor.lab.textContent = owLv ? `관리력 · 비상 ${owLv}단계` : '관리력';
    cLabor.val.innerHTML = `${num(li.total)}/${num(li.used)} <small class="${mg < 0 ? 'down' : 'up'}">${mg < 0 ? '−' : '+'}${Math.abs(mg)}%</small>`;
    cLabor.el.dataset.state = owLv >= 2 ? 'bad' : owLv ? 'warn' : '';
    const need = researchNeed(v);
    cTech.val.textContent = `T${v.tech.level}${v.tech.leap ? ` 도약 ${Math.round(v.tech.leap.progress * 100)}%` : ''} · ${num(v.research)}${Number.isFinite(need) ? `/${num(need)}` : ''}`;
    cTech.el.title = `연구 보너스 b +${researchBonus(v).toFixed(3)}`;
    cTrans.val.textContent = `${num(v.transport.prop)}/월`;
    cTrans.el.dataset.state = v.transport.short > 0.01 ? 'warn' : '';
    const so = v.society;
    (['morale', 'cohesion', 'legitimacy', 'polarization'] as SocKey[]).forEach((k, i) => (socCells[i].val.textContent = String(Math.round(so[k]))));
    AXES.forEach((k, i) => (axCells[i].val.textContent = `${so.axes[k] >= 0 ? '+' : '−'}${Math.abs(Math.round(so.axes[k]))}`));
    cComfort.val.textContent = `${Math.round((v.social?.comfort?.ratio ?? 0) * 100)}%`;
    const al = alertsOf(v);
    cAlert.val.textContent = al.length ? `⚠ ${al.length}` : '없음';
    cAlert.el.dataset.state = al.length ? 'warn' : '';
    const cfg = loadAi();
    const left = freeCallsLeft(cfg);
    cAi.val.textContent = `${rec.usage.calls}회${left !== null ? ` · 남은 ${left}` : ''}`;
    cAi.el.title = PROVIDERS[cfg.provider].name;
    ppBtn.textContent = playing ? '⏸' : '▶';
    speedBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(playing && speed === i + 1)));
  }

  // ---------------------------------------------------------------- 오른쪽 칸

  for (const t of ['이야기', '선택 기록', '통계', '개척상황'] as Tab[]) {
    const b = h('button', { class: 'tab', role: 'tab', 'aria-selected': String(prefs.tab === t) }, t);
    b.addEventListener('click', () => {
      prefs.tab = t;
      savePrefs(prefs);
      tabs.querySelectorAll('.tab').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
      showTab();
    });
    tabs.append(b);
  }
  const wideBtn = h('button', { class: 'btn small ghost wide-btn', title: '칸 넓게/좁게' }, '↔');
  wideBtn.addEventListener('click', () => {
    prefs.wide = !prefs.wide;
    savePrefs(prefs);
    layout();
  });
  tabs.append(wideBtn);
  const storyWrap = h('div', { class: 'p-story-wrap' }, side, story);

  function showTab(): void {
    clear(tabBody);
    if (prefs.tab === '이야기') {
      tabBody.append(storyWrap);
      story.scrollTop = story.scrollHeight;
    } else if (prefs.tab === '통계') tabBody.append(stats.el);
    else if (prefs.tab === '선택 기록') tabBody.append(choiceBox);
    else tabBody.append(colony);
    renderPanel();
  }

  function layout(): void {
    main.classList.toggle('no-panel', !prefs.panel);
    main.classList.toggle('wide-panel', prefs.panel && prefs.wide);
  }

  let panelAt = 0;
  function renderPanel(force = true): void {
    if (!prefs.panel) return;
    // 재생 중에는 1.5초에 한 번만 다시 그린다(그래프 위 말풍선이 계속 닫히지 않게)
    if (!force && performance.now() - panelAt < 1500) return;
    panelAt = performance.now();
    if (prefs.tab === '통계') stats.render(rec, V());
    else if (prefs.tab === '선택 기록') renderChoiceLog();
    else if (prefs.tab === '개척상황') {
      clear(colony);
      colony.append(h('p', { class: 'small muted' }, `${adDate(V(), cursor)} 기준 · 막대에 마우스를 올리면 시설 상세`), colonyEl(V(), pickBase));
    }
  }

  // ---------------------------------------------------------------- 상세 상자(19-2)

  function pickBase(id: string): void {
    selected = { type: 'base', id };
    sys3d?.select(selected);
    renderInfo();
  }

  let infoAt = 0;
  let infoKey = '';
  function renderInfo(force = true): void {
    // 재생 중 달이 바뀔 때는 1.5초에 한 번만 다시 그린다(말풍선·펼침이 계속 닫히지 않게)
    const key = JSON.stringify(selected);
    if (!force && key === infoKey && performance.now() - infoAt < 1500) return;
    infoAt = performance.now();
    infoKey = key;
    const scroll = info.scrollTop;
    clear(info);
    const v = V();
    const ctx = {
      onClose: () => {
        selected = null;
        sys3d?.select(null);
        renderInfo();
      },
      onFocus: () => sys3d?.focus(selected),
    };
    if (!selected) {
      info.hidden = true;
      return;
    }
    if (selected.type === 'base') {
      const id = selected.id;
      const b = v.bases.find((x) => x.id === id);
      if (!b) {
        info.hidden = true;
        return;
      }
      info.append(baseDetailEl(v, b, ctx));
    } else info.append(bodyDetailEl(v, selected.type === 'star' ? '__star' : selected.id, ctx));
    info.hidden = false;
    keepDetails(info, openStore);
    info.scrollTop = scroll;
  }

  // ---------------------------------------------------------------- 이야기 창

  const chEls = new Map<number, { el: HTMLElement; shown: number; narr: Chapter['narration'] | null; pending: boolean }>();

  function eventsIn(from: number, to: number): CodeEvent[] {
    return ses.state.events.filter((e) => e.m >= from && e.m < to);
  }

  /** 사건 한 줄. 추적이 있으면 '왜?' 펼침(14-3) */
  function eventEl(e: CodeEvent, cls = 'p-ev'): HTMLElement {
    const el = h('div', { class: `${cls} k-${e.kind}` }, cls === 'p-ev' ? h('span', { class: 'p-ev-kind' }, KIND_NAME[e.kind] ?? e.kind) : null, e.text);
    if (e.ref && ses.state.bases.some((b) => b.id === e.ref)) {
      el.classList.add('has-ref');
      el.title = '누르면 그 거점';
      el.addEventListener('click', (ev) => {
        if ((ev.target as HTMLElement).closest('details')) return;
        pickBase(e.ref!);
      });
    }
    if (e.trace) {
      const why = h('details', { class: 'why', 'data-key': `ev:${e.id}` }, h('summary', {}, '왜?'));
      why.insertAdjacentHTML('beforeend', traceHtml(e.trace));
      el.append(why);
    }
    return el;
  }

  function chapterEl(ch: Chapter): HTMLElement {
    const s = ses.state;
    const n = ch.narration;
    const badge = ch.pending
      ? h('span', { class: 'p-badge wait' }, 'AI 문장 기다리는 중')
      : n.source === 'ai'
        ? h('span', { class: 'p-badge ai' }, 'AI 서술')
        : h('span', { class: 'p-badge code', title: n.error ?? '' }, '코드 문장');
    const head = h('header', { class: 'p-ch-head' },
      h('h3', {}, ch.pending ? `${adDate(s, ch.from)} ~` : n.title),
      h('div', { class: 'p-ch-date' }, `${dateLabel(s, ch.from)} ~ ${adDate(s, Math.max(ch.from, ch.to - 1))}`, ' ', badge));
    const body = h('div', { class: 'p-ch-body' });
    const end = Math.min(cursor, ch.to);
    const evs = eventsIn(ch.from, end);
    const byMonth = new Map<number, CodeEvent[]>();
    for (const e of evs) byMonth.set(e.m, [...(byMonth.get(e.m) ?? []), e]);
    const scenes = n.scenes.filter((x) => x.m < end);
    const months = [...new Set([...byMonth.keys(), ...scenes.map((x) => x.m)])].sort((a, b) => a - b);
    for (const m of months) {
      const onlyRoutine = !scenes.some((x) => x.m === m) && (byMonth.get(m) ?? []).every((e) => ROUTINE.has(e.kind));
      const row = h('div', { class: `p-m${onlyRoutine ? ' quiet' : ''}` }, h('span', { class: 'p-m-date' }, adDate(s, m)));
      const col = h('div', { class: 'p-m-col' });
      for (const sc of scenes.filter((x) => x.m === m)) col.append(h('p', { class: 'p-scene' }, sc.text));
      const list = byMonth.get(m) ?? [];
      const routine = new Map<string, CodeEvent[]>();
      for (const e of list) {
        if (ROUTINE.has(e.kind)) {
          routine.set(e.kind, [...(routine.get(e.kind) ?? []), e]);
          continue;
        }
        col.append(eventEl(e));
      }
      if (routine.size) {
        const det = h('details', { class: 'p-ev routine', 'data-key': `rt:${ch.seg}:${m}` }, h('summary', {}, [...routine].map(([k, arr]) => `${KIND_NAME[k] ?? k} ${arr.length}`).join(' · ')));
        for (const arr of routine.values()) for (const e of arr) det.append(eventEl(e, 'p-ev-sub'));
        col.append(det);
      }
      row.append(col);
      body.append(row);
    }
    const el = h('article', { class: `p-ch${ch.pending ? ' pending' : ''}` }, head, body);
    if (end >= ch.to && !ch.pending) {
      el.append(h('p', { class: 'p-sum' }, n.summary));
      if (ch.ending && n.ending) el.append(h('p', { class: 'p-ending' }, n.ending));
    }
    keepDetails(el, openStore);
    return el;
  }

  function renderStory(): void {
    const atBottom = story.scrollHeight - story.scrollTop - story.clientHeight < 60;
    for (const ch of rec.chapters) {
      if (ch.from > cursor) break;
      const shown = Math.min(cursor, ch.to);
      const prev = chEls.get(ch.seg);
      if (prev && prev.shown === shown && prev.narr === ch.narration && prev.pending === !!ch.pending) continue;
      const el = chapterEl(ch);
      if (prev) prev.el.replaceWith(el);
      else story.append(el);
      chEls.set(ch.seg, { el, shown, narr: ch.narration, pending: !!ch.pending });
    }
    if (!rec.chapters.length) {
      if (!story.querySelector('.p-wait')) story.append(h('p', { class: 'p-wait muted' }, '개척선이 항성계에 들어선다. 첫 구간을 계산하는 중…'));
    } else story.querySelector('.p-wait')?.remove();
    if (atBottom) story.scrollTop = story.scrollHeight;
  }

  // ---------------------------------------------------------------- 선택·결말 카드

  function renderCard(): void {
    clear(card);
    const last = rec.chapters[rec.chapters.length - 1];
    if (error) {
      const retry = h('button', { class: 'btn primary' }, '다시 시도');
      retry.addEventListener('click', () => {
        error = null;
        render();
        void ses.start().catch(onErr);
      });
      card.append(h('div', { class: 'p-card error' }, h('p', {}, `진행 중 오류가 났다: ${error}`), retry));
      return;
    }
    if (!last || cursor < last.to) return;
    if (last.pending) {
      const b = ses.busy;
      const msg =
        b?.kind !== 'ai'
          ? '계산하는 중…'
          : b.waitSec
            ? `AI 응답을 받지 못했다(${b.problem ?? '오류'}). ${b.waitSec}초 뒤 다시 요청한다(${b.attempt + 1}/3번째)…`
            : `AI가 이 구간의 이야기와 다음 선택지를 쓰는 중… (시도 ${b.attempt}/3${b.problem ? `: 앞 응답 ${b.problem}` : ''})`;
      card.append(h('div', { class: 'p-card wait' }, h('p', {}, msg)));
      return;
    }
    if (rec.ended) {
      const dl = h('button', { class: 'btn' }, '기록 내보내기');
      dl.addEventListener('click', () => void downloadRecord(rec));
      const exit = h('button', { class: 'btn primary' }, '처음으로');
      exit.addEventListener('click', () => opts.onExit());
      const sum = endingSummary(ses.state, rec.series);
      const sc = sum.score;
      const more = h('details', { class: 'p-end-more', 'data-key': 'end:stats' }, h('summary', {}, '결말 통계와 개척 기록 점수'),
        h('table', { class: 'fac-table' }, ...sum.stats.map((x) => h('tr', {}, h('th', {}, x.label), h('td', {}, x.value)))),
        h('table', { class: 'fac-table' },
          ...sc.parts.map((x) => h('tr', { title: x.note }, h('th', {}, x.name), h('td', {}, `${x.value} / ${x.max}`), h('td', { class: 'muted small' }, x.note))),
          h('tr', {}, h('th', {}, '기본 점수'), h('td', {}, String(sc.base)), h('td', {})),
          ...sc.mul.map((x) => h('tr', {}, h('th', {}, x.name), h('td', {}, `×${x.value}`), h('td', {}))),
          h('tr', {}, h('th', {}, '보정(0.6~3.0)'), h('td', {}, `×${sc.M}`), h('td', {}))));
      card.append(h('div', { class: 'p-card end' },
        h('h3', {}, `기록의 끝 — ${rec.ended.kind}`),
        h('p', {}, `${dateLabel(ses.state, rec.ended.m)}. ${rec.chapters.length}장, 선택 ${rec.choices.length}번.`),
        h('div', { class: 'p-end-tags' }, ...sum.tags.map((x) => h('span', { class: 'p-badge' }, x))),
        h('p', { class: 'p-end-score' }, '개척 기록 점수 ', h('b', {}, sc.final.toLocaleString())),
        more,
        h('div', { class: 'row' }, dl, exit)));
      keepDetails(card, openStore);
      return;
    }
    const pend = ses.pending;
    if (!pend?.options) return;
    const n = last.narration;
    const opts2 = pend.options;
    const el = h('div', { class: 'p-card choice' });
    const weight = pend.weight ? h('span', { class: `p-badge w-${pend.weight}` }, pend.weight) : null;
    const minBtn = h('button', { class: 'btn small ghost', title: '카드 접기/펴기' }, '▾');
    minBtn.addEventListener('click', () => el.classList.toggle('min'));
    el.append(h('div', { class: 'p-card-head' }, h('span', { class: 'p-agenda' }, pend.agenda?.label ?? '평시'), weight, minBtn));
    el.append(h('h3', {}, n.question ?? pend.question ?? '어떻게 할까?'));
    const sit = pend.situation;
    if (sit?.crisis || sit?.survivalNeeds.length || sit?.deferred.length) {
      const ul = h('ul', { class: 'p-sit' });
      if (sit.crisis) ul.append(h('li', {}, `긴급 상황: ${sit.crisis}`));
      if (sit.survivalNeeds.length) ul.append(h('li', {}, `생존급 필요: ${sit.survivalNeeds.join(', ')}`));
      if (sit.deferred.length) ul.append(h('li', {}, `미뤄지는 일: ${sit.deferred.join(', ')}`));
      el.append(ul);
    }
    if (pend.agenda?.trace) {
      const why = h('details', { class: 'why', 'data-key': `card:${pend.i}` }, h('summary', {}, '왜 이 의제인가?'));
      why.insertAdjacentHTML('beforeend', `<p class="small">의제 점수 ${pend.agenda.score.toFixed(2)}</p>${traceHtml(pend.agenda.trace)}`);
      el.append(why);
    }
    const list = h('div', { class: 'p-opts' });
    opts2.forEach((o, i) => {
      const t = n.options?.[i];
      const tags: string[] = [o.kind === 'action' ? '바로 실행' : `${ses.state.story?.pending?.len ?? ''}개월 방침`];
      if (o.judge) tags.push(`판정 ${o.judge.category}(${Math.round(o.judge.base * 100)}%)`);
      const note = [...new Set([o.roomNote, sit?.perOption[o.policy]].filter(Boolean))].join(' · ');
      const b = h('button', { class: `p-opt${i === 0 ? ' rec' : ''}`, disabled: !!ses.busy },
        h('span', { class: 'p-opt-key' }, String(i + 1)),
        h('span', { class: 'p-opt-main' },
          h('b', {}, t?.label ?? o.label, i === 0 ? h('span', { class: 'p-badge rec' }, '추천') : null),
          h('span', { class: 'p-opt-hint' }, t?.hint ?? o.hint),
          h('span', { class: 'p-opt-meta' }, [(t?.label ?? o.label) !== policyName(o.policy) ? policyName(o.policy) : '', ...tags, note].filter(Boolean).join(' · '))),
        h('span', { class: 'p-opt-p', title: '개척민이 이 안을 고를 가능성(성향·상황)' }, `${Math.round(o.p * 100)}%`));
      b.addEventListener('click', () => pick(i, 'player'));
      list.append(b);
    });
    el.append(list);
    const st = rec.settings;
    const foot = h('div', { class: 'p-card-foot muted small' });
    if (st.holdInfinite) foot.append('자동 결정 꺼짐(무한 대기)');
    else {
      if (!countdown || countdown.seg !== pend.i) countdown = { left: st.holdSec, seg: pend.i };
      foot.append(`${countdown.left}초 뒤 자동 결정: ${st.autoDecide === 'prob' ? '성향 확률로' : '추천안'}`);
    }
    el.append(foot);
    card.append(el);
    keepDetails(card, openStore);
  }

  /** 도착 점검 보고서(v0.14): 판마다 한 번, 출발 여건 등급과 도착 카드를 보여 준다(지연 카드는 숨긴다) */
  function showArrivalReport(): void {
    const info = rec.current.start;
    const key = `seedship.report.${rec.id}`;
    try {
      if (!info || localStorage.getItem(key)) return;
      localStorage.setItem(key, '1');
    } catch {
      if (!info || rec.chapters.length) return;
    }
    const md = openModal('도착 점검 보고서');
    const g = info.grade;
    md.body.append(
      h('p', {}, '동면에서 깨어난 개척민들이 개척선과 화물을 점검했다.'),
      h('div', { class: 'grade-box' }, h('div', { class: `grade-name g${g.index}` }, `출발 여건: ${g.name}`), h('div', { class: 'muted small' }, g.desc)),
    );
    const shown = info.cards.filter((c) => c.revealM === undefined);
    if (info.luck === '카드 없음') md.body.append(h('p', { class: 'muted' }, '도착의 운: 카드 없음(기준 판).'));
    else if (!shown.length) md.body.append(h('p', {}, `도착의 운: ${info.luck}. 눈에 띄는 일은 없었다.`));
    else {
      md.body.append(h('p', {}, `도착의 운: ${info.luck}`));
      md.body.append(h('div', { class: 'arrival-cards' }, ...shown.map((c) => h('div', { class: `arrival-card k-${c.kind}` },
        h('div', { class: 'ac-head' }, h('span', { class: 'ac-kind' }, c.kind), h('b', {}, c.name)),
        h('p', { class: 'small' }, c.text)))));
    }
    if (info.cards.some((c) => c.revealM !== undefined)) md.body.append(h('p', { class: 'muted small' }, '점검이 미처 닿지 못한 곳도 있다.'));
    const ok = h('button', { class: 'btn primary' }, '개척을 시작한다');
    ok.addEventListener('click', () => md.close());
    md.body.append(h('div', { class: 'row center' }, ok));
  }

  function pick(i: number, by: 'player' | 'auto-recommend' | 'auto-prob'): void {
    countdown = null;
    const pend = ses.pending;
    if (!pend || ses.busy) return;
    log.info('replay', `선택 ${i + 1} (${by})`);
    // v0.14.3: 직접 고른 선택도 자동 결정처럼 잠시 보인다(기획자 요청)
    if (pend.options?.[i]) showToast(choiceView(rec, { seg: pend.i, m: ses.state.m, idx: i, policy: pend.options[i].policy, by }, pend));
    const p = by === 'player' ? ses.choose(i, 'player') : ses.autoChoose();
    p.catch(onErr);
    playing = true;
    render();
  }

  // ---------------------------------------------------------------- 선택 기록 탭·자동 결정 알림(v0.13.1)

  let choiceKey = '';
  function renderChoiceLog(): void {
    const key = `${rec.choices.length}|${cursor >= (rec.chapters[rec.chapters.length - 1]?.to ?? 0)}|${autoOnly}|${rec.chapters.filter((c) => !c.pending).length}`;
    if (key === choiceKey && choiceBox.childElementCount) return;
    choiceKey = key;
    const scroll = choiceBox.scrollTop;
    clear(choiceBox);
    choiceBox.append(choiceLogEl(rec, cursor, autoOnly, (v) => {
      autoOnly = v;
      renderChoiceLog();
    }));
    choiceBox.scrollTop = scroll;
  }

  let toastTimer = 0;
  function showToast(v: ReturnType<typeof choiceView>): void {
    closeToast();
    toastSlot.append(choiceToastEl(rec, v, closeToast));
    toastTimer = window.setTimeout(closeToast, 5000);
  }
  function closeToast(): void {
    clearTimeout(toastTimer);
    clear(toastSlot);
  }

  // ---------------------------------------------------------------- 이야기 칸 위쪽(지금 상황)

  function renderSide(): void {
    clear(side);
    if (ses.aiOff) {
      const fix = h('button', { class: 'btn small' }, 'AI 설정');
      fix.addEventListener('click', () => openAiSettings({ onClose: (cfg) => ses.setConfig(cfg) }));
      side.append(h('div', { class: 'p-warn' }, h('p', {}, `AI를 쓸 수 없어 코드 문장으로 진행 중이다: ${AI_ERROR_TEXT[ses.aiOff]}`), fix));
    }
    const s = ses.state;
    const det = h('details', { class: 'p-now', open: sideOpen });
    det.addEventListener('toggle', () => (sideOpen = det.open));
    const d = s.story?.directive;
    const ths = threadsOf(s);
    det.append(h('summary', {}, `지금 상황 · 방침 ${d && d.w0 > 0 ? d.label : '없음'} · 열린 실 ${ths.length} · 선택 ${rec.choices.length}`));
    if (d && d.w0 > 0) det.append(h('p', { class: 'small' }, `시행 중인 방침: ${d.label} — ${adDate(s, d.startM + d.delayM)}부터 ${d.months - d.delayM}개월, 시작 세기 ${d.w0.toFixed(2)}(반영률 ${Math.round(d.reflection * 100)}%)`));
    const ul = h('ul', { class: 'p-threads' });
    for (const t of ths) ul.append(h('li', {}, h('span', { class: `p-who ${t.who === '개인' ? 'one' : 'many'}` }, t.who), t.text));
    det.append(h('h4', {}, '열린 실(장 끝 기준)'), ths.length ? ul : h('p', { class: 'muted small' }, '없음'));
    const cl = h('ol', { class: 'p-choices', reversed: true });
    for (const c of rec.choices.slice(-8).reverse()) cl.append(h('li', {}, `${adDate(s, c.m)} ${policyName(c.policy)}`, h('small', { class: 'muted' }, c.by === 'player' ? '' : c.by === 'auto-prob' ? ' · 자동(성향)' : ' · 자동(추천)')));
    det.append(h('h4', {}, '지난 선택'), rec.choices.length ? cl : h('p', { class: 'muted small' }, '아직 없음'));
    side.append(det);
  }
  let sideOpen = false;

  // ---------------------------------------------------------------- 진행

  function syncView(): void {
    if (viewM === cursor && view.state !== ses.state) return;
    view = ses.viewAt(cursor);
    viewM = cursor;
    notice.hidden = view.exact;
    notice.textContent = view.exact ? '' : '이 달의 상세 상태를 다시 만들 수 없어(다른 엔진 버전의 기록) 장 끝 상태를 보인다';
    sys3d?.update(view.state);
    const last = rec.chapters[rec.chapters.length - 1];
    const moving = playing && !!last && cursor < last.to;
    renderInfo(!moving);
    renderPanel(!moving);
  }

  function render(): void {
    syncView();
    drawTop();
    renderStory();
    renderCard();
    renderSide();
  }

  function onErr(e: unknown): void {
    error = (e as Error)?.message ?? String(e);
    render();
  }

  let lastT = performance.now();
  let secAcc = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    const dt = (now - lastT) / 1000;
    lastT = now;
    const last = rec.chapters[rec.chapters.length - 1];
    let changed = false;
    if (playing && last && cursor < last.to) {
      acc += dt * SPEEDS[speed];
      if (acc >= 1) {
        const step = Math.floor(acc);
        acc -= step;
        cursor = Math.min(last.to, cursor + step);
        changed = true;
      }
    } else acc = 0;
    sys3d?.setDay((cursor + (playing && last && cursor < last.to ? acc : 0)) * 30);
    if (countdown && last && cursor >= last.to && !last.pending && ses.pending && !rec.settings.holdInfinite && !ses.busy) {
      secAcc += dt;
      if (secAcc >= 1) {
        secAcc -= 1;
        countdown.left -= 1;
        changed = true;
        if (countdown.left <= 0) {
          countdown = null;
          const a = ses.autoIndex();
          pick(a.idx, a.by);
          return;
        }
      }
    } else secAcc = 0;
    if (changed) render();
  }, 100);

  const unsub = ses.onChange(() => {
    viewM = -1;
    render();
  });
  const onKey = (e: KeyboardEvent) => {
    if (document.querySelector('.modal-back') || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    if (e.key === ' ') {
      e.preventDefault();
      playing = !playing;
      render();
    } else if (/^[1-3]$/.test(e.key) && ses.pending && card.querySelector('.p-opt')) {
      const i = Number(e.key) - 1;
      if (ses.pending.options && i < ses.pending.options.length) pick(i, 'player');
    } else if (e.key === 'f' || e.key === 'F') toggleFullscreen();
    else if (e.key === 'o' || e.key === 'O') orbitBtn.click();
    else if (e.key === 'Escape' && selected) {
      selected = null;
      sys3d?.select(null);
      renderInfo();
    }
  };
  document.addEventListener('keydown', onKey);
  let destroyed = false;
  layout();
  showTab();
  render();
  showArrivalReport();
  void ses.start().catch(onErr);

  return () => {
    destroyed = true;
    closeToast();
    clearInterval(timer);
    unsub();
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('click', closeMenu);
    sys3d?.destroy();
    hideTip();
    ses.destroy();
  };
}
