import './styles/main.css';
import stagesRaw from './data/stages.json';
import { GameMode, PlayerRole, StageConfig } from './types/game';
import { SaveManager } from './systems/SaveManager';
import { SoundManager } from './systems/SoundManager';
import { NetworkManager } from './systems/NetworkManager';
import { GameEngine } from './engine/GameEngine';
import { UIManager } from './ui/UIManager';

const STAGES: StageConfig[] = stagesRaw as StageConfig[];

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const uiRoot = document.getElementById('ui-root') as HTMLElement;

const saveManager = new SaveManager();
const soundManager = new SoundManager();
soundManager.setMuted(saveManager.getData().muted);

let engine: GameEngine;
let ui: UIManager;
let network: NetworkManager;

function dispatchPlayerAction(
  role: PlayerRole,
  kind: 'step_straight' | 'step_turn' | 'attack' | 'switch_weapon' | 'use_item',
  slot?: number
): void {
  const online = engine.getOnlineContext();
  if (online && !online.isHost) {
    // Guest forwards inputs directly to Host over WebRTC DataChannel
    if (kind === 'step_straight') network.sendGuestAction({ kind: 'step', action: 'straight' });
    else if (kind === 'step_turn') network.sendGuestAction({ kind: 'step', action: 'turn' });
    else if (kind === 'attack') network.sendGuestAction({ kind: 'attack' });
    else if (kind === 'switch_weapon') network.sendGuestAction({ kind: 'switch_weapon' });
    else if (kind === 'use_item') network.sendGuestAction({ kind: 'use_item', slot });
    return;
  }

  // Host or offline local simulation executes immediately
  const targetRole = online ? online.localRole : role;
  if (kind === 'step_straight') engine.handleStepInput(targetRole, 'straight');
  else if (kind === 'step_turn') engine.handleStepInput(targetRole, 'turn');
  else if (kind === 'attack') engine.handleAttackInput(targetRole);
  else if (kind === 'switch_weapon') engine.handleSwitchWeapon(targetRole);
  else if (kind === 'use_item') engine.handleUseItem(targetRole, slot);
}

network = new NetworkManager({
  onLobbyUpdated: (rooms, peerCount, connected) => {
    ui.updateLobbyState(rooms, peerCount, connected);
  },
  onNotice: (message, tone) => {
    ui.showLobbyNotice(message, tone);
  },
  onHostingChanged: (hosting) => {
    ui.setHostingRoom(hosting);
  },
  onMatchReady: (ctx) => {
    const st = STAGES.find((s) => s.id === ctx.stageId) ?? STAGES[0];
    engine.startOnlineMatch(st, ctx, saveManager.getComputedStats());
    ui.showPlaying();
  },
  onRemoteAction: (action) => {
    engine.applyRemoteAction(action);
  },
  onStateSnapshot: (snapshot) => {
    engine.applyNetSnapshot(snapshot);
  },
  onRemoteMatchEnd: (summary) => {
    engine.finishRemoteMatch(summary);
  },
  onOpponentDisconnected: (reason) => {
    network.leaveMatch();
    if (engine.isRunning() && engine.getMode() === 'online_p2p') {
      const st = ui.getSelectedStage();
      engine.startShowcase(st);
      ui.showMenu(st.id);
    }
    ui.showLobbyNotice(reason, 'warn');
  },
  onPingUpdate: (pingMs) => {
    engine.setOnlinePing(pingMs);
  },
});

