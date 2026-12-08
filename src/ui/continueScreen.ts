// 이어서 하기(v0.12): 저장된 기록 v4 목록, 이어서 하기, 내보내기(.json.gz), 가져오기, 지우기

import { deleteRecord, downloadRecord, listRecords, loadRecord, readRecordFile, saveRecord, type RecordMeta } from '../app/store';
import { log } from '../app/log';
import type { PlayRecordV4 } from '../narrate/record';
import { VERSION } from '../version';
import { SAME_ENGINE } from '../narrate/record';
import { clear, h } from './dom';

export interface ContinueOptions {
  onBack: () => void;
  onOpen: (rec: PlayRecordV4) => void;
}

export function mountContinue(root: HTMLElement, opts: ContinueOptions): () => void {
  const list = h('div', { class: 'rec-list' });
  const msg = h('p', { class: 'muted' });
  const back = h('button', { class: 'btn' }, '← 처음으로');
  back.addEventListener('click', opts.onBack);
  const file = h('input', { type: 'file', accept: '.gz,.json,application/json,application/gzip', class: 'hidden-file' });
  const imp = h('button', { class: 'btn' }, '기록 가져오기');
  imp.addEventListener('click', () => file.click());
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    if (!f) return;
    try {
      const rec = await readRecordFile(f);
      await saveRecord(rec);
      msg.textContent = `가져왔다: ${rec.title}`;
      await draw();
    } catch (e) {
      msg.textContent = `가져오지 못했다: ${(e as Error).message}`;
      log.warn('app', '기록 가져오기 실패', { error: String(e) });
    }
    file.value = '';
  });

  const draw = async () => {
    clear(list);
    let metas: RecordMeta[] = [];
    try {
      metas = await listRecords();
    } catch (e) {
      msg.textContent = `기록을 읽지 못했다: ${(e as Error).message}`;
    }
    if (!metas.length) list.append(h('p', { class: 'muted' }, '저장된 이야기가 없다. 0.3.3 이전 기록(v3)은 v0.12부터 열 수 없다.'));
    for (const mt of metas) {
      const open = h('button', { class: 'btn primary small' }, mt.ended ? '다시 보기' : '이어서 하기');
      open.addEventListener('click', async () => {
        const rec = await loadRecord(mt.id);
        if (rec) opts.onOpen(rec);
        else msg.textContent = '기록을 읽지 못했다';
      });
      const dl = h('button', { class: 'btn small' }, '내보내기');
      dl.addEventListener('click', async () => {
        const rec = await loadRecord(mt.id);
        if (rec) await downloadRecord(rec);
      });
      const del = h('button', { class: 'btn small danger' }, '지우기');
      let armed = false;
      del.addEventListener('click', async () => {
        if (!armed) {
          armed = true;
          del.textContent = '정말 지우기';
          setTimeout(() => {
            armed = false;
            del.textContent = '지우기';
          }, 3000);
          return;
        }
        await deleteRecord(mt.id);
        await draw();
      });
      list.append(
        h('div', { class: 'rec-row' },
          h('div', { class: 'rec-main' },
            h('b', {}, mt.title),
            h('span', { class: 'muted' }, ` · ${mt.date} · ${mt.chapters}장 · 인구 ${mt.pop.toLocaleString('ko-KR')}${mt.ended ? ` · ${mt.ended}` : ''}`),
            h('div', { class: 'muted small' }, `저장 ${new Date(mt.savedAt).toLocaleString('ko-KR')}${!SAME_ENGINE.has(mt.engine) ? ` · 엔진 v${mt.engine}(지금 v${VERSION}: 이어서 할 수 있지만 그 전 달은 다시 계산하지 않는다)` : ''}`)),
          h('div', { class: 'row' }, open, dl, del)),
      );
    }
  };

  const screen = h('div', { class: 'continue-screen' },
    h('header', { class: 'row' }, back, h('h2', {}, '이어서 하기'), imp, file),
    msg, list);
  clear(root);
  root.append(screen);
  void draw();
  return () => undefined;
}
