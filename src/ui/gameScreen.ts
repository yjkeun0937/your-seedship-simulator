// 게임 화면: 리플레이와 실시간 플레이(0.2) 공용
// 맨 윗줄: 메뉴, 정보 요약 바, AI 사용량(AI 판), 이동 화살표 켜기/끄기, 시간 버튼, 전체 화면
// 재생 막대 아래 전체가 3D 항성계. 왼쪽 위 이벤트 바(최신 1개, 펼치기), 오른쪽 위 통계 바(접힘/펼침),
// 왼쪽 아래 정보 상자(누른 천체·구조물), 아래 가운데 진행 상태 줄(실시간 플레이: 생성 중·오류).
//
// 실시간 플레이: 세션이 구간을 만들 때마다 타임라인이 늘어난다. 재생이 생성된 끝에 닿으면 기다리고,
// 선택지 카드에서 고르거나(표시 시간이 지나면 자동 결정) 다음 구간이 붙으면 이어서 재생한다.

import type { GameEvent, PlayRecord, Segment } from '../core/types';
import { Timeline } from '../core/timeline';
import type { Snapshot } from '../core/timeline';
import { previewOn, setPreview, withPreview } from './three/preview';
import { adDate, colonyLabel, DAYS_PER_YEAR, SPEED_DAYS_PER_SEC } from '../core/time';
import { log } from '../core/log';
import { plainNumbers } from '../core/numtext';
import { loadSettings } from '../core/settings';
import { validateRecord } from '../core/validate';
import { clear, fmtDelta, fmtInt, fmtKo, fmtPower, h } from './dom';
import { EVENT_COLOR, EVENT_ICON, iconSvg, statIcon, STAT_NAME, type StatKey } from './icons';
import type { Selection, SystemView3D } from './three/system3d';
import { sameSelection } from './three/sameSelection';
import { infoHtml } from './infoBox';
import { StatsPanel } from './statsPanel';
import { openSettings } from './settingsView';
import { openLogViewer } from './logViewer';
import { attachTip, hideTip } from './tooltip';
import { dateDetail, droneDetail, energyDetail, foodDetail, industryDetail, populationDetail, resourceDetail } from './topDetails';
import { openModal } from './modal';
import type { GameSession } from '../engine/session';
import { seedSummary } from '../engine/seedship';
import { freeCallsLeft, loadAi, PROVIDERS } from '../ai/config';
import { openAiSettings } from './aiSettingsView';
import { esc } from './tooltip';

export interface GameScreenOptions {
  record: PlayRecord;
  onExit: () => void;
  initialDay?: number;
  /** 0.2: 실시간 플레이 세션(없으면 리플레이) */
  session?: GameSession;
}

const ARROWS_KEY = 'seedship.arrows';

type Speed = 0 | 1 | 2 | 3;

