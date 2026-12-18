import * as THREE from 'three';

export type CharacterStyle = 'ranger' | 'hunter';

export interface CharacterPalette {
  style: CharacterStyle;
  primary: string;
  secondary: string;
  accent: string;
  skin: string;
  boot: string;
  cloth: string;
  metal: string;
}

/** P1 (Chaser): Monster Hunter Mini — horned steel helm, bone pauldrons, crimson cloak, arm slinger */
export const P1_PALETTE: CharacterPalette = {
  style: 'hunter',
  primary: '#7c8594', // Brushed steel armor
  secondary: '#3d2c24', // Heavy dark leather
  accent: '#f59e0b', // Warm brass / amber
  skin: '#f0bfa0',
  boot: '#3b251a',
  cloth: '#b91c1c', // Deep crimson hunter cape
  metal: '#cbd5e1',
};

/** P2 (Leader): Zelda Stylized Low-Poly — teal hood & tunic, flowing cyan scarf, quiver, energy bow */
export const P2_PALETTE: CharacterPalette = {
  style: 'ranger',
  primary: '#0d9488', // Stylized teal adventurer tunic
  secondary: '#e7e2d1', // Cream linen under-tunic & trousers
  accent: '#38bdf8', // Glowing sky-cyan energy
  skin: '#f6cca9',
  boot: '#6b4226', // Adventurer leather boots
  cloth: '#22d3ee', // Flowing sky scarf
  metal: '#facc15', // Gold tunic trim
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
  hand: THREE.Group;
  side: -1 | 1;
}

interface RigDimensions {
  thighLen: number;
  shinLen: number;
  hipHeight: number;
  hipOffsetX: number;
  shoulderOffsetX: number;
  shoulderY: number;
  headY: number;
}

const RANGER_DIMS: RigDimensions = {
  thighLen: 0.44,
  shinLen: 0.44,
  hipHeight: 0.87,
  hipOffsetX: 0.155,
  shoulderOffsetX: 0.29,
  shoulderY: 0.52,
  headY: 0.64,
};

const HUNTER_DIMS: RigDimensions = {
  thighLen: 0.39,
  shinLen: 0.39,
  hipHeight: 0.78,
  hipOffsetX: 0.185,
  shoulderOffsetX: 0.35,
  shoulderY: 0.49,
  headY: 0.6,
};

function lerpAngle(current: number, target: number, t: number): number {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * t;
}

/**
 * Creates a smooth curved 3D horn geometry using TubeGeometry along a quadratic bezier curve.
 */
function createCurvedHornGeometry(side: -1 | 1): THREE.BufferGeometry {
  const curve = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(side * 0.22, 0.12, -0.04),
    new THREE.Vector3(side * 0.16, 0.42, -0.14)
  );
  const segs = 10;
  const radial = 7;
  const geo = new THREE.TubeGeometry(curve, segs, 0.085, radial, false);
  // Taper radius smoothly from thick base to sharp tip
  const pos = geo.attributes.position;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const center = curve.getPoint(t);
    const taper = Math.max(0.08, 1 - Math.pow(t, 1.15) * 0.92);
    for (let j = 0; j <= radial; j++) {
      const idx = i * (radial + 1) + j;
      const vx = pos.getX(idx) - center.x;
      const vy = pos.getY(idx) - center.y;
      const vz = pos.getZ(idx) - center.z;
      pos.setXYZ(idx, center.x + vx * taper, center.y + vy * taper, center.z + vz * taper);
    }
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Fully 3D articulated stylized character rig (zero 2D sprites / zero horizontal flipping):
 * - Role-distinct sculpted 3D meshes:
 *   - 'ranger' (P2): Zelda low-poly sky ranger (pointed hood, flowing multi-joint 3D scarf, quiver, glowing energy bow)
 *   - 'hunter' (P1): Monster Hunter mini chibi warrior (horned steel helm, bone pauldrons, multi-joint crimson cape, arm slinger)
 * - Full analytic 2-Bone Leg IK + parabolic step arc + smooth 3D Yaw Lerp
 */
export class ProceduralCharacter {
  readonly root = new THREE.Group();
  readonly style: CharacterStyle;
  private dims: RigDimensions;

  private pelvis = new THREE.Group();
  private torso = new THREE.Group();
  private headGroup = new THREE.Group();
  private hoodTip: THREE.Group | null = null;
  private clothChains: THREE.Group[][] = [];
  private weaponGlowMat: THREE.MeshStandardMaterial | null = null;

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

  // Dramatic 3D falling / tumble state (when caught by mob or chaser)
  private falling = false;
  private fallTime = 0;
  private fallVel = new THREE.Vector3();
  private fallSpin = new THREE.Vector3();

  // Reusable vectors
  private tmpFootWorld = new THREE.Vector3();
  private rightOffset = new THREE.Vector3();
  private leftOffset = new THREE.Vector3();
  private tmpHipWorld = new THREE.Vector3();
  private tmpLocalTarget = new THREE.Vector3();
  private invYawQuat = new THREE.Quaternion();
  private upAxis = new THREE.Vector3(0, 1, 0);

