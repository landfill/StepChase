import * as THREE from 'three';
import { ItemType, PlayerRole, WeaponType } from '../types/game';
import { createIceTexture, createStylizedBoulderGeometry } from '../world/ProceduralTextures';

let sharedIceTex: THREE.CanvasTexture | null = null;
function getIceTex(): THREE.CanvasTexture {
  if (!sharedIceTex) sharedIceTex = createIceTexture();
  return sharedIceTex;
}

/**
 * Distinct 3D Ranged Projectiles:
 * - 'sling': Chunky tumbling rough stone lobbed in a high parabolic arc (short-mid range, tight hit radius)
 * - 'piercing': Long sleek cyan-white energy arrow with 3 fletching fins & shockwave cone (straight fast line, mid range)
 */
export class ProjectileEntity {
  readonly mesh = new THREE.Group();
  readonly owner: PlayerRole;
  readonly type: WeaponType;
  readonly damage: number;
  readonly speed: number; // steps per second
  readonly radius: number;
  readonly startStep: number;
  readonly maxRangeSteps: number;
  readonly maxTurnsAllowed: number;
  readonly hitIds = new Set<object>();
  stepFloat: number;
  traveledSteps = 0;
  turnsCrossed = 0;
  lastCheckedIndex: number;
  missedOffPath = false;
  private missDriftDir: -1 | 1 = 1;
  private missDriftOffset = 0;
  life = 1.6;

  private innerVisual = new THREE.Group();

  constructor(
    owner: PlayerRole,
    type: WeaponType,
    startStep: number,
    damage: number,
    speed: number,
    scale: number,
    maxRangeSteps: number
  ) {
    this.owner = owner;
    this.type = type;
    this.startStep = startStep;
    this.stepFloat = startStep;
    this.lastCheckedIndex = Math.floor(startStep);
    this.damage = damage;
    this.speed = speed;
    this.maxRangeSteps = maxRangeSteps;
    // Tighter hit radius so player must time shots accurately
    this.radius = (type === 'piercing' ? 0.88 : 0.62) * Math.min(1.25, scale);
    // Sling misses after stairs bend sharply twice; Piercing shoots straight & misses if path zigzags > 2 times
    this.maxTurnsAllowed = type === 'piercing' ? 2 : 1;
    this.mesh.add(this.innerVisual);

    if (type === 'piercing') {
      // Long, sharp, luminous cyan-white sky arrow (zero sphere/rock resemblance!)
      const tipMat = new THREE.MeshStandardMaterial({
        color: '#f0f9ff',
        emissive: '#38bdf8',
        emissiveIntensity: 1.85,
        roughness: 0.1,
        metalness: 0.3,
      });
      const shaftMat = new THREE.MeshStandardMaterial({
        color: '#38bdf8',
        emissive: '#0284c7',
        emissiveIntensity: 1.4,
        roughness: 0.15,
      });
      const fletchMat = new THREE.MeshBasicMaterial({
        color: '#bae6fd',
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.9,
      });

      // Razor arrowhead pointing forward (-Z)
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.14 * scale, 0.56 * scale, 4), tipMat);
      tip.rotation.x = -Math.PI / 2;
      tip.position.z = -1.05 * scale;
      this.innerVisual.add(tip);

      // Long slender glowing arrow shaft (2.1m silhouette)
      const shaft = new THREE.Mesh(
        new THREE.CylinderGeometry(0.035 * scale, 0.028 * scale, 1.85 * scale, 8),
        shaftMat
      );
      shaft.rotation.x = Math.PI / 2;
      shaft.position.z = 0.05 * scale;
      this.innerVisual.add(shaft);

      // 3 distinct glowing feather fletching vanes at tail (+Z)
      const finGeo = new THREE.PlaneGeometry(0.2 * scale, 0.44 * scale);
      for (let i = 0; i < 3; i++) {
        const fin = new THREE.Mesh(finGeo, fletchMat);
        const ang = (i / 3) * Math.PI * 2;
        fin.position.set(
          Math.cos(ang) * 0.09 * scale,
          Math.sin(ang) * 0.09 * scale,
          0.82 * scale
        );
        fin.rotation.y = Math.PI / 2;
        fin.rotation.x = ang;
        this.innerVisual.add(fin);
      }

