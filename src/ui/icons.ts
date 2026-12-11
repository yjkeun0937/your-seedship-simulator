// 시제품용 아이콘과 색(0.3.3에서 옮겨 v0.13 새 엔진에 맞춤). 아이콘은 24×24 기준 SVG 경로 문자열이다(stroke로 그린다).

import type { BaseKind, FacCat, ResId } from '../sim/data';

export const BASE_ICON: Record<BaseKind, string> = {
  settlement: 'M4 20V10l8-6 8 6v10H4z M10 20v-6h4v6',
  outpost: 'M3 20h18 M6 20v-7h12v7 M12 13V7 M9 7h6',
  station: 'M4 12h16 M12 4v16 M8 8h8v8H8z',
  deepbase: 'M4 18l8-13 8 13z M8 18v-4h8v4',
  floatbase: 'M5 11a7 4 0 1 0 14 0a7 4 0 1 0 -14 0z M8 15l-1 4 M16 15l1 4 M12 15v5',
  habitat: 'M12 4a8 8 0 1 0 0.01 0z M12 8a4 4 0 1 0 0.01 0z M12 4v4 M12 16v4 M4 12h4 M16 12h4',
  megahab: 'M3 9h18v6H3z M6 9v6 M10 9v6 M14 9v6 M18 9v6 M12 4v5 M12 15v5',
  swarm: 'M12 9a3 3 0 1 0 0.01 0z M3 12c3-5 15-5 18 0 M3 12c3 5 15 5 18 0 M7 5l1 1 M17 5l-1 1 M7 19l1-1 M17 19l-1-1',
  ship: 'M3 12l5-3h9l4 3-4 3H8z M8 9l2-4h4l1 4 M8 15l2 4h4l1-4',
};

/** 탐사선 */
export const PROBE_ICON = 'M12 3l3 6h-6z M9 9h6v6H9z M4 12h5 M15 12h5 M10 15l-2 5 M14 15l2 5';

/** 거점 상세의 공간 막대 분류 색(기획서 19-2) */
export const CAT_COLOR: Record<FacCat, string> = {
  energy: '#ffd23f',
  resource: '#3fd0c9',
  industry: '#ff9f5a',
  bio: '#8fd96a',
  life: '#f39ac0',
  care: '#b78cff',
  transport: '#9aa6b8',
  terra: '#b0814f',
  obs: '#7fd0ff',
  science: '#7c7cf0',
};

export const CAT_NAME: Record<FacCat, string> = {
  energy: '에너지',
  resource: '자원',
  industry: '산업',
  bio: '생물',
  life: '생활',
  care: '보육·교육',
  transport: '수송·건조',
  terra: '테라포밍',
  obs: '관측·통신',
  science: '연구',
};

/** 수송 화살표 묶음(자원 분류) */
export type FlowGroup = '기본 자원' | '파생 자원' | '식량·소비재' | '사람' | '탐사';
export const FLOW_GROUP_OF: Record<ResId, FlowGroup> = {
  base: '기본 자원', vol: '기본 자원', rare: '기본 자원', fis: '기본 자원', n2: '기본 자원',
  alloy: '파생 자원', prop: '파생 자원', fuel: '파생 자원', ffuel: '파생 자원', parts: '파생 자원', chip: '파생 자원',
  goods: '식량·소비재', food: '식량·소비재',
};
export const FLOW_COLOR: Record<FlowGroup, string> = {
  '기본 자원': 'var(--c-flow-res)',
  '파생 자원': 'var(--c-flow-derived)',
  '식량·소비재': 'var(--c-flow-life)',
  사람: 'var(--c-flow-people)',
  탐사: 'var(--c-flow-info)',
};

export function iconSvg(path: string, size = 16, color = 'currentColor'): string {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
}
