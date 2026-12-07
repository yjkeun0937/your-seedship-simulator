// 타이틀 화면: 새로 하기, 이어서 하기, 설정

import { VERSION } from '../version';
import { clear, h } from './dom';

export interface TitleOptions {
  onNew: () => void;
  onContinue: () => void;
  onSettings: () => void;
}

export function mountTitle(root: HTMLElement, opts: TitleOptions): () => void {
  const canvas = h('canvas', { class: 'starfield', 'aria-hidden': 'true' });
  const ship = h('div', { class: 'title-ship', 'aria-hidden': 'true' });
  ship.innerHTML = `<svg viewBox="0 0 220 60" width="220" height="60"><g fill="none" stroke="#cfe3ff" stroke-width="1.4" stroke-linejoin="round">
    <path d="M10 30 L40 22 L150 22 L178 30 L150 38 L40 38 Z" fill="#0d1a2c"/>
    <path d="M40 22 L52 10 L90 10 L96 22 M40 38 L52 50 L90 50 L96 38"/>
    <path d="M150 22 L150 38 M120 22 L120 38 M60 22 L60 38"/>
    <circle cx="190" cy="30" r="6" fill="#0d1a2c"/>
    <path d="M178 30 L184 30"/></g>
    <path d="M8 30 L0 27 L0 33 Z" fill="#ffb56c"/></svg>`;

  const newBtn = h('button', { class: 'btn big primary' }, '새로 하기', h('small', {}, '항성계와 개척선을 정하고 새 이야기'));
  newBtn.addEventListener('click', opts.onNew);
  const contBtn = h('button', { class: 'btn big' }, '이어서 하기', h('small', {}, '저장된 이야기 이어 보기·가져오기'));
  contBtn.addEventListener('click', opts.onContinue);
  const setBtn = h('button', { class: 'btn big' }, '설정');
  setBtn.addEventListener('click', opts.onSettings);

  // 0.3.3: 시작 화면에도 전체 화면 버튼(F 키도 같다)
  const fsBtn = h('button', { class: 'btn icon title-fs', title: '전체 화면 (F)', 'aria-label': '전체 화면' }, '⛶');
  const toggleFs = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => undefined);
  };
  fsBtn.addEventListener('click', toggleFs);
  const onKey = (e: KeyboardEvent) => {
    if ((e.key === 'f' || e.key === 'F') && !(e.target instanceof HTMLInputElement) && !document.querySelector('.modal-back')) toggleFs();
  };
  document.addEventListener('keydown', onKey);

  const screen = h('div', { class: 'title-screen' },
    canvas, ship, fsBtn,
    h('div', { class: 'title-box' },
      h('p', { class: 'title-kicker' }, '관전형 우주 개척 이야기 생성기'),
      h('h1', { class: 'title-logo' }, 'YOUR SEEDSHIP'),
      h('p', { class: 'title-sub' }, '동면에서 깨어난 개척민들이 새로운 항성계에 뿌리를 내리는 이야기'),
      h('nav', { class: 'title-menu' }, newBtn, contBtn, setBtn),
      h('p', { class: 'title-version' }, `시제품 v${VERSION}`)));
  clear(root);
  root.append(screen);
  newBtn.focus();

  const stop = startStarfield(canvas);
  return () => {
    stop();
    document.removeEventListener('keydown', onKey);
  };
}

function startStarfield(canvas: HTMLCanvasElement): () => void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};
  let stars: { x: number; y: number; r: number; p: number; s: number }[] = [];
  let raf = 0;
  const resize = () => {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = canvas.clientWidth * dpr;
    canvas.height = canvas.clientHeight * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const n = Math.floor((canvas.clientWidth * canvas.clientHeight) / 2600);
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    stars = Array.from({ length: n }, () => ({
      x: rnd() * canvas.clientWidth,
      y: rnd() * canvas.clientHeight,
      r: rnd() < 0.92 ? rnd() * 1.1 + 0.2 : rnd() * 1.6 + 1,
      p: rnd() * Math.PI * 2,
      s: 0.4 + rnd() * 1.6,
    }));
  };
  // 0.3.3: 별은 개척선(60초에 화면 폭 + 480px를 지나간다)의 절반 속도로 왼쪽으로 흐른다
  let last = performance.now();
  const draw = (t: number) => {
    const w = canvas.clientWidth;
    const dt = Math.min(0.1, Math.max(0, (t - last) / 1000));
    last = t;
    const dx = ((w + 480) / 120) * dt;
    ctx.clearRect(0, 0, w, canvas.clientHeight);
    for (const st of stars) {
      st.x -= dx;
      if (st.x < -3) st.x += w + 6;
      const a = 0.45 + 0.55 * Math.abs(Math.sin(st.p + (t / 1000) * st.s * 0.6));
      ctx.globalAlpha = a;
      ctx.fillStyle = st.r > 1.4 ? '#ffe2b8' : '#dfe9ff';
      ctx.beginPath();
      ctx.arc(st.x, st.y, st.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    raf = requestAnimationFrame(draw);
  };
  resize();
  window.addEventListener('resize', resize);
  raf = requestAnimationFrame(draw);
  return () => {
    cancelAnimationFrame(raf);
    window.removeEventListener('resize', resize);
  };
}
