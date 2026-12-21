import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const FONTS_DIR = path.resolve('public/fonts');
const ICONS_DIR = path.resolve('public/icons');
fs.mkdirSync(FONTS_DIR, { recursive: true });
fs.mkdirSync(ICONS_DIR, { recursive: true });

// 1. Download self-hosted OFL 1.1 WOFF2 fonts (Cormorant Garamond + Inter) from Fontsource CDN (jsDelivr)
const FONT_FILES = [
  {
    file: 'cormorant-garamond-300.woff2',
    url: 'https://cdn.jsdelivr.net/npm/@fontsource/cormorant-garamond@5.1.0/files/cormorant-garamond-latin-300-normal.woff2',
  },
  {
    file: 'cormorant-garamond-400.woff2',
    url: 'https://cdn.jsdelivr.net/npm/@fontsource/cormorant-garamond@5.1.0/files/cormorant-garamond-latin-400-normal.woff2',
  },
  {
    file: 'cormorant-garamond-500.woff2',
    url: 'https://cdn.jsdelivr.net/npm/@fontsource/cormorant-garamond@5.1.0/files/cormorant-garamond-latin-500-normal.woff2',
  },
  {
    file: 'inter-300.woff2',
    url: 'https://cdn.jsdelivr.net/npm/@fontsource/inter@5.1.0/files/inter-latin-300-normal.woff2',
  },
  {
    file: 'inter-400.woff2',
    url: 'https://cdn.jsdelivr.net/npm/@fontsource/inter@5.1.0/files/inter-latin-400-normal.woff2',
  },
  {
    file: 'inter-500.woff2',
    url: 'https://cdn.jsdelivr.net/npm/@fontsource/inter@5.1.0/files/inter-latin-500-normal.woff2',
  },
];

for (const item of FONT_FILES) {
  const dest = path.join(FONTS_DIR, item.file);
  if (fs.existsSync(dest) && fs.statSync(dest).size > 2000) {
    console.log(`SKIP font: ${item.file}`);
    continue;
  }
  const res = await fetch(item.url);
  if (!res.ok) {
    throw new Error(`Failed downloading font ${item.file}: ${res.status}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(dest, buf);
  console.log(`OK font (${(buf.length / 1024).toFixed(1)} KB): ${item.file}`);
}

// 2. Generate luxury J-Cosmos PNG app icons (192, 512, 180 apple-touch-icon) with zero external packages
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function renderCosmosIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const cx = size * 0.5;
  const cy = size * 0.52;
  const planetR = size * 0.27;

  // Seeded star positions
  const stars = [];
  let s = 1337;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let i = 0; i < 42; i++) {
    stars.push({ x: rand() * size, y: rand() * size, r: 0.7 + rand() * 1.4, b: 0.35 + rand() * 0.65 });
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const d = Math.hypot(dx, dy);

      // Deep velvety cosmic night gradient
      const bgRadial = Math.exp(-Math.pow(d / (size * 0.58), 2));
      let r = 4 + bgRadial * 14;
      let g = 6 + bgRadial * 20;
      let b = 15 + bgRadial * 40;

      // Subtle champagne-gold orbital ring (tilted ellipse)
      const ex = (dx * 0.92 + dy * 0.38) / (size * 0.41);
      const ey = (-dx * 0.38 + dy * 0.92) / (size * 0.14);
      const ed = Math.abs(Math.hypot(ex, ey) - 1.0);
      const inBackOfPlanet = d < planetR && dy < 0;
      if (!inBackOfPlanet && ed < 0.032) {
        const ringAlpha = Math.exp(-Math.pow(ed / 0.013, 2)) * 0.78;
        r = r * (1 - ringAlpha) + 234 * ringAlpha;
        g = g * (1 - ringAlpha) + 214 * ringAlpha;
        b = b * (1 - ringAlpha) + 178 * ringAlpha;
      }

      // Luminous crescent Earth + Rayleigh dawn rim
      if (d < planetR * 1.18) {
        // Outer blue atmospheric halo
        if (d >= planetR) {
          const h = (d - planetR) / (planetR * 0.18);
          const sunAngle = (dx * 0.78 - dy * 0.62) / Math.max(d, 1);
          const lit = Math.max(0, Math.min(1, sunAngle * 0.85 + 0.35));
          const halo = Math.exp(-h * 3.8) * (0.25 + 0.75 * lit);
          const warm = Math.exp(-Math.pow((sunAngle - 0.12) / 0.35, 2));
          r += (65 + warm * 180) * halo;
          g += (155 + warm * 65) * halo;
          b += 255 * halo;
        } else {
          // Planet body
          const nz = Math.sqrt(Math.max(0, 1 - (d / planetR) ** 2));
          const nx = dx / planetR;
          const ny = dy / planetR;
          const ndotl = nx * 0.78 - ny * 0.56 + nz * 0.28;
          const day = Math.max(0, Math.min(1, (ndotl + 0.12) / 0.92));
          const dawn = Math.exp(-Math.pow((ndotl - 0.02) / 0.14, 2));
          const rim = Math.pow(1 - nz, 2.6);

          // Ocean blue + sunrise gold + deep sculptural night
          r = 8 + day * 38 + dawn * 135 + rim * (28 + dawn * 110);
          g = 15 + day * 112 + dawn * 76 + rim * (98 + dawn * 65);
          b = 34 + day * 195 + dawn * 28 + rim * 205;

          // Rising Sun diamond glint right on upper-right limb!
          const sunDx = x - (cx + planetR * 0.76);
          const sunDy = y - (cy - planetR * 0.65);
          const sunD = Math.hypot(sunDx, sunDy);
          const glint = Math.exp(-sunD / (size * 0.045));
          r += 255 * glint;
          g += 232 * glint;
          b += 188 * glint;
        }
      }

      // Pinpoint background stars (outside planet disc)
      if (d > planetR * 1.04) {
        for (let i = 0; i < stars.length; i++) {
          const st = stars[i];
          const sd = Math.hypot(x - st.x, y - st.y);
          if (sd < st.r * 2.2) {
            const gVal = Math.exp(-Math.pow(sd / st.r, 2)) * st.b;
            r += 240 * gVal;
            g += 238 * gVal;
            b += 250 * gVal;
          }
        }
      }

      const idx = (y * size + x) * 4;
      rgba[idx] = Math.max(0, Math.min(255, Math.round(r)));
      rgba[idx + 1] = Math.max(0, Math.min(255, Math.round(g)));
      rgba[idx + 2] = Math.max(0, Math.min(255, Math.round(b)));
      rgba[idx + 3] = 255;
    }
  }
  return encodePng(size, size, rgba);
}

for (const { name, size } of [
  { name: 'icon-192.png', size: 192 },
  { name: 'icon-512.png', size: 512 },
  { name: 'apple-touch-icon.png', size: 180 },
]) {
  const png = renderCosmosIcon(size);
  fs.writeFileSync(path.join(ICONS_DIR, name), png);
  console.log(`OK icon (${(png.length / 1024).toFixed(1)} KB): ${name}`);
}