      // Translucent aerodynamic piercing cone wake
      const wake = new THREE.Mesh(
        new THREE.ConeGeometry(0.32 * scale, 0.9 * scale, 12, 1, true),
        new THREE.MeshBasicMaterial({
          color: '#7dd3fc',
          transparent: true,
          opacity: 0.28,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      );
      wake.rotation.x = -Math.PI / 2;
      wake.position.z = -0.32 * scale;
      this.innerVisual.add(wake);
    } else {
      // Authentic rugged stone projectile for Sling (earthy carved rock + leather/ember streak, NO halo ring!)
      const rockGeo = createStylizedBoulderGeometry(0.29 * scale, Math.random() * 12);
      const rockMat = new THREE.MeshStandardMaterial({
        color: '#8f8475',
        emissive: '#78350f',
        emissiveIntensity: 0.25,
        roughness: 0.9,
        metalness: 0.05,
      });
      const rock = new THREE.Mesh(rockGeo, rockMat);
      rock.castShadow = true;
      this.innerVisual.add(rock);

      // Warm amber sling-whip trail pebble chips
      const sparkMat = new THREE.MeshBasicMaterial({
        color: '#fdba74',
        transparent: true,
        opacity: 0.85,
      });
      for (let i = 0; i < 2; i++) {
        const chip = new THREE.Mesh(new THREE.SphereGeometry(0.075 * scale, 6, 5), sparkMat);
        chip.position.set((i === 0 ? 1 : -1) * 0.14 * scale, -0.05 * scale, (0.34 + i * 0.2) * scale);
        this.innerVisual.add(chip);
      }
    }
  }

  markMissed(driftDir: -1 | 1): void {
    if (this.missedOffPath) return;
    this.missedOffPath = true;
    this.missDriftDir = driftDir;
    // Short remaining flight while veering harmlessly off into the sky
    this.life = Math.min(this.life, 0.35);
  }

  updateVisual(dt: number, pos: THREE.Vector3, yaw: number): void {
    const progress = Math.min(1, this.traveledSteps / Math.max(1, this.maxRangeSteps));

    if (this.missedOffPath) {
      this.missDriftOffset += dt * 7.5;
    }

    const lateralX = Math.cos(yaw) * this.missDriftDir * this.missDriftOffset;
    const lateralZ = Math.sin(yaw) * this.missDriftDir * this.missDriftOffset;

    if (this.type === 'sling') {
      // Distinct high lobbed parabolic rock arc that drops at max range!
      const arcY = Math.sin(progress * Math.PI) * 2.25 - Math.pow(progress, 3) * 0.65;
      this.mesh.position.set(pos.x + lateralX, pos.y + 0.95 + arcY, pos.z + lateralZ);
      this.mesh.rotation.y = -yaw;
      // Fast heavy stone tumbling spin
      this.innerVisual.rotation.x -= dt * 16;
      this.innerVisual.rotation.z += dt * 9;
    } else {
      // Razor-straight, flat high-velocity sky arrow trajectory!
      this.mesh.position.set(pos.x + lateralX, pos.y + 1.28, pos.z + lateralZ);
      this.mesh.rotation.y = -yaw;
      // Slight spiral spin along arrow axis (-Z)
      this.innerVisual.rotation.z += dt * 15;
    }
  }
}

/**
 * Sabotage Item 1: Stylized Smooth Rolling Volcanic Boulder tumbling down the stairs.
 */
export class RollingBoulderEntity {
  readonly mesh: THREE.Group;
  readonly owner: PlayerRole;
  readonly knockbackSteps: number;
  readonly hitTargets = new Set<object>();
  stepFloat: number;
  speed = 11.5;
  life = 4.2;

  constructor(owner: PlayerRole, startStep: number, knockbackSteps: number) {
    this.owner = owner;
    this.stepFloat = startStep;
    this.knockbackSteps = knockbackSteps;
    this.mesh = new THREE.Group();

    const geo = createStylizedBoulderGeometry(0.66, Math.random() * 10);
    const mat = new THREE.MeshStandardMaterial({
      color: '#a3876e',
      emissive: '#7c2d12',
      emissiveIntensity: 0.22,
      roughness: 0.78,
      metalness: 0.08,
    });
    const rock = new THREE.Mesh(geo, mat);
    rock.castShadow = true;
    this.mesh.add(rock);

    const band = new THREE.Mesh(
      new THREE.TorusGeometry(0.64, 0.055, 8, 22),
      new THREE.MeshBasicMaterial({ color: '#fb923c', transparent: true, opacity: 0.75 })
    );
    this.mesh.add(band);
  }

