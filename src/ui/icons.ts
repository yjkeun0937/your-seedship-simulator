// 시제품용 아이콘. 모두 코드로 그린 단순한 선 아이콘이며, 나중에 고품질 애셋으로 바꾼다.
// 각 아이콘은 24×24 기준 SVG 경로 문자열이다(stroke로 그린다).

import type { EventKind, SiteKind } from '../core/types';

export const SITE_ICON: Record<SiteKind, string> = {
  거주지: 'M4 20V10l8-6 8 6v10H4z M10 20v-6h4v6',
  기지: 'M3 20h18 M6 20v-7h12v7 M12 13V7 M9 7h6',
  광산: 'M4 20l6-10 4 5 3-3 3 8z M14 6l2-2 2 2-2 2z',
  발전소: 'M13 3L6 13h5l-1 8 8-11h-5z',
  정거장: 'M4 12h16 M12 4v16 M8 8h8v8H8z',
  조선소: 'M5 17l7-12 7 12z M3 20h18 M12 9v5',
  공장: 'M3 20V11l5 3V11l5 3V7h8v13z',
  우주선: 'M3 12l5-3h9l4 3-4 3H8z M8 9l2-4h4l1 4 M8 15l2 4h4l1-4',
  '우주 거주지': 'M12 4a8 8 0 1 0 0.01 0z M12 8a4 4 0 1 0 0.01 0z M12 4v4 M12 16v4 M4 12h4 M16 12h4',
  '우주 엘리베이터': 'M12 21V3 M8 21h8 M9 4h6v3H9z M10 12h4v3h-4z',
  '다이슨 스웜': 'M12 9a3 3 0 1 0 0.01 0z M3 12c3-5 15-5 18 0 M3 12c3 5 15 5 18 0 M7 5l1 1 M17 5l-1 1 M7 19l1-1 M17 19l-1-1',
};

export const EVENT_ICON: Record<EventKind, string> = {
  사건: 'M12 3l9 16H3z M12 10v4 M12 17v.5',
  결정: 'M5 12l5 5 9-10',
  추세: 'M3 17l6-6 4 4 8-8 M15 7h6v6',
  '탄생·사망': 'M12 4a3 3 0 1 1 0 6a3 3 0 1 1 0-6z M6 20c0-4 3-7 6-7s6 3 6 7',
  '지구 소식': 'M12 3a9 9 0 1 1 0 18a9 9 0 1 1 0-18z M3 12h18 M12 3c3 3 3 15 0 18 M12 3c-3 3-3 15 0 18',
  개입: 'M12 3v10 M8 9l4 4 4-4 M5 21h14',
  이정표: 'M6 21V4 M6 4h11l-3 4 3 4H6',
};

export const EVENT_COLOR: Record<EventKind, string> = {
  사건: 'var(--c-warn)',
  결정: 'var(--c-accent)',
  추세: 'var(--c-trend)',
  '탄생·사망': 'var(--c-life)',
  '지구 소식': 'var(--c-earth)',
  개입: 'var(--c-intervene)',
  이정표: 'var(--c-milestone)',
};

export const FLOW_COLOR: Record<string, string> = {
  자원: 'var(--c-flow-res)',
  에너지: 'var(--c-flow-energy)',
  사람: 'var(--c-flow-people)',
  정보: 'var(--c-flow-info)',
};

/** 수치 아이콘: 인구, 드론, 에너지, 자원, 산업 */
export type StatKey = 'people' | 'drone' | 'energy' | 'resource' | 'industry' | 'food';
export const STAT_ICON: Record<StatKey, string> = {
  people: 'M12 3.5a3.5 3.5 0 1 1 0 7a3.5 3.5 0 1 1 0-7z M5 21c0-4 3-7.5 7-7.5s7 3.5 7 7.5',
  drone: 'M2.5 6h6 M15.5 6h6 M5.5 6v3 M18.5 6v3 M7 9.5h10v5H7z M9.5 14.5l-2 4 M14.5 14.5l2 4',
  energy: 'M13 2L5 13.5h6L10 22l8-12h-6z',
  resource: 'M7 4h10l4 5-9 11L3 9z M3 9h18 M12 9v11 M8 4l4 5 4-5',
  industry: 'M3 21V11l5 3v-3l5 3V7h8v14z M7 18h2 M12 18h2 M17 18h2',
  food: 'M12 21v-9 M12 12c0-4 3-7 8-7 0 5-3 8-8 7z M12 14c0-3-2.5-5.5-7-5.5 0 4 2.5 6.5 7 5.5z',
};
export const STAT_NAME: Record<StatKey, string> = {
  people: '인구',
  drone: '드론',
  energy: '에너지',
  resource: '자원',
  industry: '산업',
  food: '식량',
};
export const STAT_COLOR: Record<StatKey, string> = {
  people: '#cfe3ff',
  drone: '#b9c7dc',
  energy: '#ffd23f',
  resource: '#3fd0c9',
  industry: '#ff9f5a',
  food: '#9be37a',
};

export function statIcon(k: StatKey, size = 15): string {
  return iconSvg(STAT_ICON[k], size, STAT_COLOR[k]);
}

export function iconSvg(path: string, size = 16, color = 'currentColor'): string {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
}

/** 분광형별 항성 색 */
export function starColor(type: string): string {
  const c = type.trim().charAt(0).toUpperCase();
  return (
    { O: '#9bb0ff', B: '#aabfff', A: '#cad7ff', F: '#f8f7ff', G: '#fff4ea', K: '#ffd2a1', M: '#ffb56c' } as Record<string, string>
  )[c] ?? '#ffe9c4';
}
