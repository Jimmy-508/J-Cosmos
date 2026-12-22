#!/usr/bin/env node
/**
 * J-Cosmos V2.0.0 Unified Windows Packaging Script
 * Stages:
 *   1. Copies published J-Cosmos.exe & J-Cosmos.scr (renamed from J-Cosmos-ScreenSaver.exe)
 *   2. Copies 100% offline dist-desktop/ -> staging/assets/desktop/
 *   3. Copies 100% offline dist-screensaver/ -> staging/assets/screensaver/
 *   4. Copies J-Cosmos.ico, LICENSES.txt, README-Windows.txt
 *   5. Compiles J-Cosmos-Setup.exe via Inno Setup 6 (ISCC.exe)
 *   6. Packages J-Cosmos-v2.0.0-Portable-win-x64.zip + SHA256SUMS.txt
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'windows', 'out');
const STAGING = path.join(OUT_DIR, 'staging');
const DESKTOP_EXE_SRC = path.join(OUT_DIR, 'desktop-bin', 'J-Cosmos.exe');
const SCR_EXE_SRC = path.join(OUT_DIR, 'screensaver-bin', 'J-Cosmos-ScreenSaver.exe');
const DIST_DESKTOP = path.join(ROOT, 'dist-desktop');
const DIST_SCR = path.join(ROOT, 'dist-screensaver');
const ICON_SRC = path.join(ROOT, 'windows', 'assets', 'J-Cosmos.ico');
const LICENSE_SRC = path.join(ROOT, 'windows', 'installer', 'LICENSE.txt');
const README_SRC = path.join(ROOT, 'windows', 'installer', 'README-Windows.txt');
const ISS_PATH = path.join(ROOT, 'windows', 'installer', 'J-Cosmos.iss');

function assertExists(p, label) {
  if (!fs.existsSync(p)) {
    throw new Error(`Missing required artifact (${label}): ${p}`);
  }
}

function findIscc() {
  const candidates = [
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Inno Setup 6', 'ISCC.exe'),
    'C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe',
    'C:\\Program Files\\Inno Setup 6\\ISCC.exe',
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  throw new Error('Inno Setup 6 (ISCC.exe) not found!');
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex').toUpperCase();
}

assertExists(DESKTOP_EXE_SRC, 'Desktop Host EXE');
assertExists(SCR_EXE_SRC, 'Screen Saver Host EXE');
assertExists(path.join(DIST_DESKTOP, 'index.html'), 'Desktop Frontend Bundle');
assertExists(path.join(DIST_SCR, 'index.html'), 'Screen Saver Frontend Bundle');
assertExists(ICON_SRC, 'Multi-Res ICO');

console.log('[build-windows] Preparing staging directory:', STAGING);
fs.rmSync(STAGING, { recursive: true, force: true });
fs.mkdirSync(path.join(STAGING, 'assets'), { recursive: true });

// 1. Copy native binaries (J-Cosmos.exe & J-Cosmos.scr)
fs.copyFileSync(DESKTOP_EXE_SRC, path.join(STAGING, 'J-Cosmos.exe'));
fs.copyFileSync(SCR_EXE_SRC, path.join(STAGING, 'J-Cosmos.scr'));

// 2. Copy shared icon, license, and readme
fs.copyFileSync(ICON_SRC, path.join(STAGING, 'J-Cosmos.ico'));
fs.copyFileSync(LICENSE_SRC, path.join(STAGING, 'LICENSES.txt'));
fs.copyFileSync(README_SRC, path.join(STAGING, 'README-Windows.txt'));

// 3. Merge into unified shared offline assets\ (single copy of 2K/8K textures & fonts, separate isolated HTML/JS entry points!)
const assetsOut = path.join(STAGING, 'assets');
fs.cpSync(DIST_DESKTOP, assetsOut, { recursive: true });
// Copy Screen Saver pure entry as screensaver.html + its distinct hashed JS/CSS chunks
fs.copyFileSync(path.join(DIST_SCR, 'index.html'), path.join(assetsOut, 'screensaver.html'));
const scrChunks = path.join(DIST_SCR, 'assets');
for (const file of fs.readdirSync(scrChunks)) {
  fs.copyFileSync(path.join(scrChunks, file), path.join(assetsOut, 'assets', file));
}

console.log('[build-windows] Staging complete. Compiling J-Cosmos-Setup.exe via Inno Setup 6...');
const iscc = findIscc();
execFileSync(iscc, [ISS_PATH], { stdio: 'inherit', cwd: ROOT });

const setupExe = path.join(OUT_DIR, 'J-Cosmos-Setup.exe');
assertExists(setupExe, 'J-Cosmos-Setup.exe');

// 4. Create Portable ZIP archive (contains J-Cosmos.exe, J-Cosmos.scr, assets/, J-Cosmos.ico, LICENSES.txt, README-Windows.txt)
const portableZip = path.join(OUT_DIR, 'J-Cosmos-v2.0.0-Portable-win-x64.zip');
if (fs.existsSync(portableZip)) fs.rmSync(portableZip);
console.log('[build-windows] Creating portable archive:', portableZip);
execFileSync(
  'powershell.exe',
  [
    '-NoProfile',
    '-Command',
    `Compress-Archive -Path "${STAGING}\\*" -DestinationPath "${portableZip}" -CompressionLevel Optimal -Force`,
  ],
  { stdio: 'inherit' }
);
assertExists(portableZip, 'Portable ZIP');

// 5. Compute SHA256SUMS.txt
const deliverables = [
  { name: 'J-Cosmos-Setup.exe', path: setupExe },
  { name: 'J-Cosmos-v2.0.0-Portable-win-x64.zip', path: portableZip },
  { name: 'J-Cosmos.ico', path: ICON_SRC },
];
const sumLines = deliverables.map((d) => `${sha256File(d.path)}  ${d.name}`);
const sumsPath = path.join(OUT_DIR, 'SHA256SUMS.txt');
fs.writeFileSync(sumsPath, sumLines.join('\r\n') + '\r\n', 'utf8');

console.log('\n[build-windows] === Windows Deliverables Summary ===');
for (const d of deliverables) {
  const mb = (fs.statSync(d.path).size / 1048576).toFixed(2);
  console.log(`  - ${d.name} (${mb} MB)`);
}
console.log('  - SHA256SUMS.txt');
console.log(sumLines.join('\n'));
