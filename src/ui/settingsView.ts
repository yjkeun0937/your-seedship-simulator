// 설정 메뉴
// - AI 선택: 0.2에서 연결한다(지금은 자리만).
// - 선택지 수, 구간 길이: 새 게임의 기본값. 게임 중에는 바꿀 수 없다.
// - 로그: 디버그 모드, 보기, 내보내기.

import { downloadLog, log } from '../core/log';
import { applyFontScale, CHOICE_HOLD_STEPS, loadSettings, saveSettings, SEGMENT_YEAR_STEPS, type Settings } from '../core/settings';
import { h } from './dom';
import { openLogViewer } from './logViewer';
import { openModal } from './modal';

export function openSettings(opts: { inGame?: boolean; onChange?: (s: Settings) => void } = {}): void {
  const st = loadSettings();
  const m = openModal('설정');

  const save = () => {
    saveSettings(st);
    applyFontScale(st);
    opts.onChange?.(st);
  };

  const radio = <T extends string | number>(name: string, value: T, current: T, label: string, onPick: (v: T) => void, disabled = false) => {
    const input = h('input', { type: 'radio', name, value: String(value), checked: value === current, disabled });
    input.addEventListener('change', () => onPick(value));
    return h('label', { class: `radio${disabled ? ' disabled' : ''}` }, input, label);
  };

  const yearSelect = (value: number, onPick: (v: number) => void) => {
    const sel = h('select', { disabled: !!opts.inGame });
    for (const y of SEGMENT_YEAR_STEPS) sel.append(h('option', { value: String(y), selected: y === value }, `${y}년`));
    sel.addEventListener('change', () => onPick(Number(sel.value)));
    return sel;
  };

  const lockNote = opts.inGame ? h('p', { class: 'note' }, '게임 중에는 바꿀 수 없다. 다음 새 게임부터 적용된다.') : null;

  m.body.append(
    section(
      'AI',
      h('p', { class: 'muted' }, 'AI 선택은 0.2에서 연결한다. 고르면 “xxx 모델이 사용됩니다”라고 알려 준다.'),
      h('div', { class: 'row gap' }, h('select', { disabled: true }, h('option', {}, '연결 안 됨 (0.2 예정)'))),
    ),
    section(
      '진행 방식 (새 게임 기본값)',
      lockNote,
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, '선택지 수'),
        radio('opt', '2', st.optionCount, '항상 2개', (v) => { st.optionCount = v; save(); }, !!opts.inGame),
        radio('opt', '2-3', st.optionCount, '2~3개', (v) => { st.optionCount = v; save(); }, !!opts.inGame)),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, '구간 길이'),
        yearSelect(st.segmentMinYears, (v) => { st.segmentMinYears = v; save(); }), ' ~ ',
        yearSelect(st.segmentMaxYears, (v) => { st.segmentMaxYears = v; save(); })),
    ),
    section(
      '화면',
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, '항성계 화면'),
        radio('layout', '3d', st.screenLayout, '3D (0.1.3)', (v) => { st.screenLayout = v; save(); }),
        radio('layout', 'line', st.screenLayout, '일직선 (0.1.2)', (v) => { st.screenLayout = v; save(); })),
      opts.inGame ? h('p', { class: 'note' }, '항성계 화면은 메뉴의 ‘화면 바꾸기’로 바로 바꿀 수 있다.') : null,
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, '기본 배속'),
        radio('spd', 1, st.defaultSpeed, '1배', (v) => { st.defaultSpeed = v; save(); }),
        radio('spd', 2, st.defaultSpeed, '2배', (v) => { st.defaultSpeed = v; save(); }),
        radio('spd', 3, st.defaultSpeed, '3배', (v) => { st.defaultSpeed = v; save(); })),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, '선택지 표시 시간'),
        ...CHOICE_HOLD_STEPS.map((sec) => radio('hold', sec, st.choiceHoldSec, `${sec}초`, (v) => { st.choiceHoldSec = v; save(); }))),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, '글자 크기'),
        radio('font', 1, st.fontScale, '보통', (v) => { st.fontScale = v; save(); }),
        radio('font', 1.15, st.fontScale, '크게', (v) => { st.fontScale = v; save(); }),
        radio('font', 1.3, st.fontScale, '더 크게', (v) => { st.fontScale = v; save(); })),
    ),
    section(
      '분석용 로그',
      h('p', { class: 'muted' }, '브라우저 안에만 저장한다. API 키는 기록하지 않는다. 디버그 모드를 켜면 재생 중 사건 하나하나까지 기록한다.'),
      debugToggle(),
      h('div', { class: 'row gap' },
        h('button', { class: 'btn', onclick: () => openLogViewer() }, '로그 보기'),
        h('button', { class: 'btn', onclick: () => downloadLog() }, 'JSONL로 내보내기')),
    ),
  );
}

function section(title: string, ...children: (Node | null)[]): HTMLElement {
  return h('section', { class: 'settings-section' }, h('h3', {}, title), ...children);
}

function debugToggle(): HTMLElement {
  const input = h('input', { type: 'checkbox', checked: log.debugMode });
  input.addEventListener('change', () => log.setDebug(input.checked));
  return h('label', { class: 'check' }, input, '디버그 모드');
}
