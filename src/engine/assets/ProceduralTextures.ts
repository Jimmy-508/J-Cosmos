import * as THREE from 'three';

/** Deterministic PRNG (Mulberry32) so procedural moon maps look identical across reloads. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Simple 3D seamless value noise for equirectangular sphere mapping (zero UV seam!). */
function hash3(ix: number, iy: number, iz: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(iz, 2147483647) + seed;
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function noise3(x: number, y: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);

  const c000 = hash3(ix, iy, iz, seed);
  const c100 = hash3(ix + 1, iy, iz, seed);
  const c010 = hash3(ix, iy + 1, iz, seed);
  const c110 = hash3(ix + 1, iy + 1, iz, seed);
  const c001 = hash3(ix, iy, iz + 1, seed);
  const c101 = hash3(ix + 1, iy, iz + 1, seed);
  const c011 = hash3(ix, iy + 1, iz + 1, seed);
  const c111 = hash3(ix + 1, iy + 1, iz + 1, seed);

  const x00 = c000 + (c100 - c000) * ux;
  const x10 = c010 + (c110 - c010) * ux;
  const x01 = c001 + (c101 - c001) * ux;
  const x11 = c011 + (c111 - c011) * ux;
  const y0 = x00 + (x10 - x00) * uy;
  const y1 = x01 + (x11 - x01) * uy;
  return y0 + (y1 - y0) * uz;
}

function fbm3(x: number, y: number, z: number, seed: number, octaves = 5): number {
  let val = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    val += amp * noise3(x * freq, y * freq, z * freq, seed + i * 97);
    freq *= 2.05;
    amp *= 0.5;
  }
  return val;
}

