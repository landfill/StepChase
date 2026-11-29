import * as THREE from 'three';
import { ItemType, PlayerRole, WeaponType } from '../types/game';
import { createIceTexture, createStylizedBoulderGeometry } from '../world/ProceduralTextures';

let sharedIceTex: THREE.CanvasTexture | null = null;
function getIceTex(): THREE.CanvasTexture {
  if (!sharedIceTex) sharedIceTex = createIceTexture();
  return sharedIceTex;
}

/**
 * Stylized 3D Ranged Projectile (Glowing Energy Arrow for piercing, Runic Sling Orb for sling).
 */
export class ProjectileEntity {
  readonly mesh = new THREE.Group();
  readonly owner: PlayerRole;
  readonly type: WeaponType;
  readonly damage: number;
  readonly speed: number;
  readonly radius: number;
  readonly hitIds = new Set<object>();
  stepFloat: number;
  life = 2.6;

  constructor(
    owner: PlayerRole,
    type: WeaponType,
    startStep: number,
    damage: number,
    speed: number,
    scale: number
  ) {
    this.owner = owner;
    this.type = type;
    this.stepFloat = startStep;
    this.damage = damage;
    this.speed = speed;
    this.radius = (type === 'piercing' ? 1.55 : 1.05) * scale;

    if (type === 'piercing') {
      const cyanMat = new THREE.MeshStandardMaterial({
        color: '#7dd3fc',
        emissive: '#0ea5e9',
        emissiveIntensity: 1.5,
        roughness: 0.15,
      });
      // Sleek sculpted energy arrow matching Ranger's sky bow!
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.18 * scale, 0.55 * scale, 8), cyanMat);
      tip.rotation.x = -Math.PI / 2;
      tip.position.z = -0.42 * scale;
      this.mesh.add(tip);

      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.05 * scale, 0.04 * scale, 1.05 * scale, 8), cyanMat);
      shaft.rotation.x = Math.PI / 2;
      shaft.position.z = 0.2 * scale;
      this.mesh.add(shaft);

      // Shockwave ring aura around piercing arrow
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.42 * scale, 0.05 * scale, 8, 22),
        new THREE.MeshBasicMaterial({ color: '#e0f2fe', transparent: true, opacity: 0.85 })
      );
      this.mesh.add(ring);
    } else {
      const orbMat = new THREE.MeshStandardMaterial({
        color: '#fde047',
        emissive: '#f59e0b',
        emissiveIntensity: 1.35,
        roughness: 0.2,
      });
      const core = new THREE.Mesh(new THREE.SphereGeometry(0.24 * scale, 14, 12), orbMat);
      this.mesh.add(core);

      const trailRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.32 * scale, 0.035 * scale, 6, 18),
        new THREE.MeshBasicMaterial({ color: '#fef08a', transparent: true, opacity: 0.7 })
      );
      trailRing.rotation.x = Math.PI / 2;
      this.mesh.add(trailRing);
    }
  }

  updateVisual(dt: number, pos: THREE.Vector3, yaw: number): void {
    this.mesh.position.set(pos.x, pos.y + 1.15, pos.z);
    this.mesh.rotation.y = -yaw;
    if (this.type === 'sling') {
      this.mesh.rotation.z += dt * 12;
      this.mesh.rotation.x += dt * 8;
    } else {
      this.mesh.rotation.z += dt * 14;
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

    // Subtle glowing volcanic band around rolling boulder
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

    // Translucent crystal bubble casing around item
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
