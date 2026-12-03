// 첫 구간을 만드는 동안 보이는 화면. 첫 구간이 붙으면 게임 화면으로 넘어간다.

import { modelNameOf, type AiConfig } from '../ai/config';
import { openAiSettings } from './aiSettingsView';
import type { GameSession } from '../engine/session';
import { clear, h } from './dom';

export function mountStarting(root: HTMLElement, session: GameSession, cfg: AiConfig, opts: { onReady: () => void; onCancel: () => void }): () => void {
  const msg = h('p', { class: 'starting-msg' });
  const detail = h('pre', { class: 'starting-detail', hidden: true });
  const timer = h('p', { class: 'muted small' });
  const retry = h('button', { class: 'btn primary', hidden: true }, '다시 시도');
  const aiBtn = h('button', { class: 'btn', hidden: true }, 'AI 설정');
  const modelLine = h('p', { class: 'muted small' }, `${modelNameOf(cfg)} 모델이 사용됩니다.`);
  aiBtn.addEventListener('click', () =>
    openAiSettings({
      onClose: (c) => {
        session.setConfig(c);
        modelLine.textContent = `${modelNameOf(c)} 모델이 사용됩니다.`;
        if (session.rec.ai) session.rec.ai = { provider: c.provider, plan: c.plan, model: session.rec.ai.model };
      },
    }),
  );
  const cancel = h('button', { class: 'btn' }, '타이틀로');
  retry.addEventListener('click', () => session.retry());
  cancel.addEventListener('click', () => {
    stop();
    session.destroy();
    opts.onCancel();
  });
  const box = h('div', { class: 'starting-box' },
    h('div', { class: 'spinner', 'aria-hidden': 'true' }),
    h('h2', {}, '동면 해제'),
    h('p', { class: 'muted' }, `${session.rec.start.shipName}가 ${session.rec.system.star.name} 계에 닿았다. 첫 구간을 쓰는 중이다.`),
    msg, timer, detail,
    modelLine,
    h('div', { class: 'row gap center' }, retry, aiBtn, cancel));
  const screen = h('div', { class: 'starting-screen' }, box);
  clear(root);
  root.append(screen);

  const t0 = Date.now();
  const tick = window.setInterval(() => {
    const st = session.status;
    if (st.kind === 'generating') timer.textContent = `${Math.round((Date.now() - t0) / 1000)}초 지남`;
    else if (st.kind === 'error' && st.autoRetryAt) timer.textContent = `${Math.max(0, Math.ceil((st.autoRetryAt - Date.now()) / 1000))}초 뒤 자동으로 다시 시도한다 (연속 실패 ${st.failCount ?? 1}/3)`;
  }, 500);
  const draw = () => {
    const s = session.status;
    box.classList.toggle('error', s.kind === 'error');
    retry.hidden = s.kind !== 'error';
    retry.textContent = s.kind === 'error' && s.autoRetryAt ? '지금 다시 시도' : '다시 시도';
    aiBtn.hidden = s.kind !== 'error';
    if (s.kind === 'generating') {
      msg.textContent = s.label;
      detail.hidden = true;
    } else if (s.kind === 'error') {
      msg.textContent = s.message;
      detail.textContent = s.detail ?? '';
      detail.hidden = !s.detail;
      timer.textContent = (s.failCount ?? 0) >= 3 ? `연속 ${s.failCount}번 실패해 자동 재시도를 멈췄다.` : '';
    }
    if (session.rec.segments.length) {
      stop();
      opts.onReady();
    }
  };
  const unsub = session.onChange(draw);
  draw();
  function stop() {
    window.clearInterval(tick);
    unsub();
  }
  return stop;
}