export function mountGameScreen(root: HTMLElement, opts: GameScreenOptions): () => void {
  const rec = opts.record;
  const live = opts.session ?? null;
  const settings = loadSettings();
  let tl = new Timeline(rec);
  let issues = validateRecord(rec);
  log.info('replay', live ? '실시간 플레이 시작' : '리플레이 시작', {
    game: rec.id,
    segments: rec.segments.length,
    years: +(tl.endDay / DAYS_PER_YEAR).toFixed(1),
    issues: { error: issues.filter((i) => i.level === 'error').length, warn: issues.filter((i) => i.level === 'warn').length },
  });

  let day = Math.max(0, Math.min(opts.initialDay ?? 0, tl.endDay - 0.01));
  let speed: Speed = opts.initialDay ? 0 : settings.defaultSpeed;
  let lastSpeed: Exclude<Speed, 0> = settings.defaultSpeed;
  let shownItems = 0; // 지금까지 이벤트 패널에 넣은 항목 수(전체 순서 기준)
  let choiceOpenFor = -1; // 선택지 카드를 띄운 구간 번호
  let ended = false;
  let raf = 0;
  let lastT = performance.now();
  let lastStatsUpdate = 0;
  let holdTimer = 0;
  /** 선택지 자동 결정까지 남은 시간(초). 재생 중일 때만 줄어든다. */
  let holdLeft = 0;
  /** 실시간 플레이: 생성된 끝에 닿아 다음 구간을 기다리는 중 */
  let waiting = false;

  // 모든 사건과 선택 기록을 한 줄로 펼친다(구간 순서 = 날짜 순서). 선택은 구간 끝에 놓인다.
  // 아직 고르지 않은 선택지는 넣지 않는다(고르면 그 자리에 들어간다).
  let allEvents: { ev: GameEvent; seg: Segment }[] = [];
  type Item = { day: number; ev?: GameEvent; choiceOf?: Segment };
  let items: Item[] = [];
  function buildItems() {
    allEvents = [];
    items = [];
    for (const seg of rec.segments) {
      for (const ev of seg.events) {
        allEvents.push({ ev, seg });
        items.push({ day: ev.day, ev });
      }
      if (seg.choice?.chosen) items.push({ day: seg.endDay, choiceOf: seg });
    }
  }
  buildItems();

  // ---------------------------------------------------------------- 맨 윗줄
  const menuBtn = h('button', { class: 'btn icon', 'aria-label': '메뉴', title: '메뉴' }, '☰');
  // 구조물 미리보기(3D 화면 전용): 우주 거주지·우주 엘리베이터·다이슨 스웜을 화면에만 얹어 본다
  let preview = previewOn();
  const previewLabel = () => `구조물 미리보기 (${preview ? '켬' : '끔'})`;
  const previewBtn: HTMLButtonElement = h('button', {
    onclick: () => {
      closeMenu();
      preview = !preview;
      setPreview(preview);
      previewBtn.textContent = previewLabel();
      render(true);
    },
  }, previewLabel());
  const viewSnap = (snap: Snapshot) => (preview ? withPreview(rec, snap) : snap);
  const issuesBtn = h('button', { onclick: () => { closeMenu(); showIssues(); } }, `기록 검산 결과 (${issues.length}건)`);
  const finishBtn = live ? h('button', { onclick: () => { closeMenu(); finishGame(); } }, '이 판 여기서 끝내기') : null;
  const menu = h('div', { class: 'dropdown', hidden: true },
    h('button', { onclick: () => { closeMenu(); exit(); } }, live ? '타이틀로 (기록은 자동 저장된다)' : '타이틀로 (리플레이는 저장할 것이 없다)'),
    finishBtn,
    h('button', { onclick: () => { closeMenu(); setSpeed(0); openSettings({ inGame: true }); } }, '설정'),
    live ? h('button', { onclick: () => { closeMenu(); openAiSettings({ onClose: (c) => { live.setConfig(c); drawAi(); } }); } }, 'AI 설정 (키 바꾸기)') : null,
    previewBtn,
    h('button', { onclick: () => { closeMenu(); openLogViewer(); } }, '로그 보기'),
    issuesBtn,
  );
  menuBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    menu.hidden = !menu.hidden;
  });
  const closeMenu = () => (menu.hidden = true);
  document.addEventListener('click', closeMenu);

  const sumAd = h('span', { class: 'sum-item' });
  const sumColony = h('span', { class: 'sum-item' });
  const sumPop = h('span', { class: 'sum-item' });
  const sumEnergy = h('span', { class: 'sum-item' });
  const sumRes = h('span', { class: 'sum-item' });
  const sumInd = h('span', { class: 'sum-item' });
  const sumDrone = h('span', { class: 'sum-item' });
  // 0.3.2: 식량은 늘 보인다(자급률). 자급률이 1보다 낮거나 비축이 1년분보다 적으면 경고 색, 부족하면 깜빡인다
  const sumFood = h('span', { class: 'sum-item' });
  const foodBox = iconed('food', sumFood, () => foodDetail(tl.at(day)));
  foodBox.hidden = true;
  // 0.2.2: 서기와 개척력 사이를 다른 항목 사이만큼 띄운다
  const dateBox = h('span', { class: 'sum date-sum' }, h('span', { class: 'sum-part' }, h('small', {}, 'AD'), sumAd), h('span', { class: 'sum-part' }, h('small', {}, '개척력'), sumColony));
  attachTip(dateBox, () => dateDetail(rec));
  const summary = h('div', { class: 'summary-bar' },
    dateBox,
    iconed('people', sumPop, () => populationDetail(tl, day)),
    iconed('energy', sumEnergy, () => energyDetail(tl.at(day))),
    iconed('resource', sumRes, () => resourceDetail(tl.at(day))),
    iconed('industry', sumInd, () => industryDetail(tl.at(day))),
    iconed('drone', sumDrone, () => droneDetail(tl.at(day))),
    foodBox);

  const speedBtns = new Map<Speed, HTMLButtonElement>();
  const timeBox = h('div', { class: 'time-buttons', role: 'group', 'aria-label': '재생 속도' });
  ([0, 1, 2, 3] as Speed[]).forEach((sp) => {
    const b = h('button', { class: 'btn small', title: sp === 0 ? '정지 (Space)' : `${sp}배속 (${sp})` }, sp === 0 ? '❚❚' : `${sp}×`);
    b.addEventListener('click', () => setSpeed(sp));
    speedBtns.set(sp, b);
    timeBox.append(b);
  });
  const fsBtn = h('button', { class: 'btn icon', title: '전체 화면 (F)', 'aria-label': '전체 화면' }, '⛶');
  fsBtn.addEventListener('click', toggleFullscreen);
  // 0.3.2: 항성계 화면 초기화(기울기·방향·확대, 포커스 해제). 스마트폰은 전체 화면 버튼 옆, 데스크톱은 화면 오른쪽 아래
  const RESET_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/><circle cx="12" cy="12" r="2"/></svg>';
  const resetTop = h('button', { class: 'btn icon view-reset reset-top', title: '항성계 화면 초기화 (0)', 'aria-label': '항성계 화면 초기화' });
  const resetStage = h('button', { class: 'btn icon view-reset reset-stage', title: '항성계 화면 초기화 (0)', 'aria-label': '항성계 화면 초기화' });
  for (const b of [resetTop, resetStage]) {
    b.innerHTML = RESET_SVG;
    b.addEventListener('click', () => sys3d?.resetView());
  }
  // 0.3.3: 공전 켜기·끄기(초기화 버튼 옆, 설정은 브라우저에 남는다)
  const ORBIT_KEY = 'seedship.orbit';
  let orbitOn = (() => {
    try {
      return localStorage.getItem(ORBIT_KEY) !== '0';
    } catch {
      return true;
    }
  })();
  const ORBIT_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="2.6" fill="currentColor"/><ellipse cx="12" cy="12" rx="9.5" ry="4.5" transform="rotate(-20 12 12)"/><circle cx="20.2" cy="9" r="1.6" fill="currentColor"/></svg>';
  const orbitTop = h('button', { class: 'btn icon orbit-toggle reset-top', title: '공전 켜기/끄기 (O)', 'aria-label': '공전 켜기/끄기' });
  const orbitStage = h('button', { class: 'btn icon orbit-toggle reset-stage', title: '공전 켜기/끄기 (O)', 'aria-label': '공전 켜기/끄기' });
  for (const b of [orbitTop, orbitStage]) {
    b.innerHTML = ORBIT_SVG;
    b.addEventListener('click', () => setOrbit(!orbitOn));
  }
  function setOrbit(on: boolean) {
    orbitOn = on;
    for (const b of [orbitTop, orbitStage]) b.setAttribute('aria-pressed', String(on));
    try {
      localStorage.setItem(ORBIT_KEY, on ? '1' : '0');
    } catch {
      /* 무시 */
    }
    sys3d?.setOrbit(on);
  }
  for (const b of [orbitTop, orbitStage]) b.setAttribute('aria-pressed', String(orbitOn));

  // 이동 화살표 켜기/끄기(3D)
  let arrowsOn = (() => {
    try {
      return localStorage.getItem(ARROWS_KEY) !== '0';
    } catch {
      return true;
    }
  })();
  const arrowBtn = h('button', { class: 'btn icon arrow-toggle', title: '이동 화살표 켜기/끄기 (A)', 'aria-label': '이동 화살표' });
  arrowBtn.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 15c3-8 13-8 17-2"/><path d="M16 9l4 4-5 2"/></svg>';
  arrowBtn.addEventListener('click', () => setArrows(!arrowsOn));
  function setArrows(on: boolean) {
    arrowsOn = on;
    arrowBtn.setAttribute('aria-pressed', String(on));
    try {
      localStorage.setItem(ARROWS_KEY, on ? '1' : '0');
    } catch {
      /* 무시 */
    }
    sys3d?.setArrows(on);
  }

  // AI 사용량(AI로 만든 판)
  const aiChip = h('span', { class: 'sum hoverable ai-chip', hidden: !(live || rec.usage) });
  attachTip(aiChip, () => aiDetail());
  const top = h('header', { class: 'top-bar' }, h('div', { class: 'menu-wrap' }, menuBtn, menu), summary, aiChip, arrowBtn, timeBox, fsBtn, orbitTop, resetTop);

  // ---------------------------------------------------------------- 가운데
  let sys3d: SystemView3D | null = null;
  let selection: Selection | null = null;
  const segLabel = h('span', { class: 'seg-label' });
  const scrub = h('div', { class: 'scrub', title: '눌러서 그 시점으로 이동' });
  const scrubFill = h('div', { class: 'scrub-fill' });
  scrub.append(scrubFill);
  function drawMarks() {
    scrub.querySelectorAll('.scrub-mark').forEach((x) => x.remove());
    for (const seg of rec.segments) {
      if (!seg.choice) continue;
      const m = h('i', { class: `scrub-mark${seg.choice.auto ? ' auto' : ''}`, style: `left:${(seg.endDay / tl.endDay) * 100}%` });
      m.title = `선택지: ${seg.choice.question}`;
      scrub.append(m);
    }
  }
  drawMarks();
  scrub.addEventListener('click', (e) => {
    const r = scrub.getBoundingClientRect();
    seek(((e.clientX - r.left) / r.width) * tl.endDay);
  });
  const scrubRow = h('div', { class: 'scrub-row' }, segLabel, scrub);

  // ---------------------------------------------------------------- 이벤트·통계
  const evList = h('div', { class: 'event-list', 'aria-live': 'polite' });
  const stats = new StatsPanel(tl);
  // 0.3.3: 개척상황 목록에서 누르면 3D 화면에서 누른 것처럼 정보 상자를 연다
  stats.onPick = (sel) => select(sel);
  const overlay = h('div', { class: 'overlay-layer' });
  const debugHud = h('div', { class: 'debug-hud', hidden: !log.debugMode });

  let evDock: HTMLElement | null = null;
  let statsDock: HTMLElement | null = null;
  let infoBox: HTMLElement | null = null;
  let infoBody: HTMLElement | null = null;
  let infoFocus: HTMLElement | null = null;
  let focusChip: HTMLElement | null = null;
  const FOCUS_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg>';
  let lastInfo = 0;
  let flashTimer = 0;

  // 실시간 플레이: 진행 상태 줄(생성 중·오류)
  const liveBar = h('div', { class: 'live-bar', hidden: true, role: 'status', 'aria-live': 'polite' });
  let liveSince = 0;

  let screen: HTMLElement;
  {
    // 이벤트 바(왼쪽 위): 평소에는 최신 1개, ▼로 화면 아래까지 펼친다
    const evToggle = h('button', { class: 'dock-toggle', title: '펼치기/접기', 'aria-label': '이벤트 펼치기' }, '▼');
    evDock = h('section', { class: 'dock event-dock', 'aria-label': '이벤트' },
      h('div', { class: 'dock-head' }, h('h3', {}, '이벤트'), evToggle), evList);
    evToggle.addEventListener('click', () => {
      evDock!.classList.toggle('open');
      evList.scrollTop = 0;
    });
    // 통계 바(오른쪽 위): 평소에는 접혀 있다. 탭을 누르거나 ▼로 펼친다
    const stToggle = h('button', { class: 'dock-toggle', title: '펼치기/접기', 'aria-label': '통계 펼치기' }, '▼');
    statsDock = h('section', { class: 'dock stats-dock', 'aria-label': '통계' }, stats.el);
    stats.el.querySelector('.tabs')?.append(stToggle);
    stToggle.addEventListener('click', () => {
      statsDock!.classList.toggle('open');
      stats.update(day);
    });
    stats.el.querySelectorAll('.tab').forEach((t) =>
      t.addEventListener('click', () => {
        statsDock!.classList.add('open');
        stats.update(day);
      }),
    );
    // 정보 상자(왼쪽 아래)
    infoBody = h('div', { class: 'info-body' });
    const infoClose = h('button', { class: 'info-close', title: '닫기', 'aria-label': '정보 상자 닫기' }, '×');
    infoClose.addEventListener('click', () => select(null));
    // 0.3.2: 포커스 버튼(고른 것을 화면 가운데에 두고 공전해도 따라간다. 다시 누르면 푼다)
    infoFocus = h('button', { class: 'info-close info-focus', title: '포커스: 화면 가운데에 두고 따라가기', 'aria-label': '포커스', 'aria-pressed': 'false' });
    infoFocus.innerHTML = FOCUS_SVG;
    infoFocus.addEventListener('click', () => {
      if (!sys3d || !selection) return;
      sys3d.focus(sameSelection(sys3d.focused, selection) ? null : selection);
    });
    infoBox = h('section', { class: 'info-box', hidden: true, 'aria-label': '정보' }, infoClose, infoFocus, infoBody);
    // 정보 상자를 닫아도 포커스는 남는다: 무엇을 따라가는지 작은 표시로 알린다(누르면 푼다)
    focusChip = h('button', { class: 'focus-chip', hidden: true, title: '포커스 풀기' });
    focusChip.addEventListener('click', () => sys3d?.focus(null));

    const stage = h('div', { class: 'stage' }, h('div', { class: 'stage-loading' }, '3D 항성계를 불러오는 중…'), evDock, statsDock, infoBox, focusChip, liveBar);
    screen = h('div', { class: 'game-screen g3d' }, top, scrubRow, stage, overlay, debugHud);
    import('./three/system3d')
      .then((m) => {
        sys3d = new m.SystemView3D(rec, { onSelect: (sel) => select(sel, false), onFocus: () => drawFocus() });
        stage.querySelector('.stage-loading')?.remove();
        stage.prepend(sys3d.el);
        sys3d.el.append(h('div', { class: 'view-tools' }, orbitStage, resetStage));
        sys3d.setOrbit(orbitOn);
        sys3d.setArrows(arrowsOn);
        render(true);
      })
      .catch((err) => {
        log.error('app', '3D 화면을 열지 못했다', { err: String(err) });
        const ld = stage.querySelector('.stage-loading');
        if (ld) ld.textContent = '3D 화면을 열지 못했다. 브라우저의 WebGL 설정을 확인한다.';
      });
  }
  clear(root);
  root.append(screen);
  arrowBtn.setAttribute('aria-pressed', String(arrowsOn));

  function select(sel: Selection | null, fromBox = true) {
    selection = sel;
    if (fromBox) sys3d?.select(sel);
    if (!infoBox || !infoBody) return;
    infoBox.hidden = !sel;
    if (sel) {
      infoBody.innerHTML = infoHtml(rec, viewSnap(tl.at(day)), sel);
      log.debug('app', '선택', sel);
    }
    drawFocus();
  }

  /** 0.3.2: 포커스 버튼 상태와 포커스 표시 */
  function selName(sel: Selection): string {
    if (sel.type === 'star') return rec.system.star.name;
    if (sel.type === 'body' || sel.type === 'moon') return rec.system.bodies.find((b) => b.id === sel.id)?.name ?? sel.id;
    if (sel.type === 'feature') return rec.system.bodies.find((b) => b.id === sel.body)?.features?.find((f) => f.id === sel.id)?.name ?? sel.id;
    return viewSnap(tl.at(day)).sites.find((x) => x.id === sel.id)?.name ?? sel.id;
  }
  function drawFocus() {
    const f = sys3d?.focused ?? null;
    const on = !!f && !!selection && sameSelection(f, selection);
    infoFocus?.setAttribute('aria-pressed', String(on));
    infoFocus?.classList.toggle('on', on);
    if (focusChip) {
      focusChip.hidden = !f || on;
      if (f) focusChip.innerHTML = `${FOCUS_SVG}<span>포커스: ${esc(selName(f))}</span><b aria-hidden="true">×</b>`;
    }
  }

  // ---------------------------------------------------------------- 실시간 플레이
  function onNewSegment() {
    tl = new Timeline(rec);
    buildItems();
    drawMarks();
    stats.setTimeline(tl);
    issues = validateRecord(rec);
    issuesBtn.textContent = `기록 검산 결과 (${issues.length}건)`;
    if (waiting) {
      waiting = false;
      if (speed === 0) setSpeed(lastSpeed);
    }
    drawLive();
    drawAi();
    render(true);
  }

  function drawLive() {
    if (!live) return;
    const st = live.status;
    const atEnd = day >= tl.endDay - 0.02;
    clear(liveBar);
    liveBar.className = 'live-bar';
    if (st.kind === 'generating') {
      if (!liveSince) liveSince = performance.now();
      liveBar.hidden = !(atEnd || waiting);
      liveBar.append(h('span', { class: 'spinner small', 'aria-hidden': 'true' }), h('span', { class: 'live-label' }, st.label), h('span', { class: 'muted live-sec' }));
      return;
    }
    liveSince = 0;
    if (st.kind === 'error') {
      liveBar.hidden = false;
      liveBar.classList.add('error');
      const retry = h('button', { class: 'btn small primary' }, st.autoRetryAt ? '지금 다시 시도' : '다시 시도');
      retry.addEventListener('click', () => live.retry());
      const ai = h('button', { class: 'btn small' }, 'AI 설정');
      ai.addEventListener('click', () => openAiSettings({ onClose: (c) => { live.setConfig(c); drawAi(); } }));
      const fin = h('button', { class: 'btn small ghost' }, '이 판 끝내기');
      fin.addEventListener('click', () => finishGame());
      const wait = st.retryAfterSec && !st.autoRetryAt ? ` (${st.retryAfterSec}초 뒤 풀림)` : '';
      // 0.2.2: 자동 재시도 안내(남은 초는 매 프레임 갱신), 연속 3번 실패하면 사용자를 기다린다
      const autoLine = st.autoRetryAt
        ? h('small', { class: 'live-auto' }, h('span', { class: 'live-countdown' }), `초 뒤 자동으로 다시 시도한다 (연속 실패 ${st.failCount ?? 1}/3)`)
        : (st.failCount ?? 0) >= 3
          ? h('small', { class: 'live-auto' }, `연속 ${st.failCount}번 실패해 자동 재시도를 멈췄다.`)
          : null;
      liveBar.append(
        h('div', { class: 'live-err' }, h('b', {}, st.message + wait), autoLine, st.detail ? h('small', { class: 'muted' }, st.detail.slice(0, 300)) : null),
        h('div', { class: 'row gap' }, retry, ai, fin));
      return;
    }
    liveBar.hidden = true;
  }

  function finishGame() {
    if (!live) return;
    live.finish();
  }

  // ---------------------------------------------------------------- AI 사용량
  const fmtTok = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(Math.round(n)));
  function drawAi() {
    const u = rec.usage;
    if (!u) return;
    aiChip.hidden = false;
    aiChip.textContent = `AI ${fmtTok(u.input + u.cacheRead + u.cacheWrite + u.output)} · $${u.costUsd.toFixed(u.costUsd < 1 ? 3 : 2)}`;
  }
  function aiDetail(): string {
    const u = rec.usage;
    if (!u) return '';
    const models = [...new Set(rec.segments.map((x) => x.model).filter(Boolean))];
    const segs = rec.segments.filter((x) => x.ai);
    const retried = segs.filter((x) => x.ai!.retries > 0).length;
    const repaired = segs.filter((x) => x.ai!.repaired).length;
    const cfg = live?.config ?? loadAi();
    const left = live ? freeCallsLeft(cfg) : null;
    const row = (k: string, v: string) => `<tr><td>${k}</td><td>${v}</td></tr>`;
    return `<b>AI 사용량</b> · 이번 판<table class="tip-table">
      ${row('제공자', esc(rec.ai ? PROVIDERS[rec.ai.provider as 'claude']?.name ?? rec.ai.provider : '-'))}
      ${row('모델', esc(models.join(', ') || rec.ai?.model || '-'))}
      ${row('호출', `${u.calls}회 (구간 ${segs.length}개, 다시 요청 ${retried}, 코드 보정 ${repaired})`)}
      ${row('입력', `${fmtTok(u.input)} 토큰`)}
      ${row('캐시 읽기 · 쓰기', `${fmtTok(u.cacheRead)} · ${fmtTok(u.cacheWrite)} 토큰`)}
      ${row('출력', `${fmtTok(u.output)} 토큰`)}
      ${row('추정 비용', `$${u.costUsd.toFixed(4)}${u.unusedCostUsd > 0 ? ` (쓰이지 않은 분기 $${u.unusedCostUsd.toFixed(4)})` : ''}`)}
      ${row('평균 응답', segs.length ? `${(u.ms / Math.max(1, u.calls) / 1000).toFixed(1)}초` : '-')}
      ${left !== null ? row('오늘 남은 무료 호출', `약 ${left}회`) : ''}
    </table><div class="tip-desc">추정 비용은 모델표의 단가로 계산한 값이다. 실제 청구액은 제공자 화면에서 확인한다.</div>`;
  }

  // ---------------------------------------------------------------- 동작
  function iconed(k: StatKey, el: HTMLElement, detail: () => string): HTMLElement {
    const icon = h('span', { class: 'sum-icon', 'aria-hidden': 'true' });
    icon.innerHTML = statIcon(k, 16);
    const box = h('span', { class: 'sum hoverable', 'aria-label': STAT_NAME[k] }, icon, el);
    attachTip(box, detail);
    return box;
  }

  function setSpeed(sp: Speed) {
    if (sp !== speed) log.info('replay', sp === 0 ? '정지' : `${sp}배속`, { day: Math.floor(day) });
    speed = sp;
    if (sp !== 0) lastSpeed = sp;
    speedBtns.forEach((b, k) => b.setAttribute('aria-pressed', String(k === sp)));
    // 선택지 카드가 떠 있을 때 재생을 누르면 바로 넘어간다.
    if (sp !== 0 && choiceOpenFor >= 0) closeChoice();
    if (sp !== 0 && ended) {
      // 끝난 뒤 재생 = 처음부터
    }
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch((err) => log.warn('app', '전체 화면 실패', { err: String(err) }));
  }

  function eventEl(ev: GameEvent, fresh: boolean): HTMLElement {
    const icon = h('span', { class: 'ev-icon' });
    icon.innerHTML = iconSvg(EVENT_ICON[ev.kind], 16, EVENT_COLOR[ev.kind]);
    const roll = ev.roll
      ? h('span', { class: `roll ${ev.roll.result === '성공' ? 'ok' : 'bad'}` }, `${ev.roll.category} · ${ev.roll.value.toFixed(2)} · ${ev.roll.result}${ev.roll.effect ? ` · ${ev.roll.effect.target === '거점' ? '거점' : ev.roll.effect.target} ${ev.roll.effect.size} 손실` : ''}`)
      : null;
    return h('article', { class: `event${fresh ? ' fresh' : ''}`, style: `--kind:${EVENT_COLOR[ev.kind]}` },
      h('div', { class: 'ev-head' }, icon, h('span', { class: 'ev-kind' }, ev.kind),
        h('span', { class: 'ev-date' }, `${adDate(rec.start.arrivalDate, ev.day)} · ${colonyLabel(ev.day)}`)),
      h('div', { class: 'ev-title' }, plainNumbers(ev.title), roll),
      h('p', { class: 'ev-text' }, plainNumbers(ev.text)));
  }

  function choiceEl(seg: Segment): HTMLElement | null {
    const c = seg.choice;
    if (!c) return null;
    return h('article', { class: 'event choice-log' },
      h('div', { class: 'ev-head' }, h('span', { class: 'ev-kind' }, c.auto ? '선택 (자동 결정)' : '선택'),
        h('span', { class: 'ev-date' }, `${adDate(rec.start.arrivalDate, seg.endDay)} · ${colonyLabel(seg.endDay)}`)),
      h('div', { class: 'ev-title' }, plainNumbers(c.question)),
      h('p', { class: 'ev-text' }, plainNumbers(`→ ${c.options.find((o) => o.id === c.chosen)?.label ?? c.chosen}`)));
  }

  /** day까지의 사건과 선택 기록을 이벤트 패널에 반영한다. rebuild면 처음부터 다시 그린다. */
  function syncEvents(rebuild: boolean) {
    if (rebuild) {
      clear(evList);
      shownItems = 0;
    }
    while (shownItems < items.length && items[shownItems].day <= day) {
      const it = items[shownItems];
      if (it.ev) {
        evList.prepend(eventEl(it.ev, !rebuild));
        if (!rebuild) {
          log.debug('replay', `사건: ${it.ev.title}`, { day: it.ev.day, kind: it.ev.kind });
          flashDock();
        }
      } else if (it.choiceOf) {
        const el = choiceEl(it.choiceOf);
        if (el) evList.prepend(el);
      }
      shownItems++;
    }
    if (rebuild) evList.scrollTop = 0;
  }

  /** 새 이벤트가 오면 이벤트 바를 노란색으로 잠시 깜빡인다 */
  function flashDock() {
    if (!evDock) return;
    evDock.classList.remove('flash');
    void evDock.offsetWidth; // 애니메이션 다시 시작
    evDock.classList.add('flash');
    window.clearTimeout(flashTimer);
    flashTimer = window.setTimeout(() => evDock?.classList.remove('flash'), 1700);
  }

  function openChoice(seg: Segment) {
    if (live && !seg.choice!.chosen) return openLiveChoice(seg);
    const c = seg.choice!;
    choiceOpenFor = seg.index;
    log.info('replay', '선택지 표시', { segment: seg.index, chosen: c.chosen, auto: c.auto });
    const card = h('div', { class: 'choice-card', role: 'dialog', 'aria-label': '선택지' },
      h('div', { class: 'choice-meta' },
        h('span', { class: `weight w-${c.weight}` }, c.weight),
        h('span', {}, `구간 ${seg.index + 1} 끝 · ${colonyLabel(seg.endDay)}`)),
      h('h2', {}, plainNumbers(c.question)),
      ...c.options.map((o) => {
        const chosen = o.id === c.chosen;
        return h('div', { class: `option${chosen ? ' chosen' : ' not-taken'}` },
          h('div', { class: 'opt-head' }, h('b', {}, plainNumbers(`${o.id}. ${o.label}`)),
            h('span', { class: 'opt-tag' }, chosen ? (c.auto ? '자동 결정' : '선택') : '가지 않은 길')),
          h('p', {}, plainNumbers(o.hint)));
      }),
      h('div', { class: 'choice-foot' },
        h('div', { class: 'auto-box' }, h('i', { class: 'auto-fill css', style: `animation-duration:${settings.choiceHoldSec}s` }), h('span', {}, `재생 중이면 ${settings.choiceHoldSec}초 뒤 이어서 재생한다.`)),
        h('button', { class: 'btn primary', onclick: () => closeChoice() }, '계속')));
    clear(overlay);
    overlay.append(card);
    window.clearTimeout(holdTimer);
    holdTimer = window.setTimeout(() => {
      if (choiceOpenFor === seg.index && speed !== 0) closeChoice();
    }, settings.choiceHoldSec * 1000);
  }

  /** 실시간 플레이의 선택지: 고르거나, 재생 중에 표시 시간이 지나면 자동 결정 */
  function openLiveChoice(seg: Segment) {
    const c = seg.choice!;
    choiceOpenFor = seg.index;
    holdLeft = settings.choiceHoldSec;
    const rule = rec.settings.autoDecide ?? 'prob';
    log.info('replay', '선택지 표시(실시간)', { segment: seg.index, options: c.options.length, rule });
    const pick = (id: string | null) => {
      if (c.chosen || choiceOpenFor !== seg.index) return;
      holdLeft = 0;
      card.querySelectorAll('button').forEach((b) => ((b as HTMLButtonElement).disabled = true));
      void live!.choose(id);
      // 고른 결과를 카드에 잠깐 보여 준다
      const chosen = c.chosen;
      card.querySelectorAll('.option').forEach((el) => el.classList.add((el as HTMLElement).dataset.id === chosen ? 'chosen' : 'not-taken'));
      note.textContent = id ? '선택했다.' : `자동 결정: ${c.options.find((o) => o.id === chosen)?.label ?? chosen}${rule === 'prob' && c.autoRoll !== undefined ? ` (주사위 ${c.autoRoll.toFixed(2)})` : ''}`;
      window.setTimeout(() => {
        if (choiceOpenFor === seg.index) closeChoice();
      }, id ? 500 : 1600);
    };
    const note = h('span', { class: 'choice-note' }, `그대로 두면 ${rule === 'prob' ? '선택안별 가능성으로 주사위를 굴려' : 'AI 추천안으로'} 자동 결정한다(재생 중일 때 ${settings.choiceHoldSec}초).`);
    // 0.2.2: 남은 시간은 안내 문구 상자가 왼쪽에서 오른쪽으로 차오르는 것으로 보인다
    const bar = h('i', { class: 'auto-fill' });
    const card = h('div', { class: 'choice-card live', role: 'dialog', 'aria-label': '선택지' },
      h('div', { class: 'choice-meta' },
        h('span', { class: `weight w-${c.weight}` }, c.weight),
        h('span', {}, `구간 ${seg.index + 1} 끝 · ${colonyLabel(seg.endDay)}`)),
      h('h2', {}, plainNumbers(c.question)),
      ...c.options.map((o) => {
        const btn = h('button', { class: 'option pickable', 'data-id': o.id },
          h('div', { class: 'opt-head' }, h('b', {}, plainNumbers(`${o.id}. ${o.label}`)),
            o.id === (c.recommended ?? 'A') ? h('span', { class: 'opt-tag rec' }, 'AI 추천') : null,
            rule === 'prob' && o.p !== undefined ? h('span', { class: 'opt-tag' }, `가능성 ${Math.round(o.p * 100)}%`) : null),
          h('p', {}, plainNumbers(o.hint)));
        btn.addEventListener('click', () => pick(o.id));
        return btn;
      }),
      h('div', { class: 'choice-foot' }, h('div', { class: 'auto-box' }, bar, note)));
    (card as HTMLElement & { _tick?: (dt: number) => void })._tick = (dt: number) => {
      if (c.chosen) return;
      if (speed !== 0) holdLeft -= dt;
      bar.style.width = `${Math.min(100, Math.max(0, (1 - holdLeft / settings.choiceHoldSec) * 100))}%`;
      if (holdLeft <= 0) pick(null);
    };
    clear(overlay);
    overlay.append(card);
    (card.querySelector('.option') as HTMLButtonElement | null)?.focus();
  }

  function closeChoice() {
    window.clearTimeout(holdTimer);
    choiceOpenFor = -1;
    clear(overlay);
    if (speed === 0) setSpeed(lastSpeed);
    // 선택지 경계를 살짝 넘겨 다음 구간으로
    day += 0.01;
  }

  function showEnding() {
    ended = true;
    select(null);
    const series = tl.series(tl.endDay, 300);
    const maxPop = Math.max(...series.map((x) => x.awake));
    const last = tl.at(tl.endDay);
    const bodies = new Set(last.sites.map((x) => x.body)).size;
    const choices = rec.segments.filter((x) => x.choice);
    const autos = choices.filter((x) => x.choice!.auto).length;
    const milestones = allEvents.filter((x) => x.ev.kind === '이정표').length;
    const seeds = seedSummary(rec.segments[rec.segments.length - 1]?.endState);
    log.info('replay', '결말 도달', { day: Math.floor(tl.endDay) });
    const metric = (k: string, v: string) => h('div', { class: 'metric' }, h('small', {}, k), h('b', {}, v));
    clear(overlay);
    overlay.append(h('div', { class: 'ending-card', role: 'dialog' },
      h('small', { class: 'muted' }, rec.ending?.type ?? (rec.status === 'in_progress' ? '진행 중' : '끝')),
      h('h2', {}, rec.ending?.title ?? (rec.status === 'in_progress' ? '진행 중에 멈춘 판' : '이야기의 끝')),
      h('p', {}, plainNumbers(rec.ending?.text ?? '') || (rec.status === 'in_progress' ? '이 판은 여기까지 만들어졌다. 저장한 판을 이어서 생성하는 기능은 0.4에서 열린다.' : '')),
      h('h3', {}, '연대기 지표'),
      h('div', { class: 'metrics' },
        metric('생존 기간', `${(tl.endDay / DAYS_PER_YEAR).toFixed(0)}년`),
        metric('최대 인구', `${fmtInt(maxPop)}명`),
        metric('최대 에너지', fmtPower(last.energyW)),
        metric('누적 출생 · 사망', `${fmtInt(last.vital.birthsWomb + last.vital.birthsNatural)} · ${fmtInt(last.vital.deaths)}`),
        metric('드론', `${fmtKo(last.drones)}기`),
        metric('개척한 천체', `${bodies}곳`),
        metric('이정표', `${milestones}개`),
        metric('선택', `${choices.length}번 (자동 ${autos})`),
        // 0.3.2: 떠나보낸 씨앗선(성간 개척선)
        metric('씨앗선', seeds.ships ? `${seeds.ships}척 (${fmtInt(seeds.crew)}명)` : '없음')),
      h('div', { class: 'row gap center' },
        h('button', { class: 'btn', onclick: () => { clear(overlay); ended = false; seek(0); setSpeed(lastSpeed); } }, '처음부터 다시 보기'),
        h('button', { class: 'btn primary', onclick: () => exit() }, '타이틀로'))));
  }

  function showIssues() {
    const m = openModal('기록 검산 결과');
    if (!issues.length) m.body.append(h('p', {}, '오류와 경고가 없다.'));
    for (const i of issues) m.body.append(h('p', { class: `issue ${i.level}` }, h('b', {}, i.level === 'error' ? '오류 ' : '경고 '), h('code', {}, i.path), ' ', i.msg));
  }

  function seek(target: number) {
    hideTip();
    window.clearTimeout(holdTimer);
    choiceOpenFor = -1;
    ended = false;
    clear(overlay);
    day = Math.max(0, Math.min(target, tl.endDay - 0.01));
    waiting = false;
    // 이동한 지점 이전의 선택지는 이미 본 것으로 친다
    log.info('replay', '위치 이동', { day: Math.floor(day) });
    syncEvents(true);
    render(true);
  }

  function render(force = false) {
    const snap = tl.at(day);
    sumAd.textContent = adDate(rec.start.arrivalDate, day);
    sumColony.textContent = colonyLabel(day).replace('개척력 ', '');
    const yearAgo = tl.at(Math.max(0, day - DAYS_PER_YEAR));
    sumPop.textContent = `${fmtInt(snap.awake)} (${fmtDelta(snap.awake - yearAgo.awake)})${snap.population.dormant ? ` · 동면 ${fmtInt(snap.population.dormant)}` : ''}`;
    sumEnergy.textContent = fmtPower(snap.energyW);
    sumRes.textContent = `${fmtKo(snap.productionTpy)} t/년`;
    sumInd.textContent = `${fmtKo(snap.industryOutTpy)} t/년`;
    sumDrone.textContent = fmtKo(snap.drones);
    const f = snap.food;
    const warn = !!f && f.demandTpy > 0 && (f.ratio < 1 || f.stockT < f.demandTpy);
    foodBox.hidden = !f; // 식량을 다루지 않는 0.2 판만 숨긴다
    if (f) {
      sumFood.textContent = f.shortage > 0 ? `부족 ${Math.round(f.shortage * 100)}%` : Number.isFinite(f.ratio) ? `자급 ${(f.ratio * 100).toFixed(0)}%` : '자급 —';
      foodBox.classList.toggle('food-warn', warn);
      foodBox.classList.toggle('severe', warn && f.shortage > 0);
    }
    sys3d?.update(viewSnap(snap));
    segLabel.textContent = `구간 ${snap.segIndex + 1}/${rec.segments.length}${live && !rec.ending ? '+' : ''}`;
    scrubFill.style.width = `${(day / tl.endDay) * 100}%`;
    const now = performance.now();
    if ((force || now - lastStatsUpdate > 400) && (!statsDock || statsDock.classList.contains('open'))) {
      stats.update(day);
      lastStatsUpdate = now;
    }
    if (selection && infoBody && (force || now - lastInfo > 500)) {
      infoBody.innerHTML = infoHtml(rec, viewSnap(snap), selection);
      lastInfo = now;
    }
    if (!debugHud.hidden) debugHud.textContent = `day ${day.toFixed(1)} · seg ${snap.segIndex} · speed ${speed} · items ${shownItems}/${items.length}${live ? ` · ${live.status.kind}${waiting ? ' · 대기' : ''}` : ''}`;
    if (live && live.status.kind === 'error' && live.status.autoRetryAt) {
      const cd = liveBar.querySelector('.live-countdown');
      if (cd) cd.textContent = String(Math.max(0, Math.ceil((live.status.autoRetryAt - Date.now()) / 1000)));
    }
    if (live && liveSince && !liveBar.hidden) {
      const sec = liveBar.querySelector('.live-sec');
      if (sec) sec.textContent = `${Math.round((now - liveSince) / 1000)}초`;
    }
  }

  function frame(t: number) {
    const dt = Math.min(0.25, (t - lastT) / 1000);
    lastT = t;
    const card = overlay.firstElementChild as (HTMLElement & { _tick?: (dt: number) => void }) | null;
    card?._tick?.(dt);
    if (speed !== 0 && choiceOpenFor < 0 && !ended) {
      const next = day + SPEED_DAYS_PER_SEC[speed] * dt;
      // 이번 프레임 안에 구간이 끝나고 선택지가 있으면 거기서 멈춘다
      const segIdx = tl.segmentIndexAt(day);
      const seg = rec.segments[segIdx];
      const pendingNoLive = !live && seg.choice && !seg.choice.chosen; // 리플레이에서 고르지 않은 마지막 선택지는 건너뛴다
      if (seg.choice && !pendingNoLive && day < seg.endDay && next >= seg.endDay) {
        day = seg.endDay;
        syncEvents(false);
        render(true);
        openChoice(seg);
      } else if (next >= tl.endDay) {
        day = tl.endDay;
        syncEvents(false);
        render(true);
        if (live && !rec.ending) {
          // 다음 구간을 기다린다
          if (!waiting) {
            log.info('replay', '다음 구간 대기', { day: Math.floor(day), status: live.status.kind });
            waiting = true;
            drawLive();
          }
        } else showEnding();
      } else {
        day = next;
        syncEvents(false);
        render();
      }
    }
    raf = requestAnimationFrame(frame);
  }

  function onKey(e: KeyboardEvent) {
    if (document.querySelector('.modal-back')) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    if (e.key === ' ') {
      e.preventDefault();
      setSpeed(speed === 0 ? lastSpeed : 0);
    } else if (e.key === '1' || e.key === '2' || e.key === '3') setSpeed(Number(e.key) as Speed);
    else if (e.key === 'f' || e.key === 'F') toggleFullscreen();
    else if (e.key === 'a' || e.key === 'A') setArrows(!arrowsOn);
    else if (e.key === 'o' || e.key === 'O') setOrbit(!orbitOn);
    else if (e.key === 'Escape' && selection) select(null);
    else if (e.key === 'Enter' && choiceOpenFor >= 0 && !(live && pendingAt(choiceOpenFor))) closeChoice();
  }
  document.addEventListener('keydown', onKey);
  const unsubLog = log.onEntry(() => {
    debugHud.hidden = !log.debugMode;
  });

  function pendingAt(i: number): boolean {
    const c = rec.segments[i]?.choice;
    return !!c && !c.chosen;
  }

  // 세션 이벤트
  const unsubSeg = live?.onSegment(() => onNewSegment()) ?? (() => {});
  const unsubLive = live?.onChange(() => {
    drawLive();
    drawAi();
    if (live.status.kind === 'ended' && !ended) {
      // '이 판 끝내기' 또는 결말: 지금까지 만든 끝으로 가서 결말을 보여 준다
      tl = new Timeline(rec);
      buildItems();
      drawMarks();
      stats.setTimeline(tl);
      if (waiting || finishing()) {
        clear(overlay);
        choiceOpenFor = -1;
        day = tl.endDay;
        syncEvents(false);
        render(true);
        showEnding();
      }
    }
  }) ?? (() => {});
  /** '이 판 끝내기'를 눌렀으면 결말 카드를 바로 보여 준다 */
  function finishing(): boolean {
    return rec.ending?.type === '중단';
  }

  function exit() {
    cleanup();
    opts.onExit();
  }

  function cleanup() {
    cancelAnimationFrame(raf);
    window.clearTimeout(holdTimer);
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('click', closeMenu);
    unsubLog();
    unsubSeg();
    unsubLive();
    live?.destroy();
    sys3d?.destroy();
    window.clearTimeout(flashTimer);
    hideTip();
    log.info('replay', '리플레이 종료', { day: Math.floor(day) });
  }

  setSpeed(speed);
  syncEvents(true);
  drawAi();
  drawLive();
  render(true);
  raf = requestAnimationFrame((t) => {
    lastT = t;
    frame(t);
  });

  return cleanup;
}
