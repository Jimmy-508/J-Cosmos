import type { BodyId, RoamSceneInfo, ScaleMode } from '../../types/cosmos';
import { BODY_ORDER } from '../../data/bodies';
import type { EphemerisFrame, Vec3D } from '../astronomy/Ephemeris';

export interface CinematicPose {
  cam: Vec3D;
  /** Independent photographic focal point — NEVER forced to a planet's geometric center */
  target: Vec3D;
  /** Per-shot vertical field of view in degrees (telephoto limb compression vs wide cosmos) */
  fov: number;
  /** Optional custom camera up-axis for lyrical orbital horizon framing */
  up?: Vec3D;
}

export interface CinematicFrameOutput extends CinematicPose {
  focusBody: BodyId | null;
  sceneId: string;
}

export interface CinematicShotSpec {
  id: string;
  titleZh: string;
  subtitleZh: string;
  focusBody: BodyId | 'solar-system' | 'deep-space';
  category: 'earth' | 'planetary' | 'overview';
  isEarthHero: boolean;
  isIntimateCloseup?: boolean;
  durationSec: number;
  transitionSec: number;
  /** Default vertical FOV on desktop/landscape vs mobile portrait */
  desktopFov: number;
  portraitFov: number;
  evaluate: (
    frame: EphemerisFrame,
    t: number,
    scaleMode: ScaleMode,
    aspect: number,
    seed: number,
  ) => CinematicPose;
}

// ========================== VECTOR MATH HELPERS ==========================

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

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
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

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Rotates a local vector by an exact Three.js-compatible quaternion (x, y, z, w).
 */
function rotateByQuat(
  v: Vec3D,
  q: { x: number; y: number; z: number; w: number },
): Vec3D {
  const ix = q.w * v.x + q.y * v.z - q.z * v.y;
  const iy = q.w * v.y + q.z * v.x - q.x * v.z;
  const iz = q.w * v.z + q.x * v.y - q.y * v.x;
  const iw = -q.x * v.x - q.y * v.y - q.z * v.z;
  return {
    x: ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y,
    y: iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z,
    z: iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x,
  };
}

/**
 * Computes responsive distance multiplier for narrow portrait mobile screens (e.g. iPhone 16 393x852)
 * used by free-exploration flights and full-globe establishing shots.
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
 * Applies screen-space angular framing offsets (in fractions of horizontal/vertical FOV)
 * around a primary 3D focal point so off-center cinema composition is aspect-ratio invariant!
 *
 * shiftRightFrac > 0 moves the focal point LEFT on screen (camera looks further right).
 * shiftUpFrac    > 0 moves the focal point LOWER on screen (leaves negative space at top for clock).
 */
function aimWithScreenOffset(
  cam: Vec3D,
  focalPoint: Vec3D,
  camUpHint: Vec3D,
  fovDeg: number,
  aspect: number,
  shiftRightFrac: number,
  shiftUpFrac: number,
): Vec3D {
  const toFocus = sub(focalPoint, cam);
  const dist = Math.max(1e-4, len(toFocus));
  const fwd = scale(toFocus, 1 / dist);
  const right = norm(cross(fwd, camUpHint));
  const up = norm(cross(right, fwd));

  const vFov = degToRad(fovDeg);
  const tanHalfV = Math.tan(vFov * 0.5);
  const tanHalfH = tanHalfV * Math.max(0.35, aspect);

  // Offset target in the plane perpendicular to fwd at `dist`
  const offsetRight = shiftRightFrac * 2.0 * tanHalfH * dist;
  const offsetUp = shiftUpFrac * 2.0 * tanHalfV * dist;
  return add(focalPoint, add(scale(right, offsetRight), scale(up, offsetUp)));
}

// =========================================================================
// 1. CINEMATIC EARTH LIMB SUNRISE (日出邊緣 — 非晨昏線!)
// =========================================================================
/**
 * J-Cosmos V1.3 Earth Limb Sunrise Cinematography (u in [0..1]):
 *
 * - Aims strictly at the 3D SUN-ATMOSPHERE TANGENT CONTACT POINT on Earth's curved limb,
 *   NEVER at Earth's geometric center!
 * - Off-center composition: Earth's dark night silhouette & glowing cities sweep boldly across
 *   the lower-left and intentionally spill beyond the frame edges, while the warm Sun emerges
 *   against cool sapphire atmosphere right inside the golden center-right focal zone.
 * - Mathematically aspect-proof: on iPhone 16 Portrait (9:19.5), Tablet, and Desktop 16:9 alike,
 *   the emerging Sun remains 100% inside the frame from First Light through full emergence!
 * - Pure geometric camera trajectory — NEVER alters real-time astronomy or breaks occlusion!
 */
export function evaluateEarthSunrisePose(
  frame: EphemerisFrame,
  u: number,
  aspect: number,
): CinematicPose {
  const b = bodySunBasis(frame, 'earth');
  const isPortrait = aspect < 0.85;
  const isWide = aspect > 1.78;

  // Telephoto cinema lens: compresses Sun & curved horizon just like an ISS 200mm lens!
  // Slightly wider vertical FOV on portrait gives horizontal breathing room while keeping huge Earth arc.
  const fov = isPortrait ? 47 : isWide ? 36 : 38;

  // Continuous smooth low-orbit distance profile:
  // Approaches gently into the limb kiss, then breathes out subtly as sunlight washes across the curve.
  const pushIn = smootherstep01((u - 0.04) / 0.42);
  const breatheOut = smootherstep01((u - 0.58) / 0.38);
  const baseDist = isPortrait
    ? 2.66 - 0.34 * pushIn + 0.14 * breatheOut
    : 2.38 - 0.36 * pushIn + 0.16 * breatheOut;

  // Exact Earth angular limb radius as seen from current orbital distance
  const phiLimb = Math.asin(Math.min(0.92, 1.0 / baseDist));
  const distEarthSun = Math.max(10, len(sub(frame.sun.worldPos, frame.earth.worldPos)));
  const sunParallax = Math.atan((baseDist * b.r * Math.sin(phiLimb)) / distEarthSun);

  // 5-Stage Dawn Emergence Arc (relative to Earth's exact geometric limb):
  //   0.00 -> 0.20: Pre-dawn night cities & sapphire limb (-0.110 -> -0.028 rad); Sun 100% occluded!
  //   0.20 -> 0.34: Amber-gold dawn arc ignites along the curved edge (-0.028 -> -0.004 rad)
  //   0.34 -> 0.54: First Light diamond-ring emergence (-0.004 -> +0.022 rad); optical flare blooms!
  //   0.54 -> 0.78: Full radiant Sun rises above glowing atmosphere & clouds (+0.022 -> +0.056 rad)
  //   0.78 -> 1.00: Lingering meditative afterglow (+0.056 -> +0.068 rad); unhurried hold at peak!
  let limbOffset: number;
  if (u < 0.20) {
    limbOffset = lerp(-0.110, -0.028, smootherstep01(u / 0.20));
  } else if (u < 0.34) {
    limbOffset = lerp(-0.028, -0.004, smootherstep01((u - 0.20) / 0.14));
  } else if (u < 0.54) {
    const p = (u - 0.34) / 0.20;
    const smoothP = 0.35 * p + 0.65 * smootherstep01(p);
    limbOffset = lerp(-0.004, 0.022, smoothP);
  } else if (u < 0.78) {
    limbOffset = lerp(0.022, 0.056, smootherstep01((u - 0.54) / 0.24));
  } else {
    limbOffset = lerp(0.056, 0.068, smootherstep01((u - 0.78) / 0.22));
  }

  // Slight orbital plane inclination (~14°) so Earth's glowing arc sweeps diagonally across lower-left
  // while the Sun emerges gracefully over Earth's upper-right shoulder (matches ISS cinema aesthetics!)
  const orbitTilt = isPortrait ? 0.22 : 0.16;
  const lateralDir = add(scale(b.right, Math.cos(orbitTilt)), scale(b.up, Math.sin(orbitTilt)));
  const gamma = Math.max(0.06, phiLimb + sunParallax + limbOffset);
  const camDir = add(scale(b.sunDir, -Math.cos(gamma)), scale(lateralDir, Math.sin(gamma)));
  const cam = add(b.pos, scale(camDir, baseDist * b.r));

  // Compute the EXACT 3D Tangent Contact Point P_limb on Earth's silhouette closest to the Sun!
  const toEarth = sub(b.pos, cam);
  const dCam = len(toEarth);
  const dirToEarth = scale(toEarth, 1 / Math.max(1e-6, dCam));
  const dirToSun = norm(sub(frame.sun.worldPos, cam));

  // Radial component perpendicular to dirToEarth in the (cam, earth, sun) plane
  const sunDotE = dot(dirToSun, dirToEarth);
  const limbOutward = norm(sub(dirToSun, scale(dirToEarth, sunDotE)));

  const rRatio = Math.min(0.95, b.r / Math.max(1e-6, dCam));
  const tangentSin = Math.sqrt(Math.max(0.01, 1 - rRatio * rRatio));
  const limbPoint = add(
    b.pos,
    add(scale(dirToEarth, -b.r * rRatio), scale(limbOutward, b.r * tangentSin)),
  );

  // Focal Anchor: blends gently from the glowing atmosphere limb (just before dawn) to the exact
  // midpoint between the limb edge and the emerged Sun disk (so BOTH the curved limb AND the full Sun
  // stay anchored in the golden photographic center-right sweet spot on EVERY screen ratio!).
  const emergenceBlend = smootherstep01((u - 0.22) / 0.56);
  const distCamToLimb = len(sub(limbPoint, cam));
  const sunAtLimbDist = add(cam, scale(dirToSun, distCamToLimb));
  const contactFocus = lerpVec(limbPoint, sunAtLimbDist, 0.14 + emergenceBlend * 0.34);

  // Off-center composition offsets (in fractions of viewport width/height):
  // - Negative shiftRightFrac -> pushes limb contact slightly RIGHT of center (so Earth's dark curved mass
  //   fills the lower-left and spills off-frame, with the rising Sun shining in the center-right!)
  // - Positive shiftUpFrac -> pushes the sunrise arc slightly LOWER (leaving serene dark negative space
  //   above for the timepiece on mobile portrait!)
  const shiftRightFrac = isPortrait
    ? lerp(-0.10, -0.04, emergenceBlend)
    : lerp(-0.08, -0.02, emergenceBlend);
  const shiftUpFrac = isPortrait
    ? lerp(0.11, 0.08, emergenceBlend)
    : lerp(0.03, 0.02, emergenceBlend);

  const target = aimWithScreenOffset(cam, contactFocus, b.up, fov, aspect, shiftRightFrac, shiftUpFrac);
  return { cam, target, fov };
}


