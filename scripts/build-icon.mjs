import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';

/**
 * Generates a true multi-resolution Windows ICO file (16, 24, 32, 48, 64, 128, 256 px)
 * from J-Cosmos's own 1024x1024 rendered Earth Orbital Sunrise + Aurora master image.
 *
 * - Applies a clean, borderless Windows 11 Fluent rounded-square alpha mask (21% corner radius)
 *   with crisp anti-aliasing and slight small-size luminance boost for 16/24/32px taskbar clarity.
 * - Encodes 16..128 px as 32-bit BGRA DIB BMPs + AND mask (100% legacy & modern Shell compatible)
 *   and 256 px as embedded PNG (Windows Vista–11 standard).
 */
const MASTER_PNG = path.resolve('windows/assets/icon-master-1024.png');
const OUT_ICO = path.resolve('windows/assets/J-Cosmos.ico');
const OUT_PNG_256 = path.resolve('windows/assets/J-Cosmos-256.png');
const OUT_PREVIEW = path.resolve('windows/assets/J-Cosmos-icon-sizes-preview.png');
const TMP_DIR = path.resolve('windows/assets/.tmp_icon');
const SIZES = [16, 24, 32, 48, 64, 128, 256];

fs.mkdirSync(TMP_DIR, { recursive: true });

// 1. Crop & scale to 1024x1024 RGBA raw buffer, then apply crisp anti-aliased Windows 11 squircle mask in JS!
const raw1024Path = path.join(TMP_DIR, 'master_1024.rgba');
const maskedRawPath = path.join(TMP_DIR, 'rounded_1024.rgba');
const roundedMaster = path.join(TMP_DIR, 'rounded_1024.png');
execFileSync(
  'ffmpeg',
  [
    '-y',
    '-i',
    MASTER_PNG,
    '-vf',
    'crop=910:910:25:95,scale=1024:1024:flags=lanczos,eq=contrast=1.06:saturation=1.10',
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgba',
    raw1024Path,
  ],
  { stdio: 'ignore' },
);

const W = 1024;
const R = 216; // 21.1% Windows 11 Fluent rounded-square corner radius (borderless!)
const half = W / 2;
const inner = half - R;
const rawBuf = fs.readFileSync(raw1024Path);
for (let y = 0; y < W; y++) {
  const dy = Math.abs(y + 0.5 - half) - inner;
  for (let x = 0; x < W; x++) {
    const dx = Math.abs(x + 0.5 - half) - inner;
    if (dx > 0 && dy > 0) {
      const dist = Math.hypot(dx, dy);
      const cov = Math.max(0, Math.min(1, R - dist + 0.5));
      rawBuf[(y * W + x) * 4 + 3] = Math.round(cov * 255);
    }
  }
}
fs.writeFileSync(maskedRawPath, rawBuf);
execFileSync(
  'ffmpeg',
  [
    '-y',
    '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', '1024x1024',
    '-i', maskedRawPath,
    '-frames:v', '1', '-update', '1',
    roundedMaster,
  ],
  { stdio: 'ignore' },
);

// 2. Render each exact target size as both PNG and raw RGBA pixels
function renderSize(sz) {
  const pngPath = path.join(TMP_DIR, `icon_${sz}.png`);
  const rawPath = path.join(TMP_DIR, `icon_${sz}.rgba`);
  // Gentle unsharp clarity on tiny 16–32px icons so Earth arc & sunrise sparkle stay sharp in Taskbar!
  const sharpen = sz <= 32 ? ',unsharp=3:3:0.55:3:3:0.0' : '';
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-i',
      roundedMaster,
      '-vf',
      `scale=${sz}:${sz}:flags=lanczos${sharpen},format=rgba`,
      '-frames:v',
      '1',
      '-update',
      '1',
      pngPath,
    ],
    { stdio: 'ignore' },
  );
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-i',
      pngPath,
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgba',
      rawPath,
    ],
    { stdio: 'ignore' },
  );
  return {
    size: sz,
    png: fs.readFileSync(pngPath),
    rgba: fs.readFileSync(rawPath),
  };
}

