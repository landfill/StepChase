import * as THREE from 'three';

function createCurvedBeastHorn(side: -1 | 1, scale = 1): THREE.BufferGeometry {
  const curve = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(side * 0.24 * scale, 0.14 * scale, -0.1 * scale),
    new THREE.Vector3(side * 0.14 * scale, 0.44 * scale, -0.26 * scale)
  );
  const segs = 10;
  const radial = 8;
  const geo = new THREE.TubeGeometry(curve, segs, 0.095 * scale, radial, false);
  const pos = geo.attributes.position;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const c = curve.getPoint(t);
    const taper = Math.max(0.08, 1 - Math.pow(t, 1.1) * 0.92);
    for (let j = 0; j <= radial; j++) {
      const idx = i * (radial + 1) + j;
      pos.setXYZ(
        idx,
        c.x + (pos.getX(idx) - c.x) * taper,
        c.y + (pos.getY(idx) - c.y) * taper,
        c.z + (pos.getZ(idx) - c.z) * taper
      );
    }
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Creates a sculpted stylized bat/dragon/seraphim wing using ExtrudeGeometry.
 */
function createSculptedWingGeometry(side: -1 | 1, scale = 1): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.quadraticCurveTo(0.42 * scale, 0.42 * scale, 1.05 * scale, 0.28 * scale);
  shape.quadraticCurveTo(0.82 * scale, -0.02 * scale, 0.86 * scale, -0.22 * scale);
  shape.quadraticCurveTo(0.58 * scale, -0.08 * scale, 0.48 * scale, -0.34 * scale);
  shape.quadraticCurveTo(0.24 * scale, -0.14 * scale, 0.02 * scale, -0.24 * scale);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.05 * scale,
    bevelEnabled: true,
    bevelThickness: 0.025 * scale,
    bevelSize: 0.025 * scale,
    bevelSegments: 2,
    curveSegments: 8,
  });
  geo.translate(0, 0, -0.025 * scale);
  if (side === -1) {
    geo.scale(-1, 1, 1);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Bottom Chaser Mob — Stylized Monster-Hunter Mini Lava Behemoth
 * Smooth muscular capsule/sphere limbs, curved horns, glowing magma crest & tail!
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
  private tail = new THREE.Group();
  private auraRing: THREE.Mesh;
  private animPhase = Math.random() * Math.PI * 2;
  private currentYaw = 0;

  constructor(startStep: number, baseSpeed: number, variantIndex = 0) {
    this.stepFloat = startStep;
    this.baseSpeed = baseSpeed * (1 - variantIndex * 0.08);

    const hideMat = new THREE.MeshStandardMaterial({
      color: variantIndex === 0 ? '#3a222b' : '#28233d',
      roughness: 0.62,
      metalness: 0.18,
    });
    const plateMat = new THREE.MeshStandardMaterial({
      color: variantIndex === 0 ? '#5c2c2c' : '#3d335c',
      roughness: 0.48,
      metalness: 0.3,
    });
    const magmaMat = new THREE.MeshStandardMaterial({
      color: '#ff6a33',
      emissive: '#ff2e00',
      emissiveIntensity: 1.25,
      roughness: 0.25,
    });
    const hornMat = new THREE.MeshStandardMaterial({
      color: '#efe1c6',
      roughness: 0.55,
    });

    this.body.position.y = 1.02;
    this.root.add(this.body);

    // Muscular rounded beast chest & belly
    const torso = new THREE.Mesh(new THREE.SphereGeometry(0.66, 16, 14), hideMat);
    torso.scale.set(1.12, 1.0, 0.94);
    torso.castShadow = true;
    this.body.add(torso);

    // Armored dorsal carapace & glowing magma core
    const carapace = new THREE.Mesh(
      new THREE.SphereGeometry(0.68, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55),
      plateMat
    );
    carapace.position.set(0, 0.08, 0.06);
    carapace.rotation.x = 0.28;
    carapace.castShadow = true;
    this.body.add(carapace);

    const magmaCore = new THREE.Mesh(new THREE.SphereGeometry(0.32, 12, 10), magmaMat);
    magmaCore.scale.set(1.15, 0.85, 0.6);
    magmaCore.position.set(0, 0.06, -0.48);
    this.body.add(magmaCore);

    // Dorsal magma spines along back
    for (let i = 0; i < 3; i++) {
      const spine = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.34, 7), magmaMat);
      spine.position.set(0, 0.58 - i * 0.22, 0.26 + i * 0.16);
      spine.rotation.x = 0.72;
      this.body.add(spine);
    }

    // Sculpted fierce beast head with snout, glowing eyes, fangs & curved horns
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.42, 14, 12), hideMat);
    head.scale.set(1.06, 0.9, 1.05);
    head.position.set(0, 0.62, -0.26);
    head.castShadow = true;
    this.body.add(head);

    const snout = new THREE.Mesh(new THREE.CapsuleGeometry(0.19, 0.18, 6, 10), plateMat);
    snout.rotation.z = Math.PI / 2;
    snout.position.set(0, 0.51, -0.58);
    this.body.add(snout);

    for (const s of [-1, 1] as (-1 | 1)[]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 6), magmaMat);
      eye.scale.set(1.3, 0.75, 0.6);
      eye.position.set(s * 0.18, 0.7, -0.6);
      this.body.add(eye);

      const fang = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.16, 6), hornMat);
      fang.position.set(s * 0.14, 0.44, -0.68);
      fang.rotation.x = Math.PI;
      this.body.add(fang);

      const horn = new THREE.Mesh(createCurvedBeastHorn(s, 1.1), hornMat);
      horn.position.set(s * 0.28, 0.84, -0.18);
      horn.castShadow = true;
      this.body.add(horn);
    }

    // Muscular capsule arms with shoulder caps & glowing claws
    for (const [grp, s] of [
      [this.leftArm, -1],
      [this.rightArm, 1],
    ] as [THREE.Group, number][]) {
      grp.position.set(s * 0.74, 0.28, -0.05);

      const shoulderCap = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 10), plateMat);
      shoulderCap.castShadow = true;
      grp.add(shoulderCap);

      const armMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 0.52, 6, 12), hideMat);
      armMesh.position.y = -0.34;
      armMesh.castShadow = true;
      grp.add(armMesh);

      const fist = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), plateMat);
      fist.position.y = -0.7;
      grp.add(fist);

      for (const cx of [-0.08, 0, 0.08]) {
        const claw = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.2, 5), magmaMat);
        claw.position.set(cx, -0.84, -0.08);
        claw.rotation.x = Math.PI * 0.88;
        grp.add(claw);
      }
      this.body.add(grp);
    }

    // Heavy capsule beast legs
    for (const [grp, s] of [
      [this.leftLeg, -1],
      [this.rightLeg, 1],
    ] as [THREE.Group, number][]) {
      grp.position.set(s * 0.34, -0.44, 0);
      const legMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.42, 6, 12), hideMat);
      legMesh.position.y = -0.26;
      legMesh.castShadow = true;
      grp.add(legMesh);

      const foot = new THREE.Mesh(new THREE.SphereGeometry(0.21, 10, 8), plateMat);
      foot.scale.set(1, 0.65, 1.3);
      foot.position.set(0, -0.52, -0.08);
      grp.add(foot);
      this.body.add(grp);
    }

    // Articulated fiery tail
    this.tail.position.set(0, -0.2, 0.55);
    const tailSeg = new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.72, 10), hideMat);
    tailSeg.rotation.x = Math.PI * 0.42;
    tailSeg.position.set(0, 0.08, 0.34);
    this.tail.add(tailSeg);
    const tailTip = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 8), magmaMat);
    tailTip.position.set(0, 0.16, 0.68);
    this.tail.add(tailTip);
    this.body.add(this.tail);

    // Enrage ground fire ring
    this.auraRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.98, 0.075, 10, 28),
      new THREE.MeshBasicMaterial({ color: '#ff3b1f', transparent: true, opacity: 0.85 })
    );
    this.auraRing.rotation.x = Math.PI / 2;
    this.auraRing.position.y = 0.12;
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
    this.tail.rotation.y = Math.sin(this.animPhase * 1.3) * 0.42;

    this.body.rotation.x = this.stunTimer > 0 ? 0.35 : -0.24;
    this.body.rotation.z = Math.cos(this.animPhase) * 0.09;

    this.auraRing.visible = this.enraged;
    if (this.enraged) {
      this.auraRing.rotation.z += dt * 4.5;
      const pulse = 1 + Math.sin(this.animPhase * 2) * 0.14;
      this.auraRing.scale.setScalar(pulse);
    }
  }
}