ui = new UIManager(uiRoot, STAGES, saveManager, {
  onSelectStage: (stageId) => {
    const st = STAGES.find((s) => s.id === stageId);
    if (st && !engine.isRunning()) {
      engine.startShowcase(st);
    }
  },
  onSelectMode: (mode) => {
    if (mode === 'online_p2p') {
      network.connectLobby().catch(() => {});
    } else {
      network.cancelHostedRoom().catch(() => {});
    }
  },
  onStartMatch: (stageId, mode) => {
    const st = STAGES.find((s) => s.id === stageId) ?? STAGES[0];
    engine.startMatch(st, mode, saveManager.getComputedStats());
    ui.showPlaying();
  },
  onStep: (role, action) => {
    dispatchPlayerAction(role, action === 'turn' ? 'step_turn' : 'step_straight');
  },
  onAttack: (role) => {
    dispatchPlayerAction(role, 'attack');
  },
  onSwitchWeapon: (role) => {
    dispatchPlayerAction(role, 'switch_weapon');
  },
  onUseItem: (role, slot) => {
    dispatchPlayerAction(role, 'use_item', slot);
  },
  onTogglePause: () => {
    if (engine.getMode() === 'online_p2p') return;
    engine.setPaused(!engine.isPaused());
  },
  onReturnMenu: () => {
    if (engine.getMode() === 'online_p2p' || network.getActiveMatch()) {
      network.leaveMatch();
      network.connectLobby().catch(() => {});
    }
    const st = ui.getSelectedStage();
    engine.startShowcase(st);
    ui.showMenu(st.id);
  },
  onToggleMute: () => {
    const nextMuted = !soundManager.isMuted();
    soundManager.setMuted(nextMuted);
    saveManager.setMuted(nextMuted);
    ui.refresh();
  },
  onPurchaseUpgrade: (id) => {
    if (saveManager.purchaseUpgrade(id)) {
      soundManager.playUpgrade();
      ui.refresh();
    }
  },
  onResetSave: () => {
    saveManager.resetProgress();
    soundManager.setMuted(false);
    ui.showMenu(0);
    engine.startShowcase(STAGES[0]);
  },
  onCreateOnlineRoom: (hostName, stageId, hostRole) => {
    network.createPublicRoom(hostName, stageId, hostRole).catch(() => {});
  },
  onCancelOnlineRoom: () => {
    network.cancelHostedRoom().catch(() => {});
  },
  onJoinOnlineRoom: (room, guestName) => {
    network.joinPublicRoom(room, guestName).catch(() => {});
  },
});

engine = new GameEngine(canvas, soundManager, {
  onHudUpdate: (snapshot) => {
    ui.updateHud(snapshot);
  },
  onNetStateEmit: (netSnap) => {
    network.sendStateSnapshot(netSnap);
  },
  onMatchEnd: (summary) => {
    const online = engine.getOnlineContext();
    if (online?.isHost) {
      network.sendMatchEnd(summary);
    }
    saveManager.addCurrency(summary.goldEarned, summary.stonesEarned);
    if (summary.won && summary.mode !== 'versus_2p' && summary.mode !== 'online_p2p') {
      if (summary.stageId === 0) {
        saveManager.recordTutorialClear(summary.mode === 'campaign_p1' ? 'p1' : 'p2');
      } else {
        const maxStageId = Math.max(...STAGES.map((st) => st.id));
        summary.newlyUnlockedStage = saveManager.recordStageClear(
          summary.stageId,
          summary.elapsedSec,
          maxStageId
        );
      }
    }
    ui.showResult(summary);
  },
});

// Start scenic 3D staircase showcase immediately on launch
engine.startShowcase(STAGES[0]);

// Cleanly advertise room closure on tab exit
window.addEventListener('beforeunload', () => {
  network.dispose();
});

// ==================== Keyboard & Mouse Controls ====================

