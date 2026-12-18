import * as THREE from 'three';
import { StageTheme, StairNode } from '../types/game';

interface CloudCluster {
  mesh: THREE.Group;
  baseOffset: THREE.Vector3;
  driftSpeed: number;
  bobPhase: number;
  layer: 'sea' | 'flank' | 'distant';
}

export class SkyAndClouds {
  readonly group = new THREE.Group();
  readonly sunLight: THREE.DirectionalLight;
  readonly hemiLight: THREE.HemisphereLight;
  readonly rimLight: THREE.DirectionalLight;

  private skyDome: THREE.Mesh;
  private skyMat: THREE.ShaderMaterial;
  private clouds: CloudCluster[] = [];
  private seaPlane: THREE.Mesh;
  private seaMat: THREE.ShaderMaterial;
  private motes: THREE.Points;
  private sunDir = new THREE.Vector3(0.45, 0.72, -0.52).normalize();
  private time = 0;

  constructor(scene: THREE.Scene, theme: StageTheme, stairNodes: StairNode[] = []) {
    // 1. Gentle Atmospheric Fog (keeps forward stairs crystal-clear while softening far horizons)
    scene.fog = new THREE.FogExp2(new THREE.Color(theme.fogColor), theme.fogDensity * 0.78);

    // 2. Procedural Sky Dome with warm sunlit gradient & halo
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTopColor: { value: new THREE.Color(theme.skyTop) },
        uMidColor: { value: new THREE.Color(theme.skyMid) },
        uHorizonColor: { value: new THREE.Color(theme.skyHorizon) },
        uSunColor: { value: new THREE.Color(theme.sunColor) },
        uSunDir: { value: this.sunDir.clone() },
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorldDir;
        void main() {
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uTopColor;
        uniform vec3 uMidColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uSunColor;
        uniform vec3 uSunDir;
        varying vec3 vWorldDir;
        void main() {
          vec3 dir = normalize(vWorldDir);
          float h = dir.y;
          vec3 col;
          if (h >= 0.0) {
            float t1 = smoothstep(-0.05, 0.34, h);
            float t2 = smoothstep(0.28, 0.92, h);
            col = mix(uHorizonColor, uMidColor, t1);
            col = mix(col, uTopColor, t2);
          } else {
            float td = smoothstep(0.0, 0.55, -h);
            col = mix(uHorizonColor, uHorizonColor * 0.76 + uMidColor * 0.24, td);
          }
          float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
          float halo = pow(sunDot, 10.0) * 0.42;
          float glow = pow(sunDot, 96.0) * 0.85;
          float disc = smoothstep(0.9965, 0.9988, sunDot) * 1.4;
          col += uSunColor * (halo + glow + disc);
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
        }
      `,
    });
    this.skyDome = new THREE.Mesh(new THREE.SphereGeometry(280, 32, 24), this.skyMat);
    this.group.add(this.skyDome);

    // 3. Directional Sun Light with crisp shadows
    this.sunLight = new THREE.DirectionalLight(new THREE.Color(theme.sunColor), 2.35);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 110;
    const d = 28;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.03;
    scene.add(this.sunLight);
    scene.add(this.sunLight.target);

    // 4. Hemisphere & Rim Light for smooth stylized character & stone shading
    this.hemiLight = new THREE.HemisphereLight(
      new THREE.Color(theme.ambientColor),
      new THREE.Color(theme.skyHorizon).lerp(new THREE.Color(theme.skyMid), 0.36),
      1.48
    );
    scene.add(this.hemiLight);

    this.rimLight = new THREE.DirectionalLight(new THREE.Color(theme.skyHorizon), 1.1);
    this.rimLight.position.set(-20, 14, 25);
    scene.add(this.rimLight);

    // 5. Lower Cloud Sea Plane (vast rolling cloud ocean strictly far below player)
    this.seaMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uCloudColor: { value: new THREE.Color(theme.cloudTint) },
        uShadowColor: { value: new THREE.Color(theme.skyMid) },
        uHorizonColor: { value: new THREE.Color(theme.fogColor) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying float vDist;
        void main() {
          vUv = uv;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vDist = length(position.xy);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uCloudColor;
        uniform vec3 uShadowColor;
        uniform vec3 uHorizonColor;
        varying vec2 vUv;
        varying float vDist;

        float hash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
        }
        float noise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
            mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }
        float fbm(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          for (int i = 0; i < 4; i++) {
            v += a * noise(p);
            p *= 2.05;
            a *= 0.5;
          }
          return v;
        }
        void main() {
          vec2 uv = vUv * 12.0 + vec2(uTime * 0.022, uTime * 0.012);
          float n = fbm(uv);
          float n2 = fbm(uv * 1.8 - vec2(uTime * 0.015, 0.0));
          float billow = smoothstep(0.28, 0.78, n * 0.65 + n2 * 0.35);
          vec3 col = mix(mix(uShadowColor, uHorizonColor, 0.62), uCloudColor, billow);
          float edgeFade = 1.0 - smoothstep(75.0, 220.0, vDist);
          float alpha = clamp(0.48 + billow * 0.48, 0.0, 0.94) * edgeFade;
          gl_FragColor = vec4(col, alpha);
          #include <colorspace_fragment>
        }
      `,
    });
    this.seaPlane = new THREE.Mesh(new THREE.PlaneGeometry(460, 460), this.seaMat);
    this.seaPlane.rotation.x = -Math.PI / 2;
    this.group.add(this.seaPlane);

