// 분석용 로그 (0.1 뼈대)
// - 기본: 정보·경고·오류만 남긴다. 디버그 모드를 켜면 debug 항목까지 남긴다.
// - 브라우저(localStorage)에만 저장하고, 필요하면 JSONL 파일로 내보낸다.
// - API 키는 어떤 경우에도 기록하지 않는다(maskSecrets).
// - 0.2에서 AI 호출 기록(AiCallData)을 같은 형식에 더한다.

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export type LogCategory =
  | 'app' // 시작, 화면 이동, 설정
  | 'replay' // 재생, 배속, 선택지 표시
  | 'validate' // 기록 검산
  | 'error' // 잡히지 않은 오류
  | 'ai'; // 0.2부터: AI 호출

export interface LogEntry {
  t: string; // ISO 시각
  session: string;
  lv: LogLevel;
  cat: LogCategory;
  msg: string;
  data?: unknown;
}

/** 0.2에서 쓸 AI 호출 기록 형식(미리 정의만 해 둔다) */
export interface AiCallData {
  provider: string;
  model: string;
  game: string;
  segment: number;
  branch?: string;
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number };
  ms: number;
  costUsd?: number;
  retries: number;
  ok: boolean;
  error?: string;
}

const STORAGE_KEY = 'seedship.log.v1';
const DEBUG_KEY = 'seedship.debug';
const MAX_ENTRIES = 3000;

const SECRET_PATTERNS = [
  /sk-ant-[A-Za-z0-9_\-]+/g, // Anthropic
  /sk-or-[A-Za-z0-9_\-]+/g, // OpenRouter
  /sk-[A-Za-z0-9_\-]{20,}/g, // OpenAI 계열
  /AIza[0-9A-Za-z_\-]{30,}/g, // Google
];

export function maskSecrets(s: string): string {
  let out = s;
  for (const p of SECRET_PATTERNS) out = out.replace(p, '[키 가림]');
  return out;
}

function safeStorage(): Storage | null {
  try {
    const s = window.localStorage;
    const k = '__seedship_test__';
    s.setItem(k, '1');
    s.removeItem(k);
    return s;
  } catch {
    return null;
  }
}

type Listener = (e: LogEntry) => void;

class Logger {
  private entries: LogEntry[] = [];
  private storage = typeof window === 'undefined' ? null : safeStorage();
  private listeners = new Set<Listener>();
  private saveTimer: number | null = null;
  readonly session = Math.random().toString(36).slice(2, 10);
  debugMode = false;

  constructor() {
    if (!this.storage) return;
    try {
      const raw = this.storage.getItem(STORAGE_KEY);
      if (raw) this.entries = JSON.parse(raw);
    } catch {
      this.entries = [];
    }
    this.debugMode = this.storage.getItem(DEBUG_KEY) === '1';
  }

  setDebug(on: boolean): void {
    this.debugMode = on;
    this.storage?.setItem(DEBUG_KEY, on ? '1' : '0');
    this.info('app', on ? '디버그 모드 켬' : '디버그 모드 끔');
  }

  log(lv: LogLevel, cat: LogCategory, msg: string, data?: unknown): void {
    if (lv === 'debug' && !this.debugMode) return;
    let clean: unknown = data;
    if (data !== undefined) {
      try {
        clean = JSON.parse(maskSecrets(JSON.stringify(data)));
      } catch {
        clean = String(data);
      }
    }
    const e: LogEntry = {
      t: new Date().toISOString(),
      session: this.session,
      lv,
      cat,
      msg: maskSecrets(msg),
      ...(clean !== undefined ? { data: clean } : {}),
    };
    this.entries.push(e);
    if (this.entries.length > MAX_ENTRIES) this.entries.splice(0, this.entries.length - MAX_ENTRIES);
    this.scheduleSave();
    this.listeners.forEach((l) => l(e));
    if (lv === 'error') console.error(`[${cat}] ${msg}`, data ?? '');
  }

  debug(cat: LogCategory, msg: string, data?: unknown) {
    this.log('debug', cat, msg, data);
  }
  info(cat: LogCategory, msg: string, data?: unknown) {
    this.log('info', cat, msg, data);
  }
  warn(cat: LogCategory, msg: string, data?: unknown) {
    this.log('warn', cat, msg, data);
  }
  error(cat: LogCategory, msg: string, data?: unknown) {
    this.log('error', cat, msg, data);
  }

  all(): readonly LogEntry[] {
    return this.entries;
  }

  clear(): void {
    this.entries = [];
    this.flush();
  }

  toJsonl(): string {
    return this.entries.map((e) => JSON.stringify(e)).join('\n') + (this.entries.length ? '\n' : '');
  }

  onEntry(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  private scheduleSave(): void {
    if (!this.storage || this.saveTimer !== null) return;
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      this.flush();
    }, 500);
  }

  flush(): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(STORAGE_KEY, JSON.stringify(this.entries));
    } catch {
      // 용량 초과: 오래된 절반을 지우고 한 번 더 시도한다.
      this.entries.splice(0, Math.floor(this.entries.length / 2));
      try {
        this.storage.setItem(STORAGE_KEY, JSON.stringify(this.entries));
      } catch {
        /* 포기 */
      }
    }
  }
}

export const log = new Logger();

export function downloadLog(): void {
  const blob = new Blob([log.toJsonl()], { type: 'application/x-ndjson' });
  const a = document.createElement('a');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  a.href = URL.createObjectURL(blob);
  a.download = `seedship-log-${stamp}.jsonl`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  log.info('app', '로그 내보내기', { entries: log.all().length });
}

export function installGlobalErrorLogging(): void {
  window.addEventListener('error', (ev) => {
    log.error('error', ev.message || '알 수 없는 오류', {
      source: ev.filename,
      line: ev.lineno,
      col: ev.colno,
      stack: ev.error?.stack,
    });
  });
  window.addEventListener('unhandledrejection', (ev) => {
    const r = ev.reason;
    log.error('error', '처리되지 않은 Promise 거부', { reason: String(r), stack: r?.stack });
  });
  window.addEventListener('beforeunload', () => log.flush());
}
