import * as THREE from 'three';
import {
  ComputedStats,
  GameMode,
  HudSnapshot,
  ItemType,
  MatchSummary,
  NetEntityState,
  NetStateSnapshot,
  OnlineMatchContext,
  PlayerRole,
  RemoteActionPayload,
  StageConfig,
  TutorialHighlightTarget,
  TutorialHudState,
  WeaponType,
} from '../types/game';
import { StairBuilder, MIN_STAIR_INDEX } from '../world/StairBuilder';
import { localizeRemoteSummary, onlineMatchRewards } from './onlineRewards';
import { SkyAndClouds } from '../world/SkyAndClouds';
import { ProceduralCharacter, P1_PALETTE, P2_PALETTE } from '../entities/ProceduralCharacter';
import { ChaserMob, DescenderMob } from '../entities/MobEntities';
import {
  IceTrapEntity,
  ItemPickupEntity,
  ProjectileEntity,
  RollingBoulderEntity,
} from '../entities/CombatObjects';
import { ParticleSystem } from '../systems/ParticleSystem';
import { SoundManager } from '../systems/SoundManager';

const START_HINT: Record<PlayerRole, string> = {
  p1: '추격자 P1 · 선두를 따라잡으세요!',
  p2: '선두 P2 · 잡히기 전에 정상에 오르세요!',
};

interface PlayerRuntime {
  role: PlayerRole;
  character: ProceduralCharacter;
  step: number;
  alive: boolean;
  combo: number;
  maxCombo: number;
  stunTimer: number;
  slowTimer: number;
  slowFactor: number;
  smokeTimer: number;
  stepCooldown: number;
  weapon: WeaponType;
  slingCd: number;
  piercingCd: number;
  items: (ItemType | null)[];
  itemUseCd: number;
  itemAutoChargeTimer: number;
  shieldHp: number;
  maxShieldHp: number;
  // AI fields
  isAI: boolean;
  aiMoveAccum: number;
  aiAttackCd: number;
  aiItemCd: number;
}

interface TutorialRuntime {
  role: PlayerRole;
  stepIndex: number; // 0..4
  stepsClimbed: number;
  missedStep: boolean;
  turnsDone: number;
  killsInStep: number;
  switchedWeapon: boolean;
  itemsUsedInStep: number;
  justCompletedBanner: string | null;
  justCompletedTimer: number;
}

export interface EngineCallbacks {
  onHudUpdate: (snapshot: HudSnapshot) => void;
  onMatchEnd: (summary: MatchSummary) => void;
  onNetStateEmit?: (snapshot: NetStateSnapshot) => void;
}

export class GameEngine {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camPrimary: THREE.PerspectiveCamera;
  private camSecondary: THREE.PerspectiveCamera;

  private sound: SoundManager;
  private callbacks: EngineCallbacks;

  private stage: StageConfig | null = null;
  private stats: ComputedStats | null = null;
  private mode: GameMode = 'campaign_p2';

  private stairs: StairBuilder | null = null;
  private sky: SkyAndClouds | null = null;
  private particles: ParticleSystem | null = null;

  private p1: PlayerRuntime | null = null;
  private p2: PlayerRuntime | null = null;
  private chasers: ChaserMob[] = [];
  private descenders: DescenderMob[] = [];
  private projectiles: ProjectileEntity[] = [];
  private boulders: RollingBoulderEntity[] = [];
  private traps: IceTrapEntity[] = [];
  private pickups: ItemPickupEntity[] = [];

  // Online P2P state
  private onlineCtx: OnlineMatchContext | null = null;
  private onlinePingMs: number | null = null;
  private nextNetId = 1;
  private netIds = new WeakMap<object, number>();
  private guestChasers = new Map<number, ChaserMob>();
  private guestDescenders = new Map<number, DescenderMob>();
  private guestProjectiles = new Map<number, ProjectileEntity>();
  private guestBoulders = new Map<number, RollingBoulderEntity>();
  private guestTraps = new Map<number, IceTrapEntity>();
  private guestPickups = new Map<number, ItemPickupEntity>();
  private lastGuestSnapshot: NetStateSnapshot | null = null;

  // Interactive per-mode tutorial runtime (Stage 0)
  private tutorial: TutorialRuntime | null = null;

  // Dramatic falling cinematic before showing match result modal
  private pendingFinish: {
    winner: PlayerRole;
    reason: string;
    fallenRole: PlayerRole;
    timer: number;
  } | null = null;

  // Match loop timers
  private rafId = 0;
  private lastTime = 0;
  private running = false;
  private paused = false;
  private showcaseMode = true;
  private showcaseTime = 0;
  private compactShowcase = false;
  private readonly reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  private elapsedSec = 0;
  private kills = 0;
  private descenderSpawnTimer = 0;
  private bossSpawned = false;
  private enrageTriggered = false;
  private enrageTimer = 0;
  private hudEmitAccum = 0;

  // Banner notifications
  private bannerText: string | null = null;
  private bannerTone: 'info' | 'warn' | 'danger' | 'success' = 'info';
  private bannerTimer = 0;

  // Camera tracking & shake
  private cam1Pos = new THREE.Vector3(0, 2, 7);
  private cam1Look = new THREE.Vector3(0, 4, -5);
  private cam2Pos = new THREE.Vector3(0, 2, 7);
  private cam2Look = new THREE.Vector3(0, 4, -5);
  private shake1 = 0;
  private shake2 = 0;

  // Reusable vectors
  private desiredPos = new THREE.Vector3();
  private desiredLook = new THREE.Vector3();
  private tmpPos = new THREE.Vector3();
  private tmpPos2 = new THREE.Vector3();

  constructor(canvas: HTMLCanvasElement, sound: SoundManager, callbacks: EngineCallbacks) {
    this.canvas = canvas;
    this.sound = sound;
    this.callbacks = callbacks;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;

    this.camPrimary = new THREE.PerspectiveCamera(62, 1, 0.2, 420);
    this.camSecondary = new THREE.PerspectiveCamera(62, 1, 0.2, 420);

    this.handleResize();
    window.addEventListener('resize', this.handleResize);
    this.lastTime = performance.now();
    this.loop(this.lastTime);
  }

  private handleResize = (): void => {
    this.resize(this.canvas.clientWidth || window.innerWidth, this.canvas.clientHeight || window.innerHeight);
  };

  resize(width: number, height: number): void {
    if (!width || !height) return;
    this.renderer.setSize(width, height, false);
    this.compactShowcase = this.canvas.parentElement?.classList.contains('is-mobile') ?? (width <= 820);
    this.frameScene();
  }

  private frameScene(): void {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (!w || !h) return;
    // Keep the runner in the open area beside (or above) the stage selector.
    if (this.showcaseMode) {
      const sidePanel = !this.compactShowcase || w > h * 1.4;
      this.camPrimary.setViewOffset(w, h, sidePanel ? Math.min(282, w * 0.22) : 0, sidePanel ? 0 : Math.min(156, h * 0.24), w, h);
      return;
    }
    const primaryWidth = this.mode === 'versus_2p' ? Math.floor(w / 2) : w;
    this.camPrimary.aspect = primaryWidth / h;
    this.camPrimary.clearViewOffset();
    if (this.mode === 'versus_2p') {
      this.camSecondary.aspect = (w - primaryWidth) / h;
      this.camSecondary.updateProjectionMatrix();
    }
  }

  /**
   * Builds a live 3D scenic staircase background for the title screen.
   */
  startShowcase(stage: StageConfig, mode: GameMode = 'campaign_p2'): void {
    if (this.showcaseMode && this.stage?.id === stage.id && this.stairs) {
      this.mode = mode;
      this.updateShowcase(0);
      return;
    }
    this.clearScene();
    this.showcaseMode = true;
    this.mode = mode;
    this.frameScene();
    this.running = false;
    this.paused = false;
    this.stage = stage;

    this.stairs = new StairBuilder(stage);
    this.sky = new SkyAndClouds(this.scene, stage.theme, this.stairs.nodes);
    this.scene.add(this.stairs.group);
    this.particles = new ParticleSystem(this.scene);

    // Place scenic climbing characters
    const p2Char = new ProceduralCharacter(P2_PALETTE, '#38bdf8');
    const p1Char = new ProceduralCharacter(P1_PALETTE, '#f97316');
    this.scene.add(p2Char.root);
    this.scene.add(p1Char.root);

    const n2 = this.stairs.getNode(14)!;
    const n1 = this.stairs.getNode(7)!;
    p2Char.placeImmediately(new THREE.Vector3(n2.x, n2.y, n2.z), n2.yaw);
    p1Char.placeImmediately(new THREE.Vector3(n1.x, n1.y, n1.z), n1.yaw);

    this.p1 = this.createPlayerRuntime('p1', p1Char, 7, true, 1);
    this.p2 = this.createPlayerRuntime('p2', p2Char, 14, true, 1);
    this.showcaseTime = 0;
    this.updateShowcase(0);
  }

  startMatch(stage: StageConfig, mode: GameMode, stats: ComputedStats): void {
    this.clearScene();
    this.showcaseMode = false;
    this.stage = stage;
    this.mode = mode;
    this.frameScene();
    this.stats = stats;
    this.running = true;
    this.paused = false;
    this.elapsedSec = 0;
    this.kills = 0;
    this.descenderSpawnTimer = 2.6;
    this.bossSpawned = false;
    this.enrageTriggered = false;
    this.enrageTimer = 0;

    this.stairs = new StairBuilder(stage);
    this.sky = new SkyAndClouds(this.scene, stage.theme, this.stairs.nodes);
    this.scene.add(this.stairs.group);
    this.particles = new ParticleSystem(this.scene);

    // Spawn P1 (Chaser) and P2 (Leader)
    const p1Char = new ProceduralCharacter(P1_PALETTE, '#fb923c');
    const p2Char = new ProceduralCharacter(P2_PALETTE, '#38bdf8');
    this.scene.add(p1Char.root);
    this.scene.add(p2Char.root);

    const n1 = this.stairs.getNode(stage.p1StartStep)!;
    const n2 = this.stairs.getNode(stage.p2StartStep)!;
    p1Char.placeImmediately(new THREE.Vector3(n1.x, n1.y, n1.z), n1.yaw);
    p2Char.placeImmediately(new THREE.Vector3(n2.x, n2.y, n2.z), n2.yaw);

    const p1IsAI = mode === 'campaign_p2';
    const p2IsAI = mode === 'campaign_p1';

    this.p1 = this.createPlayerRuntime('p1', p1Char, stage.p1StartStep, p1IsAI, stats.itemSlots);
    this.p2 = this.createPlayerRuntime('p2', p2Char, stage.p2StartStep, p2IsAI, stats.itemSlots);

    const isInteractiveTutorial = Boolean(stage.isTutorial && (mode === 'campaign_p2' || mode === 'campaign_p1'));
    if (isInteractiveTutorial) {
      this.initTutorial(mode === 'campaign_p1' ? 'p1' : 'p2');
    } else {
      this.tutorial = null;
      // Give starter sabotage item on Stage 3+ so tactical play starts immediately
      if (stage.itemsEnabled && stage.availableItems.length > 0) {
        this.p2.items[0] = stage.availableItems[0];
        if (mode === 'versus_2p' || mode === 'campaign_p1') {
          this.p1.items[0] = stage.availableItems[0];
        }
        this.spawnStageItemPickups(stage);
      }
    }

    // Spawn bottom chaser mob(s)
    for (let i = 0; i < stage.chaser.count; i++) {
      const startIdx = stage.chaserStartStep - i * 5;
      const mob = new ChaserMob(startIdx, stage.chaser.baseSpeed, i);
      this.scene.add(mob.root);
      this.chasers.push(mob);
    }

    // Initialize low-angle cameras behind characters
    this.snapCameras();
    if (!isInteractiveTutorial) {
      this.showBanner(`${stage.phaseTag} — ${stage.name}`, 'info', 3.0);
    }
    this.emitHud();
  }

  /**
   * Starts an online P2P 1v1 match where each player gets their own full-screen low-angle view.
   * Host runs authoritative simulation; Guest sends inputs and interpolates received snapshots.
   */
  startOnlineMatch(stage: StageConfig, ctx: OnlineMatchContext, stats: ComputedStats): void {
    this.clearScene();
    this.showcaseMode = false;
    this.onlineCtx = ctx;
    this.stage = stage;
    this.mode = 'online_p2p';
    this.frameScene();
    this.stats = stats;
    this.running = true;
    this.paused = false;
    this.elapsedSec = 0;
    this.kills = 0;
    this.descenderSpawnTimer = 2.6;
    this.bossSpawned = false;
    this.enrageTriggered = false;
    this.enrageTimer = 0;

    this.stairs = new StairBuilder(stage);
    this.sky = new SkyAndClouds(this.scene, stage.theme, this.stairs.nodes);
    this.scene.add(this.stairs.group);
    this.particles = new ParticleSystem(this.scene);

    const p1Char = new ProceduralCharacter(P1_PALETTE, '#fb923c');
    const p2Char = new ProceduralCharacter(P2_PALETTE, '#38bdf8');
    this.scene.add(p1Char.root);
    this.scene.add(p2Char.root);

    const n1 = this.stairs.getNode(stage.p1StartStep)!;
    const n2 = this.stairs.getNode(stage.p2StartStep)!;
    p1Char.placeImmediately(new THREE.Vector3(n1.x, n1.y, n1.z), n1.yaw);
    p2Char.placeImmediately(new THREE.Vector3(n2.x, n2.y, n2.z), n2.yaw);

    this.p1 = this.createPlayerRuntime('p1', p1Char, stage.p1StartStep, false, stats.itemSlots);
    this.p2 = this.createPlayerRuntime('p2', p2Char, stage.p2StartStep, false, stats.itemSlots);

    if (ctx.isHost) {
      if (stage.itemsEnabled && stage.availableItems.length > 0) {
        this.p2.items[0] = stage.availableItems[0];
        this.p1.items[0] = stage.availableItems[0];
        this.spawnStageItemPickups(stage);
      }
      for (let i = 0; i < stage.chaser.count; i++) {
        const startIdx = stage.chaserStartStep - i * 5;
        const mob = new ChaserMob(startIdx, stage.chaser.baseSpeed, i);
        this.scene.add(mob.root);
        this.chasers.push(mob);
      }
    }

    this.snapCameras();
    this.showBanner(START_HINT[ctx.localRole], 'info', 3.2);
    this.emitHud();
    if (ctx.isHost) {
      this.callbacks.onNetStateEmit?.(this.buildNetSnapshot());
    }
  }

