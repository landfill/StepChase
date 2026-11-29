import * as THREE from 'three';

export interface CharacterPalette {
  primary: string;
  secondary: string;
  accent: string;
  skin: string;
  boot: string;
  scarf: string;
}

export const P1_PALETTE: CharacterPalette = {
  primary: '#ea580c', // Fiery crimson-orange chaser
  secondary: '#27272a',
  accent: '#fbbf24',
  skin: '#f4c7a1',
  boot: '#18181b',
  scarf: '#ef4444',
};

export const P2_PALETTE: CharacterPalette = {
  primary: '#0284c7', // Sky ranger cyan-blue leader
  secondary: '#1e293b',
  accent: '#38bdf8',
  skin: '#f6cca9',
  boot: '#0f172a',
  scarf: '#22d3ee',
};

interface LegRig {
  hip: THREE.Group;
  knee: THREE.Group;
  foot: THREE.Group;
  side: -1 | 1;
}

interface ArmRig {
  shoulder: THREE.Group;
  elbow: THREE.Group;
  side: -1 | 1;
}

const THIGH_LEN = 0.44;
const SHIN_LEN = 0.44;
const HIP_HEIGHT = 0.86;
const HIP_OFFSET_X = 0.17;

function lerpAngle(current: number, target: number, t: number): number {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * t;
}

/**
 * Procedural 3D articulated humanoid character with:
 * - Hierarchical skeletal rig (Pelvis -> Torso/Head, Shoulders->Arms, Hips->Knees->Feet)
 * - Parabolic step arc interpolation + analytic 2-bone leg IK
 * - Counter-swinging arms, weight-shift lean, scarf trail, and smooth 0.12s Yaw Lerp
 */
export class ProceduralCharacter {
  readonly root = new THREE.Group();
  private pelvis = new THREE.Group();
  private torso = new THREE.Group();
  private headGroup = new THREE.Group();
  private scarfTail = new THREE.Group();
  private leftLeg: LegRig;
  private rightLeg: LegRig;
  private leftArm: ArmRig;
  private rightArm: ArmRig;
  private frostRing: THREE.Mesh;
  private shieldAura: THREE.Mesh;

  // Motion & interpolation state
  readonly worldPos = new THREE.Vector3();
  private fromPos = new THREE.Vector3();
  private toPos = new THREE.Vector3();
  private currentYaw = 0;
  private targetYaw = 0;
  private stepProgress = 1;
  private stepDuration = 0.145;
  private activeFoot: 'left' | 'right' = 'right';
  private idleTime = 0;

  // Action timers
  private attackTimer = 0;
  private stumbleTimer = 0;
  private hitTimer = 0;
  private slowedVisual = false;
  private shieldVisible = false;

  // Reusable vectors
  private tmpFootWorld = new THREE.Vector3();
  private tmpHipWorld = new THREE.Vector3();
  private tmpLocalTarget = new THREE.Vector3();
  private invYawQuat = new THREE.Quaternion();
  private upAxis = new THREE.Vector3(0, 1, 0);

