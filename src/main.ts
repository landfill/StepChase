import '@fontsource/orbitron/latin-600.css';
import '@fontsource/orbitron/latin-800.css';
import '@fontsource/orbitron/latin-900.css';
import './styles/main.css';
import stages from './data/stages.json';
import { mountSkyRun } from './skyRun';
import { GameEngine } from './engine/GameEngine';
import { SaveManager } from './systems/SaveManager';
import { SoundManager } from './systems/SoundManager';
import type { NetworkManager } from './systems/NetworkManager';
import { UIManager } from './ui/UIManager';
import type { PlayerRole, RemoteActionPayload, StageConfig } from './types/game';

const STAGES: StageConfig[] = stages as StageConfig[];
const LAST_STAGE = Math.max(...STAGES.map((stage) => stage.id));

const root = document.getElementById('app')!;
const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;

// Probe the actual game canvas so Three.js can reuse the WebGL2 context.
if (typeof WebGL2RenderingContext === 'undefined' ||
    !canvas.getContext('webgl2', { alpha: true, antialias: true, powerPreference: 'high-performance' })) {
  mountSkyRun(root);
} else {
  startGame();
}

function startGame() {
  const save = new SaveManager();
  const sound = new SoundManager();
  sound.setMuted(save.getData().muted);
  const touch = matchMedia('(hover: none) and (pointer: coarse)');
  const mobile = () => root.clientWidth <= 820 || touch.matches;
  root.classList.toggle('is-mobile', mobile());
  const updateMobile = () => {
    const compact = mobile();
    root.classList.toggle('is-mobile', compact);
    ui.setMobile(compact);
  };
  window.addEventListener('resize', updateMobile);
  touch.addEventListener('change', () => {
    updateMobile();
    engine.resize(root.clientWidth, root.clientHeight);
  });

  let networkClosed = Promise.resolve();
  let network: NetworkManager | null = null;
  let networkTicket = 0;

  const closeNetwork = () => {
    networkTicket++;
    if (network) networkClosed = network.dispose();
    network = null;
  };
  const showMenu = () => {
    engine.startShowcase(ui.getSelectedStage(), ui.getSelectedMode());
    ui.showMenu();
  };
  const openNetwork = async () => {
    const ticket = ++networkTicket;
    try {
      if (!network) {
        const [{ NetworkManager }] = await Promise.all([import('./systems/NetworkManager'), networkClosed]);
        if (ticket !== networkTicket) return;
        network = new NetworkManager({
          onLobbyUpdated: (rooms, peerCount, connected) => ui.updateLobbyState(rooms, peerCount, connected),
          onNotice: (message, tone) => ui.showLobbyNotice(message, tone),
          onHostingChanged: (room) => ui.setHostingRoom(room),
          onMatchReady: (ctx) => {
            const stage = STAGES.find((candidate) => candidate.id === ctx.stageId && !candidate.isTutorial);
            if (!stage) return;
            engine.startOnlineMatch(stage, ctx, save.getComputedStats());
            ui.showPlaying();
            root.focus({ preventScroll: true });
          },
          onRemoteAction: (action) => engine.applyRemoteAction(action),
          onStateSnapshot: (snapshot) => engine.applyNetSnapshot(snapshot),
          onRemoteMatchEnd: (summary) => engine.finishRemoteMatch(summary),
          onOpponentDisconnected: (reason) => {
            void network?.leaveMatch();
            if (engine.isRunning() && engine.getOnlineContext()) showMenu();
            ui.showLobbyNotice(reason, 'warn');
          },
          onPingUpdate: (ms) => engine.setOnlinePing(ms),
        });
      }
      await network.connectLobby();
    } catch {
      if (ticket === networkTicket) ui.showLobbyNotice('온라인 로비를 열지 못했습니다. 다시 선택해 주세요.', 'warn');
    }
  };

  const localRole = (): PlayerRole => engine.getOnlineContext()?.localRole ?? (ui.getSelectedMode() === 'campaign_p1' ? 'p1' : 'p2');
  const play = (action: RemoteActionPayload, role: PlayerRole = localRole()) => {
    if (!engine.isRunning() || engine.isPaused()) return;
    const online = engine.getOnlineContext();
    if (online && !online.isHost) {
      network?.sendGuestAction(action);
      return;
    }
    if (action.kind === 'step') engine.handleStepInput(role, action.action);
    else if (action.kind === 'attack') engine.handleAttackInput(role);
    else if (action.kind === 'switch_weapon') engine.handleSwitchWeapon(role);
    else if (action.kind === 'use_item') engine.handleUseItem(role, action.slot);
  };

  const ui = new UIManager(document.getElementById('ui-root')!, STAGES, save, {
    onSelectStage: () => engine.startShowcase(ui.getSelectedStage(), ui.getSelectedMode()),
    onSelectMode: (mode) => {
      if (mode === 'online_p2p') void openNetwork();
      else {
        closeNetwork();
        ui.resetLobby();
      }
    },
    onStartMatch: (stageId, mode) => {
      const stage = STAGES.find((candidate) => candidate.id === stageId);
      if (!stage || mode === 'online_p2p') return;
      if (mode === 'versus_2p' ? stage.isTutorial : stageId > save.getData().unlockedStage) return;
      engine.startMatch(stage, mode, save.getComputedStats());
      ui.showPlaying();
      root.focus({ preventScroll: true });
    },
    onStep: (role, action) => play({ kind: 'step', action }, role),
    onAttack: (role) => play({ kind: 'attack' }, role),
    onSwitchWeapon: (role) => play({ kind: 'switch_weapon' }, role),
    onUseItem: (role, slot) => play({ kind: 'use_item', slot }, role),
    onTogglePause: () => {
      if (engine.isRunning() && !engine.getOnlineContext()) engine.setPaused(!engine.isPaused());
    },
    onReturnMenu: () => {
      void network?.leaveMatch();
      showMenu();
    },
    onCreateOnlineRoom: (name, stageId, role) => { void network?.createPublicRoom(name, stageId, role); },
    onCancelOnlineRoom: () => { void network?.cancelHostedRoom(); },
    onJoinOnlineRoom: (room, name) => { void network?.joinPublicRoom(room, name); },
    onToggleMute: () => {
      const muted = !sound.isMuted();
      sound.setMuted(muted);
      save.setMuted(muted);
      ui.refresh();
    },
    onPurchaseUpgrade: (id) => {
      if (save.purchaseUpgrade(id)) {
        sound.playUpgrade();
        ui.refresh();
      }
    },
    onResetSave: () => {
      save.resetProgress();
      sound.setMuted(false);
      const mode = ui.getSelectedMode();
      const stage = mode === 'online_p2p' || mode === 'versus_2p' ? STAGES[1] : STAGES[0];
      ui.showMenu(stage.id);
      engine.startShowcase(stage, ui.getSelectedMode());
    },
  });

  const engine = new GameEngine(canvas, sound, {
    onHudUpdate: (snapshot) => ui.updateHud(snapshot),
    onNetStateEmit: (snapshot) => network?.sendStateSnapshot(snapshot),
    onMatchEnd: (summary) => {
      if (engine.getOnlineContext()?.isHost) network?.sendMatchEnd(summary);
      save.addCurrency(summary.goldEarned, summary.stonesEarned);
      if (summary.won && summary.mode !== 'online_p2p' && summary.mode !== 'versus_2p') {
        if (summary.stageId === 0) save.recordTutorialClear(summary.mode === 'campaign_p1' ? 'p1' : 'p2');
        else summary.newlyUnlockedStage = save.recordStageClear(summary.stageId, summary.elapsedSec, LAST_STAGE);
      }
      ui.showResult(summary);
    },
  });
  engine.startShowcase(ui.getSelectedStage(), ui.getSelectedMode());
  window.addEventListener('pagehide', closeNetwork);
  window.addEventListener('pageshow', (event) => {
    if (event.persisted && ui.getSelectedMode() === 'online_p2p') {
      ui.resetLobby();
      showMenu();
      void openNetwork();
    }
  });

  const straight = { kind: 'step', action: 'straight' } as const;
  const turn = { kind: 'step', action: 'turn' } as const;
  const attack = { kind: 'attack' } as const;
  const weapon = { kind: 'switch_weapon' } as const;
  const item = { kind: 'use_item' } as const;
  const actions: Record<string, RemoteActionPayload> = {
    KeyD: straight, ArrowRight: straight, ArrowUp: straight, Space: straight,
    KeyA: turn, ArrowLeft: turn, ShiftLeft: turn, ShiftRight: turn,
    KeyF: attack, KeyE: attack, KeyJ: attack, KeyQ: weapon,
    Digit1: { ...item, slot: 0 }, Digit2: { ...item, slot: 1 }, Digit3: { ...item, slot: 2 },
    KeyR: item, KeyK: item,
  };
  const splitP1: Record<string, RemoteActionPayload> = {
    KeyD: straight, KeyA: turn, KeyW: attack, KeyQ: weapon, KeyS: item,
  };
  const splitP2: Record<string, RemoteActionPayload> = {
    ArrowRight: straight, KeyL: straight, ArrowLeft: turn, KeyJ: turn,
    ArrowUp: attack, KeyI: attack, KeyM: weapon, Slash: weapon, ArrowDown: item, KeyK: item,
  };

  window.addEventListener('keydown', (event) => {
    if (event.repeat || !engine.isRunning() || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
    const code = event.code;
    if ((code === 'KeyP' || code === 'Escape') && !engine.getOnlineContext()) {
      event.preventDefault();
      engine.setPaused(!engine.isPaused());
      return;
    }
    if (engine.isPaused() || (code === 'Space' && event.target instanceof HTMLButtonElement)) return;
    const split = engine.getMode() === 'versus_2p';
    const action = split ? splitP1[code] ?? splitP2[code] : actions[code];
    if (!action) return;
    event.preventDefault();
    play(action, split ? (splitP1[code] ? 'p1' : 'p2') : localRole());
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && engine.isRunning() && !engine.getOnlineContext()) engine.setPaused(true);
  });
  canvas.addEventListener('mousedown', (event) => {
    if (!engine.isRunning() || engine.isPaused() || engine.getMode() === 'versus_2p') return;
    event.preventDefault();
    root.focus({ preventScroll: true });
    if (event.button === 0) play(attack);
    if (event.button === 2) play(item);
  });
  canvas.addEventListener('contextmenu', (event) => {
    if (engine.isRunning()) event.preventDefault();
  });
}
