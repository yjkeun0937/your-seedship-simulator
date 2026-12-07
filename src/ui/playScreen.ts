// 게임 화면(v0.12 최소, 텍스트). 기획 `claude/v0.12-기획.md` 2·6장.
// 장(章)은 계산되자마자 코드 사건으로 재생하고, AI 장면은 도착하는 대로 그 달에 끼운다(결정 1).
// 장 끝에서 선택 카드: 질문·선택안·추천·개척민 가능성·상황, 자동 결정(추천안/성향 확률, 3~60초 또는 무한 대기).

import { freeCallsLeft, loadAi, modelNameOf, PROVIDERS } from '../ai/config';
import { AI_ERROR_TEXT } from '../ai/providers';
import { loadSettings } from '../app/settings';
import { downloadRecord } from '../app/store';
import { log } from '../app/log';
import { RES_IDS } from '../sim/data';
import { KIND_NAME } from '../sim/story/engine';
import type { CodeEvent } from '../sim/types';
import { adDate, dateLabel, num, policyName, threadsOf } from '../narrate/brief';
import type { Chapter } from '../narrate/record';
import type { PlaySession } from '../narrate/session';
import { openAiSettings } from './aiSettingsView';
import { clear, h } from './dom';
import { openLogViewer } from './logViewer';
import { openSettings } from './settingsView';

/** 재생 속도(개월/초): 1배 1개월/1.5초, 2배 2개월/초, 3배 4개월/초 */
const SPEEDS = [0, 1 / 1.5, 2, 4];
/** 같은 달에 묶어 보이는 늘 있는 사건 */
const ROUTINE = new Set(['complete', 'birth', 'birthFail', 'thaw', 'thawEnd', 'podLoss', 'relocate']);
const FOOD = RES_IDS.indexOf('food');

export interface PlayScreenOptions {
  session: PlaySession;
  onExit: () => void;
}

