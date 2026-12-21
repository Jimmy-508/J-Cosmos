import fs from 'node:fs';
import path from 'node:path';

const OUT_DIR = path.resolve('public/textures');
fs.mkdirSync(OUT_DIR, { recursive: true });

const BASE_SSS = 'https://www.solarsystemscope.com/textures/download/';

const TEXTURES = [
  // Earth (2K standard + 8K ultra for lazy LOD upgrade!)
  { file: '2k_earth_daymap.jpg', url: BASE_SSS + '2k_earth_daymap.jpg', required: true },
  { file: '2k_earth_nightmap.jpg', url: BASE_SSS + '2k_earth_nightmap.jpg', required: true },
  { file: '2k_earth_clouds.jpg', url: BASE_SSS + '2k_earth_clouds.jpg', required: true },
  { file: '2k_earth_normal_map.jpg', url: BASE_SSS + '2k_earth_normal_map.tif', required: false },
  { file: '8k_earth_daymap.jpg', url: BASE_SSS + '8k_earth_daymap.jpg', required: false },
  { file: '8k_earth_nightmap.jpg', url: BASE_SSS + '8k_earth_nightmap.jpg', required: false },
  { file: '8k_earth_clouds.jpg', url: BASE_SSS + '8k_earth_clouds.jpg', required: false },
  // Moon & Sun
  { file: '2k_moon.jpg', url: BASE_SSS + '2k_moon.jpg', required: true },
  { file: '8k_moon.jpg', url: BASE_SSS + '8k_moon.jpg', required: false },
  { file: '2k_sun.jpg', url: BASE_SSS + '2k_sun.jpg', required: true },
  // Planets
  { file: '2k_mercury.jpg', url: BASE_SSS + '2k_mercury.jpg', required: true },
  { file: '2k_venus_surface.jpg', url: BASE_SSS + '2k_venus_surface.jpg', required: true },
  { file: '2k_venus_atmosphere.jpg', url: BASE_SSS + '2k_venus_atmosphere.jpg', required: true },
  { file: '2k_mars.jpg', url: BASE_SSS + '2k_mars.jpg', required: true },
  { file: '2k_jupiter.jpg', url: BASE_SSS + '2k_jupiter.jpg', required: true },
  { file: '2k_saturn.jpg', url: BASE_SSS + '2k_saturn.jpg', required: true },
  { file: '2k_saturn_ring_alpha.png', url: BASE_SSS + '2k_saturn_ring_alpha.png', required: true },
  { file: '2k_uranus.jpg', url: BASE_SSS + '2k_uranus.jpg', required: true },
  { file: '2k_neptune.jpg', url: BASE_SSS + '2k_neptune.jpg', required: true },
  // Milky Way & Starfield
  { file: '2k_stars_milky_way.jpg', url: BASE_SSS + '2k_stars_milky_way.jpg', required: true },
  { file: '8k_stars_milky_way.jpg', url: BASE_SSS + '8k_stars_milky_way.jpg', required: false },
];

async function downloadOne(item) {
  const dest = path.join(OUT_DIR, item.file);
  if (item.url.endsWith('.tif')) return; // Skip TIF since web browsers don't decode TIF natively
  if (fs.existsSync(dest) && fs.statSync(dest).size > 10000) {
    console.log(`SKIP (exists): ${item.file}`);
    return;
  }
  try {
    const res = await fetch(item.url, {
      headers: { 'User-Agent': 'J-Cosmos/1.0 (Astronomical Visualization)' },
      redirect: 'follow',
    });
    if (!res.ok) {
      console.warn(`FAIL ${res.status}: ${item.file}`);
      return;
    }
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('image')) {
      console.warn(`NOT IMAGE (${contentType}): ${item.file}`);
      return;
    }
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(dest, buf);
    console.log(`OK (${(buf.length / 1024).toFixed(0)} KB): ${item.file}`);
  } catch (err) {
    console.error(`ERR ${item.file}:`, err.message);
  }
}

// Download sequentially in small batches to be polite to host
const BATCH = 4;
for (let i = 0; i < TEXTURES.length; i += BATCH) {
  await Promise.all(TEXTURES.slice(i, i + BATCH).map(downloadOne));
}
console.log('Done downloading textures.');