window.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  if (!engine.isRunning()) return;

  // Ignore keyboard shortcuts if focus is inside an input field
  const tag = (document.activeElement as HTMLElement | null)?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;

  const mode: GameMode = engine.getMode();

  if (e.code === 'Escape') {
    if (mode !== 'online_p2p') {
      engine.setPaused(!engine.isPaused());
    }
    return;
  }
  if (engine.isPaused()) return;

  if (mode === 'versus_2p') {
    // Player 1 (Left Split-Screen, Chaser)
    switch (e.code) {
      case 'KeyD':
        engine.handleStepInput('p1', 'straight');
        return;
      case 'KeyA':
        engine.handleStepInput('p1', 'turn');
        return;
      case 'KeyW':
        engine.handleAttackInput('p1');
        return;
      case 'KeyQ':
        engine.handleSwitchWeapon('p1');
        return;
      case 'KeyS':
        engine.handleUseItem('p1');
        return;
    }
    // Player 2 (Right Split-Screen, Leader)
    switch (e.code) {
      case 'ArrowRight':
      case 'KeyL':
        e.preventDefault();
        engine.handleStepInput('p2', 'straight');
        return;
      case 'ArrowLeft':
      case 'KeyJ':
        e.preventDefault();
        engine.handleStepInput('p2', 'turn');
        return;
      case 'ArrowUp':
      case 'KeyI':
        e.preventDefault();
        engine.handleAttackInput('p2');
        return;
      case 'KeyM':
      case 'Slash':
        engine.handleSwitchWeapon('p2');
        return;
      case 'ArrowDown':
      case 'KeyK':
        e.preventDefault();
        engine.handleUseItem('p2');
        return;
    }
    return;
  }

  // Single-player Campaign OR Online P2P Full-Screen View
  const online = engine.getOnlineContext();
  const role: PlayerRole = online ? online.localRole : mode === 'campaign_p1' ? 'p1' : 'p2';
  switch (e.code) {
    case 'KeyD':
    case 'ArrowRight':
    case 'ArrowUp':
    case 'Space':
      e.preventDefault();
      dispatchPlayerAction(role, 'step_straight');
      break;
    case 'KeyA':
    case 'ArrowLeft':
    case 'ShiftLeft':
    case 'ShiftRight':
      e.preventDefault();
      dispatchPlayerAction(role, 'step_turn');
      break;
    case 'KeyF':
    case 'KeyE':
    case 'KeyJ':
      dispatchPlayerAction(role, 'attack');
      break;
    case 'KeyQ':
    case 'Tab':
      e.preventDefault();
      dispatchPlayerAction(role, 'switch_weapon');
      break;
    case 'Digit1':
      dispatchPlayerAction(role, 'use_item', 0);
      break;
    case 'Digit2':
      dispatchPlayerAction(role, 'use_item', 1);
      break;
    case 'Digit3':
      dispatchPlayerAction(role, 'use_item', 2);
      break;
    case 'KeyR':
    case 'KeyK':
      dispatchPlayerAction(role, 'use_item');
      break;
  }
});

// Mouse click combat shortcuts on 3D canvas (Left click = fire weapon, Right click = use sabotage item)
canvas.addEventListener('mousedown', (e) => {
  if (!engine.isRunning() || engine.isPaused()) return;
  const mode = engine.getMode();
  if (mode === 'versus_2p') return;
  const online = engine.getOnlineContext();
  const role: PlayerRole = online ? online.localRole : mode === 'campaign_p1' ? 'p1' : 'p2';
  if (e.button === 0) {
    dispatchPlayerAction(role, 'attack');
  } else if (e.button === 2) {
    dispatchPlayerAction(role, 'use_item');
  }
});

canvas.addEventListener('contextmenu', (e) => {
  if (engine.isRunning()) e.preventDefault();
});

// ==================== Mobile Viewport & Zoom Lock ====================

// Block iOS Safari pinch-zoom gestures
document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });
document.addEventListener('gesturechange', (e) => e.preventDefault(), { passive: false });
document.addEventListener('gestureend', (e) => e.preventDefault(), { passive: false });

// Block double-tap zoom during rapid button tapping on mobile browsers
document.addEventListener(
  'dblclick',
  (e) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag !== 'INPUT' && tag !== 'TEXTAREA') {
      e.preventDefault();
    }
  },
  { passive: false }
);

let lastTouchEndTime = 0;
document.addEventListener(
  'touchend',
  (e) => {
    const target = e.target as HTMLElement | null;
    if (target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA') return;
    // During active gameplay (where controls use pointerdown) or on non-menu surfaces, block rapid double-tap zoom
    const isMenuClickTarget = !engine.isRunning() && Boolean(target?.closest('button'));
    if (isMenuClickTarget) return;
    const now = performance.now();
    if (now - lastTouchEndTime <= 320) {
      e.preventDefault();
    }
    lastTouchEndTime = now;
  },
  { passive: false }
);

// Prevent multi-touch pinch zoom while still allowing multi-finger rapid button taps
document.addEventListener(
  'touchmove',
  (e) => {
    if (e.touches.length > 1) {
      e.preventDefault();
    }
  },
  { passive: false }
);
