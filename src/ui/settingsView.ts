// 설정 메뉴
// - AI: 지금 쓰는 AI와 모델. 'AI 설정'에서 제공자·플랜·키를 바꾼다.
// - 진행 방식(선택지 수, 구간 길이, 자동 결정 방식, 미리 생성): 새 게임의 기본값. 게임 중에는 바꿀 수 없다.
// - 로그: 디버그 모드, 보기, 내보내기.

import { downloadLog, log } from '../core/log';
import { freeCallsLeft, isReady, loadAi, modelNameOf, PROVIDERS } from '../ai/config';
import { openAiSettings } from './aiSettingsView';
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
    section('AI', aiSummary(() => m.close())),
    section(
      '진행 방식 (새 게임 기본값)',
      lockNote,
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, '선택지 수'),
        radio('opt', '2', st.optionCount, '항상 2개', (v) => { st.optionCount = v; save(); }, !!opts.inGame),
        radio('opt', '2-3', st.optionCount, '2~3개', (v) => { st.optionCount = v; save(); }, !!opts.inGame)),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, '구간 길이'),
        yearSelect(st.segmentMinYears, (v) => { st.segmentMinYears = v; save(); }), ' ~ ',
        yearSelect(st.segmentMaxYears, (v) => { st.segmentMaxYears = v; save(); })),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, '자동 결정'),
        radio('auto', 'prob', st.autoDecide, '확률 결정', (v) => { st.autoDecide = v; save(); }, !!opts.inGame),
        radio('auto', 'ai', st.autoDecide, 'AI 추천', (v) => { st.autoDecide = v; save(); }, !!opts.inGame)),
      h('p', { class: 'muted small' }, '선택지를 그냥 두면 자동으로 정해진다. 확률 결정은 AI가 붙인 선택안별 가능성으로 주사위를 굴리고, AI 추천은 늘 첫 번째 안(AI 추천안)으로 간다.'),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, '미리 생성'),
        radio('pre', 'plan', st.pregenerate, '플랜 기본값', (v) => { st.pregenerate = v; save(); }, !!opts.inGame),
        radio('pre', 'on', st.pregenerate, '켬', (v) => { st.pregenerate = v; save(); }, !!opts.inGame),
        radio('pre', 'off', st.pregenerate, '끔', (v) => { st.pregenerate = v; save(); }, !!opts.inGame)),
      h('p', { class: 'muted small' }, '켜면 선택지가 나올 때 선택안마다 다음 구간을 미리 만들어 기다림이 준다. 대신 AI 호출이 선택안 수만큼 는다. 플랜 기본값은 유료 켬, 무료 끔.'),
    ),
    section(
      '화면',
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

function aiSummary(closeSettings: () => void): HTMLElement {
  const c = loadAi();
  const left = freeCallsLeft(c);
  const btn = h('button', { class: 'btn' }, 'AI 설정');
  btn.addEventListener('click', () => {
    closeSettings();
    openAiSettings();
  });
  return h('div', {},
    h('p', {}, `${PROVIDERS[c.provider].name} · ${PROVIDERS[c.provider].plans[c.plan].label} — `, h('b', {}, modelNameOf(c)), ' 모델이 사용됩니다.'),
    !isReady(c) ? h('p', { class: 'note' }, '키가 없다. AI 설정에서 키를 넣거나 모의 AI를 고른다.') : null,
    left !== null ? h('p', { class: 'muted small' }, `오늘 남은 무료 호출 약 ${left}회(이 브라우저에서 센 값)`) : null,
    btn);
}

function section(title: string, ...children: (Node | null)[]): HTMLElement {
  return h('section', { class: 'settings-section' }, h('h3', {}, title), ...children);
}

function debugToggle(): HTMLElement {
  const input = h('input', { type: 'checkbox', checked: log.debugMode });
  input.addEventListener('change', () => log.setDebug(input.checked));
  return h('label', { class: 'check' }, input, '디버그 모드');
}
