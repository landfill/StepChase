import * as THREE from 'three';
import { StageConfig, StairNode, StairSpecial } from '../types/game';
import { createChiseledStoneGeometry, createStoneTextures } from './ProceduralTextures';

export const MIN_STAIR_INDEX = -18;
export const STEP_HEIGHT = 0.62;
export const STEP_DISTANCE = 1.24;
export const ZIGZAG_ANGLE = 0.64; // ~36.6 degrees left or right for vivid 3D turn clarity

export class StairBuilder {
  readonly group = new THREE.Group();
  readonly nodes: StairNode[] = [];
  readonly nodeMap = new Map<number, StairNode>();
  private stairMeshes = new Map<number, THREE.Group>();
  private summitGate: THREE.Group | null = null;
  private beaconRing: THREE.Mesh | null = null;
  private time = 0;

  constructor(private stage: StageConfig) {
    this.generateNodes();
    this.buildMeshes();
  }

  private seededRandom(seed: number): number {
    const x = Math.sin(seed * 12.9898 + this.stage.id * 78.233) * 43758.5453;
    return x - Math.floor(x);
  }

  private generateNodes(): void {
    const { terrain, targetSteps } = this.stage;
    const maxIndex = targetSteps + 12;

    let x = 0;
    let y = 0;
    let z = 0;
    let baseYaw = 0; // Forward is -Z (yaw = 0 faces -Z)
    let currentDir: -1 | 1 = 1;
    let straightCount = 0;

    // Generate from 0 up to maxIndex first
    const forwardNodes: StairNode[] = [];
    for (let i = 0; i <= maxIndex; i++) {
      const r1 = this.seededRandom(i * 3.1 + 1.7);
      const r2 = this.seededRandom(i * 7.3 + 5.1);
      const r3 = this.seededRandom(i * 11.7 + 9.3);

      let requiresTurn = false;
      if (i > 1 && i <= targetSteps) {
        const mustTurn = straightCount >= terrain.maxStraightRun;
        const canTurn = straightCount >= 1;
        if (mustTurn || (canTurn && r1 < terrain.turnChance)) {
          currentDir = currentDir === 1 ? -1 : 1;
          requiresTurn = true;
          straightCount = 0;
        } else {
          straightCount++;
        }
      } else if (i > targetSteps) {
        requiresTurn = false;
      }

      // Gentle sweeping curve in 3D space so the staircase winds dramatically through the clouds
      if (i > 0) {
        baseYaw += Math.sin(i * 0.085 + this.stage.id) * terrain.curveStrength;
      }

      const stepYaw = baseYaw + currentDir * ZIGZAG_ANGLE;
      if (i > 0) {
        x += Math.sin(stepYaw) * STEP_DISTANCE;
        z -= Math.cos(stepYaw) * STEP_DISTANCE;
        y += STEP_HEIGHT;
      }

      let special: StairSpecial = 'normal';
      if (i > 18 && i < targetSteps - 4) {
        if (r2 < terrain.wobbleChance) special = 'wobble';
        else if (r2 < terrain.wobbleChance + terrain.narrowChance) special = 'narrow';
      }

      const baseWidth = special === 'narrow' ? 1.25 : 1.88;
      const baseDepth = special === 'narrow' ? 1.05 : 1.32;
      const width = baseWidth * (0.95 + r3 * 0.1);
      const depth = baseDepth * (0.95 + r1 * 0.1);
      const height = 0.44 + r2 * 0.1;

      const node: StairNode = {
        index: i,
        turnDir: currentDir,
        requiresTurn,
        x,
        y,
        z,
        yaw: stepYaw,
        width,
        depth,
        height,
        special,
        seed: i * 1.37 + this.stage.id * 19.1,
        hasPillar: i > 0 && i % terrain.pillarInterval === 0,
        hasArch: i > 8 && i < targetSteps - 4 && i % terrain.archInterval === 0,
        wobblePhase: r1 * Math.PI * 2,
        wobbleBroken: false,
      };
      forwardNodes.push(node);
    }

    // Generate negative indices below 0 so chaser mobs climb out of the clouds
    const backwardNodes: StairNode[] = [];
    let bx = 0;
    let by = 0;
    let bz = 0;
    const backYaw = ZIGZAG_ANGLE;
    for (let i = -1; i >= MIN_STAIR_INDEX; i--) {
      bx -= Math.sin(backYaw) * STEP_DISTANCE;
      bz += Math.cos(backYaw) * STEP_DISTANCE;
      by -= STEP_HEIGHT;
      backwardNodes.unshift({
        index: i,
        turnDir: 1,
        requiresTurn: false,
        x: bx,
        y: by,
        z: bz,
        yaw: backYaw,
        width: 1.9,
        depth: 1.34,
        height: 0.48,
        special: 'normal',
        seed: Math.abs(i) * 2.13,
        hasPillar: Math.abs(i) % 6 === 0,
        hasArch: false,
        wobblePhase: 0,
        wobbleBroken: false,
      });
    }

    const all = [...backwardNodes, ...forwardNodes];
    for (const n of all) {
      this.nodes.push(n);
      this.nodeMap.set(n.index, n);
    }
  }

