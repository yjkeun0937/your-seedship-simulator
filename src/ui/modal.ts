// 화면 위에 뜨는 창(설정, 로그 보기 등)

import { h } from './dom';

export interface Modal {
  el: HTMLElement;
  body: HTMLElement;
  close: () => void;
}

export function openModal(title: string, opts: { wide?: boolean; onClose?: () => void } = {}): Modal {
  const body = h('div', { class: 'modal-body' });
  const closeBtn = h('button', { class: 'btn ghost', 'aria-label': '닫기' }, '닫기');
  const box = h(
    'div',
    { class: `modal${opts.wide ? ' wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('header', { class: 'modal-head' }, h('h2', {}, title), closeBtn),
    body,
  );
  const back = h('div', { class: 'modal-back' }, box);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
  };
  function close() {
    back.remove();
    document.removeEventListener('keydown', onKey, true);
    opts.onClose?.();
  }
  closeBtn.addEventListener('click', close);
  back.addEventListener('pointerdown', (e) => {
    if (e.target === back) close();
  });
  document.addEventListener('keydown', onKey, true);
  document.body.append(back);
  closeBtn.focus();
  return { el: back, body, close };
}