// =========================================================================
// 1B. CINEMATIC EARTH LIMB SUNSET (日落邊緣 — 演出式, 西側晨昏線)
// =========================================================================
/**
 * Staged orbital sunset: camera repositions to the WESTERN terminator limb
 * (opposite side from the sunrise shot — a different place, not sunrise reversed).
 * The Sun sinks below the curved horizon through an orange-red Mie glow,
 * then the camera drifts nightward and pulls back as city lights emerge,
 * handing off naturally to night-cities / aurora shots. Real-time astronomy
 * and Sun position are untouched — pure geometric camera trajectory.
 */
export function evaluateEarthSunsetPose(
  frame: EphemerisFrame,
  u: number,
  aspect: number,
): CinematicPose {
  const b = bodySunBasis(frame, 'earth');
  const isPortrait = aspect < 0.85;
  const isWide = aspect > 1.78;
  const fov = isPortrait ? 47 : isWide ? 36 : 38;

  // Start a touch closer for the sinking disk, then pull back into the night
  const settleIn = smootherstep01(u / 0.30);
  const pullBack = smootherstep01((u - 0.62) / 0.38);
  const baseDist = isPortrait
    ? 2.52 - 0.22 * settleIn + 0.34 * pullBack
    : 2.26 - 0.22 * settleIn + 0.36 * pullBack;

  const phiLimb = Math.asin(Math.min(0.92, 1.0 / baseDist));
  const distEarthSun = Math.max(10, len(sub(frame.sun.worldPos, frame.earth.worldPos)));
  const sunParallax = Math.atan((baseDist * b.r * Math.sin(phiLimb)) / distEarthSun);

  // 5-Stage Dusk Descent Arc (relative to Earth's exact geometric limb):
  //   0.00 -> 0.22: Golden hour, full disk above limb (+0.062 -> +0.034)
  //   0.22 -> 0.44: Disk kisses the limb, orange-red band ignites (+0.034 -> +0.004)
  //   0.44 -> 0.62: Last light, diamond sinks below horizon (+0.004 -> -0.026)
  //   0.62 -> 0.82: Afterglow arc fades, city lights emerge (-0.026 -> -0.072)
  //   0.82 -> 1.00: Deep twilight, night hemisphere takes over (-0.072 -> -0.112)
  let limbOffset: number;
  if (u < 0.22) {
    limbOffset = lerp(0.062, 0.034, smootherstep01(u / 0.22));
  } else if (u < 0.44) {
    const p = (u - 0.22) / 0.22;
    limbOffset = lerp(0.034, 0.004, 0.35 * p + 0.65 * smootherstep01(p));
  } else if (u < 0.62) {
    const p = (u - 0.44) / 0.18;
    limbOffset = lerp(0.004, -0.026, 0.35 * p + 0.65 * smootherstep01(p));
  } else if (u < 0.82) {
    limbOffset = lerp(-0.026, -0.072, smootherstep01((u - 0.62) / 0.20));
  } else {
    limbOffset = lerp(-0.072, -0.112, smootherstep01((u - 0.82) / 0.18));
  }

  // WESTERN limb: mirror lateral axis vs sunrise, tilt the other way so the
  // darkening Earth mass sweeps the lower-right and the Sun sets center-left.
  const orbitTilt = isPortrait ? -0.20 : -0.15;
  const lateralDir = add(scale(b.right, -Math.cos(orbitTilt)), scale(b.up, Math.sin(orbitTilt)));
  const gamma = Math.max(0.06, phiLimb + sunParallax + limbOffset);
  const camDir = add(scale(b.sunDir, -Math.cos(gamma)), scale(lateralDir, Math.sin(gamma)));
  const cam = add(b.pos, scale(camDir, baseDist * b.r));

  const toEarth = sub(b.pos, cam);
  const dCam = len(toEarth);
  const dirToEarth = scale(toEarth, 1 / Math.max(1e-6, dCam));
  const dirToSun = norm(sub(frame.sun.worldPos, cam));
  const limbOutward = norm(sub(dirToSun, scale(dirToEarth, dot(dirToSun, dirToEarth))));
  const rRatio = Math.min(0.95, b.r / Math.max(1e-6, dCam));
  const tangentSin = Math.sqrt(Math.max(0.01, 1 - rRatio * rRatio));
  const limbPoint = add(
    b.pos,
    add(scale(dirToEarth, -b.r * rRatio), scale(limbOutward, b.r * tangentSin)),
  );

  // Focus follows the sinking contact point early, then settles onto the
  // twilight limb itself as the afterglow dies and cities light up.
  const duskBlend = smootherstep01((u - 0.30) / 0.55);
  const distCamToLimb = len(sub(limbPoint, cam));
  const sunAtLimbDist = add(cam, scale(dirToSun, distCamToLimb));
  const contactFocus = lerpVec(sunAtLimbDist, limbPoint, 0.38 + duskBlend * 0.44);

  const shiftRightFrac = isPortrait
    ? lerp(0.08, 0.03, duskBlend)
    : lerp(0.06, 0.01, duskBlend);
  const shiftUpFrac = isPortrait
    ? lerp(0.10, 0.12, duskBlend)
    : lerp(0.02, 0.04, duskBlend);

  const target = aimWithScreenOffset(cam, contactFocus, b.up, fov, aspect, shiftRightFrac, shiftUpFrac);
  return { cam, target, fov };
}