  constructor(palette: CharacterPalette, labelColor: string) {
    const primaryMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(palette.primary),
      roughness: 0.45,
      metalness: 0.2,
    });
    const secondaryMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(palette.secondary),
      roughness: 0.7,
      metalness: 0.15,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(palette.accent),
      emissive: new THREE.Color(palette.accent),
      emissiveIntensity: 0.35,
      roughness: 0.35,
      metalness: 0.5,
    });
    const skinMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(palette.skin),
      roughness: 0.65,
    });
    const bootMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(palette.boot),
      roughness: 0.8,
    });
    const scarfMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(palette.scarf),
      roughness: 0.6,
      side: THREE.DoubleSide,
    });

    // Pelvis (root of body hierarchy)
    this.pelvis.position.set(0, HIP_HEIGHT, 0);
    this.root.add(this.pelvis);

    const pelvisMesh = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.2, 0.26), secondaryMat);
    pelvisMesh.castShadow = true;
    this.pelvis.add(pelvisMesh);

    // Belt buckle accent
    const belt = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.08, 0.29), accentMat);
    belt.position.y = 0.07;
    this.pelvis.add(belt);

    // Torso
    this.torso.position.set(0, 0.1, 0);
    this.pelvis.add(this.torso);

    const chest = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.54, 0.29), primaryMat);
    chest.position.y = 0.28;
    chest.castShadow = true;
    chest.receiveShadow = true;
    this.torso.add(chest);

    // Chest armor chevron / emblem
    const emblem = new THREE.Mesh(new THREE.OctahedronGeometry(0.11, 0), accentMat);
    emblem.scale.set(1, 1.2, 0.45);
    emblem.position.set(0, 0.34, -0.155);
    this.torso.add(emblem);

    // Backpack / quiver silhouette on back (+Z since character faces -Z)
    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.38, 0.18), secondaryMat);
    pack.position.set(0, 0.3, 0.21);
    pack.castShadow = true;
    this.torso.add(pack);

    // Flowing scarf around neck & trailing tail
    const scarfCollar = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.055, 6, 12), scarfMat);
    scarfCollar.rotation.x = Math.PI / 2;
    scarfCollar.position.set(0, 0.57, 0);
    this.torso.add(scarfCollar);

    this.scarfTail.position.set(0, 0.54, 0.17);
    const tailSeg1 = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.32, 0.04), scarfMat);
    tailSeg1.position.set(0, -0.14, 0.06);
    tailSeg1.rotation.x = 0.45;
    this.scarfTail.add(tailSeg1);
    const tailSeg2 = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.28, 0.035), scarfMat);
    tailSeg2.position.set(0, -0.35, 0.2);
    tailSeg2.rotation.x = 0.72;
    this.scarfTail.add(tailSeg2);
    this.torso.add(this.scarfTail);

    // Head
    this.headGroup.position.set(0, 0.62, 0);
    this.torso.add(this.headGroup);

    const head = new THREE.Mesh(new THREE.BoxGeometry(0.33, 0.33, 0.33), skinMat);
    head.position.y = 0.17;
    head.castShadow = true;
    this.headGroup.add(head);

    // Helmet / Hood crown
    const helmet = new THREE.Mesh(new THREE.BoxGeometry(0.37, 0.2, 0.37), primaryMat);
    helmet.position.set(0, 0.28, 0.01);
    helmet.castShadow = true;
    this.headGroup.add(helmet);

    // Glowing goggles/visor facing -Z
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.1, 0.08), accentMat);
    visor.position.set(0, 0.2, -0.155);
    this.headGroup.add(visor);

    // Overhead role indicator diamond so players are easy to spot at distance
    const indicator = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.13, 0),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(labelColor) })
    );
    indicator.position.set(0, 0.65, 0);
    this.headGroup.add(indicator);

    // Arms
    this.leftArm = this.buildArm(-1, primaryMat, secondaryMat, skinMat, accentMat);
    this.rightArm = this.buildArm(1, primaryMat, secondaryMat, skinMat, accentMat);
    this.torso.add(this.leftArm.shoulder);
    this.torso.add(this.rightArm.shoulder);

    // Legs
    this.leftLeg = this.buildLeg(-1, secondaryMat, primaryMat, bootMat);
    this.rightLeg = this.buildLeg(1, secondaryMat, primaryMat, bootMat);
    this.pelvis.add(this.leftLeg.hip);
    this.pelvis.add(this.rightLeg.hip);

    // Frost ring indicator when slowed by Ice Trap
    this.frostRing = new THREE.Mesh(
      new THREE.RingGeometry(0.45, 0.72, 18),
      new THREE.MeshBasicMaterial({
        color: '#7dd3fc',
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.75,
      })
    );
    this.frostRing.rotation.x = -Math.PI / 2;
    this.frostRing.position.y = 0.05;
    this.frostRing.visible = false;
    this.root.add(this.frostRing);

    // Subtle protective aura for P2 shield charges
    this.shieldAura = new THREE.Mesh(
      new THREE.SphereGeometry(0.95, 16, 12),
      new THREE.MeshBasicMaterial({
        color: '#38bdf8',
        transparent: true,
        opacity: 0.14,
        wireframe: true,
      })
    );
    this.shieldAura.position.y = 1.05;
    this.shieldAura.visible = false;
    this.root.add(this.shieldAura);
  }

  private buildArm(
    side: -1 | 1,
    primaryMat: THREE.Material,
    secondaryMat: THREE.Material,
    skinMat: THREE.Material,
    accentMat: THREE.Material
  ): ArmRig {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.31, 0.49, 0);

    const pauldron = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.16, 0.2), primaryMat);
    pauldron.castShadow = true;
    shoulder.add(pauldron);

    const upperArm = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.3, 0.14), secondaryMat);
    upperArm.position.y = -0.17;
    upperArm.castShadow = true;
    shoulder.add(upperArm);

    const elbow = new THREE.Group();
    elbow.position.set(0, -0.32, 0);
    shoulder.add(elbow);

    const forearm = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.28, 0.13), primaryMat);
    forearm.position.y = -0.13;
    forearm.castShadow = true;
    elbow.add(forearm);

    const gauntlet = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.11, 0.13), accentMat);
    gauntlet.position.y = -0.23;
    elbow.add(gauntlet);

    const hand = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.11), skinMat);
    hand.position.y = -0.31;
    elbow.add(hand);

    return { shoulder, elbow, side };
  }

  private buildLeg(
    side: -1 | 1,
    thighMat: THREE.Material,
    kneeMat: THREE.Material,
    bootMat: THREE.Material
  ): LegRig {
    const hip = new THREE.Group();
    hip.position.set(side * HIP_OFFSET_X, -0.04, 0);

    const thigh = new THREE.Mesh(new THREE.BoxGeometry(0.17, THIGH_LEN, 0.18), thighMat);
    thigh.position.y = -THIGH_LEN * 0.5;
    thigh.castShadow = true;
    hip.add(thigh);

    const knee = new THREE.Group();
    knee.position.set(0, -THIGH_LEN, 0);
    hip.add(knee);

    const kneePad = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.13, 0.19), kneeMat);
    kneePad.position.set(0, -0.02, -0.03);
    knee.add(kneePad);

    const shin = new THREE.Mesh(new THREE.BoxGeometry(0.15, SHIN_LEN, 0.16), thighMat);
    shin.position.y = -SHIN_LEN * 0.5;
    shin.castShadow = true;
    knee.add(shin);

    const foot = new THREE.Group();
    foot.position.set(0, -SHIN_LEN, 0);
    knee.add(foot);

    const boot = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.13, 0.3), bootMat);
    boot.position.set(0, -0.04, -0.06);
    boot.castShadow = true;
    foot.add(boot);

    return { hip, knee, foot, side };
  }

  placeImmediately(pos: THREE.Vector3, yaw: number): void {
    this.worldPos.copy(pos);
    this.fromPos.copy(pos);
    this.toPos.copy(pos);
    this.currentYaw = yaw;
    this.targetYaw = yaw;
    this.stepProgress = 1;
    this.root.position.copy(pos);
    this.root.rotation.y = -yaw;
  }

  startStepTo(targetPos: THREE.Vector3, targetYaw: number, duration = 0.145): void {
    this.fromPos.copy(this.worldPos);
    this.toPos.copy(targetPos);
    this.targetYaw = targetYaw;
    this.stepDuration = Math.max(0.08, duration);
    this.stepProgress = 0;
    this.activeFoot = this.activeFoot === 'right' ? 'left' : 'right';
  }

  triggerAttack(): void {
    this.attackTimer = 0.26;
  }

  triggerStumble(duration: number): void {
    this.stumbleTimer = Math.max(this.stumbleTimer, duration);
  }

  triggerHit(): void {
    this.hitTimer = 0.32;
  }

  setStatusVisuals(slowed: boolean, hasShield: boolean): void {
    this.slowedVisual = slowed;
    this.shieldVisible = hasShield;
    this.frostRing.visible = slowed;
    this.shieldAura.visible = hasShield;
  }

  /**
   * Analytic 2-Bone IK solver in the character's local YZ sagittal plane
   * (character faces -Z, so forward is -z, upward is +y).
   */
  private solveLegIK(leg: LegRig, footWorldPos: THREE.Vector3): void {
    // Hip world position
    this.tmpHipWorld.set(leg.side * HIP_OFFSET_X, this.pelvis.position.y - 0.04, 0);
    this.tmpHipWorld.applyAxisAngle(this.upAxis, -this.currentYaw);
    this.tmpHipWorld.add(this.worldPos);

    // Vector from hip to target foot in character local space
    this.tmpLocalTarget.copy(footWorldPos).sub(this.tmpHipWorld);
    this.invYawQuat.setFromAxisAngle(this.upAxis, this.currentYaw);
    this.tmpLocalTarget.applyQuaternion(this.invYawQuat);

    // Forward distance along -Z, downward distance along -Y
    const forward = -this.tmpLocalTarget.z;
    const down = -this.tmpLocalTarget.y;
    const maxReach = THIGH_LEN + SHIN_LEN - 0.015;
    const minReach = 0.18;
    const dist = Math.max(minReach, Math.min(maxReach, Math.hypot(forward, down)));

    // Law of cosines for knee bend angle
    const cosKnee =
      (THIGH_LEN * THIGH_LEN + SHIN_LEN * SHIN_LEN - dist * dist) / (2 * THIGH_LEN * SHIN_LEN);
    const innerKnee = Math.acos(THREE.MathUtils.clamp(cosKnee, -1, 1));
    const kneeBend = Math.PI - innerKnee; // positive = bends backward naturally

    const cosHipOffset =
      (THIGH_LEN * THIGH_LEN + dist * dist - SHIN_LEN * SHIN_LEN) / (2 * THIGH_LEN * dist);
    const hipOffset = Math.acos(THREE.MathUtils.clamp(cosHipOffset, -1, 1));
    const targetAngle = Math.atan2(forward, down); // angle forward from straight down

    // In Three.js with character facing -Z:
    // Positive X rotation swings a downward-hanging bone toward -Z (forward)!
    // Negative X rotation bends the shin backward (+Z)!
    const hipPitch = targetAngle + hipOffset;
    const kneePitch = -kneeBend;

    leg.hip.rotation.x = THREE.MathUtils.clamp(hipPitch, -1.1, 1.65);
    leg.knee.rotation.x = THREE.MathUtils.clamp(kneePitch, -2.2, -0.05);
    // Keep foot sole roughly horizontal to the stair tread
    leg.foot.rotation.x = -(leg.hip.rotation.x + leg.knee.rotation.x) * 0.72;
  }

  update(dt: number): void {
    this.idleTime += dt;
    if (this.attackTimer > 0) this.attackTimer = Math.max(0, this.attackTimer - dt);
    if (this.stumbleTimer > 0) this.stumbleTimer = Math.max(0, this.stumbleTimer - dt);
    if (this.hitTimer > 0) this.hitTimer = Math.max(0, this.hitTimer - dt);

    // 1. Smooth Yaw Lerp (0.1 ~ 0.15s organic turn response)
    const yawRate = 1 - Math.exp(-dt * 19.5);
    this.currentYaw = lerpAngle(this.currentYaw, this.targetYaw, yawRate);

    // 2. Step progression & Root trajectory
    const wasStepping = this.stepProgress < 1;
    if (wasStepping) {
      this.stepProgress = Math.min(1, this.stepProgress + dt / this.stepDuration);
    }
    const p = this.stepProgress;
    // Smoothstep ease for center of mass
    const ease = p * p * (3 - 2 * p);
    this.worldPos.lerpVectors(this.fromPos, this.toPos, ease);

    // Subtle vertical hop arc of pelvis during stair climb
    const hop = wasStepping ? Math.sin(p * Math.PI) * 0.16 : 0;
    const breath = Math.sin(this.idleTime * 4.2) * 0.025;
    const stumbleDrop = this.stumbleTimer > 0 ? Math.abs(Math.sin(this.idleTime * 22)) * -0.09 : 0;
    this.pelvis.position.y = HIP_HEIGHT + hop + breath + stumbleDrop;

    // Weight-shift hip roll & torso forward climb lean
    const strideSign = this.activeFoot === 'right' ? 1 : -1;
    const climbEnergy = wasStepping ? Math.sin(p * Math.PI) : 0;
    this.pelvis.rotation.z = strideSign * climbEnergy * 0.09;
    this.pelvis.rotation.y = strideSign * (p - 0.5) * 0.16 * (wasStepping ? 1 : 0);

    // Torso leans forward into the climb; rocks back on hit or stumble
    let targetTorsoX = wasStepping ? -0.24 - climbEnergy * 0.12 : -0.08;
    let targetTorsoZ = -strideSign * climbEnergy * 0.07;
    if (this.stumbleTimer > 0) {
      targetTorsoX = 0.24 + Math.sin(this.idleTime * 28) * 0.16;
      targetTorsoZ = Math.sin(this.idleTime * 24) * 0.28;
    } else if (this.hitTimer > 0) {
      targetTorsoX = 0.35 * (this.hitTimer / 0.32);
    }
    this.torso.rotation.x = THREE.MathUtils.lerp(this.torso.rotation.x, targetTorsoX, 1 - Math.exp(-dt * 18));
    this.torso.rotation.z = THREE.MathUtils.lerp(this.torso.rotation.z, targetTorsoZ, 1 - Math.exp(-dt * 18));
    this.headGroup.rotation.x = -this.torso.rotation.x * 0.65;

    // Apply root world transform
    this.root.position.copy(this.worldPos);
    this.root.rotation.y = -this.currentYaw;

    // 3. Parabolic Foot Arcs + 2-Bone IK
    const swingLeg = this.activeFoot === 'right' ? this.rightLeg : this.leftLeg;
    const stanceLeg = this.activeFoot === 'right' ? this.leftLeg : this.rightLeg;

    const rightOffset = new THREE.Vector3(HIP_OFFSET_X, 0, 0).applyAxisAngle(
      this.upAxis,
      -this.currentYaw
    );
    const leftOffset = rightOffset.clone().negate();

    const swingLateral = swingLeg.side === 1 ? rightOffset : leftOffset;
    const stanceLateral = stanceLeg.side === 1 ? rightOffset : leftOffset;

    if (wasStepping) {
      // Swing foot follows high parabolic arc from previous step up onto next step tread
      const arcLift = Math.sin(p * Math.PI) * 0.52;
      this.tmpFootWorld.lerpVectors(this.fromPos, this.toPos, p);
      this.tmpFootWorld.y = Math.max(this.fromPos.y, THREE.MathUtils.lerp(this.fromPos.y, this.toPos.y, Math.pow(p, 0.72))) + arcLift;
      this.tmpFootWorld.add(swingLateral);
      this.solveLegIK(swingLeg, this.tmpFootWorld);

      // Stance foot pushes off the previous step then smoothly glides in the last 30%
      const stanceFollow = p > 0.72 ? (p - 0.72) / 0.28 : 0;
      this.tmpFootWorld.lerpVectors(this.fromPos, this.toPos, stanceFollow * 0.85);
      this.tmpFootWorld.y += Math.sin(stanceFollow * Math.PI) * 0.14;
      this.tmpFootWorld.add(stanceLateral);
      this.solveLegIK(stanceLeg, this.tmpFootWorld);
    } else {
      // Ready athletic stance on current stair tread
      const idleFootL = this.worldPos.clone().add(leftOffset);
      const idleFootR = this.worldPos.clone().add(rightOffset);
      this.solveLegIK(this.leftLeg, idleFootL);
      this.solveLegIK(this.rightLeg, idleFootR);
    }

    // 4. Counter-swinging Arms (Right foot up -> Left arm forward swing!)
    const swingPhase = wasStepping ? Math.sin(p * Math.PI) : 0;
    const idleSwing = Math.sin(this.idleTime * 4.2) * 0.08;
    let leftArmPitch = strideSign * swingPhase * 1.05 + idleSwing;
    let rightArmPitch = -strideSign * swingPhase * 1.05 - idleSwing;
    let leftElbowBend = 0.55 + Math.max(0, leftArmPitch) * 0.65;
    let rightElbowBend = 0.55 + Math.max(0, rightArmPitch) * 0.65;

    if (this.stumbleTimer > 0) {
      // Flailing arms when stumbling
      leftArmPitch = 1.2 + Math.sin(this.idleTime * 26) * 0.9;
      rightArmPitch = 1.2 - Math.sin(this.idleTime * 26) * 0.9;
      this.leftArm.shoulder.rotation.z = -0.65;
      this.rightArm.shoulder.rotation.z = 0.65;
    } else {
      this.leftArm.shoulder.rotation.z = THREE.MathUtils.lerp(this.leftArm.shoulder.rotation.z, -0.1, dt * 12);
      this.rightArm.shoulder.rotation.z = THREE.MathUtils.lerp(this.rightArm.shoulder.rotation.z, 0.1, dt * 12);
    }

    // Ranged attack throw animation on right arm
    if (this.attackTimer > 0) {
      const a = this.attackTimer / 0.26;
      rightArmPitch = 1.85 * Math.sin(a * Math.PI);
      rightElbowBend = 0.35;
    }

    this.leftArm.shoulder.rotation.x = THREE.MathUtils.lerp(this.leftArm.shoulder.rotation.x, leftArmPitch, 1 - Math.exp(-dt * 22));
    this.rightArm.shoulder.rotation.x = THREE.MathUtils.lerp(this.rightArm.shoulder.rotation.x, rightArmPitch, 1 - Math.exp(-dt * 22));
    this.leftArm.elbow.rotation.x = THREE.MathUtils.lerp(this.leftArm.elbow.rotation.x, leftElbowBend, 1 - Math.exp(-dt * 22));
    this.rightArm.elbow.rotation.x = THREE.MathUtils.lerp(this.rightArm.elbow.rotation.x, rightElbowBend, 1 - Math.exp(-dt * 22));

    // Scarf flutter
    this.scarfTail.rotation.x = 0.22 + climbEnergy * 0.65 + Math.sin(this.idleTime * 11) * 0.14;
    this.scarfTail.rotation.z = Math.cos(this.idleTime * 8) * 0.16;

    // Status visuals
    if (this.slowedVisual) {
      this.frostRing.rotation.z += dt * 2.5;
    }
    if (this.shieldVisible) {
      this.shieldAura.rotation.y += dt * 1.3;
    }
  }
}
