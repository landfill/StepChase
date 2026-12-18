import * as THREE from 'three';
import { StageConfig, StairNode, StairSpecial } from '../types/game';
import { createStoneTextures, createStylizedStairSlabGeometry } from './ProceduralTextures';

export const MIN_STAIR_INDEX = -18;
export const STEP_HEIGHT = 0.62;
export const STEP_DISTANCE = 1.24;
export const ZIGZAG_ANGLE = 0.64;

export class StairBuilder {
  readonly group = new THREE.Group();
  readonly nodes: StairNode[] = [];
  readonly nodeMap = new Map<number, StairNode>();
  private stairMeshes = new Map<number, THREE.Group>();
  private arches = new Map<number, THREE.Group>();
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
    const maxIndex = targetSteps;

    let x = 0;
    let y = 0;
    let z = 0;
    let baseYaw = 0;
    let currentDir: -1 | 1 = 1;
    let straightCount = 0;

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
      }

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

      const baseWidth = special === 'narrow' ? 1.3 : 1.94;
      const baseDepth = special === 'narrow' ? 1.08 : 1.36;
      const width = baseWidth * (0.96 + r3 * 0.08);
      const depth = baseDepth * (0.96 + r1 * 0.08);
      const height = 0.42 + r2 * 0.08;

      forwardNodes.push({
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
      });
    }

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
        width: 1.94,
        depth: 1.36,
        height: 0.44,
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
      bumpScale: 0.035,
      roughness: 0.78,
      metalness: 0.05,
    });

    const narrowMat = new THREE.MeshStandardMaterial({
      map: stoneTex.albedo,
      bumpMap: stoneTex.bump,
      bumpScale: 0.04,
      color: new THREE.Color('#a5d8ff'),
      roughness: 0.55,
      metalness: 0.16,
    });

    const wobbleMat = new THREE.MeshStandardMaterial({
      map: stoneTex.albedo,
      bumpMap: stoneTex.bump,
      bumpScale: 0.05,
      color: new THREE.Color('#f0a899'),
      emissive: new THREE.Color('#7f1d1d'),
      emissiveIntensity: 0.25,
      roughness: 0.72,
    });

    const pillarMat = new THREE.MeshStandardMaterial({
      map: stoneTex.albedo,
      bumpMap: stoneTex.bump,
      bumpScale: 0.04,
      color: new THREE.Color('#cfc6b4'),
      roughness: 0.78,
      metalness: 0.06,
    });

    const goldTrimMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#f6ce6e'),
      emissive: new THREE.Color('#b47312'),
      emissiveIntensity: 0.35,
      roughness: 0.3,
      metalness: 0.72,
    });

    const turnAccentMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(this.stage.theme.accentColor),
      emissive: new THREE.Color(this.stage.theme.accentColor),
      emissiveIntensity: 0.55,
      roughness: 0.32,
      metalness: 0.35,
    });

    // Pre-build 4 smooth rounded-bevel stylized temple stone slabs
    const slabVariants = [
      createStylizedStairSlabGeometry(1, 1, 1, 1.1),
      createStylizedStairSlabGeometry(1, 1, 1, 2.7),
      createStylizedStairSlabGeometry(1, 1, 1, 4.3),
      createStylizedStairSlabGeometry(1, 1, 1, 6.9),
    ];

    // Smooth fluted temple column & rounded moldings
    const pillarShaftGeo = new THREE.CylinderGeometry(0.38, 0.52, 17, 14);
    const pillarCapGeo = new THREE.CylinderGeometry(0.68, 0.44, 0.44, 14);
    const pillarRingGeo = new THREE.TorusGeometry(0.46, 0.06, 8, 18);
    const corbelGeo = new THREE.CylinderGeometry(0.58, 0.36, 0.32, 12);
    const edgeGlowGeo = new THREE.CapsuleGeometry(0.045, 0.78, 5, 10);
    const turnBand = new THREE.BoxGeometry(1, 0.095, 0.045);
    edgeGlowGeo.rotateZ(Math.PI / 2);

    for (const node of this.nodes) {
      const grp = new THREE.Group();
      grp.position.set(node.x, node.y, node.z);

      const microRotY = (this.seededRandom(node.seed + 3) - 0.5) * 0.045;
      const microTiltZ = (this.seededRandom(node.seed + 8) - 0.5) * 0.022;
      grp.rotation.set(0, -node.yaw + microRotY, microTiltZ);

      const mat =
        node.special === 'wobble'
          ? wobbleMat
          : node.special === 'narrow'
            ? narrowMat
            : normalMat;

      // Smooth rounded-edge temple stone slab (top aligns cleanly at y = 0)
      const geo = slabVariants[Math.abs(node.index) % slabVariants.length];
      const slab = new THREE.Mesh(geo, mat);
      slab.scale.set(node.width, node.height, node.depth);
      slab.castShadow = true;
      slab.receiveShadow = true;
      grp.add(slab);

      // Sculpted rounded underside pedestal corbel
      const corbel = new THREE.Mesh(corbelGeo, pillarMat);
      corbel.position.set(0, -node.height - 0.12, 0.02);
      corbel.scale.set(node.width * 0.62, 1, node.depth * 0.6);
      corbel.castShadow = true;
      corbel.receiveShadow = true;
      grp.add(corbel);

      // Clean glowing rounded rune trim on turn steps & 10-step milestones for instant readability
      if (node.requiresTurn && node.index > 0 && node.index <= this.stage.targetSteps) {
        const strip = new THREE.Mesh(edgeGlowGeo, turnAccentMat);
        // A bevel-level stripe stays readable from below the step.
        const band = new THREE.Mesh(turnBand, turnAccentMat);
        band.position.set(0, -0.15, node.depth * 0.55);
        band.scale.x = node.width * 0.78;
        grp.add(band);
        strip.scale.x = node.width * 0.78;
        strip.position.set(0, 0.015, -node.depth * 0.4);
        grp.add(strip);
      } else if (node.index > 0 && node.index % 10 === 0 && node.index < this.stage.targetSteps) {
        const strip = new THREE.Mesh(edgeGlowGeo, goldTrimMat);
        strip.scale.x = node.width * 0.86;
        strip.position.set(0, 0.018, -node.depth * 0.4);
        grp.add(strip);
      }

      // Smooth Cylindrical Ancient Temple Pillar descending into the clouds
      if (node.hasPillar) {
        const cap = new THREE.Mesh(pillarCapGeo, pillarMat);
        cap.position.set(0, -node.height - 0.34, 0);
        cap.castShadow = true;
        cap.receiveShadow = true;
        grp.add(cap);

        const collar = new THREE.Mesh(pillarRingGeo, goldTrimMat);
        collar.rotation.x = Math.PI / 2;
        collar.position.set(0, -node.height - 0.56, 0);
        grp.add(collar);

        const shaft = new THREE.Mesh(pillarShaftGeo, pillarMat);
        shaft.position.set(0, -node.height - 9.0, 0);
        shaft.receiveShadow = true;
        grp.add(shaft);
      }

      // Sculpted Curved Classical Temple Arch framing the stairs
      if (node.hasArch) {
        // Stone landing under the arch feet remains when the runner has passed through.
        const landing = new THREE.Mesh(geo, pillarMat);
        landing.position.y = -0.018;
        landing.scale.set(3.6, 0.28, 0.86);
        landing.receiveShadow = true;
        grp.add(landing);
        const arch = this.createStylizedArch(pillarMat, goldTrimMat);
        grp.add(arch);
        this.arches.set(node.index, arch);
      }

      this.group.add(grp);
      this.stairMeshes.set(node.index, grp);
    }

    // Build grand Stylized Sky Temple Sanctuary at targetSteps
    const summitNode = this.getNode(this.stage.targetSteps);
    if (summitNode) {
      this.summitGate = this.createSummitGate(pillarMat, goldTrimMat, turnAccentMat);
      this.summitGate.position.set(summitNode.x, summitNode.y, summitNode.z);
      this.summitGate.rotation.y = -summitNode.yaw;
      this.group.add(this.summitGate);
    }
  }

  private createStylizedArch(stoneMat: THREE.Material, goldMat: THREE.Material): THREE.Group {
    const arch = new THREE.Group();
    const colGeo = new THREE.CylinderGeometry(0.21, 0.26, 3.5, 14);
    const capGeo = new THREE.CylinderGeometry(0.32, 0.22, 0.28, 14);
    const baseGeo = new THREE.CylinderGeometry(0.28, 0.34, 0.28, 14);

    for (const side of [-1, 1]) {
      const col = new THREE.Mesh(colGeo, stoneMat);
      col.position.set(side * 1.48, 1.75, 0);
      col.castShadow = true;
      col.receiveShadow = true;
      arch.add(col);

      const base = new THREE.Mesh(baseGeo, stoneMat);
      base.position.set(side * 1.48, 0.14, 0);
      arch.add(base);

      const cap = new THREE.Mesh(capGeo, goldMat);
      cap.position.set(side * 1.48, 3.5, 0);
      arch.add(cap);
    }

    // Smooth semicircular carved arch ring (not blocky boxes!)
    const arcMesh = new THREE.Mesh(new THREE.TorusGeometry(1.48, 0.22, 12, 24, Math.PI), stoneMat);
    arcMesh.position.set(0, 3.5, 0);
    arcMesh.castShadow = true;
    arch.add(arcMesh);

    // Golden keystone gem at crown of arch
    const keystone = new THREE.Mesh(new THREE.OctahedronGeometry(0.3, 0), goldMat);
    keystone.position.set(0, 4.98, 0);
    arch.add(keystone);

    return arch;
  }

  private createSummitGate(
    stoneMat: THREE.Material,
    goldMat: THREE.Material,
    accentMat: THREE.Material
  ): THREE.Group {
    const gate = new THREE.Group();

    // Smooth circular marble temple sanctuary platform
    const platform = new THREE.Mesh(new THREE.CylinderGeometry(3.3, 3.7, 0.65, 24), stoneMat);
    platform.position.set(0, -0.32, -1.6);
    platform.receiveShadow = true;
    platform.castShadow = true;
    gate.add(platform);

    const upperDeck = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.85, 0.16, 24), stoneMat);
    upperDeck.position.set(0, 0.04, -1.6);
    upperDeck.receiveShadow = true;
    gate.add(upperDeck);

    const ring = new THREE.Mesh(new THREE.TorusGeometry(2.55, 0.085, 10, 32), goldMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(0, 0.12, -1.6);
    gate.add(ring);

    // Twin classical rounded obelisk columns + sweeping golden dome arch
    const colGeo = new THREE.CylinderGeometry(0.32, 0.42, 5.2, 16);
    for (const side of [-1, 1]) {
      const col = new THREE.Mesh(colGeo, stoneMat);
      col.position.set(side * 2.15, 2.6, -1.6);
      col.castShadow = true;
      gate.add(col);

      const collar = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.07, 8, 16), goldMat);
      collar.rotation.x = Math.PI / 2;
      collar.position.set(side * 2.15, 5.1, -1.6);
      gate.add(collar);

      const orb = new THREE.Mesh(new THREE.SphereGeometry(0.34, 14, 12), goldMat);
      orb.position.set(side * 2.15, 5.55, -1.6);
      gate.add(orb);
    }

    // Grand golden curved temple arch
    const grandArch = new THREE.Mesh(new THREE.TorusGeometry(2.15, 0.28, 12, 28, Math.PI), goldMat);
    grandArch.position.set(0, 5.1, -1.6);
    grandArch.castShadow = true;
    gate.add(grandArch);

    // Floating spinning sky rune halo
    const halo = new THREE.Mesh(new THREE.TorusGeometry(1.18, 0.11, 12, 32), accentMat);
    halo.position.set(0, 3.25, -1.6);
    gate.add(halo);
    this.beaconRing = halo;

    // Soft skyward light pillar
    const beamMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#fff4c4'),
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const lightCol = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 1.35, 24, 16, 1, true), beamMat);
    lightCol.position.set(0, 12, -1.6);
    gate.add(lightCol);

    return gate;
  }

  preview(step: number): ('straight' | 'turn')[] {
    const route: ('straight' | 'turn')[] = [];
    for (let i = step + 1; i <= Math.min(step + 3, this.stage.targetSteps); i++) {
      route.push(this.getNode(i)?.requiresTurn ? 'turn' : 'straight');
    }
    return route;
  }

  getNode(index: number): StairNode | undefined {
    return this.nodeMap.get(Math.round(index));
  }

  samplePath(fractionalStep: number, outPos: THREE.Vector3): { yaw: number; nodeA: StairNode } {
    const clamped = Math.max(
      MIN_STAIR_INDEX,
      Math.min(this.stage.targetSteps, fractionalStep)
    );
    const i0 = Math.floor(clamped);
    const i1 = Math.min(this.stage.targetSteps, i0 + 1);
    const t = clamped - i0;
    const n0 = this.nodeMap.get(i0) ?? this.nodes[0];
    const n1 = this.nodeMap.get(i1) ?? n0;

    outPos.set(
      THREE.MathUtils.lerp(n0.x, n1.x, t),
      THREE.MathUtils.lerp(n0.y, n1.y, t),
      THREE.MathUtils.lerp(n0.z, n1.z, t)
    );
    let diff = n1.yaw - n0.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return { yaw: n0.yaw + diff * t, nodeA: n0 };
  }

  /** The view travels through each arch several steps after the runner. Hide only the arches behind them. */
  setViewStep(step: number): void {
    for (const [index, arch] of this.arches) arch.visible = index >= step;
  }

  update(dt: number, leaderStep: number): void {
    this.time += dt;
    if (this.beaconRing) {
      this.beaconRing.rotation.y += dt * 1.4;
      this.beaconRing.rotation.z = Math.sin(this.time * 2.0) * 0.22;
    }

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