// =========================================================================
// 2. GRAZING TANGENTIAL SIDE-VIEW AURORA (極光低角度切線側視運鏡)
// =========================================================================
/**
 * J-Cosmos V1.3 Low-Angle Grazing Side-View Polar Aurora Cinematography (t in [0..1]):
 *
 * - NEVER top-down overhead looking flat at the pole!
 * - Places camera OUTSIDE the auroral oval at low mid-latitude (~34°–39° magnetic latitude)
 *   skimming close to Earth's curved night horizon (~1.66–1.88 R).
 * - Sightline slices nearly tangentially across multiple overlapping 3D vertical aurora curtains,
 *   showcasing vertical curtain altitude, silk-like folds, multi-layer translucency, and emerald ->
 *   cyan -> violet/crimson spectral height transitions against deep starry space!
 * - Smoothly glides laterally along the auroral oval arc while keeping upper sky clear for the clock.
 */
export function evaluateEarthAuroraPose(
  frame: EphemerisFrame,
  t: number,
  aspect: number,
): CinematicPose {
  const earth = frame.earth;
  const r = earth.worldRadius;
  const pos = earth.worldPos;
  const sunDir = norm(earth.trueSunDir);
  const isPortrait = aspect < 0.85;

  // Choose the astronomical winter/dark pole for vivid night-hemisphere aurora contrast
  const northSunDot = dot(earth.northPole, sunDir);
  const hemi = northSunDot <= 0.08 ? 1 : -1;

  // Compute real-time world direction of Earth's tilted geomagnetic pole (matches createAuroraGeometry!)
  // Local dipole tilt Euler(0.17, 0.45, 0.08) applied to (0, hemi, 0)
  const localMagPole = norm({ x: 0.082 * hemi, y: 0.982 * hemi, z: 0.168 * hemi });
  const magPole = norm(rotateByQuat(localMagPole, earth.orientation));

  // Night-side midnight meridian perpendicular to geomagnetic pole (aurora glows brightest here!)
  const antiSun = scale(sunDir, -1);
  const proj = dot(antiSun, magPole);
  let nightAxis = sub(antiSun, scale(magPole, proj));
  if (len(nightAxis) < 0.08) {
    nightAxis = cross(magPole, { x: 1, y: 0, z: 0 });
  }
  nightAxis = norm(nightAxis);
  const ovalEast = norm(cross(magPole, nightAxis));

  // Helper: unit vector at geomagnetic colatitude `colat` and azimuth `az` around midnight meridian
  const ovalDir = (colat: number, az: number): Vec3D => {
    const sinC = Math.sin(colat);
    const cosC = Math.cos(colat);
    const horiz = add(scale(nightAxis, Math.cos(az)), scale(ovalEast, Math.sin(az)));
    return norm(add(scale(magPole, cosC), scale(horiz, sinC)));
  };

  // Slow lyrical orbital glide along the outer edge of the auroral oval (~52° arc sweep)
  const glideAz = lerp(-0.46, 0.44, t);
  const breath = Math.sin(t * Math.PI);

  // Camera sits OUTSIDE the auroral oval (colat ~ 0.94 rad = ~36° mag latitude) at low grazing altitude!
  // From ~1.72 R, Earth's horizon is at 54° angular distance, so the auroral oval (at colat ~ 0.35 rad,
  // ~34° ahead along the curve) rises RIGHT ON THE CURVED LIMB — true tangential side-view of tall 3D curtains!
  const camColat = isPortrait ? 0.95 - breath * 0.05 : 0.92 - breath * 0.05;
  const camAz = glideAz - 0.14; // Slightly trailing the looked-at curtain crest for dramatic oblique depth!
  const camDist = (isPortrait ? 1.84 - breath * 0.08 : 1.68 - breath * 0.08) * r;
  const cam = add(pos, scale(ovalDir(camColat, camAz), camDist));

  // Focal point: mid-altitude of the towering 3D auroral curtains right along Earth's curved limb
  // (NOT Earth's center!) — looking tangentially through multiple layered curtains!
  const curtainColat = 0.34;
  const curtainAz = glideAz + 0.18;
  const curtainFocus = add(pos, scale(ovalDir(curtainColat, curtainAz), r * 1.078));

  const fov = isPortrait ? 46 : 38;

  // Frame Earth's curved dark limb across the lower ~44% of the portrait screen, tall luminous aurora drapes
  // sweeping across the center, and tranquil dark starry cosmos above for the luxury clock!
  const shiftRightFrac = isPortrait ? -0.02 : -0.06;
  const shiftUpFrac = isPortrait ? 0.07 : 0.05;

  // Use local Earth surface normal at the camera-limb midpoint as horizon-up so Earth's curve sits
  // naturally horizontal/gently sloped at the bottom of the screen!
  const horizonUp = norm(add(scale(magPole, 0.72), scale(ovalDir(camColat, camAz), 0.28)));
  const target = aimWithScreenOffset(cam, curtainFocus, horizonUp, fov, aspect, shiftRightFrac, shiftUpFrac);

  return { cam, target, fov, up: horizonUp };
}

// =========================================================================
// 2B. CINEMATIC AURORA DAWN (極光晨曦 — 低角度極光光幕 + 深藍大氣 + 金橙日出)
// =========================================================================
/**
 * J-Cosmos V1.4 Flagship "Aurora Dawn" (極光晨曦) Cinematography (u in [0..1]):
 *
 * - Unites Earth's 3D vertical Polar Aurora curtains AND the Orbital Limb Sunrise in ONE
 *   genuine astronomical composition — zero faked Sun positions, 100% authentic occlusion!
 * - Camera glides at a low tangential polar-limb orbit along Earth's curved dark horizon:
 *   * Earth's curved limb serves as a diagonal photographic leading line across the lower frame.
 *   * Emerald-jade & violet 3D aurora curtains rise vertically along the left-to-center curved rim.
 *   * Deep sapphire Rayleigh atmosphere sweeps into a localized molten amber-gold sunrise arc
 *     as the Sun emerges gracefully over the polar limb with natural optical Lens Flare!
 * - Tailored independently for Mobile Portrait (9:19.5) and Desktop Landscape (16:9).
 */
