import * as THREE from 'three';
import { StageTheme } from '../types/game';

interface CloudCluster {
  mesh: THREE.Group;
  baseOffset: THREE.Vector3;
  driftSpeed: number;
  bobPhase: number;
  layer: 'sea' | 'mid' | 'high';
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

  constructor(scene: THREE.Scene, theme: StageTheme) {
    // 1. Atmospheric Fog
    scene.fog = new THREE.FogExp2(new THREE.Color(theme.fogColor), theme.fogDensity);

    // 2. Procedural Sky Dome with sun halo & atmospheric scattering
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
            float t1 = smoothstep(0.0, 0.35, h);
            float t2 = smoothstep(0.28, 0.92, h);
            col = mix(uHorizonColor, uMidColor, t1);
            col = mix(col, uTopColor, t2);
          } else {
            float td = smoothstep(0.0, -0.55, h);
            col = mix(uHorizonColor, uHorizonColor * 0.72 + uMidColor * 0.25, td);
          }
          // Sun disc + warm atmospheric halo
          float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
          float halo = pow(sunDot, 10.0) * 0.42;
          float glow = pow(sunDot, 96.0) * 0.85;
          float disc = smoothstep(0.9965, 0.9988, sunDot) * 1.4;
          col += uSunColor * (halo + glow + disc);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.skyDome = new THREE.Mesh(new THREE.SphereGeometry(260, 32, 24), this.skyMat);
    this.group.add(this.skyDome);

    // 3. Directional Sun Light with crisp shadows
    this.sunLight = new THREE.DirectionalLight(new THREE.Color(theme.sunColor), 2.3);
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

    // 4. Hemisphere & Rim Light
    this.hemiLight = new THREE.HemisphereLight(
      new THREE.Color(theme.ambientColor),
      new THREE.Color(theme.skyHorizon),
      1.05
    );
    scene.add(this.hemiLight);

    this.rimLight = new THREE.DirectionalLight(new THREE.Color(theme.skyHorizon), 0.75);
    this.rimLight.position.set(-20, 12, 25);
    scene.add(this.rimLight);

    // 5. Lower Cloud Sea Plane (vast rolling cloud blanket below)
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
          vDist = length(position.xz);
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
          vec2 uv = vUv * 12.0 + vec2(uTime * 0.025, uTime * 0.014);
          float n = fbm(uv);
          float n2 = fbm(uv * 1.8 - vec2(uTime * 0.018, 0.0));
          float billow = smoothstep(0.28, 0.78, n * 0.65 + n2 * 0.35);
          vec3 col = mix(mix(uShadowColor, uHorizonColor, 0.6), uCloudColor, billow);
          float edgeFade = 1.0 - smoothstep(70.0, 210.0, vDist);
          float alpha = clamp(0.45 + billow * 0.5, 0.0, 0.94) * edgeFade;
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
    this.seaPlane = new THREE.Mesh(new THREE.PlaneGeometry(420, 420), this.seaMat);
    this.seaPlane.rotation.x = -Math.PI / 2;
    this.group.add(this.seaPlane);

    // 6. Multi-layer 3D volumetric cloud clusters
    this.buildCloudLayers(theme);

    // 7. Sunlit floating air motes for altitude sensation
    const moteCount = 160;
    const motePositions = new Float32Array(moteCount * 3);
    for (let i = 0; i < moteCount; i++) {
      motePositions[i * 3] = (Math.random() - 0.5) * 46;
      motePositions[i * 3 + 1] = (Math.random() - 0.5) * 36;
      motePositions[i * 3 + 2] = (Math.random() - 0.5) * 46;
    }
    const moteGeo = new THREE.BufferGeometry();
    moteGeo.setAttribute('position', new THREE.BufferAttribute(motePositions, 3));
    const moteMat = new THREE.PointsMaterial({
      color: new THREE.Color(theme.sunColor),
      size: 0.18,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    this.motes = new THREE.Points(moteGeo, moteMat);
    this.group.add(this.motes);

    scene.add(this.group);
  }

  private buildCloudLayers(theme: StageTheme): void {
    const puffGeo = new THREE.IcosahedronGeometry(1, 2);
    const cloudMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(theme.cloudTint),
      roughness: 0.95,
      metalness: 0.0,
      flatShading: true,
      transparent: true,
      opacity: 0.9,
    });

