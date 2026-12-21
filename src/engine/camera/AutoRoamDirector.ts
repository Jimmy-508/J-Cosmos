import type { BodyId, RoamSceneInfo, ScaleMode } from '../../types/cosmos';
import { BODY_ORDER } from '../../data/bodies';
import type { EphemerisFrame, Vec3D } from '../astronomy/Ephemeris';

interface RoamShotDefinition {
  id: string;
  titleZh: string;
  subtitleZh: string;
  focusBody: BodyId | 'solar-system' | 'deep-space';
  durationSec: number;
  transitionSec: number;
  /** Computes desired Float64 world camera position and lookAt target at normalized shot progress t in [0..1] */
  evaluate: (
    frame: EphemerisFrame,
    t: number,
    scaleMode: ScaleMode,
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

function smoothstep01(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

function smootherstep01(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * c * (c * (c * 6 - 15) + 10);
}

/**
 * Constructs an orthonormal Sun-aligned local framing basis around any celestial body:
 * - sunDir: unit vector from body toward Sun
 * - up: body's north pole orthogonalized to sunDir
 * - right: sunDir × up (points along terminator!)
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

/** Places a camera in spherical-like orbital coordinates within a body's Sun-aligned basis. */
function orbitalPoint(
  basis: { pos: Vec3D; r: number; sunDir: Vec3D; up: Vec3D; right: Vec3D },
  distMult: number,
  azimuthRad: number, // 0 = sunlit subsolar, PI/2 = terminator, PI = backlit night side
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

const SHOTS: RoamShotDefinition[] = [
  {
    id: 'earth-orbit',
    titleZh: '蔚藍軌道巡航',
    subtitleZh: '地球 · 即時晝夜與雲層流轉',
    focusBody: 'earth',
    durationSec: 22,
    transitionSec: 5.5,
    evaluate(frame, t, _scale, seed) {
      const b = bodySunBasis(frame, 'earth');
      const dirSign = seed > 0.5 ? 1 : -1;
      const az = dirSign * (0.42 + t * 0.72);
      const elev = 0.24 - t * 0.16;
      const dist = 3.05 - Math.sin(t * Math.PI) * 0.35;
      const cam = orbitalPoint(b, dist, az, elev);
      // Off-center rule-of-thirds composition (Earth breathes on one side of frame)
      const offset = add(scale(b.right, -dirSign * b.r * 0.34), scale(b.up, -b.r * 0.1));
      return { cam, target: add(b.pos, offset) };
    },
  },
  {
    id: 'earth-sunrise',
    titleZh: '晨昏光弧',
    subtitleZh: '地球日出交界 · 夜間城市微光',
    focusBody: 'earth',
    durationSec: 20,
    transitionSec: 5.0,
    evaluate(frame, t) {
      const b = bodySunBasis(frame, 'earth');
      // Skim from twilight night side across the golden sunrise limb
      const az = 1.92 - t * 0.56;
      const elev = -0.06 + t * 0.28;
      const dist = 2.05 + t * 0.32;
      const cam = orbitalPoint(b, dist, az, elev);
      const look = add(b.pos, add(scale(b.sunDir, b.r * 0.22), scale(b.right, b.r * 0.42)));
      return { cam, target: look };
    },
  },
  {
    id: 'earth-aurora',
    titleZh: '極光光幕',
    subtitleZh: '地球極地 · 磁層極光與星空',
    focusBody: 'earth',
    durationSec: 20,
    transitionSec: 5.0,
    evaluate(frame, t, _scale, seed) {
      const b = bodySunBasis(frame, 'earth');
      const hemi = seed > 0.45 ? 1 : -1; // Alternate North & South polar auroras
      const az = 2.18 + t * 0.65;
      const elev = hemi * (0.84 + Math.sin(t * Math.PI) * 0.22);
      const dist = 2.28 - t * 0.18;
      const cam = orbitalPoint(b, dist, az, elev);
      const target = add(b.pos, add(scale(b.up, hemi * b.r * 0.58), scale(b.right, -b.r * 0.18)));
      return { cam, target };
    },
  },
  {
    id: 'moon-skim',
    titleZh: '靜謐月面掠影',
    subtitleZh: '月球 · 隕石坑晨昏陰影',
    focusBody: 'moon',
    durationSec: 18,
    transitionSec: 5.0,
    evaluate(frame, t) {
      const b = bodySunBasis(frame, 'moon');
      const az = 1.32 - t * 0.62;
      const elev = 0.22 - t * 0.24;
      const dist = 2.25 + Math.sin(t * Math.PI) * 0.35;
      const cam = orbitalPoint(b, dist, az, elev);
      const target = add(b.pos, add(scale(b.right, b.r * 0.28), scale(b.up, -b.r * 0.08)));
      return { cam, target };
    },
  },
  {
    id: 'moon-to-earth',
    titleZh: '月隅望鄉',
    subtitleZh: '自月球邊緣遠望藍色地球',
    focusBody: 'moon',
    durationSec: 20,
    transitionSec: 5.5,
    evaluate(frame, t) {
      const moon = frame.moon;
      const earth = frame.earth;
      const moonToEarth = norm(sub(earth.worldPos, moon.worldPos));
      const up = moon.northPole;
      const side = norm(cross(moonToEarth, up));

      // Position camera just behind and to the side of Moon, looking past Moon's limb toward Earth
      const lateral = (0.95 + t * 0.55) * moon.worldRadius;
      const back = (2.65 - t * 0.35) * moon.worldRadius;
      const lift = (0.38 - t * 0.18) * moon.worldRadius;
      const cam = add(
        moon.worldPos,
        add(add(scale(moonToEarth, -back), scale(side, lateral)), scale(up, lift)),
      );
      const midTarget = lerpVec(
        add(moon.worldPos, scale(side, moon.worldRadius * 0.5)),
        earth.worldPos,
        0.55 + t * 0.2,
      );
      return { cam, target: midTarget };
    },
  },
  {
    id: 'jupiter-galilean',
    titleZh: '巨行星交響',
    subtitleZh: '木星雲帶與伽利略衛星群',
    focusBody: 'jupiter',
    durationSec: 22,
    transitionSec: 6.0,
    evaluate(frame, t) {
      const b = bodySunBasis(frame, 'jupiter');
      const az = 0.68 + t * 0.58;
      const elev = 0.14 - t * 0.12;
      const dist = 3.55 - t * 0.45;
      const cam = orbitalPoint(b, dist, az, elev);
      const target = add(b.pos, scale(b.right, -b.r * 0.36));
      return { cam, target };
    },
  },
  {
    id: 'saturn-ring-skim',
    titleZh: '掠過土星冰環',
    subtitleZh: '土星環帶 · 環影與微光層次',
    focusBody: 'saturn',
    durationSec: 24,
    transitionSec: 6.0,
    evaluate(frame, t) {
      const b = bodySunBasis(frame, 'saturn');
      // Skim gracefully above Saturn's ring plane (ring radius reaches 2.34 R)
      const az = 0.55 + t * 0.95;
      const elev = 0.30 - t * 0.21;
      const dist = 4.25 - Math.sin(t * Math.PI) * 0.65;
      const cam = orbitalPoint(b, dist, az, elev);
      const target = add(b.pos, add(scale(b.right, -b.r * 0.42), scale(b.up, b.r * 0.08)));
      return { cam, target };
    },
  },
  {
    id: 'saturn-backlit',
    titleZh: '逆光環影',
    subtitleZh: '土星逆光剪影與散射光環',
    focusBody: 'saturn',
    durationSec: 22,
    transitionSec: 6.0,
    evaluate(frame, t) {
      const b = bodySunBasis(frame, 'saturn');
      // Backlit Cassini-style silhouette: Sun is almost directly behind Saturn!
      const az = Math.PI - 0.36 + t * 0.54;
      const elev = 0.24 + Math.sin(t * Math.PI) * 0.1;
      const dist = 4.65 - t * 0.35;
      const cam = orbitalPoint(b, dist, az, elev);
      const target = add(b.pos, scale(b.right, b.r * 0.28));
      return { cam, target };
    },
  },
  {
    id: 'mars-closeup',
    titleZh: '赤色荒原特寫',
    subtitleZh: '火星 · 氧化鐵地貌與稀薄大氣',
    focusBody: 'mars',
    durationSec: 18,
    transitionSec: 5.5,
    evaluate(frame, t) {
      const b = bodySunBasis(frame, 'mars');
      const az = 0.95 + t * 0.55;
      const elev = 0.18 + t * 0.12;
      const dist = 2.65 - t * 0.25;
      const cam = orbitalPoint(b, dist, az, elev);
      const target = add(b.pos, scale(b.right, -b.r * 0.3));
      return { cam, target };
    },
  },
  {
    id: 'venus-crescent',
    titleZh: '晨星逆光眉月',
    subtitleZh: '金星 · 濃厚金白大氣散射',
    focusBody: 'venus',
    durationSec: 18,
    transitionSec: 5.5,
    evaluate(frame, t) {
      const b = bodySunBasis(frame, 'venus');
      const az = 2.15 + t * 0.45;
      const elev = -0.08 + t * 0.24;
      const dist = 2.85;
      const cam = orbitalPoint(b, dist, az, elev);
      const target = add(b.pos, scale(b.right, b.r * 0.32));
      return { cam, target };
    },
  },
  {
    id: 'ice-giants-vista',
    titleZh: '外太陽系冰藍邊境',
    subtitleZh: '海王星與天王星 · 深空幽藍',
    focusBody: 'neptune',
    durationSec: 19,
    transitionSec: 6.0,
    evaluate(frame, t, _scale, seed) {
      const targetId: BodyId = seed > 0.5 ? 'neptune' : 'uranus';
      const b = bodySunBasis(frame, targetId);
      const az = 0.78 + t * 0.72;
      const elev = 0.26 - t * 0.16;
      const dist = 3.25;
      const cam = orbitalPoint(b, dist, az, elev);
      const target = add(b.pos, scale(b.right, -b.r * 0.34));
      return { cam, target };
    },
  },
  {
    id: 'solar-overview',
    titleZh: '太陽系宏觀全景',
    subtitleZh: '群星運行 · 即時天文軌道全景',
    focusBody: 'solar-system',
    durationSec: 24,
    transitionSec: 6.5,
    evaluate(frame, t, scaleMode) {
      const sun = frame.sun.worldPos;
      const radius = scaleMode === 'viewing' ? 235 : 55000;
      const angle = 0.3 + t * 0.55;
      const elev = 0.42 + Math.sin(t * Math.PI) * 0.14;
      const cam: Vec3D = {
        x: sun.x + Math.cos(angle) * Math.cos(elev) * radius,
        y: sun.y + Math.sin(elev) * radius,
        z: sun.z + Math.sin(angle) * Math.cos(elev) * radius,
      };
      const target: Vec3D = {
        x: sun.x + Math.cos(angle + 1.2) * radius * 0.08,
        y: sun.y,
        z: sun.z + Math.sin(angle + 1.2) * radius * 0.08,
      };
      return { cam, target };
    },
  },
];

/**
 * Cinema-grade Autonomous Roaming Director:
 * - Launches smoothly from whatever camera pose the user left behind (ZERO jump)
 * - Cycles through 12 distinct art-directed shots using non-repeating weighted randomization
 * - Curves smoothly between shots and enforces strict collision avoidance around every celestial body
 * - NEVER touches the TimeEngine (real-time 1x remains undisturbed!)
 */
export class AutoRoamDirector {
  private active = false;
  private currentShotIndex = 0;
  private shotElapsed = 0;
  private shotSeed = 0.5;
  private recentHistory: number[] = [];

  // Smooth entry / inter-shot transition state
  private transitionElapsed = 0;
  private transitionDuration = 4.5;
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

  /**
   * Starts auto-roam smoothly from the current camera pose.
   */
  public start(
    currentCam: Vec3D,
    currentTarget: Vec3D,
    currentFocusBody: BodyId | null,
  ): void {
    this.active = true;
    this.fromCam = { ...currentCam };
    this.fromTarget = { ...currentTarget };
    this.transitionElapsed = 0;
    this.shotElapsed = 0;
    this.shotSeed = Math.random();

    // Pick a cinematic shot related to current focus first if possible for natural visual continuity
    const matchingIdx = currentFocusBody
      ? SHOTS.findIndex((s) => s.focusBody === currentFocusBody)
      : -1;
    if (matchingIdx >= 0 && !this.recentHistory.includes(matchingIdx)) {
      this.currentShotIndex = matchingIdx;
    } else {
      this.currentShotIndex = this.pickNextShotIndex();
    }
    this.recordHistory(this.currentShotIndex);
    this.transitionDuration = Math.min(5.0, SHOTS[this.currentShotIndex].transitionSec);
  }

  public stop(): void {
    this.active = false;
  }

  /**
   * Advances the autonomous tour and returns safe collision-free Float64 camera & target positions.
   */
  public update(
    dt: number,
    frame: EphemerisFrame,
    scaleMode: ScaleMode,
  ): { cam: Vec3D; target: Vec3D; focusBody: BodyId | null } {
    const shot = SHOTS[this.currentShotIndex];

    // Advance transition or shot timer
    if (this.transitionElapsed < this.transitionDuration) {
      this.transitionElapsed += dt;
      // Gently begin shot motion during the final 35% of transition for seamless cinematic flow
      const overlap = Math.max(0, (this.transitionElapsed / this.transitionDuration - 0.65) / 0.35);
      this.shotElapsed += dt * overlap * 0.45;
    } else {
      this.shotElapsed += dt;
    }

    const t = Math.min(1, this.shotElapsed / shot.durationSec);
    const desired = shot.evaluate(frame, smoothstep01(t), scaleMode, this.shotSeed);

    let outCam = desired.cam;
    let outTarget = desired.target;

    // Smooth curved transition arc from previous camera pose to new shot
    if (this.transitionElapsed < this.transitionDuration) {
      const u = smootherstep01(this.transitionElapsed / this.transitionDuration);
      // Add subtle perpendicular arc lift so inter-planetary flights never feel like straight rails
      const chord = sub(desired.cam, this.fromCam);
      const chordLen = len(chord);
      const liftDir = norm(cross(chord, { x: 0, y: 1, z: 0.1 }));
      const arcLift = Math.sin(u * Math.PI) * Math.min(chordLen * 0.16, 45);
      const baseCam = lerpVec(this.fromCam, desired.cam, u);
      outCam = add(baseCam, scale(liftDir, arcLift));
      outTarget = lerpVec(this.fromTarget, desired.target, u);
    }

    // Enforce collision avoidance around every celestial body (and Saturn's ring plane)
    outCam = enforceCollisionSafety(outCam, frame);

    // Move seamlessly to next randomized shot when current scene finishes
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

  private pickNextShotIndex(): number {
    const candidates: number[] = [];
    for (let i = 0; i < SHOTS.length; i++) {
      if (!this.recentHistory.includes(i)) {
        candidates.push(i);
      }
    }
    const pool = candidates.length > 0 ? candidates : SHOTS.map((_, i) => i);
    return pool[Math.floor(Math.random() * pool.length)];
  }

  private recordHistory(idx: number): void {
    this.recentHistory.push(idx);
    if (this.recentHistory.length > 5) {
      this.recentHistory.shift();
    }
  }
}

/**
 * Prevents the camera from ever intersecting any planet, moon, Sun, or Saturn's dense ring plane.
 */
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

    // Keep camera safely out of Saturn's dense ring sheet if inside radial bounds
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
