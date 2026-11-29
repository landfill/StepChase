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

export function createStoneTextures(baseHex = '#c6bfb0'): StoneMaterialSet {
  const size = 256;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  const baseColor = new THREE.Color(baseHex);
  const br = Math.round(baseColor.r * 255);
  const bg = Math.round(baseColor.g * 255);
  const bb = Math.round(baseColor.b * 255);

  const colorImg = cCtx.createImageData(size, size);
  const bumpImg = bCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const nx = x / 32;
      const ny = y / 32;
      const n1 = fbm(nx, ny, 4);
      const n2 = fbm(nx * 3.4 + 13.7, ny * 3.4 + 5.2, 3);
      const grain = (hash2d(x, y) - 0.5) * 0.08;

      // Subtle chipped stone bevel near border
      const edgeX = Math.min(x, size - 1 - x) / 14;
      const edgeY = Math.min(y, size - 1 - y) / 14;
      const edgeFactor = Math.min(1, Math.min(edgeX, edgeY));
      const bevelShade = 0.78 + 0.22 * edgeFactor;

      // Subtle cracks
      const crackField = Math.abs(fbm(nx * 2.1 + 4.1, ny * 2.1 + 9.3, 3) - 0.5);
      const crackMask = crackField < 0.018 ? 0.55 : 1.0;

      // Subtle moss / lichen flecks near edges
      const mossNoise = fbm(nx * 2.5 + 21.0, ny * 2.5 + 3.0, 3);
      const mossAmount = edgeFactor < 0.85 && mossNoise > 0.64 ? (mossNoise - 0.64) * 1.4 : 0;

      const shade = (0.74 + n1 * 0.36 + (n2 - 0.5) * 0.14 + grain) * bevelShade * crackMask;
      const r = Math.min(255, Math.max(0, br * shade * (1 - mossAmount * 0.45) + 52 * mossAmount));
      const g = Math.min(255, Math.max(0, bg * shade * (1 - mossAmount * 0.25) + 92 * mossAmount));
      const b = Math.min(255, Math.max(0, bb * shade * (1 - mossAmount * 0.55) + 46 * mossAmount));

      colorImg.data[idx] = r;
      colorImg.data[idx + 1] = g;
      colorImg.data[idx + 2] = b;
      colorImg.data[idx + 3] = 255;

      const h = Math.min(255, Math.max(0, (n1 * 0.65 + n2 * 0.35) * 255 * bevelShade * crackMask));
      bumpImg.data[idx] = h;
      bumpImg.data[idx + 1] = h;
      bumpImg.data[idx + 2] = h;
      bumpImg.data[idx + 3] = 255;
    }
  }

  cCtx.putImageData(colorImg, 0, 0);
  bCtx.putImageData(bumpImg, 0, 0);

  // Carved subtle masonry seam lines
  cCtx.strokeStyle = 'rgba(40,35,30,0.22)';
  cCtx.lineWidth = 2;
  cCtx.strokeRect(5, 5, size - 10, size - 10);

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
  grad.addColorStop(0, '#e0f7ff');
  grad.addColorStop(0.6, '#7dd3fc');
  grad.addColorStop(1, '#0284c7');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = 'rgba(255,255,255,0.65)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(size / 2, size / 2);
    ctx.lineTo(size / 2 + Math.cos(ang) * 54, size / 2 + Math.sin(ang) * 54);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Generates a chiseled, rough-hewn stone block BufferGeometry with beveled edges
 * and subtle organic vertex displacement so stairs never look like flat boxes.
 */
export function createChiseledStoneGeometry(
  width: number,
  height: number,
  depth: number,
  seed: number,
  bevel = 0.08
): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(width, height, depth, 4, 2, 4);
  const pos = geo.attributes.position;
  const hw = width * 0.5;
  const hh = height * 0.5;
  const hd = depth * 0.5;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const ax = Math.abs(x) / hw;
    const ay = Math.abs(y) / hh;
    const az = Math.abs(z) / hd;

    // Bevel corners & upper edges
    if (ay > 0.85 && (ax > 0.85 || az > 0.85)) {
      x *= 1 - bevel * 0.65;
      z *= 1 - bevel * 0.65;
      y -= bevel * 0.25 * Math.sign(y);
    }
    if (ax > 0.85 && az > 0.85) {
      x *= 1 - bevel * 0.5;
      z *= 1 - bevel * 0.5;
    }

    // Taper bottom slightly like carved masonry block
    if (y < 0) {
      x *= 0.93;
      z *= 0.93;
    }

    // Organic stone roughness (keep top walking plane relatively flat)
    const n = hash2d(x * 3.1 + seed * 17.3, z * 3.7 + y * 5.3 + seed * 9.1) - 0.5;
    const n2 = hash2d(y * 7.1 + seed * 5.7, x * 4.3 - z * 2.9) - 0.5;
    if (y > hh * 0.7) {
      y += n * 0.025;
      x += n2 * 0.03;
      z += n * 0.03;
    } else {
      x += n * 0.065;
      y += n2 * 0.045;
      z += n2 * 0.065;
    }

    pos.setXYZ(i, x, y, z);
  }

  geo.computeVertexNormals();
  return geo;
}