export function evaluateEarthAuroraDawnPose(
  frame: EphemerisFrame,
  u: number,
  aspect: number,
): CinematicPose {
  const earth = frame.earth;
  const r = earth.worldRadius;
  const pos = earth.worldPos;
  const sunDir = norm(earth.trueSunDir);
  const isPortrait = aspect < 0.85;
  const isWide = aspect > 1.78;

  // Select the dark/winter geomagnetic pole so vivid night-side aurora curtains wrap the polar limb!
  const northSunDot = dot(earth.northPole, sunDir);
  const hemi = northSunDot <= 0.08 ? 1 : -1;
  const localMagPole = norm({ x: 0.082 * hemi, y: 0.982 * hemi, z: 0.168 * hemi });
  const magPole = norm(rotateByQuat(localMagPole, earth.orientation));

  // Orthonormal Sun-Polar frame: polarUp points toward the auroral polar limb perpendicular to sunDir
  let polarUp = sub(magPole, scale(sunDir, dot(magPole, sunDir)));
  if (len(polarUp) < 0.08) {
    polarUp = cross(sunDir, { x: 0, y: 0, z: 1 });
  }
  polarUp = norm(polarUp);
  const polarSide = norm(cross(sunDir, polarUp));

  // Telephoto orbital framing: showcases towering aurora curtains alongside the rising golden Sun!
  const fov = isPortrait ? 47 : isWide ? 37 : 39;

  // Gentle low-orbit approach + meditative breathing distance
  const pushIn = smootherstep01((u - 0.05) / 0.42);
  const breatheOut = smootherstep01((u - 0.60) / 0.36);
  const baseDist = isPortrait
    ? 2.38 - 0.28 * pushIn + 0.12 * breatheOut
    : 2.12 - 0.26 * pushIn + 0.14 * breatheOut;

  const phiLimb = Math.asin(Math.min(0.92, 1.0 / baseDist));
  const distEarthSun = Math.max(10, len(sub(frame.sun.worldPos, pos)));
  const sunParallax = Math.atan((baseDist * r * Math.sin(phiLimb)) / distEarthSun);

  // Slow, lyrical 4-beat dawn arc over the auroral polar limb:
  //   0.00 -> 0.26: Sun occluded behind auroral polar limb (-0.095 -> -0.022 rad) — emerald aurora + sapphire twilight!
  //   0.26 -> 0.52: First Light limb kiss (-0.022 -> +0.014 rad) — emerald aurora + golden dawn flare unite!
  //   0.52 -> 0.78: Sun rises cleanly off the polar rim (+0.014 -> +0.048 rad) — full warm/cool cold-vs-warm peak!
  //   0.78 -> 1.00: Tranquil meditative drift (+0.048 -> +0.058 rad) — lingering at peak composition!
  let limbOffset: number;
  if (u < 0.26) {
    limbOffset = lerp(-0.095, -0.022, smootherstep01(u / 0.26));
  } else if (u < 0.52) {
    const p = (u - 0.26) / 0.26;
    limbOffset = lerp(-0.022, 0.014, 0.35 * p + 0.65 * smootherstep01(p));
  } else if (u < 0.78) {
    limbOffset = lerp(0.014, 0.048, smootherstep01((u - 0.52) / 0.26));
  } else {
    limbOffset = lerp(0.048, 0.058, smootherstep01((u - 0.78) / 0.22));
  }

  // Slowly glide obliquely along the auroral oval limb so the 3D curtains billow across the foreground curve
  // while the Sun emerges slightly to the right of the tallest aurora crest!
  const ovalTilt = lerp(0.18, 0.42, smootherstep01(u));
  const lateralDir = norm(add(scale(polarUp, Math.cos(ovalTilt)), scale(polarSide, Math.sin(ovalTilt))));
  const gamma = Math.max(0.06, phiLimb + sunParallax + limbOffset);
  const camDir = add(scale(sunDir, -Math.cos(gamma)), scale(lateralDir, Math.sin(gamma)));
  const cam = add(pos, scale(camDir, baseDist * r));

  // Exact 3D tangent limb point P_limb where the Sun emerges over the auroral polar edge
  const toEarth = sub(pos, cam);
  const dCam = len(toEarth);
  const dirToEarth = scale(toEarth, 1 / Math.max(1e-6, dCam));
  const dirToSun = norm(sub(frame.sun.worldPos, cam));
  const limbOutward = norm(sub(dirToSun, scale(dirToEarth, dot(dirToSun, dirToEarth))));

  const rRatio = Math.min(0.95, r / Math.max(1e-6, dCam));
  const tangentSin = Math.sqrt(Math.max(0.01, 1 - rRatio * rRatio));
  const limbPoint = add(
    pos,
    add(scale(dirToEarth, -r * rRatio), scale(limbOutward, r * tangentSin)),
  );

  // Anchor between the emerald auroral limb (slightly left along polarSide) and the emerging golden Sun!
  const emergenceBlend = smootherstep01((u - 0.24) / 0.56);
  const distCamToLimb = len(sub(limbPoint, cam));
  const sunAtLimbDist = add(cam, scale(dirToSun, distCamToLimb));
  const auroraLimbAnchor = add(
    limbPoint,
    add(scale(polarSide, -r * (isPortrait ? 0.16 : 0.24)), scale(limbOutward, r * 0.045)),
  );
  const focusBlend = lerpVec(auroraLimbAnchor, sunAtLimbDist, 0.28 + emergenceBlend * 0.26);

  // Horizon up-axis: tilts Earth's curved auroral limb into a sweeping lower-left-to-center diagonal leading line!
  const horizonUp = norm(add(scale(polarUp, 0.86), scale(polarSide, -0.51)));

  // Screen-space balance:
  // - Portrait: Earth's curved auroral limb sweeps across lower half, emerald curtains left-center,
  //   golden rising Sun cleanly inside center-right (NEVER cropped!), generous dark sky above for clock!
  // - Desktop: Wide sweeping diagonal curve with emerald aurora left-third and golden sunrise right-third!
  const shiftRightFrac = isPortrait
    ? lerp(-0.04, 0.02, emergenceBlend)
    : lerp(-0.02, 0.03, emergenceBlend);
  const shiftUpFrac = isPortrait
    ? lerp(0.11, 0.09, emergenceBlend)
    : lerp(0.05, 0.04, emergenceBlend);

  const target = aimWithScreenOffset(cam, focusBlend, horizonUp, fov, aspect, shiftRightFrac, shiftUpFrac);
  return { cam, target, fov, up: horizonUp };
}