  getOnlineContext(): OnlineMatchContext | null {
    return this.onlineCtx;
  }

  setOnlinePing(pingMs: number): void {
    this.onlinePingMs = pingMs;
  }

  applyRemoteAction(payload: RemoteActionPayload): void {
    if (!this.running || !this.onlineCtx?.isHost) return;
    const remoteRole: PlayerRole = this.onlineCtx.localRole === 'p2' ? 'p1' : 'p2';
    const player = remoteRole === 'p1' ? this.p1 : this.p2;
    if (!player || !player.alive) return;

    if (payload.kind === 'step') {
      this.executeStep(player, payload.action);
    } else if (payload.kind === 'attack') {
      this.fireWeapon(player);
    } else if (payload.kind === 'switch_weapon') {
      player.weapon = player.weapon === 'sling' ? 'piercing' : 'sling';
    } else if (payload.kind === 'use_item') {
      this.useSabotageItem(player, payload.slot);
    }
  }

  applyNetSnapshot(snap: NetStateSnapshot): void {
    if (!this.running || !this.onlineCtx || this.onlineCtx.isHost || !this.stairs || !this.p1 || !this.p2) {
      return;
    }

    this.lastGuestSnapshot = snap;
    this.elapsedSec = snap.elapsedSec;
    this.kills = snap.kills;
    // Older hosts broadcast their own role and the guest's name to both players.
    this.bannerText = typeof snap.bannerText === 'string' && snap.bannerText.startsWith('🌐 온라인 대전 시작!')
      ? START_HINT[this.onlineCtx.localRole]
      : snap.bannerText;
    this.bannerTone = snap.bannerTone;

    // Sync P1 & P2 animations
    this.syncGuestPlayer(this.p1, snap.p1);
    this.syncGuestPlayer(this.p2, snap.p2);
    this.p2.shieldHp = snap.p2.shieldHp;
    this.p2.maxShieldHp = snap.p2.maxShieldHp;

    // Sync dynamic world entities
    this.syncGuestChasers(snap.chasers);
    this.syncGuestDescenders(snap.descenders);
    this.syncGuestProjectiles(snap.projectiles);
    this.syncGuestBoulders(snap.boulders);
    this.syncGuestTraps(snap.traps);
    this.syncGuestPickups(snap.pickups);

    this.emitGuestHud(snap);
  }

  finishRemoteMatch(summary: MatchSummary): void {
    if (!this.running || !this.onlineCtx || this.onlineCtx.isHost) return;
    this.running = false;
    this.paused = false;

    // 방장이 보낸 역할별 보상 중 내 역할의 값을 쓴다. scene-stage와 같은 규칙이다.
    const localized = localizeRemoteSummary(summary, this.onlineCtx.localRole);
    if (localized.won) this.sound.playVictory();
    else this.sound.playDefeat();

    this.callbacks.onMatchEnd(localized);
  }

  private getEntityNetId(obj: object): number {
    let id = this.netIds.get(obj);
    if (!id) {
      id = this.nextNetId++;
      this.netIds.set(obj, id);
    }
    return id;
  }

  private syncGuestPlayer(
    pl: PlayerRuntime,
    net: NetStateSnapshot['p1']
  ): void {
    if (!this.stairs) return;
    const prevStep = pl.step;
    const wasStunned = pl.stunTimer > 0;
    pl.step = net.step;
    pl.alive = net.alive;
    pl.combo = net.combo;
    pl.weapon = net.weapon;
    pl.items = [...net.items];
    pl.stunTimer = net.stunned ? 0.3 : 0;
    pl.slowTimer = net.slowed ? 0.5 : 0;
    pl.smokeTimer = net.smoked ? 0.5 : 0;

    if (net.falling && !pl.character.isFalling()) {
      pl.character.startFall(pl.role === 'p2' ? 1 : -1);
      this.sound.playFall();
      this.particles?.spawnBurst(
        pl.character.worldPos.clone().add(new THREE.Vector3(0, 1, 0)),
        '#ef4444',
        20,
        6.0,
        1.0
      );
      if (this.onlineCtx?.localRole === pl.role) {
        this.shake1 = Math.max(this.shake1, 0.7);
      }
    }
    pl.character.root.visible = net.alive || pl.character.isFalling();

    if (net.step !== prevStep) {
      const node = this.stairs.getNode(net.step);
      if (node) {
        const isLocal = this.onlineCtx?.localRole === pl.role;
        const knockback = net.step < prevStep;
        pl.character.startStepTo(
          new THREE.Vector3(node.x, node.y, node.z),
          node.yaw,
          knockback ? 0.18 : 0.125
        );
        if (knockback) {
          pl.character.triggerHit();
          if (isLocal) {
            this.sound.playStumble();
            this.shake1 = Math.max(this.shake1, 0.45);
          }
        } else {
          this.particles?.spawnStepDust(new THREE.Vector3(node.x, node.y, node.z));
          if (isLocal) {
            this.sound.playStep(net.combo);
          }
        }
      }
    }

    if (net.stunned && !wasStunned) {
      pl.character.triggerStumble(0.35);
      if (this.onlineCtx?.localRole === pl.role) {
        this.sound.playStumble();
        this.shake1 = Math.max(this.shake1, 0.3);
      }
    }
  }

  private syncGuestChasers(items: NetEntityState[]): void {
    const aliveIds = new Set<number>();
    for (const st of items) {
      aliveIds.add(st.id);
      let mob = this.guestChasers.get(st.id);
      if (!mob) {
        mob = new ChaserMob(st.step, this.stage?.chaser.baseSpeed ?? 2, this.guestChasers.size);
        this.scene.add(mob.root);
        this.guestChasers.set(st.id, mob);
      }
      mob.stepFloat = THREE.MathUtils.lerp(mob.stepFloat, st.step, 0.45);
      mob.enraged = Boolean(st.enraged);
      mob.stunTimer = st.stunned ? 0.2 : 0;
    }
    for (const [id, mob] of this.guestChasers) {
      if (!aliveIds.has(id)) {
        this.scene.remove(mob.root);
        this.guestChasers.delete(id);
      }
    }
  }

  private syncGuestDescenders(items: NetEntityState[]): void {
    const aliveIds = new Set<number>();
    for (const st of items) {
      aliveIds.add(st.id);
      let dm = this.guestDescenders.get(st.id);
      if (!dm) {
        dm = new DescenderMob(
          st.step,
          this.stage?.descender.baseSpeed ?? 1.5,
          st.maxHp ?? 1,
          Boolean(st.isBoss),
          st.maxShield ?? 0
        );
        this.scene.add(dm.root);
        this.guestDescenders.set(st.id, dm);
      }
      if ((st.hp ?? dm.hp) < dm.hp || (st.shield ?? dm.shield) < dm.shield) {
        dm.hitFlash = 0.14;
      }
      dm.stepFloat = THREE.MathUtils.lerp(dm.stepFloat, st.step, 0.45);
      dm.hp = st.hp ?? dm.hp;
      dm.shield = st.shield ?? dm.shield;
      dm.chargeTelegraph = st.charging ? 0.5 : 0;
    }
    for (const [id, dm] of this.guestDescenders) {
      if (!aliveIds.has(id)) {
        this.particles?.spawnBurst(dm.root.position.clone().add(new THREE.Vector3(0, 1, 0)), '#facc15', 14, 5.2, 0.9);
        this.scene.remove(dm.root);
        this.guestDescenders.delete(id);
      }
    }
  }

  private syncGuestProjectiles(items: NetEntityState[]): void {
    const aliveIds = new Set<number>();
    for (const st of items) {
      aliveIds.add(st.id);
      let proj = this.guestProjectiles.get(st.id);
      if (!proj) {
        const wType = st.weaponType ?? 'sling';
        proj = new ProjectileEntity('p2', wType, st.step, 1, wType === 'piercing' ? 24 : 16, 1, wType === 'piercing' ? 14 : 9);
        this.scene.add(proj.mesh);
        this.guestProjectiles.set(st.id, proj);
      }
      proj.traveledSteps = Math.max(proj.traveledSteps, st.step - proj.startStep);
      proj.stepFloat = st.step;
    }
    for (const [id, proj] of this.guestProjectiles) {
      if (!aliveIds.has(id)) {
        this.scene.remove(proj.mesh);
        this.guestProjectiles.delete(id);
      }
    }
  }

  private syncGuestBoulders(items: NetEntityState[]): void {
    const aliveIds = new Set<number>();
    for (const st of items) {
      aliveIds.add(st.id);
      let b = this.guestBoulders.get(st.id);
      if (!b) {
        b = new RollingBoulderEntity('p2', st.step, 4);
        this.scene.add(b.mesh);
        this.guestBoulders.set(st.id, b);
        this.sound.playBoulder();
      }
      b.stepFloat = st.step;
    }
    for (const [id, b] of this.guestBoulders) {
      if (!aliveIds.has(id)) {
        this.scene.remove(b.mesh);
        this.guestBoulders.delete(id);
      }
    }
  }

  private syncGuestTraps(items: NetEntityState[]): void {
    if (!this.stairs) return;
    const aliveIds = new Set<number>();
    for (const st of items) {
      aliveIds.add(st.id);
      if (!this.guestTraps.has(st.id)) {
        const node = this.stairs.getNode(Math.round(st.step));
        if (node) {
          const trap = new IceTrapEntity(
            'p2',
            node.index,
            new THREE.Vector3(node.x, node.y, node.z),
            node.yaw,
            0.5,
            4
          );
          this.scene.add(trap.mesh);
          this.guestTraps.set(st.id, trap);
        }
      }
    }
    for (const [id, trap] of this.guestTraps) {
      if (!aliveIds.has(id)) {
        this.scene.remove(trap.mesh);
        this.guestTraps.delete(id);
      }
    }
  }

  private syncGuestPickups(items: NetEntityState[]): void {
    if (!this.stairs) return;
    const aliveIds = new Set<number>();
    for (const st of items) {
      aliveIds.add(st.id);
      if (!this.guestPickups.has(st.id)) {
        const node = this.stairs.getNode(Math.round(st.step));
        if (node) {
          const pk = new ItemPickupEntity(
            node.index,
            st.itemType ?? 'boulder',
            new THREE.Vector3(node.x, node.y, node.z)
          );
          this.scene.add(pk.mesh);
          this.guestPickups.set(st.id, pk);
        }
      }
    }
    for (const [id, pk] of this.guestPickups) {
      if (!aliveIds.has(id)) {
        this.scene.remove(pk.mesh);
        this.guestPickups.delete(id);
      }
    }
  }

  private updateGuestVisuals(dt: number): void {
    if (!this.stairs || !this.sky || !this.p1 || !this.p2 || !this.stage) return;

    this.p1.character.setStatusVisuals(this.p1.slowTimer > 0, false);
    this.p2.character.setStatusVisuals(this.p2.slowTimer > 0, this.p2.shieldHp > 0 && this.stage.descender.enabled);
    this.p1.character.update(dt);
    this.p2.character.update(dt);

    for (const mob of this.guestChasers.values()) {
      const sampled = this.stairs.samplePath(mob.stepFloat, this.tmpPos);
      mob.updateVisual(dt, this.tmpPos, sampled.yaw, mob.enraged ? 1.4 : 1.0);
    }
    for (const dm of this.guestDescenders.values()) {
      const sampled = this.stairs.samplePath(dm.stepFloat, this.tmpPos);
      dm.updateVisual(dt, this.tmpPos, sampled.yaw);
    }
    for (const proj of this.guestProjectiles.values()) {
      const sampled = this.stairs.samplePath(proj.stepFloat, this.tmpPos);
      proj.updateVisual(dt, this.tmpPos, sampled.yaw);
    }
    for (const b of this.guestBoulders.values()) {
      const sampled = this.stairs.samplePath(b.stepFloat, this.tmpPos);
      b.updateVisual(dt, this.tmpPos, sampled.yaw);
    }
    for (const trap of this.guestTraps.values()) {
      trap.update(dt);
    }
    for (const pk of this.guestPickups.values()) {
      pk.update(dt);
    }

    this.stairs.update(dt, Math.max(this.p1.step, this.p2.step));
    this.particles?.update(dt);
    const camTarget = this.getCameraTargetPlayer();
    if (camTarget) {
      this.sky.update(dt, camTarget.character.worldPos);
    }
    this.updateCameras(dt);
  }

