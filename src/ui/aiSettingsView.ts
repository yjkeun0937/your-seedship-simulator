// AI 설정 창: 제공자 → 플랜 → 키 입력과 연결 시험 → "xxx 모델이 사용됩니다"
// 키는 이 브라우저에만 저장하고 다른 곳으로 보내지 않는다(AI 제공자에게 직접 보내는 요청 말고는).

import { freeCallsLeft, isReady, loadAi, markFirstRunShown, modelNameOf, PROVIDER_IDS, PROVIDERS, saveAi, type AiConfig, type ProviderId } from '../ai/config';
import { AI_ERROR_TEXT, AiError, testConnection } from '../ai/providers';
import { log } from '../app/log';
import { clear, h } from './dom';
import { openModal } from './modal';

export function openAiSettings(opts: { firstRun?: boolean; onClose?: (cfg: AiConfig) => void } = {}): void {
  const cfg = loadAi();
  if (opts.firstRun) markFirstRunShown();
  const m = openModal(opts.firstRun ? '처음 시작: AI 설정' : 'AI 설정', { onClose: () => opts.onClose?.(loadAi()) });
  const body = h('div', { class: 'ai-settings' });
  m.body.append(body);

  const draw = () => {
    clear(body);
    const prov = PROVIDERS[cfg.provider];
    const plan = prov.plans[cfg.plan];

    if (opts.firstRun) {
      body.append(h('p', {}, '이 게임은 코드가 세계를 계산하고, AI가 구간마다 그 일을 이야기로 쓰고 선택지 문장을 쓴다. 쓸 AI를 고른다. 키가 없으면 ', h('b', {}, 'Gemini 무료 키'), '가 가장 쉽다(카드 등록 없이 Google AI Studio에서 발급). 키 없이 둘러보려면 ‘모의 AI’를 고른다. AI가 응답하지 못하면 코드 문장으로 계속 진행한다.'));
    }

    // 제공자
    const provRow = h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'AI'));
    for (const id of PROVIDER_IDS) {
      const input = h('input', { type: 'radio', name: 'ai-prov', value: id, checked: id === cfg.provider });
      input.addEventListener('change', () => {
        cfg.provider = id as ProviderId;
        cfg.plan = Object.keys(PROVIDERS[cfg.provider].plans)[0];
        save();
        draw();
      });
      provRow.append(h('label', { class: 'radio' }, input, PROVIDERS[id].name));
    }
    body.append(provRow);

    // 플랜
    const planRow = h('div', { class: 'field' }, h('span', { class: 'field-label' }, cfg.provider === 'mock' ? '방식' : '플랜'));
    for (const [pid, p] of Object.entries(prov.plans)) {
      const input = h('input', { type: 'radio', name: 'ai-plan', value: pid, checked: pid === cfg.plan });
      input.addEventListener('change', () => {
        cfg.plan = pid;
        save();
        draw();
      });
      planRow.append(h('label', { class: 'radio' }, input, p.label));
    }
    if (cfg.provider === 'claude') planRow.append(h('span', { class: 'muted small' }, ' (Claude는 무료 API가 없다. Claude 구독과 API 결제는 별개다)'));
    body.append(planRow);

    body.append(h('p', { class: 'model-line' }, h('b', {}, modelNameOf(cfg)), ' 모델이 사용됩니다.'));
    if (plan.note) body.append(h('p', { class: 'note' }, plan.note));
    if (plan.dailyLimit) {
      const left = freeCallsLeft(cfg);
      body.append(h('p', { class: 'muted small' }, `무료 한도: 하루 약 ${plan.dailyLimit}회 (이 브라우저에서 센 오늘 남은 호출 약 ${left}회). 무료 플랜은 선택안별 미리 생성을 끄는 것이 기본이다.`));
    }

    // 키
    if (cfg.provider !== 'mock') {
      const key = h('input', { type: 'password', class: 'key-input', placeholder: `${prov.keyPrefix}…`, value: cfg.keys[cfg.provider] ?? '', autocomplete: 'off', spellcheck: 'false' });
      key.addEventListener('change', () => {
        cfg.keys[cfg.provider] = key.value.trim();
        save();
        status.textContent = '';
      });
      key.addEventListener('input', () => {
        cfg.keys[cfg.provider] = key.value.trim();
        updateDone();
      });
      const show = h('button', { class: 'btn small', type: 'button' }, '보기');
      show.addEventListener('click', () => {
        key.type = key.type === 'password' ? 'text' : 'password';
        show.textContent = key.type === 'password' ? '보기' : '숨기기';
      });
      const status = h('span', { class: 'test-status' });
      const testBtn = h('button', { class: 'btn' }, '연결 시험');
      testBtn.addEventListener('click', async () => {
        cfg.keys[cfg.provider] = key.value.trim();
        save();
        testBtn.disabled = true;
        status.className = 'test-status';
        status.textContent = '시험 중…';
        try {
          const model = await testConnection(cfg);
          status.className = 'test-status ok';
          status.textContent = `연결됨 (${model})`;
          log.info('ai', '연결 시험 성공', { provider: cfg.provider, model });
        } catch (e) {
          const err = e instanceof AiError ? e : new AiError('network', String(e));
          status.className = 'test-status bad';
          status.textContent = `${AI_ERROR_TEXT[err.kind]} (${err.message.slice(0, 160)})`;
          log.warn('ai', '연결 시험 실패', { provider: cfg.provider, kind: err.kind, msg: err.message });
        } finally {
          testBtn.disabled = false;
        }
      });
      body.append(
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'API 키'), key, show),
        h('p', { class: 'muted small' }, '키는 이 브라우저에만 저장한다. 게임은 키를 AI 제공자에게 직접 보내는 요청에만 쓰고, 로그에도 남기지 않는다. ',
          prov.keyUrl ? h('a', { href: prov.keyUrl, target: '_blank', rel: 'noopener' }, '키 발급 페이지 열기') : null),
        h('div', { class: 'row gap' }, testBtn, status),
      );
    } else {
      body.append(h('p', { class: 'muted small' }, '모의 AI는 키 없이 게임 흐름을 시험하는 용도다. 이야기는 단조롭지만 수치는 규칙을 지킨다. ‘가끔 규칙 위반’은 검산과 다시 요청 흐름을 시험한다.'));
    }

    // 고급: 모델 직접 입력
    if (cfg.provider !== 'mock') {
      const k = `${cfg.provider}/${cfg.plan}`;
      const over = h('input', { type: 'text', class: 'key-input', placeholder: `비우면 기본값(${plan.model})`, value: cfg.modelOverride[k] ?? '', spellcheck: 'false' });
      over.addEventListener('change', () => {
        if (over.value.trim()) cfg.modelOverride[k] = over.value.trim();
        else delete cfg.modelOverride[k];
        save();
        draw();
      });
      body.append(h('details', { class: 'advanced' }, h('summary', {}, '고급: 모델 직접 입력'),
        h('p', { class: 'muted small' }, '모델 이름이 바뀌었거나 다른 모델을 시험할 때만 쓴다.'), over));
    }

    done = h('button', { class: 'btn primary' });
    done.addEventListener('click', () => {
      save();
      m.close();
    });
    updateDone();
    body.append(h('div', { class: 'row gap end' }, done));
  };
  let done: HTMLButtonElement | null = null;
  const updateDone = () => {
    if (done) done.textContent = isReady(cfg) ? '확인' : '나중에 하기';
  };

  const save = () => saveAi(cfg);
  draw();
}
