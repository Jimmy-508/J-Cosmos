import * as Astronomy from 'astronomy-engine';
import * as THREE from 'three';
import {
  BODIES,
  GALILEAN_MOON_IDS,
  IAU_ROTATION,
  MOON_MEAN_ORBIT_AU,
  PLANET_IDS,
  PLANET_SEMI_MAJOR_AU,
} from '../../data/bodies';
import type { BodyId, BodyTelemetry, ScaleMode } from '../../types/cosmos';

export const AU_IN_KM = 149597870.7;
/**
 * Astronomical scale factor: 1 AU = 10,000 world units (1 world unit = 14,959.787 km).
 * Combined with floating-origin camera-relative rendering and logarithmicDepthBuffer,
 * this preserves exact physical proportions from Moon close-ups out to Neptune at 300,000 units.
 */
export const ASTRO_UNITS_PER_AU = 10000;
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

/** Precomputed rotation matrix from J2000 Equatorial (EQJ) to J2000 Ecliptic (ECL). */
const ROT_EQJ_TO_ECL = Astronomy.Rotation_EQJ_ECL();

export interface Vec3D {
  x: number;
  y: number;
  z: number;
}

export interface BodyEphemerisState {
  id: BodyId;
  /** True heliocentric position in AU, Three.js right-handed J2000 Ecliptic frame (X=Vernal Equinox, Y=North Ecliptic Pole, Z=-90° lon) */
  astroPosAU: Vec3D;
  /** Render-space position in Float64 world units according to active ScaleMode */
  worldPos: Vec3D;
  /** Render-space radius in world units according to active ScaleMode */
  worldRadius: number;
  /** True astronomical unit vector pointing from this body toward the Sun (in Three.js Ecliptic frame) */
  trueSunDir: Vec3D;
  /** World-space orientation quaternion (aligns Three.js SphereGeometry UV u=0.5/local +X to prime meridian, +Y to North Pole) */
  orientation: THREE.Quaternion;
  /** North pole unit vector in Three.js Ecliptic frame */
  northPole: Vec3D;
}

export type EphemerisFrame = Record<BodyId, BodyEphemerisState>;

const ASTRO_BODY_MAP: Partial<Record<BodyId, Astronomy.Body>> = {
  mercury: Astronomy.Body.Mercury,
  venus: Astronomy.Body.Venus,
  earth: Astronomy.Body.Earth,
  mars: Astronomy.Body.Mars,
  jupiter: Astronomy.Body.Jupiter,
  saturn: Astronomy.Body.Saturn,
  uranus: Astronomy.Body.Uranus,
  neptune: Astronomy.Body.Neptune,
};

/**
 * Converts a J2000 Equatorial vector (EQJ) into Three.js right-handed Y-up J2000 Ecliptic coordinates:
 *   X_three = x_ecl (Vernal Equinox, 0° lon)
 *   Y_three = z_ecl (North Ecliptic Pole)
 *   Z_three = -y_ecl (90° Ecliptic Lon points along -Z, so prograde orbits move counter-clockwise viewed from +Y)
 */
export function eqjToThreeEcliptic(eqj: { x: number; y: number; z: number }): Vec3D {
  const vec = new Astronomy.Vector(eqj.x, eqj.y, eqj.z, Astronomy.MakeTime(0));
  const ecl = Astronomy.RotateVector(ROT_EQJ_TO_ECL, vec);
  return { x: ecl.x, y: ecl.z, z: -ecl.y };
}

