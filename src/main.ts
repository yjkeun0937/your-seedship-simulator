import './styles.css';
import sample from './data/sample-keiron.json';
import type { PlayRecord } from './core/types';
import { installGlobalErrorLogging, log } from './core/log';
import { applyFontScale, loadSettings, saveSettings } from './core/settings';
import { validateRecord } from './core/validate';
import { VERSION } from './version';
import { mountTitle } from './ui/titleScreen';
import { mountContinue } from './ui/continueScreen';
import { mountGameScreen } from './ui/gameScreen';
import { openSettings } from './ui/settingsView';

installGlobalErrorLogging();
applyFontScale(loadSettings());
log.info('app', `시작 v${VERSION}`, { ua: navigator.userAgent, w: window.innerWidth, h: window.innerHeight });

const root = document.getElementById('app')!;
const records: PlayRecord[] = [sample as unknown as PlayRecord];

// 내장 기록 검산 결과를 로그에 남긴다
for (const r of records) {
  const issues = validateRecord(r);
  const errors = issues.filter((i) => i.level === 'error');
  const warns = issues.filter((i) => i.level === 'warn');
  if (issues.length === 0) log.info('validate', `검산 통과: ${r.id}`);
  else log.warn('validate', `검산 결과: ${r.id} 오류 ${errors.length}, 경고 ${warns.length}`, issues.slice(0, 50));
}

let cleanup: () => void = () => {};

function go(screen: 'title' | 'continue', ...args: unknown[]): void {
  cleanup();
  log.info('app', `화면: ${screen}`, args.length ? { args } : undefined);
  if (screen === 'title') {
    cleanup = mountTitle(root, {
      onNew: () => {},
      onContinue: () => go('continue'),
      onSettings: () => openSettings(),
    });
  } else {
    cleanup = mountContinue(root, {
      records,
      onBack: () => go('title'),
      onReplay: (rec) => play(rec),
    });
  }
}

function play(rec: PlayRecord, initialDay?: number): void {
  cleanup();
  log.info('app', '화면: game', { game: rec.id, layout: loadSettings().screenLayout });
  cleanup = mountGameScreen(root, {
    record: rec,
    initialDay,
    onExit: () => go('title'),
    onSwitchLayout: (day) => {
      const st = loadSettings();
      saveSettings({ ...st, screenLayout: st.screenLayout === '3d' ? 'line' : '3d' });
      cleanup = () => {};
      play(rec, day);
    },
  });
}

go('title');
