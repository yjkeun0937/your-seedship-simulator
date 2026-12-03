// 새로 하기(0.2): 항성계 만들기와 시작 조건 화면은 0.3.1에서 열린다.
// 지금은 케이론 샘플의 시작 조건으로 새 이야기를 시작한다. 같은 설정에서 다른 이야기가 나오는지 비교할 수 있다.

import { isReady, loadAi, modelNameOf, modelOf, planOf, PROVIDERS, type AiConfig } from '../ai/config';
import { loadSettings, SEGMENT_YEAR_STEPS } from '../core/settings';
import type { PlayRecord } from '../core/types';
import { newKeironRecord, KEIRON_WORLD } from '../engine/world';
import { openAiSettings } from './aiSettingsView';
import { h } from './dom';
import { openModal } from './modal';

export function openNewGame(onStart: (rec: PlayRecord, cfg: AiConfig) => void): void {
  const st = loadSettings();
  const m = openModal('새로 하기', { wide: true });
  const local = {
    optionCount: st.optionCount,
    min: st.segmentMinYears,
    max: st.segmentMaxYears,
    autoDecide: st.autoDecide,
    pregenerate: st.pregenerate,
  };

  const draw = () => {
    m.body.replaceChildren();
    const cfg = loadAi();
    const ready = isReady(cfg);
    const plan = planOf(cfg);
    const pre = local.pregenerate === 'plan' ? plan.pregenerateDefault : local.pregenerate === 'on';

    const radio = <T extends string>(name: string, value: T, cur: T, label: string, pick: (v: T) => void) => {
      const input = h('input', { type: 'radio', name, value, checked: value === cur });
      input.addEventListener('change', () => {
        pick(value);
        draw();
      });
      return h('label', { class: 'radio' }, input, label);
    };
    const yearSel = (v: number, pick: (y: number) => void) => {
      const sel = h('select', {});
      for (const y of SEGMENT_YEAR_STEPS) sel.append(h('option', { value: String(y), selected: y === v }, `${y}년`));
      sel.addEventListener('change', () => {
        pick(Number(sel.value));
        if (local.min > local.max) [local.min, local.max] = [local.max, local.min];
        draw();
      });
      return sel;
    };

    const w = KEIRON_WORLD;
    m.body.append(
      h('section', { class: 'settings-section' },
        h('h3', {}, '시작 조건'),
        h('p', {}, h('b', {}, '케이론 계'), ' · 씨앗호 · 2070년 출발 · 198년 항해 · 11.9광년 · 보통의 개척'),
        h('p', { class: 'muted small' }, `동면인 ${w.ship.colonists}명, 배아 ${w.ship.embryos.toLocaleString()}개, 인공자궁 ${w.ship.wombs}기, 드론 ${w.ship.drones}기. 식량: 동면인 전원 ${w.ship.foodStockMonths ?? 24}개월분 비축, ${w.ship.foodFacilities ?? '수경 농장'}. 도착 점검: ${w.arrivalCards.map((c) => c.text).join(' ')}`),
        h('p', { class: 'note' }, '항성계 만들기와 시작 조건 설정은 0.3.1에서 열린다. 지금은 샘플과 같은 시작 조건에서 새 이야기를 만든다. 0.3부터 식량 자급률과 실패한 판정의 손실(퇴보)이 수치에 반영된다.')),
      h('section', { class: 'settings-section' },
        h('h3', {}, 'AI'),
        h('p', {}, `${PROVIDERS[cfg.provider].name} · ${plan.label} — `, h('b', {}, modelNameOf(cfg)), ' 모델이 사용됩니다.'),
        !ready ? h('p', { class: 'note' }, '키가 없다. AI 설정에서 키를 넣거나 모의 AI를 고른다.') : null,
        h('button', { class: 'btn', onclick: () => openAiSettings({ onClose: () => draw() }) }, 'AI 설정')),
      h('section', { class: 'settings-section' },
        h('h3', {}, '진행 방식 (이번 판에 고정)'),
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, '선택지 수'),
          radio('ng-opt', '2', local.optionCount, '항상 2개', (v) => (local.optionCount = v)),
          radio('ng-opt', '2-3', local.optionCount, '2~3개', (v) => (local.optionCount = v))),
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, '구간 길이'),
          yearSel(local.min, (v) => (local.min = v)), ' ~ ', yearSel(local.max, (v) => (local.max = v))),
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, '자동 결정'),
          radio('ng-auto', 'prob', local.autoDecide, '확률 결정', (v) => (local.autoDecide = v)),
          radio('ng-auto', 'ai', local.autoDecide, 'AI 추천', (v) => (local.autoDecide = v))),
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, '미리 생성'),
          radio('ng-pre', 'plan', local.pregenerate, `플랜 기본값(${plan.pregenerateDefault ? '켬' : '끔'})`, (v) => (local.pregenerate = v)),
          radio('ng-pre', 'on', local.pregenerate, '켬', (v) => (local.pregenerate = v)),
          radio('ng-pre', 'off', local.pregenerate, '끔', (v) => (local.pregenerate = v))),
        h('p', { class: 'muted small' }, pre
          ? '선택지가 나오면 선택안마다 다음 구간을 미리 만든다. 기다림이 줄지만 호출이 선택안 수만큼 는다.'
          : '선택한 뒤에 다음 구간을 만든다. 구간마다 AI 응답을 기다리지만 호출이 가장 적다.')),
    );
    const start = h('button', { class: 'btn primary big-ish', disabled: !ready }, '이야기 시작');
    start.addEventListener('click', () => {
      const id = `g-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.random().toString(36).slice(2, 7)}`;
      const rec = newKeironRecord({
        id,
        optionCount: local.optionCount,
        segmentYears: [local.min, local.max],
        autoDecide: local.autoDecide,
        pregenerate: pre,
        ai: { provider: cfg.provider, plan: cfg.plan, model: modelOf(cfg) },
      });
      m.close();
      onStart(rec, cfg);
    });
    m.body.append(h('div', { class: 'row gap end' }, h('button', { class: 'btn', onclick: () => m.close() }, '취소'), start));
  };
  draw();
}