    const createCluster = (
      x: number,
      y: number,
      z: number,
      scale: number,
      layer: 'sea' | 'mid' | 'high'
    ) => {
      const grp = new THREE.Group();
      const puffCount = layer === 'sea' ? 6 : 5;
      for (let i = 0; i < puffCount; i++) {
        const puff = new THREE.Mesh(puffGeo, cloudMat);
        const ang = (i / puffCount) * Math.PI * 2 + Math.random() * 0.6;
        const rad = i === 0 ? 0 : (0.9 + Math.random() * 1.1) * scale;
        const sx = (1.3 + Math.random() * 0.9) * scale;
        const sy = (0.55 + Math.random() * 0.35) * scale;
        const sz = (1.1 + Math.random() * 0.8) * scale;
        puff.scale.set(sx, sy, sz);
        puff.position.set(
          Math.cos(ang) * rad,
          (Math.random() - 0.35) * scale * 0.45,
          Math.sin(ang) * rad
        );
        grp.add(puff);
      }
      grp.position.set(x, y, z);
      this.group.add(grp);
      this.clouds.push({
        mesh: grp,
        baseOffset: new THREE.Vector3(x, y, z),
        driftSpeed: 0.45 + Math.random() * 0.85,
        bobPhase: Math.random() * Math.PI * 2,
        layer,
      });
    };

    // Lower sea billows (always below player)
    for (let i = 0; i < 24; i++) {
      const ang = (i / 24) * Math.PI * 2 + Math.random() * 0.25;
      const dist = 16 + Math.random() * 68;
      createCluster(
        Math.cos(ang) * dist,
        -15 - Math.random() * 10,
        Math.sin(ang) * dist,
        3.2 + Math.random() * 2.8,
        'sea'
      );
    }

    // Mid-altitude dramatic flanking clouds around the ascending stair tower
    for (let i = 0; i < 34; i++) {
      const ang = Math.random() * Math.PI * 2;
      const dist = 18 + Math.random() * 65;
      createCluster(
        Math.cos(ang) * dist,
        -6 + i * 3.4 + (Math.random() - 0.5) * 4,
        Math.sin(ang) * dist,
        2.0 + Math.random() * 2.2,
        'mid'
      );
    }

    // High distant wispy clouds
    for (let i = 0; i < 16; i++) {
      const ang = Math.random() * Math.PI * 2;
      const dist = 42 + Math.random() * 75;
      createCluster(
        Math.cos(ang) * dist,
        24 + i * 7.2,
        Math.sin(ang) * dist,
        3.5 + Math.random() * 2.4,
        'high'
      );
    }
  }

  update(dt: number, anchorPos: THREE.Vector3): void {
    this.time += dt;
    this.skyDome.position.copy(anchorPos);

    // Keep shadow-casting directional sun centered around the active action
    this.sunLight.position.copy(anchorPos).addScaledVector(this.sunDir, 42);
    this.sunLight.target.position.copy(anchorPos).add(new THREE.Vector3(0, 4, 0));
    this.sunLight.target.updateMatrixWorld();

    // Cloud sea stays gracefully below player, rising slowly with altitude
    const seaY = Math.max(-18, anchorPos.y - 24);
    this.seaPlane.position.set(anchorPos.x, seaY, anchorPos.z);
    this.seaMat.uniforms.uTime.value = this.time;

    // Update 3D clouds
    for (const c of this.clouds) {
      const driftX = Math.sin(this.time * 0.08 * c.driftSpeed + c.bobPhase) * 4.5;
      const bobY = Math.sin(this.time * 0.45 + c.bobPhase) * 0.4;
      if (c.layer === 'sea') {
        c.mesh.position.set(
          anchorPos.x + c.baseOffset.x + driftX,
          seaY + 4 + (c.baseOffset.y + 18) * 0.4 + bobY,
          anchorPos.z + c.baseOffset.z
        );
      } else {
        c.mesh.position.set(
          c.baseOffset.x + driftX + anchorPos.x * 0.25,
          c.baseOffset.y + bobY,
          c.baseOffset.z + anchorPos.z * 0.25
        );
      }
    }

    // Floating sunlit motes follow anchor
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
