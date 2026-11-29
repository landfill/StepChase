import * as THREE from 'three';

/**
 * Bottom Chaser Mob — menacing lava-stone horned beast climbing stairs relentlessly.
 */
export class ChaserMob {
  readonly root = new THREE.Group();
  stepFloat: number;
  baseSpeed: number;
  slowTimer = 0;
  slowFactor = 1;
  stunTimer = 0;
  smokeTimer = 0;
  enraged = false;

  private body = new THREE.Group();
  private leftArm = new THREE.Group();
  private rightArm = new THREE.Group();
  private leftLeg = new THREE.Group();
  private rightLeg = new THREE.Group();
  private auraRing: THREE.Mesh;
  private animPhase = Math.random() * Math.PI * 2;
  private currentYaw = 0;

  constructor(startStep: number, baseSpeed: number, variantIndex = 0) {
    this.stepFloat = startStep;
    this.baseSpeed = baseSpeed * (1 - variantIndex * 0.08);

    const shellMat = new THREE.MeshStandardMaterial({
      color: variantIndex === 0 ? '#2b1820' : '#1e1b2e',
      roughness: 0.72,
      metalness: 0.25,
    });
    const magmaMat = new THREE.MeshStandardMaterial({
      color: '#ff4d2e',
      emissive: '#ff2a00',
      emissiveIntensity: 1.15,
      roughness: 0.35,
    });
    const hornMat = new THREE.MeshStandardMaterial({
      color: '#d6c3a5',
      roughness: 0.6,
    });

    this.body.position.y = 1.05;
    this.root.add(this.body);

    // Hulking hunched torso
    const torso = new THREE.Mesh(new THREE.DodecahedronGeometry(0.68, 0), shellMat);
    torso.scale.set(1.15, 1.05, 0.95);
    torso.castShadow = true;
    this.body.add(torso);

    // Glowing magma core ribs
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.42, 0), magmaMat);
    core.position.set(0, 0.04, -0.35);
    this.body.add(core);

    // Head with fierce eyes & curved horns
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.48, 0.56), shellMat);
    head.position.set(0, 0.62, -0.25);
    head.castShadow = true;
    this.body.add(head);

    for (const s of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.09, 0.08), magmaMat);
      eye.position.set(s * 0.16, 0.68, -0.52);
      this.body.add(eye);

      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.55, 6), hornMat);
      horn.position.set(s * 0.34, 0.92, -0.18);
      horn.rotation.z = -s * 0.52;
      horn.rotation.x = -0.35;
      this.body.add(horn);
    }

    // Arms
    const armGeo = new THREE.BoxGeometry(0.28, 0.82, 0.28);
    const clawGeo = new THREE.ConeGeometry(0.15, 0.32, 5);
    for (const [grp, s] of [
      [this.leftArm, -1],
      [this.rightArm, 1],
    ] as [THREE.Group, number][]) {
      grp.position.set(s * 0.78, 0.32, -0.05);
      const armMesh = new THREE.Mesh(armGeo, shellMat);
      armMesh.position.y = -0.32;
      armMesh.castShadow = true;
      grp.add(armMesh);

      const claw = new THREE.Mesh(clawGeo, magmaMat);
      claw.position.y = -0.82;
      claw.rotation.x = Math.PI;
      grp.add(claw);
      this.body.add(grp);
    }

    // Legs
    const legGeo = new THREE.BoxGeometry(0.3, 0.68, 0.32);
    for (const [grp, s] of [
      [this.leftLeg, -1],
      [this.rightLeg, 1],
    ] as [THREE.Group, number][]) {
      grp.position.set(s * 0.34, -0.42, 0);
      const legMesh = new THREE.Mesh(legGeo, shellMat);
      legMesh.position.y = -0.3;
      legMesh.castShadow = true;
      grp.add(legMesh);
      this.body.add(grp);
    }

    // Enrage ground fire ring
    this.auraRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.95, 0.08, 8, 24),
      new THREE.MeshBasicMaterial({ color: '#ff3b1f', transparent: true, opacity: 0.8 })
    );
    this.auraRing.rotation.x = Math.PI / 2;
    this.auraRing.position.y = 0.14;
    this.auraRing.visible = false;
    this.root.add(this.auraRing);

    const scale = variantIndex === 0 ? 1.12 : 0.96;
    this.root.scale.setScalar(scale);
  }

  applyKnockback(steps: number, stunSec: number): void {
    this.stepFloat -= steps;
    this.stunTimer = Math.max(this.stunTimer, stunSec);
  }

  applySlow(factor: number, duration: number): void {
    this.slowFactor = Math.min(this.slowFactor, factor);
    this.slowTimer = Math.max(this.slowTimer, duration);
  }

  applySmoke(duration: number): void {
    this.smokeTimer = Math.max(this.smokeTimer, duration);
  }

  updateVisual(dt: number, pos: THREE.Vector3, yaw: number, speedRatio: number): void {
    this.animPhase += dt * (4.5 + speedRatio * 5.2);

    let diff = yaw - this.currentYaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.currentYaw += diff * (1 - Math.exp(-dt * 12));

    const hop = this.stunTimer > 0 ? 0 : Math.abs(Math.sin(this.animPhase)) * 0.24;
    this.root.position.set(pos.x, pos.y + hop, pos.z);
    this.root.rotation.y = -this.currentYaw;

    const swing = this.stunTimer > 0 ? 0.1 : Math.sin(this.animPhase) * 0.95;
    this.leftArm.rotation.x = swing;
    this.rightArm.rotation.x = -swing;
    this.leftLeg.rotation.x = -swing * 0.85;
    this.rightLeg.rotation.x = swing * 0.85;

    this.body.rotation.x = this.stunTimer > 0 ? 0.35 : -0.25;
    this.body.rotation.z = Math.cos(this.animPhase) * 0.1;

    this.auraRing.visible = this.enraged;
    if (this.enraged) {
      this.auraRing.rotation.z += dt * 4.5;
      const pulse = 1 + Math.sin(this.animPhase * 2) * 0.14;
      this.auraRing.scale.setScalar(pulse);
    }
  }
}

