// 설정 창(v0.12): 새 게임 기본값, 자동 결정(기준·시간 슬라이드·무한 대기), 미리 생성, 글자 크기, AI, 로그

import { freeCallsLeft, isReady, loadAi, modelNameOf, PROVIDERS } from '../ai/config';
import { downloadLog } from '../app/log';
import { applyFontScale, HOLD_MAX, HOLD_MIN, loadSettings, saveSettings, SEGMENT_YEAR_STEPS, type Settings } from '../app/settings';
import { openAiSettings } from './aiSettingsView';
import { clear, h } from './dom';
import { openLogViewer } from './logViewer';
import { openModal } from './modal';

export function openSettings(opts: { onClose?: (s: Settings) => void; inGame?: boolean } = {}): void {
  const st = loadSettings();
  const m = openModal('설정', { onClose: () => opts.onClose?.(loadSettings()) });
  const body = h('div', { class: 'settings' });
  m.body.append(body);
  const save = () => {
    saveSettings(st);
    applyFontScale(st);
  };

  const radios = <T extends string | number>(name: string, label: string, items: [T, string][], get: () => T, set: (v: T) => void, note?: string) => {
    const row = h('div', { class: 'field' }, h('span', { class: 'field-label' }, label));
    for (const [v, text] of items) {
      const r = h('input', { type: 'radio', name, checked: get() === v });
      r.addEventListener('change', () => {
        set(v);
        save();
        draw();
      });
      row.append(h('label', { class: 'radio' }, r, text));
    }
    if (note) row.append(h('span', { class: 'muted small' }, note));
    return row;
  };

  const draw = () => {
    clear(body);
    // 자동 결정
    const auto = h('section', { class: 'settings-section' }, h('h3', {}, '자동 결정'));
    auto.append(radios('st-auto', '기준', [['recommend', '추천안(코드 추천 점수 1위)'], ['prob', '성향 확률(개척민이 고를 가능성)']], () => st.autoDecide, (v) => (st.autoDecide = v)));
    const slider = h('input', { type: 'range', min: HOLD_MIN, max: HOLD_MAX, step: 1, value: st.holdSec, disabled: st.holdInfinite });
    const out = h('span', { class: 'hold-out' }, `${st.holdSec}초`);
    slider.addEventListener('input', () => {
      st.holdSec = Number(slider.value);
      out.textContent = `${st.holdSec}초`;
    });
    slider.addEventListener('change', save);
    const inf = h('input', { type: 'checkbox', checked: st.holdInfinite });
    inf.addEventListener('change', () => {
      st.holdInfinite = inf.checked;
      save();
      draw();
    });
    auto.append(
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, '기다리는 시간'), slider, out, h('label', { class: 'check' }, inf, '무한 대기(자동 결정 안 함)')),
      h('p', { class: 'muted small' }, '선택 카드가 뜬 뒤 이 시간 동안 고르지 않으면 위 기준으로 고른다. 게임 중에 바꾸면 다음 선택부터 적용된다.'),
    );
    // 새 게임 기본값
    const ng = h('section', { class: 'settings-section' }, h('h3', {}, '새 게임 기본값'));
    ng.append(radios('st-opt', '선택안 수', [['2', '2개'], ['2-3', '2~3개']], () => st.optionCount, (v) => (st.optionCount = v)));
    const segRow = h('div', { class: 'field' }, h('span', { class: 'field-label' }, '구간 길이'));
    const mk = (key: 'segmentMinYears' | 'segmentMaxYears') => {
      const sel = h('select', {});
      for (const y of SEGMENT_YEAR_STEPS) sel.append(h('option', { value: y, selected: st[key] === y }, `${y}년`));
      sel.addEventListener('change', () => {
        st[key] = Number(sel.value);
        save();
        draw();
      });
      return sel;
    };
    segRow.append(mk('segmentMinYears'), '~', mk('segmentMaxYears'));
    ng.append(segRow);
    ng.append(radios('st-pre', '미리 생성', [['plan', '플랜 기본값'], ['on', '켬'], ['off', '끔']], () => st.pregenerate, (v) => (st.pregenerate = v), '선택안마다 다음 구간을 미리 계산·서술해 둔다(AI 호출이 선택안 수만큼 는다)'));
    // 화면
    const view = h('section', { class: 'settings-section' }, h('h3', {}, '화면'));
    view.append(radios('st-speed', '기본 재생 속도', [[1, '1배'], [2, '2배'], [3, '3배']], () => st.defaultSpeed, (v) => (st.defaultSpeed = v as 1 | 2 | 3)));
    view.append(radios('st-font', '글자 크기', [[1, '보통'], [1.15, '크게'], [1.3, '아주 크게']], () => st.fontScale, (v) => (st.fontScale = v as 1 | 1.15 | 1.3)));
    // AI
    const cfg = loadAi();
    const left = freeCallsLeft(cfg);
    const aiBtn = h('button', { class: 'btn small' }, 'AI 설정 열기');
    aiBtn.addEventListener('click', () => openAiSettings({ onClose: () => draw() }));
    const ai = h('section', { class: 'settings-section' }, h('h3', {}, 'AI'),
      h('div', { class: 'field' }, h('span', {}, `${PROVIDERS[cfg.provider].name} · ${modelNameOf(cfg)}${isReady(cfg) ? '' : ' (키 없음)'}${left !== null ? ` · 오늘 남은 호출 약 ${left}` : ''}`), aiBtn));
    // 로그
    const logBtn = h('button', { class: 'btn small' }, '로그 보기');
    logBtn.addEventListener('click', () => openLogViewer());
    const dlBtn = h('button', { class: 'btn small' }, '로그 내보내기');
    dlBtn.addEventListener('click', () => downloadLog());
    const logs = h('section', { class: 'settings-section' }, h('h3', {}, '분석용 로그'), h('div', { class: 'row' }, logBtn, dlBtn));
    body.append(auto, ng, view, ai, logs);
  };
  draw();
}
