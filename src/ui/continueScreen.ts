// 이어서 하기: 지난 이야기(브라우저에 저장된 판)와 샘플 리플레이 목록.
// 0.2에서는 끝냈거나 중단한 판을 리플레이로 본다. 중간부터 이어서 생성하는 기능은 0.4에서 연다.
// 판은 JSON 파일로 내보내고 가져올 수 있다.

import type { PlayRecord } from '../core/types';
import { DAYS_PER_YEAR } from '../core/time';
import { validateRecord } from '../core/validate';
import { migrateDemography } from '../core/demography';
import { deleteRecord, downloadRecord, listRecords, saveRecord } from '../core/store';
import { log } from '../core/log';
import { clear, h } from './dom';

export interface ContinueOptions {
  builtin: PlayRecord[];
  onReplay: (rec: PlayRecord) => void;
  onBack: () => void;
}

export function mountContinue(root: HTMLElement, opts: ContinueOptions): () => void {
  const listBox = h('div', {}, h('p', { class: 'muted' }, '불러오는 중…'));
  const back = h('button', { class: 'btn' }, '← 타이틀');
  back.addEventListener('click', opts.onBack);
  const file = h('input', { type: 'file', accept: '.json,application/json', hidden: true });
  const importBtn = h('button', { class: 'btn' }, 'JSON 가져오기');
  importBtn.addEventListener('click', () => file.click());
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    if (!f) return;
    try {
      const rec = JSON.parse(await f.text()) as PlayRecord;
      migrateDemography(rec);
      const errs = validateRecord(rec).filter((i) => i.level === 'error');
      if (rec.format !== 'seedship-play' || errs.length) throw new Error(errs[0]?.msg ?? '플레이 기록 형식이 아니다');
      await saveRecord(rec);
      log.info('app', '기록 가져오기', { id: rec.id, segments: rec.segments.length });
      void refresh();
    } catch (e) {
      alertBox(`가져오지 못했다: ${(e as Error).message}`);
    }
    file.value = '';
  });
  const note = h('p', { class: 'note hidden-empty' });
  const screen = h('div', { class: 'list-screen' },
    h('header', { class: 'list-head' }, back, h('h1', {}, '이어서 하기'), h('span', { class: 'spacer' }), importBtn, file),
    note,
    listBox);
  clear(root);
  root.append(screen);

  function alertBox(msg: string) {
    note.textContent = msg;
  }

  const card = (r: PlayRecord, stored: boolean) => {
    const last = r.segments[r.segments.length - 1];
    const years = last ? last.endDay / DAYS_PER_YEAR : 0;
    const issues = validateRecord(r);
    const errors = issues.filter((i) => i.level === 'error').length;
    const warns = issues.filter((i) => i.level === 'warn').length;
    const btn = h('button', { class: 'btn primary', disabled: !r.segments.length }, '다시 보기');
    btn.addEventListener('click', () => opts.onReplay(r));
    const exp = h('button', { class: 'btn small' }, '내보내기');
    exp.addEventListener('click', () => downloadRecord(r));
    const del = stored ? h('button', { class: 'btn small ghost' }, '삭제') : null;
    del?.addEventListener('click', async () => {
      if (del.dataset.confirm !== '1') {
        del.dataset.confirm = '1';
        del.textContent = '정말 삭제';
        return;
      }
      await deleteRecord(r.id);
      log.info('app', '기록 삭제', { id: r.id });
      void refresh();
    });
    const u = r.usage;
    const aiLine = r.ai
      ? `AI: ${r.ai.model}${u ? ` · 호출 ${u.calls}회 · 토큰 ${fmtTok(u.input + u.cacheRead + u.output)} · 추정 $${u.costUsd.toFixed(3)}` : ''}`
      : '';
    const date = r.createdAt ? new Date(r.createdAt).toLocaleString('ko-KR') : '';
    return h('article', { class: 'save-card' },
      h('div', { class: 'save-main' },
        h('h3', {}, r.title, stored && date ? h('small', { class: 'muted' }, ` · ${date}`) : null),
        h('p', { class: 'muted' }, `${r.start.shipName} · ${r.start.departureAD}년 출발 · ${r.start.distanceLy}광년 · ${r.start.grade}`),
        h('p', {}, `${years.toFixed(0)}년 · 구간 ${r.segments.length}개 · ${r.status === 'finished' ? `결말: ${r.ending?.title ?? '없음'}` : '진행 중에 멈춘 판(이어서 생성은 0.4)'}`),
        aiLine ? h('p', { class: 'muted small' }, aiLine) : null,
        h('p', { class: `check ${errors ? 'bad' : 'ok'}` }, errors ? `검산 오류 ${errors}건, 경고 ${warns}건` : warns ? `검산 통과 (경고 ${warns}건)` : '검산 통과')),
      h('div', { class: 'save-actions' }, btn, exp, del));
  };

  async function refresh() {
    let stored: PlayRecord[] = [];
    try {
      stored = await listRecords();
    } catch (e) {
      log.error('app', '저장된 기록을 읽지 못했다', { err: String(e) });
    }
    const inProgress = stored.filter((r) => r.status === 'in_progress');
    const finished = stored.filter((r) => r.status === 'finished');
    clear(listBox);
    listBox.append(
      h('section', {},
        h('h2', {}, '멈춘 이야기'),
        inProgress.length ? h('div', {}, ...inProgress.map((r) => card(r, true))) : h('p', { class: 'muted empty' }, '없다. 진행 중에 타이틀로 나온 판이 여기 남는다(0.4부터 이어서 생성).')),
      h('section', {},
        h('h2', {}, '끝난 이야기'),
        finished.length ? h('div', {}, ...finished.map((r) => card(r, true))) : h('p', { class: 'muted empty' }, '없다.')),
      h('section', {},
        h('h2', {}, '샘플'),
        h('div', {}, ...opts.builtin.map((r) => card(r, false)))));
  }
  void refresh();
  return () => {};
}

function fmtTok(n: number): string {
  return n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n);
}
