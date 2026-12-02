import './styles.css';
import sample from './data/sample-keiron.json';
import type { PlayRecord } from './core/types';
import { installGlobalErrorLogging, log } from './core/log';
import { applyFontScale, loadSettings } from './core/settings';
import { validateRecord } from './core/validate';
import { VERSION } from './version';
import { firstRunShown, type AiConfig } from './ai/config';
import { GameSession } from './engine/session';
import { deleteRecord } from './core/store';
import { mountTitle } from './ui/titleScreen';
import { mountContinue } from './ui/continueScreen';
import { mountGameScreen } from './ui/gameScreen';
import { mountStarting } from './ui/startingScreen';
import { openSettings } from './ui/settingsView';
import { openAiSettings } from './ui/aiSettingsView';
import { openNewGame } from './ui/newGameView';

installGlobalErrorLogging();
applyFontScale(loadSettings());
log.info('app', `시작 v${VERSION}`, { ua: navigator.userAgent, w: window.innerWidth, h: window.innerHeight });

const root = document.getElementById('app')!;
const builtin: PlayRecord[] = [sample as unknown as PlayRecord];

// 내장 기록 검산 결과를 로그에 남긴다
for (const r of builtin) {
  const issues = validateRecord(r);
  const errors = issues.filter((i) => i.level === 'error');
  const warns = issues.filter((i) => i.level === 'warn');
  if (issues.length === 0) log.info('validate', `검산 통과: ${r.id}`);
  else log.warn('validate', `검산 결과: ${r.id} 오류 ${errors.length}, 경고 ${warns.length}`, issues.slice(0, 50));
}

let cleanup: () => void = () => {};

function go(screen: 'title' | 'continue'): void {
  cleanup();
  log.info('app', `화면: ${screen}`);
  if (screen === 'title') {
    cleanup = mountTitle(root, {
      onNew: () => openNewGame((rec, cfg) => startLive(rec, cfg)),
      onContinue: () => go('continue'),
      onSettings: () => openSettings(),
    });
    // 첫 실행이면 AI 설정을 먼저 보여 준다
    if (!firstRunShown()) openAiSettings({ firstRun: true });
  } else {
    cleanup = mountContinue(root, {
      builtin,
      onBack: () => go('title'),
      onReplay: (rec) => replay(rec),
    });
  }
}

function replay(rec: PlayRecord): void {
  cleanup();
  log.info('app', '화면: game(리플레이)', { game: rec.id });
  cleanup = mountGameScreen(root, { record: rec, onExit: () => go('title') });
}

function startLive(rec: PlayRecord, cfg: AiConfig): void {
  cleanup();
  log.info('app', '새 이야기 시작', { game: rec.id, provider: cfg.provider, plan: cfg.plan, model: rec.ai?.model, settings: rec.settings });
  const session = new GameSession(rec, cfg);
  cleanup = mountStarting(root, session, cfg, {
    onReady: () => {
      cleanup = mountGameScreen(root, { record: rec, session, onExit: () => go('title') });
    },
    onCancel: () => {
      // 첫 구간도 못 만든 판은 남기지 않는다
      if (!rec.segments.length) void deleteRecord(rec.id);
      go('title');
    },
  });
  void session.save();
  void session.start();
}

go('title');