  updateVisual(dt: number, pos: THREE.Vector3, yaw: number): void {
    const bounce = Math.abs(Math.sin(this.stepFloat * Math.PI)) * 0.25;
    this.mesh.position.set(pos.x, pos.y + 0.64 + bounce, pos.z);
    this.mesh.rotation.y = -yaw;
    this.mesh.rotation.x += dt * 9.5;
  }
}

/**
 * Sabotage Item 2: Stylized Translucent Ice Snowflake Trap on a stair tread.
 */
export class IceTrapEntity {
  readonly mesh = new THREE.Group();
  readonly owner: PlayerRole;
  readonly stepIndex: number;
  readonly slowFactor: number;
  readonly slowDuration: number;
  life = 16;
  private crystal: THREE.Mesh;

  constructor(
    owner: PlayerRole,
    stepIndex: number,
    pos: THREE.Vector3,
    yaw: number,
    slowFactor: number,
    slowDuration: number
  ) {
    this.owner = owner;
    this.stepIndex = stepIndex;
    this.slowFactor = slowFactor;
    this.slowDuration = slowDuration;

    const plate = new THREE.Mesh(
      new THREE.CylinderGeometry(0.76, 0.84, 0.07, 18),
      new THREE.MeshStandardMaterial({
        map: getIceTex(),
        emissive: '#0284c7',
        emissiveIntensity: 0.42,
        transparent: true,
        opacity: 0.86,
        roughness: 0.1,
      })
    );
    plate.position.y = 0.035;
    this.mesh.add(plate);

    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(0.78, 0.035, 8, 24),
      new THREE.MeshBasicMaterial({ color: '#e0f2fe', transparent: true, opacity: 0.85 })
    );
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.06;
    this.mesh.add(rim);

    this.crystal = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.22, 0),
      new THREE.MeshStandardMaterial({
        color: '#bae6fd',
        emissive: '#38bdf8',
        emissiveIntensity: 0.7,
        roughness: 0.15,
        transparent: true,
        opacity: 0.9,
      })
    );
    this.crystal.scale.set(0.85, 1.4, 0.85);
    this.crystal.position.y = 0.44;
    this.mesh.add(this.crystal);

    this.mesh.position.copy(pos);
    this.mesh.rotation.y = -yaw;
  }

  update(dt: number): void {
    this.life -= dt;
    this.crystal.rotation.y += dt * 2.8;
    this.crystal.position.y = 0.44 + Math.sin(this.life * 5) * 0.08;
  }
}

/**
 * Floating Stylized Crystal Bubble Collectible Item Orb on a stair step.
 */
export class ItemPickupEntity {
  readonly mesh = new THREE.Group();
  readonly stepIndex: number;
  readonly type: ItemType;
  collected = false;
  private animTime = Math.random() * Math.PI * 2;
  private innerIcon: THREE.Mesh;
  private bubble: THREE.Mesh;
  private ring: THREE.Mesh;

  constructor(stepIndex: number, type: ItemType, pos: THREE.Vector3) {
    this.stepIndex = stepIndex;
    this.type = type;

    const color =
      type === 'boulder' ? '#f97316' : type === 'ice_trap' ? '#38bdf8' : '#c084fc';

    const geo =
      type === 'boulder'
        ? createStylizedBoulderGeometry(0.24, 3.1)
        : type === 'ice_trap'
          ? new THREE.OctahedronGeometry(0.25, 0)
          : new THREE.SphereGeometry(0.24, 14, 12);

    this.innerIcon = new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.9,
        roughness: 0.22,
        metalness: 0.25,
      })
    );
    this.innerIcon.position.y = 0.86;
    this.mesh.add(this.innerIcon);

    this.bubble = new THREE.Mesh(
      new THREE.SphereGeometry(0.4, 16, 14),
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        emissive: color,
        emissiveIntensity: 0.25,
        transparent: true,
        opacity: 0.24,
        roughness: 0.08,
      })
    );
    this.bubble.position.y = 0.86;
    this.mesh.add(this.bubble);

    this.ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.5, 0.038, 8, 24),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.78 })
    );
    this.ring.rotation.x = Math.PI / 2;
    this.ring.position.y = 0.1;
    this.mesh.add(this.ring);

    this.mesh.position.copy(pos);
  }

  update(dt: number): void {
    this.animTime += dt;
    this.innerIcon.rotation.y += dt * 2.4;
    const bob = 0.86 + Math.sin(this.animTime * 4) * 0.12;
    this.innerIcon.position.y = bob;
    this.bubble.position.y = bob;
    this.ring.rotation.z += dt * 1.8;
  }
}