  private buildNetSnapshot(): NetStateSnapshot {
    const p1 = this.p1!;
    const p2 = this.p2!;
    const stats = this.stats!;
    return {
      elapsedSec: this.elapsedSec,
      kills: this.kills,
      chaserEnraged: this.enrageTimer > 0,
      // Scene-Stage and older guests display the snapshot's banner verbatim.
      bannerText: this.onlineCtx && this.bannerText === START_HINT[this.onlineCtx.localRole]
        ? START_HINT[this.onlineCtx.localRole === 'p1' ? 'p2' : 'p1']
        : this.bannerText,
      bannerTone: this.bannerTone,
      p1: {
        step: p1.step,
        alive: p1.alive,
        falling: p1.character.isFalling(),
        combo: p1.combo,
        stunned: p1.stunTimer > 0,
        slowed: p1.slowTimer > 0,
        smoked: p1.smokeTimer > 0,
        weapon: p1.weapon,
        slingCdRatio: Math.min(1, p1.slingCd / Math.max(0.01, stats.slingCooldown)),
        piercingCdRatio: Math.min(1, p1.piercingCd / Math.max(0.01, stats.piercingCooldown)),
        items: [...p1.items],
        itemCdRatio: Math.min(1, p1.itemUseCd / Math.max(0.01, 1.1 * stats.sabotageCooldownMult)),
      },
      p2: {
        step: p2.step,
        alive: p2.alive,
        falling: p2.character.isFalling(),
        combo: p2.combo,
        stunned: p2.stunTimer > 0,
        slowed: p2.slowTimer > 0,
        smoked: p2.smokeTimer > 0,
        weapon: p2.weapon,
        slingCdRatio: Math.min(1, p2.slingCd / Math.max(0.01, stats.slingCooldown)),
        piercingCdRatio: Math.min(1, p2.piercingCd / Math.max(0.01, stats.piercingCooldown)),
        items: [...p2.items],
        itemCdRatio: Math.min(1, p2.itemUseCd / Math.max(0.01, 1.1 * stats.sabotageCooldownMult)),
        shieldHp: p2.shieldHp,
        maxShieldHp: p2.maxShieldHp,
      },
      chasers: this.chasers.map((c) => ({
        id: this.getEntityNetId(c),
        step: Number(c.stepFloat.toFixed(2)),
        enraged: c.enraged,
        stunned: c.stunTimer > 0,
        slowed: c.slowTimer > 0,
      })),
      descenders: this.descenders.map((d) => ({
        id: this.getEntityNetId(d),
        step: Number(d.stepFloat.toFixed(2)),
        isBoss: d.isBoss,
        hp: d.hp,
        maxHp: d.maxHp,
        shield: d.shield,
        maxShield: d.maxShield,
        charging: d.chargeTelegraph > 0 || d.chargeBurst > 0,
      })),
      projectiles: this.projectiles.map((p) => ({
        id: this.getEntityNetId(p),
        step: Number(p.stepFloat.toFixed(2)),
        weaponType: p.type,
      })),
      boulders: this.boulders.map((b) => ({
        id: this.getEntityNetId(b),
        step: Number(b.stepFloat.toFixed(2)),
      })),
      traps: this.traps.map((t) => ({
        id: this.getEntityNetId(t),
        step: t.stepIndex,
      })),
      pickups: this.pickups
        .filter((pk) => !pk.collected)
        .map((pk) => ({
          id: this.getEntityNetId(pk),
          step: pk.stepIndex,
          itemType: pk.type,
        })),
    };
  }

  private emitGuestHud(net: NetStateSnapshot): void {
    if (!this.stage || !this.stairs || !this.onlineCtx) return;
    const next1 = this.stairs.getNode(net.p1.step + 1);
    const next2 = this.stairs.getNode(net.p2.step + 1);
    const boss = net.descenders.find((d) => d.isBoss) ?? null;

    const snap: HudSnapshot = {
      stage: this.stage,
      mode: 'online_p2p',
      paused: false,
      elapsedSec: net.elapsedSec,
      p1Step: net.p1.step,
      p2Step: net.p2.step,
      p1Alive: net.p1.alive,
      p1Combo: net.p1.combo,
      p2Combo: net.p2.combo,
      p1Stunned: net.p1.stunned,
      p2Stunned: net.p2.stunned,
      p1Slowed: net.p1.slowed,
      p2Slowed: net.p2.slowed,
      p1Smoked: net.p1.smoked,
      p2Smoked: net.p2.smoked,
      p1Weapon: net.p1.weapon,
      p2Weapon: net.p2.weapon,
      p1SlingCdRatio: net.p1.slingCdRatio,
      p1PiercingCdRatio: net.p1.piercingCdRatio,
      p2SlingCdRatio: net.p2.slingCdRatio,
      p2PiercingCdRatio: net.p2.piercingCdRatio,
      p1Items: [...net.p1.items],
      p2Items: [...net.p2.items],
      p1ItemCdRatio: net.p1.itemCdRatio,
      p2ItemCdRatio: net.p2.itemCdRatio,
      p2ShieldHp: net.p2.shieldHp,
      p2MaxShieldHp: net.p2.maxShieldHp,
      kills: net.kills,
      chaserSteps: net.chasers.map((c) => Math.round(c.step)),
      chaserEnraged: net.chaserEnraged,
      descenderSteps: net.descenders.map((d) => ({
        step: Math.round(d.step),
        isBoss: Boolean(d.isBoss),
        hp: d.hp ?? 1,
        maxHp: d.maxHp ?? 1,
        shield: d.shield ?? 0,
      })),
      trapSteps: net.traps.map((t) => ({ step: Math.round(t.step), type: 'ice_trap' })),
      boulderSteps: net.boulders.map((b) => Math.round(b.step)),
      bannerText: this.bannerText,
      bannerTone: net.bannerTone,
      nextTurnHintP1: next1?.requiresTurn ? 'turn' : 'straight',
      nextTurnHintP2: next2?.requiresTurn ? 'turn' : 'straight',
      activeBoss: boss
        ? {
            name: '천공 수호자 아크론',
            hp: boss.hp ?? 1,
            maxHp: boss.maxHp ?? 1,
            shield: boss.shield ?? 0,
            maxShield: boss.maxShield ?? 0,
            charging: Boolean(boss.charging),
          }
        : null,
      onlineInfo: {
        localRole: this.onlineCtx.localRole,
        opponentName: this.onlineCtx.opponentName,
        isHost: false,
        pingMs: this.onlinePingMs,
      },
    };
    this.callbacks.onHudUpdate(snap);
  }

  private getCameraTargetPlayer(): PlayerRuntime | null {
    if (!this.p1 || !this.p2) return null;
    if (this.mode === 'online_p2p' && this.onlineCtx) {
      return this.onlineCtx.localRole === 'p1' ? this.p1 : this.p2;
    }
    return this.mode === 'campaign_p1' ? this.p1 : this.p2;
  }

  private createPlayerRuntime(
    role: PlayerRole,
    character: ProceduralCharacter,
    startStep: number,
    isAI: boolean,
    slotCount: number
  ): PlayerRuntime {
    const items: (ItemType | null)[] = Array.from({ length: slotCount }, () => null);
    return {
      role,
      character,
      step: startStep,
      alive: true,
      combo: 0,
      maxCombo: 0,
      stunTimer: 0,
      slowTimer: 0,
      slowFactor: 1,
      smokeTimer: 0,
      stepCooldown: 0,
      weapon: 'sling',
      slingCd: 0,
      piercingCd: 0,
      items,
      itemUseCd: 0,
      itemAutoChargeTimer: 7.5,
      shieldHp: 3,
      maxShieldHp: 3,
      isAI,
      aiMoveAccum: 0,
      aiAttackCd: 0.8,
      aiItemCd: 4.0,
    };
  }

  private spawnStageItemPickups(stage: StageConfig): void {
    if (!this.stairs) return;
    const pool = stage.availableItems;
    if (pool.length === 0) return;

    let step = stage.p2StartStep + 8;
    let idx = 0;
    while (step < stage.targetSteps - 6) {
      const node = this.stairs.getNode(step);
      if (node) {
        const type = pool[idx % pool.length];
        const pickup = new ItemPickupEntity(step, type, new THREE.Vector3(node.x, node.y, node.z));
        this.scene.add(pickup.mesh);
        this.pickups.push(pickup);
      }
      step += stage.itemSpawnIntervalSteps;
      idx++;
    }
  }

  setPaused(paused: boolean): void {
    if (!this.running) return;
    this.paused = paused;
    this.emitHud();
  }

  isPaused(): boolean {
    return this.paused;
  }

  isRunning(): boolean {
    return this.running;
  }

  getMode(): GameMode {
    return this.mode;
  }

  // ==================== Player Actions ====================

  handleStepInput(role: PlayerRole, action: 'straight' | 'turn'): void {
    if (!this.running || this.paused || this.pendingFinish || !this.stairs || !this.stage || !this.stats) return;
    const player = role === 'p1' ? this.p1 : this.p2;
    if (!player || !player.alive || player.isAI) return;
    this.executeStep(player, action);
    if (this.running) this.emitHud();
  }

  handleAttackInput(role: PlayerRole): void {
    if (!this.running || this.paused || this.pendingFinish || !this.stage || !this.stats) return;
    const player = role === 'p1' ? this.p1 : this.p2;
    if (!player || !player.alive || player.isAI) return;
    this.fireWeapon(player);
  }

  handleSwitchWeapon(role: PlayerRole): void {
    if (!this.running || this.paused || this.pendingFinish) return;
    const player = role === 'p1' ? this.p1 : this.p2;
    if (!player || !player.alive || player.isAI) return;
    player.weapon = player.weapon === 'sling' ? 'piercing' : 'sling';
    this.sound.playPickup();
    this.onTutorialWeaponSwitch(player);
    this.emitHud();
  }

  handleUseItem(role: PlayerRole, slotIndex?: number): void {
    if (!this.running || this.paused || this.pendingFinish || !this.stage || !this.stats) return;
    const player = role === 'p1' ? this.p1 : this.p2;
    if (!player || !player.alive || player.isAI) return;
    this.useSabotageItem(player, slotIndex);
  }

  private isLocalFeedbackPlayer(player: PlayerRuntime): boolean {
    if (player.isAI) return false;
    if (this.mode === 'online_p2p' && this.onlineCtx) {
      return player.role === this.onlineCtx.localRole;
    }
    return true;
  }

  private executeStep(player: PlayerRuntime, action: 'straight' | 'turn'): void {
    if (!this.stairs || !this.stage || !this.stats) return;
    if (player.stunTimer > 0 || player.stepCooldown > 0) return;

    const nextNode = this.stairs.getNode(player.step + 1);
    if (!nextNode) return;

    const expected: 'straight' | 'turn' = nextNode.requiresTurn ? 'turn' : 'straight';
    if (action !== expected) {
      if (this.tutorial?.role === player.role) this.tutorial.missedStep = true;
      // Stumble penalty!
      const penalty = this.stage.stumblePenalty * (player.isAI ? 0.9 : this.stats.stumbleMult);
      player.stunTimer = penalty;
      player.combo = 0;
      player.character.triggerStumble(penalty);
      if (this.isLocalFeedbackPlayer(player)) {
        this.sound.playStumble();
        this.addCameraShake(player.role, 0.35);
      }
      this.particles?.spawnBurst(
        new THREE.Vector3(player.character.worldPos.x, player.character.worldPos.y + 0.5, player.character.worldPos.z),
        '#f87171',
        8,
        3.2,
        0.7
      );
      return;
    }

    // Valid climb!
    player.step += 1;
    player.combo += 1;
    if (player.combo > player.maxCombo) player.maxCombo = player.combo;

    // Ice slow imposes a brief movement cooldown between steps
    if (player.slowTimer > 0) {
      player.stepCooldown = 0.2 / Math.max(0.25, player.slowFactor);
    } else {
      player.stepCooldown = 0.055;
    }

    const animDur = player.slowTimer > 0 ? 0.24 : 0.135;
    player.character.startStepTo(new THREE.Vector3(nextNode.x, nextNode.y, nextNode.z), nextNode.yaw, animDur);

    if (this.isLocalFeedbackPlayer(player)) {
      this.sound.playStep(player.combo);
    }
    this.particles?.spawnStepDust(
      new THREE.Vector3(nextNode.x, nextNode.y, nextNode.z),
      nextNode.special === 'narrow' ? '#bae6fd' : '#e6dcc8'
    );

    // Check item pickup on this step
    for (const pickup of this.pickups) {
      if (!pickup.collected && pickup.stepIndex === player.step) {
        const emptyIdx = player.items.findIndex((it) => it === null);
        if (emptyIdx !== -1) {
          pickup.collected = true;
          this.scene.remove(pickup.mesh);
          player.items[emptyIdx] = pickup.type;
          if (!player.isAI) {
            this.sound.playPickup();
            this.showBanner(`아이템 획득: ${this.getItemLabel(pickup.type)}`, 'success', 1.7);
          }
          this.particles?.spawnBurst(
            new THREE.Vector3(nextNode.x, nextNode.y + 0.8, nextNode.z),
            '#fde047',
            12,
            4.2,
            0.8
          );
        }
      }
    }

    // Check ice trap triggered by stepping on opponent's trap
    for (let i = this.traps.length - 1; i >= 0; i--) {
      const trap = this.traps[i];
      if (trap.owner !== player.role && trap.stepIndex === player.step) {
        player.slowTimer = Math.max(player.slowTimer, trap.slowDuration);
        player.slowFactor = Math.min(player.slowFactor, trap.slowFactor);
        this.sound.playIceTrap();
        this.particles?.spawnBurst(
          new THREE.Vector3(nextNode.x, nextNode.y + 0.4, nextNode.z),
          '#7dd3fc',
          14,
          4.0,
          0.9
        );
        if (!player.isAI) {
          this.addCameraShake(player.role, 0.25);
          this.showBanner('빙판 함정! 이동 속도 둔화!', 'warn', 1.8);
        }
        this.scene.remove(trap.mesh);
        this.traps.splice(i, 1);
      }
    }

    // Tutorial step tracking
    this.onTutorialStep(player, action);

    // Check victory conditions immediately
    this.checkWinConditions();
  }

