export type GameMode = 'campaign_p2' | 'campaign_p1' | 'versus_2p' | 'online_p2p';

export type PlayerRole = 'p1' | 'p2';

export interface LobbyRoomAd {
  roomId: string;
  hostPeerId: string;
  hostName: string;
  stageId: number;
  hostRole: PlayerRole;
  status: 'waiting' | 'full';
  createdAt: number;
}

export interface OnlineMatchContext {
  isHost: boolean;
  localRole: PlayerRole;
  stageId: number;
  opponentName: string;
  roomId: string;
}

export type RemoteActionPayload =
  | { kind: 'step'; action: 'straight' | 'turn' }
  | { kind: 'attack' }
  | { kind: 'switch_weapon' }
  | { kind: 'use_item'; slot?: number };

export interface NetEntityState {
  id: number;
  step: number;
  enraged?: boolean;
  stunned?: boolean;
  slowed?: boolean;
  isBoss?: boolean;
  hp?: number;
  maxHp?: number;
  shield?: number;
  maxShield?: number;
  charging?: boolean;
  weaponType?: WeaponType;
  itemType?: ItemType;
}

export interface NetStateSnapshot {
  elapsedSec: number;
  kills: number;
  chaserEnraged: boolean;
  bannerText: string | null;
  bannerTone: 'info' | 'warn' | 'danger' | 'success';
  p1: {
    step: number;
    alive: boolean;
    falling?: boolean;
    combo: number;
    stunned: boolean;
    slowed: boolean;
    smoked: boolean;
    weapon: WeaponType;
    slingCdRatio: number;
    piercingCdRatio: number;
    items: (ItemType | null)[];
    itemCdRatio: number;
  };
  p2: {
    step: number;
    alive: boolean;
    falling?: boolean;
    combo: number;
    stunned: boolean;
    slowed: boolean;
    smoked: boolean;
    weapon: WeaponType;
    slingCdRatio: number;
    piercingCdRatio: number;
    items: (ItemType | null)[];
    itemCdRatio: number;
    shieldHp: number;
    maxShieldHp: number;
  };
  chasers: NetEntityState[];
  descenders: NetEntityState[];
  projectiles: NetEntityState[];
  boulders: NetEntityState[];
  traps: NetEntityState[];
  pickups: NetEntityState[];
}

export type WeaponType = 'sling' | 'piercing';

export type ItemType = 'boulder' | 'ice_trap' | 'smoke_bomb';

export type StairSpecial = 'normal' | 'narrow' | 'wobble';

export interface StageTheme {
  skyTop: string;
  skyMid: string;
  skyHorizon: string;
  fogColor: string;
  fogDensity: number;
  sunColor: string;
  ambientColor: string;
  cloudTint: string;
  stoneTint: string;
  accentColor: string;
}

export interface ChaserConfig {
  count: number;
  baseSpeed: number; // steps per second
  enrageTriggerProgress: number | null; // 0..1 progress of leader
  enrageDuration: number;
  enrageSpeedMultiplier: number;
}

export interface DescenderConfig {
  enabled: boolean;
  spawnInterval: number; // seconds
  waveSize: number;
  maxActive: number;
  baseHp: number;
  baseSpeed: number; // steps per second downward
  hasBoss: boolean;
  bossSpawnProgress?: number;
  bossHp?: number;
  bossShield?: number;
}

export interface TerrainConfig {
  curveStrength: number; // radians per step drift
  turnChance: number; // 0..1 probability of direction change
  maxStraightRun: number;
  narrowChance: number;
  wobbleChance: number;
  pillarInterval: number;
  archInterval: number;
}

export interface StageRewards {
  baseGold: number;
  baseStone: number;
  perKillGold: number;
  parTimeSec: number;
}

export interface StageConfig {
  id: number;
  isTutorial?: boolean;
  name: string;
  subtitle: string;
  phaseTag: string;
  tutorialHint: string;
  recommendedRole: PlayerRole;
  targetSteps: number;
  p1StartStep: number;
  p2StartStep: number;
  chaserStartStep: number;
  stumblePenalty: number; // base seconds
  aiBaseSpeed: number; // steps per second
  aiMistakeChance: number;
  itemsEnabled: boolean;
  itemSpawnIntervalSteps: number;
  availableItems: ItemType[];
  chaser: ChaserConfig;
  descender: DescenderConfig;
  terrain: TerrainConfig;
  theme: StageTheme;
  rewards: StageRewards;
}

export type UpgradeId =
  | 'weaponDamage'
  | 'weaponFireRate'
  | 'sabotagePower'
  | 'sabotageCooldown'
  | 'stumbleRecovery'
  | 'itemSlots';

