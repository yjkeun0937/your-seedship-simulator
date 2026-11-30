// 분석용 로그 보기: 최근 항목, 단계별 거르기, 내보내기, 지우기

import { downloadLog, log, type LogEntry, type LogLevel } from '../core/log';
import { clear, h } from './dom';
import { openModal } from './modal';

const LEVELS: (LogLevel | '전체')[] = ['전체', 'error', 'warn', 'info', 'debug'];
const LEVEL_KO: Record<LogLevel, string> = { error: '오류', warn: '경고', info: '정보', debug: '디버그' };

export function openLogViewer(): void {
  let filter: LogLevel | '전체' = '전체';
  const m = openModal('분석용 로그', { wide: true, onClose: () => unsub() });
  const summary = h('p', { class: 'muted' });
  const list = h('div', { class: 'log-list' });
  const filters = h('div', { class: 'seg-buttons' });
  for (const lv of LEVELS) {
    const b = h('button', { class: 'btn small', 'data-lv': lv }, lv === '전체' ? '전체' : LEVEL_KO[lv]);
    b.addEventListener('click', () => {
      filter = lv;
      render();
    });
    filters.append(b);
  }
  const actions = h(
    'div',
    { class: 'row gap' },
    h('button', { class: 'btn', onclick: () => downloadLog() }, 'JSONL로 내보내기'),
    h('button', {
      class: 'btn danger',
      onclick: () => {
        log.clear();
        log.info('app', '로그를 지웠다');
        render();
      },
    }, '로그 지우기'),
  );
  m.body.append(summary, filters, list, actions);

  function row(e: LogEntry): HTMLElement {
    const time = new Date(e.t).toLocaleTimeString('ko-KR', { hour12: false });
    return h(
      'div',
      { class: `log-row lv-${e.lv}` },
      h('span', { class: 'log-time' }, time),
      h('span', { class: 'log-lv' }, LEVEL_KO[e.lv]),
      h('span', { class: 'log-cat' }, e.cat),
      h('span', { class: 'log-msg' }, e.msg, e.data !== undefined ? h('code', {}, ' ' + JSON.stringify(e.data)) : null),
    );
  }

  function render() {
    const all = log.all();
    const counts = { error: 0, warn: 0, info: 0, debug: 0 } as Record<LogLevel, number>;
    for (const e of all) counts[e.lv]++;
    summary.textContent = `전체 ${all.length}건 · 오류 ${counts.error} · 경고 ${counts.warn} · 정보 ${counts.info} · 디버그 ${counts.debug}  |  디버그 모드 ${log.debugMode ? '켜짐' : '꺼짐'}  |  최근 300건만 보여 준다`;
    filters.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lv === filter)));
    clear(list);
    const shown = all.filter((e) => filter === '전체' || e.lv === filter).slice(-300).reverse();
    if (!shown.length) list.append(h('p', { class: 'muted' }, '항목이 없다.'));
    for (const e of shown) list.append(row(e));
  }
  const unsub = log.onEntry(() => render());
  render();
}