// =========================================================================
// 3. COMPLETE CINEMATIC SHOT REPERTOIRE (14 AUTHORED FILM SCENES)
//    Roam pacing: ~50% Earth & LEO / ~40% Planets & Moons / ~10% Solar Overview
// =========================================================================
const CINEMATIC_SHOTS: CinematicShotSpec[] = [
  // ===================== EARTH & LEO PROTAGONIST SCENES (~50% WEIGHT) =====================
  {
    id: 'earth-orbital-sunrise',
    titleZh: '地球日出邊緣',
    subtitleZh: '低軌偏心構圖 · 暖陽與湛藍大氣層交會',
    focusBody: 'earth',
    category: 'earth',
    isEarthHero: true,
    isIntimateCloseup: true,
    durationSec: 52,
    transitionSec: 5.5,
    desktopFov: 38,
    portraitFov: 47,
    evaluate(frame, t, _scale, aspect) {
      return evaluateEarthSunrisePose(frame, t, aspect);
    },
  },
  {
    id: 'earth-orbital-sunset',
    titleZh: '地球日落邊緣',
    subtitleZh: '西側晨昏線 · 橘紅餘暉沉入夜色、城市燈亮起',
    focusBody: 'earth',
    category: 'earth',
    isEarthHero: true,
    isIntimateCloseup: true,
    durationSec: 48,
    transitionSec: 5.8,
    desktopFov: 38,
    portraitFov: 47,
    evaluate(frame, t, _scale, aspect) {
      return evaluateEarthSunsetPose(frame, t, aspect);
    },
  },
  {
    id: 'earth-aurora-dawn',
    titleZh: '極光晨曦',
    subtitleZh: '極地低軌斜視 · 翠綠極光、深藍大氣與金橙日出',
    focusBody: 'earth',
    category: 'earth',
    isEarthHero: true,
    isIntimateCloseup: true,
    durationSec: 52,
    transitionSec: 5.8,
    desktopFov: 39,
    portraitFov: 47,
    evaluate(frame, t, _scale, aspect) {
      return evaluateEarthAuroraDawnPose(frame, t, aspect);
    },
  },
  {
    id: 'earth-polar-aurora',
    titleZh: '極光光幕側影',
    subtitleZh: '低角度切線視角 · 沿極光環緩慢掠行',
    focusBody: 'earth',
    category: 'earth',
    isEarthHero: true,
    isIntimateCloseup: true,
    durationSec: 38,
    transitionSec: 5.8,
    desktopFov: 38,
    portraitFov: 46,
    evaluate(frame, t, _scale, aspect) {
      return evaluateEarthAuroraPose(frame, t, aspect);
    },
  },
  {
    id: 'earth-limb-glide',
    titleZh: '大氣層弧線掠影',
    subtitleZh: '低軌切線飛行 · 雲海與湛藍光暈',
    focusBody: 'earth',
    category: 'earth',
    isEarthHero: true,
    isIntimateCloseup: true,
    durationSec: 28,
    transitionSec: 5.8,
    desktopFov: 40,
    portraitFov: 47,
    evaluate(frame, t, _scale, aspect) {
      const b = bodySunBasis(frame, 'earth');
      const isPortrait = aspect < 0.85;
      const fov = isPortrait ? 47 : 40;

      // Low orbital flyby skimming tangentially over sunlit blue oceans & clouds toward the glowing Rayleigh limb
      const distMult = (isPortrait ? 2.12 : 1.82) + Math.sin(t * Math.PI) * 0.14;
      const az = 0.36 + t * 0.64;
      const elev = 0.30 - t * 0.16;
      const cam = orbitalPoint(b, distMult, az, elev);

      // Focus ahead along the vibrant sunlit cerulean limb rather than Earth's center
      const aheadLimb = orbitalPoint(b, 1.02, az + 0.48, elev - 0.10);
      const localUp = norm(sub(cam, b.pos));
      const target = aimWithScreenOffset(
        cam,
        aheadLimb,
        localUp,
        fov,
        aspect,
        isPortrait ? 0.0 : -0.07,
        isPortrait ? 0.14 : 0.08,
      );
      return { cam, target, fov, up: localUp };
    },
  },
  {
    id: 'earth-night-cities',
    titleZh: '夜色微光巡航',
    subtitleZh: '暗面城市星火 · 遠處黎明邊界',
    focusBody: 'earth',
    category: 'earth',
    isEarthHero: true,
    durationSec: 28,
    transitionSec: 6.0,
    desktopFov: 39,
    portraitFov: 47,
    evaluate(frame, t, _scale, aspect, seed) {
      const b = bodySunBasis(frame, 'earth');
      const isPortrait = aspect < 0.85;
      const fov = isPortrait ? 47 : 39;
      const dirSign = seed > 0.5 ? 1 : -1;

      const distMult = (isPortrait ? 2.68 : 2.32) - Math.sin(t * Math.PI) * 0.18;
      const az = dirSign * (1.84 - t * 0.52);
      const elev = 0.20 - t * 0.20;
      const cam = orbitalPoint(b, distMult, az, elev);

      // Frame off-center night hemisphere with twilight sapphire limb glimmering cleanly along one edge
      const limbFocus = orbitalPoint(b, 0.86, dirSign * (1.28 - t * 0.22), 0.04);
      const target = aimWithScreenOffset(
        cam,
        limbFocus,
        b.up,
        fov,
        aspect,
        isPortrait ? 0.02 : dirSign * 0.12,
        isPortrait ? 0.12 : 0.04,
      );
      return { cam, target, fov };
    },
  },
  {
    id: 'earth-closeup-pullback',
    titleZh: '由蔚藍退向星海',
    subtitleZh: '緩慢拉遠變焦 · 融入深空銀河',
    focusBody: 'earth',
    category: 'earth',
    isEarthHero: true,
    durationSec: 28,
    transitionSec: 6.0,
    desktopFov: 42,
    portraitFov: 48,
    evaluate(frame, t, _scale, aspect) {
      const b = bodySunBasis(frame, 'earth');
      const isPortrait = aspect < 0.85;
      const easeOut = 1 - Math.pow(1 - t, 2.2);
      const fov = lerp(isPortrait ? 44 : 36, isPortrait ? 50 : 45, easeOut);

      const distMult = isPortrait ? 2.45 + easeOut * 2.85 : 2.02 + easeOut * 3.00;
      const az = 0.50 + t * 0.52;
      const elev = 0.14 + t * 0.16;
      const cam = orbitalPoint(b, distMult, az, elev);

      const target = aimWithScreenOffset(
        cam,
        b.pos,
        b.up,
        fov,
        aspect,
        isPortrait ? 0.04 * easeOut : 0.12 + 0.08 * easeOut,
        isPortrait ? 0.14 + 0.05 * easeOut : 0.05,
      );
      return { cam, target, fov };
    },
  },

  // ===================== PLANETS & MOONS SCENES (~40% WEIGHT) =====================
  {
    id: 'moon-earthrise',
    titleZh: '月面地出',
    subtitleZh: '向陽隕石坑前景 · 遠望深空中的蔚藍地球',
    focusBody: 'moon',
    category: 'planetary',
    isEarthHero: false,
    durationSec: 30,
    transitionSec: 6.0,
    desktopFov: 36,
    portraitFov: 44,
    evaluate(frame, t, _scale, aspect) {
      const moon = frame.moon;
      const earth = frame.earth;
      const isPortrait = aspect < 0.85;
      const fov = isPortrait ? 44 : 36;

      // Exact Moon -> Earth sightline
      const moonToEarth = norm(sub(earth.worldPos, moon.worldPos));
      const sunDir = norm(moon.trueSunDir);

      // Build camera-up orthogonal to moonToEarth, biased toward the SUNLIT side of the Moon
      // so the foreground lunar horizon shows crisp sunlit crater rims instead of a dark black blob!
      let rawUp = sub(sunDir, scale(moonToEarth, dot(sunDir, moonToEarth)));
      if (len(rawUp) < 0.18) {
        rawUp = sub(moon.northPole, scale(moonToEarth, dot(moon.northPole, moonToEarth)));
      }
      const up = norm(rawUp);
      const side = norm(cross(moonToEarth, up));

      // Apollo-8 orbital vantage CLEAR ABOVE the lunar horizon:
      // Moon fills ONLY the lower ~28% foreground; Earth shines 100% unobstructed in the upper sky!
      const back = (isPortrait ? 3.55 : 2.95) - t * 0.34;
      const lift = (isPortrait ? 1.54 : 1.34) - t * 0.08;
      const lateral = (0.28 + t * 0.42) * moon.worldRadius;
      const cam = add(
        moon.worldPos,
        add(
          add(scale(moonToEarth, -back * moon.worldRadius), scale(up, lift * moon.worldRadius)),
          scale(side, lateral),
        ),
      );

      // Anchor just above the sunlit lunar horizon directly beneath Earth so BOTH craters AND Earth shine cleanly!
      const lunarHorizonCrest = add(moon.worldPos, scale(up, moon.worldRadius * 1.06));
      const anchor = lerpVec(lunarHorizonCrest, earth.worldPos, 0.56 + t * 0.20);
      const target = aimWithScreenOffset(
        cam,
        anchor,
        up,
        fov,
        aspect,
        isPortrait ? 0.0 : 0.05,
        isPortrait ? 0.06 : 0.02,
      );
      return { cam, target, fov, up };
    },
  },
  {
    id: 'saturn-backlit-rings',
    titleZh: '土星逆光剪影',
    subtitleZh: '前向散射冰環 · 偏心剪影與星體投影',
    focusBody: 'saturn',
    category: 'planetary',
    isEarthHero: false,
    durationSec: 30,
    transitionSec: 6.4,
    desktopFov: 38,
    portraitFov: 46,
    evaluate(frame, t, _scale, aspect) {
      const b = bodySunBasis(frame, 'saturn');
      const isPortrait = aspect < 0.85;
      const fov = isPortrait ? 46 : 38;

      const distMult = (isPortrait ? 5.75 : 4.45) - t * 0.38;
      const az = Math.PI - 0.42 + t * 0.48;
      const elev = 0.21 + Math.sin(t * Math.PI) * 0.07;
      const cam = orbitalPoint(b, distMult, az, elev);

      const ringFocus = add(b.pos, scale(b.right, b.r * 0.45));
      const target = aimWithScreenOffset(
        cam,
        ringFocus,
        b.up,
        fov,
        aspect,
        isPortrait ? -0.02 : 0.08,
        isPortrait ? 0.12 : 0.04,
      );
      return { cam, target, fov };
    },
  },
  {
    id: 'saturn-ring-skim',
    titleZh: '冰環平面掠影',
    subtitleZh: '貼近卡西尼環縫 · 黃金雲帶橫移',
    focusBody: 'saturn',
    category: 'planetary',
    isEarthHero: false,
    durationSec: 26,
    transitionSec: 6.2,
    desktopFov: 40,
    portraitFov: 48,
    evaluate(frame, t, _scale, aspect) {
      const b = bodySunBasis(frame, 'saturn');
      const isPortrait = aspect < 0.85;
      const fov = isPortrait ? 48 : 40;

      const distMult = (isPortrait ? 5.25 : 3.95) - Math.sin(t * Math.PI) * 0.42;
      const az = 0.44 + t * 0.78;
      const elev = 0.19 - t * 0.10;
      const cam = orbitalPoint(b, distMult, az, elev);

      const ringEdgeFocus = add(b.pos, scale(b.right, b.r * (0.40 - t * 0.22)));
      const target = aimWithScreenOffset(
        cam,
        ringEdgeFocus,
        b.up,
        fov,
        aspect,
        isPortrait ? 0.02 : 0.10,
        isPortrait ? 0.12 : 0.04,
      );
      return { cam, target, fov };
    },
  },
  {
    id: 'jupiter-from-moon',
    titleZh: '木衛前景望木星',
    subtitleZh: '向陽衛星前景 · 巨行星風暴雲帶與大紅斑',
    focusBody: 'jupiter',
    category: 'planetary',
    isEarthHero: false,
    durationSec: 30,
    transitionSec: 6.0,
    desktopFov: 38,
    portraitFov: 46,
    evaluate(frame, t, _scale, aspect) {
      const jup = frame.jupiter;
      const b = bodySunBasis(frame, 'jupiter');
      const isPortrait = aspect < 0.85;
      const fov = isPortrait ? 46 : 38;

      // Dynamically choose whichever Galilean moon sits BEST on Jupiter's SUNLIT side!
      // Eliminates the dark unlit night-side framing bug where Jupiter faded into a black banded screen.
      const candidates: BodyId[] = ['io', 'europa', 'ganymede', 'callisto'];
      let bestId: BodyId = 'io';
      let bestScore = -2;
      for (const cid of candidates) {
        const mPos = frame[cid].worldPos;
        const jToM = norm(sub(mPos, jup.worldPos));
        const sunAlign = dot(jToM, b.sunDir);
        const distJ = len(sub(mPos, jup.worldPos)) / Math.max(jup.worldRadius, 0.1);
        // Prefer moons well-lit (sunAlign > 0.15) and close enough that Jupiter looms majestically behind!
        const score = sunAlign - Math.abs(distJ - 4.2) * 0.05;
        if (score > bestScore) {
          bestScore = score;
          bestId = cid;
        }
      }

      const moon = frame[bestId];
      const jToM = norm(sub(moon.worldPos, jup.worldPos));
      const bestSunAlign = dot(jToM, b.sunDir);

      if (bestSunAlign > 0.08) {
        // Moon is on Jupiter's sunlit side! Frame lit foreground moon lower-left + giant lit Jupiter center-right!
        const mToJ = scale(jToM, -1);
        const up = jup.northPole;
        const side = norm(cross(mToJ, up));
        const k = isPortrait ? 1.88 : 1.15;

        const cam = add(
          moon.worldPos,
          add(
            add(scale(mToJ, -moon.worldRadius * (5.8 - t * 0.55) * k), scale(side, moon.worldRadius * (2.65 + t * 0.55) * k)),
            scale(up, moon.worldRadius * (0.85 - t * 0.18) * k),
          ),
        );
        // Anchor cleanly on Jupiter's sunlit globe with generous negative space above for the clock!
        const layerFocus = lerpVec(jup.worldPos, moon.worldPos, isPortrait ? 0.16 : 0.20);
        const target = aimWithScreenOffset(
          cam,
          layerFocus,
          up,
          fov,
          aspect,
          isPortrait ? 0.0 : 0.06,
          isPortrait ? 0.15 : 0.04,
        );
        return { cam, target, fov };
      }

      // Rare epoch where all 4 Galilean moons sit behind Jupiter's night shadow:
      // Graceful sunlit 3/4 oblique flyby showcasing Jupiter's sculpted cloud bands & Great Red Spot!
      const distMult = (isPortrait ? 3.95 : 2.95) - Math.sin(t * Math.PI) * 0.25;
      const az = 0.52 + t * 0.62;
      const elev = 0.14 - t * 0.10;
      const cam = orbitalPoint(b, distMult, az, elev);
      const bandFocus = add(b.pos, scale(b.sunDir, b.r * 0.18));
      const target = aimWithScreenOffset(
        cam,
        bandFocus,
        b.up,
        fov,
        aspect,
        isPortrait ? 0.0 : 0.10,
        isPortrait ? 0.12 : 0.04,
      );
      return { cam, target, fov };
    },
  },
  {
    id: 'mars-twilight-horizon',
    titleZh: '火星赤沙暮光',
    subtitleZh: '低角度掠過紅岩地貌 · 稀薄大氣日落餘暉',
    focusBody: 'mars',
    category: 'planetary',
    isEarthHero: false,
    durationSec: 26,
    transitionSec: 6.0,
    desktopFov: 38,
    portraitFov: 46,
    evaluate(frame, t, _scale, aspect) {
      const b = bodySunBasis(frame, 'mars');
      const isPortrait = aspect < 0.85;
      const fov = isPortrait ? 46 : 38;

      // Low oblique twilight flyby catching sunlit rust ridges and Mars's signature salmon-to-blue dusk rim
      const distMult = (isPortrait ? 3.25 : 2.38) - t * 0.22;
      const az = 0.86 + t * 0.56;
      const elev = 0.16 + Math.sin(t * Math.PI) * 0.10;
      const cam = orbitalPoint(b, distMult, az, elev);

      const limbFocus = add(b.pos, scale(b.sunDir, b.r * 0.24));
      const target = aimWithScreenOffset(
        cam,
        limbFocus,
        b.up,
        fov,
        aspect,
        isPortrait ? 0.0 : 0.11,
        isPortrait ? 0.12 : 0.04,
      );
      return { cam, target, fov };
    },
  },
  {
    id: 'mercury-venus-crescent',
    titleZh: '水星剪影與金星眉月',
    subtitleZh: '內行星逆光輪廓 · 柔和雲層散射光暈',
    focusBody: 'venus',
    category: 'planetary',
    isEarthHero: false,
    durationSec: 24,
    transitionSec: 6.2,
    desktopFov: 38,
    portraitFov: 46,
    evaluate(frame, t, _scale, aspect, seed) {
      const targetId: BodyId = seed > 0.45 ? 'venus' : 'mercury';
      const b = bodySunBasis(frame, targetId);
      const isPortrait = aspect < 0.85;
      const isVenus = targetId === 'venus';
      const fov = isPortrait ? 46 : 38;

      const distMult = (isVenus ? 2.75 : 2.55) * (isPortrait ? 1.42 : 1.0);
      const az = isVenus ? 2.02 + t * 0.42 : 2.12 + t * 0.36;
      const elev = isVenus ? -0.04 + t * 0.16 : 0.18 - t * 0.14;
      const cam = orbitalPoint(b, distMult, az, elev);

      const limbFocus = add(b.pos, scale(b.sunDir, b.r * (isVenus ? 0.36 : 0.32)));
      const target = aimWithScreenOffset(
        cam,
        limbFocus,
        b.up,
        fov,
        aspect,
        isPortrait ? 0.0 : 0.12,
        isPortrait ? 0.12 : 0.04,
      );
      return { cam, target, fov };
    },
  },
  {
    id: 'ice-giants-solitude',
    titleZh: '冰巨星深空孤影',
    subtitleZh: '遙遠外太陽系 · 冰藍雲霧與無垠星野',
    focusBody: 'neptune',
    category: 'planetary',
    isEarthHero: false,
    durationSec: 26,
    transitionSec: 6.4,
    desktopFov: 39,
    portraitFov: 47,
    evaluate(frame, t, _scale, aspect, seed) {
      const targetId: BodyId = seed > 0.5 ? 'neptune' : 'uranus';
      const b = bodySunBasis(frame, targetId);
      const isPortrait = aspect < 0.85;
      const fov = isPortrait ? 47 : 39;

      // Wide solitary composition: ice giant nestled off-center surrounded by deep velvety starlight
      const distMult = (targetId === 'uranus' ? 4.35 : 3.65) * (isPortrait ? 1.38 : 1.0);
      const az = 0.78 + t * 0.52;
      const elev = targetId === 'uranus' ? 0.24 - t * 0.12 : 0.12 + t * 0.14;
      const cam = orbitalPoint(b, distMult, az, elev);

      const target = aimWithScreenOffset(
        cam,
        b.pos,
        b.up,
        fov,
        aspect,
        isPortrait ? -0.04 : 0.16,
        isPortrait ? 0.14 : 0.06,
      );
      return { cam, target, fov };
    },
  },
  {
    id: 'sun-coronal-majesty',
    titleZh: '熾陽日冕近景',
    subtitleZh: '恆星米粒光球 · 日冕電漿與光學耀光',
    focusBody: 'sun',
    category: 'planetary',
    isEarthHero: false,
    durationSec: 22,
    transitionSec: 6.2,
    desktopFov: 38,
    portraitFov: 46,
    evaluate(frame, t, _scale, aspect) {
      const sun = frame.sun;
      const isPortrait = aspect < 0.85;
      const fov = isPortrait ? 46 : 38;
      const dist = sun.worldRadius * (isPortrait ? 4.45 : 3.25) * (1.04 - t * 0.08);
      const az = 0.45 + t * 0.46;
      const elev = 0.16 - t * 0.10;
      const cam: Vec3D = {
        x: sun.worldPos.x + Math.cos(az) * Math.cos(elev) * dist,
        y: sun.worldPos.y + Math.sin(elev) * dist,
        z: sun.worldPos.z + Math.sin(az) * Math.cos(elev) * dist,
      };
      const target = aimWithScreenOffset(
        cam,
        sun.worldPos,
        { x: 0, y: 1, z: 0 },
        fov,
        aspect,
        isPortrait ? 0.0 : 0.14,
        isPortrait ? 0.12 : 0.04,
      );
      return { cam, target, fov };
    },
  },

  // ===================== SOLAR SYSTEM OVERVIEW (~10% WEIGHT) =====================
  {
    id: 'solar-cosmos-vista',
    titleZh: '內太陽系星海遠景',
    subtitleZh: '低仰角斜向巡航 · 恆星光芒、內行星與銀河光帶',
    focusBody: 'solar-system',
    category: 'overview',
    isEarthHero: false,
    durationSec: 13,
    transitionSec: 5.8,
    desktopFov: 45,
    portraitFov: 52,
    evaluate(frame, t, scaleMode, aspect) {
      const sun = frame.sun.worldPos;
      const isPortrait = aspect < 0.85;
      const fov = isPortrait ? 52 : 45;

      // Intimate oblique inner-system crane shot instead of a sterile far-away dot-centered map!
      // Frames the blazing off-center Sun, inner planets, and crisp dark Milky Way depth.
      const baseR = scaleMode === 'viewing' ? 118 : 22000;
      const aspectMult = isPortrait ? 1.38 : 1.0;
      const radius = baseR * aspectMult * (0.94 + t * 0.14);
      const angle = 0.34 + t * 0.42;
      const elev = 0.22 + Math.sin(t * Math.PI) * 0.10;
      const cam: Vec3D = {
        x: sun.x + Math.cos(angle) * Math.cos(elev) * radius,
        y: sun.y + Math.sin(elev) * radius,
        z: sun.z + Math.sin(angle) * Math.cos(elev) * radius,
      };
      const target = aimWithScreenOffset(
        cam,
        sun,
        { x: 0, y: 1, z: 0 },
        fov,
        aspect,
        isPortrait ? -0.06 : -0.15,
        isPortrait ? 0.11 : 0.04,
      );
      return { cam, target, fov };
    },
  },
];