  private fireWeapon(player: PlayerRuntime): void {
    if (!this.stats || !this.stairs) return;
    const isPiercing = player.weapon === 'piercing';
    if (isPiercing && player.piercingCd > 0) return;
    if (!isPiercing && player.slingCd > 0) return;

    const dmg = isPiercing ? this.stats.piercingDamage : this.stats.slingDamage;
    // Piercing arrow flies fast & straight; Sling stone lobs noticeably slower in a heavy arc
    const speed = isPiercing ? this.stats.projectileSpeed * 1.45 : this.stats.projectileSpeed;
    const maxRange = isPiercing ? this.stats.piercingRange : this.stats.slingRange;
    const scale = this.stats.projectileScale;

    if (isPiercing) {
      player.piercingCd = this.stats.piercingCooldown;
    } else {
      player.slingCd = this.stats.slingCooldown;
    }

    const proj = new ProjectileEntity(
      player.role,
      player.weapon,
      player.step + 0.45,
      dmg,
      speed,
      scale,
      maxRange
    );
    this.scene.add(proj.mesh);
    this.projectiles.push(proj);
    player.character.triggerAttack();

    // Distinct muzzle flash particles (cyan energy flash for arrow vs earthy dust puff for sling)
    this.particles?.spawnBurst(
      player.character.worldPos.clone().add(new THREE.Vector3(0, 1.25, 0)),
      isPiercing ? '#38bdf8' : '#d6b48c',
      isPiercing ? 10 : 5,
      isPiercing ? 4.4 : 2.2,
      isPiercing ? 0.65 : 0.45,
      isPiercing ? 1.5 : 6.0
    );

    if (this.isLocalFeedbackPlayer(player)) {
      this.sound.playShoot(isPiercing);
      this.addCameraShake(player.role, isPiercing ? 0.2 : 0.08);
    }
  }

  private useSabotageItem(player: PlayerRuntime, preferredSlot?: number): void {
    if (!this.stats || !this.stairs) return;
    if (player.itemUseCd > 0) return;

    let slot = -1;
    if (preferredSlot !== undefined && player.items[preferredSlot]) {
      slot = preferredSlot;
    } else {
      slot = player.items.findIndex((it) => it !== null);
    }
    if (slot === -1) return;

    const type = player.items[slot]!;
    player.items[slot] = null;
    player.itemUseCd = 1.1 * this.stats.sabotageCooldownMult;
    player.character.triggerAttack();

    const node = this.stairs.getNode(player.step);
    const pos = node ? new THREE.Vector3(node.x, node.y, node.z) : player.character.worldPos.clone();

    if (type === 'boulder') {
      const boulder = new RollingBoulderEntity(player.role, player.step - 0.6, this.stats.boulderKnockback);
      this.scene.add(boulder.mesh);
      this.boulders.push(boulder);
      this.sound.playBoulder();
      this.addCameraShake(player.role, 0.25);
      if (!player.isAI) this.showBanner('굴러가는 바위 투척!', 'info', 1.4);
    } else if (type === 'ice_trap') {
      // Enforce max active traps for this owner
      const ownTraps = this.traps.filter((t) => t.owner === player.role);
      if (ownTraps.length >= this.stats.maxActiveTraps) {
        const oldest = ownTraps[0];
        this.scene.remove(oldest.mesh);
        this.traps.splice(this.traps.indexOf(oldest), 1);
      }
      const trap = new IceTrapEntity(
        player.role,
        player.step,
        pos,
        node?.yaw ?? 0,
        this.stats.iceSlowFactor,
        this.stats.iceDuration
      );
      this.scene.add(trap.mesh);
      this.traps.push(trap);
      this.sound.playIceTrap();
      this.particles?.spawnBurst(new THREE.Vector3(pos.x, pos.y + 0.3, pos.z), '#7dd3fc', 10, 3.0, 0.7);
      if (!player.isAI) this.showBanner('빙판 함정 설치!', 'info', 1.4);
    } else if (type === 'smoke_bomb') {
      this.sound.playSmoke();
      const dur = this.stats.smokeDuration;
      // Apply smoke vision disruption to trailing player & chaser mobs below
      const opponent = player.role === 'p2' ? this.p1 : this.p2;
      if (opponent && opponent.alive && opponent.step < player.step) {
        opponent.smokeTimer = Math.max(opponent.smokeTimer, dur);
        this.particles?.spawnSmokeCloud(opponent.character.worldPos);
      }
      for (const chaser of this.chasers) {
        if (chaser.stepFloat < player.step) {
          chaser.applySmoke(dur * 0.85);
          this.particles?.spawnSmokeCloud(chaser.root.position);
        }
      }
      this.particles?.spawnSmokeCloud(pos);
      if (!player.isAI) this.showBanner('연막탄 살포! 하단 추격자 시야 차단!', 'info', 1.6);
    }

    this.onTutorialItemUsed(player);
  }

  private getItemLabel(type: ItemType): string {
    if (type === 'boulder') return '굴러가는 바위';
    if (type === 'ice_trap') return '빙판 함정';
    return '연막탄';
  }

  private showBanner(text: string, tone: 'info' | 'warn' | 'danger' | 'success', duration = 2.0): void {
    this.bannerText = text;
    this.bannerTone = tone;
    this.bannerTimer = duration;
  }

  private addCameraShake(role: PlayerRole, amount: number): void {
    if (this.mode === 'versus_2p') {
      if (role === 'p1') this.shake1 = Math.max(this.shake1, amount);
      else this.shake2 = Math.max(this.shake2, amount);
    } else if (this.mode === 'online_p2p' && this.onlineCtx) {
      if (role === this.onlineCtx.localRole) {
        this.shake1 = Math.max(this.shake1, amount);
      }
    } else {
      this.shake1 = Math.max(this.shake1, amount);
    }
  }

  // ==================== Main Loop ====================

  private loop = (now: number): void => {
    this.rafId = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;

    if (this.showcaseMode) {
      this.updateShowcase(dt);
      this.renderScene();
      return;
    }

    if (this.running && !this.paused) {
      if (this.onlineCtx && !this.onlineCtx.isHost) {
        this.updateGuestVisuals(dt);
      } else {
        this.updateGame(dt);
      }
    } else if (this.sky && this.p2) {
      this.sky.update(dt * 0.35, this.p2.character.worldPos);
    }

    this.renderScene();
  };

  private updateShowcase(dt: number): void {
    if (!this.stairs || !this.sky || !this.p1 || !this.p2) return;
    if (this.reducedMotion.matches) dt = 0;
    this.showcaseTime += dt;

    // Periodically step scenic showcase characters upward along the cloud staircase
    if (this.showcaseTime > 0.34) {
      this.showcaseTime = 0;
      const maxStep = (this.stage?.targetSteps ?? 60) - 8;
      for (const pl of [this.p1, this.p2]) {
        if (pl.step >= maxStep) {
          const resetStep = pl.role === 'p2' ? 14 : 7;
          pl.step = resetStep;
          const rn = this.stairs.getNode(resetStep)!;
          pl.character.placeImmediately(new THREE.Vector3(rn.x, rn.y, rn.z), rn.yaw);
        } else {
          pl.step += 1;
          const nn = this.stairs.getNode(pl.step)!;
          pl.character.startStepTo(new THREE.Vector3(nn.x, nn.y, nn.z), nn.yaw, 0.28);
        }
      }
    }

    this.p1.character.update(dt);
    this.p2.character.update(dt);
    this.stairs.update(dt, this.p2.step);
    this.particles?.update(dt);

    const runner = this.mode === 'campaign_p1' ? this.p1 : this.p2;
    const anchor = runner.character.worldPos;
    this.sky.update(dt, anchor);
    this.stairs.setViewStep(runner.step);

    // Average several treads so a single turn cannot whip the preview camera around.
    this.stairs.samplePath(runner.step + 7, this.tmpPos);
    this.stairs.samplePath(runner.step, this.tmpPos2);
    const path = this.tmpPos.sub(this.tmpPos2);
    const yaw = Math.atan2(path.x, -path.z) - 0.52;
    const dist = this.compactShowcase ? 6.6 : 5.2;
    this.desiredPos.set(anchor.x - Math.sin(yaw) * dist, anchor.y + 1.8, anchor.z + Math.cos(yaw) * dist);
    this.desiredLook.set(anchor.x, anchor.y + 1.5, anchor.z);
    const snap = dt === 0 || this.cam1Pos.distanceToSquared(this.desiredPos) > 144;
    const follow = snap ? 1 : 1 - Math.exp(-dt * 5.2);
    this.cam1Pos.lerp(this.desiredPos, follow);
    this.cam1Look.lerp(this.desiredLook, follow);
    this.camPrimary.position.copy(this.cam1Pos);
    this.camPrimary.lookAt(this.cam1Look);
  }

