// 마우스를 올리면 상세 정보를 보여 주는 말풍선. 터치 기기에서는 누르면 열리고 다시 누르면 닫힌다.

let tipEl: HTMLDivElement | null = null;
let pinned: Element | null = null;
/** 지금 말풍선을 띄운 대상. 화면이 다시 그려져 대상이 사라지면 말풍선을 닫는다(v0.13) */
let owner: Element | null = null;
if (typeof window !== 'undefined')
  setInterval(() => {
    if (owner && !owner.isConnected) hideTip();
  }, 250);

function el(): HTMLDivElement {
  if (!tipEl) {
    tipEl = document.createElement('div');
    tipEl.className = 'tooltip';
    tipEl.setAttribute('role', 'tooltip');
    document.body.appendChild(tipEl);
    document.addEventListener('pointerdown', (e) => {
      if (pinned && !(e.target instanceof Node && pinned.contains(e.target))) hideTip();
    });
  }
  return tipEl;
}

export function showTip(html: string, x: number, y: number): void {
  const t = el();
  t.innerHTML = html;
  t.style.display = 'block';
  const pad = 14;
  const r = t.getBoundingClientRect();
  let left = x + pad;
  let top = y + pad;
  if (left + r.width > window.innerWidth - 8) left = x - r.width - pad;
  if (top + r.height > window.innerHeight - 8) top = y - r.height - pad;
  t.style.left = `${Math.max(8, left)}px`;
  t.style.top = `${Math.max(8, top)}px`;
}

export function hideTip(): void {
  if (tipEl) tipEl.style.display = 'none';
  pinned = null;
  owner = null;
}

/** 대상 요소에 말풍선을 붙인다. html은 보여 줄 때마다 새로 만든다. */
export function attachTip(target: Element, html: () => string): void {
  target.addEventListener('pointerenter', (e) => {
    const pe = e as PointerEvent;
    if (pe.pointerType === 'mouse') {
      showTip(html(), pe.clientX, pe.clientY);
      owner = target;
    }
  });
  target.addEventListener('pointermove', (e) => {
    const pe = e as PointerEvent;
    if (pe.pointerType === 'mouse' && !pinned) showTip(html(), pe.clientX, pe.clientY);
  });
  target.addEventListener('pointerleave', (e) => {
    if ((e as PointerEvent).pointerType === 'mouse' && !pinned) hideTip();
  });
  target.addEventListener('click', (e) => {
    const me = e as MouseEvent;
    if (pinned === target) {
      hideTip();
      return;
    }
    showTip(html(), me.clientX, me.clientY);
    pinned = target;
    owner = target;
    e.stopPropagation();
  });
}

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
