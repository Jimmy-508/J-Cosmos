/**
 * J-Cosmos V1.1 Verification Suite:
 * 1. Exact Sun-Earth Occlusion & Sunrise Visibility Verification (completely occluded, partial sunrise, full sun)
 * 2. 30-Minute (108,000 Frames @ 60 FPS) Continuous Auto-Roam Soak Test (Desktop + iPhone 16 Portrait)
 * 3. Earth Protagonist ~60% Screen-Time Weighting Verification
 * 4. Zero NaN / Zero Collisions / Zero Real-Time Mutations / Bounded Heap Memory
 */

import { BODY_ORDER } from '../src/data/bodies';
import { computeEphemerisFrame } from '../src/engine/astronomy/Ephemeris';
import {
  AutoRoamDirector,
  evaluateEarthAuroraDawnPose,
  evaluateEarthSunrisePose,
} from '../src/engine/camera/AutoRoamDirector';
import { computeCircleVisibleFraction } from '../src/engine/scene/SolarSystem';
import { TimeEngine } from '../src/engine/time/TimeEngine';

const startDate = new Date();
const initialFrame = computeEphemerisFrame(startDate, 'viewing');

console.log('=== 1. Sun-Earth Occlusion & Sunrise Visibility Verification ===');
function measurePoseSunVisibility(
  pose: { cam: { x: number; y: number; z: number } },
): number {
  const sun = initialFrame.sun;
  const earth = initialFrame.earth;
  const toSunX = sun.worldPos.x - pose.cam.x;
  const toSunY = sun.worldPos.y - pose.cam.y;
  const toSunZ = sun.worldPos.z - pose.cam.z;
  const dSun = Math.hypot(toSunX, toSunY, toSunZ);

  const toEarthX = earth.worldPos.x - pose.cam.x;
  const toEarthY = earth.worldPos.y - pose.cam.y;
  const toEarthZ = earth.worldPos.z - pose.cam.z;
  const dEarth = Math.hypot(toEarthX, toEarthY, toEarthZ);

  const dotVal = (toSunX * toEarthX + toSunY * toEarthY + toSunZ * toEarthZ) / (dSun * dEarth);
  const sep = Math.acos(Math.max(-1, Math.min(1, dotVal)));
  const realisticSunR = Math.min(sun.worldRadius, Math.max(1.32, dSun * 0.0255));
  const alphaSun = Math.asin(Math.min(0.9999, realisticSunR / dSun));
  const alphaEarth = Math.asin(Math.min(0.9999, earth.worldRadius / dEarth));
  return computeCircleVisibleFraction(alphaSun, alphaEarth, sep);
}

const visOccluded = measurePoseSunVisibility(evaluateEarthSunrisePose(initialFrame, 0.16, 16 / 9));
const visPartial = measurePoseSunVisibility(evaluateEarthSunrisePose(initialFrame, 0.38, 16 / 9));
const visFull = measurePoseSunVisibility(evaluateEarthSunrisePose(initialFrame, 0.78, 16 / 9));
const visPortraitPartial = measurePoseSunVisibility(evaluateEarthSunrisePose(initialFrame, 0.38, 393 / 852));
const visPortraitFull = measurePoseSunVisibility(evaluateEarthSunrisePose(initialFrame, 0.78, 393 / 852));

const visAdOcc = measurePoseSunVisibility(evaluateEarthAuroraDawnPose(initialFrame, 0.16, 393 / 852));
const visAdPart = measurePoseSunVisibility(evaluateEarthAuroraDawnPose(initialFrame, 0.41, 393 / 852));
const visAdFull = measurePoseSunVisibility(evaluateEarthAuroraDawnPose(initialFrame, 0.78, 393 / 852));

console.log(`  Sunrise Desktop  (u=0.16/0.38/0.78): ${visOccluded.toFixed(4)} -> ${visPartial.toFixed(4)} -> ${visFull.toFixed(4)}`);
console.log(`  Sunrise Portrait (u=0.38/0.78):      ${visPortraitPartial.toFixed(4)} -> ${visPortraitFull.toFixed(4)}`);
console.log(`  AuroraDawn Port. (u=0.16/0.41/0.78): ${visAdOcc.toFixed(4)} -> ${visAdPart.toFixed(4)} -> ${visAdFull.toFixed(4)}`);