    // 6. Smooth Sculpted Stylized Fluffy Clouds strictly outside the staircase corridor!
    this.buildSmoothCloudLayers(theme, stairNodes);

    // 7. Soft circular glowing sky motes / stars (radial glow texture prevents WebGL square points!)
    const moteCount = 120;
    const motePositions = new Float32Array(moteCount * 3);
    for (let i = 0; i < moteCount; i++) {
      // Keep motes outside a 10-unit inner radius so they never loom huge right in front of the camera
      const angle = Math.random() * Math.PI * 2;
      const radius = 12 + Math.random() * 34;
      motePositions[i * 3] = Math.cos(angle) * radius;
      motePositions[i * 3 + 1] = (Math.random() - 0.35) * 32;
      motePositions[i * 3 + 2] = Math.sin(angle) * radius;
    }
    const moteGeo = new THREE.BufferGeometry();
    moteGeo.setAttribute('position', new THREE.BufferAttribute(motePositions, 3));
    const moteMat = new THREE.PointsMaterial({
      color: new THREE.Color(theme.sunColor),
      map: this.createSoftCircleTexture(),
      size: 0.42,
      transparent: true,
      opacity: 0.72,
      alphaTest: 0.02,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.motes = new THREE.Points(moteGeo, moteMat);
    this.group.add(this.motes);

    scene.add(this.group);
  }

  private createSoftCircleTexture(): THREE.CanvasTexture {
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const half = size / 2;
    const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
    grad.addColorStop(0.28, 'rgba(255, 252, 235, 0.85)');
    grad.addColorStop(0.62, 'rgba(255, 245, 210, 0.25)');
    grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  /**
   * Checks whether a candidate 3D cloud position stays safely outside the staircase & camera sightline.
   */
  private isSafeFromStairs(x: number, y: number, z: number, minRadius: number, stairNodes: StairNode[]): boolean {
    if (stairNodes.length === 0) return true;
    const minSq = minRadius * minRadius;
    for (let i = 0; i < stairNodes.length; i += 2) {
      const n = stairNodes[i];
      if (Math.abs(n.y - y) > 16) continue;
      const dx = n.x - x;
      const dz = n.z - z;
      if (dx * dx + dz * dz < minSq) return false;
    }
    return true;
  }

  private buildSmoothCloudLayers(theme: StageTheme, stairNodes: StairNode[]): void {
    // Smooth high-segment spheres (NOT flat-shaded polyhedra) for soft painterly Ghibli/Zelda clouds!
    const puffGeo = new THREE.SphereGeometry(1, 16, 12);
    const cloudTopMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(theme.cloudTint),
      emissive: new THREE.Color(theme.cloudTint),
      emissiveIntensity: 0.14,
      roughness: 0.92,
      metalness: 0.0,
      flatShading: false,
    });
    const cloudBaseMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(theme.cloudTint).lerp(new THREE.Color(theme.skyMid), 0.18),
      roughness: 0.95,
      metalness: 0.0,
      flatShading: false,
    });

    const createFluffyCluster = (
      x: number,
      y: number,
      z: number,
      scale: number,
      layer: 'sea' | 'flank' | 'distant'
    ) => {
      const grp = new THREE.Group();

      // Flat wide base pillows + billowy rounded cumulus domes on top
      const basePuffs = [
        { ox: 0, oy: -0.15, oz: 0, sx: 1.9, sy: 0.72, sz: 1.5 },
        { ox: -1.15, oy: -0.22, oz: 0.2, sx: 1.35, sy: 0.62, sz: 1.2 },
        { ox: 1.2, oy: -0.2, oz: -0.15, sx: 1.4, sy: 0.65, sz: 1.25 },
      ];
      for (const p of basePuffs) {
        const mesh = new THREE.Mesh(puffGeo, cloudBaseMat);
        mesh.position.set(p.ox * scale, p.oy * scale, p.oz * scale);
        mesh.scale.set(p.sx * scale, p.sy * scale, p.sz * scale);
        grp.add(mesh);
      }

      const topPuffs = [
        { ox: -0.35, oy: 0.42, oz: 0.05, sx: 1.25, sy: 1.0, sz: 1.15 },
        { ox: 0.55, oy: 0.34, oz: -0.1, sx: 1.12, sy: 0.88, sz: 1.05 },
        { ox: -1.0, oy: 0.12, oz: -0.15, sx: 0.92, sy: 0.72, sz: 0.9 },
        { ox: 1.1, oy: 0.14, oz: 0.18, sx: 0.88, sy: 0.68, sz: 0.85 },
      ];
      for (const p of topPuffs) {
        const mesh = new THREE.Mesh(puffGeo, cloudTopMat);
        mesh.position.set(p.ox * scale, p.oy * scale, p.oz * scale);
        mesh.scale.set(p.sx * scale, p.sy * scale, p.sz * scale);
        grp.add(mesh);
      }

      grp.rotation.y = Math.random() * Math.PI * 2;
      grp.position.set(x, y, z);
      this.group.add(grp);
      this.clouds.push({
        mesh: grp,
        baseOffset: new THREE.Vector3(x, y, z),
        driftSpeed: 0.3 + Math.random() * 0.45,
        bobPhase: Math.random() * Math.PI * 2,
        layer,
      });
    };

    // 1. Lower cloud sea pillows (always strictly far BELOW the player's feet!)
    for (let i = 0; i < 22; i++) {
      const ang = (i / 22) * Math.PI * 2 + Math.random() * 0.25;
      const dist = 20 + Math.random() * 72;
      createFluffyCluster(
        Math.cos(ang) * dist,
        -20 - Math.random() * 8,
        Math.sin(ang) * dist,
        3.4 + Math.random() * 2.6,
        'sea'
      );
    }

    // 2. Flanking scenic clouds placed STRICTLY to the far left/right of the stair corridor (never blocking stairs!)
    if (stairNodes.length > 0) {
      const stepStride = Math.max(6, Math.floor(stairNodes.length / 26));
      for (let idx = 4; idx < stairNodes.length; idx += stepStride) {
        const node = stairNodes[idx];
        const side = Math.floor(idx / stepStride) % 2 === 0 ? 1 : -1;
        // Perpendicular vector to stair direction
        const perpX = Math.cos(node.yaw);
        const perpZ = Math.sin(node.yaw);
        const lateralDist = 26 + Math.random() * 34;
        const cx = node.x + perpX * side * lateralDist;
        const cz = node.z + perpZ * side * lateralDist;
        const cy = node.y - 3 + (Math.random() - 0.5) * 6;
        const scale = 2.4 + Math.random() * 2.2;

        // Guarantee zero overlap with any curving part of the staircase (keep-out radius >= 22)
        if (this.isSafeFromStairs(cx, cy, cz, 22, stairNodes)) {
          createFluffyCluster(cx, cy, cz, scale, 'flank');
        }
      }
    }

    // 3. Distant horizon cumulus banks (far away, purely scenic backdrop)
    for (let i = 0; i < 16; i++) {
      const ang = (i / 16) * Math.PI * 2 + Math.random() * 0.2;
      const dist = 78 + Math.random() * 60;
      const cx = Math.cos(ang) * dist;
      const cz = Math.sin(ang) * dist;
      const cy = 12 + i * 5.2;
      if (this.isSafeFromStairs(cx, cy, cz, 32, stairNodes)) {
        createFluffyCluster(cx, cy, cz, 4.2 + Math.random() * 2.6, 'distant');
      }
    }
  }

  update(dt: number, anchorPos: THREE.Vector3): void {
    this.time += dt;
    this.skyDome.position.copy(anchorPos);

    this.sunLight.position.copy(anchorPos).addScaledVector(this.sunDir, 42);
    this.sunLight.target.position.copy(anchorPos);
    this.sunLight.target.position.y += 4;
    this.sunLight.target.updateMatrixWorld();

    // Lower cloud sea stays well below player (never rises near current stairs!)
    const seaY = Math.max(-24, anchorPos.y - 26);
    this.seaPlane.position.set(anchorPos.x, seaY, anchorPos.z);
    this.seaMat.uniforms.uTime.value = this.time;

    for (const c of this.clouds) {
      // Gentle drift bounded within ±2.2 units so flanking clouds never wander into the stair corridor
      const driftX = Math.sin(this.time * 0.09 * c.driftSpeed + c.bobPhase) * 2.1;
      const bobY = Math.sin(this.time * 0.42 + c.bobPhase) * 0.35;
      if (c.layer === 'sea') {
        c.mesh.position.set(
          anchorPos.x + c.baseOffset.x + driftX,
          seaY + 3.5 + (c.baseOffset.y + 20) * 0.35 + bobY,
          anchorPos.z + c.baseOffset.z
        );
      } else {
        c.mesh.position.set(
          c.baseOffset.x + driftX,
          c.baseOffset.y + bobY,
          c.baseOffset.z
        );
      }
    }

    this.motes.position.set(anchorPos.x, anchorPos.y + 4, anchorPos.z);
    this.motes.rotation.y += dt * 0.03;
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