/**
 * J-Cosmos V1.3 Dedicated Cinematic Camera Director:
 * - Completely independent from Free Exploration spherical controls
 * - Authors per-scene camera trajectories, independent focal targets (never locked to planet centers),
 *   lens FOVs, horizon up-vectors, foreground/background spatial layering, and portrait/landscape framing
 * - Prioritizes Earth Limb Sunrise & Grazing Polar Aurora (~60% Earth protagonist share)
 * - Strictly collision-free & NEVER alters TimeEngine!
 */
export class CinematicDirector {
  private active = false;
  private currentShotIndex = 0;
  private preplannedNextIndex: number | null = null;
  private shotElapsed = 0;
  private shotSeed = 0.5;
  private recentHistory: number[] = [];
  private earthShotCounter = 0;
  private overviewShotCounter = 0;
  private totalShotCounter = 0;
  private allowedShotIds: Set<string> | null = null;
  public setAllowedShotIds(ids: string[] | null): void { this.allowedShotIds = ids ? new Set(ids) : null; }

  private transitionElapsed = 0;
  private transitionDuration = 5.5;
  private fromCam: Vec3D = { x: 0, y: 0, z: 0 };
  private fromTarget: Vec3D = { x: 0, y: 0, z: 0 };
  private fromFov = 44;
  private fromUp: Vec3D = { x: 0, y: 1, z: 0 };