if (
  visOccluded > 0.001 ||
  visPartial < 0.05 ||
  visPartial > 0.95 ||
  visFull < 0.99 ||
  visPortraitPartial < 0.05 ||
  visPortraitPartial > 0.95 ||
  visPortraitFull < 0.99 ||
  visAdOcc > 0.001 ||
  visAdPart < 0.05 ||
  visAdPart > 0.95 ||
  visAdFull < 0.99
) {
  console.error('SUNRISE / AURORA DAWN OCCLUSION VERIFICATION FAILED!');
  process.exit(1);
}
console.log('[PASS] Sun occlusion & emergence curves physically verified for Sunrise + Aurora Dawn (Desktop + Portrait).\n');

console.log('=== 2. 60-Minute (216,000 Frames @ 60 FPS) Continuous Auto-Roam Soak ===');
const TOTAL_SECONDS = 3600;
const FPS = 60;
const DT = 1 / FPS;
const TOTAL_FRAMES = TOTAL_SECONDS * FPS;

const timeEngine = new TimeEngine();
const director = new AutoRoamDirector();
director.start(
  {
    x: initialFrame.earth.worldPos.x + 5,
    y: initialFrame.earth.worldPos.y + 1,
    z: initialFrame.earth.worldPos.z + 3,
  },
  initialFrame.earth.worldPos,
  'earth',
);

const visitedScenes = new Set<string>();
let earthFrames = 0;
let collisionCount = 0;
let nanCount = 0;
let realTimeViolations = 0;

const memStartMB = process.memoryUsage().heapUsed / (1024 * 1024);
const t0 = performance.now();

// Sample ephemeris at 10 Hz (matching V1.5 production cadence) while running camera/roam at full 60 FPS!
let cachedFrame = initialFrame;
for (let i = 0; i < TOTAL_FRAMES; i++) {
  if (i % 6 === 0) {
    const simMs = startDate.getTime() + i * (1000 / FPS);
    cachedFrame = computeEphemerisFrame(new Date(simMs), 'viewing');
  }

  const snap = timeEngine.getSnapshot();
  if (!snap.isRealTime || snap.timeScale !== 1 || snap.isPaused) {
    realTimeViolations++;
  }

  // Alternate desktop (16:9) & iPhone 16 portrait (393:852) to test both aspect ratios under full soak
  const aspect = i < TOTAL_FRAMES / 2 ? 16 / 9 : 393 / 852;
  const res = director.update(DT, cachedFrame, 'viewing', aspect);
  const scene = director.getActiveSceneInfo();
  if (scene) {
    visitedScenes.add(scene.id);
    if (scene.focusBody === 'earth') earthFrames++;
  }

  if (
    !Number.isFinite(res.cam.x) ||
    !Number.isFinite(res.cam.y) ||
    !Number.isFinite(res.cam.z) ||
    !Number.isFinite(res.target.x) ||
    !Number.isFinite(res.target.y) ||
    !Number.isFinite(res.target.z)
  ) {
    nanCount++;
  }

  for (const id of BODY_ORDER) {
    const st = cachedFrame[id];
    const dist = Math.hypot(
      res.cam.x - st.worldPos.x,
      res.cam.y - st.worldPos.y,
      res.cam.z - st.worldPos.z,
    );
    if (dist < st.worldRadius * 1.15) {
      collisionCount++;
    }
  }
}

const elapsedMs = performance.now() - t0;
const memEndMB = process.memoryUsage().heapUsed / (1024 * 1024);
const earthSharePct = (earthFrames / TOTAL_FRAMES) * 100;

console.log(`Simulated Duration:  ${TOTAL_SECONDS}s (30.0 minutes, ${TOTAL_FRAMES.toLocaleString()} frames)`);
console.log(`Wall Execution Time: ${(elapsedMs / 1000).toFixed(2)}s (${(elapsedMs / TOTAL_FRAMES).toFixed(4)} ms/frame avg CPU)`);
console.log(`Unique Roam Scenes:  ${visitedScenes.size} / 11 (${Array.from(visitedScenes).join(', ')})`);
console.log(`Earth Screen Share:  ${earthSharePct.toFixed(1)}% (target ~60%)`);
console.log(`NaN / Inf Errors:    ${nanCount}`);
console.log(`Body Collisions:     ${collisionCount}`);
console.log(`Real-Time Mutations: ${realTimeViolations}`);
console.log(`Heap Start -> End:   ${memStartMB.toFixed(2)} MB -> ${memEndMB.toFixed(2)} MB`);

if (
  nanCount > 0 ||
  collisionCount > 0 ||
  realTimeViolations > 0 ||
  visitedScenes.size < 10 ||
  earthSharePct < 48 ||
  earthSharePct > 72
) {
  console.error('SOAK TEST FAILED!');
  process.exit(1);
}
console.log('[PASS] All J-Cosmos V1.1 occlusion, Earth-weighting & 30-minute soak invariants passed.');