export interface UpgradeDefinition {
  id: UpgradeId;
  category: 'weapon' | 'sabotage' | 'character';
  name: string;
  description: string;
  maxLevel: number;
  baseGoldCost: number;
  goldCostStep: number;
  baseStoneCost: number;
  stoneCostStep: number;
  effectLabels: string[];
  values: number[];
}

export interface SaveData {
  gold: number;
  stones: number;
  unlockedStage: number;
  clearedStages: number[];
  clearedTutorials: {
    p2: boolean;
    p1: boolean;
  };
  bestTimes: Record<number, number>;
  upgrades: Record<UpgradeId, number>;
  muted: boolean;
}

export interface ComputedStats {
  slingDamage: number;
  piercingDamage: number;
  slingRange: number;
  piercingRange: number;
  projectileSpeed: number;
  projectileScale: number;
  slingCooldown: number;
  piercingCooldown: number;
  boulderKnockback: number;
  iceSlowFactor: number;
  iceDuration: number;
  smokeDuration: number;
  sabotageCooldownMult: number;
  maxActiveTraps: number;
  stumbleMult: number;
  itemSlots: number;
}

export interface StairNode {
  index: number;
  /** -1 = left, +1 = right relative to current progression */
  turnDir: -1 | 1;
  /** Whether reaching this stair from previous required a turn */
  requiresTurn: boolean;
  /** World coordinates of top center surface */
  x: number;
  y: number;
  z: number;
  /** World yaw angle facing the progression direction */
  yaw: number;
  /** Width / depth / thickness of block */
  width: number;
  depth: number;
  height: number;
  special: StairSpecial;
  /** Deterministic micro-variation seed */
  seed: number;
  hasPillar: boolean;
  hasArch: boolean;
  /** Dynamic runtime wobble state */
  wobblePhase: number;
  wobbleBroken: boolean;
}

export interface MatchSummary {
  won: boolean;
  winner: PlayerRole;
  reason: string;
  stageId: number;
  mode: GameMode;
  elapsedSec: number;
  leaderStep: number;
  chaserStep: number;
  targetSteps: number;
  kills: number;
  maxCombo: number;
  goldEarned: number;
  stonesEarned: number;
  distanceBonusGold: number;
  killBonusGold: number;
  timeBonusGold: number;
  newlyUnlockedStage: number | null;
  /** 온라인 대전에서 방장이 역할별로 계산한 보상. 없으면 이전 버전 방장의 메시지다. */
  rewardsByRole?: Record<PlayerRole, OnlineRoleReward>;
}

export interface OnlineRoleReward {
  goldEarned: number;
  stonesEarned: number;
  killBonusGold: number;
}

export type TutorialHighlightTarget = 'step' | 'fire' | 'weapon' | 'item' | 'none';

export interface TutorialHudState {
  role: PlayerRole;
  missedStep: boolean;
  stepIndex: number; // 0..totalSteps-1
  totalSteps: number;
  title: string;
  instruction: string;
  touchInstruction?: string;
  keyHint: string;
  touchHint?: string;
  progressText: string;
  highlight: TutorialHighlightTarget;
  justCompletedBanner: string | null;
}

export interface HudSnapshot {
  stage: StageConfig;
  mode: GameMode;
  paused: boolean;
  elapsedSec: number;
  p1Step: number;
  p2Step: number;
  p1Alive: boolean;
  p1Combo: number;
  p2Combo: number;
  p1Stunned: boolean;
  p2Stunned: boolean;
  p1Slowed: boolean;
  p2Slowed: boolean;
  p1Smoked: boolean;
  p2Smoked: boolean;
  p1Weapon: WeaponType;
  p2Weapon: WeaponType;
  p1SlingCdRatio: number;
  p1PiercingCdRatio: number;
  p2SlingCdRatio: number;
  p2PiercingCdRatio: number;
  p1Items: (ItemType | null)[];
  p2Items: (ItemType | null)[];
  p1ItemCdRatio: number;
  p2ItemCdRatio: number;
  p2ShieldHp: number;
  p2MaxShieldHp: number;
  kills: number;
  chaserSteps: number[];
  chaserEnraged: boolean;
  descenderSteps: { step: number; isBoss: boolean; hp: number; maxHp: number; shield: number }[];
  trapSteps: { step: number; type: ItemType }[];
  boulderSteps: number[];
  bannerText: string | null;
  bannerTone: 'info' | 'warn' | 'danger' | 'success';
  nextTurnHintP1: 'straight' | 'turn';
  nextTurnHintP2: 'straight' | 'turn';
  activeBoss: { name: string; hp: number; maxHp: number; shield: number; maxShield: number; charging: boolean } | null;
  tutorial?: TutorialHudState | null;
  route?: ('straight' | 'turn')[];
  onlineInfo?: {
    localRole: PlayerRole;
    opponentName: string;
    isHost: boolean;
    pingMs: number | null;
  } | null;
}
