import type { BodyId, RoamSceneInfo, ScaleMode } from '../../types/cosmos';
import { BODY_ORDER } from '../../data/bodies';
import type { EphemerisFrame, Vec3D } from '../astronomy/Ephemeris';

interface RoamShotDefinition {
  id: string;
  titleZh: string;
  subtitleZh: string;
  focusBody: BodyId | 'solar-system' | 'deep-space';
  isEarthHero: boolean;
  isIntimateCloseup?: boolean;
  durationSec: number;
  transitionSec: number;
  evaluate: (
    frame: EphemerisFrame,
    t: number,
    scaleMode: ScaleMode,
    aspect: number,
    seed: number,
  ) => { cam: Vec3D; target: Vec3D };
}

function add(a: Vec3D, b: Vec3D): Vec3D {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function sub(a: Vec3D, b: Vec3D): Vec3D {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function scale(a: Vec3D, s: number): Vec3D {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}

function len(a: Vec3D): number {
  return Math.hypot(a.x, a.y, a.z);
}

function norm(a: Vec3D): Vec3D {
  const l = len(a);
  return l > 1e-12 ? { x: a.x / l, y: a.y / l, z: a.z / l } : { x: 1, y: 0, z: 0 };
}

function cross(a: Vec3D, b: Vec3D): Vec3D {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function dot(a: Vec3D, b: Vec3D): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function lerpVec(a: Vec3D, b: Vec3D, t: number): Vec3D {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  };
}

function smootherstep01(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * c * (c * (c * 6 - 15) + 10);
}

/**
 * Computes responsive distance multiplier for narrow portrait mobile screens (e.g. iPhone 16 393x852).
 * Full-planet views pull back cleanly so planets never clip off left/right screen edges;
 * intimate limb/aurora close-ups scale gently to keep dramatic immersion.
 */
export function getAspectDistanceMultiplier(aspect: number, isCloseup = false): number {
  if (aspect >= 1.0) return 1.0;
  const raw = 1.04 / Math.max(aspect, 0.44);
  return isCloseup ? Math.min(1.42, 0.62 + raw * 0.38) : Math.min(2.05, raw);
}

/**
 * Builds an orthonormal Sun-aligned local framing basis around any celestial body.
 */
function bodySunBasis(frame: EphemerisFrame, id: BodyId): {
  pos: Vec3D;
  r: number;
  sunDir: Vec3D;
  up: Vec3D;
  right: Vec3D;
} {
  const st = frame[id];
  const sunDir = norm(st.trueSunDir);
  const rawUp = Math.abs(dot(st.northPole, sunDir)) > 0.92 ? { x: 0, y: 1, z: 0 } : st.northPole;
  const right = norm(cross(sunDir, rawUp));
  const up = norm(cross(right, sunDir));
  return { pos: st.worldPos, r: st.worldRadius, sunDir, up, right };
}

/**
 * Computes camera position on an orbital sphere around a body in Sun-aligned coordinates.
 * az = 0 -> subsolar day side; az = PI/2 -> terminator; az = PI -> antisolar night side.
 */
function orbitalPoint(
  basis: { pos: Vec3D; r: number; sunDir: Vec3D; up: Vec3D; right: Vec3D },
  distMult: number,
  azimuthRad: number,
  elevRad: number,
): Vec3D {
  const d = basis.r * distMult;
  const cosE = Math.cos(elevRad);
  const dir = add(
    add(scale(basis.sunDir, Math.cos(azimuthRad) * cosE), scale(basis.right, Math.sin(azimuthRad) * cosE)),
    scale(basis.up, Math.sin(elevRad)),
  );
  return add(basis.pos, scale(dir, d));
}

/**
 * Evaluates the Earth Orbital Sunrise pose for a normalized dawn progress u in [0..1]:
 * - u = 0.0: Deep inside Earth's night-side umbra (Sun 100% hidden behind Earth, vis = 0.0)
 * - u = 0.5: Sun grazing Earth's curved dawn atmosphere limb (partial emergence, golden sunrise!)
 * - u = 1.0: Sun risen cleanly above Earth's glowing sapphire-and-gold horizon (vis = 1.0)
 * Achieved purely via camera orbital motion — NEVER moves the real-time Sun!
 */
/**
 * Evaluates the J-Cosmos V1.2 6-Beat Continuous ISS Earth Orbital Sunrise Pose for u in [0..1]:
 *
 *   Beat 1 (0.00 -> 0.16): Deep Earth night hemisphere, city lights & deep cosmos (Sun strictly hidden, vis = 0.0)
 *   Beat 2 (0.16 -> 0.34): Smoothly approaches Earth's curved dark horizon (low-Earth-orbit sweeping arc!)
 *   Beat 3 (0.34 -> 0.50): Pre-dawn ignition — deep indigo -> cerulean -> orange-red & molten gold horizon scatter (vis = 0.0)
 *   Beat 4 (0.50 -> 0.65): First Light — compact, realistic Sun emerges cleanly over Earth's curved limb (diamond ring!)
 *   Beat 5 (0.65 -> 0.84): Rising dawn illuminates Earth's multi-layered atmosphere and clouds
 *   Beat 6 (0.84 -> 1.00): Serene meditative hold at the single most breathtaking sunrise composition
 *
 * Dedicated framing per viewport aspect ratio (Desktop 16:9, Mobile Portrait 393x852, Mobile Landscape 852x393).
 * Purely geometric camera trajectory — NEVER alters real-time astronomy or Sun position!
 */
export function evaluateEarthSunrisePose(
  frame: EphemerisFrame,
  u: number,
  aspect: number,
): { cam: Vec3D; target: Vec3D } {
  const b = bodySunBasis(frame, 'earth');
  const isPortrait = aspect < 0.85;
  const isWideLandscape = aspect > 1.78;
  const aspectK = isPortrait ? Math.min(1.52, 0.78 + 0.36 / Math.max(aspect, 0.44)) : 1.0;

  // Smooth C2 continuous ISS orbital distance profile:
  // Starts at 2.48 R (night + glowing cities), arcs gracefully closer to Earth's curved horizon (1.88 R),
  // then lifts subtly to 2.14 R as sunlight sweeps across the atmosphere & clouds!
  const approachPhase = smootherstep01((u - 0.06) / 0.36);
  const liftPhase = smootherstep01((u - 0.56) / 0.36);
  const baseDist = (2.48 - 0.60 * approachPhase + 0.26 * liftPhase) * aspectK;

  // Exact Earth angular limb radius as seen from current orbital distance
  const phiLimb = Math.asin(Math.min(0.92, 1.0 / baseDist));
  const distEarthSun = Math.max(10, len(sub(frame.sun.worldPos, frame.earth.worldPos)));
  const sunParallax = Math.atan((baseDist * b.r * Math.sin(phiLimb)) / distEarthSun);

  // Piecewise smooth angular offset relative to Earth's exact limb:
  //   Beat 1-3 (u=0.00..0.48): -0.30 rad -> -0.024 rad (100% occluded, pre-dawn horizon ignites!)
  //   Beat 4   (u=0.48..0.62): -0.024 rad -> +0.024 rad (slow 6.5s Diamond-Ring First Light crossing!)
  //   Beat 5   (u=0.62..0.84): +0.024 rad -> +0.092 rad (rising compact Sun illuminates atmosphere & clouds)
  //   Beat 6   (u=0.84..1.00): +0.092 rad -> +0.106 rad (serene meditative hold at golden sunrise!)
  let limbOffset: number;
  if (u < 0.48) {
    const p = smootherstep01(u / 0.48);
    limbOffset = -0.30 + p * 0.276;
  } else if (u < 0.62) {
    const p = (u - 0.48) / 0.14;
    limbOffset = -0.024 + p * 0.048;
  } else if (u < 0.84) {
    const p = smootherstep01((u - 0.62) / 0.22);
    limbOffset = 0.024 + p * 0.068;
  } else {
    const p = smootherstep01((u - 0.84) / 0.16);
    limbOffset = 0.092 + p * 0.014;
  }

  // Exact 3D angular separation gamma from antisolar axis (-sunDir) along slightly inclined orbital plane
  const gamma = Math.max(0.06, phiLimb + sunParallax + limbOffset);
  const orbitTilt = 0.12;
  const lateralDir = add(scale(b.right, Math.cos(orbitTilt)), scale(b.up, Math.sin(orbitTilt)));
  const camDir = add(scale(b.sunDir, -Math.cos(gamma)), scale(lateralDir, Math.sin(gamma)));
  const cam = add(b.pos, scale(camDir, baseDist * b.r));

  const sweepCurve = smootherstep01(u);

  // Aim directly along Earth's glowing sunrise limb so Earth's curved horizon fills the left/lower half
  // while the compact rising Sun emerges right inside the center-right negative space (NEVER clipped off-screen!)
  const limbGazeMult = isPortrait
    ? 0.56 + sweepCurve * 0.28
    : isWideLandscape
      ? 0.72 + sweepCurve * 0.26
      : 0.74 + sweepCurve * 0.24;
  const lookUpMult = isPortrait
    ? 0.24 + liftPhase * 0.08
    : isWideLandscape
      ? 0.06 + liftPhase * 0.04
      : 0.05 + liftPhase * 0.06;
  const lookSunMult = 0.24 + sweepCurve * 0.26;

  const lookOffset = add(
    add(scale(lateralDir, b.r * limbGazeMult), scale(b.up, b.r * lookUpMult)),
    scale(b.sunDir, b.r * lookSunMult),
  );
  return { cam, target: add(b.pos, lookOffset) };
}

/**
 * Evaluates a dramatic orbital Polar Aurora view over Earth's astronomical winter/night pole
 * (North Pole during Northern Winter Dec, South Pole during Southern Winter Jun) so the
 * living multi-curtain Aurora blazes vividly above Earth's dark curved polar horizon!
 */
export function evaluateEarthAuroraPose(
  frame: EphemerisFrame,
  t: number,
  aspect: number,
): { cam: Vec3D; target: Vec3D } {
  const b = bodySunBasis(frame, 'earth');
  // Automatically pick the dark/winter polar hemisphere for genuine polar-night aurora majesty!
  const northSunDot = dot(frame.earth.northPole, frame.earth.trueSunDir);
  const hemi = northSunDot <= 0.06 ? 1 : -1;

  // Elevated polar orbit (~58°-66° latitude) framing the entire dancing auroral oval & glowing cities!
  const distMult = (2.52 - t * 0.18) * getAspectDistanceMultiplier(aspect, true);
  const az = Math.PI - 0.62 + t * 0.72;
  const elev = hemi * (1.02 + Math.sin(t * Math.PI) * 0.14);
  const cam = orbitalPoint(b, distMult, az, elev);

  const target = add(
    b.pos,
    add(
      scale(b.up, hemi * b.r * (aspect < 1.0 ? 0.78 : 0.74)),
      scale(b.right, b.r * (aspect < 1.0 ? 0.02 : 0.18)),
    ),
  );
  return { cam, target };
}

/**
 * J-Cosmos V1.1 Cinema Shot Repertoire:
 * - 5 Earth Protagonist Hero Scenes (~60% weighted screen time!)
 * - 6 Extended Solar System Cinematic Scenes (~40% weighted screen time!)
 * Every shot respects clock-safe negative space, curved motion, and portrait/landscape aspect ratios.
 */
const SHOTS: RoamShotDefinition[] = [
  // ===================== EARTH PROTAGONIST SCENES (~60% WEIGHT) =====================
  {
    id: 'earth-orbital-sunrise',
    titleZh: '地球軌道日出',
    subtitleZh: '國際太空站視角 · 大氣散射與晨曦初現',
    focusBody: 'earth',
    isEarthHero: true,
    isIntimateCloseup: true,
    durationSec: 46,
    transitionSec: 5.5,
    evaluate(frame, t, _scale, aspect) {
      return evaluateEarthSunrisePose(frame, t, aspect);
    },
  },
  {
    id: 'earth-polar-aurora',
    titleZh: '極地極光之舞',
    subtitleZh: '地球高緯度 · 流動極光光幕與星海',
    focusBody: 'earth',
    isEarthHero: true,
    isIntimateCloseup: true,
    durationSec: 28,
    transitionSec: 6.0,
    evaluate(frame, t, _scale, aspect) {
      return evaluateEarthAuroraPose(frame, t, aspect);
    },
  },
  {
    id: 'earth-limb-glide',
    titleZh: '大氣層弧線掠影',
    subtitleZh: '地球低軌 · 湛藍大氣邊緣與雲海',
    focusBody: 'earth',
    isEarthHero: true,
    isIntimateCloseup: true,
    durationSec: 26,
    transitionSec: 6.0,
    evaluate(frame, t, _scale, aspect) {
      const b = bodySunBasis(frame, 'earth');
      const distMult = (1.88 + Math.sin(t * Math.PI) * 0.18) * getAspectDistanceMultiplier(aspect, true);
      const az = 0.72 + t * 0.78;
      const elev = 0.34 - t * 0.26;
      const cam = orbitalPoint(b, distMult, az, elev);

      // Look tangentially along Earth's luminous blue-gold limb, leaving generous dark sky above for clock
      const target = add(
        b.pos,
        add(
          scale(b.right, b.r * (aspect < 1.0 ? 0.08 : 0.34)),
          scale(b.up, b.r * (aspect < 1.0 ? 0.42 : 0.26)),
        ),
      );
      return { cam, target };
    },
  },
  {
    id: 'earth-night-cities',
    titleZh: '夜色微光巡航',
    subtitleZh: '地球夜半球 · 城市燈火與晨昏交界',
    focusBody: 'earth',
    isEarthHero: true,
    durationSec: 28,
    transitionSec: 6.0,
    evaluate(frame, t, _scale, aspect, seed) {
      const b = bodySunBasis(frame, 'earth');
      const dirSign = seed > 0.5 ? 1 : -1;
      const distMult = (2.88 - Math.sin(t * Math.PI) * 0.28) * getAspectDistanceMultiplier(aspect, false);
      const az = dirSign * (1.82 - t * 0.68);
      const elev = 0.22 - t * 0.24;
      const cam = orbitalPoint(b, distMult, az, elev);

      // Clock-aware off-center composition
      const target = add(
        b.pos,
        add(
          scale(b.right, dirSign * b.r * (aspect < 1.0 ? 0.04 : 0.28)),
          scale(b.up, b.r * (aspect < 1.0 ? 0.26 : 0.08)),
        ),
      );
      return { cam, target };
    },
  },
  {
    id: 'earth-closeup-pullback',
    titleZh: '由蔚藍退向星海',
    subtitleZh: '地球特寫緩慢拉遠 · 融入深空銀河',
    focusBody: 'earth',
    isEarthHero: true,
    durationSec: 28,
    transitionSec: 6.0,
    evaluate(frame, t, _scale, aspect) {
      const b = bodySunBasis(frame, 'earth');
      // Dramatic slow pullback from intimate sunlit cloud tops out into tranquil starfield
      const easeOut = 1 - Math.pow(1 - t, 2.2);
      const distMult = (2.15 + easeOut * 3.15) * getAspectDistanceMultiplier(aspect, false);
      const az = 0.58 + t * 0.52;
      const elev = 0.16 + t * 0.18;
      const cam = orbitalPoint(b, distMult, az, elev);

      const target = add(
        b.pos,
        add(
          scale(b.right, b.r * (aspect < 1.0 ? 0.02 : 0.35 + easeOut * 0.35)),
          scale(b.up, b.r * (aspect < 1.0 ? 0.32 : 0.12)),
        ),
      );
      return { cam, target };
    },
  },

  // ===================== EXTENDED SOLAR SYSTEM SCENES (~40% WEIGHT) =====================
  {
    id: 'moon-earthrise',
    titleZh: '月隅望鄉',
    subtitleZh: '月球晨昏線 · 遠望深空中的藍色地球',
    focusBody: 'moon',
    isEarthHero: false,
    durationSec: 25,
    transitionSec: 6.5,
    evaluate(frame, t, _scale, aspect) {
      const moon = frame.moon;
      const earth = frame.earth;
      const moonToEarth = norm(sub(earth.worldPos, moon.worldPos));
      const up = moon.northPole;
      const side = norm(cross(moonToEarth, up));

      const k = getAspectDistanceMultiplier(aspect, true);
      const lateral = (0.98 + t * 0.52) * moon.worldRadius * k;
      const back = (2.75 - t * 0.36) * moon.worldRadius * k;
      const lift = (0.34 - t * 0.14) * moon.worldRadius * k;
      const cam = add(
        moon.worldPos,
        add(add(scale(moonToEarth, -back), scale(side, lateral)), scale(up, lift)),
      );
      const midTarget = lerpVec(
        add(moon.worldPos, scale(side, moon.worldRadius * 0.45)),
        earth.worldPos,
        0.48 + t * 0.24,
      );
      return { cam, target: midTarget };
    },
  },
  {
    id: 'saturn-backlit-rings',
    titleZh: '土星逆光環影',
    subtitleZh: '逆光剪影 · 前向散射冰環與星體投影',
    focusBody: 'saturn',
    isEarthHero: false,
    durationSec: 28,
    transitionSec: 7.0,
    evaluate(frame, t, _scale, aspect) {
      const b = bodySunBasis(frame, 'saturn');
      const distMult = (4.85 - t * 0.40) * getAspectDistanceMultiplier(aspect, false);
      const az = Math.PI - 0.34 + t * 0.48;
      const elev = 0.23 + Math.sin(t * Math.PI) * 0.09;
      const cam = orbitalPoint(b, distMult, az, elev);

      const target = add(
        b.pos,
        add(
          scale(b.right, b.r * (aspect < 1.0 ? 0.06 : 0.32)),
          scale(b.up, b.r * (aspect < 1.0 ? 0.36 : 0.12)),
        ),
      );
      return { cam, target };
    },
  },
  {
    id: 'saturn-ring-skim',
    titleZh: '掠過土星冰環',
    subtitleZh: '土星環帶 · 卡西尼環縫與光影層次',
    focusBody: 'saturn',
    isEarthHero: false,
    durationSec: 26,
    transitionSec: 6.5,
    evaluate(frame, t, _scale, aspect) {
      const b = bodySunBasis(frame, 'saturn');
      const distMult = (4.35 - Math.sin(t * Math.PI) * 0.55) * getAspectDistanceMultiplier(aspect, false);
      const az = 0.52 + t * 0.86;
      const elev = 0.30 - t * 0.18;
      const cam = orbitalPoint(b, distMult, az, elev);

      const target = add(
        b.pos,
        add(
          scale(b.right, b.r * (aspect < 1.0 ? 0.04 : 0.35)),
          scale(b.up, b.r * (aspect < 1.0 ? 0.34 : 0.10)),
        ),
      );
      return { cam, target };
    },
  },
  {
    id: 'jupiter-from-moon',
    titleZh: '伽利略衛星望木星',
    subtitleZh: '木星多層雲帶 · 風暴漩渦與衛星前景',
    focusBody: 'jupiter',
    isEarthHero: false,
    durationSec: 25,
    transitionSec: 6.5,
    evaluate(frame, t, _scale, aspect, seed) {
      const moonId: BodyId = seed > 0.5 ? 'io' : 'europa';
      const moon = frame[moonId];
      const jup = frame.jupiter;
      const mToJ = norm(sub(jup.worldPos, moon.worldPos));
      const up = jup.northPole;
      const side = norm(cross(mToJ, up));

      const k = getAspectDistanceMultiplier(aspect, true);
      // Float gracefully past the sunlit side of Io/Europa while framing gigantic Jupiter in background
      const cam = add(
        moon.worldPos,
        add(
          add(scale(mToJ, -moon.worldRadius * (3.8 - t * 0.6) * k), scale(side, moon.worldRadius * (1.8 + t * 0.9) * k)),
          scale(up, moon.worldRadius * (0.55 - t * 0.25) * k),
        ),
      );
      const target = lerpVec(moon.worldPos, jup.worldPos, 0.78 + t * 0.14);
      return { cam, target };
    },
  },
  {
    id: 'mars-venus-vista',
    titleZh: '內太陽系光影巡禮',
    subtitleZh: '火星赤色暮光與金星金白眉月',
    focusBody: 'mars',
    isEarthHero: false,
    durationSec: 22,
    transitionSec: 6.5,
    evaluate(frame, t, _scale, aspect, seed) {
      const targetId: BodyId = seed > 0.5 ? 'mars' : 'venus';
      const b = bodySunBasis(frame, targetId);
      const isVenus = targetId === 'venus';
      const distMult = (isVenus ? 2.95 : 2.75) * getAspectDistanceMultiplier(aspect, false);
      const az = isVenus ? 2.02 + t * 0.44 : 0.88 + t * 0.58;
      const elev = isVenus ? -0.06 + t * 0.20 : 0.18 + t * 0.12;
      const cam = orbitalPoint(b, distMult, az, elev);

      const target = add(
        b.pos,
        add(
          scale(b.right, b.r * (aspect < 1.0 ? 0.04 : 0.30)),
          scale(b.up, b.r * (aspect < 1.0 ? 0.26 : 0.08)),
        ),
      );
      return { cam, target };
    },
  },
  {
    id: 'solar-cosmos-vista',
    titleZh: '太陽系深空遠景',
    subtitleZh: '群星運行 · 銀河星雲與空間層次',
    focusBody: 'solar-system',
    isEarthHero: false,
    durationSec: 25,
    transitionSec: 7.0,
    evaluate(frame, t, scaleMode, aspect) {
      const sun = frame.sun.worldPos;
      const baseR = scaleMode === 'viewing' ? 235 : 54000;
      const radius = baseR * getAspectDistanceMultiplier(aspect, false) * (0.94 + t * 0.16);
      const angle = 0.25 + t * 0.46;
      const elev = 0.40 + Math.sin(t * Math.PI) * 0.14;
      const cam: Vec3D = {
        x: sun.x + Math.cos(angle) * Math.cos(elev) * radius,
        y: sun.y + Math.sin(elev) * radius,
        z: sun.z + Math.sin(angle) * Math.cos(elev) * radius,
      };
      const target: Vec3D = {
        x: sun.x + Math.cos(angle + 1.1) * radius * 0.06,
        y: sun.y + (aspect < 1.0 ? radius * 0.08 : 0),
        z: sun.z + Math.sin(angle + 1.1) * radius * 0.06,
      };
      return { cam, target };
    },
  },
];

/**
 * J-Cosmos V1.1 Emotional Cinema Auto-Roam Director:
 * - Earth Protagonist Weighting: ~60% of viewing time celebrates Earth (orbital sunrise,
 *   living polar aurora, atmospheric limb glide, city lights, close-up to cosmos pullback),
 *   ~40% explores Moon, Saturn, Jupiter & Galilean moons, Mars/Venus, and Solar System vistas!
 * - Organic curved transitions, clock-aware off-center composition, portrait/landscape framing
 * - Strictly collision-free & NEVER mutates TimeEngine!
 */
export class AutoRoamDirector {
  private active = false;
  private currentShotIndex = 0;
  private shotElapsed = 0;
  private shotSeed = 0.5;
  private recentHistory: number[] = [];
  private earthShotCounter = 0;
  private totalShotCounter = 0;

  private transitionElapsed = 0;
  private transitionDuration = 5.5;
  private fromCam: Vec3D = { x: 0, y: 0, z: 0 };
  private fromTarget: Vec3D = { x: 0, y: 0, z: 0 };

  public isActive(): boolean {
    return this.active;
  }

  public getActiveSceneInfo(): RoamSceneInfo | null {
    if (!this.active) return null;
    const s = SHOTS[this.currentShotIndex];
    return {
      id: s.id,
      titleZh: s.titleZh,
      subtitleZh: s.subtitleZh,
      focusBody: s.focusBody,
    };
  }

  public getFocusedBody(): BodyId | null {
    if (!this.active) return null;
    const fb = SHOTS[this.currentShotIndex].focusBody;
    return fb === 'solar-system' || fb === 'deep-space' ? null : fb;
  }

  public start(
    currentCam: Vec3D,
    currentTarget: Vec3D,
    currentFocusBody: BodyId | null,
    forcedShotId?: string,
    instantStart = false,
  ): void {
    this.active = true;
    this.fromCam = { ...currentCam };
    this.fromTarget = { ...currentTarget };
    this.shotElapsed = 0;
    this.shotSeed = Math.random();

    if (forcedShotId) {
      const idx = SHOTS.findIndex((s) => s.id === forcedShotId);
      this.currentShotIndex = idx >= 0 ? idx : 0;
    } else {
      // Auto-roam always prioritizes the two flagship Earth scenes first (Earth Sunrise & Earth Aurora)!
      const sunriseIdx = SHOTS.findIndex((s) => s.id === 'earth-orbital-sunrise');
      const auroraIdx = SHOTS.findIndex((s) => s.id === 'earth-polar-aurora');
      if (this.totalShotCounter === 0 && sunriseIdx >= 0) {
        this.currentShotIndex = sunriseIdx;
      } else if (!this.recentHistory.includes(sunriseIdx) && Math.random() < 0.55) {
        this.currentShotIndex = sunriseIdx;
      } else if (!this.recentHistory.includes(auroraIdx)) {
        this.currentShotIndex = auroraIdx;
      } else if (currentFocusBody === 'earth') {
        this.currentShotIndex = sunriseIdx >= 0 ? sunriseIdx : 0;
      } else {
        this.currentShotIndex = this.pickNextShotIndex();
      }
    }

    this.recordHistory(this.currentShotIndex);
    this.transitionDuration = instantStart ? 0.01 : Math.min(4.8, SHOTS[this.currentShotIndex].transitionSec);
    this.transitionElapsed = instantStart ? this.transitionDuration : 0;
  }

  public stop(): void {
    this.active = false;
  }

  public update(
    dt: number,
    frame: EphemerisFrame,
    scaleMode: ScaleMode,
    aspect = 16 / 9,
  ): { cam: Vec3D; target: Vec3D; focusBody: BodyId | null } {
    const shot = SHOTS[this.currentShotIndex];

    if (this.transitionElapsed < this.transitionDuration) {
      this.transitionElapsed += dt;
      // Blend gracefully into shot motion during final 40% of transition for continuous spatial flow
      const overlap = Math.max(0, (this.transitionElapsed / this.transitionDuration - 0.60) / 0.40);
      this.shotElapsed += dt * overlap * 0.45;
    } else {
      this.shotElapsed += dt;
    }

    const t = Math.min(1, this.shotElapsed / shot.durationSec);
    // Earth Orbital Sunrise already implements its own dedicated 6-beat cinematic easing curve;
    // other shots apply gentle lyrical ease-in-out
    const easedT =
      shot.id === 'earth-orbital-sunrise' ? t : 0.12 * t + 0.88 * smootherstep01(t);
    const desired = shot.evaluate(frame, easedT, scaleMode, aspect, this.shotSeed);

    let outCam = desired.cam;
    let outTarget = desired.target;

    if (this.transitionElapsed < this.transitionDuration) {
      const u = smootherstep01(this.transitionElapsed / this.transitionDuration);
      const chord = sub(desired.cam, this.fromCam);
      const chordLen = len(chord);
      const liftDir = norm(cross(chord, { x: 0, y: 1, z: 0.12 }));
      const arcLift = Math.sin(u * Math.PI) * Math.min(chordLen * 0.15, 38);
      const baseCam = lerpVec(this.fromCam, desired.cam, u);
      outCam = add(baseCam, scale(liftDir, arcLift));
      outTarget = lerpVec(this.fromTarget, desired.target, u);
    }

    outCam = enforceCollisionSafety(outCam, frame);

    if (this.shotElapsed >= shot.durationSec) {
      this.fromCam = { ...outCam };
      this.fromTarget = { ...outTarget };
      this.currentShotIndex = this.pickNextShotIndex();
      this.recordHistory(this.currentShotIndex);
      this.shotElapsed = 0;
      this.transitionElapsed = 0;
      this.transitionDuration = SHOTS[this.currentShotIndex].transitionSec;
      this.shotSeed = Math.random();
    }

    return {
      cam: outCam,
      target: outTarget,
      focusBody: this.getFocusedBody(),
    };
  }

  /**
   * Selects the next scene with ~60% Earth protagonist weighting and zero immediate repetition.
   */
  private pickNextShotIndex(): number {
    const earthRatio = this.totalShotCounter > 0 ? this.earthShotCounter / this.totalShotCounter : 0.6;
    // Dynamically steer probability toward 60% Earth scenes while feeling completely organic
    const wantEarth =
      earthRatio < 0.52 ? true : earthRatio > 0.68 ? false : Math.random() < 0.60;

    const preferred: number[] = [];
    const fallback: number[] = [];
    for (let i = 0; i < SHOTS.length; i++) {
      if (this.recentHistory.includes(i)) continue;
      if (SHOTS[i].isEarthHero === wantEarth) {
        preferred.push(i);
      } else {
        fallback.push(i);
      }
    }

    const pool =
      preferred.length > 0
        ? preferred
        : fallback.length > 0
          ? fallback
          : SHOTS.map((_, i) => i).filter((i) => i !== this.currentShotIndex);

    return pool[Math.floor(Math.random() * pool.length)];
  }

  private recordHistory(idx: number): void {
    this.totalShotCounter += 1;
    if (SHOTS[idx].isEarthHero) {
      this.earthShotCounter += 1;
    }
    this.recentHistory.push(idx);
    if (this.recentHistory.length > 4) {
      this.recentHistory.shift();
    }
  }
}

export function enforceCollisionSafety(cam: Vec3D, frame: EphemerisFrame): Vec3D {
  let safe = { ...cam };
  for (const id of BODY_ORDER) {
    const st = frame[id];
    const d = sub(safe, st.worldPos);
    const dist = len(d);
    const minClearance = st.worldRadius * (id === 'sun' ? 1.55 : 1.24);
    if (dist < minClearance) {
      const pushDir = dist > 1e-6 ? scale(d, 1 / dist) : { x: 0, y: 1, z: 0 };
      safe = add(st.worldPos, scale(pushDir, minClearance));
    }

    if (id === 'saturn') {
      const rel = sub(safe, st.worldPos);
      const h = dot(rel, st.northPole);
      const radial = len(sub(rel, scale(st.northPole, h)));
      const minRingClear = st.worldRadius * 0.14;
      if (radial > st.worldRadius * 1.18 && radial < st.worldRadius * 2.42 && Math.abs(h) < minRingClear) {
        const sign = h >= 0 ? 1 : -1;
        safe = add(safe, scale(st.northPole, sign * (minRingClear - Math.abs(h))));
      }
    }
  }
  return safe;
}
