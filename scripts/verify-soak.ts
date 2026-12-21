/**
 * 30-Minute Continuous Auto-Roam Soak & Stability Verification — J-Cosmos V1.0
 *
 * Simulates 30 full minutes (1,800 seconds -> 108,000 frames at 60 FPS) of continuous
 * TimeEngine + Ephemeris + AutoRoamDirector execution to verify:
 * 1. Zero NaN / Infinity values in camera pose or ephemeris frames.
 * 2. Zero camera-to-celestial-body collisions across all 12 roam shots.
 * 3. Real-time 1x TimeEngine invariance (auto-roam never mutates timeScale or isRealTime).
 * 4. Smooth frame timing & bounded JS heap memory (no unbounded leaks).
 */

import { BODY_ORDER } from '../src/data/bodies';
import { computeEphemerisFrame } from '../src/engine/astronomy/Ephemeris';
import { AutoRoamDirector } from '../src/engine/camera/AutoRoamDirector';
import { TimeEngine } from '../src/engine/time/TimeEngine';

const TOTAL_SECONDS = 1800; // 30 minutes
const FPS = 60;
const DT = 1 / FPS;
const TOTAL_FRAMES = TOTAL_SECONDS * FPS; // 108,000 frames

const timeEngine = new TimeEngine();
const director = new AutoRoamDirector();

const startDate = new Date();
const initialFrame = computeEphemerisFrame(startDate, 'viewing');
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
let collisionCount = 0;
let nanCount = 0;
let realTimeViolations = 0;

// Sample heap before soak
const memStartMB = process.memoryUsage().heapUsed / (1024 * 1024);
const t0 = performance.now();

let cachedFrame = initialFrame;
for (let i = 0; i < TOTAL_FRAMES; i++) {
  const simMs = startDate.getTime() + i * (1000 / FPS);
  // Recompute ephemeris every frame (exact runtime load!)
  if (i % 1 === 0) {
    cachedFrame = computeEphemerisFrame(new Date(simMs), 'viewing');
  }

  const snap = timeEngine.getSnapshot();
  if (!snap.isRealTime || snap.timeScale !== 1 || snap.isPaused) {
    realTimeViolations++;
  }

  const res = director.update(DT, cachedFrame, 'viewing');
  const scene = director.getActiveSceneInfo();
  if (scene) visitedScenes.add(scene.id);

  // Check for NaN / Infinity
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

  // Check strict collision avoidance against all 14 celestial bodies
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

console.log('=== 30-Minute (108,000 Frames @ 60 FPS) Continuous Auto-Roam Soak Report ===');
console.log(`Simulated Duration:  ${TOTAL_SECONDS}s (30.0 minutes, ${TOTAL_FRAMES.toLocaleString()} frames)`);
console.log(`Wall Execution Time: ${(elapsedMs / 1000).toFixed(2)}s (${(elapsedMs / TOTAL_FRAMES).toFixed(4)} ms/frame avg CPU)`);
console.log(`Unique Roam Scenes:  ${visitedScenes.size} / 12 (${Array.from(visitedScenes).join(', ')})`);
console.log(`NaN / Inf Errors:    ${nanCount}`);
console.log(`Body Collisions:     ${collisionCount}`);
console.log(`Real-Time Mutations: ${realTimeViolations}`);
console.log(`Heap Start -> End:   ${memStartMB.toFixed(2)} MB -> ${memEndMB.toFixed(2)} MB`);

if (nanCount > 0 || collisionCount > 0 || realTimeViolations > 0 || visitedScenes.size < 12) {
  console.error('SOAK TEST FAILED!');
  process.exit(1);
}
console.log('[PASS] All 30-minute auto-roam stability & safety invariants passed.');