  constructor(palette: CharacterPalette, labelColor: string) {
    this.style = palette.style;
    this.dims = palette.style === 'hunter' ? HUNTER_DIMS : RANGER_DIMS;

    const primaryMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(palette.primary),
      roughness: palette.style === 'hunter' ? 0.38 : 0.62,
      metalness: palette.style === 'hunter' ? 0.58 : 0.08,
    });
    const secondaryMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(palette.secondary),
      roughness: 0.78,
      metalness: 0.06,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(palette.accent),
      emissive: new THREE.Color(palette.accent),
      emissiveIntensity: palette.style === 'ranger' ? 0.9 : 0.35,
      roughness: 0.25,
      metalness: 0.35,
    });
    const skinMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(palette.skin),
      roughness: 0.68,
    });
    const bootMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(palette.boot),
      roughness: 0.74,
      metalness: 0.1,
    });
    const clothMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(palette.cloth),
      roughness: 0.66,
      metalness: 0.04,
      side: THREE.DoubleSide,
    });
    const metalMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(palette.metal),
      roughness: 0.32,
      metalness: 0.72,
    });

    // Pelvis (root of body hierarchy)
    this.pelvis.position.set(0, this.dims.hipHeight, 0);
    this.root.add(this.pelvis);

    this.torso.position.set(0, 0.09, 0);
    this.pelvis.add(this.torso);

    this.headGroup.position.set(0, this.dims.headY, 0);
    this.torso.add(this.headGroup);

    if (this.style === 'ranger') {
      this.buildRangerBody(primaryMat, secondaryMat, accentMat, skinMat, bootMat, clothMat, metalMat);
    } else {
      this.buildHunterBody(primaryMat, secondaryMat, accentMat, skinMat, bootMat, clothMat, metalMat);
    }

    // Overhead role indicator crystal so players are readable even at far distance
    const indicator = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.11, 0),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(labelColor) })
    );
    indicator.position.set(0, this.style === 'hunter' ? 0.78 : 0.74, 0);
    this.headGroup.add(indicator);

    // Articulated 3D capsule arms & legs
    this.leftArm = this.buildArm(-1, primaryMat, secondaryMat, skinMat, bootMat, metalMat, accentMat);
    this.rightArm = this.buildArm(1, primaryMat, secondaryMat, skinMat, bootMat, metalMat, accentMat);
    this.torso.add(this.leftArm.shoulder);
    this.torso.add(this.rightArm.shoulder);

    // Attach 3D sculpted weapon to right hand!
    this.attachHandWeapon(this.rightArm.hand, secondaryMat, metalMat, accentMat);

    this.leftLeg = this.buildLeg(-1, secondaryMat, primaryMat, bootMat, metalMat);
    this.rightLeg = this.buildLeg(1, secondaryMat, primaryMat, bootMat, metalMat);
    this.pelvis.add(this.leftLeg.hip);
    this.pelvis.add(this.rightLeg.hip);

    // Frost ring indicator when slowed by Ice Trap
    this.frostRing = new THREE.Mesh(
      new THREE.RingGeometry(0.46, 0.74, 20),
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

    // Subtle ground-level protective rune ring for P2 shield charges (keeps character silhouette crisp!)
    this.shieldAura = new THREE.Mesh(
      new THREE.TorusGeometry(0.56, 0.032, 8, 28),
      new THREE.MeshBasicMaterial({
        color: '#38bdf8',
        transparent: true,
        opacity: 0.55,
      })
    );
    this.shieldAura.rotation.x = Math.PI / 2;
    this.shieldAura.position.y = 0.08;
    this.shieldAura.visible = false;
    this.root.add(this.shieldAura);
  }

  // ==================== P2: Zelda Stylized Low-Poly Sky Ranger ====================
  private buildRangerBody(
    tunicMat: THREE.Material,
    linenMat: THREE.Material,
    glowMat: THREE.Material,
    skinMat: THREE.Material,
    leatherMat: THREE.Material,
    scarfMat: THREE.Material,
    goldMat: THREE.Material
  ): void {
    // Tapered adventurer tunic skirt around pelvis
    const skirt = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.3, 0.28, 10), tunicMat);
    skirt.position.y = -0.02;
    skirt.castShadow = true;
    this.pelvis.add(skirt);

    const skirtTrim = new THREE.Mesh(new THREE.TorusGeometry(0.295, 0.022, 6, 16), goldMat);
    skirtTrim.rotation.x = Math.PI / 2;
    skirtTrim.position.y = -0.15;
    this.pelvis.add(skirtTrim);

    // Leather belt & brass buckle
    const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.225, 0.225, 0.085, 10), leatherMat);
    belt.position.y = 0.08;
    this.pelvis.add(belt);
    const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.09, 0.06), goldMat);
    buckle.position.set(0, 0.08, -0.22);
    this.pelvis.add(buckle);

    // Sculpted athletic upper torso (Lathe/tapered cylinder)
    const chest = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.19, 0.5, 10), tunicMat);
    chest.scale.set(1.08, 1, 0.78);
    chest.position.y = 0.29;
    chest.castShadow = true;
    chest.receiveShadow = true;
    this.torso.add(chest);

    // Cream linen collar & diagonal chest strap
    const vCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.14, 8), linenMat);
    vCollar.position.set(0, 0.51, -0.02);
    this.torso.add(vCollar);

    const strap = new THREE.Mesh(new THREE.TorusGeometry(0.265, 0.032, 6, 18), leatherMat);
    strap.position.set(0, 0.31, 0);
    strap.rotation.set(0.35, 0.45, 0.72);
    this.torso.add(strap);

    // Diagonal 3D Quiver on back (+Z) filled with glowing cyan arrows!
    const quiverGrp = new THREE.Group();
    quiverGrp.position.set(-0.08, 0.32, 0.21);
    quiverGrp.rotation.set(0.14, 0.08, -0.44);

    const quiverTube = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.075, 0.52, 8), leatherMat);
    quiverTube.castShadow = true;
    quiverGrp.add(quiverTube);

    const quiverRim = new THREE.Mesh(new THREE.TorusGeometry(0.095, 0.02, 6, 12), goldMat);
    quiverRim.rotation.x = Math.PI / 2;
    quiverRim.position.y = 0.25;
    quiverGrp.add(quiverRim);

    const shaftMat = new THREE.MeshStandardMaterial({ color: '#d6b48c', roughness: 0.7 });
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2 + 0.4;
      const ax = Math.cos(ang) * 0.038;
      const az = Math.sin(ang) * 0.038;
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.22, 5), shaftMat);
      shaft.position.set(ax, 0.34, az);
      quiverGrp.add(shaft);

      const fletch = new THREE.Mesh(new THREE.ConeGeometry(0.042, 0.12, 4), glowMat);
      fletch.position.set(ax, 0.45, az);
      fletch.rotation.x = Math.PI;
      quiverGrp.add(fletch);
    }
    this.torso.add(quiverGrp);

    // Flowing multi-joint 3D scarf (neck wrap + 2 twin animated ribbon tails!)
    const scarfWrap = new THREE.Mesh(new THREE.TorusGeometry(0.175, 0.068, 8, 16), scarfMat);
    scarfWrap.rotation.x = Math.PI / 2;
    scarfWrap.position.set(0, 0.57, 0);
    scarfWrap.castShadow = true;
    this.torso.add(scarfWrap);

    const tailA = this.buildClothChain(
      new THREE.Vector3(-0.07, 0.55, 0.16),
      [0.16, 0.14, 0.12, 0.08],
      [0.24, 0.26, 0.26, 0.22],
      0.032,
      scarfMat
    );
    const tailB = this.buildClothChain(
      new THREE.Vector3(0.06, 0.53, 0.17),
      [0.13, 0.11, 0.09],
      [0.22, 0.24, 0.22],
      0.028,
      scarfMat
    );
    this.torso.add(tailA[0]);
    this.torso.add(tailB[0]);
    this.clothChains.push(tailA, tailB);

    // Sculpted Head + Blonde Hair + Iconic Pointed Adventurer Hood
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 14, 12), skinMat);
    head.scale.set(0.96, 1.02, 0.98);
    head.position.y = 0.19;
    head.castShadow = true;
    this.headGroup.add(head);

    // Expressive stylized eyes on front (-Z)
    const eyeMat = new THREE.MeshBasicMaterial({ color: '#0f172a' });
    for (const s of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.032, 8, 6), eyeMat);
      eye.scale.set(0.8, 1.25, 0.5);
      eye.position.set(s * 0.085, 0.19, -0.2);
      this.headGroup.add(eye);
    }

    // Golden-blonde side hair locks peeking from hood
    const hairMat = new THREE.MeshStandardMaterial({ color: '#facc15', roughness: 0.55 });
    for (const s of [-1, 1]) {
      const lock = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.2, 6), hairMat);
      lock.position.set(s * 0.17, 0.15, -0.09);
      lock.rotation.set(0.2, 0, s * 0.28);
      this.headGroup.add(lock);
    }
    const bangs = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.14, 5), hairMat);
    bangs.position.set(0, 0.31, -0.18);
    bangs.rotation.set(2.5, 0, 0.2);
    this.headGroup.add(bangs);

    // Stylized Pointed 3D Adventurer Hood/Cap
    const hoodDome = new THREE.Mesh(
      new THREE.SphereGeometry(0.245, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.62),
      tunicMat
    );
    hoodDome.position.set(0, 0.22, 0.02);
    hoodDome.rotation.x = -0.18;
    hoodDome.castShadow = true;
    this.headGroup.add(hoodDome);

    const hoodTailGrp = new THREE.Group();
    hoodTailGrp.position.set(0, 0.33, 0.12);
    const hoodCone = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.54, 9), tunicMat);
    hoodCone.position.set(0, 0.03, 0.22);
    hoodCone.rotation.x = Math.PI * 0.62;
    hoodCone.castShadow = true;
    hoodTailGrp.add(hoodCone);
    this.headGroup.add(hoodTailGrp);
    this.hoodTip = hoodTailGrp;
  }

  // ==================== P1: Monster Hunter Mini Chibi Armored Hunter ====================
  private buildHunterBody(
    armorMat: THREE.Material,
    leatherMat: THREE.Material,
    brassMat: THREE.Material,
    skinMat: THREE.Material,
    bootMat: THREE.Material,
    capeMat: THREE.Material,
    steelMat: THREE.Material
  ): void {
    const boneMat = new THREE.MeshStandardMaterial({ color: '#e8dcc8', roughness: 0.65 });

    // Chunky armored hip waist & plated tassets
    const hipPlate = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.31, 0.26, 10), leatherMat);
    hipPlate.position.y = -0.02;
    hipPlate.castShadow = true;
    this.pelvis.add(hipPlate);

    // Heavy segmented metal waist tassets
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.16, 0.05), armorMat);
      plate.position.set(Math.sin(ang) * 0.27, -0.08, Math.cos(ang) * 0.25);
      plate.rotation.y = ang;
      plate.rotation.x = 0.22;
      plate.castShadow = true;
      this.pelvis.add(plate);
    }

    const belt = new THREE.Mesh(new THREE.TorusGeometry(0.265, 0.045, 6, 16), bootMat);
    belt.rotation.x = Math.PI / 2;
    belt.position.y = 0.08;
    this.pelvis.add(belt);

    const buckle = new THREE.Mesh(new THREE.OctahedronGeometry(0.08, 0), brassMat);
    buckle.scale.set(1.2, 1, 0.55);
    buckle.position.set(0, 0.08, -0.27);
    this.pelvis.add(buckle);

    // Bulky heroic steel breastplate
    const chest = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.25, 0.48, 10), armorMat);
    chest.scale.set(1.06, 1, 0.88);
    chest.position.y = 0.28;
    chest.castShadow = true;
    chest.receiveShadow = true;
    this.torso.add(chest);

    // Chest ridge & brass crest
    const ridge = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.34, 0.12), steelMat);
    ridge.position.set(0, 0.3, -0.25);
    this.torso.add(ridge);

    const crest = new THREE.Mesh(new THREE.OctahedronGeometry(0.09, 0), brassMat);
    crest.position.set(0, 0.36, -0.31);
    this.torso.add(crest);

    // Crimson cloth mantle around shoulders + wide 4-joint 3D flowing cape!
    const mantle = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.085, 8, 16), capeMat);
    mantle.rotation.x = Math.PI / 2;
    mantle.position.set(0, 0.51, 0.02);
    mantle.castShadow = true;
    this.torso.add(mantle);

    const capeChain = this.buildClothChain(
      new THREE.Vector3(0, 0.49, 0.24),
      [0.44, 0.52, 0.6, 0.68],
      [0.22, 0.25, 0.26, 0.24],
      0.04,
      capeMat
    );
    this.torso.add(capeChain[0]);
    this.clothChains.push(capeChain);

    // Oversized SD Heroic Head & Horned Steel Knight Helmet!
    const face = new THREE.Mesh(new THREE.SphereGeometry(0.24, 14, 12), skinMat);
    face.position.y = 0.22;
    this.headGroup.add(face);

    // Fierce determined eyes peeking beneath visor
    const eyeMat = new THREE.MeshBasicMaterial({ color: '#18181b' });
    for (const s of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.04, 0.03), eyeMat);
      eye.position.set(s * 0.085, 0.21, -0.225);
      eye.rotation.z = -s * 0.18;
      this.headGroup.add(eye);
    }

    // Thick brushed-steel dome helmet
    const helmDome = new THREE.Mesh(
      new THREE.SphereGeometry(0.295, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.68),
      steelMat
    );
    helmDome.position.set(0, 0.25, 0.01);
    helmDome.castShadow = true;
    this.headGroup.add(helmDome);

    // Helmet rim band & center ridge
    const helmRim = new THREE.Mesh(new THREE.TorusGeometry(0.285, 0.038, 8, 18), armorMat);
    helmRim.rotation.x = Math.PI / 2;
    helmRim.position.set(0, 0.21, 0.01);
    this.headGroup.add(helmRim);

    const helmFin = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.16, 0.42), brassMat);
    helmFin.position.set(0, 0.48, 0.02);
    helmFin.castShadow = true;
    this.headGroup.add(helmFin);

    // Front slotted knight visor grille
    const visorBar = new THREE.Mesh(new THREE.CylinderGeometry(0.29, 0.27, 0.18, 12, 1, true, -0.85, 1.7), steelMat);
    visorBar.position.set(0, 0.27, -0.02);
    visorBar.rotation.y = Math.PI;
    this.headGroup.add(visorBar);

    // Iconic Twin Curved Monster-Bone Horns on left & right of helmet!
    for (const s of [-1, 1] as (-1 | 1)[]) {
      const horn = new THREE.Mesh(createCurvedHornGeometry(s), boneMat);
      horn.position.set(s * 0.24, 0.34, 0.0);
      horn.castShadow = true;
      this.headGroup.add(horn);

      const hornCollar = new THREE.Mesh(new THREE.TorusGeometry(0.095, 0.028, 6, 10), brassMat);
      hornCollar.position.set(s * 0.25, 0.34, 0.0);
      hornCollar.rotation.y = Math.PI / 2;
      this.headGroup.add(hornCollar);
    }
  }

  /**
   * Builds a multi-segment articulated 3D cloth chain (scarf tails or wide cape)
   * that waves dynamically with vertical speed, wind, and turns.
   */
  private buildClothChain(
    anchor: THREE.Vector3,
    widths: number[],
    lengths: number[],
    thickness: number,
    mat: THREE.Material
  ): THREE.Group[] {
    const chain: THREE.Group[] = [];
    let parent: THREE.Group | null = null;

    for (let i = 0; i < widths.length; i++) {
      const pivot = new THREE.Group();
      if (i === 0) {
        pivot.position.copy(anchor);
      } else {
        pivot.position.set(0, -lengths[i - 1], 0);
      }

      const segMesh = new THREE.Mesh(new THREE.BoxGeometry(widths[i], lengths[i] * 1.08, thickness), mat);
      segMesh.position.y = -lengths[i] * 0.5;
      segMesh.castShadow = true;
      pivot.add(segMesh);

      if (parent) parent.add(pivot);
      parent = pivot;
      chain.push(pivot);
    }
    return chain;
  }

  private buildArm(
    side: -1 | 1,
    primaryMat: THREE.Material,
    secondaryMat: THREE.Material,
    skinMat: THREE.Material,
    bootMat: THREE.Material,
    metalMat: THREE.Material,
    accentMat: THREE.Material
  ): ArmRig {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * this.dims.shoulderOffsetX, this.dims.shoulderY, 0);

    if (this.style === 'hunter') {
      // Chunky Monster Hunter bone-plated pauldron!
      const boneMat = new THREE.MeshStandardMaterial({ color: '#e8dcc8', roughness: 0.62 });
      const pauldron = new THREE.Mesh(
        new THREE.SphereGeometry(0.2, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.65),
        boneMat
      );
      pauldron.scale.set(1.1, 0.9, 1.15);
      pauldron.position.set(side * 0.05, 0.04, 0);
      pauldron.rotation.z = -side * 0.35;
      pauldron.castShadow = true;
      shoulder.add(pauldron);

      // Decorative bone tusks/spikes on pauldron
      for (const zOff of [-0.1, 0.1]) {
        const spike = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.14, 5), boneMat);
        spike.position.set(side * 0.16, 0.1, zOff);
        spike.rotation.z = -side * 0.95;
        shoulder.add(spike);
      }
    } else {
      // Smooth rounded ranger sleeve shoulder
      const sleeveCap = new THREE.Mesh(new THREE.SphereGeometry(0.105, 10, 8), primaryMat);
      sleeveCap.castShadow = true;
      shoulder.add(sleeveCap);
    }

    // Smooth capsule upper arm
    const upperLen = this.style === 'hunter' ? 0.24 : 0.26;
    const upperRad = this.style === 'hunter' ? 0.09 : 0.072;
    const upperArm = new THREE.Mesh(
      new THREE.CapsuleGeometry(upperRad, upperLen * 0.55, 6, 10),
      this.style === 'hunter' ? primaryMat : secondaryMat
    );
    upperArm.position.y = -upperLen * 0.52;
    upperArm.castShadow = true;
    shoulder.add(upperArm);

    const elbow = new THREE.Group();
    elbow.position.set(0, -upperLen - 0.03, 0);
    shoulder.add(elbow);

    // Smooth capsule forearm + stylized bracer/gauntlet
    const foreLen = this.style === 'hunter' ? 0.23 : 0.25;
    const foreRad = this.style === 'hunter' ? 0.095 : 0.068;
    const forearm = new THREE.Mesh(
      new THREE.CapsuleGeometry(foreRad, foreLen * 0.55, 6, 10),
      this.style === 'hunter' ? bootMat : primaryMat
    );
    forearm.position.y = -foreLen * 0.5;
    forearm.castShadow = true;
    elbow.add(forearm);

    const cuff = new THREE.Mesh(
      new THREE.TorusGeometry(foreRad * 1.1, 0.022, 6, 10),
      this.style === 'hunter' ? metalMat : accentMat
    );
    cuff.rotation.x = Math.PI / 2;
    cuff.position.y = -foreLen * 0.25;
    elbow.add(cuff);

    const hand = new THREE.Group();
    hand.position.set(0, -foreLen - 0.04, 0);
    elbow.add(hand);

    const handMesh = new THREE.Mesh(
      new THREE.SphereGeometry(this.style === 'hunter' ? 0.088 : 0.068, 10, 8),
      this.style === 'hunter' ? bootMat : skinMat
    );
    handMesh.castShadow = true;
    hand.add(handMesh);

    return { shoulder, elbow, hand, side };
  }

  private attachHandWeapon(
    hand: THREE.Group,
    secondaryMat: THREE.Material,
    metalMat: THREE.Material,
    accentMat: THREE.Material
  ): void {
    const glowMat = new THREE.MeshStandardMaterial({
      color: this.style === 'ranger' ? '#7dd3fc' : '#fbbf24',
      emissive: this.style === 'ranger' ? '#0ea5e9' : '#f97316',
      emissiveIntensity: 1.15,
      roughness: 0.2,
    });
    this.weaponGlowMat = glowMat;

    if (this.style === 'ranger') {
      // Sculpted 3D Stylized Energy Bow held in right hand!
      const bow = new THREE.Group();
      bow.position.set(0.03, -0.02, -0.06);
      bow.rotation.set(0.35, 0.15, 0.15);

      const bowCurve = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(0, 0.46, 0.12),
        new THREE.Vector3(0, 0, -0.24),
        new THREE.Vector3(0, -0.46, 0.12)
      );
      const bowLimb = new THREE.Mesh(new THREE.TubeGeometry(bowCurve, 14, 0.032, 6, false), secondaryMat);
      bowLimb.castShadow = true;
      bow.add(bowLimb);

      // Glowing crystal tips
      for (const ySign of [-1, 1]) {
        const tip = new THREE.Mesh(new THREE.OctahedronGeometry(0.055, 0), glowMat);
        tip.position.set(0, ySign * 0.45, 0.11);
        bow.add(tip);
      }

      // Glowing energy bowstring
      const str = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.9, 5), glowMat);
      str.position.set(0, 0, 0.12);
      bow.add(str);

      hand.add(bow);
    } else {
      // Monster Hunter Heavy Mechanical Arm Slinger / Hand Bowgun!
      const slinger = new THREE.Group();
      slinger.position.set(0.05, 0.02, -0.1);

      const body = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.18, 0.34), metalMat);
      body.castShadow = true;
      slinger.add(body);

      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.075, 0.2, 8), secondaryMat);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(0, 0.02, -0.22);
      slinger.add(barrel);

      // Glowing magma chamber core
      const core = new THREE.Mesh(new THREE.SphereGeometry(0.065, 8, 6), glowMat);
      core.position.set(0, 0.08, -0.06);
      slinger.add(core);

      // Side prod wings
      for (const sx of [-1, 1]) {
        const wing = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.05, 0.08), accentMat);
        wing.position.set(sx * 0.13, 0.01, -0.12);
        wing.rotation.y = sx * 0.35;
        slinger.add(wing);
      }

      hand.add(slinger);
    }
  }

  private buildLeg(
    side: -1 | 1,
    trouserMat: THREE.Material,
    armorMat: THREE.Material,
    bootMat: THREE.Material,
    metalMat: THREE.Material
  ): LegRig {
    const hip = new THREE.Group();
    hip.position.set(side * this.dims.hipOffsetX, -0.04, 0);

    const thighRad = this.style === 'hunter' ? 0.105 : 0.082;
    const thigh = new THREE.Mesh(
      new THREE.CapsuleGeometry(thighRad, Math.max(0.08, this.dims.thighLen - thighRad * 1.4), 6, 10),
      trouserMat
    );
    thigh.position.y = -this.dims.thighLen * 0.5;
    thigh.castShadow = true;
    hip.add(thigh);

    const knee = new THREE.Group();
    knee.position.set(0, -this.dims.thighLen, 0);
    hip.add(knee);

    // Sculpted knee guard
    const kneeGuard = new THREE.Mesh(
      new THREE.SphereGeometry(this.style === 'hunter' ? 0.105 : 0.078, 8, 6),
      this.style === 'hunter' ? metalMat : armorMat
    );
    kneeGuard.scale.set(1, 1.1, 0.75);
    kneeGuard.position.set(0, 0, -0.05);
    knee.add(kneeGuard);

    // Boot shaft / shin
    const shinRad = this.style === 'hunter' ? 0.102 : 0.078;
    const shin = new THREE.Mesh(
      new THREE.CapsuleGeometry(shinRad, Math.max(0.08, this.dims.shinLen - shinRad * 1.4), 6, 10),
      bootMat
    );
    shin.position.y = -this.dims.shinLen * 0.5;
    shin.castShadow = true;
    knee.add(shin);

    // Folded adventurer boot cuff
    const bootCuff = new THREE.Mesh(
      new THREE.CylinderGeometry(shinRad * 1.32, shinRad * 1.12, 0.09, 10),
      this.style === 'hunter' ? armorMat : bootMat
    );
    bootCuff.position.y = -0.09;
    knee.add(bootCuff);

    const foot = new THREE.Group();
    foot.position.set(0, -this.dims.shinLen, 0);
    knee.add(foot);

    // Rounded sculpted 3D boot sole & toe
    const sole = new THREE.Mesh(
      new THREE.CapsuleGeometry(this.style === 'hunter' ? 0.095 : 0.076, 0.15, 6, 10),
      bootMat
    );
    sole.rotation.x = Math.PI / 2;
    sole.scale.set(1.08, 1, 0.72);
    sole.position.set(0, -0.03, -0.075);
    sole.castShadow = true;
    foot.add(sole);

    return { hip, knee, foot, side };
  }

  placeImmediately(pos: THREE.Vector3, yaw: number): void {
    this.falling = false;
    this.fallTime = 0;
    this.root.rotation.set(0, -yaw, 0);
    this.worldPos.copy(pos);
    this.fromPos.copy(pos);
    this.toPos.copy(pos);
    this.currentYaw = yaw;
    this.targetYaw = yaw;
    this.stepProgress = 1;
    this.root.position.copy(pos);
  }

  startFall(sideDir: -1 | 1 = 1): void {
    if (this.falling) return;
    this.falling = true;
    this.fallTime = 0;
    this.stepProgress = 1;

    // Launch outward off the side/back of the stone staircase into the clouds!
    const lateral = new THREE.Vector3(sideDir * 4.2, 0, 2.6).applyAxisAngle(
      this.upAxis,
      -this.currentYaw
    );
    this.fallVel.set(lateral.x, 4.8, lateral.z);
    this.fallSpin.set(5.4, sideDir * 3.2, -sideDir * 6.5);
  }

  isFalling(): boolean {
    return this.falling;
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
    this.attackTimer = 0.28;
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
   * Analytic 2-Bone Leg IK solver in character's local YZ sagittal plane
   * (character faces -Z, so forward is -z, upward is +y).
   */
  private solveLegIK(leg: LegRig, footWorldPos: THREE.Vector3): void {
    const { thighLen, shinLen, hipOffsetX } = this.dims;

    // Hip world position
    this.tmpHipWorld.set(leg.side * hipOffsetX, this.pelvis.position.y - 0.04, 0);
    this.tmpHipWorld.applyAxisAngle(this.upAxis, -this.currentYaw);
    this.tmpHipWorld.add(this.worldPos);

    // Vector from hip to target foot in character local space
    this.tmpLocalTarget.copy(footWorldPos).sub(this.tmpHipWorld);
    // The IK target is the ankle. Leave the rounded boot sole resting on the tread.
    this.tmpLocalTarget.y += this.style === 'hunter' ? 0.129 : 0.11;
    this.invYawQuat.setFromAxisAngle(this.upAxis, this.currentYaw);
    this.tmpLocalTarget.applyQuaternion(this.invYawQuat);

    const forward = -this.tmpLocalTarget.z;
    const down = -this.tmpLocalTarget.y;
    const maxReach = thighLen + shinLen - 0.015;
    const minReach = 0.18;
    const dist = Math.max(minReach, Math.min(maxReach, Math.hypot(forward, down)));

    const cosKnee =
      (thighLen * thighLen + shinLen * shinLen - dist * dist) / (2 * thighLen * shinLen);
    const innerKnee = Math.acos(THREE.MathUtils.clamp(cosKnee, -1, 1));
    const kneeBend = Math.PI - innerKnee;

    const cosHipOffset =
      (thighLen * thighLen + dist * dist - shinLen * shinLen) / (2 * thighLen * dist);
    const hipOffset = Math.acos(THREE.MathUtils.clamp(cosHipOffset, -1, 1));
    const targetAngle = Math.atan2(forward, down);

    const hipPitch = targetAngle + hipOffset;
    const kneePitch = -kneeBend;

    leg.hip.rotation.x = THREE.MathUtils.clamp(hipPitch, -1.1, 1.65);
    leg.knee.rotation.x = THREE.MathUtils.clamp(kneePitch, -2.2, -0.05);
    leg.foot.rotation.x = -(leg.hip.rotation.x + leg.knee.rotation.x) * 0.72;
  }

  update(dt: number): void {
    this.idleTime += dt;
    if (this.attackTimer > 0) this.attackTimer = Math.max(0, this.attackTimer - dt);
    if (this.stumbleTimer > 0) this.stumbleTimer = Math.max(0, this.stumbleTimer - dt);
    if (this.hitTimer > 0) this.hitTimer = Math.max(0, this.hitTimer - dt);

    // Dramatic airborne tumble into the cloud sea when knocked off the stairs!
    if (this.falling) {
      this.fallTime += dt;
      this.fallVel.y -= 23.5 * dt;
      this.worldPos.addScaledVector(this.fallVel, dt);
      this.root.position.copy(this.worldPos);
      this.root.rotation.x += this.fallSpin.x * dt;
      this.root.rotation.y += this.fallSpin.y * dt;
      this.root.rotation.z += this.fallSpin.z * dt;

      // Frantic flailing arms & cycling legs in mid-air
      const flail = Math.sin(this.fallTime * 26);
      const flailCos = Math.cos(this.fallTime * 24);
      this.leftArm.shoulder.rotation.x = 2.1 + flail * 0.85;
      this.rightArm.shoulder.rotation.x = 2.1 - flail * 0.85;
      this.leftArm.shoulder.rotation.z = -0.85;
      this.rightArm.shoulder.rotation.z = 0.85;
      this.leftArm.elbow.rotation.x = 0.4;
      this.rightArm.elbow.rotation.x = 0.4;

      this.leftLeg.hip.rotation.x = 0.45 + flailCos * 0.85;
      this.rightLeg.hip.rotation.x = 0.45 - flailCos * 0.85;
      this.leftLeg.knee.rotation.x = -0.8 - Math.abs(flail) * 0.6;
      this.rightLeg.knee.rotation.x = -0.8 - Math.abs(flailCos) * 0.6;

      // Cloth/cape billows wildly upward against falling wind
      for (const chain of this.clothChains) {
        for (let s = 0; s < chain.length; s++) {
          chain[s].rotation.x = 1.15 + Math.sin(this.fallTime * 20 - s) * 0.35;
          chain[s].rotation.z = Math.cos(this.fallTime * 18 + s) * 0.3;
        }
      }
      return;
    }

    // 1. Smooth 3D Yaw Lerp (0.1 ~ 0.15s natural body turn)
    const prevYaw = this.currentYaw;
    const yawRate = 1 - Math.exp(-dt * 19.5);
    this.currentYaw = lerpAngle(this.currentYaw, this.targetYaw, yawRate);
    let yawVel = this.currentYaw - prevYaw;
    while (yawVel > Math.PI) yawVel -= Math.PI * 2;
    while (yawVel < -Math.PI) yawVel += Math.PI * 2;

    // 2. Step progression & Root trajectory
    const wasStepping = this.stepProgress < 1;
    if (wasStepping) {
      this.stepProgress = Math.min(1, this.stepProgress + dt / this.stepDuration);
    }
    const p = this.stepProgress;
    const ease = p * p * (3 - 2 * p);
    this.worldPos.lerpVectors(this.fromPos, this.toPos, ease);

    const hop = wasStepping ? Math.sin(p * Math.PI) * (this.style === 'hunter' ? 0.19 : 0.16) : 0;
    const breath = Math.sin(this.idleTime * 4.2) * 0.022;
    const stumbleDrop = this.stumbleTimer > 0 ? Math.abs(Math.sin(this.idleTime * 22)) * -0.09 : 0;
    this.pelvis.position.y = this.dims.hipHeight + 0.085 + hop + breath + stumbleDrop;

    const strideSign = this.activeFoot === 'right' ? 1 : -1;
    const climbEnergy = wasStepping ? Math.sin(p * Math.PI) : 0;
    this.pelvis.rotation.z = strideSign * climbEnergy * 0.095;
    this.pelvis.rotation.y = strideSign * (p - 0.5) * 0.17 * (wasStepping ? 1 : 0);

    // Torso forward climb lean
    let targetTorsoX = wasStepping ? -0.25 - climbEnergy * 0.12 : -0.08;
    let targetTorsoZ = -strideSign * climbEnergy * 0.075;
    if (this.stumbleTimer > 0) {
      targetTorsoX = 0.25 + Math.sin(this.idleTime * 28) * 0.16;
      targetTorsoZ = Math.sin(this.idleTime * 24) * 0.28;
    } else if (this.hitTimer > 0) {
      targetTorsoX = 0.36 * (this.hitTimer / 0.32);
    }
    this.torso.rotation.x = THREE.MathUtils.lerp(this.torso.rotation.x, targetTorsoX, 1 - Math.exp(-dt * 18));
    this.torso.rotation.z = THREE.MathUtils.lerp(this.torso.rotation.z, targetTorsoZ, 1 - Math.exp(-dt * 18));
    this.headGroup.rotation.x = -this.torso.rotation.x * 0.68;

    this.root.position.copy(this.worldPos);
    this.root.rotation.y = -this.currentYaw;

    // 3. Parabolic Foot Arcs + Analytic 2-Bone Leg IK
    const swingLeg = this.activeFoot === 'right' ? this.rightLeg : this.leftLeg;
    const stanceLeg = this.activeFoot === 'right' ? this.leftLeg : this.rightLeg;

    const rightOffset = this.rightOffset.set(this.dims.hipOffsetX, 0, 0).applyAxisAngle(
      this.upAxis,
      -this.currentYaw
    );
    const leftOffset = this.leftOffset.copy(rightOffset).negate();

    const swingLateral = swingLeg.side === 1 ? rightOffset : leftOffset;
    const stanceLateral = stanceLeg.side === 1 ? rightOffset : leftOffset;

    if (wasStepping) {
      const arcLift = Math.sin(p * Math.PI) * 0.52;
      this.tmpFootWorld.lerpVectors(this.fromPos, this.toPos, p);
      this.tmpFootWorld.y =
        Math.max(this.fromPos.y, THREE.MathUtils.lerp(this.fromPos.y, this.toPos.y, Math.pow(p, 0.72))) +
        arcLift;
      this.tmpFootWorld.add(swingLateral);
      this.solveLegIK(swingLeg, this.tmpFootWorld);

      const stanceFollow = p > 0.42 ? (p - 0.42) / 0.58 : 0;
      this.tmpFootWorld.lerpVectors(this.fromPos, this.toPos, stanceFollow * stanceFollow * (3 - 2 * stanceFollow));
      this.tmpFootWorld.y += Math.sin(stanceFollow * Math.PI) * 0.29;
      this.tmpFootWorld.add(stanceLateral);
      this.solveLegIK(stanceLeg, this.tmpFootWorld);
    } else {
      this.solveLegIK(this.leftLeg, this.tmpFootWorld.copy(this.worldPos).add(leftOffset));
      this.solveLegIK(this.rightLeg, this.tmpFootWorld.copy(this.worldPos).add(rightOffset));
    }

    // 4. Counter-swinging Arms & 3D Weapon Aiming Animation
    const swingPhase = wasStepping ? Math.sin(p * Math.PI) : 0;
    const idleSwing = Math.sin(this.idleTime * 4.2) * 0.08;
    let leftArmPitch = strideSign * swingPhase * 1.05 + idleSwing;
    let rightArmPitch = -strideSign * swingPhase * 1.05 - idleSwing;
    let leftElbowBend = 0.58 + Math.max(0, leftArmPitch) * 0.62;
    let rightElbowBend = 0.62 + Math.max(0, rightArmPitch) * 0.58;

    if (this.stumbleTimer > 0) {
      leftArmPitch = 1.2 + Math.sin(this.idleTime * 26) * 0.9;
      rightArmPitch = 1.2 - Math.sin(this.idleTime * 26) * 0.9;
      this.leftArm.shoulder.rotation.z = -0.65;
      this.rightArm.shoulder.rotation.z = 0.65;
    } else {
      this.leftArm.shoulder.rotation.z = THREE.MathUtils.lerp(this.leftArm.shoulder.rotation.z, -0.12, dt * 12);
      this.rightArm.shoulder.rotation.z = THREE.MathUtils.lerp(this.rightArm.shoulder.rotation.z, 0.12, dt * 12);
    }

    if (this.attackTimer > 0) {
      const a = this.attackTimer / 0.28;
      // Raise bow or arm slinger boldly toward the upper stairs!
      rightArmPitch = 1.68 * Math.sin(a * Math.PI);
      rightElbowBend = this.style === 'ranger' ? 0.25 : 0.42;
      if (this.style === 'ranger') {
        leftArmPitch = 1.35 * Math.sin(a * Math.PI);
        leftElbowBend = 1.1;
      }
      if (this.weaponGlowMat) {
        this.weaponGlowMat.emissiveIntensity = 1.2 + Math.sin(a * Math.PI) * 2.4;
      }
    } else if (this.weaponGlowMat) {
      this.weaponGlowMat.emissiveIntensity = THREE.MathUtils.lerp(this.weaponGlowMat.emissiveIntensity, 1.05, dt * 10);
    }

    const armSmooth = 1 - Math.exp(-dt * 22);
    this.leftArm.shoulder.rotation.x = THREE.MathUtils.lerp(this.leftArm.shoulder.rotation.x, leftArmPitch, armSmooth);
    this.rightArm.shoulder.rotation.x = THREE.MathUtils.lerp(this.rightArm.shoulder.rotation.x, rightArmPitch, armSmooth);
    this.leftArm.elbow.rotation.x = THREE.MathUtils.lerp(this.leftArm.elbow.rotation.x, leftElbowBend, armSmooth);
    this.rightArm.elbow.rotation.x = THREE.MathUtils.lerp(this.rightArm.elbow.rotation.x, rightElbowBend, armSmooth);

    // 5. Multi-joint 3D Cloth Physics (Scarf tails & Crimson Hunter Cape!)
    const windStrength = 0.28 + climbEnergy * 0.52;
    for (let cIdx = 0; cIdx < this.clothChains.length; cIdx++) {
      const chain = this.clothChains[cIdx];
      for (let s = 0; s < chain.length; s++) {
        const seg = chain[s];
        const phase = this.idleTime * (8.5 + s * 1.4) - s * 0.9 + cIdx * 1.3;
        const baseBillow = s === 0 ? 0.34 + windStrength * 0.65 : 0.08 + windStrength * 0.22;
        const waveX = Math.sin(phase) * (0.1 + s * 0.055);
        const swayZ = Math.cos(phase * 0.7) * (0.06 + s * 0.04) - THREE.MathUtils.clamp(yawVel * 5.5, -0.5, 0.5);
        seg.rotation.x = THREE.MathUtils.lerp(seg.rotation.x, baseBillow + waveX, 1 - Math.exp(-dt * 14));
        seg.rotation.z = THREE.MathUtils.lerp(seg.rotation.z, swayZ, 1 - Math.exp(-dt * 12));
      }
    }

    // Subtle Ranger hood tip bounce
    if (this.hoodTip) {
      this.hoodTip.rotation.x = -climbEnergy * 0.24 + Math.sin(this.idleTime * 7) * 0.05;
    }

    if (this.slowedVisual) {
      this.frostRing.rotation.z += dt * 2.5;
    }
    if (this.shieldVisible) {
      this.shieldAura.rotation.z += dt * 1.4;
    }
  }
}