  private updateGame(dt: number): void {
    if (!this.stage || !this.stats || !this.stairs || !this.sky || !this.p1 || !this.p2) return;

    // 0. If a dramatic falling cinematic is in progress, let the fallen character tumble into the clouds!
    if (this.pendingFinish) {
      this.pendingFinish.timer -= dt;
      this.p1.character.update(dt);
      this.p2.character.update(dt);
      this.particles?.update(dt);
      this.stairs.update(dt, Math.max(this.p1.step, this.p2.step));
      const anchorNode = this.stairs.getNode(
        this.pendingFinish.fallenRole === 'p1' ? this.p1.step : this.p2.step
      );
      if (anchorNode) {
        this.sky.update(dt, new THREE.Vector3(anchorNode.x, anchorNode.y, anchorNode.z));
      }
      this.updateCameras(dt);

      this.hudEmitAccum += dt;
      if (this.hudEmitAccum >= 0.05) {
        this.hudEmitAccum = 0;
        this.emitHud();
        if (this.onlineCtx?.isHost) {
          this.callbacks.onNetStateEmit?.(this.buildNetSnapshot());
        }
      }

      if (this.pendingFinish.timer <= 0) {
        const { winner, reason } = this.pendingFinish;
        this.pendingFinish = null;
        this.finishMatch(winner, reason);
      }
      return;
    }

    this.elapsedSec += dt;
    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) this.bannerText = null;
    }

    // 1. Update Players & AI (keep updating falling eliminated AI so they visibly tumble into the clouds)
    for (const pl of [this.p1, this.p2]) {
      if (!pl.alive) {
        if (pl.character.isFalling()) {
          pl.character.update(dt);
        }
        continue;
      }
      if (pl.stunTimer > 0) pl.stunTimer = Math.max(0, pl.stunTimer - dt);
      if (pl.slowTimer > 0) {
        pl.slowTimer = Math.max(0, pl.slowTimer - dt);
        if (pl.slowTimer === 0) pl.slowFactor = 1;
      }
      if (pl.smokeTimer > 0) pl.smokeTimer = Math.max(0, pl.smokeTimer - dt);
      if (pl.stepCooldown > 0) pl.stepCooldown = Math.max(0, pl.stepCooldown - dt);
      if (pl.slingCd > 0) pl.slingCd = Math.max(0, pl.slingCd - dt);
      if (pl.piercingCd > 0) pl.piercingCd = Math.max(0, pl.piercingCd - dt);
      if (pl.itemUseCd > 0) pl.itemUseCd = Math.max(0, pl.itemUseCd - dt);

      // Periodic sabotage item auto-recharge when Stage 3+ and all slots empty
      const hasAnyItem = pl.items.some((it) => it !== null);
      if (this.stage.itemsEnabled && this.stage.availableItems.length > 0 && !hasAnyItem) {
        pl.itemAutoChargeTimer -= dt;
        if (pl.itemAutoChargeTimer <= 0) {
          const pool = this.stage.availableItems;
          pl.items[0] = pool[Math.floor(Math.random() * pool.length)];
          pl.itemAutoChargeTimer = 8.5 * this.stats.sabotageCooldownMult;
          if (!pl.isAI) {
            this.sound.playPickup();
          }
        }
      }

      if (pl.isAI) {
        this.updateAI(pl, dt);
      }

      pl.character.setStatusVisuals(pl.slowTimer > 0, pl.role === 'p2' && pl.shieldHp > 0 && this.stage.descender.enabled);
      pl.character.update(dt);
    }

    // 2. Update Bottom Chaser Mobs + Enrage Mechanic
    const progress = this.p2.step / this.stage.targetSteps;
    if (
      !this.enrageTriggered &&
      this.stage.chaser.enrageTriggerProgress !== null &&
      progress >= this.stage.chaser.enrageTriggerProgress
    ) {
      this.enrageTriggered = true;
      this.enrageTimer = this.stage.chaser.enrageDuration;
      this.sound.playEnrage();
      this.addCameraShake('p1', 0.45);
      this.addCameraShake('p2', 0.45);
      this.showBanner('경고! 하단 추격 몹 광폭화 가속!', 'danger', 3.0);
    }
    if (this.enrageTimer > 0) {
      this.enrageTimer = Math.max(0, this.enrageTimer - dt);
    }
    const isEnraged = this.enrageTimer > 0;

    for (const mob of this.chasers) {
      mob.enraged = isEnraged;
      if (mob.stunTimer > 0) mob.stunTimer = Math.max(0, mob.stunTimer - dt);
      if (mob.slowTimer > 0) {
        mob.slowTimer = Math.max(0, mob.slowTimer - dt);
        if (mob.slowTimer === 0) mob.slowFactor = 1;
      }
      if (mob.smokeTimer > 0) mob.smokeTimer = Math.max(0, mob.smokeTimer - dt);

      // Check ice traps hit by chaser mob
      const mobStepRound = Math.round(mob.stepFloat);
      for (let i = this.traps.length - 1; i >= 0; i--) {
        const trap = this.traps[i];
        if (Math.abs(trap.stepIndex - mobStepRound) <= 0) {
          mob.applySlow(trap.slowFactor, trap.slowDuration);
          this.sound.playIceTrap();
          this.particles?.spawnBurst(mob.root.position.clone().add(new THREE.Vector3(0, 0.5, 0)), '#7dd3fc', 12, 3.8, 0.8);
          this.scene.remove(trap.mesh);
          this.traps.splice(i, 1);
        }
      }

      let spd = mob.baseSpeed;
      if (isEnraged) spd *= this.stage.chaser.enrageSpeedMultiplier;
      if (mob.slowTimer > 0) spd *= mob.slowFactor;
      if (mob.smokeTimer > 0) spd *= 0.35;
      if (mob.stunTimer > 0) spd = 0;

      // Rubber-band floor so chaser stays dramatically close enough to feel threatening
      const targetRef = this.p1.alive ? this.p1.step : this.p2.step;
      if (targetRef - mob.stepFloat > 24 && mob.stunTimer <= 0 && mob.slowTimer <= 0) {
        spd *= 1.35;
      }

      mob.stepFloat = Math.max(MIN_STAIR_INDEX, mob.stepFloat + spd * dt);
      const sampled = this.stairs.samplePath(mob.stepFloat, this.tmpPos);
      mob.updateVisual(dt, this.tmpPos, sampled.yaw, spd / Math.max(0.5, mob.baseSpeed));
    }

    // 3. Spawn & Update Top Descender Mobs (+ Stage 7 Boss)
    if (this.stage.descender.enabled) {
      this.descenderSpawnTimer -= dt;
      if (
        this.descenderSpawnTimer <= 0 &&
        this.descenders.length < this.stage.descender.maxActive &&
        this.p2.step < this.stage.targetSteps - 10
      ) {
        this.descenderSpawnTimer = this.stage.descender.spawnInterval;
        const count = Math.min(
          this.stage.descender.waveSize,
          this.stage.descender.maxActive - this.descenders.length
        );
        for (let i = 0; i < count; i++) {
          const spawnStep = Math.min(this.stage.targetSteps - 1, this.p2.step + 15 + i * 3);
          const dm = new DescenderMob(
            spawnStep,
            this.stage.descender.baseSpeed,
            this.stage.descender.baseHp,
            false,
            0
          );
          this.scene.add(dm.root);
          this.descenders.push(dm);
        }
      }

      // Boss spawn trigger
      if (
        this.stage.descender.hasBoss &&
        !this.bossSpawned &&
        progress >= (this.stage.descender.bossSpawnProgress ?? 0.5)
      ) {
        this.bossSpawned = true;
        const spawnStep = Math.min(this.stage.targetSteps - 1, this.p2.step + 18);
        const boss = new DescenderMob(
          spawnStep,
          this.stage.descender.baseSpeed * 0.72,
          this.stage.descender.bossHp ?? 10,
          true,
          this.stage.descender.bossShield ?? 4
        );
        this.scene.add(boss.root);
        this.descenders.push(boss);
        this.sound.playEnrage();
        this.addCameraShake('p2', 0.5);
        this.showBanner('보스 출현! 천공 수호자 아크론 — 방어막 파괴 후 요격!', 'danger', 3.5);
      }
    }

    for (let i = this.descenders.length - 1; i >= 0; i--) {
      const dm = this.descenders[i];
      let moveSpd = dm.baseSpeed;

      if (dm.isBoss) {
        if (dm.chargeBurst > 0) {
          dm.chargeBurst -= dt;
          moveSpd = dm.baseSpeed * 4.4;
        } else if (dm.chargeTelegraph > 0) {
          dm.chargeTelegraph -= dt;
          moveSpd = 0.15;
          if (dm.chargeTelegraph <= 0) {
            dm.chargeBurst = 0.65;
            this.sound.playEnrage();
          }
        } else {
          dm.chargeCooldown -= dt;
          if (dm.chargeCooldown <= 0 && dm.stepFloat - this.p2.step < 14 && dm.stepFloat > this.p2.step + 3) {
            dm.chargeTelegraph = 1.15;
            dm.chargeCooldown = 5.4;
            this.showBanner('보스 돌진 예고! 빠르게 요격하세요!', 'danger', 1.4);
          }
        }
      }

      dm.stepFloat -= moveSpd * dt;
      const sampled = this.stairs.samplePath(dm.stepFloat, this.tmpPos);
      dm.updateVisual(dt, this.tmpPos, sampled.yaw);

      // Collision with leader (P2)
      if (this.p2.alive && Math.abs(dm.stepFloat - this.p2.step) < 0.75) {
        const knock = dm.isBoss ? 4 : 2;
        const dmg = dm.isBoss ? 2 : 1;
        this.p2.shieldHp = Math.max(0, this.p2.shieldHp - dmg);
        this.p2.step = Math.max(this.p1.alive ? this.p1.step + 1 : 0, this.p2.step - knock);
        this.p2.stunTimer = Math.max(this.p2.stunTimer, 0.55);
        this.p2.combo = 0;
        const kn = this.stairs.getNode(this.p2.step)!;
        this.p2.character.startStepTo(new THREE.Vector3(kn.x, kn.y, kn.z), kn.yaw, 0.18);
        this.p2.character.triggerHit();
        this.sound.playStumble();
        this.addCameraShake('p2', 0.55);
        this.particles?.spawnBurst(this.tmpPos.clone().add(new THREE.Vector3(0, 1, 0)), '#f43f5e', 16, 5.2, 1.0);

        if (!dm.isBoss) {
          this.scene.remove(dm.root);
          this.descenders.splice(i, 1);
        } else {
          dm.stepFloat += 6; // Boss rebounds upward slightly after slam
        }

        if (this.p2.shieldHp <= 0) {
          if (this.tutorial && this.tutorial.stepIndex < 4) {
            this.p2.shieldHp = this.p2.maxShieldHp;
            this.showBanner('훈련 보호막 작동! 방어력이 복구되었습니다. 다시 요격해 보세요!', 'warn', 2.2);
          } else {
            this.triggerFallAndFinish(this.p2, 'p1', '선두(P2)가 상단 하강 몹의 공격으로 계단 밖으로 추락했습니다!');
            return;
          }
        } else {
          this.showBanner(`상단 몹 충돌! 넉백 (-${knock}칸) · 남은 방어력 ${this.p2.shieldHp}`, 'danger', 2.0);
        }
        continue;
      }

      // Remove if passed far below P1
      if (dm.stepFloat < Math.min(this.p1.step, this.p2.step) - 10) {
        this.scene.remove(dm.root);
        this.descenders.splice(i, 1);
      }
    }

    // 4. Update Ranged Projectiles (with finite range & line-of-sight turn deviation misses!)
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const proj = this.projectiles[i];
      proj.life -= dt;
      const stepDelta = proj.speed * dt;
      proj.stepFloat += stepDelta;
      proj.traveledSteps += stepDelta;

      // Count stair turns crossed — projectiles cannot magically home around endless zigzags!
      const curIdx = Math.floor(proj.stepFloat);
      while (proj.lastCheckedIndex < curIdx) {
        proj.lastCheckedIndex += 1;
        const crossed = this.stairs.getNode(proj.lastCheckedIndex);
        if (crossed?.requiresTurn) {
          proj.turnsCrossed += 1;
          if (!proj.missedOffPath && proj.turnsCrossed > proj.maxTurnsAllowed) {
            proj.markMissed(crossed.turnDir === 1 ? -1 : 1);
          }
        }
      }

      const sampled = this.stairs.samplePath(proj.stepFloat, this.tmpPos);
      proj.updateVisual(dt, this.tmpPos, sampled.yaw);

      let consumed = false;
      if (!proj.missedOffPath) {
        for (let j = this.descenders.length - 1; j >= 0; j--) {
          const dm = this.descenders[j];
          if (proj.hitIds.has(dm)) continue;
          // Lobbed sling stone arches overhead in early mid-flight if mob is right under apex
          const progress = proj.traveledSteps / Math.max(1, proj.maxRangeSteps);
          const inApexFlyover = proj.type === 'sling' && progress > 0.22 && progress < 0.45 && dm.stepFloat - proj.startStep < 3.0;
          if (!inApexFlyover && Math.abs(proj.stepFloat - dm.stepFloat) <= proj.radius) {
            proj.hitIds.add(dm);
            const isPiercing = proj.type === 'piercing';
            const res = dm.takeDamage(proj.damage, isPiercing);
            if (isPiercing) {
              dm.stepFloat = Math.min(this.stage.targetSteps, dm.stepFloat + 2.2);
            }

            this.sound.playMobHit(res.killed);
            this.particles?.spawnBurst(
              this.tmpPos.clone().add(new THREE.Vector3(0, 1.1, 0)),
              res.brokeShield ? '#38bdf8' : res.killed ? '#facc15' : '#fb7185',
              res.killed ? 18 : 9,
              res.killed ? 6.0 : 3.8,
              res.killed ? 1.0 : 0.7
            );

            if (res.brokeShield) {
              this.showBanner('보스 방어막 파괴!', 'success', 1.8);
            }
            if (res.killed) {
              this.kills += 1;
              this.scene.remove(dm.root);
              this.descenders.splice(j, 1);
              this.onTutorialKill(proj.owner);
              if (dm.isBoss) {
                this.showBanner('천공 수호자 격파! (+대량 보너스)', 'success', 2.4);
                this.kills += 4;
              }
            }

            if (!isPiercing) {
              consumed = true;
              break;
            }
          }
        }
      }

      const outOfRange = proj.traveledSteps >= proj.maxRangeSteps;
      if (outOfRange && !consumed && !proj.missedOffPath) {
        // Show crisp stone-drop dust or arrow fade burst at max range so player feels true weapon range
        this.particles?.spawnBurst(
          proj.mesh.position.clone(),
          proj.type === 'piercing' ? '#7dd3fc' : '#a8a29e',
          5,
          2.2,
          0.45,
          proj.type === 'piercing' ? 1.0 : 8.0
        );
      }

      if (consumed || outOfRange || proj.life <= 0 || proj.stepFloat > this.stage.targetSteps + 4) {
        this.scene.remove(proj.mesh);
        this.projectiles.splice(i, 1);
      }
    }

    // 5. Update Rolling Boulders
    for (let i = this.boulders.length - 1; i >= 0; i--) {
      const b = this.boulders[i];
      b.life -= dt;
      b.stepFloat -= b.speed * dt;
      const sampled = this.stairs.samplePath(b.stepFloat, this.tmpPos);
      b.updateVisual(dt, this.tmpPos, sampled.yaw);

      // Hit Chaser Mobs
      for (const mob of this.chasers) {
        if (!b.hitTargets.has(mob) && Math.abs(b.stepFloat - mob.stepFloat) < 1.25) {
          b.hitTargets.add(mob);
          mob.applyKnockback(b.knockbackSteps, 1.35);
          this.sound.playBoulder();
          this.particles?.spawnBurst(this.tmpPos.clone().add(new THREE.Vector3(0, 0.7, 0)), '#f97316', 14, 5.5, 1.0);
        }
      }

      // Hit Opponent Player
      const targetPlayer = b.owner === 'p2' ? this.p1 : this.p2;
      if (
        targetPlayer &&
        targetPlayer.alive &&
        !b.hitTargets.has(targetPlayer) &&
        Math.abs(b.stepFloat - targetPlayer.step) < 1.0
      ) {
        b.hitTargets.add(targetPlayer);
        const knock = Math.max(2, Math.round(b.knockbackSteps * 0.55));
        targetPlayer.step = Math.max(0, targetPlayer.step - knock);
        targetPlayer.stunTimer = Math.max(targetPlayer.stunTimer, 0.75);
        targetPlayer.combo = 0;
        const kn = this.stairs.getNode(targetPlayer.step)!;
        targetPlayer.character.startStepTo(new THREE.Vector3(kn.x, kn.y, kn.z), kn.yaw, 0.22);
        targetPlayer.character.triggerHit();
        this.sound.playBoulder();
        this.addCameraShake(targetPlayer.role, 0.5);
        this.particles?.spawnBurst(this.tmpPos.clone().add(new THREE.Vector3(0, 0.8, 0)), '#fb923c', 16, 5.2, 0.9);
        if (!targetPlayer.isAI) {
          this.showBanner(`굴러가는 바위 피격! (-${knock}칸 넉백)`, 'danger', 1.8);
        }
      }

      if (b.life <= 0 || b.stepFloat < MIN_STAIR_INDEX) {
        this.scene.remove(b.mesh);
        this.boulders.splice(i, 1);
      }
    }

    // 6. Update Traps, Pickups, Stairs, Sky, Particles
    for (let i = this.traps.length - 1; i >= 0; i--) {
      this.traps[i].update(dt);
      if (this.traps[i].life <= 0) {
        this.scene.remove(this.traps[i].mesh);
        this.traps.splice(i, 1);
      }
    }
    for (const pk of this.pickups) {
      if (!pk.collected) pk.update(dt);
    }

    this.stairs.update(dt, Math.max(this.p1.step, this.p2.step));
    this.particles?.update(dt);

    const primaryPlayer = this.getCameraTargetPlayer() ?? this.p2;
    this.sky.update(dt, primaryPlayer.character.worldPos);

    // 7. Update Tutorial safety guards & Low-Angle 3rd-Person Cameras
    this.updateTutorialSafety(dt);
    this.updateCameras(dt);

    // 8. Check Win / Lose conditions
    this.checkWinConditions();

    // 9. Throttled HUD & Online State broadcast (~20Hz)
    this.hudEmitAccum += dt;
    if (this.hudEmitAccum >= 0.05) {
      this.hudEmitAccum = 0;
      this.emitHud();
      if (this.onlineCtx?.isHost && this.running) {
        this.callbacks.onNetStateEmit?.(this.buildNetSnapshot());
      }
    }
  }

  private updateAI(ai: PlayerRuntime, dt: number): void {
    if (!this.stage || !this.stairs) return;

    // 1. AI movement rhythm
    if (ai.stunTimer <= 0 && ai.stepCooldown <= 0) {
      let spd = this.stage.aiBaseSpeed;
      if (ai.slowTimer > 0) spd *= ai.slowFactor;
      if (ai.smokeTimer > 0) spd *= 0.48;

      // Subtle dramatic pacing so chases stay exciting
      if (ai.role === 'p1' && this.p2) {
        const gap = this.p2.step - ai.step;
        if (gap > 16) spd *= 1.14;
        else if (gap < 4) spd *= 0.92;
      }

      ai.aiMoveAccum += spd * dt;
      if (ai.aiMoveAccum >= 1) {
        ai.aiMoveAccum -= 1;
        const nextNode = this.stairs.getNode(ai.step + 1);
        if (nextNode) {
          const correct: 'straight' | 'turn' = nextNode.requiresTurn ? 'turn' : 'straight';
          const wrong: 'straight' | 'turn' = correct === 'turn' ? 'straight' : 'turn';
          const mistakeProb = this.stage.aiMistakeChance * (ai.smokeTimer > 0 ? 3.5 : 1);
          const pick = Math.random() < mistakeProb ? wrong : correct;
          this.executeStep(ai, pick);
        }
      }
    }

    // 2. AI combat (only P2 leader AI intercepts top descenders; P1 chaser AI never shoots from behind P2!)
    ai.aiAttackCd -= dt;
    if (ai.role === 'p2' && !this.tutorial && ai.aiAttackCd <= 0 && this.descenders.length > 0) {
      const threat = this.descenders.find((d) => d.stepFloat > ai.step && d.stepFloat - ai.step < 14);
      if (threat) {
        ai.weapon = this.descenders.length >= 2 || threat.shield > 0 ? 'piercing' : 'sling';
        this.fireWeapon(ai);
        ai.aiAttackCd = 0.65;
      }
    }

    // 3. AI sabotage item use (especially P2 AI defending against P1 human!)
    ai.aiItemCd -= dt;
    if (ai.aiItemCd <= 0 && ai.items.some((it) => it !== null)) {
      const chaserClose =
        (ai.role === 'p2' && this.p1 && ai.step - this.p1.step < 12) ||
        this.chasers.some((c) => ai.step - c.stepFloat < 12);
      if (chaserClose) {
        this.useSabotageItem(ai);
        ai.aiItemCd = 3.2;
      }
    }
  }

  private triggerFallAndFinish(
    fallenPlayer: PlayerRuntime,
    winner: PlayerRole,
    reason: string
  ): void {
    if (this.pendingFinish || !this.running) return;
    fallenPlayer.alive = false;
    const side: -1 | 1 = fallenPlayer.role === 'p2' ? 1 : -1;
    fallenPlayer.character.startFall(side);
    this.sound.playFall();
    this.addCameraShake('p1', 0.7);
    this.addCameraShake('p2', 0.7);
    this.particles?.spawnBurst(
      fallenPlayer.character.worldPos.clone().add(new THREE.Vector3(0, 1.0, 0)),
      '#ef4444',
      24,
      6.4,
      1.05
    );
    this.showBanner(`💥 ${fallenPlayer.role === 'p2' ? '선두(P2)' : '추격자(P1)'} 구름 아래로 추락!`, 'danger', 1.4);
    this.pendingFinish = {
      winner,
      reason,
      fallenRole: fallenPlayer.role,
      timer: 1.25,
    };
    this.emitHud();
    if (this.onlineCtx?.isHost) {
      this.callbacks.onNetStateEmit?.(this.buildNetSnapshot());
    }
  }

  private checkWinConditions(): void {
    if (!this.running || this.pendingFinish || !this.stage || !this.p1 || !this.p2) return;

    // Tutorial-specific safe win checks (prevent early defeat during training, NEVER deadlock at summit!)
    if (this.tutorial) {
      if (this.tutorial.role === 'p2') {
        if (this.p2.step >= this.stage.targetSteps) {
          this.finishMatch('p2', '선두(P2) 튜토리얼 완료! 천공 계단 정상에 도달했습니다!');
          return;
        }
        if (this.tutorial.stepIndex < 4) return;
      } else {
        // Chaser (P1) tutorial: reaching summit OR catching P2 always completes cleanly
        if (this.p1.step >= this.stage.targetSteps) {
          this.finishMatch('p1', '추격자(P1) 튜토리얼 완료! 정상까지 완벽하게 등반했습니다!');
          return;
        }
        if (this.p1.alive && this.p1.step >= this.p2.step && (this.tutorial.stepIndex >= 4 || this.p1.step >= this.stage.targetSteps - 8)) {
          this.triggerFallAndFinish(this.p2, 'p1', '추격자(P1) 튜토리얼 완료! 선두(P2)를 따라잡아 추락시켰습니다!');
          return;
        }
        if (this.tutorial.stepIndex < 4) return;
      }
    }

    // 1. P2 reaches Summit -> P2 Wins!
    if (this.p2.step >= this.stage.targetSteps) {
      this.finishMatch('p2', '선두(P2)가 천공 계단 정상에 먼저 도달했습니다!');
      return;
    }

    // 2. P1 catches up to P2 -> P2 gets knocked off the stairs & falls into the clouds!
    if (this.p1.alive && this.p1.step >= this.p2.step) {
      this.triggerFallAndFinish(this.p2, 'p1', '추격자(P1)에게 잡혀 계단 밖으로 추락했습니다!');
      return;
    }

    // 3. Bottom Chaser Mob catches P1 or P2 -> dramatic fall into the clouds!
    for (const mob of this.chasers) {
      if (this.p1.alive && mob.stepFloat >= this.p1.step - 0.35) {
        if (this.mode === 'campaign_p1') {
          this.triggerFallAndFinish(this.p1, 'p2', '하단 추격 몹에게 붙잡혀 구름 아래로 추락했습니다!');
          return;
        } else if (this.mode === 'versus_2p' || this.mode === 'online_p2p') {
          this.triggerFallAndFinish(this.p1, 'p2', 'P1이 하단 추격 몹에게 잡혀 추락! P2 승리!');
          return;
        } else {
          // In campaign_p2, AI chaser P1 tumbles dramatically off the stairs while bottom mob continues!
          this.p1.alive = false;
          this.p1.character.startFall(-1);
          this.sound.playFall();
          this.particles?.spawnBurst(this.p1.character.worldPos.clone().add(new THREE.Vector3(0, 1, 0)), '#ef4444', 20, 5.8, 1.0);
          this.showBanner('AI 추격자 추락! 이제 하단 추격 몹이 직접 당신을 쫓습니다!', 'warn', 2.6);
        }
      }

      // Bottom Chaser Mob catches P2 directly
      if (this.p2.alive && mob.stepFloat >= this.p2.step - 0.35) {
        this.triggerFallAndFinish(this.p2, 'p1', '하단 추격 몹에게 붙잡혀 구름 아래로 추락했습니다!');
        return;
      }
    }
  }

  private finishMatch(winner: PlayerRole, reason: string): void {
    if (!this.running || !this.stage || !this.p1 || !this.p2) return;
    this.running = false;
    this.paused = false;

    const userRole: PlayerRole =
      this.mode === 'online_p2p' && this.onlineCtx
        ? this.onlineCtx.localRole
        : this.mode === 'campaign_p1'
          ? 'p1'
          : 'p2';
    const won = this.mode === 'versus_2p' ? true : winner === userRole;

    if (won) this.sound.playVictory();
    else this.sound.playDefeat();

    // Calculate reward breakdown (clear reward + remaining distance + kills + time)
    const { rewards, targetSteps } = this.stage;
    const progressRatio = Math.min(1, Math.max(this.p1.step, this.p2.step) / targetSteps);
    const gapSteps = Math.max(0, this.p2.step - Math.max(this.p1.alive ? this.p1.step : 0, Math.round(this.chasers[0]?.stepFloat ?? 0)));

    let goldEarned = 0;
    let stonesEarned = 0;
    let distanceBonusGold = 0;
    let killBonusGold = 0;
    let timeBonusGold = 0;
    let rewardsByRole: MatchSummary['rewardsByRole'];

    if (won && this.mode !== 'versus_2p' && this.mode !== 'online_p2p') {
      distanceBonusGold = winner === 'p2' ? gapSteps * 8 : Math.max(0, targetSteps - this.p2.step) * 5;
      killBonusGold = this.kills * rewards.perKillGold;
      timeBonusGold = this.elapsedSec <= rewards.parTimeSec ? Math.round((rewards.parTimeSec - this.elapsedSec) * 4) : 0;
      goldEarned = rewards.baseGold + distanceBonusGold + killBonusGold + timeBonusGold;
      stonesEarned = rewards.baseStone + Math.floor(this.kills / 3);
    } else if (this.mode === 'online_p2p') {
      // 참가자가 자기 역할의 보상을 저장하도록 두 역할의 보상을 함께 보낸다.
      rewardsByRole = onlineMatchRewards(rewards, winner, this.kills);
      ({ goldEarned, stonesEarned, killBonusGold } = rewardsByRole[userRole]);
    } else if (this.mode === 'versus_2p') {
      goldEarned = Math.round(rewards.baseGold * 0.6);
      stonesEarned = Math.max(1, Math.floor(rewards.baseStone * 0.5));
    } else {
      // Consolation reward on defeat so upgrade loop always progresses
      killBonusGold = this.kills * Math.round(rewards.perKillGold * 0.5);
      goldEarned = Math.round(rewards.baseGold * 0.3 * progressRatio) + killBonusGold;
      stonesEarned = progressRatio >= 0.45 ? 1 : 0;
    }

    const activePlayer = userRole === 'p1' ? this.p1 : this.p2;
    const summary: MatchSummary = {
      won,
      winner,
      reason,
      stageId: this.stage.id,
      mode: this.mode,
      elapsedSec: Number(this.elapsedSec.toFixed(2)),
      leaderStep: this.p2.step,
      chaserStep: this.p1.step,
      targetSteps,
      kills: this.kills,
      maxCombo: activePlayer.maxCombo,
      goldEarned,
      stonesEarned,
      distanceBonusGold,
      killBonusGold,
      timeBonusGold,
      newlyUnlockedStage: null,
      ...(rewardsByRole ? { rewardsByRole } : {}),
    };

    this.emitHud();
    this.callbacks.onMatchEnd(summary);
  }

  // ==================== Low-Angle 3rd-Person Camera ====================

  private computeLowAngleCamera(
    player: PlayerRuntime,
    outPos: THREE.Vector3,
    outLook: THREE.Vector3
  ): void {
    if (!this.stairs) return;
    // Sample path slightly ahead so camera smoothly averages zigzags without jitter
    this.stairs.samplePath(player.step + 6.5, this.tmpPos2);
    this.stairs.samplePath(player.step, this.tmpPos);
    const horizYaw = Math.atan2(this.tmpPos2.x - this.tmpPos.x, this.tmpPos.z - this.tmpPos2.z);
    if (this.mode !== 'versus_2p') this.stairs.setViewStep(player.step);

    // Dramatic vertigo camera when player is tumbling off the stairs into the clouds!
    if (player.character.isFalling()) {
      const stairNode = this.stairs.getNode(player.step);
      const ax = stairNode ? stairNode.x : this.tmpPos.x;
      const ay = stairNode ? stairNode.y : this.tmpPos.y;
      const az = stairNode ? stairNode.z : this.tmpPos.z;
      outPos.set(
        ax - Math.sin(horizYaw) * 6.5,
        ay + 3.6,
        az + Math.cos(horizYaw) * 6.5
      );
      outLook.copy(player.character.worldPos);
      return;
    }

    // If this is the winner watching the defeated opponent fall right in front (e.g. P1 catching P2)
    if (this.pendingFinish && this.pendingFinish.fallenRole !== player.role) {
      const fallen = this.pendingFinish.fallenRole === 'p1' ? this.p1 : this.p2;
      if (fallen && fallen.character.isFalling()) {
        outPos.set(
          player.character.worldPos.x - Math.sin(horizYaw) * 6.2,
          player.character.worldPos.y + 2.8,
          player.character.worldPos.z + Math.cos(horizYaw) * 6.2
        );
        outLook.copy(fallen.character.worldPos);
        return;
      }
    }

    // Leave room below the feet for touch controls and above the next turns for targets.
    const portrait = this.camPrimary.aspect < 1;
    const distance = portrait ? 7.1 : 6.25;
    const anchor = player.character.worldPos;
    outPos.set(
      anchor.x - Math.sin(horizYaw) * distance,
      anchor.y + 2.35,
      anchor.z + Math.cos(horizYaw) * distance
    );
    outLook.set(
      THREE.MathUtils.lerp(anchor.x, this.tmpPos2.x, 0.72),
      anchor.y + (portrait ? 1.32 : 2.12),
      THREE.MathUtils.lerp(anchor.z, this.tmpPos2.z, 0.72)
    );
  }

  private snapCameras(): void {
    if (!this.p1 || !this.p2) return;
    if (this.mode === 'versus_2p') {
      this.computeLowAngleCamera(this.p1, this.cam1Pos, this.cam1Look);
      this.computeLowAngleCamera(this.p2, this.cam2Pos, this.cam2Look);
    } else {
      const target = this.getCameraTargetPlayer() ?? this.p2;
      this.computeLowAngleCamera(target, this.cam1Pos, this.cam1Look);
    }
    this.camPrimary.position.copy(this.cam1Pos);
    this.camPrimary.lookAt(this.cam1Look);
    this.camSecondary.position.copy(this.cam2Pos);
    this.camSecondary.lookAt(this.cam2Look);
  }

  private updateCameras(dt: number): void {
    if (!this.p1 || !this.p2) return;
    const smooth = 1 - Math.exp(-dt * 7.5);
    const { desiredPos, desiredLook } = this;

    if (this.mode === 'versus_2p') {
      this.computeLowAngleCamera(this.p1, desiredPos, desiredLook);
      this.cam1Pos.lerp(desiredPos, smooth);
      this.cam1Look.lerp(desiredLook, smooth);
      this.applyShakeAndSet(this.camPrimary, this.cam1Pos, this.cam1Look, this.shake1);

      this.computeLowAngleCamera(this.p2, desiredPos, desiredLook);
      this.cam2Pos.lerp(desiredPos, smooth);
      this.cam2Look.lerp(desiredLook, smooth);
      this.applyShakeAndSet(this.camSecondary, this.cam2Pos, this.cam2Look, this.shake2);
    } else {
      const target = this.getCameraTargetPlayer() ?? this.p2;
      this.computeLowAngleCamera(target, desiredPos, desiredLook);
      this.cam1Pos.lerp(desiredPos, smooth);
      this.cam1Look.lerp(desiredLook, smooth);
      this.applyShakeAndSet(this.camPrimary, this.cam1Pos, this.cam1Look, this.shake1);
    }

    this.shake1 = Math.max(0, this.shake1 - dt * 1.8);
    this.shake2 = Math.max(0, this.shake2 - dt * 1.8);
  }

  private applyShakeAndSet(
    cam: THREE.PerspectiveCamera,
    pos: THREE.Vector3,
    look: THREE.Vector3,
    shake: number
  ): void {
    if (shake > 0.005 && !this.reducedMotion.matches) {
      cam.position.set(
        pos.x + (Math.random() - 0.5) * shake * 0.55,
        pos.y + (Math.random() - 0.5) * shake * 0.55,
        pos.z + (Math.random() - 0.5) * shake * 0.55
      );
    } else {
      cam.position.copy(pos);
    }
    cam.lookAt(look);
  }

  private renderScene(): void {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;

    if (!this.showcaseMode && this.mode === 'versus_2p') {
      const halfW = Math.floor(w / 2);
      this.renderer.setScissorTest(true);

      // The players can be on opposite sides of an arch. Cull separately for each view.
      if (this.p1) this.stairs?.setViewStep(this.p1.step);
      this.renderer.setViewport(0, 0, halfW, h);
      this.renderer.setScissor(0, 0, halfW, h);
      this.renderer.render(this.scene, this.camPrimary);

      if (this.p2) this.stairs?.setViewStep(this.p2.step);
      this.renderer.setViewport(halfW, 0, w - halfW, h);
      this.renderer.setScissor(halfW, 0, w - halfW, h);
      this.renderer.render(this.scene, this.camSecondary);

      this.renderer.setScissorTest(false);
    } else {
      this.renderer.setScissorTest(false);
      this.renderer.setViewport(0, 0, w, h);
      this.renderer.render(this.scene, this.camPrimary);
    }
  }

  private emitHud(): void {
    if (!this.stage || !this.stats || !this.p1 || !this.p2 || !this.stairs) return;

    const next1 = this.stairs.getNode(this.p1.step + 1);
    const next2 = this.stairs.getNode(this.p2.step + 1);
    const boss = this.descenders.find((d) => d.isBoss) ?? null;

    const snap: HudSnapshot = {
      stage: this.stage,
      mode: this.mode,
      paused: this.paused,
      elapsedSec: this.elapsedSec,
      p1Step: this.p1.step,
      p2Step: this.p2.step,
      p1Alive: this.p1.alive,
      p1Combo: this.p1.combo,
      p2Combo: this.p2.combo,
      p1Stunned: this.p1.stunTimer > 0,
      p2Stunned: this.p2.stunTimer > 0,
      p1Slowed: this.p1.slowTimer > 0,
      p2Slowed: this.p2.slowTimer > 0,
      p1Smoked: this.p1.smokeTimer > 0,
      p2Smoked: this.p2.smokeTimer > 0,
      p1Weapon: this.p1.weapon,
      p2Weapon: this.p2.weapon,
      p1SlingCdRatio: Math.min(1, this.p1.slingCd / Math.max(0.01, this.stats.slingCooldown)),
      p1PiercingCdRatio: Math.min(1, this.p1.piercingCd / Math.max(0.01, this.stats.piercingCooldown)),
      p2SlingCdRatio: Math.min(1, this.p2.slingCd / Math.max(0.01, this.stats.slingCooldown)),
      p2PiercingCdRatio: Math.min(1, this.p2.piercingCd / Math.max(0.01, this.stats.piercingCooldown)),
      p1Items: [...this.p1.items],
      p2Items: [...this.p2.items],
      p1ItemCdRatio: Math.min(1, this.p1.itemUseCd / Math.max(0.01, 1.1 * this.stats.sabotageCooldownMult)),
      p2ItemCdRatio: Math.min(1, this.p2.itemUseCd / Math.max(0.01, 1.1 * this.stats.sabotageCooldownMult)),
      p2ShieldHp: this.p2.shieldHp,
      p2MaxShieldHp: this.p2.maxShieldHp,
      kills: this.kills,
      chaserSteps: this.chasers.map((c) => Math.round(c.stepFloat)),
      chaserEnraged: this.enrageTimer > 0,
      descenderSteps: this.descenders.map((d) => ({
        step: Math.round(d.stepFloat),
        isBoss: d.isBoss,
        hp: d.hp,
        maxHp: d.maxHp,
        shield: d.shield,
      })),
      trapSteps: this.traps.map((t) => ({ step: t.stepIndex, type: 'ice_trap' })),
      boulderSteps: this.boulders.map((b) => Math.round(b.stepFloat)),
      bannerText: this.bannerText,
      bannerTone: this.bannerTone,
      nextTurnHintP1: next1?.requiresTurn ? 'turn' : 'straight',
      nextTurnHintP2: next2?.requiresTurn ? 'turn' : 'straight',
      activeBoss: boss
        ? {
            name: boss.name,
            hp: boss.hp,
            maxHp: boss.maxHp,
            shield: boss.shield,
            maxShield: boss.maxShield,
            charging: boss.chargeTelegraph > 0 || boss.chargeBurst > 0,
          }
        : null,
      tutorial: this.buildTutorialHud(),
      // Both competitive modes retain their one-step cue for each player.
      route: this.mode === 'campaign_p1' || this.mode === 'campaign_p2'
        ? this.stairs.preview(this.getCameraTargetPlayer()?.step ?? 0)
        : undefined,
      onlineInfo: this.onlineCtx
        ? {
            localRole: this.onlineCtx.localRole,
            opponentName: this.onlineCtx.opponentName,
            isHost: this.onlineCtx.isHost,
            pingMs: this.onlinePingMs,
          }
        : null,
    };

    this.callbacks.onHudUpdate(snap);
  }

  private clearScene(): void {
    this.stairs?.dispose();
    this.sky?.dispose();
    this.particles?.dispose();

    while (this.scene.children.length > 0) {
      this.scene.remove(this.scene.children[0]);
    }

    this.stairs = null;
    this.sky = null;
    this.particles = null;
    this.p1 = null;
    this.p2 = null;
    this.chasers = [];
    this.descenders = [];
    this.projectiles = [];
    this.boulders = [];
    this.traps = [];
    this.pickups = [];
    this.onlineCtx = null;
    this.onlinePingMs = null;
    this.guestChasers.clear();
    this.guestDescenders.clear();
    this.guestProjectiles.clear();
    this.guestBoulders.clear();
    this.guestTraps.clear();
    this.guestPickups.clear();
    this.lastGuestSnapshot = null;
    this.tutorial = null;
    this.pendingFinish = null;
    this.bannerText = null;
    this.bannerTimer = 0;
  }

  // ==================== Interactive Per-Mode Tutorial (Stage 0) ====================

  private initTutorial(role: PlayerRole): void {
    this.tutorial = {
      role,
      stepIndex: 0,
      stepsClimbed: 0,
      missedStep: false,
      turnsDone: 0,
      killsInStep: 0,
      switchedWeapon: false,
      itemsUsedInStep: 0,
      justCompletedBanner: null,
      justCompletedTimer: 0,
    };
  }

  private spawnTrainingDescender(offsetAbovePlayer: number, speed = 0.65): boolean {
    if (!this.stage || !this.p1 || !this.p2 || !this.tutorial) return false;
    const pl = this.tutorial.role === 'p1' ? this.p1 : this.p2;
    const maxAllowedStep = this.stage.targetSteps - 1;
    // Never spawn a training target below or right on top of the player (which makes it unhittable!)
    if (pl.step >= maxAllowedStep - 2) {
      return false;
    }
    const spawnStep = Math.min(maxAllowedStep, Math.max(pl.step + 4, pl.step + offsetAbovePlayer));
    const dm = new DescenderMob(spawnStep, speed, 1, false, 0);
    this.scene.add(dm.root);
    this.descenders.push(dm);
    return true;
  }

  private advanceTutorialStep(completedLabel: string): void {
    if (!this.tutorial || !this.p1 || !this.p2 || !this.stairs) return;
    const t = this.tutorial;
    t.stepIndex += 1;
    t.stepsClimbed = 0;
    t.missedStep = false;
    t.turnsDone = 0;
    t.killsInStep = 0;
    t.switchedWeapon = false;
    t.itemsUsedInStep = 0;
    t.justCompletedBanner = `✅ ${completedLabel}`;
    t.justCompletedTimer = 2.4;

    this.sound.playUpgrade();

    const pl = t.role === 'p1' ? this.p1 : this.p2;

    if (t.role === 'p2') {
      // Leader (P2) tutorial step setups
      if (t.stepIndex === 1) {
        pl.weapon = 'sling';
        this.spawnTrainingDescender(7, 0.55);
      } else if (t.stepIndex === 2) {
        pl.weapon = 'sling';
        this.spawnTrainingDescender(7, 0.52);
        this.spawnTrainingDescender(10, 0.52);
      } else if (t.stepIndex === 3) {
        // Give Boulder (& Ice Trap if 2+ slots) and bring chaser close for dramatic impact
        pl.items[0] = 'boulder';
        if (pl.items.length > 1) pl.items[1] = 'ice_trap';
        pl.itemUseCd = 0;
        const closeStep = Math.max(0, pl.step - 6);
        this.p1.step = closeStep;
        const cn = this.stairs.getNode(closeStep);
        if (cn) this.p1.character.placeImmediately(new THREE.Vector3(cn.x, cn.y, cn.z), cn.yaw);
        if (this.chasers[0]) this.chasers[0].stepFloat = Math.max(-6, pl.step - 9);
      } else if (t.stepIndex === 4) {
        // Final sprint to summit!
        pl.items[0] = 'ice_trap';
        if (pl.items.length > 1) pl.items[1] = 'smoke_bomb';
        this.spawnTrainingDescender(11, 0.85);
        this.showBanner(`🏁 마지막 미션! 천공 신전 정상(${this.stage?.targetSteps ?? 72}계단)에 먼저 도달하세요!`, 'success', 2.8);
      }
    } else {
      // Chaser (P1) tutorial step setups
      if (t.stepIndex === 1) {
        pl.items[0] = 'boulder';
        pl.itemUseCd = 0;
        if (this.chasers[0]) this.chasers[0].stepFloat = pl.step - 4.5;
      } else if (t.stepIndex === 2) {
        pl.items[0] = 'ice_trap';
        pl.itemUseCd = 0;
        if (this.chasers[0]) this.chasers[0].stepFloat = pl.step - 5.5;
      } else if (t.stepIndex === 3) {
        pl.weapon = 'sling';
        this.spawnTrainingDescender(8, 0.52);
      } else if (t.stepIndex === 4) {
        // Bring P2 AI within fair chase range (~9 steps ahead) for final catch-up sprint!
        const p2Target = Math.min((this.stage?.targetSteps ?? 42) - 8, pl.step + 9);
        this.p2.step = p2Target;
        const n2 = this.stairs.getNode(p2Target);
        if (n2) this.p2.character.placeImmediately(new THREE.Vector3(n2.x, n2.y, n2.z), n2.yaw);
        pl.items[0] = 'boulder';
        this.showBanner('🔥 마지막 미션! 앞선 선두(P2)를 따라잡아 제압하세요!', 'success', 2.8);
      }
    }

    this.emitHud();
  }

  private onTutorialStep(player: PlayerRuntime, action: 'straight' | 'turn'): void {
    if (!this.tutorial || player.role !== this.tutorial.role) return;
    const t = this.tutorial;
    t.missedStep = false;
    if (t.stepIndex === 0) {
      t.stepsClimbed += 1;
      if (action === 'turn') t.turnsDone += 1;
      if (t.stepsClimbed >= 6) {
        this.advanceTutorialStep('STEP 1 등반 & 방향 전환 완료!');
      }
    }
  }

  private onTutorialWeaponSwitch(player: PlayerRuntime): void {
    if (!this.tutorial || player.role !== this.tutorial.role) return;
    const t = this.tutorial;
    if (player.weapon === 'piercing') {
      t.switchedWeapon = true;
    }
  }

  private onTutorialKill(owner: PlayerRole): void {
    if (!this.tutorial || owner !== this.tutorial.role) return;
    const t = this.tutorial;
    if (t.role === 'p2') {
      if (t.stepIndex === 1) {
        t.killsInStep += 1;
        if (t.killsInStep >= 1) {
          this.advanceTutorialStep('STEP 2 원거리 돌팔매 요격 완료!');
        }
      } else if (t.stepIndex === 2) {
        t.killsInStep += 1;
        if (t.switchedWeapon && t.killsInStep >= 1) {
          this.advanceTutorialStep('STEP 3 관통 화살 전환·요격 완료!');
        }
      }
    } else {
      if (t.stepIndex === 3) {
        t.killsInStep += 1;
        if (t.killsInStep >= 1) {
          this.advanceTutorialStep('STEP 4 전방 상단 몹 요격 완료!');
        }
      }
    }
  }

  private onTutorialItemUsed(player: PlayerRuntime): void {
    if (!this.tutorial || player.role !== this.tutorial.role) return;
    const t = this.tutorial;
    if (t.role === 'p2' && t.stepIndex === 3) {
      t.itemsUsedInStep += 1;
      this.advanceTutorialStep('STEP 4 방해 아이템 견제 완료!');
    } else if (t.role === 'p1' && t.stepIndex === 1) {
      t.itemsUsedInStep += 1;
      this.advanceTutorialStep('STEP 2 바위 투척으로 하단 몹 저지 완료!');
    } else if (t.role === 'p1' && t.stepIndex === 2) {
      t.itemsUsedInStep += 1;
      this.advanceTutorialStep('STEP 3 빙판 함정 설치 완료!');
    }
  }

  private updateTutorialSafety(dt: number): void {
    if (!this.tutorial || !this.stage || !this.p1 || !this.p2 || !this.stairs) return;
    const t = this.tutorial;

    if (t.justCompletedTimer > 0) {
      t.justCompletedTimer = Math.max(0, t.justCompletedTimer - dt);
      if (t.justCompletedTimer === 0) t.justCompletedBanner = null;
    }

    const pl = t.role === 'p1' ? this.p1 : this.p2;

    if (t.stepIndex < 4) {
      // Keep bottom chaser mob safely behind during early training steps
      for (const mob of this.chasers) {
        const minSafeGap = t.role === 'p1' && (t.stepIndex === 1 || t.stepIndex === 2) ? 4.2 : 6.5;
        if (mob.stepFloat > pl.step - minSafeGap) {
          mob.stepFloat = pl.step - minSafeGap;
        }
      }

      // Keep AI opponent from ending the tutorial prematurely (never freeze player movement!)
      if (t.role === 'p2') {
        if (this.p1.step > this.p2.step - 5) {
          this.p1.step = Math.max(0, this.p2.step - 5);
        }
      } else {
        // In P1 Chaser tutorial, if P1 climbs close to the summit while still in Steps 0..3,
        // auto-advance to final Step 4 so the player can cleanly catch P2 and finish!
        if (this.p1.step >= this.stage.targetSteps - 10) {
          t.stepIndex = 4;
          const p2Hold = Math.min(this.stage.targetSteps - 2, this.p1.step + 3);
          this.p2.step = Math.max(this.p2.step, p2Hold);
          const n2 = this.stairs.getNode(this.p2.step);
          if (n2) this.p2.character.placeImmediately(new THREE.Vector3(n2.x, n2.y, n2.z), n2.yaw);
          this.showBanner('🔥 마지막 미션! 앞선 선두(P2)를 따라잡아 제압하세요!', 'success', 2.4);
          return;
        }
        // Keep P2 AI ahead of P1 during training Steps 0..3
        const desiredP2 = Math.min(this.stage.targetSteps - 4, Math.max(this.p2.step, this.p1.step + 9));
        if (this.p2.step !== desiredP2) {
          this.p2.step = desiredP2;
          const n2 = this.stairs.getNode(desiredP2);
          if (n2) this.p2.character.placeImmediately(new THREE.Vector3(n2.x, n2.y, n2.z), n2.yaw);
        }
      }

      // Clear any training descender that dropped behind the player, and respawn cleanly ahead
      const needsDescender =
        (t.role === 'p2' && (t.stepIndex === 1 || t.stepIndex === 2)) ||
        (t.role === 'p1' && t.stepIndex === 3);
      if (needsDescender) {
        const hasTargetAhead = this.descenders.some((d) => d.stepFloat > pl.step + 1);
        if (!hasTargetAhead) {
          // Remove stale targets behind the player
          for (let i = this.descenders.length - 1; i >= 0; i--) {
            if (this.descenders[i].stepFloat <= pl.step + 1) {
              this.scene.remove(this.descenders[i].root);
              this.descenders.splice(i, 1);
            }
          }
          const spawned = this.spawnTrainingDescender(7, 0.52);
          if (!spawned) {
            // Player is already near the summit; advance to final step instead of getting stuck
            this.advanceTutorialStep('훈련 구간 통과! 마지막 실전 완주!');
          } else if (t.role === 'p2' && t.stepIndex === 2) {
            this.spawnTrainingDescender(10, 0.52);
          }
        }
      }

      // Ensure player has required training item during item steps
      const hasAnyTutorialItem = pl.items.some((it) => it !== null);
      if (
        ((t.role === 'p2' && t.stepIndex === 3) || (t.role === 'p1' && (t.stepIndex === 1 || t.stepIndex === 2))) &&
        !hasAnyTutorialItem
      ) {
        pl.items[0] = t.role === 'p1' && t.stepIndex === 2 ? 'ice_trap' : 'boulder';
      }
    }
  }

  private buildTutorialHud(): TutorialHudState | null {
    if (!this.tutorial || !this.stage || !this.p1 || !this.p2) return null;
    const t = this.tutorial;

    if (t.role === 'p2') {
      const piercing = this.p2.weapon === 'piercing';
      const steps: {
        title: string;
        instruction: string;
        touchInstruction?: string;
        keyHint: string;
        touchHint?: string;
        progressText: string;
        highlight: TutorialHighlightTarget;
      }[] = [
        {
          title: '불이 켜진 쪽으로 여섯 칸 오르기',
          instruction: '같은 방향이면 오르기, 길이 꺾이면 방향 전환을 누르세요.',
          keyHint: 'D/→/Space (오르기) · A/←/Shift (방향 전환)',
          touchHint: '하단 [⬆ 오르기] · [↩ 방향 전환] 버튼 터치',
          progressText: `${Math.min(6, t.stepsClimbed)} / 6 계단`,
          highlight: 'step',
        },
        {
          title: '원거리 요격 (돌팔매)',
          instruction: '잠시 멈춰 돌팔매로 내려오는 적을 맞히세요.',
          keyHint: 'F / E / 마우스 좌클릭 (요격 발사)',
          touchHint: '하단 [🎯 요격] 버튼 터치',
          progressText: `${t.killsInStep} / 1 처치`,
          highlight: 'fire',
        },
        {
          title: '무기 전환 (관통 화살)',
          instruction: piercing
            ? '관통 화살로 앞에서 내려오는 적을 맞히세요.'
            : 'Q를 눌러 관통 화살로 바꾸세요.',
          touchInstruction: piercing
            ? '요격을 눌러 앞에서 내려오는 적을 맞히세요.'
            : '아래에서 관통 화살을 고르세요.',
          keyHint: piercing ? 'F / 좌클릭 (관통 화살 발사)' : 'Q (무기 전환)',
          touchHint: piercing ? '하단 [🎯 요격] 버튼 터치' : '하단 [⚡ 관통 화살] 버튼 터치',
          progressText: piercing ? '무기 전환 완료 · 1체 요격' : '관통 화살 전환 대기',
          highlight: piercing ? 'fire' : 'weapon',
        },
        {
          title: '방해 아이템으로 추격자 견제',
          instruction: '바위를 굴려 추격자와 뒤따르는 적을 밀어내세요.',
          keyHint: '1 / R / 마우스 우클릭 (방해 아이템 사용)',
          touchHint: '하단 [🪨 바위] 아이템 슬롯 터치',
          progressText: `${t.itemsUsedInStep} / 1 사용`,
          highlight: 'item',
        },
        {
          title: `실전 완주 — 정상(${this.stage.targetSteps}계단) 도달!`,
          instruction: '모든 기술을 익혔습니다! 추격자와 상단 몹을 뚫고 천공 신전 정상에 도달하세요.',
          keyHint: `현재 고도 ${this.p2.step} / ${this.stage.targetSteps} 계단`,
          touchHint: `현재 고도 ${this.p2.step} / ${this.stage.targetSteps} 계단`,
          progressText: `${Math.min(100, Math.round((this.p2.step / this.stage.targetSteps) * 100))}%`,
          highlight: 'step',
        },
      ];
      const cur = steps[Math.min(steps.length - 1, t.stepIndex)];
      return {
        role: 'p2',
        stepIndex: t.stepIndex,
        missedStep: t.missedStep,
        totalSteps: 5,
        ...cur,
        justCompletedBanner: t.justCompletedBanner,
      };
    }

    // Chaser (P1) tutorial steps
    const steps: {
      title: string;
      instruction: string;
      touchInstruction?: string;
      keyHint: string;
      touchHint?: string;
      progressText: string;
      highlight: TutorialHighlightTarget;
    }[] = [
      {
        title: '불이 켜진 쪽으로 여섯 칸 오르기',
        instruction: '같은 방향이면 오르기, 길이 꺾이면 방향 전환을 누르세요.',
        keyHint: 'D/→/Space (오르기) · A/←/Shift (방향 전환)',
        touchHint: '하단 [⬆ 오르기] · [↩ 방향 전환] 버튼 터치',
        progressText: `${Math.min(6, t.stepsClimbed)} / 6 계단`,
        highlight: 'step',
      },
      {
        title: '방해 아이템 ① 굴러가는 바위',
        instruction: '바위를 굴려 뒤따르는 적을 밀어내세요.',
        keyHint: '1 / R / 마우스 우클릭 (바위 투척)',
        touchHint: '하단 [🪨 바위] 아이템 슬롯 터치',
        progressText: `${t.itemsUsedInStep} / 1 사용`,
        highlight: 'item',
      },
      {
        title: '방해 아이템 ② 빙판 함정 설치',
        instruction: '빙판을 깔아 뒤따르는 적을 느리게 만드세요.',
        keyHint: '1 / R / 마우스 우클릭 (빙판 설치)',
        touchHint: '하단 [❄️ 빙판] 아이템 슬롯 터치',
        progressText: `${t.itemsUsedInStep} / 1 설치`,
        highlight: 'item',
      },
      {
        title: '전방 위협 요격 (무기 활용)',
        instruction: '추격 경로에 상단 몹이 나타났습니다! 무기 전환(Q) 또는 원거리 공격(F/클릭)으로 요격하세요.',
        touchInstruction: '요격을 눌러 앞에서 내려오는 적을 맞히세요.',
        keyHint: 'Q (무기 전환) · F / 좌클릭 (요격 발사)',
        touchHint: '하단 [⚡ 관통 화살] · [🎯 요격] 버튼 터치',
        progressText: `${t.killsInStep} / 1 처치`,
        highlight: 'fire',
      },
      {
        title: '실전 추격 — 선두(P2) 따라잡기!',
        instruction: '모든 훈련 완료! 하단 몹을 따돌리고 앞선 선두(P2)와 접촉해 추격전을 제압하세요!',
        keyHint: `선두까지 남은 거리: ${Math.max(0, this.p2.step - this.p1.step)} 계단`,
        touchHint: `선두까지 남은 거리: ${Math.max(0, this.p2.step - this.p1.step)} 계단`,
        progressText: `격차 ${Math.max(0, this.p2.step - this.p1.step)}칸`,
        highlight: 'step',
      },
    ];
    const cur = steps[Math.min(steps.length - 1, t.stepIndex)];
    return {
      role: 'p1',
      stepIndex: t.stepIndex,
      missedStep: t.missedStep,
      totalSteps: 5,
      ...cur,
      justCompletedBanner: t.justCompletedBanner,
    };
  }

  dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    this.clearScene();
    this.renderer.dispose();
  }
}
