// 기록 v4 보관(브라우저 IndexedDB). 목록은 가벼운 요약(meta)만 읽고, 판을 열 때 기록 전체를 읽는다.
// IndexedDB를 못 쓰는 환경에서는 이번 실행 동안만 메모리에 둔다. 0.3.3(v3) 기록은 읽지 않는다.

import type { PlayRecordV4 } from '../narrate/record';
import { checkRecord } from '../narrate/record';
import { dateLabel } from '../narrate/brief';
import { log } from './log';

const DB = 'seedship-v4';
const RECORDS = 'records';
const META = 'meta';

export interface RecordMeta {
  id: string;
  title: string;
  createdAt: string;
  savedAt: string;
  date: string;
  chapters: number;
  pop: number;
  ended?: string;
  engine: string;
}

const memory = new Map<string, PlayRecordV4>();

function open(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(RECORDS)) db.createObjectStore(RECORDS, { keyPath: 'id' });
        if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function done(t: IDBTransaction): Promise<void> {
  return new Promise((res, rej) => {
    t.oncomplete = () => res();
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => {
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

export function metaOf(rec: PlayRecordV4): RecordMeta {
  const s = rec.current;
  const pop = s.people.cohorts.reduce((a, b) => a + b, 0);
  return {
    id: rec.id,
    title: rec.title,
    createdAt: rec.createdAt,
    savedAt: rec.savedAt,
    date: dateLabel(s, s.m),
    chapters: rec.chapters.length,
    pop: Math.round(pop),
    ended: rec.ended?.kind,
    engine: rec.engine,
  };
}

export async function saveRecord(rec: PlayRecordV4): Promise<void> {
  const db = await open();
  if (!db) {
    memory.set(rec.id, rec);
    return;
  }
  const t = db.transaction([RECORDS, META], 'readwrite');
  t.objectStore(RECORDS).put(rec);
  t.objectStore(META).put(metaOf(rec));
  await done(t);
  db.close();
}

export async function listRecords(): Promise<RecordMeta[]> {
  const db = await open();
  const all = db ? await req(db.transaction(META, 'readonly').objectStore(META).getAll() as IDBRequest<RecordMeta[]>) : [...memory.values()].map(metaOf);
  db?.close();
  return all.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

export async function loadRecord(id: string): Promise<PlayRecordV4 | undefined> {
  const db = await open();
  if (!db) return memory.get(id);
  const r = await req(db.transaction(RECORDS, 'readonly').objectStore(RECORDS).get(id) as IDBRequest<PlayRecordV4 | undefined>);
  db.close();
  return r;
}

export async function deleteRecord(id: string): Promise<void> {
  memory.delete(id);
  const db = await open();
  if (!db) return;
  const t = db.transaction([RECORDS, META], 'readwrite');
  t.objectStore(RECORDS).delete(id);
  t.objectStore(META).delete(id);
  await done(t);
  db.close();
}

// ---------------------------------------------------------------- 내보내기·가져오기(.json.gz)

async function gzip(text: string): Promise<Blob> {
  if (typeof CompressionStream === 'undefined') return new Blob([text], { type: 'application/json' });
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Response(stream).blob();
}

export async function downloadRecord(rec: PlayRecordV4): Promise<void> {
  const gz = typeof CompressionStream !== 'undefined';
  const blob = await gzip(JSON.stringify(rec));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `seedship-${rec.id}.json${gz ? '.gz' : ''}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export async function readRecordFile(file: File): Promise<PlayRecordV4> {
  const buf = new Uint8Array(await file.arrayBuffer());
  let text: string;
  if (buf[0] === 0x1f && buf[1] === 0x8b) {
    if (typeof DecompressionStream === 'undefined') throw new Error('이 브라우저는 .gz 파일을 풀 수 없다');
    const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
    text = await new Response(stream).text();
  } else text = new TextDecoder().decode(buf);
  const rec = JSON.parse(text);
  const bad = checkRecord(rec);
  if (bad) throw new Error(bad);
  log.info('app', '기록 가져오기', { id: rec.id, chapters: rec.chapters.length });
  return rec as PlayRecordV4;
}