function clamp255(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

/**
 * Generates an equirectangular procedural texture for one of Jupiter's 4 Galilean moons.
 * Uses 3D spherical coordinates so there are ZERO polar pinching or seam artifacts.
 */
export function createGalileanMoonTexture(
  moon: 'io' | 'europa' | 'ganymede' | 'callisto',
  width = 512,
  height = 256,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(width, height);
  const data = img.data;

  const seed =
    moon === 'io' ? 101 : moon === 'europa' ? 202 : moon === 'ganymede' ? 303 : 404;
  const rng = mulberry32(seed);

  // Pre-generate features (volcanic calderas for Io, impact craters for Ganymede/Callisto, lineae planes for Europa)
  const spots: Array<{ x: number; y: number; z: number; r: number; kind: number }> = [];
  const spotCount = moon === 'callisto' ? 110 : moon === 'ganymede' ? 55 : moon === 'io' ? 38 : 18;
  for (let i = 0; i < spotCount; i++) {
    const u = rng() * Math.PI * 2;
    const v = Math.acos(2 * rng() - 1);
    spots.push({
      x: Math.sin(v) * Math.cos(u),
      y: Math.cos(v),
      z: Math.sin(v) * Math.sin(u),
      r: moon === 'io' ? 0.03 + rng() * 0.09 : 0.02 + rng() * 0.08,
      kind: rng(),
    });
  }

  // Great-circle planes for Europa's tectonic lineae cracks
  const planes: Array<{ nx: number; ny: number; nz: number; w: number }> = [];
  if (moon === 'europa') {
    for (let i = 0; i < 42; i++) {
      const u = rng() * Math.PI * 2;
      const v = Math.acos(2 * rng() - 1);
      planes.push({
        nx: Math.sin(v) * Math.cos(u),
        ny: Math.cos(v),
        nz: Math.sin(v) * Math.sin(u),
        w: 0.008 + rng() * 0.016,
      });
    }
  }

  for (let py = 0; py < height; py++) {
    const theta = ((py + 0.5) / height) * Math.PI;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);

    for (let px = 0; px < width; px++) {
      const phi = ((px + 0.5) / width) * Math.PI * 2;
      const sx = -Math.cos(phi) * sinT;
      const sy = cosT;
      const sz = Math.sin(phi) * sinT;

      const idx = (py * width + px) * 4;
      let r = 128;
      let g = 128;
      let b = 128;

      if (moon === 'io') {
        // Volcanic sulfur yellow, pale cream plains, orange-rust pyroclastic deposits, dark lava paterae
        const n1 = fbm3(sx * 3.2, sy * 3.2, sz * 3.2, seed, 5);
        const n2 = fbm3(sx * 8.5, sy * 8.5, sz * 8.5, seed + 55, 4);
        const polarDark = Math.pow(Math.abs(sy), 2.4) * 0.28;

        r = 216 + (n1 - 0.5) * 75 + (n2 - 0.5) * 30 - polarDark * 80;
        g = 192 + (n1 - 0.5) * 90 + (n2 - 0.5) * 35 - polarDark * 110;
        b = 88 + (n2 - 0.5) * 55 - polarDark * 50;

        for (let s = 0; s < spots.length; s++) {
          const sp = spots[s];
          const d = Math.acos(Math.max(-1, Math.min(1, sx * sp.x + sy * sp.y + sz * sp.z)));
          if (d < sp.r * 2.4) {
            if (d < sp.r * 0.45) {
              // Dark molten silicate caldera
              const k = 1 - d / (sp.r * 0.45);
              r = r * (1 - k * 0.8) + 32 * k * 0.8;
              g = g * (1 - k * 0.8) + 26 * k * 0.8;
              b = b * (1 - k * 0.8) + 20 * k * 0.8;
            } else if (sp.kind > 0.55) {
              // Red-orange sulfur plume ring (like Pele)
              const ring = Math.exp(-Math.pow((d - sp.r * 1.15) / (sp.r * 0.45), 2));
              r = r * (1 - ring * 0.45) + 195 * ring * 0.45;
              g = g * (1 - ring * 0.45) + 86 * ring * 0.45;
              b = b * (1 - ring * 0.45) + 38 * ring * 0.45;
            }
          }
        }
      } else if (moon === 'europa') {
        // Luminous icy shell with brownish-ochre chaotic terrain & crisscrossing tectonic lineae
        const n1 = fbm3(sx * 2.8, sy * 2.8, sz * 2.8, seed, 5);
        const n2 = fbm3(sx * 9.0, sy * 9.0, sz * 9.0, seed + 41, 4);
        const chaos = Math.max(0, n1 - 0.54) * 2.2;

        r = 216 - chaos * 52 + (n2 - 0.5) * 22;
        g = 212 - chaos * 74 + (n2 - 0.5) * 20;
        b = 202 - chaos * 96 + (n2 - 0.5) * 18;

        // Criss-crossing lineae cracks
        let crack = 0;
        const warp = (n2 - 0.5) * 0.045;
        for (let p = 0; p < planes.length; p++) {
          const pl = planes[p];
          const dist = Math.abs(sx * pl.nx + sy * pl.ny + sz * pl.nz + warp);
          if (dist < pl.w) {
            const line = 1 - dist / pl.w;
            crack = Math.max(crack, line * line * 0.72);
          }
        }
        r = r * (1 - crack) + 132 * crack;
        g = g * (1 - crack) + 92 * crack;
        b = b * (1 - crack) + 68 * crack;
      } else if (moon === 'ganymede') {
        // Contrasting ancient dark clay-ice regions & brighter grooved icy sulci + bright ray craters
        const region = fbm3(sx * 2.2, sy * 2.2, sz * 2.2, seed, 5);
        const groove = Math.sin((sx * 16 + sy * 11 + fbm3(sx * 5, sy * 5, sz * 5, seed + 17, 3) * 6));
        const fine = fbm3(sx * 11, sy * 11, sz * 11, seed + 88, 4);
        const isDark = region < 0.49 ? 1 : 0;
        const mix = Math.max(0, Math.min(1, (region - 0.43) / 0.14));

        const darkR = 112 + (fine - 0.5) * 28;
        const darkG = 104 + (fine - 0.5) * 26;
        const darkB = 96 + (fine - 0.5) * 24;

        const lightR = 178 + groove * 12 + (fine - 0.5) * 24;
        const lightG = 174 + groove * 11 + (fine - 0.5) * 22;
        const lightB = 166 + groove * 10 + (fine - 0.5) * 20;

        r = darkR * (1 - mix) + lightR * mix;
        g = darkG * (1 - mix) + lightG * mix;
        b = darkB * (1 - mix) + lightB * mix;

        for (let s = 0; s < spots.length; s++) {
          const sp = spots[s];
          const d = Math.acos(Math.max(-1, Math.min(1, sx * sp.x + sy * sp.y + sz * sp.z)));
          if (d < sp.r * 1.4) {
            const brightIce = Math.exp(-Math.pow(d / (sp.r * 0.55), 2)) * (0.45 + isDark * 0.2);
            r = r * (1 - brightIce) + 228 * brightIce;
            g = g * (1 - brightIce) + 226 * brightIce;
            b = b * (1 - brightIce) + 222 * brightIce;
          }
        }
      } else {
        // Callisto: ancient dark charcoal-brown crust speckled with bright fresh ice craters
        const n1 = fbm3(sx * 3.5, sy * 3.5, sz * 3.5, seed, 5);
        const n2 = fbm3(sx * 12.0, sy * 12.0, sz * 12.0, seed + 63, 4);
        r = 92 + (n1 - 0.5) * 34 + (n2 - 0.5) * 22;
        g = 86 + (n1 - 0.5) * 32 + (n2 - 0.5) * 20;
        b = 78 + (n1 - 0.5) * 28 + (n2 - 0.5) * 18;

        for (let s = 0; s < spots.length; s++) {
          const sp = spots[s];
          const d = Math.acos(Math.max(-1, Math.min(1, sx * sp.x + sy * sp.y + sz * sp.z)));
          if (d < sp.r) {
            const rim = Math.exp(-Math.pow((d - sp.r * 0.65) / (sp.r * 0.22), 2));
            const core = Math.exp(-Math.pow(d / (sp.r * 0.35), 2));
            const ice = Math.min(1, rim * 0.55 + core * 0.85) * (0.5 + sp.kind * 0.5);
            r = r * (1 - ice * 0.72) + 218 * ice * 0.72;
            g = g * (1 - ice * 0.72) + 214 * ice * 0.72;
            b = b * (1 - ice * 0.72) + 206 * ice * 0.72;
          }
        }
      }

      data[idx] = clamp255(r);
      data[idx + 1] = clamp255(g);
      data[idx + 2] = clamp255(b);
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a delicate translucent radial ring texture for Uranus's dark narrow rings.
 */
export function createUranusRingTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 4;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(w, h);

  // Narrow bands representing 6, 5, 4, alpha, beta, eta, gamma, delta, epsilon rings
  const bands = [
    { pos: 0.14, width: 0.012, alpha: 0.22 },
    { pos: 0.22, width: 0.01, alpha: 0.25 },
    { pos: 0.31, width: 0.014, alpha: 0.3 },
    { pos: 0.44, width: 0.018, alpha: 0.35 },
    { pos: 0.56, width: 0.015, alpha: 0.32 },
    { pos: 0.71, width: 0.022, alpha: 0.44 },
    { pos: 0.88, width: 0.036, alpha: 0.78 }, // Epsilon ring (brightest)
  ];

  for (let x = 0; x < w; x++) {
    const u = x / (w - 1);
    let a = 0.03 * Math.sin(u * Math.PI);
    for (const b of bands) {
      const d = (u - b.pos) / b.width;
      a += b.alpha * Math.exp(-d * d);
    }
    const alphaByte = clamp255(Math.min(1, a) * 255);
    for (let y = 0; y < h; y++) {
      const idx = (y * w + x) * 4;
      img.data[idx] = 175;
      img.data[idx + 1] = 205;
      img.data[idx + 2] = 220;
      img.data[idx + 3] = alphaByte;
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}