/**
 * Top Descender Mob — Stylized 3D Sky Gargoyle / Wyvern Imp (standard)
 * & Sky Guardian Archon Seraphim (Stage 7 Boss) — zero voxel/box look!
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
  chargeTelegraph = 0;
  chargeBurst = 0;

  private coreGroup = new THREE.Group();
  private leftWing = new THREE.Group();
  private rightWing = new THREE.Group();
  private runeHalo: THREE.Mesh | null = null;
  private shieldGroup: THREE.Group | null = null;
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
    this.name = isBoss ? '천공 수호자 아크론' : '스카이 가고일';

    this.bodyMat = new THREE.MeshStandardMaterial({
      color: isBoss ? '#5b21b6' : '#3b3782',
      emissive: isBoss ? '#6d28d9' : '#312e81',
      emissiveIntensity: 0.35,
      roughness: 0.36,
      metalness: 0.42,
    });

    const armorTrimMat = new THREE.MeshStandardMaterial({
      color: isBoss ? '#facc15' : '#94a3b8',
      emissive: isBoss ? '#b45309' : '#1e293b',
      emissiveIntensity: isBoss ? 0.45 : 0.15,
      roughness: 0.28,
      metalness: 0.72,
    });

    const eyeMat = new THREE.MeshStandardMaterial({
      color: isBoss ? '#fde047' : '#fb7185',
      emissive: isBoss ? '#f59e0b' : '#f43f5e',
      emissiveIntensity: 1.5,
      roughness: 0.2,
    });

    const wingMat = new THREE.MeshStandardMaterial({
      color: isBoss ? '#c084fc' : '#6366f1',
      emissive: isBoss ? '#7e22ce' : '#4338ca',
      emissiveIntensity: 0.32,
      roughness: 0.42,
      metalness: 0.22,
    });

    this.coreGroup.position.y = isBoss ? 1.55 : 1.08;
    this.root.add(this.coreGroup);

    const scale = isBoss ? 1.55 : 0.92;

    // Smooth sculpted avian/gargoyle torso
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.36 * scale, 0.38 * scale, 8, 14), this.bodyMat);
    torso.castShadow = true;
    this.coreGroup.add(torso);

    // Ornate chest plate & glowing gem
    const chestArmor = new THREE.Mesh(
      new THREE.SphereGeometry(0.39 * scale, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55),
      armorTrimMat
    );
    chestArmor.position.set(0, 0.08 * scale, 0.08 * scale);
    chestArmor.rotation.x = Math.PI * 0.42;
    this.coreGroup.add(chestArmor);

    const chestGem = new THREE.Mesh(new THREE.OctahedronGeometry(0.14 * scale, 0), eyeMat);
    chestGem.position.set(0, 0.06 * scale, 0.42 * scale);
    this.coreGroup.add(chestGem);

    // Sculpted head with pointed ears/horns facing DOWN the stairs (+Z)
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.32 * scale, 14, 12), this.bodyMat);
    head.scale.set(1.02, 0.95, 1.05);
    head.position.set(0, 0.54 * scale, 0.06 * scale);
    head.castShadow = true;
    this.coreGroup.add(head);

    // Helmet brow & fierce glowing eyes (+Z faces descending direction)
    const brow = new THREE.Mesh(new THREE.TorusGeometry(0.31 * scale, 0.055 * scale, 8, 18), armorTrimMat);
    brow.rotation.x = Math.PI / 2;
    brow.position.set(0, 0.62 * scale, 0.06 * scale);
    this.coreGroup.add(brow);

    for (const s of [-1, 1] as (-1 | 1)[]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.085 * scale, 10, 8), eyeMat);
      eye.scale.set(1.3, 0.72, 0.55);
      eye.position.set(s * 0.13 * scale, 0.54 * scale, 0.34 * scale);
      this.coreGroup.add(eye);

      const horn = new THREE.Mesh(createCurvedBeastHorn(s, 0.75 * scale), armorTrimMat);
      horn.position.set(s * 0.2 * scale, 0.72 * scale, 0.02 * scale);
      horn.rotation.y = Math.PI;
      this.coreGroup.add(horn);
    }

    // Swooping sculpted dragon/seraphim wings (ExtrudeGeometry, NOT flat boxes!)
    this.leftWing.position.set(-0.3 * scale, 0.22 * scale, -0.08 * scale);
    const lwMesh = new THREE.Mesh(createSculptedWingGeometry(-1, scale * 0.95), wingMat);
    lwMesh.castShadow = true;
    this.leftWing.add(lwMesh);
    this.coreGroup.add(this.leftWing);

    this.rightWing.position.set(0.3 * scale, 0.22 * scale, -0.08 * scale);
    const rwMesh = new THREE.Mesh(createSculptedWingGeometry(1, scale * 0.95), wingMat);
    rwMesh.castShadow = true;
    this.rightWing.add(rwMesh);
    this.coreGroup.add(this.rightWing);

    // Lower floating tail cone
    const lowerTail = new THREE.Mesh(new THREE.ConeGeometry(0.24 * scale, 0.52 * scale, 10), this.bodyMat);
    lowerTail.rotation.x = Math.PI;
    lowerTail.position.set(0, -0.52 * scale, -0.05 * scale);
    this.coreGroup.add(lowerTail);

    // Boss floating golden rune halo behind back
    if (isBoss) {
      const halo = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.075, 10, 28), armorTrimMat);
      halo.position.set(0, 0.52, -0.45);
      this.coreGroup.add(halo);
      this.runeHalo = halo;
    }

    // Boss Smooth Translucent Energy Shield Dome (replaces messy wireframe!)
    if (shield > 0) {
      const sGrp = new THREE.Group();
      const dome = new THREE.Mesh(
        new THREE.SphereGeometry(1.55, 24, 18),
        new THREE.MeshPhysicalMaterial({
          color: '#38bdf8',
          emissive: '#0284c7',
          emissiveIntensity: 0.35,
          transparent: true,
          opacity: 0.2,
          roughness: 0.1,
          metalness: 0.1,
        })
      );
      sGrp.add(dome);
      const shieldRing = new THREE.Mesh(
        new THREE.TorusGeometry(1.55, 0.045, 8, 32),
        new THREE.MeshBasicMaterial({ color: '#7dd3fc', transparent: true, opacity: 0.7 })
      );
      shieldRing.rotation.x = Math.PI / 2;
      sGrp.add(shieldRing);
      this.coreGroup.add(sGrp);
      this.shieldGroup = sGrp;
    }

    // Clean sleek rounded HP bar floating above
    const barW = isBoss ? 1.85 : 1.0;
    const barBg = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.055, barW, 4, 8),
      new THREE.MeshBasicMaterial({ color: '#0f172a' })
    );
    barBg.rotation.z = Math.PI / 2;
    barBg.position.set(0, isBoss ? 3.2 : 2.15, 0);
    this.root.add(barBg);

    this.hpBarFill = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.04, barW - 0.04, 4, 8),
      new THREE.MeshBasicMaterial({ color: isBoss ? '#facc15' : '#fb7185' })
    );
    this.hpBarFill.rotation.z = Math.PI / 2;
    this.hpBarFill.position.set(0, isBoss ? 3.2 : 2.15, 0.02);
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
        if (this.shieldGroup) this.shieldGroup.visible = false;
      }
      return { killed: false, brokeShield };
    }
    this.hp = Math.max(0, this.hp - amount);
    const ratio = Math.max(0.001, this.hp / this.maxHp);
    this.hpBarFill.scale.y = ratio;
    return { killed: this.hp <= 0, brokeShield };
  }

  updateVisual(dt: number, pos: THREE.Vector3, yaw: number): void {
    this.animTime += dt;
    if (this.hitFlash > 0) this.hitFlash = Math.max(0, this.hitFlash - dt);

    let diff = yaw - this.currentYaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.currentYaw += diff * (1 - Math.exp(-dt * 12));

    const bounce = Math.sin(this.animTime * (this.chargeBurst > 0 ? 14 : 5.4)) * 0.2 + 0.22;
    this.root.position.set(pos.x, pos.y + bounce, pos.z);
    this.root.rotation.y = -this.currentYaw;

    // Graceful sweeping wing flap
    const flapSpeed = this.chargeTelegraph > 0 ? 16 : 7.5;
    const flap = Math.sin(this.animTime * flapSpeed) * 0.55;
    this.leftWing.rotation.y = -0.25 + flap * 0.6;
    this.leftWing.rotation.z = flap * 0.45;
    this.rightWing.rotation.y = 0.25 - flap * 0.6;
    this.rightWing.rotation.z = -flap * 0.45;

    if (this.runeHalo) {
      this.runeHalo.rotation.z += dt * 1.4;
    }

    if (this.hitFlash > 0) {
      this.bodyMat.emissive.set('#ffffff');
      this.bodyMat.emissiveIntensity = 1.6;
    } else if (this.chargeTelegraph > 0 || this.chargeBurst > 0) {
      this.bodyMat.emissive.set('#ef4444');
      this.bodyMat.emissiveIntensity = 1.35 + Math.sin(this.animTime * 28) * 0.4;
    } else {
      this.bodyMat.emissive.set(this.isBoss ? '#6d28d9' : '#312e81');
      this.bodyMat.emissiveIntensity = 0.35;
    }

    if (this.shieldGroup && this.shield > 0) {
      this.shieldGroup.rotation.y += dt * 1.4;
      this.shieldGroup.rotation.z = Math.sin(this.animTime * 2) * 0.22;
    }
  }
}
