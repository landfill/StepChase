import './styles/main.css';
import stagesRaw from './data/stages.json';
import { GameMode, PlayerRole, StageConfig } from './types/game';
import { SaveManager } from './systems/SaveManager';
import { SoundManager } from './systems/SoundManager';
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

ui = new UIManager(uiRoot, STAGES, saveManager, {
  onSelectStage: (stageId) => {
    const st = STAGES.find((s) => s.id === stageId);
    if (st && !engine.isRunning()) {
      engine.startShowcase(st);
    }
  },
  onSelectMode: () => {},
  onStartMatch: (stageId, mode) => {
    const st = STAGES.find((s) => s.id === stageId) ?? STAGES[0];
    engine.startMatch(st, mode, saveManager.getComputedStats());
    ui.showPlaying();
  },
  onStep: (role, action) => {
    engine.handleStepInput(role, action);
  },
  onAttack: (role) => {
    engine.handleAttackInput(role);
  },
  onSwitchWeapon: (role) => {
    engine.handleSwitchWeapon(role);
  },
  onUseItem: (role, slot) => {
    engine.handleUseItem(role, slot);
  },
  onTogglePause: () => {
    engine.setPaused(!engine.isPaused());
  },
  onReturnMenu: () => {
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
    ui.showMenu(1);
    engine.startShowcase(STAGES[0]);
  },
});

engine = new GameEngine(canvas, soundManager, {
  onHudUpdate: (snapshot) => {
    ui.updateHud(snapshot);
  },
  onMatchEnd: (summary) => {
    saveManager.addCurrency(summary.goldEarned, summary.stonesEarned);
    if (summary.won && summary.mode !== 'versus_2p') {
      summary.newlyUnlockedStage = saveManager.recordStageClear(
        summary.stageId,
        summary.elapsedSec,
        STAGES.length
      );
    }
    ui.showResult(summary);
  },
});

// Start scenic 3D staircase showcase immediately on launch
engine.startShowcase(STAGES[0]);

// ==================== Keyboard & Mouse Controls ====================

window.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  if (!engine.isRunning()) return;

  if (e.code === 'Escape') {
    engine.setPaused(!engine.isPaused());
    return;
  }
  if (engine.isPaused()) return;

  const mode: GameMode = engine.getMode();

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

  // Single-player Campaign (P2 Leader or P1 Chaser)
  const role: PlayerRole = mode === 'campaign_p1' ? 'p1' : 'p2';
  switch (e.code) {
    case 'KeyD':
    case 'ArrowRight':
    case 'ArrowUp':
    case 'Space':
      e.preventDefault();
      engine.handleStepInput(role, 'straight');
      break;
    case 'KeyA':
    case 'ArrowLeft':
    case 'ShiftLeft':
    case 'ShiftRight':
      e.preventDefault();
      engine.handleStepInput(role, 'turn');
      break;
    case 'KeyF':
    case 'KeyE':
    case 'KeyJ':
      engine.handleAttackInput(role);
      break;
    case 'KeyQ':
    case 'Tab':
      e.preventDefault();
      engine.handleSwitchWeapon(role);
      break;
    case 'Digit1':
      engine.handleUseItem(role, 0);
      break;
    case 'Digit2':
      engine.handleUseItem(role, 1);
      break;
    case 'Digit3':
      engine.handleUseItem(role, 2);
      break;
    case 'KeyR':
    case 'KeyK':
      engine.handleUseItem(role);
      break;
  }
});

// Mouse click combat shortcuts on 3D canvas (Left click = fire weapon, Right click = use sabotage item)
canvas.addEventListener('mousedown', (e) => {
  if (!engine.isRunning() || engine.isPaused()) return;
  const mode = engine.getMode();
  if (mode === 'versus_2p') return;
  const role: PlayerRole = mode === 'campaign_p1' ? 'p1' : 'p2';
  if (e.button === 0) {
    engine.handleAttackInput(role);
  } else if (e.button === 2) {
    engine.handleUseItem(role);
  }
});

canvas.addEventListener('contextmenu', (e) => {
  if (engine.isRunning()) e.preventDefault();
});