/**
 * Top Descender Mob (Standard Gargoyle Sentinel & Stage 7+ Shield/Charge Boss).
 */
export class DescenderMob {
  readonly root = new THREE.Group();
  readonly isBoss: boolean;
  readonly name: string;
  stepFloat: number;
  baseSpeed: number;
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  hitFlash = 0;

  // Boss charge state
  chargeCooldown = 4.2;
  chargeTelegraph = 0; // >0 means glowing red & preparing charge
  chargeBurst = 0; // >0 means lunging rapidly down the stairs

  private coreGroup = new THREE.Group();
  private leftWing = new THREE.Group();
  private rightWing = new THREE.Group();
  private shieldMesh: THREE.Mesh | null = null;
  private hpBarFill: THREE.Mesh;
  private bodyMat: THREE.MeshStandardMaterial;
  private animTime = Math.random() * Math.PI * 2;
  private currentYaw = 0;

  constructor(
    startStep: number,
    baseSpeed: number,
    hp: number,
    isBoss = false,
    shield = 0
  ) {
    this.stepFloat = startStep;
    this.baseSpeed = baseSpeed;
    this.hp = hp;
    this.maxHp = hp;
    this.isBoss = isBoss;
    this.shield = shield;
    this.maxShield = shield;
    this.name = isBoss ? '천공 수호자 아크론' : '하강 센티넬';

    this.bodyMat = new THREE.MeshStandardMaterial({
      color: isBoss ? '#4c1d95' : '#312e81',
      emissive: isBoss ? '#6d28d9' : '#3730a3',
      emissiveIntensity: 0.45,
      roughness: 0.4,
      metalness: 0.45,
    });

    const eyeMat = new THREE.MeshStandardMaterial({
      color: isBoss ? '#facc15' : '#f43f5e',
      emissive: isBoss ? '#f59e0b' : '#fb7185',
      emissiveIntensity: 1.4,
    });

    const wingMat = new THREE.MeshStandardMaterial({
      color: isBoss ? '#a855f7' : '#6366f1',
      emissive: isBoss ? '#7e22ce' : '#4338ca',
      emissiveIntensity: 0.35,
      roughness: 0.5,
      side: THREE.DoubleSide,
    });

    this.coreGroup.position.y = isBoss ? 1.5 : 1.05;
    this.root.add(this.coreGroup);

    const scale = isBoss ? 1.65 : 0.95;

    // Main faceted sentinel body
    const torso = new THREE.Mesh(new THREE.OctahedronGeometry(0.55 * scale, 0), this.bodyMat);
    torso.scale.set(1, 1.35, 0.9);
    torso.castShadow = true;
    this.coreGroup.add(torso);

    // Crown / horns for boss
    if (isBoss) {
      const crown = new THREE.Mesh(
        new THREE.TorusGeometry(0.55, 0.09, 6, 8),
        new THREE.MeshStandardMaterial({
          color: '#facc15',
          emissive: '#b45309',
          emissiveIntensity: 0.6,
          metalness: 0.7,
          roughness: 0.25,
        })
      );
      crown.rotation.x = Math.PI / 2;
      crown.position.y = 1.05;
      this.coreGroup.add(crown);
    }

    // Glowing menacing eye facing down the stairs (+Z in stair-facing frame)
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.18 * scale, 10, 8), eyeMat);
    eye.position.set(0, 0.14 * scale, 0.44 * scale);
    this.coreGroup.add(eye);

    // Flapping stone/crystal wings
    const wingGeo = new THREE.BoxGeometry(0.75 * scale, 0.12 * scale, 0.48 * scale);
    this.leftWing.position.set(-0.45 * scale, 0.18 * scale, 0);
    const lwMesh = new THREE.Mesh(wingGeo, wingMat);
    lwMesh.position.x = -0.38 * scale;
    this.leftWing.add(lwMesh);
    this.coreGroup.add(this.leftWing);

    this.rightWing.position.set(0.45 * scale, 0.18 * scale, 0);
    const rwMesh = new THREE.Mesh(wingGeo, wingMat);
    rwMesh.position.x = 0.38 * scale;
    this.rightWing.add(rwMesh);
    this.coreGroup.add(this.rightWing);

    // Boss Protective Shield Sphere
    if (shield > 0) {
      this.shieldMesh = new THREE.Mesh(
        new THREE.IcosahedronGeometry(1.55, 1),
        new THREE.MeshBasicMaterial({
          color: '#38bdf8',
          transparent: true,
          opacity: 0.32,
          wireframe: true,
        })
      );
      this.coreGroup.add(this.shieldMesh);
    }

    // Overhead 3D HP bar
    const barW = isBoss ? 1.9 : 1.05;
    const barBg = new THREE.Mesh(
      new THREE.BoxGeometry(barW, 0.12, 0.04),
      new THREE.MeshBasicMaterial({ color: '#0f172a' })
    );
    barBg.position.set(0, isBoss ? 3.2 : 2.15, 0);
    this.root.add(barBg);

    this.hpBarFill = new THREE.Mesh(
      new THREE.BoxGeometry(barW - 0.04, 0.08, 0.06),
      new THREE.MeshBasicMaterial({ color: isBoss ? '#facc15' : '#f43f5e' })
    );
    this.hpBarFill.position.set(0, isBoss ? 3.2 : 2.15, 0.01);
    this.root.add(this.hpBarFill);
  }

  takeDamage(amount: number, isPiercing: boolean): { killed: boolean; brokeShield: boolean } {
    this.hitFlash = 0.16;
    let brokeShield = false;
    if (this.shield > 0) {
      const shieldDmg = isPiercing ? amount * 2 : amount;
      this.shield = Math.max(0, this.shield - shieldDmg);
      if (this.shield === 0) {
        brokeShield = true;
        if (this.shieldMesh) this.shieldMesh.visible = false;
      }
      return { killed: false, brokeShield };
    }
    this.hp = Math.max(0, this.hp - amount);
    const ratio = Math.max(0.001, this.hp / this.maxHp);
    this.hpBarFill.scale.x = ratio;
    return { killed: this.hp <= 0, brokeShield };
  }

  updateVisual(dt: number, pos: THREE.Vector3, yaw: number): void {
    this.animTime += dt;
    if (this.hitFlash > 0) this.hitFlash = Math.max(0, this.hitFlash - dt);

    let diff = yaw - this.currentYaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.currentYaw += diff * (1 - Math.exp(-dt * 12));

    const bounce = Math.abs(Math.sin(this.animTime * (this.chargeBurst > 0 ? 15 : 6.2))) * 0.35;
    this.root.position.set(pos.x, pos.y + bounce, pos.z);
    this.root.rotation.y = -this.currentYaw;

    // Wing flap
    const flapSpeed = this.chargeTelegraph > 0 ? 18 : 8.5;
    const flap = Math.sin(this.animTime * flapSpeed) * 0.58;
    this.leftWing.rotation.z = flap;
    this.rightWing.rotation.z = -flap;

    // Hit flash or charge telegraph emissive glow
    if (this.hitFlash > 0) {
      this.bodyMat.emissive.set('#ffffff');
      this.bodyMat.emissiveIntensity = 1.6;
    } else if (this.chargeTelegraph > 0 || this.chargeBurst > 0) {
      this.bodyMat.emissive.set('#ef4444');
      this.bodyMat.emissiveIntensity = 1.35 + Math.sin(this.animTime * 28) * 0.4;
    } else {
      this.bodyMat.emissive.set(this.isBoss ? '#6d28d9' : '#3730a3');
      this.bodyMat.emissiveIntensity = 0.45;
    }

    if (this.shieldMesh && this.shield > 0) {
      this.shieldMesh.rotation.y += dt * 1.4;
      this.shieldMesh.rotation.x += dt * 0.7;
    }
  }
}
