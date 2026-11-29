import * as THREE from 'three';
import { ItemType, PlayerRole, WeaponType } from '../types/game';
import { createChiseledStoneGeometry, createIceTexture } from '../world/ProceduralTextures';

let sharedIceTex: THREE.CanvasTexture | null = null;
function getIceTex(): THREE.CanvasTexture {
  if (!sharedIceTex) sharedIceTex = createIceTexture();
  return sharedIceTex;
}

/**
 * Ranged projectile fired upward along the stair path to intercept Descender Mobs.
 */
export class ProjectileEntity {
  readonly mesh = new THREE.Group();
  readonly owner: PlayerRole;
  readonly type: WeaponType;
  readonly damage: number;
  readonly speed: number; // steps per second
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
      const mat = new THREE.MeshStandardMaterial({
        color: '#38bdf8',
        emissive: '#0ea5e9',
        emissiveIntensity: 1.4,
        roughness: 0.2,
      });
      const spear = new THREE.Mesh(new THREE.ConeGeometry(0.24 * scale, 1.45 * scale, 6), mat);
      spear.rotation.x = -Math.PI / 2;
      this.mesh.add(spear);

      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.45 * scale, 0.06 * scale, 6, 16),
        new THREE.MeshBasicMaterial({ color: '#e0f2fe', transparent: true, opacity: 0.85 })
      );
      this.mesh.add(ring);
    } else {
      const mat = new THREE.MeshStandardMaterial({
        color: '#fbbf24',
        emissive: '#f59e0b',
        emissiveIntensity: 1.1,
        roughness: 0.35,
      });
      const orb = new THREE.Mesh(new THREE.DodecahedronGeometry(0.26 * scale, 0), mat);
      this.mesh.add(orb);
    }
  }

  updateVisual(dt: number, pos: THREE.Vector3, yaw: number): void {
    this.mesh.position.set(pos.x, pos.y + 1.15, pos.z);
    this.mesh.rotation.y = -yaw;
    if (this.type === 'sling') {
      this.mesh.rotation.x += dt * 14;
    } else {
      this.mesh.rotation.z += dt * 12;
    }
  }
}

/**
 * Sabotage Item 1: Rolling Boulder tumbling down the staircase, knocking back chasers & trailing players.
 */
export class RollingBoulderEntity {
  readonly mesh: THREE.Mesh;
  readonly owner: PlayerRole;
  readonly knockbackSteps: number;
  readonly hitTargets = new Set<object>();
  stepFloat: number;
  speed = 11.5; // steps per second downward
  life = 4.2;

  constructor(owner: PlayerRole, startStep: number, knockbackSteps: number) {
    this.owner = owner;
    this.stepFloat = startStep;
    this.knockbackSteps = knockbackSteps;

    const geo = createChiseledStoneGeometry(1.15, 1.15, 1.15, Math.random() * 10, 0.22);
    const mat = new THREE.MeshStandardMaterial({
      color: '#9a7b62',
      emissive: '#7c2d12',
      emissiveIntensity: 0.25,
      roughness: 0.85,
      flatShading: true,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.castShadow = true;
  }

  updateVisual(dt: number, pos: THREE.Vector3, yaw: number): void {
    const bounce = Math.abs(Math.sin(this.stepFloat * Math.PI)) * 0.26;
    this.mesh.position.set(pos.x, pos.y + 0.62 + bounce, pos.z);
    this.mesh.rotation.y = -yaw;
    this.mesh.rotation.x += dt * 9.5;
  }
}

/**
 * Sabotage Item 2: Ice Slippery Trap placed on a stair tread.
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
      new THREE.CylinderGeometry(0.76, 0.82, 0.08, 8),
      new THREE.MeshStandardMaterial({
        map: getIceTex(),
        emissive: '#0284c7',
        emissiveIntensity: 0.45,
        transparent: true,
        opacity: 0.88,
        roughness: 0.12,
      })
    );
    plate.position.y = 0.04;
    this.mesh.add(plate);

    this.crystal = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.24, 0),
      new THREE.MeshBasicMaterial({ color: '#bae6fd', transparent: true, opacity: 0.8 })
    );
    this.crystal.position.y = 0.42;
    this.mesh.add(this.crystal);

    this.mesh.position.copy(pos);
    this.mesh.rotation.y = -yaw;
  }

  update(dt: number): void {
    this.life -= dt;
    this.crystal.rotation.y += dt * 2.8;
    this.crystal.position.y = 0.42 + Math.sin(this.life * 5) * 0.08;
  }
}

/**
 * Floating collectible sabotage item orb on a stair step.
 */
export class ItemPickupEntity {
  readonly mesh = new THREE.Group();
  readonly stepIndex: number;
  readonly type: ItemType;
  collected = false;
  private animTime = Math.random() * Math.PI * 2;
  private iconMesh: THREE.Mesh;
  private ring: THREE.Mesh;

  constructor(stepIndex: number, type: ItemType, pos: THREE.Vector3) {
    this.stepIndex = stepIndex;
    this.type = type;

    const color =
      type === 'boulder' ? '#f97316' : type === 'ice_trap' ? '#38bdf8' : '#a855f7';

    const geo =
      type === 'boulder'
        ? new THREE.DodecahedronGeometry(0.32, 0)
        : type === 'ice_trap'
          ? new THREE.OctahedronGeometry(0.34, 0)
          : new THREE.IcosahedronGeometry(0.32, 1);

    this.iconMesh = new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.85,
        roughness: 0.25,
        metalness: 0.2,
      })
    );
    this.iconMesh.position.y = 0.85;
    this.mesh.add(this.iconMesh);

    this.ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.48, 0.04, 8, 20),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.75 })
    );
    this.ring.rotation.x = Math.PI / 2;
    this.ring.position.y = 0.16;
    this.mesh.add(this.ring);

    this.mesh.position.copy(pos);
  }

  update(dt: number): void {
    this.animTime += dt;
    this.iconMesh.rotation.y += dt * 2.4;
    this.iconMesh.position.y = 0.86 + Math.sin(this.animTime * 4) * 0.14;
    this.ring.rotation.z += dt * 1.8;
  }
}
