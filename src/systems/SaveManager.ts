import upgradesRaw from '../data/upgrades.json';
import { ComputedStats, SaveData, UpgradeDefinition, UpgradeId } from '../types/game';

const STORAGE_KEY = 'stepchase_save_v1';

export const UPGRADE_DEFS: UpgradeDefinition[] = upgradesRaw as UpgradeDefinition[];

export function createDefaultSave(): SaveData {
  return {
    gold: 150,
    stones: 3,
    unlockedStage: 1,
    clearedStages: [],
    clearedTutorials: {
      p2: false,
      p1: false,
    },
    bestTimes: {},
    upgrades: {
      weaponDamage: 1,
      weaponFireRate: 1,
      sabotagePower: 1,
      sabotageCooldown: 1,
      stumbleRecovery: 1,
      itemSlots: 1,
    },
    muted: false,
  };
}

export class SaveManager {
  private data: SaveData;

  constructor() {
    this.data = this.load();
  }

  private load(): SaveData {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createDefaultSave();
      const parsed = JSON.parse(raw) as Partial<SaveData>;
      const def = createDefaultSave();
      return {
        ...def,
        ...parsed,
        upgrades: {
          ...def.upgrades,
          ...(parsed.upgrades ?? {}),
        },
        clearedTutorials: {
          ...def.clearedTutorials,
          ...(parsed.clearedTutorials ?? {}),
        },
        bestTimes: {
          ...(parsed.bestTimes ?? {}),
        },
        clearedStages: Array.isArray(parsed.clearedStages) ? parsed.clearedStages : [],
      };
    } catch {
      return createDefaultSave();
    }
  }

  save(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data));
    } catch {
      // ignore quota / privacy errors
    }
  }

  getData(): SaveData {
    return this.data;
  }

  setMuted(muted: boolean): void {
    this.data.muted = muted;
    this.save();
  }

  addCurrency(gold: number, stones: number): void {
    this.data.gold += Math.max(0, Math.round(gold));
    this.data.stones += Math.max(0, Math.round(stones));
    this.save();
  }

  recordTutorialClear(role: 'p1' | 'p2'): void {
    this.data.clearedTutorials[role] = true;
    this.save();
  }

  recordStageClear(stageId: number, elapsedSec: number, totalStages: number): number | null {
    if (stageId <= 0) return null;
    if (!this.data.clearedStages.includes(stageId)) {
      this.data.clearedStages.push(stageId);
    }
    const prevBest = this.data.bestTimes[stageId];
    if (prevBest === undefined || elapsedSec < prevBest) {
      this.data.bestTimes[stageId] = Number(elapsedSec.toFixed(2));
    }
    let newlyUnlocked: number | null = null;
    const maxCampaignStageId = totalStages;
    if (stageId >= this.data.unlockedStage && stageId < maxCampaignStageId) {
      this.data.unlockedStage = stageId + 1;
      newlyUnlocked = this.data.unlockedStage;
    }
    this.save();
    return newlyUnlocked;
  }

  getUpgradeCost(id: UpgradeId): { gold: number; stones: number } | null {
    const def = UPGRADE_DEFS.find((u) => u.id === id);
    if (!def) return null;
    const lv = this.data.upgrades[id] ?? 1;
    if (lv >= def.maxLevel) return null;
    const step = lv - 1;
    return {
      gold: def.baseGoldCost + step * def.goldCostStep,
      stones: def.baseStoneCost + step * def.stoneCostStep,
    };
  }

  canAffordUpgrade(id: UpgradeId): boolean {
    const cost = this.getUpgradeCost(id);
    if (!cost) return false;
    return this.data.gold >= cost.gold && this.data.stones >= cost.stones;
  }

  purchaseUpgrade(id: UpgradeId): boolean {
    const cost = this.getUpgradeCost(id);
    if (!cost || !this.canAffordUpgrade(id)) return false;
    this.data.gold -= cost.gold;
    this.data.stones -= cost.stones;
    this.data.upgrades[id] = (this.data.upgrades[id] ?? 1) + 1;
    this.save();
    return true;
  }

  resetProgress(): void {
    this.data = createDefaultSave();
    this.save();
  }

  getComputedStats(): ComputedStats {
    const u = this.data.upgrades;
    const dmgLv = Math.max(1, Math.min(5, u.weaponDamage));
    const rateLv = Math.max(1, Math.min(5, u.weaponFireRate));
    const sabPowLv = Math.max(1, Math.min(5, u.sabotagePower));
    const sabCdLv = Math.max(1, Math.min(5, u.sabotageCooldown));
    const stumLv = Math.max(1, Math.min(5, u.stumbleRecovery));
    const slotLv = Math.max(1, Math.min(3, u.itemSlots));

    const rateMult = [1.0, 1.18, 1.38, 1.6, 1.85][rateLv - 1];
    const piercingDamages = [2, 3, 4, 6, 8];
    const knockbacks = [4, 5, 7, 9, 11];
    const slowFactors = [0.55, 0.48, 0.4, 0.32, 0.25]; // speed multiplier (lower = slower)
    const iceDurations = [4.0, 5.0, 6.2, 7.5, 9.0];
    const smokeDurations = [3.5, 4.3, 5.2, 6.2, 7.5];
    const cdMults = [1.0, 0.86, 0.74, 0.62, 0.5];
    const maxTraps = [2, 3, 4, 5, 6];
    const stumbleMults = [1.0, 0.82, 0.66, 0.5, 0.35];

    return {
      slingDamage: dmgLv,
      piercingDamage: piercingDamages[dmgLv - 1],
      slingRange: 8.5 + (rateLv - 1) * 0.75, // 8.5 ~ 11.5 steps (short-mid lobbed rock)
      piercingRange: 13.5 + (rateLv - 1) * 0.9, // 13.5 ~ 17.1 steps (mid-long straight arrow)
      projectileSpeed: 16.5 * (1 + (rateLv - 1) * 0.12),
      projectileScale: 1 + (rateLv - 1) * 0.08,
      slingCooldown: 0.56 / rateMult,
      piercingCooldown: 3.0 / rateMult,
      boulderKnockback: knockbacks[sabPowLv - 1],
      iceSlowFactor: slowFactors[sabPowLv - 1],
      iceDuration: iceDurations[sabPowLv - 1],
      smokeDuration: smokeDurations[sabPowLv - 1],
      sabotageCooldownMult: cdMults[sabCdLv - 1],
      maxActiveTraps: maxTraps[sabCdLv - 1],
      stumbleMult: stumbleMults[stumLv - 1],
      itemSlots: slotLv,
    };
  }
}