export function mountPlay(root: HTMLElement, opts: PlayScreenOptions): () => void {
  const ses = opts.session;
  const rec = ses.rec;
  const settings = loadSettings();
  let speed = settings.defaultSpeed as number;
  let playing = true;
  // 화면 커서: 이 달 앞까지 보여 준다. 이어서 하기는 마지막 장 처음부터 다시 보여 준다
  const lastCh = rec.chapters[rec.chapters.length - 1];
  let cursor = lastCh ? lastCh.from : 0;
  let acc = 0;
  let error: string | null = null;
  let countdown: { left: number; seg: number } | null = null;

  // ---------------------------------------------------------------- 뼈대
  const top = h('header', { class: 'p-top' });
  const story = h('section', { class: 'p-story', 'aria-live': 'polite' });
  const card = h('div', { class: 'p-card-slot' });
  const side = h('aside', { class: 'p-side' });
  const screen = h('div', { class: 'play' }, top, h('div', { class: 'p-main' }, h('div', { class: 'p-left' }, story, card), side));
  clear(root);
  root.append(screen);

  const chEls = new Map<number, { el: HTMLElement; shown: number; narr: Chapter['narration'] | null; pending: boolean }>();

  // ---------------------------------------------------------------- 위 줄
  const menuBtn = h('button', { class: 'btn small' }, '☰ 메뉴');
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
  );
  menuBtn.addEventListener('click', () => (menu.hidden = !menu.hidden));
  const stats = h('div', { class: 'p-stats' });
  top.append(h('div', { class: 'p-menu-wrap' }, menuBtn, menu), stats);

  function drawTop(): void {
    clear(stats);
    const s = ses.state;
    const m = Math.min(cursor, s.m);
    const sm = rec.series[Math.max(0, Math.min(rec.series.length - 1, m - 1))];
    const stat = (label: string, value: string, title?: string) => h('span', { class: 'p-stat', title: title ?? '' }, h('small', {}, label), value);
    stats.append(stat('날짜', dateLabel(s, m)));
    if (sm) {
      const pop = sm.pop[0] + sm.pop[1] + sm.pop[2];
      const foodUse = Math.max(1, pop * 100);
      stats.append(
        stat('인구', `${num(pop)}`, `성인 ${num(sm.pop[0])} · 아동 ${num(sm.pop[1])} · 노년 ${num(sm.pop[2])} · 동면 ${num(sm.pop[3])} · 태아 ${num(sm.pop[5])}`),
        stat('식량', `${Math.round(sm.stock[FOOD] / foodUse)}개월분`),
        stat('에너지', `${num(sm.energy[0])} / ${num(sm.energy[1])}`, '생산 / 사용'),
        stat('사기·결속·정당성', sm.society.map((v) => Math.round(v)).join(' · ')),
        stat('기술', `T${Math.floor(sm.tech)}${sm.tech % 1 ? ` (+${Math.round((sm.tech % 1) * 100)}%)` : ''} · 연구 ${num(sm.research[0])}`),
        stat('거점', `${sm.bases}곳 · 천체 ${sm.bodies}`),
      );
    }
    const cfg = loadAi();
    const left = freeCallsLeft(cfg);
    const u = rec.usage;
    stats.append(stat('AI', `${PROVIDERS[cfg.provider].name} · 호출 ${u.calls}${left !== null ? ` · 남은 ${left}` : ''}`, `${modelNameOf(cfg)} · 입력 ${num(u.input)} · 출력 ${num(u.output)} 토큰 · 약 $${u.costUsd.toFixed(3)} · 코드 문장 ${u.fallbacks}회`));
  }

  // ---------------------------------------------------------------- 이야기 창

  function eventsIn(from: number, to: number): CodeEvent[] {
    return ses.state.events.filter((e) => e.m >= from && e.m < to);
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
        col.append(h('div', { class: `p-ev k-${e.kind}` }, h('span', { class: 'p-ev-kind' }, KIND_NAME[e.kind] ?? e.kind), e.text));
      }
      // 늘 있는 사건(완공·출생 등)은 달마다 한 줄로 묶고, 펼치면 내역을 보인다
      if (routine.size) {
        const det = h('details', { class: 'p-ev routine' }, h('summary', {}, [...routine].map(([k, arr]) => `${KIND_NAME[k] ?? k} ${arr.length}`).join(' · ')));
        for (const arr of routine.values()) for (const e of arr) det.append(h('div', { class: 'p-ev-sub' }, e.text));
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
      card.append(h('div', { class: 'p-card end' }, h('h3', {}, `기록의 끝 — ${rec.ended.kind}`), h('p', {}, `${dateLabel(ses.state, rec.ended.m)}. ${rec.chapters.length}장, 선택 ${rec.choices.length}번.`), h('div', { class: 'row' }, dl, exit)));
      return;
    }
    const pend = ses.pending;
    if (!pend?.options) return;
    const n = last.narration;
    const opts2 = pend.options;
    const el = h('div', { class: 'p-card choice' });
    const weight = pend.weight ? h('span', { class: `p-badge w-${pend.weight}` }, pend.weight) : null;
    el.append(h('div', { class: 'p-card-head' }, h('span', { class: 'p-agenda' }, pend.agenda?.label ?? '평시'), weight));
    el.append(h('h3', {}, n.question ?? pend.question ?? '어떻게 할까?'));
    const sit = pend.situation;
    if (sit?.crisis || sit?.survivalNeeds.length || sit?.deferred.length) {
      const ul = h('ul', { class: 'p-sit' });
      if (sit.crisis) ul.append(h('li', {}, `긴급 상황: ${sit.crisis}`));
      if (sit.survivalNeeds.length) ul.append(h('li', {}, `생존급 필요: ${sit.survivalNeeds.join(', ')}`));
      if (sit.deferred.length) ul.append(h('li', {}, `미뤄지는 일: ${sit.deferred.join(', ')}`));
      el.append(ul);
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
  }

  function pick(i: number, by: 'player' | 'auto-recommend' | 'auto-prob'): void {
    countdown = null;
    const pend = ses.pending;
    if (!pend || ses.busy) return;
    log.info('replay', `선택 ${i + 1} (${by})`);
    const p = by === 'player' ? ses.choose(i, 'player') : ses.autoChoose();
    p.catch(onErr);
    playing = true;
    render();
  }

  // ---------------------------------------------------------------- 옆 칸

  function renderSide(): void {
    clear(side);
    const ctl = h('div', { class: 'p-ctl' });
    const pp = h('button', { class: 'btn small', title: '일시정지·재생 (Space)' }, playing ? '⏸' : '▶');
    pp.addEventListener('click', () => {
      playing = !playing;
      render();
    });
    ctl.append(pp);
    for (const sp of [1, 2, 3]) {
      const b = h('button', { class: 'btn small', 'aria-pressed': String(speed === sp) }, `${sp}배`);
      b.addEventListener('click', () => {
        speed = sp;
        render();
      });
      ctl.append(b);
    }
    const skip = h('button', { class: 'btn small', title: '이 장의 끝으로' }, '⏭');
    skip.addEventListener('click', () => {
      const last = rec.chapters[rec.chapters.length - 1];
      if (last) cursor = Math.max(cursor, last.to);
      render();
    });
    ctl.append(skip);
    side.append(ctl);
    if (ses.aiOff) {
      const fix = h('button', { class: 'btn small' }, 'AI 설정');
      fix.addEventListener('click', () => openAiSettings({ onClose: (cfg) => ses.setConfig(cfg) }));
      side.append(h('div', { class: 'p-warn' }, h('p', {}, `AI를 쓸 수 없어 코드 문장으로 진행 중이다: ${AI_ERROR_TEXT[ses.aiOff]}`), fix));
    }
    const s = ses.state;
    const last = rec.chapters[rec.chapters.length - 1];
    const live = !last || cursor >= last.to;
    // 시행 중인 방침
    const d = s.story?.directive;
    const box = (title: string, ...kids: (Node | string)[]) => h('section', { class: `p-box${live ? '' : ' dim'}` }, h('h4', {}, title), ...kids);
    if (d && d.w0 > 0) side.append(box('시행 중인 방침', h('p', {}, `${d.label} — ${adDate(s, d.startM + d.delayM)}부터 ${d.months - d.delayM}개월, 시작 세기 ${d.w0.toFixed(2)}(반영률 ${Math.round(d.reflection * 100)}%)`)));
    // 열린 실
    const ths = threadsOf(s);
    const ul = h('ul', { class: 'p-threads' });
    for (const t of ths) ul.append(h('li', {}, h('span', { class: `p-who ${t.who === '개인' ? 'one' : 'many'}` }, t.who), t.text));
    side.append(box(`열린 실${live ? '' : ' (장 끝 기준)'}`, ths.length ? ul : h('p', { class: 'muted' }, '없음')));
    // 선택 기록
    const cl = h('ol', { class: 'p-choices', reversed: true });
    for (const c of rec.choices.slice(-8).reverse()) cl.append(h('li', {}, `${adDate(s, c.m)} ${policyName(c.policy)}`, h('small', { class: 'muted' }, c.by === 'player' ? '' : c.by === 'auto-prob' ? ' · 자동(성향)' : ' · 자동(추천)')));
    side.append(box('지난 선택', rec.choices.length ? cl : h('p', { class: 'muted' }, '아직 없음')));
  }

  // ---------------------------------------------------------------- 진행

  function render(): void {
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
    // 자동 결정 시간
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

  const unsub = ses.onChange(() => render());
  const onKey = (e: KeyboardEvent) => {
    if (document.querySelector('.modal-back') || e.target instanceof HTMLInputElement) return;
    if (e.key === ' ') {
      e.preventDefault();
      playing = !playing;
      render();
    } else if (/^[1-3]$/.test(e.key) && ses.pending && card.querySelector('.p-opt')) {
      const i = Number(e.key) - 1;
      if (ses.pending.options && i < ses.pending.options.length) pick(i, 'player');
    }
  };
  document.addEventListener('keydown', onKey);
  render();
  void ses.start().catch(onErr);

  return () => {
    clearInterval(timer);
    unsub();
    document.removeEventListener('keydown', onKey);
    ses.destroy();
  };
}
