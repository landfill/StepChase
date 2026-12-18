import * as THREE from 'three';

function hash2d(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2d(xi, yi);
  const b = hash2d(xi + 1, yi);
  const c = hash2d(xi, yi + 1);
  const d = hash2d(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fbm(x: number, y: number, octaves = 4): number {
  let val = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    val += amp * valueNoise(x * freq, y * freq);
    freq *= 2.02;
    amp *= 0.5;
  }
  return val;
}

export interface StoneMaterialSet {
  albedo: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
}

/**
 * Generates warm stylized painterly limestone / ancient temple masonry textures
 * that harmonize smoothly with stylized Zelda / Monster Hunter Mini 3D characters.
 */
export function createStoneTextures(baseHex = '#ddd3be'): StoneMaterialSet {
  const size = 256;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  // Lift stone tint slightly toward warm sunlit temple limestone for cohesive fantasy palette
  // The canvas stores sRGB texels. Three converts these back to linear when sampling.
  const baseColor = new THREE.Color(baseHex).lerp(new THREE.Color('#efe7d6'), 0.18).convertLinearToSRGB();
  const br = Math.round(baseColor.r * 255);
  const bg = Math.round(baseColor.g * 255);
  const bb = Math.round(baseColor.b * 255);

  const colorImg = cCtx.createImageData(size, size);
  const bumpImg = bCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const nx = x / 42;
      const ny = y / 42;
      const n1 = fbm(nx, ny, 3);
      const n2 = fbm(nx * 2.6 + 13.7, ny * 2.6 + 5.2, 2);

      // Soft rounded edge ambient occlusion
      const edgeX = Math.min(x, size - 1 - x) / 20;
      const edgeY = Math.min(y, size - 1 - y) / 20;
      const edgeFactor = Math.min(1, Math.min(edgeX, edgeY));
      const bevelShade = 0.86 + 0.14 * edgeFactor;

      // Subtle warm painterly stone variation (clean, non-noisy)
      const shade = (0.86 + n1 * 0.2 + (n2 - 0.5) * 0.08) * bevelShade;

      // Soft stylized moss hints only in corners
      const mossNoise = fbm(nx * 2.2 + 21.0, ny * 2.2 + 3.0, 2);
      const mossAmount = edgeFactor < 0.55 && mossNoise > 0.66 ? (mossNoise - 0.66) * 1.1 : 0;

      const r = Math.min(255, Math.max(0, br * shade * (1 - mossAmount * 0.38) + 64 * mossAmount));
      const g = Math.min(255, Math.max(0, bg * shade * (1 - mossAmount * 0.16) + 128 * mossAmount));
      const b = Math.min(255, Math.max(0, bb * shade * (1 - mossAmount * 0.45) + 74 * mossAmount));

      colorImg.data[idx] = r;
      colorImg.data[idx + 1] = g;
      colorImg.data[idx + 2] = b;
      colorImg.data[idx + 3] = 255;

      const h = Math.min(255, Math.max(0, (n1 * 0.7 + n2 * 0.3) * 255 * bevelShade));
      bumpImg.data[idx] = h;
      bumpImg.data[idx + 1] = h;
      bumpImg.data[idx + 2] = h;
      bumpImg.data[idx + 3] = 255;
    }
  }

  cCtx.putImageData(colorImg, 0, 0);
  bCtx.putImageData(bumpImg, 0, 0);

  // Subtle carved temple inset border line
  cCtx.strokeStyle = 'rgba(92, 78, 60, 0.18)';
  cCtx.lineWidth = 3;
  cCtx.strokeRect(12, 12, size - 24, size - 24);

  const albedo = new THREE.CanvasTexture(colorCanvas);
  albedo.wrapS = THREE.RepeatWrapping;
  albedo.wrapT = THREE.RepeatWrapping;
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.needsUpdate = true;

  const bump = new THREE.CanvasTexture(bumpCanvas);
  bump.wrapS = THREE.RepeatWrapping;
  bump.wrapT = THREE.RepeatWrapping;
  bump.needsUpdate = true;

  return { albedo, bump };
}

export function createIceTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createRadialGradient(size / 2, size / 2, 6, size / 2, size / 2, size / 2);
  grad.addColorStop(0, '#f0f9ff');
  grad.addColorStop(0.55, '#7dd3fc');
  grad.addColorStop(1, '#0284c7');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = 'rgba(255,255,255,0.75)';
  ctx.lineWidth = 2.5;
  for (let i = 0; i < 6; i++) {
    const ang = (i / 6) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(size / 2, size / 2);
    ctx.lineTo(size / 2 + Math.cos(ang) * 52, size / 2 + Math.sin(ang) * 52);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Generates a smooth, rounded-edge stylized ancient temple stone slab using ExtrudeGeometry
 * with bevels (eliminating harsh voxel/box silhouettes while preserving hand-carved charm).
 */
export function createStylizedStairSlabGeometry(
  width: number,
  height: number,
  depth: number,
  seed: number
): THREE.BufferGeometry {
  const hw = width * 0.5;
  const hd = depth * 0.5;
  const r = Math.min(width, depth) * 0.16;

  // Rounded rectangle footprint in XZ
  const shape = new THREE.Shape();
  shape.moveTo(-hw + r, -hd);
  shape.lineTo(hw - r, -hd);
  shape.quadraticCurveTo(hw, -hd, hw, -hd + r);
  shape.lineTo(hw, hd - r);
  shape.quadraticCurveTo(hw, hd, hw - r, hd);
  shape.lineTo(-hw + r, hd);
  shape.quadraticCurveTo(-hw, hd, -hw, hd - r);
  shape.lineTo(-hw, -hd + r);
  shape.quadraticCurveTo(-hw, -hd, -hw + r, -hd);

  const bevel = Math.min(0.08, height * 0.22);
  const extrudeDepth = Math.max(0.08, height - bevel * 2);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: extrudeDepth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel * 0.9,
    bevelSegments: 3,
    curveSegments: 6,
  });

  // Rotate so extrusion lies along Y, centered cleanly with top walking surface at y = 0
  geo.rotateX(Math.PI / 2);
  geo.computeBoundingBox();
  const bb = geo.boundingBox!;
  geo.translate(0, -bb.max.y, 0);

  // Subtle hand-carved organic taper & slight weathering on lower surface (keep top flat & smooth)
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    if (y < -height * 0.45) {
      // Taper underside gently like carved temple masonry
      const taper = 0.9;
      x *= taper;
      z *= taper;
      const n = (hash2d(x * 2.3 + seed * 9.7, z * 2.3 + seed * 4.1) - 0.5) * 0.03;
      x += n;
      z += n;
    }
    pos.setXYZ(i, x, y, z);
  }

  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates a smooth stylized rounded boulder (organic displaced sphere, non-voxel).
 */
export function createStylizedBoulderGeometry(radius: number, seed: number): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(radius, 18, 14);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const len = Math.hypot(x, y, z) || 1;
    const n = fbm((x / len) * 2.2 + seed, (y / len) * 2.2 + (z / len) * 1.8, 3);
    const disp = 0.84 + n * 0.3;
    pos.setXYZ(i, x * disp, y * disp, z * disp);
  }
  geo.computeVertexNormals();
  return geo;
}