function normalizeVec(v: Vec3D): Vec3D {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-15) return { x: 1, y: 0, z: 0 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function crossVec(a: Vec3D, b: Vec3D): Vec3D {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function dotVec(a: Vec3D, b: Vec3D): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

const _mat4 = new THREE.Matrix4();
const _vx = new THREE.Vector3();
const _vy = new THREE.Vector3();
const _vz = new THREE.Vector3();

/**
 * Builds a Three.js Quaternion from an orthonormal body-fixed basis in Three.js Ecliptic frame:
 *   - primeMeridian (0° lon -> SphereGeometry local +X, u=0.5)
 *   - northPole (+90° lat -> SphereGeometry local +Y, v=1.0)
 *   - west90 (-90° lon -> SphereGeometry local +Z, u=0.25) = primeMeridian × northPole
 */
function basisToQuaternion(primeMeridian: Vec3D, northPole: Vec3D): THREE.Quaternion {
  const bx = normalizeVec(primeMeridian);
  const by = normalizeVec(northPole);
  const bz = normalizeVec(crossVec(bx, by));
  // Re-orthogonalize bx for numerical perfection
  const bxOrtho = normalizeVec(crossVec(by, bz));
  _vx.set(bxOrtho.x, bxOrtho.y, bxOrtho.z);
  _vy.set(by.x, by.y, by.z);
  _vz.set(bz.x, bz.y, bz.z);
  _mat4.makeBasis(_vx, _vy, _vz);
  return new THREE.Quaternion().setFromRotationMatrix(_mat4);
}

/**
 * Computes Earth's exact orientation from Greenwich Apparent Sidereal Time (GAST)
 * via `Astronomy.SiderealTime(time)` (IAU 2006/2000A Earth rotation).
 */
function computeEarthOrientation(time: Astronomy.AstroTime): {
  quaternion: THREE.Quaternion;
  northPole: Vec3D;
  primeMeridian: Vec3D;
} {
  const gastHours = Astronomy.SiderealTime(time);
  const theta = gastHours * 15 * DEG2RAD;

  // In EQJ (J2000 Equatorial):
  //   North Celestial Pole = (0, 0, 1)
  //   Greenwich 0° meridian = (cos(theta), sin(theta), 0)
  // Using true-of-date equator via EQD -> EQJ rotation includes axial precession & nutation.
  const rotEqdToEqj = Astronomy.Rotation_EQD_EQJ(time);
  const poleEqj = Astronomy.RotateVector(rotEqdToEqj, new Astronomy.Vector(0, 0, 1, time));
  const primeEqj = Astronomy.RotateVector(
    rotEqdToEqj,
    new Astronomy.Vector(Math.cos(theta), Math.sin(theta), 0, time),
  );

  const northPole = normalizeVec(eqjToThreeEcliptic(poleEqj));
  const primeMeridian = normalizeVec(eqjToThreeEcliptic(primeEqj));
  return {
    quaternion: basisToQuaternion(primeMeridian, northPole),
    northPole,
    primeMeridian,
  };
}

/**
 * Computes a planet or Sun orientation from IAU 2018 rotational elements (Archinal et al. 2018).
 */
function computeIAUOrientation(
  id: string,
  daysSinceJ2000TT: number,
): { quaternion: THREE.Quaternion; northPole: Vec3D } {
  const el = IAU_ROTATION[id];
  if (!el) {
    return { quaternion: new THREE.Quaternion(), northPole: { x: 0, y: 1, z: 0 } };
  }
  const a0 = el.alpha0Deg * DEG2RAD;
  const d0 = el.delta0Deg * DEG2RAD;
  const wRad = ((el.w0Deg + el.wDotDegPerDay * daysSinceJ2000TT) % 360) * DEG2RAD;

  // North pole in EQJ
  const pEqj: Vec3D = {
    x: Math.cos(d0) * Math.cos(a0),
    y: Math.cos(d0) * Math.sin(a0),
    z: Math.sin(d0),
  };
  // Ascending node of body equator on J2000 Earth equator: RA = a0 + 90°, Dec = 0°
  const nEqj: Vec3D = {
    x: -Math.sin(a0),
    y: Math.cos(a0),
    z: 0,
  };
  const qEqj = crossVec(pEqj, nEqj);

  // Prime meridian at angle W along body equator from node N
  const cosW = Math.cos(wRad);
  const sinW = Math.sin(wRad);
  const primeEqj: Vec3D = {
    x: cosW * nEqj.x + sinW * qEqj.x,
    y: cosW * nEqj.y + sinW * qEqj.y,
    z: cosW * nEqj.z + sinW * qEqj.z,
  };

  const northPole = normalizeVec(eqjToThreeEcliptic(pEqj));
  const primeMeridian = normalizeVec(eqjToThreeEcliptic(primeEqj));

  return {
    quaternion: basisToQuaternion(primeMeridian, northPole),
    northPole,
  };
}

/**
 * Computes tidally-locked moon orientation where the near side (0° lon / local +X) faces its parent.
 */
function computeTidallyLockedOrientation(
  moonOffsetFromParent: Vec3D,
  referenceNorthPole: Vec3D,
): { quaternion: THREE.Quaternion; northPole: Vec3D } {
  // Direction from moon toward parent = prime meridian (center of near side)
  const toParent = normalizeVec({
    x: -moonOffsetFromParent.x,
    y: -moonOffsetFromParent.y,
    z: -moonOffsetFromParent.z,
  });
  // Project reference north pole perpendicular to toParent
  const proj = dotVec(referenceNorthPole, toParent);
  const northPole = normalizeVec({
    x: referenceNorthPole.x - proj * toParent.x,
    y: referenceNorthPole.y - proj * toParent.y,
    z: referenceNorthPole.z - proj * toParent.z,
  });
  return {
    quaternion: basisToQuaternion(toParent, northPole),
    northPole,
  };
}

export function getBodyWorldRadius(id: BodyId, scaleMode: ScaleMode): number {
  const meta = BODIES[id];
  if (scaleMode === 'viewing') {
    return meta.viewingRadius;
  }
  return (meta.radiusKm / AU_IN_KM) * ASTRO_UNITS_PER_AU;
}

/**
 * Computes full astronomical state of the Sun, 8 planets, Earth's Moon, and 4 Galilean moons
 * for any UTC Date. ScaleMode only maps positions/radii for rendering and NEVER changes
 * the underlying heliocentric/geocentric ephemeris calculations.
 */
export function computeEphemerisFrame(date: Date, scaleMode: ScaleMode): EphemerisFrame {
  const time = Astronomy.MakeTime(date);
  const dTT = time.tt;
  const frame = {} as EphemerisFrame;

  // 1. Sun at heliocentric origin
  const sunOri = computeIAUOrientation('sun', dTT);
  frame.sun = {
    id: 'sun',
    astroPosAU: { x: 0, y: 0, z: 0 },
    worldPos: { x: 0, y: 0, z: 0 },
    worldRadius: getBodyWorldRadius('sun', scaleMode),
    trueSunDir: { x: 0, y: 1, z: 0 },
    orientation: sunOri.quaternion,
    northPole: sunOri.northPole,
  };

  // 2. Eight major planets (VSOP87 via astronomy-engine)
  for (const id of PLANET_IDS) {
    const astroBody = ASTRO_BODY_MAP[id]!;
    const helioEqj = Astronomy.HelioVector(astroBody, time);
    const astroPosAU = eqjToThreeEcliptic(helioEqj);
    const distAU = Math.hypot(astroPosAU.x, astroPosAU.y, astroPosAU.z);
    const dir = normalizeVec(astroPosAU);

    let worldPos: Vec3D;
    if (scaleMode === 'astronomical') {
      worldPos = {
        x: astroPosAU.x * ASTRO_UNITS_PER_AU,
        y: astroPosAU.y * ASTRO_UNITS_PER_AU,
        z: astroPosAU.z * ASTRO_UNITS_PER_AU,
      };
    } else {
      // Preserve true 3D orbital direction & eccentricity ratio (r / a)
      const meanAU = PLANET_SEMI_MAJOR_AU[id] ?? 1;
      const eccScale = distAU / meanAU;
      const viewR = BODIES[id].viewingOrbitDistance * eccScale;
      worldPos = {
        x: dir.x * viewR,
        y: dir.y * viewR,
        z: dir.z * viewR,
      };
    }

    const ori =
      id === 'earth' ? computeEarthOrientation(time) : computeIAUOrientation(id, dTT);

    frame[id] = {
      id,
      astroPosAU,
      worldPos,
      worldRadius: getBodyWorldRadius(id, scaleMode),
      trueSunDir: { x: -dir.x, y: -dir.y, z: -dir.z },
      orientation: ori.quaternion,
      northPole: ori.northPole,
    };
  }

  // 3. Earth's Moon (ELP/MPP02 via astronomy-engine GeoMoon)
  const geoMoonEqj = Astronomy.GeoMoon(time);
  const moonRelAU = eqjToThreeEcliptic(geoMoonEqj);
  const earthState = frame.earth;
  const moonAstroPosAU: Vec3D = {
    x: earthState.astroPosAU.x + moonRelAU.x,
    y: earthState.astroPosAU.y + moonRelAU.y,
    z: earthState.astroPosAU.z + moonRelAU.z,
  };
  const moonDistAU = Math.hypot(moonRelAU.x, moonRelAU.y, moonRelAU.z);
  const moonRelDir = normalizeVec(moonRelAU);

  let moonWorldPos: Vec3D;
  if (scaleMode === 'astronomical') {
    moonWorldPos = {
      x: moonAstroPosAU.x * ASTRO_UNITS_PER_AU,
      y: moonAstroPosAU.y * ASTRO_UNITS_PER_AU,
      z: moonAstroPosAU.z * ASTRO_UNITS_PER_AU,
    };
  } else {
    const eccRatio = moonDistAU / MOON_MEAN_ORBIT_AU.moon;
    const viewR = BODIES.moon.viewingOrbitDistance * eccRatio;
    moonWorldPos = {
      x: earthState.worldPos.x + moonRelDir.x * viewR,
      y: earthState.worldPos.y + moonRelDir.y * viewR,
      z: earthState.worldPos.z + moonRelDir.z * viewR,
    };
  }

  // Lunar North Pole in EQJ (IAU: alpha0 = 269.9949°, delta0 = 66.5392°)
  const moonPoleA = 269.9949 * DEG2RAD;
  const moonPoleD = 66.5392 * DEG2RAD;
  const moonRefPole = eqjToThreeEcliptic({
    x: Math.cos(moonPoleD) * Math.cos(moonPoleA),
    y: Math.cos(moonPoleD) * Math.sin(moonPoleA),
    z: Math.sin(moonPoleD),
  });
  const moonOri = computeTidallyLockedOrientation(moonRelAU, moonRefPole);
  const moonTrueSunDir = normalizeVec({
    x: -moonAstroPosAU.x,
    y: -moonAstroPosAU.y,
    z: -moonAstroPosAU.z,
  });

  frame.moon = {
    id: 'moon',
    astroPosAU: moonAstroPosAU,
    worldPos: moonWorldPos,
    worldRadius: getBodyWorldRadius('moon', scaleMode),
    trueSunDir: moonTrueSunDir,
    orientation: moonOri.quaternion,
    northPole: moonOri.northPole,
  };

  // 4. Jupiter's four Galilean moons (Astronomy.JupiterMoons — Meeus/Lieske theory)
  const jMoons = Astronomy.JupiterMoons(time);
  const jupiterState = frame.jupiter;
  const moonVecs: Record<'io' | 'europa' | 'ganymede' | 'callisto', Astronomy.StateVector> = {
    io: jMoons.io,
    europa: jMoons.europa,
    ganymede: jMoons.ganymede,
    callisto: jMoons.callisto,
  };

  for (const mId of GALILEAN_MOON_IDS) {
    const key = mId as 'io' | 'europa' | 'ganymede' | 'callisto';
    const sv = moonVecs[key];
    const relAU = eqjToThreeEcliptic({ x: sv.x, y: sv.y, z: sv.z });
    const astroPosAU: Vec3D = {
      x: jupiterState.astroPosAU.x + relAU.x,
      y: jupiterState.astroPosAU.y + relAU.y,
      z: jupiterState.astroPosAU.z + relAU.z,
    };
    const relDistAU = Math.hypot(relAU.x, relAU.y, relAU.z);
    const relDir = normalizeVec(relAU);

    let worldPos: Vec3D;
    if (scaleMode === 'astronomical') {
      worldPos = {
        x: astroPosAU.x * ASTRO_UNITS_PER_AU,
        y: astroPosAU.y * ASTRO_UNITS_PER_AU,
        z: astroPosAU.z * ASTRO_UNITS_PER_AU,
      };
    } else {
      const meanAU = MOON_MEAN_ORBIT_AU[mId] ?? relDistAU;
      const viewR = BODIES[mId].viewingOrbitDistance * (relDistAU / meanAU);
      worldPos = {
        x: jupiterState.worldPos.x + relDir.x * viewR,
        y: jupiterState.worldPos.y + relDir.y * viewR,
        z: jupiterState.worldPos.z + relDir.z * viewR,
      };
    }

    const ori = computeTidallyLockedOrientation(relAU, jupiterState.northPole);
    const trueSunDir = normalizeVec({
      x: -astroPosAU.x,
      y: -astroPosAU.y,
      z: -astroPosAU.z,
    });

    frame[mId] = {
      id: mId,
      astroPosAU,
      worldPos,
      worldRadius: getBodyWorldRadius(mId, scaleMode),
      trueSunDir,
      orientation: ori.quaternion,
      northPole: ori.northPole,
    };
  }

  return frame;
}

function logLerp(a: number, b: number, t: number): number {
  const safeA = Math.max(1e-6, a);
  const safeB = Math.max(1e-6, b);
  return Math.exp(Math.log(safeA) * (1 - t) + Math.log(safeB) * t);
}

/**
 * Computes a smoothly scale-blended EphemerisFrame for continuous, pop-free transitions between
 * Viewing Scale (blend = 0) and Astronomical Scale (blend = 1).
 * True astronomical coordinates (`astroPosAU`, `trueSunDir`, `orientation`, `northPole`) are
 * ALWAYS 100% invariant and exact regardless of `astroBlend01`!
 */
export function computeBlendedEphemerisFrame(
  date: Date,
  astroBlend01: number,
): EphemerisFrame {
  const t = Math.max(0, Math.min(1, astroBlend01));
  if (t <= 0.0005) return computeEphemerisFrame(date, 'viewing');
  if (t >= 0.9995) return computeEphemerisFrame(date, 'astronomical');

  const viewF = computeEphemerisFrame(date, 'viewing');
  const astroF = computeEphemerisFrame(date, 'astronomical');
  const out = {} as EphemerisFrame;

  // 1. Sun at origin with log-interpolated radius
  out.sun = {
    ...viewF.sun,
    worldRadius: logLerp(viewF.sun.worldRadius, astroF.sun.worldRadius, t),
  };

  // 2. Planets: preserve exact heliocentric unit direction while log-interpolating heliocentric distance & radius
  for (const id of PLANET_IDS) {
    const v = viewF[id];
    const a = astroF[id];
    const vDist = Math.hypot(v.worldPos.x, v.worldPos.y, v.worldPos.z);
    const aDist = Math.hypot(a.worldPos.x, a.worldPos.y, a.worldPos.z);
    const dir = normalizeVec(v.worldPos);
    const dist = logLerp(vDist, aDist, t);
    out[id] = {
      ...v,
      worldPos: { x: dir.x * dist, y: dir.y * dist, z: dir.z * dist },
      worldRadius: logLerp(v.worldRadius, a.worldRadius, t),
    };
  }

  // 3. Moons: preserve exact parent-relative direction while log-interpolating parent-relative distance & radius
  const blendMoon = (id: BodyId, parentId: BodyId) => {
    const v = viewF[id];
    const a = astroF[id];
    const vp = viewF[parentId];
    const ap = astroF[parentId];
    const pOut = out[parentId];

    const vRel = { x: v.worldPos.x - vp.worldPos.x, y: v.worldPos.y - vp.worldPos.y, z: v.worldPos.z - vp.worldPos.z };
    const aRel = { x: a.worldPos.x - ap.worldPos.x, y: a.worldPos.y - ap.worldPos.y, z: a.worldPos.z - ap.worldPos.z };
    const vDist = Math.hypot(vRel.x, vRel.y, vRel.z);
    const aDist = Math.hypot(aRel.x, aRel.y, aRel.z);
    const dir = normalizeVec(vRel);
    const dist = logLerp(vDist, aDist, t);
    out[id] = {
      ...v,
      worldPos: {
        x: pOut.worldPos.x + dir.x * dist,
        y: pOut.worldPos.y + dir.y * dist,
        z: pOut.worldPos.z + dir.z * dist,
      },
      worldRadius: logLerp(v.worldRadius, a.worldRadius, t),
    };
  };

  blendMoon('moon', 'earth');
  for (const mId of GALILEAN_MOON_IDS) {
    blendMoon(mId, 'jupiter');
  }

  return out;
}

/**
 * Samples true orbital path points for a planet or moon around its parent in active ScaleMode.
 * Returned coordinates are relative to the parent body (Sun for planets, Earth for Moon, Jupiter for Galilean moons).
 */
export function sampleOrbitPath(
  id: BodyId,
  centerDate: Date,
  scaleMode: ScaleMode,
  segments = 192,
): Vec3D[] {
  const meta = BODIES[id];
  if (meta.orbitalPeriodDays <= 0) return [];

  const points: Vec3D[] = [];
  const periodMs = meta.orbitalPeriodDays * 86400 * 1000;
  const startMs = centerDate.getTime() - periodMs * 0.5;
  const astroBody = ASTRO_BODY_MAP[id];

  for (let i = 0; i <= segments; i++) {
    const tDate = new Date(startMs + (i / segments) * periodMs);
    const time = Astronomy.MakeTime(tDate);

    if (astroBody) {
      const helio = eqjToThreeEcliptic(Astronomy.HelioVector(astroBody, time));
      if (scaleMode === 'astronomical') {
        points.push({
          x: helio.x * ASTRO_UNITS_PER_AU,
          y: helio.y * ASTRO_UNITS_PER_AU,
          z: helio.z * ASTRO_UNITS_PER_AU,
        });
      } else {
        const r = Math.hypot(helio.x, helio.y, helio.z);
        const dir = normalizeVec(helio);
        const viewR = meta.viewingOrbitDistance * (r / (PLANET_SEMI_MAJOR_AU[id] ?? 1));
        points.push({ x: dir.x * viewR, y: dir.y * viewR, z: dir.z * viewR });
      }
    } else if (id === 'moon') {
      const rel = eqjToThreeEcliptic(Astronomy.GeoMoon(time));
      if (scaleMode === 'astronomical') {
        points.push({
          x: rel.x * ASTRO_UNITS_PER_AU,
          y: rel.y * ASTRO_UNITS_PER_AU,
          z: rel.z * ASTRO_UNITS_PER_AU,
        });
      } else {
        const r = Math.hypot(rel.x, rel.y, rel.z);
        const dir = normalizeVec(rel);
        const viewR = meta.viewingOrbitDistance * (r / MOON_MEAN_ORBIT_AU.moon);
        points.push({ x: dir.x * viewR, y: dir.y * viewR, z: dir.z * viewR });
      }
    } else if (GALILEAN_MOON_IDS.includes(id)) {
      const jMoons = Astronomy.JupiterMoons(time);
      const sv = jMoons[id as 'io' | 'europa' | 'ganymede' | 'callisto'];
      const rel = eqjToThreeEcliptic({ x: sv.x, y: sv.y, z: sv.z });
      if (scaleMode === 'astronomical') {
        points.push({
          x: rel.x * ASTRO_UNITS_PER_AU,
          y: rel.y * ASTRO_UNITS_PER_AU,
          z: rel.z * ASTRO_UNITS_PER_AU,
        });
      } else {
        const r = Math.hypot(rel.x, rel.y, rel.z);
        const dir = normalizeVec(rel);
        const viewR = meta.viewingOrbitDistance * (r / (MOON_MEAN_ORBIT_AU[id] ?? r));
        points.push({ x: dir.x * viewR, y: dir.y * viewR, z: dir.z * viewR });
      }
    }
  }
  return points;
}

/**
 * Computes real-time astronomical telemetry for HUD display and verification.
 */
export function computeBodyTelemetry(
  id: BodyId,
  date: Date,
  frame: EphemerisFrame,
): BodyTelemetry {
  const time = Astronomy.MakeTime(date);
  const body = frame[id];
  const earth = frame.earth;

  const distanceFromSunAU = Math.hypot(
    body.astroPosAU.x,
    body.astroPosAU.y,
    body.astroPosAU.z,
  );
  const dx = body.astroPosAU.x - earth.astroPosAU.x;
  const dy = body.astroPosAU.y - earth.astroPosAU.y;
  const dz = body.astroPosAU.z - earth.astroPosAU.z;
  const distanceFromEarthAU = Math.hypot(dx, dy, dz);
  const distanceFromEarthKm = distanceFromEarthAU * AU_IN_KM;

  // Recover ecliptic longitude & latitude from Three.js Ecliptic coordinates (X=x_ecl, Y=z_ecl, Z=-y_ecl)
  const eclX = body.astroPosAU.x;
  const eclY = -body.astroPosAU.z;
  const eclZ = body.astroPosAU.y;
  let eclipticLonDeg = Math.atan2(eclY, eclX) * RAD2DEG;
  if (eclipticLonDeg < 0) eclipticLonDeg += 360;
  const eclipticLatDeg =
    distanceFromSunAU > 1e-9 ? Math.asin(Math.max(-1, Math.min(1, eclZ / distanceFromSunAU))) * RAD2DEG : 0;

  const telemetry: BodyTelemetry = {
    id,
    distanceFromSunAU,
    distanceFromEarthAU,
    distanceFromEarthKm,
    eclipticLonDeg,
    eclipticLatDeg,
  };

  if (id === 'moon') {
    const phaseAngleDeg = Astronomy.MoonPhase(time);
    const illum = Astronomy.Illumination(Astronomy.Body.Moon, time);
    telemetry.phaseAngleDeg = phaseAngleDeg;
    telemetry.illuminationFraction = illum.phase_fraction;
  } else if (id === 'earth') {
    // Compute exact subsolar latitude & longitude directly from Earth's orientation & trueSunDir!
    // Transforming trueSunDir into Earth's local frame (local +X=0° lon, +Y=North, +Z=90° W)
    const invQ = body.orientation.clone().invert();
    const localSun = new THREE.Vector3(
      body.trueSunDir.x,
      body.trueSunDir.y,
      body.trueSunDir.z,
    )
      .applyQuaternion(invQ)
      .normalize();
    const subsolarLatDeg = Math.asin(Math.max(-1, Math.min(1, localSun.y))) * RAD2DEG;
    // East longitude: +X is 0°, -Z is +90° East, +Z is -90° West
    const subsolarLonDeg = Math.atan2(-localSun.z, localSun.x) * RAD2DEG;
    telemetry.subsolarLatDeg = subsolarLatDeg;
    telemetry.subsolarLonDeg = subsolarLonDeg;
  }

  return telemetry;
}
