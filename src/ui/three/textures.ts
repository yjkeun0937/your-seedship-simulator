// 천체 질감을 캔버스에 직접 그린다(시제품용, 이미지 파일 없음).
// 같은 id면 같은 무늬가 나오도록 씨앗값 난수를 쓴다.

import * as THREE from 'three';

function rng(seedStr: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seedStr.length; i++) h = Math.imul(h ^ seedStr.charCodeAt(i), 16777619);
  let x = h >>> 0 || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return ((x >>> 0) % 100000) / 100000;
  };
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function tex(c: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** 얼룩 여러 개(둥근 덩어리)를 그린다. 가로로 이어지게 좌우 가장자리에서 한 번 더 그린다. */
function blobs(ctx: CanvasRenderingContext2D, w: number, h: number, r: () => number, n: number, color: string, minR: number, maxR: number, alpha = 1) {
  ctx.fillStyle = color;
  ctx.globalAlpha = alpha;
  for (let i = 0; i < n; i++) {
    const cx = r() * w;
    const cy = h * (0.12 + r() * 0.76);
    const rad = minR + r() * (maxR - minR);
    // 모양을 한 번 정해 두고 좌우로 이어 붙인다(같은 모양이어야 경계에 이음매가 생기지 않는다)
    const radii = Array.from({ length: 10 }, () => rad * (0.7 + r() * 0.5));
    for (const dx of [0, -w, w]) {
      ctx.beginPath();
      for (let k = 0; k < 10; k++) {
        const a = (k / 10) * Math.PI * 2;
        const rr = radii[k];
        const px = cx + dx + Math.cos(a) * rr * 1.6;
        const py = cy + Math.sin(a) * rr;
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}

/** 0.3.1: 분광형에 따라 색이 다르다(F 흰빛, G 노랑, K 주황, M 붉음) */
const STAR_TONES: Record<string, [string, string, string, string]> = {
  F: ['#fff6d8', '#ffeeb8', '#ffffff', '#f2d98a'],
  G: ['#ffe27a', '#ffd23f', '#fff0a8', '#f0b021'],
  K: ['#ffcf40', '#ffb81f', '#ffe27a', '#f59a12'],
  M: ['#ff9a5a', '#f2662f', '#ffb27a', '#c9401c'],
};

export function starTexture(seed: string, spectral = 'K'): THREE.CanvasTexture {
  const [c, ctx] = canvas(512, 256);
  const r = rng(seed);
  const [a, b, hi, lo] = STAR_TONES[spectral.trim().charAt(0).toUpperCase()] ?? STAR_TONES.K;
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, a);
  g.addColorStop(0.5, b);
  g.addColorStop(1, a);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 256);
  blobs(ctx, 512, 256, r, 26, hi, 8, 26, 0.85);
  blobs(ctx, 512, 256, r, 14, lo, 5, 14, 0.6);
  return tex(c);
}

export function rockyTexture(seed: string, base = '#a49a8f'): THREE.CanvasTexture {
  const [c, ctx] = canvas(512, 256);
  const r = rng(seed);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 512, 256);
  blobs(ctx, 512, 256, r, 30, '#8a8076', 6, 20, 0.6);
  // 크레이터
  for (let i = 0; i < 40; i++) {
    const x = r() * 512;
    const y = 30 + r() * 196;
    const rad = 3 + r() * 11;
    ctx.fillStyle = 'rgba(70,62,55,0.45)';
    ctx.beginPath();
    ctx.ellipse(x, y, rad * 1.5, rad, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(220,210,200,0.25)';
    ctx.beginPath();
    ctx.ellipse(x - rad * 0.3, y - rad * 0.3, rad * 1.2, rad * 0.7, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  return tex(c);
}

export function oceanTexture(seed: string): THREE.CanvasTexture {
  const [c, ctx] = canvas(512, 256);
  const r = rng(seed);
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, '#cfe9f2');
  g.addColorStop(0.12, '#2a8bb8');
  g.addColorStop(0.5, '#1f72a6');
  g.addColorStop(0.88, '#2a8bb8');
  g.addColorStop(1, '#cfe9f2');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 256);
  blobs(ctx, 512, 256, r, 9, '#7ea66a', 18, 42, 1); // 육지(아직 생명 없음: 회갈색 + 초록 기운)
  blobs(ctx, 512, 256, r, 7, '#b0a07a', 8, 20, 0.9);
  blobs(ctx, 512, 256, r, 16, 'rgba(255,255,255,0.75)', 6, 16, 0.55); // 구름
  return tex(c);
}

export function bandsTexture(seed: string, colors: string[]): THREE.CanvasTexture {
  const [c, ctx] = canvas(512, 256);
  const r = rng(seed);
  let y = 0;
  while (y < 256) {
    const hgt = 8 + r() * 26;
    ctx.fillStyle = colors[Math.floor(r() * colors.length)];
    ctx.fillRect(0, y, 512, hgt + 1);
    y += hgt;
  }
  // 소용돌이
  for (let i = 0; i < 6; i++) {
    ctx.fillStyle = colors[0];
    ctx.globalAlpha = 0.5;
    ctx.beginPath();
    ctx.ellipse(r() * 512, 40 + r() * 176, 14 + r() * 20, 6 + r() * 6, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  return tex(c);
}

/** 원형 빛무리(항성 둘레) */
export function glowTexture(color: string): THREE.CanvasTexture {
  const [c, ctx] = canvas(256, 256);
  const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  g.addColorStop(0, color);
  g.addColorStop(0.35, color);
  g.addColorStop(0.6, 'rgba(255,200,80,0.25)');
  g.addColorStop(1, 'rgba(255,200,80,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  return tex(c);
}

/** 아이콘(24×24 선 경로)을 둥근 판 위에 그린 스프라이트 질감 */
export function iconTexture(path: string, stroke = '#cfe3ff', bg = '#132036', border = '#3a6aa8'): THREE.CanvasTexture {
  const [c, ctx] = canvas(128, 128);
  ctx.fillStyle = bg;
  ctx.strokeStyle = border;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.roundRect(8, 8, 112, 112, 26);
  ctx.fill();
  ctx.stroke();
  ctx.save();
  ctx.translate(24, 24);
  ctx.scale(80 / 24, 80 / 24);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke(new Path2D(path));
  ctx.restore();
  return tex(c);
}

/** 선택 표시용 고리 */
export function ringTexture(): THREE.CanvasTexture {
  const [c, ctx] = canvas(512, 512);
  ctx.strokeStyle = '#ffd86b';
  ctx.lineWidth = 7;
  ctx.setLineDash([30, 22]);
  ctx.beginPath();
  ctx.arc(256, 256, 240, 0, Math.PI * 2);
  ctx.stroke();
  return tex(c);
}

/** 둥근 점(소행성대 알갱이를 확대해도 네모로 보이지 않게) */
export function dotTexture(): THREE.CanvasTexture {
  const [c, ctx] = canvas(64, 64);
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 30);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.6, 'rgba(235,228,215,0.95)');
  g.addColorStop(1, 'rgba(200,190,175,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(32, 32, 30, 0, Math.PI * 2);
  ctx.fill();
  return tex(c);
}
