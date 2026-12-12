// 화면 위에 뜨는 창(설정, 로그 보기 등)

import { h } from './dom';

export interface Modal {
  el: HTMLElement;
  body: HTMLElement;
  close: () => void;
}

const stack: object[] = [];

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
  const token = {};
  stack.push(token);
  const onKey = (e: KeyboardEvent) => {
    // 겹친 창(새 이야기 창 위의 항성계 직접 설정 창 등)에서는 맨 위 창만 닫는다
    if (e.key === 'Escape' && stack[stack.length - 1] === token) {
      e.stopPropagation();
      close();
    }
  };
  function close() {
    const i = stack.indexOf(token);
    if (i >= 0) stack.splice(i, 1);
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
