// 플레이 기록 보관(브라우저 IndexedDB). 판이 길어지면 localStorage 한도(약 5MB)를 넘기 쉬워 IndexedDB를 쓴다.
// IndexedDB를 못 쓰는 환경에서는 이번 실행 동안만 메모리에 둔다.

import type { PlayRecord } from './types';
import { migrateDemography } from './demography';
import { log } from './log';

const DB = 'seedship';
const STORE = 'records';
const memory = new Map<string, PlayRecord>();

function open(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function tx<T>(db: IDBDatabase, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const r = fn(t.objectStore(STORE));
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export async function saveRecord(rec: PlayRecord): Promise<void> {
  const copy = JSON.parse(JSON.stringify(rec)) as PlayRecord;
  memory.set(rec.id, copy);
  const db = await open();
  if (!db) return;
  await tx(db, 'readwrite', (s) => s.put(copy));
  db.close();
}

export async function listRecords(): Promise<PlayRecord[]> {
  const db = await open();
  if (!db) return [...memory.values()];
  const all = await tx<PlayRecord[]>(db, 'readonly', (s) => s.getAll());
  db.close();
  // 0.2에서 만든 AI 판은 인구 연령 계산을 적용해 보여 준다(0.2.1)
  for (const r of all) if (migrateDemography(r)) log.info('app', '인구 연령 계산 적용(0.2 기록)', { id: r.id });
  return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function deleteRecord(id: string): Promise<void> {
  memory.delete(id);
  const db = await open();
  if (!db) return;
  await tx(db, 'readwrite', (s) => s.delete(id));
  db.close();
}

export function downloadRecord(rec: PlayRecord): void {
  const blob = new Blob([JSON.stringify(rec, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `seedship-${rec.id}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