  private buildMeshes(): void {
    const stoneTex = createStoneTextures(this.stage.theme.stoneTint);
    const normalMat = new THREE.MeshStandardMaterial({
      map: stoneTex.albedo,
      bumpMap: stoneTex.bump,
      bumpScale: 0.06,
      roughness: 0.88,
      metalness: 0.04,
    });

    const narrowMat = new THREE.MeshStandardMaterial({
      map: stoneTex.albedo,
      bumpMap: stoneTex.bump,
      bumpScale: 0.07,
      color: new THREE.Color('#9ec5e8'),
      roughness: 0.72,
      metalness: 0.14,
    });

    const wobbleMat = new THREE.MeshStandardMaterial({
      map: stoneTex.albedo,
      bumpMap: stoneTex.bump,
      bumpScale: 0.08,
      color: new THREE.Color('#d99382'),
      emissive: new THREE.Color('#6b1d12'),
      emissiveIntensity: 0.28,
      roughness: 0.84,
    });

    const pillarMat = new THREE.MeshStandardMaterial({
      map: stoneTex.albedo,
      bumpMap: stoneTex.bump,
      bumpScale: 0.07,
      color: new THREE.Color('#9e998e'),
      roughness: 0.92,
      metalness: 0.02,
    });

    const goldTrimMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#f5c96b'),
      emissive: new THREE.Color('#b87914'),
      emissiveIntensity: 0.35,
      roughness: 0.35,
      metalness: 0.65,
    });

    const turnAccentMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(this.stage.theme.accentColor),
      emissive: new THREE.Color(this.stage.theme.accentColor),
      emissiveIntensity: 0.45,
      roughness: 0.4,
    });

    // Pre-build 4 chiseled stone geometry variants for organic handmade look
    const variants = [
      createChiseledStoneGeometry(1, 1, 1, 1.1, 0.09),
      createChiseledStoneGeometry(1, 1, 1, 2.7, 0.1),
      createChiseledStoneGeometry(1, 1, 1, 4.3, 0.08),
      createChiseledStoneGeometry(1, 1, 1, 6.9, 0.09),
    ];

    const pillarShaftGeo = new THREE.CylinderGeometry(0.42, 0.58, 16, 8);
    const pillarCapGeo = new THREE.CylinderGeometry(0.72, 0.5, 0.55, 8);
    const corbelGeo = new THREE.BoxGeometry(0.82, 0.32, 0.72);
    const edgeStripGeo = new THREE.BoxGeometry(0.86, 0.05, 0.09);

    for (const node of this.nodes) {
      const grp = new THREE.Group();
      grp.position.set(node.x, node.y, node.z);

      // Slight organic rotation variance per stone block
      const microRotY = (this.seededRandom(node.seed + 3) - 0.5) * 0.07;
      const microTiltZ = (this.seededRandom(node.seed + 8) - 0.5) * 0.035;
      grp.rotation.set(0, -node.yaw + microRotY, microTiltZ);

      const mat =
        node.special === 'wobble'
          ? wobbleMat
          : node.special === 'narrow'
            ? narrowMat
            : normalMat;

      // Main chiseled stone block (top surface aligns cleanly at local y = 0)
      const geo = variants[Math.abs(node.index) % variants.length];
      const block = new THREE.Mesh(geo, mat);
      block.scale.set(node.width, node.height, node.depth);
      block.position.y = -node.height * 0.5;
      block.castShadow = true;
      block.receiveShadow = true;
      grp.add(block);

      // Underside stone corbel for architectural thickness
      const corbel = new THREE.Mesh(corbelGeo, pillarMat);
      corbel.position.set(0, -node.height - 0.14, 0.04);
      corbel.scale.set(node.width * 0.65, 1, node.depth * 0.65);
      corbel.castShadow = true;
      corbel.receiveShadow = true;
      grp.add(corbel);

      // Subtle glowing rune edge on turn steps & milestone steps for clear 3D readability
      if (node.requiresTurn && node.index > 0 && node.index <= this.stage.targetSteps) {
        const strip = new THREE.Mesh(edgeStripGeo, turnAccentMat);
        strip.scale.x = node.width * 0.8;
        strip.position.set(0, 0.015, -node.depth * 0.42);
        grp.add(strip);
      } else if (node.index > 0 && node.index % 10 === 0 && node.index < this.stage.targetSteps) {
        const strip = new THREE.Mesh(edgeStripGeo, goldTrimMat);
        strip.scale.x = node.width * 0.9;
        strip.position.set(0, 0.018, -node.depth * 0.42);
        grp.add(strip);
      }

      // Intermittent Stone Pillar descending into the clouds
      if (node.hasPillar) {
        const cap = new THREE.Mesh(pillarCapGeo, pillarMat);
        cap.position.set(0, -node.height - 0.35, 0);
        cap.castShadow = true;
        cap.receiveShadow = true;
        grp.add(cap);

        const shaft = new THREE.Mesh(pillarShaftGeo, pillarMat);
        shaft.position.set(0, -node.height - 8.5, 0);
        shaft.castShadow = false;
        shaft.receiveShadow = true;
        grp.add(shaft);
      }

      // Intermittent Stone Arch framing the staircase
      if (node.hasArch) {
        const arch = this.createStoneArch(pillarMat, goldTrimMat);
        arch.position.set(0, 0, 0);
        grp.add(arch);
      }

      this.group.add(grp);
      this.stairMeshes.set(node.index, grp);
    }

    // Build grand Summit Temple Gate at targetSteps
    const summitNode = this.getNode(this.stage.targetSteps);
    if (summitNode) {
      this.summitGate = this.createSummitGate(pillarMat, goldTrimMat, turnAccentMat);
      this.summitGate.position.set(summitNode.x, summitNode.y, summitNode.z);
      this.summitGate.rotation.y = -summitNode.yaw;
      this.group.add(this.summitGate);
    }
  }

  private createStoneArch(stoneMat: THREE.Material, goldMat: THREE.Material): THREE.Group {
    const arch = new THREE.Group();
    const colGeo = new THREE.BoxGeometry(0.42, 3.6, 0.46);
    const leftCol = new THREE.Mesh(colGeo, stoneMat);
    leftCol.position.set(-1.38, 1.5, 0);
    leftCol.castShadow = true;
    leftCol.receiveShadow = true;
    arch.add(leftCol);

    const rightCol = new THREE.Mesh(colGeo, stoneMat);
    rightCol.position.set(1.38, 1.5, 0);
    rightCol.castShadow = true;
    rightCol.receiveShadow = true;
    arch.add(rightCol);

    // Curved arch lintel segments
    const segCount = 7;
    const segGeo = new THREE.BoxGeometry(0.56, 0.44, 0.52);
    for (let i = 0; i < segCount; i++) {
      const t = i / (segCount - 1);
      const ang = Math.PI * t;
      const seg = new THREE.Mesh(segGeo, i === 3 ? goldMat : stoneMat);
      seg.position.set(-Math.cos(ang) * 1.38, 3.25 + Math.sin(ang) * 0.95, 0);
      seg.rotation.z = ang - Math.PI / 2;
      seg.castShadow = true;
      arch.add(seg);
    }

    return arch;
  }

  private createSummitGate(
    stoneMat: THREE.Material,
    goldMat: THREE.Material,
    accentMat: THREE.Material
  ): THREE.Group {
    const gate = new THREE.Group();

    // Wide sanctuary platform
    const platform = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.6, 0.7, 10), stoneMat);
    platform.position.set(0, -0.35, -1.2);
    platform.receiveShadow = true;
    platform.castShadow = true;
    gate.add(platform);

    const ring = new THREE.Mesh(new THREE.TorusGeometry(2.5, 0.09, 8, 24), goldMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(0, 0.04, -1.2);
    gate.add(ring);

    // Twin grand obelisk columns
    const colGeo = new THREE.BoxGeometry(0.65, 5.4, 0.65);
    for (const side of [-1, 1]) {
      const col = new THREE.Mesh(colGeo, stoneMat);
      col.position.set(side * 2.1, 2.7, -1.2);
      col.castShadow = true;
      gate.add(col);

      const cap = new THREE.Mesh(new THREE.OctahedronGeometry(0.45, 0), goldMat);
      cap.position.set(side * 2.1, 5.8, -1.2);
      gate.add(cap);
    }

    // Crown beam
    const beam = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.68, 0.85), goldMat);
    beam.position.set(0, 5.3, -1.2);
    beam.castShadow = true;
    gate.add(beam);

    // Floating spinning summit halo
    const halo = new THREE.Mesh(new THREE.TorusGeometry(1.15, 0.12, 10, 28), accentMat);
    halo.position.set(0, 3.1, -1.2);
    gate.add(halo);
    this.beaconRing = halo;

    // Skyward light beam
    const beamMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#fff1b8'),
      transparent: true,
      opacity: 0.18,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const lightCol = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 1.4, 24, 12, 1, true), beamMat);
    lightCol.position.set(0, 12, -1.2);
    gate.add(lightCol);

    return gate;
  }

  getNode(index: number): StairNode | undefined {
    return this.nodeMap.get(Math.round(index));
  }

  /**
   * Smoothly interpolates world position & yaw along fractional stair indices
   * (used for sliding boulders, rolling projectiles, smooth mobs, and camera lookahead).
   */
  samplePath(fractionalStep: number, outPos: THREE.Vector3): { yaw: number; nodeA: StairNode } {
    const clamped = Math.max(
      MIN_STAIR_INDEX,
      Math.min(this.stage.targetSteps + 10, fractionalStep)
    );
    const i0 = Math.floor(clamped);
    const i1 = Math.min(this.stage.targetSteps + 10, i0 + 1);
    const t = clamped - i0;
    const n0 = this.nodeMap.get(i0) ?? this.nodes[0];
    const n1 = this.nodeMap.get(i1) ?? n0;

    outPos.set(
      THREE.MathUtils.lerp(n0.x, n1.x, t),
      THREE.MathUtils.lerp(n0.y, n1.y, t),
      THREE.MathUtils.lerp(n0.z, n1.z, t)
    );
    // Shortest-angle yaw lerp
    let diff = n1.yaw - n0.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return { yaw: n0.yaw + diff * t, nodeA: n0 };
  }

  update(dt: number, leaderStep: number): void {
    this.time += dt;
    if (this.beaconRing) {
      this.beaconRing.rotation.y += dt * 1.4;
      this.beaconRing.rotation.z = Math.sin(this.time * 2.0) * 0.25;
    }

    // Animate wobbling steps near the players
    for (const node of this.nodes) {
      if (node.special !== 'wobble') continue;
      if (Math.abs(node.index - leaderStep) > 25) continue;
      const mesh = this.stairMeshes.get(node.index);
      if (!mesh) continue;
      const shake = Math.sin(this.time * 7.5 + node.wobblePhase) * 0.08;
      const dip = Math.sin(this.time * 4.2 + node.wobblePhase) * 0.06;
      mesh.rotation.z = shake;
      mesh.position.y = node.y + dip;
    }
  }

  dispose(): void {
    this.group.traverse((obj) => {
      if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
      const mat = (obj as THREE.Mesh).material;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else if (mat) mat.dispose();
    });
  }
}