  public isActive(): boolean {
    return this.active;
  }

  public getActiveSceneInfo(): RoamSceneInfo | null {
    if (!this.active) return null;
    const s = CINEMATIC_SHOTS[this.currentShotIndex];
    return {
      id: s.id,
      titleZh: s.titleZh,
      subtitleZh: s.subtitleZh,
      focusBody: s.focusBody,
    };
  }

  public getFocusedBody(): BodyId | null {
    if (!this.active) return null;
    const fb = CINEMATIC_SHOTS[this.currentShotIndex].focusBody;
    return fb === 'solar-system' || fb === 'deep-space' ? null : fb;
  }

  public getShotProgress(): number {
    if (!this.active) return 0;
    const s = CINEMATIC_SHOTS[this.currentShotIndex];
    return Math.min(1, this.shotElapsed / Math.max(0.01, s.durationSec));
  }

  /**
   * Pre-selects and returns the upcoming shot's focus body ~6s before transition so CosmosEngine
   * can warm textures/LOD proactively and eliminate scene-switch frame spikes!
   */
  public peekUpcomingFocusBody(): BodyId | null {
    if (!this.active) return null;
    const s = CINEMATIC_SHOTS[this.currentShotIndex];
    if (s.durationSec - this.shotElapsed > 6.5) return null;
    if (this.preplannedNextIndex === null) {
      this.preplannedNextIndex = this.pickNextShotIndex();
    }
    const fb = CINEMATIC_SHOTS[this.preplannedNextIndex].focusBody;
    return fb === 'solar-system' || fb === 'deep-space' ? null : fb;
  }

