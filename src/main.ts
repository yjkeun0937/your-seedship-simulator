import './styles.css';
import { installGlobalErrorLogging, log } from './app/log';
import { applyFontScale, loadSettings } from './app/settings';
import { saveRecord } from './app/store';
import { VERSION } from './version';
import { firstRunShown, loadAi, modelOf, type AiConfig } from './ai/config';
import { adoptEngine, newRecord, type PlayRecordV4 } from './narrate/record';
import { PlaySession } from './narrate/session';
import { mountTitle } from './ui/titleScreen';
import { mountContinue } from './ui/continueScreen';
import { mountPlay } from './ui/playScreen';
import { openSettings } from './ui/settingsView';
import { openAiSettings } from './ui/aiSettingsView';
import { openNewGame, type NewGame } from './ui/newGameView';

installGlobalErrorLogging();
applyFontScale(loadSettings());
log.info('app', `시작 v${VERSION}`, { ua: navigator.userAgent, w: window.innerWidth, h: window.innerHeight });

const root = document.getElementById('app')!;
let cleanup: () => void = () => {};

function go(screen: 'title' | 'continue'): void {
  cleanup();
  log.info('app', `화면: ${screen}`);
  if (screen === 'title') {
    cleanup = mountTitle(root, {
      onNew: () => openNewGame((g, cfg) => startNew(g, cfg)),
      onContinue: () => go('continue'),
      onSettings: () => openSettings(),
    });
    if (!firstRunShown()) openAiSettings({ firstRun: true });
  } else {
    cleanup = mountContinue(root, { onBack: () => go('title'), onOpen: (rec) => play(rec, loadAi()) });
  }
}

function startNew(g: NewGame, cfg: AiConfig): void {
  const rec = newRecord(g.sim, g.settings, { provider: cfg.provider, model: modelOf(cfg) }, g.title);
  log.info('app', '새 이야기 시작', { game: rec.id, sim: g.sim, settings: g.settings, provider: cfg.provider, model: modelOf(cfg) });
  play(rec, cfg);
}

function play(rec: PlayRecordV4, cfg: AiConfig): void {
  cleanup();
  if (adoptEngine(rec)) log.info('app', `엔진이 바뀐 기록: 이 달부터 다시 계산할 수 있다(${rec.replayFromM}개월)`, { game: rec.id });
  const session = new PlaySession(rec, cfg, { save: saveRecord });
  cleanup = mountPlay(root, { session, onExit: () => go('title') });
}

go('title');
