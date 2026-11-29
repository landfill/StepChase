import * as THREE from 'three';

interface Particle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  gravity: number;
  startScale: number;
  endScale: number;
  spin: THREE.Vector3;
}

export class ParticleSystem {
  readonly group = new THREE.Group();
  private particles: Particle[] = [];
  private boxGeo = new THREE.BoxGeometry(0.16, 0.16, 0.16);
  private icoGeo = new THREE.IcosahedronGeometry(0.22, 0);

  constructor(scene: THREE.Scene) {
    scene.add(this.group);
  }

  spawnBurst(
    pos: THREE.Vector3,
    colorHex: string,
    count = 10,
    speed = 4.5,
    scale = 1,
    gravity = 9.5,
    shape: 'box' | 'puff' = 'box'
  ): void {
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(colorHex),
      emissive: new THREE.Color(colorHex),
      emissiveIntensity: shape === 'puff' ? 0.15 : 0.45,
      roughness: 0.7,
      transparent: true,
      opacity: 0.95,
    });

    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(shape === 'puff' ? this.icoGeo : this.boxGeo, mat.clone());
      mesh.position.copy(pos);
      const theta = Math.random() * Math.PI * 2;
      const elev = (Math.random() - 0.1) * Math.PI * 0.6;
      const spd = speed * (0.45 + Math.random() * 0.75);
      const vel = new THREE.Vector3(
        Math.cos(theta) * Math.cos(elev) * spd,
        Math.sin(elev) * spd + 1.4,
        Math.sin(theta) * Math.cos(elev) * spd
      );
      const maxLife = 0.35 + Math.random() * 0.45;
      const s = scale * (0.65 + Math.random() * 0.7);
      mesh.scale.setScalar(s);
      this.group.add(mesh);

      this.particles.push({
        mesh,
        vel,
        life: maxLife,
        maxLife,
        gravity,
        startScale: s,
        endScale: shape === 'puff' ? s * 2.2 : 0.02,
        spin: new THREE.Vector3(
          (Math.random() - 0.5) * 9,
          (Math.random() - 0.5) * 9,
          (Math.random() - 0.5) * 9
        ),
      });
    }
    mat.dispose();
  }

  spawnStepDust(pos: THREE.Vector3, tint = '#e2d9c8'): void {
    this.spawnBurst(
      new THREE.Vector3(pos.x, pos.y + 0.08, pos.z),
      tint,
      4,
      1.7,
      0.55,
      2.2,
      'puff'
    );
  }

  spawnSmokeCloud(pos: THREE.Vector3): void {
    this.spawnBurst(
      new THREE.Vector3(pos.x, pos.y + 0.9, pos.z),
      '#64748b',
      18,
      3.0,
      2.4,
      -0.8,
      'puff'
    );
  }

  update(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.group.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
        this.particles.splice(i, 1);
        continue;
      }
      p.vel.y -= p.gravity * dt;
      p.mesh.position.addScaledVector(p.vel, dt);
      p.mesh.rotation.x += p.spin.x * dt;
      p.mesh.rotation.y += p.spin.y * dt;
      p.mesh.rotation.z += p.spin.z * dt;

      const t = 1 - p.life / p.maxLife;
      const sc = THREE.MathUtils.lerp(p.startScale, p.endScale, t);
      p.mesh.scale.setScalar(Math.max(0.01, sc));
      (p.mesh.material as THREE.MeshStandardMaterial).opacity = Math.max(0, 1 - t * t);
    }
  }

  dispose(): void {
    for (const p of this.particles) {
      this.group.remove(p.mesh);
      (p.mesh.material as THREE.Material).dispose();
    }
    this.particles = [];
    this.boxGeo.dispose();
    this.icoGeo.dispose();
  }
}