  public start(
    currentCam: Vec3D,
    currentTarget: Vec3D,
    currentFocusBody: BodyId | null,
    forcedShotId?: string,
    instantStart = false,
    currentFov = 44,
    currentUp: Vec3D = { x: 0, y: 1, z: 0 },
  ): void {
    this.active = true;
    this.fromCam = { ...currentCam };
    this.fromTarget = { ...currentTarget };
    this.fromFov = currentFov;
    this.fromUp = norm(currentUp);
    this.shotElapsed = 0;
    this.shotSeed = Math.random();

    if (!forcedShotId && this.allowedShotIds) {
      this.currentShotIndex = this.pickNextShotIndex();
    } else if (forcedShotId) {
      const idx = CINEMATIC_SHOTS.findIndex((s) => s.id === forcedShotId);
      this.currentShotIndex = idx >= 0 ? idx : 0;
    } else {
      const sunriseIdx = CINEMATIC_SHOTS.findIndex((s) => s.id === 'earth-orbital-sunrise');
      const auroraDawnIdx = CINEMATIC_SHOTS.findIndex((s) => s.id === 'earth-aurora-dawn');
      const auroraIdx = CINEMATIC_SHOTS.findIndex((s) => s.id === 'earth-polar-aurora');
      if (this.totalShotCounter === 0 && sunriseIdx >= 0) {
        this.currentShotIndex = sunriseIdx;
      } else if (!this.recentHistory.includes(auroraDawnIdx) && auroraDawnIdx >= 0 && Math.random() < 0.5) {
        this.currentShotIndex = auroraDawnIdx;
      } else if (!this.recentHistory.includes(sunriseIdx) && sunriseIdx >= 0 && Math.random() < 0.5) {
        this.currentShotIndex = sunriseIdx;
      } else if (!this.recentHistory.includes(auroraIdx) && auroraIdx >= 0) {
        this.currentShotIndex = auroraIdx;
      } else if (currentFocusBody === 'earth') {
        this.currentShotIndex = auroraDawnIdx >= 0 ? auroraDawnIdx : 0;
      } else {
        this.currentShotIndex = this.pickNextShotIndex();
      }
    }

    this.recordHistory(this.currentShotIndex);
    this.preplannedNextIndex = null;
    this.transitionDuration = instantStart
      ? 0.01
      : Math.min(4.6, CINEMATIC_SHOTS[this.currentShotIndex].transitionSec);
    this.transitionElapsed = instantStart ? this.transitionDuration : 0;
  }

  public stop(): void {
    this.active = false;
  }

  /**
   * Rescales transition origin points cleanly when the engine continuously morphs between
   * Astronomical Scale and Cinematic Viewing Scale so entering roam NEVER swings wildly!
   */
  public rescaleTransitionOrigin(oldFrame: EphemerisFrame, newFrame: EphemerisFrame): void {
    if (!this.active) return;
    const fb = this.getFocusedBody() ?? 'earth';
    const oldR = Math.max(oldFrame[fb].worldRadius, 1e-9);
    const newR = Math.max(newFrame[fb].worldRadius, 1e-9);
    const ratio = newR / oldR;
    const oldC = oldFrame[fb].worldPos;
    const newC = newFrame[fb].worldPos;
    this.fromCam = {
      x: newC.x + (this.fromCam.x - oldC.x) * ratio,
      y: newC.y + (this.fromCam.y - oldC.y) * ratio,
      z: newC.z + (this.fromCam.z - oldC.z) * ratio,
    };
    this.fromTarget = {
      x: newC.x + (this.fromTarget.x - oldC.x) * ratio,
      y: newC.y + (this.fromTarget.y - oldC.y) * ratio,
      z: newC.z + (this.fromTarget.z - oldC.z) * ratio,
    };
  }

  public update(
    dt: number,
    frame: EphemerisFrame,
    scaleMode: ScaleMode,
    aspect = 16 / 9,
  ): CinematicFrameOutput {
    const shot = CINEMATIC_SHOTS[this.currentShotIndex];

    if (this.transitionElapsed < this.transitionDuration) {
      this.transitionElapsed += dt;
      const overlap = Math.max(0, (this.transitionElapsed / this.transitionDuration - 0.60) / 0.40);
      this.shotElapsed += dt * overlap * 0.45;
    } else {
      this.shotElapsed += dt;
    }

    const t = Math.min(1, this.shotElapsed / shot.durationSec);
    const easedT =
      shot.id === 'earth-orbital-sunrise' || shot.id === 'earth-orbital-sunset' || shot.id === 'earth-aurora-dawn'
        ? t
        : 0.14 * t + 0.86 * smootherstep01(t);
    const desired = shot.evaluate(frame, easedT, scaleMode, aspect, this.shotSeed);
    const desiredUp = desired.up ? norm(desired.up) : { x: 0, y: 1, z: 0 };

    let outCam = desired.cam;
    let outTarget = desired.target;
    let outFov = desired.fov;
    let outUp = desiredUp;

    if (this.transitionElapsed < this.transitionDuration) {
      const u = smootherstep01(this.transitionElapsed / this.transitionDuration);
      const chord = sub(desired.cam, this.fromCam);
      const chordLen = len(chord);
      const liftDir = norm(cross(chord, { x: 0, y: 1, z: 0.12 }));
      const arcLift = Math.sin(u * Math.PI) * Math.min(chordLen * 0.15, 36);
      const baseCam = lerpVec(this.fromCam, desired.cam, u);
      outCam = add(baseCam, scale(liftDir, arcLift));
      outTarget = lerpVec(this.fromTarget, desired.target, u);
      outFov = lerp(this.fromFov, desired.fov, u);
      outUp = norm(lerpVec(this.fromUp, desiredUp, u));
    }

    outCam = enforceCollisionSafety(outCam, frame);

    if (this.shotElapsed >= shot.durationSec) {
      this.fromCam = { ...outCam };
      this.fromTarget = { ...outTarget };
      this.fromFov = outFov;
      this.fromUp = { ...outUp };
      this.currentShotIndex = this.preplannedNextIndex ?? this.pickNextShotIndex();
      this.preplannedNextIndex = null;
      this.recordHistory(this.currentShotIndex);
      this.shotElapsed = 0;
      this.transitionElapsed = 0;
      this.transitionDuration = CINEMATIC_SHOTS[this.currentShotIndex].transitionSec;
      this.shotSeed = Math.random();
    }

    return {
      cam: outCam,
      target: outTarget,
      fov: outFov,
      up: outUp,
      focusBody: this.getFocusedBody(),
      sceneId: shot.id,
    };
  }

  private pickNextShotIndex(): number {
    if (this.allowedShotIds) {
      const inSet = CINEMATIC_SHOTS.map((sh,i)=>i).filter(i=>this.allowedShotIds!.has(CINEMATIC_SHOTS[i].id));
      if (inSet.length) {
        // Never fall through to the unrestricted pool while a restriction is
        // active: when the only allowed shot is the one currently playing
        // (e.g. embed level 1 has a single shot), repeat it instead of
        // escaping to the full repertoire.
        const others = inSet.filter(i=>i!==this.currentShotIndex);
        const base = others.length ? others : inSet;
        const fresh = base.filter(i=>!this.recentHistory.slice(-2).includes(i));
        const pool = fresh.length?fresh:base;
        return pool[Math.floor(Math.random()*pool.length)];
      }
    }
    // Target ~50% Earth & LEO / ~40% Planets & Moons / ~10% Solar System Overview
    const earthRatio = this.totalShotCounter > 0 ? this.earthShotCounter / this.totalShotCounter : 0.5;
    const overviewRatio = this.totalShotCounter > 0 ? this.overviewShotCounter / this.totalShotCounter : 0.0;

    let desiredCategory: 'earth' | 'planetary' | 'overview';
    if (this.totalShotCounter >= 5 && overviewRatio < 0.09 && Math.random() < 0.35) {
      desiredCategory = 'overview';
    } else if (earthRatio < 0.45) {
      desiredCategory = 'earth';
    } else if (earthRatio > 0.56) {
      desiredCategory = Math.random() < 0.14 && overviewRatio < 0.12 ? 'overview' : 'planetary';
    } else {
      const r = Math.random();
      desiredCategory = r < 0.50 ? 'earth' : r < 0.90 ? 'planetary' : 'overview';
    }

    const preferred: number[] = [];
    const fallback: number[] = [];
    for (let i = 0; i < CINEMATIC_SHOTS.length; i++) {
      if (this.recentHistory.includes(i)) continue;
      if (CINEMATIC_SHOTS[i].category === desiredCategory) {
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
          : CINEMATIC_SHOTS.map((_, i) => i).filter((i) => i !== this.currentShotIndex);

    return pool[Math.floor(Math.random() * pool.length)];
  }

  private recordHistory(idx: number): void {
    this.totalShotCounter += 1;
    if (CINEMATIC_SHOTS[idx].category === 'earth') {
      this.earthShotCounter += 1;
    } else if (CINEMATIC_SHOTS[idx].category === 'overview') {
      this.overviewShotCounter += 1;
    }
    this.recentHistory.push(idx);
    if (this.recentHistory.length > 5) {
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
