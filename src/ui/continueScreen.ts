// 이어서 하기: 저장한 게임(0.4부터)과 끝난 이야기(리플레이) 목록

import type { PlayRecord } from '../core/types';
import { DAYS_PER_YEAR } from '../core/time';
import { validateRecord } from '../core/validate';
import { clear, h } from './dom';

export interface ContinueOptions {
  records: PlayRecord[];
  onReplay: (rec: PlayRecord) => void;
  onBack: () => void;
}

export function mountContinue(root: HTMLElement, opts: ContinueOptions): () => void {
  const finished = opts.records.filter((r) => r.status === 'finished');
  const inProgress = opts.records.filter((r) => r.status === 'in_progress');

  const card = (r: PlayRecord) => {
    const years = r.segments[r.segments.length - 1].endDay / DAYS_PER_YEAR;
    const issues = validateRecord(r);
    const errors = issues.filter((i) => i.level === 'error').length;
    const warns = issues.filter((i) => i.level === 'warn').length;
    const btn = h('button', { class: 'btn primary' }, '다시 보기');
    btn.addEventListener('click', () => opts.onReplay(r));
    return h('article', { class: 'save-card' },
      h('div', { class: 'save-main' },
        h('h3', {}, r.title),
        h('p', { class: 'muted' }, `${r.start.shipName} · ${r.start.departureAD}년 출발 · ${r.start.distanceLy}광년 · ${r.start.grade}`),
        h('p', {}, `${years.toFixed(0)}년 · 구간 ${r.segments.length}개 · 결말: ${r.ending?.title ?? '없음'}`),
        h('p', { class: `check ${errors ? 'bad' : 'ok'}` }, errors ? `검산 오류 ${errors}건, 경고 ${warns}건` : warns ? `검산 통과 (경고 ${warns}건)` : '검산 통과')),
      btn);
  };

  const back = h('button', { class: 'btn' }, '← 타이틀');
  back.addEventListener('click', opts.onBack);
  const screen = h('div', { class: 'list-screen' },
    h('header', { class: 'list-head' }, back, h('h1', {}, '이어서 하기')),
    h('section', {},
      h('h2', {}, '진행 중인 게임'),
      inProgress.length ? h('div', {}, ...inProgress.map(card)) : h('p', { class: 'muted empty' }, '저장된 게임이 없다. 게임 중 저장은 0.4에서 열린다.')),
    h('section', {},
      h('h2', {}, '끝난 이야기'),
      finished.length ? h('div', {}, ...finished.map(card)) : h('p', { class: 'muted empty' }, '끝난 이야기가 없다.')));
  clear(root);
  root.append(screen);
  return () => {};
}