// Convert RGBA buffer into standard Windows ICO 32-bit BGRA DIB (BITMAPINFOHEADER + bottom-up BGRA + AND mask)
function encodeBmpDib(size, rgba) {
  const headerSize = 40;
  const xorSize = size * size * 4;
  const andRowBytes = Math.ceil(size / 32) * 4;
  const andSize = andRowBytes * size;
  const buf = Buffer.alloc(headerSize + xorSize + andSize);

  buf.writeUInt32LE(headerSize, 0);      // biSize
  buf.writeInt32LE(size, 4);             // biWidth
  buf.writeInt32LE(size * 2, 8);         // biHeight (XOR + AND)
  buf.writeUInt16LE(1, 12);              // biPlanes
  buf.writeUInt16LE(32, 14);             // biBitCount (32-bit BGRA)
  buf.writeUInt32LE(0, 16);              // biCompression = BI_RGB
  buf.writeUInt32LE(xorSize + andSize, 20); // biSizeImage

  // Bottom-up BGRA pixel rows + 1-bit AND mask for alpha == 0
  let dst = headerSize;
  const andStart = headerSize + xorSize;
  for (let y = size - 1; y >= 0; y--) {
    const andRowOffset = andStart + (size - 1 - y) * andRowBytes;
    for (let x = 0; x < size; x++) {
      const src = (y * size + x) * 4;
      const r = rgba[src];
      const g = rgba[src + 1];
      const b = rgba[src + 2];
      const a = rgba[src + 3];
      buf[dst++] = b;
      buf[dst++] = g;
      buf[dst++] = r;
      buf[dst++] = a;
      if (a < 12) {
        buf[andRowOffset + (x >> 3)] |= 1 << (7 - (x & 7));
      }
    }
  }
  return buf;
}

const frames = SIZES.map((sz) => {
  const r = renderSize(sz);
  if (sz === 256) {
    fs.writeFileSync(OUT_PNG_256, r.png);
    return { size: sz, data: r.png };
  }
  return { size: sz, data: encodeBmpDib(sz, r.rgba) };
});

// Assemble multi-resolution ICO binary (ICONDIR + N * ICONDIRENTRY + payloads)
const dirHeaderSize = 6 + frames.length * 16;
let offset = dirHeaderSize;
const totalBytes = dirHeaderSize + frames.reduce((sum, f) => sum + f.data.length, 0);
const ico = Buffer.alloc(totalBytes);

ico.writeUInt16LE(0, 0);               // Reserved
ico.writeUInt16LE(1, 2);               // Type = 1 (ICO)
ico.writeUInt16LE(frames.length, 4);   // Image count

frames.forEach((f, idx) => {
  const entryOff = 6 + idx * 16;
  ico[entryOff + 0] = f.size >= 256 ? 0 : f.size;
  ico[entryOff + 1] = f.size >= 256 ? 0 : f.size;
  ico[entryOff + 2] = 0; // Palette colors
  ico[entryOff + 3] = 0; // Reserved
  ico.writeUInt16LE(1, entryOff + 4);  // Color planes
  ico.writeUInt16LE(32, entryOff + 6); // Bits per pixel
  ico.writeUInt32LE(f.data.length, entryOff + 8);
  ico.writeUInt32LE(offset, entryOff + 12);
  f.data.copy(ico, offset);
  offset += f.data.length;
});

fs.writeFileSync(OUT_ICO, ico);

// Generate a clean dark-surface inspection sheet showing all 7 icon sizes together!
execFileSync(
  'ffmpeg',
  [
    '-y',
    '-f', 'lavfi', '-i', 'color=c=#141820:s=700x300',
    '-i', path.join(TMP_DIR, 'icon_256.png'),
    '-i', path.join(TMP_DIR, 'icon_128.png'),
    '-i', path.join(TMP_DIR, 'icon_64.png'),
    '-i', path.join(TMP_DIR, 'icon_48.png'),
    '-i', path.join(TMP_DIR, 'icon_32.png'),
    '-i', path.join(TMP_DIR, 'icon_24.png'),
    '-i', path.join(TMP_DIR, 'icon_16.png'),
    '-filter_complex',
    '[0:v][1:v]overlay=20:22[v1];[v1][2:v]overlay=296:86[v2];[v2][3:v]overlay=444:118[v3];[v3][4:v]overlay=528:126[v4];[v4][5:v]overlay=592:134[v5];[v5][6:v]overlay=638:138[v6];[v6][7:v]overlay=672:142[out]',
    '-map', '[out]',
    '-frames:v', '1',
    '-update', '1',
    OUT_PREVIEW,
  ],
  { stdio: 'ignore' },
);

fs.rmSync(TMP_DIR, { recursive: true, force: true });
console.log(`Built ${OUT_ICO} (${(ico.length / 1024).toFixed(1)} KB) with sizes: ${SIZES.join(', ')} px`);
