import * as THREE from 'three';
import type { EphemerisFrame, Vec3D } from '../astronomy/Ephemeris';
import {
  LOGDEPTH_FRAG,
  LOGDEPTH_FRAG_PARS,
  LOGDEPTH_VERT,
  LOGDEPTH_VERT_PARS,
} from '../shaders/shaderCommon';

/**
 * J-Cosmos Landmark Fireworks:
 * - Bursts are anchored to famous landmarks by geographic lat/lon and live in Earth body-local
 *   space: this group is a child of Earth's bodyMesh, so it inherits Earth's exact ephemeris
 *   orientation (sidereal rotation), world position and radius scaling for free.
 * - lat/lon -> local unit direction uses the Three.js SphereGeometry UV convention that
 *   Ephemeris basisToQuaternion documents (local +X = 0° lon / u=0.5, +Y = North Pole,
 *   -Z = +90° East): dir = (cosφ·cosλ, sinφ, -cosφ·sinλ).
 * - CALIBRATION: LON_OFFSET_DEG was verified against the night-lights texture asset itself
 *   (Taipei UV (0.8377, 0.6391) samples the bright northern-Taiwan light cluster) and against an
 *   in-engine calibration marker screenshot (?fireworks=calib). Offset = 0°.
 * - Strictly night-side only: a landmark may fire only while its local sun dot < NIGHT_DOT.
 * - Festival triggering is a five-minute SHOW, not a single shell: on a festival date the
 *   show opens exactly at the landmark's own local midnight (00:00) and runs 300 s —
 *   shells every 4–8 s (with a 15% chance of a twin launch) in the main segment, then a
 *   denser finale (1.5–2.5 s cadence) over the last 20 s, then silence. A launch that
 *   finds every burst slot busy is skipped, never queued. On 1/1 each landmark stages
 *   its own show at its own local midnight, so the celebration rolls around the planet
 *   with the midnight line.
 * - Outside festivals, a landmark may very occasionally fire a serendipitous
 *   one-off (Poisson process, mean gap 2.5 h of viewing; ~25% become a small
 *   2–3-shell volley) — never on a landmark whose show is live, never announced.
 * - SHOW MODE (embed-only, set via setShowMode — the JLS viewport's session
 *   "firework" signal): the moment the mode engages, EVERY landmark on the
 *   night side opens the standard five-minute show at once — first shells
 *   leave within the first ~2 s (openings spread by a fraction of a second,
 *   never a long rotation wait), each show rests 15–30 s after it ends and
 *   then opens again, and a landmark rotating into the night joins with an
 *   immediate opening while one rotating out stops at once. Launch chances
 *   are dealt round-robin (least-recently-served first) under the shared
 *   ≤3-burst cap, so no show can starve another. The mode lives only as
 *   long as the embed that carries the signal; the standalone site and
 *   signal-less embeds never enter it. The enabled gate (showFireworks) is
 *   checked first in update(), so a disabled setting silences show mode too.
 * - Sparks are rendered as meteor-style streaks (short line segments aligned with each
 *   spark's velocity, bright head fading to a transparent tail — the MeteorSystem look),
 *   never as round dots; only the burst flash remains a soft glow point.
 * - SURPRISE PRINCIPLE (owner ruling): in festival and demo modes there are NO location
 *   markers, rings, icons or labels of any kind — a firework simply appears unannounced
 *   and is gone. The magenta calibration marker exists ONLY under ?fireworks=calib.
 * - Completely silent by design — no audio of any kind (there is no sound in space).
 * - Fully preallocated particle pools; the per-frame update performs zero heap allocation.
 */

export const LON_OFFSET_DEG = 0;

interface Landmark {
  id: string;
  name: string;
  lat: number;
  lon: number;
  timeZone: string;
}

export const FIREWORK_LANDMARKS: Landmark[] = [
  { id: 'taipei', name: 'Taipei 101', lat: 25.0339, lon: 121.5645, timeZone: 'Asia/Taipei' },
  { id: 'tokyo', name: 'Tokyo Skytree', lat: 35.7101, lon: 139.8107, timeZone: 'Asia/Tokyo' },
  { id: 'sydney', name: 'Sydney Opera House', lat: -33.8568, lon: 151.2153, timeZone: 'Australia/Sydney' },
  { id: 'dubai', name: 'Burj Khalifa', lat: 25.1972, lon: 55.2744, timeZone: 'Asia/Dubai' },
  { id: 'paris', name: 'Eiffel Tower', lat: 48.8584, lon: 2.2945, timeZone: 'Europe/Paris' },
  { id: 'london', name: 'London Eye', lat: 51.5033, lon: -0.1196, timeZone: 'Europe/London' },
  { id: 'new-york', name: 'Statue of Liberty', lat: 40.6892, lon: -74.0445, timeZone: 'America/New_York' },
  { id: 'rio', name: 'Christ the Redeemer', lat: -22.9519, lon: -43.2105, timeZone: 'America/Sao_Paulo' },
];

const DEG2RAD = Math.PI / 180;

/** Day-of-month of the last Saturday of July in a given year (Sumida River Fireworks). */
function lastSaturdayOfJuly(year: number): number {
  const dow = new Date(Date.UTC(year, 6, 31)).getUTCDay(); // 0 Sun … 6 Sat
  return 31 - ((dow + 1) % 7);
}

/** Converts geographic lat/lon (degrees, East positive) to an Earth body-local unit vector. */
export function latLonToLocalDir(lat: number, lon: number, out: THREE.Vector3): THREE.Vector3 {
  const phi = lat * DEG2RAD;
  const lam = (lon + LON_OFFSET_DEG) * DEG2RAD;
  const c = Math.cos(phi);
  return out.set(c * Math.cos(lam), Math.sin(phi), -c * Math.sin(lam));
}

function norm360(x: number): number {
  return ((x % 360) + 360) % 360;
}

/**
 * New-moon conjunction (epoch ms, UTC) for lunation index k (k = 0 is the new
 * moon of 2000-01-06), after Meeus, Astronomical Algorithms ch. 49 — mean
 * elements plus the periodic correction terms, TT converted to UTC with a
 * polynomial ΔT. Day-level accuracy is what matters here: the conjunction's
 * Asia/Taipei local date reproduces the official calendar's 朔日 for every
 * Lunar New Year from 2000 to 2035 (validated), including the knife-edge
 * 2027 conjunction (Feb 6, ~23:56 +08).
 */
function newMoonEpochMs(k: number): number {
  const T = k / 1236.85;
  const T2 = T * T;
  const T3 = T2 * T;
  const T4 = T3 * T;
  let jde =
    2451550.09766 +
    29.530588861 * k +
    0.00015437 * T2 -
    0.00000015 * T3 +
    0.00000000073 * T4;
  const E = 1 - 0.002516 * T - 0.0000074 * T2;
  const M = norm360(2.5534 + 29.1053567 * k - 0.0000014 * T2 - 0.00000011 * T3) * DEG2RAD;
  const Mp =
    norm360(201.5643 + 385.81693528 * k + 0.0107582 * T2 + 0.00001238 * T3 - 0.000000058 * T4) *
    DEG2RAD;
  const F =
    norm360(160.7108 + 390.67050284 * k - 0.0016118 * T2 - 0.00000227 * T3 + 0.000000011 * T4) *
    DEG2RAD;
  const Om = norm360(124.7746 - 1.56375588 * k + 0.0020691 * T2 + 0.00000215 * T3) * DEG2RAD;
  const s = Math.sin;
  jde +=
    -0.4072 * s(Mp) +
    0.17241 * E * s(M) +
    0.01608 * s(2 * Mp) +
    0.01039 * s(2 * F) +
    0.00739 * E * s(Mp - M) -
    0.00514 * E * s(Mp + M) +
    0.00208 * E * E * s(2 * M) -
    0.00111 * s(Mp - 2 * F) -
    0.00057 * s(Mp + 2 * F) +
    0.00056 * E * s(2 * Mp + M) -
    0.00042 * s(3 * Mp) +
    0.00042 * E * s(M + 2 * F) +
    0.00038 * E * s(M - 2 * F) -
    0.00024 * E * s(2 * Mp - M) -
    0.00017 * s(Om) -
    0.00007 * s(Mp + 2 * M) +
    0.00004 * s(2 * Mp - 2 * F) +
    0.00004 * s(3 * M) +
    0.00003 * s(Mp + M - 2 * F) +
    0.00003 * s(2 * Mp + 2 * F) -
    0.00003 * s(Mp + M + 2 * F) -
    0.00003 * s(Mp - M + 2 * F);
  const year = 2000 + (jde - 2451545.0) / 365.25;
  const y = year - 2000;
  const deltaT = 62.92 + 0.32217 * y + 0.005589 * y * y; // seconds, NASA fit for 2000–2050
  return (jde - deltaT / 86400 - 2440587.5) * 86400000;
}

/**
 * Day count (days since 1970-01-01, read as an Asia/Taipei local calendar
 * date) of the first day (朔日) of the lunar month containing the given
 * Taipei local date — the local date of the latest new-moon conjunction on
 * or before it. Returns null when no conjunction lands within a plausible
 * month length before the date.
 */
function lunarMonthStartDay(dayCount: number): number | null {
  const jd = dayCount + 2440587.5 + 4 / 24; // Julian date at 12:00 +08 on the local date
  const kEst = Math.round((jd - 2451550.09766) / 29.530588861);
  let best: number | null = null;
  for (let k = kEst - 1; k <= kEst + 1; k++) {
    const local = Math.floor((newMoonEpochMs(k) + 8 * 3600000) / 86400000);
    if (local <= dayCount && (best === null || local > best)) best = local;
  }
  if (best === null || dayCount - best > 29) return null;
  return best;
}

const MAX_BURSTS = 3;
const TRAIL_PER_BURST = 36;
const SPARKS_PER_BURST = 400;
/** Per-burst particle layout: [rocket head, flash, trail ring..., sparks...] */
const PER_BURST = 2 + TRAIL_PER_BURST + SPARKS_PER_BURST;
const TOTAL_PARTICLES = MAX_BURSTS * PER_BURST;

/** Every particle except the flash is drawn as one streak segment (tail + head vertices). */
const SEG_PER_BURST = PER_BURST - 1;
const TOTAL_SEGMENTS = MAX_BURSTS * SEG_PER_BURST;
const TOTAL_LINE_VERTS = TOTAL_SEGMENTS * 2;
const SPARK_STREAK_TAU = 0.26; // seconds of travel rendered behind a spark's head (meteor-length trails)
const ROCKET_STREAK_TAU = 0.16; // the rocket's longer, elegant ascent streak
const TRAIL_STREAK_LEN = 0.0022; // R — wake dash length behind a fading trail ember

const KIND_DEAD = 0;
const KIND_ROCKET = 1;
const KIND_FLASH = 2;
const KIND_TRAIL = 3;
const KIND_SPARK = 4;

const NIGHT_DOT = -0.08; // landmark must be this far past the terminator (true night)

const SHOW_DURATION_SEC = 300; // one full five-minute show per festival midnight
const SHOW_FINALE_START_SEC = 280; // final 20 s: the cadence tightens into the finale
const SHOW_MAIN_MIN_MS = 4000; // main segment: one shell every 4–8 s
const SHOW_MAIN_MAX_MS = 8000;
const SHOW_FINALE_MIN_MS = 1500; // finale: one shell every 1.5–2.5 s
const SHOW_FINALE_MAX_MS = 2500;
const SHOW_DOUBLE_CHANCE = 0.15; // main segment only: occasional twin launch

/** Show mode (embed signal): when several landmarks open in the same instant
 *  their first shells are spread by this much per landmark, so the whole
 *  opening wave leaves within ~2 s instead of a single frame. A landmark
 *  rests 15–30 s between its own shows, and a launch that finds every burst
 *  slot busy retries after a short beat (show mode only — festival shows
 *  keep the skip-never-queue rule) so an opening shell is never pushed a
 *  full cadence interval by the shared cap. */
const SHOW_MODE_OPEN_STAGGER_MS = 500;
const SHOW_MODE_REST_MIN_MS = 15_000;
const SHOW_MODE_REST_MAX_MS = 30_000;
const SHOW_MODE_RETRY_MS = 200;

/**
 * Serendipitous one-offs (outside festival shows): a Poisson process over the
 * whole planet with a mean gap of 2.5 hours of continuous viewing — the delay to
 * the next event is drawn from an exponential distribution with this mean, so
 * encounters stay memoryless and unannounced (about a 33% chance per hour of
 * viewing, 63% per 2.5 hours). An event is usually a single shell; about a
 * quarter of the time it becomes a small volley of 2–3 shells, 1.5–3 s apart.
 */
const RANDOM_EVENT_MEAN_MS = 2.5 * 3600 * 1000;
const RANDOM_VOLLEY_CHANCE = 0.25;
const PALETTE: Array<[number, number, number]> = [
  [1.0, 0.78, 0.32], // gold
  [1.0, 0.97, 0.9], // white
  [1.0, 0.3, 0.22], // red
  [0.42, 1.0, 0.55], // green
  [0.72, 0.5, 1.0], // violet
];

interface FixedFestival {
  month: number;
  day: number;
  landmarkId: string | 'all';
}

/** Fixed-date festival table. Christmas is deliberately ABSENT (owner ruling: do not touch it). */
const FIXED_FESTIVALS: FixedFestival[] = [
  { month: 1, day: 1, landmarkId: 'all' }, // New Year — every landmark, at its own local midnight
  { month: 7, day: 4, landmarkId: 'new-york' }, // US Independence Day
  { month: 7, day: 14, landmarkId: 'paris' }, // Bastille Day
  { month: 11, day: 5, landmarkId: 'london' }, // Bonfire Night
  { month: 10, day: 10, landmarkId: 'taipei' }, // Taiwan National Day
  { month: 1, day: 26, landmarkId: 'sydney' }, // Australia Day
  { month: 12, day: 2, landmarkId: 'dubai' }, // UAE National Day
];

interface BurstSlot {
  active: boolean;
  phase: 0 | 1 | 2; // 0 idle, 1 rocket ascent, 2 burst
  phaseAge: number;
  rocketDur: number;
  burstAlt: number; // in Earth radii (1.02–1.05)
  burstRadius: number; // target shell radius in Earth radii
  landmarkIdx: number;
  up: THREE.Vector3;
  color: THREE.Color;
  trailAcc: number;
  trailCursor: number;
}

export class FireworksSystem {
  public readonly group = new THREE.Group();

  private readonly mode: 'festival' | 'demo' | 'calib';
  private enabled = true;

  /** Burst-flash glow points (one vertex per burst slot; the only remaining points). */
  private readonly points: THREE.Points;
  private readonly material: THREE.ShaderMaterial;
  private readonly flashPosAttr: THREE.BufferAttribute;
  private readonly flashColAttr: THREE.BufferAttribute;
  private readonly flashSizeAttr: THREE.BufferAttribute;
  private readonly flashAlphaAttr: THREE.BufferAttribute;
  private readonly flashPosArr = new Float32Array(MAX_BURSTS * 3);
  private readonly flashColArr = new Float32Array(MAX_BURSTS * 3);
  private readonly flashSizeArr = new Float32Array(MAX_BURSTS);
  private readonly flashAlphaArr = new Float32Array(MAX_BURSTS);

  /** Meteor-style streak pool: one line segment per rocket / trail / spark particle. */
  private readonly lines: THREE.LineSegments;
  private readonly lineMaterial: THREE.ShaderMaterial;
  private readonly linePosAttr: THREE.BufferAttribute;
  private readonly lineColAttr: THREE.BufferAttribute;
  private readonly lineAlphaAttr: THREE.BufferAttribute;
  private readonly linePosArr: Float32Array;
  private readonly lineColArr: Float32Array;
  private readonly lineAlphaArr: Float32Array;

  private readonly posArr: Float32Array;
  private readonly colArr: Float32Array;
  private readonly sizeArr: Float32Array;
  private readonly alphaArr: Float32Array;
  private readonly velArr = new Float32Array(TOTAL_PARTICLES * 3);
  private readonly gravArr = new Float32Array(TOTAL_PARTICLES * 3);
  private readonly ageArr = new Float32Array(TOTAL_PARTICLES);
  private readonly lifeArr = new Float32Array(TOTAL_PARTICLES);
  private readonly baseAlphaArr = new Float32Array(TOTAL_PARTICLES);
  private readonly baseSizeArr = new Float32Array(TOTAL_PARTICLES);
  private readonly kindArr = new Uint8Array(TOTAL_PARTICLES);

  private readonly bursts: BurstSlot[] = [];
  private readonly landmarkDirs: THREE.Vector3[] = [];

  private readonly marker: THREE.Points;
  private readonly markerMat: THREE.ShaderMaterial;
  private readonly markerAlpha: THREE.BufferAttribute;

  private demoTimer = 1.0; // first demo burst comes quickly so the effect is easy to evaluate
  private festivalTimer = 0;
  /** Per-landmark five-minute-show state (festival mode), all keyed by sim epoch ms. */
  private readonly showActive = new Array<boolean>(FIREWORK_LANDMARKS.length).fill(false);
  private readonly showStartMs = new Float64Array(FIREWORK_LANDMARKS.length); // local-midnight epoch the live show opened at
  private readonly showArmedMs = new Float64Array(FIREWORK_LANDMARKS.length).fill(-1); // show start the scheduler is armed for
  private readonly nextLaunchMs = new Float64Array(FIREWORK_LANDMARKS.length); // next scheduled shell (sim epoch ms)
  private readonly lastPaletteIdx = new Int8Array(FIREWORK_LANDMARKS.length).fill(-1);
  private readonly festivalDateKey = new Float64Array(FIREWORK_LANDMARKS.length).fill(-1); // cached festival-date verdict per local date
  private readonly festivalDateVal = new Array<boolean>(FIREWORK_LANDMARKS.length).fill(false);
  /** Show-mode state (embed signal only), keyed by sim epoch ms. */
  private showMode = false;
  private readonly showModeRestUntilMs = new Float64Array(FIREWORK_LANDMARKS.length).fill(-1); // -1 = eligible to open now
  private readonly showOpenDelayMs = new Float64Array(FIREWORK_LANDMARKS.length); // opening-wave offset of the live show
  private readonly showOpening = new Array<boolean>(FIREWORK_LANDMARKS.length).fill(false); // next launch is the show's opening shell
  /** Round-robin fairness: sim epoch ms of each landmark's last served show launch. */
  private readonly lastLaunchMs = new Float64Array(FIREWORK_LANDMARKS.length);
  /** Scratch list of due shows for the launch loop (rebuilt every frame, never allocated). */
  private readonly dueScratch = new Int32Array(FIREWORK_LANDMARKS.length);
  /** Serendipitous one-off state (festival mode only; demo keeps its own cadence). */
  private nextRandomEventMs = -1; // sim epoch ms of the next one-off (Poisson-scheduled)
  private volleyLandmark = -1;
  private volleyRemaining = 0; // shells still owed by the current volley
  private volleyNextMs = 0;
  private readonly tzFormatters: Array<Intl.DateTimeFormat | null> = [];
  private lunarFormatter: Intl.DateTimeFormat | null = null;

  private readonly _invQ = new THREE.Quaternion();
  private readonly _sunLocal = new THREE.Vector3();
  private elapsed = 0;

  constructor() {
    const param =
      typeof window !== 'undefined'
        ? new URLSearchParams(window.location.search).get('fireworks')
        : null;
    this.mode = param === 'demo' ? 'demo' : param === 'calib' ? 'calib' : 'festival';

    for (const lm of FIREWORK_LANDMARKS) {
      this.landmarkDirs.push(latLonToLocalDir(lm.lat, lm.lon, new THREE.Vector3()));
      try {
        this.tzFormatters.push(
          new Intl.DateTimeFormat('en-US', {
            timeZone: lm.timeZone,
            year: 'numeric',
            month: 'numeric',
            day: 'numeric',
            hour: 'numeric',
            minute: 'numeric',
            hour12: false,
          }),
        );
      } catch {
        this.tzFormatters.push(null);
      }
    }
    try {
      this.lunarFormatter = new Intl.DateTimeFormat('en-US-u-ca-chinese', {
        timeZone: 'Asia/Taipei',
        month: 'numeric',
        day: 'numeric',
      });
    } catch {
      this.lunarFormatter = null;
    }

    for (let i = 0; i < MAX_BURSTS; i++) {
      this.bursts.push({
        active: false,
        phase: 0,
        phaseAge: 0,
        rocketDur: 1,
        burstAlt: 1.035,
        burstRadius: 0.045,
        landmarkIdx: 0,
        up: new THREE.Vector3(0, 1, 0),
        color: new THREE.Color(1, 1, 1),
        trailAcc: 0,
        trailCursor: 0,
      });
    }

    // ---- Particle simulation state (CPU arrays, fully preallocated) ----
    this.posArr = new Float32Array(TOTAL_PARTICLES * 3);
    this.colArr = new Float32Array(TOTAL_PARTICLES * 3);
    this.sizeArr = new Float32Array(TOTAL_PARTICLES);
    this.alphaArr = new Float32Array(TOTAL_PARTICLES);

    const geo = new THREE.BufferGeometry();
    this.flashPosAttr = new THREE.BufferAttribute(this.flashPosArr, 3).setUsage(THREE.DynamicDrawUsage);
    this.flashColAttr = new THREE.BufferAttribute(this.flashColArr, 3).setUsage(THREE.DynamicDrawUsage);
    this.flashSizeAttr = new THREE.BufferAttribute(this.flashSizeArr, 1).setUsage(THREE.DynamicDrawUsage);
    this.flashAlphaAttr = new THREE.BufferAttribute(this.flashAlphaArr, 1).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.flashPosAttr);
    geo.setAttribute('aColor', this.flashColAttr);
    geo.setAttribute('aSize', this.flashSizeAttr);
    geo.setAttribute('aAlpha', this.flashAlphaAttr);

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uViewportH: { value: 1080 },
        uWorldScale: { value: 1 },
      },
      vertexShader: /* glsl */ `
        ${LOGDEPTH_VERT_PARS}
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        uniform float uViewportH;
        uniform float uWorldScale;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vColor = aColor;
          vAlpha = aAlpha;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          float worldSize = aSize * uWorldScale;
          gl_PointSize = clamp(
            worldSize * uViewportH * 0.5 * projectionMatrix[1][1] / max(0.001, -mvPosition.z),
            1.0, 240.0
          );
          ${LOGDEPTH_VERT}
        }
      `,
      fragmentShader: /* glsl */ `
        ${LOGDEPTH_FRAG_PARS}
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          if (vAlpha < 0.003) discard;
          vec2 p = (gl_PointCoord - 0.5) * 2.0;
          float r2 = dot(p, p);
          if (r2 >= 1.0) discard;
          float core = exp(-r2 * 7.0);
          float halo = exp(-r2 * 2.6) * 0.35;
          float a = clamp(core + halo, 0.0, 1.0) * vAlpha;
          gl_FragColor = vec4(vColor * a * 1.6, a);
          ${LOGDEPTH_FRAG}
        }
      `,
    });

    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 13;
    this.points.visible = false;
    this.group.add(this.points);

    // ---- Streak pool (single THREE.LineSegments, fully preallocated) ----
    // Each rocket / trail ember / spark is one segment: tail vertex (aProgress 0,
    // alpha 0) -> head vertex (aProgress 1, alpha = particle alpha). The fragment
    // profile mirrors MeteorSystem: whisper-thin fading wake, hot bright head.
    this.linePosArr = new Float32Array(TOTAL_LINE_VERTS * 3);
    this.lineColArr = new Float32Array(TOTAL_LINE_VERTS * 3);
    this.lineAlphaArr = new Float32Array(TOTAL_LINE_VERTS);
    const lineProgArr = new Float32Array(TOTAL_LINE_VERTS);
    for (let v = 0; v < TOTAL_LINE_VERTS; v++) lineProgArr[v] = v % 2; // tail 0, head 1

    const lineGeo = new THREE.BufferGeometry();
    this.linePosAttr = new THREE.BufferAttribute(this.linePosArr, 3).setUsage(THREE.DynamicDrawUsage);
    this.lineColAttr = new THREE.BufferAttribute(this.lineColArr, 3).setUsage(THREE.DynamicDrawUsage);
    this.lineAlphaAttr = new THREE.BufferAttribute(this.lineAlphaArr, 1).setUsage(THREE.DynamicDrawUsage);
    lineGeo.setAttribute('position', this.linePosAttr);
    lineGeo.setAttribute('aColor', this.lineColAttr);
    lineGeo.setAttribute('aAlpha', this.lineAlphaAttr);
    lineGeo.setAttribute('aProgress', new THREE.BufferAttribute(lineProgArr, 1));

    this.lineMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        ${LOGDEPTH_VERT_PARS}
        attribute float aProgress;
        attribute vec3 aColor;
        attribute float aAlpha;
        varying float vProgress;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vProgress = aProgress;
          vColor = aColor;
          vAlpha = aAlpha;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          ${LOGDEPTH_VERT}
        }
      `,
      fragmentShader: /* glsl */ `
        ${LOGDEPTH_FRAG_PARS}
        varying float vProgress;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          // Tapered luminous profile (same recipe as MeteorSystem): faint ionized
          // wake rising to a crisp hot head — quiet and fleeting, never a solid dot.
          float tailCurve = spow(clamp(vProgress, 0.0, 1.0), 2.8);
          float headHot = spow(clamp(vProgress, 0.0, 1.0), 14.0) * 0.9;
          vec3 col = mix(vColor * 0.72, vec3(1.0, 0.99, 0.96), headHot);
          float alpha = (tailCurve * 0.85 + headHot * 0.55) * vAlpha;
          if (alpha < 0.003) discard;
          gl_FragColor = vec4(col * alpha * 1.5, clamp(alpha, 0.0, 1.0));
          ${LOGDEPTH_FRAG}
        }
      `,
    });

    this.lines = new THREE.LineSegments(lineGeo, this.lineMaterial);
    this.lines.frustumCulled = false;
    this.lines.renderOrder = 13;
    this.lines.visible = false;
    this.group.add(this.lines);

    // ---- Calibration marker (Taipei) — only visible in ?fireworks=calib mode ----
    const markerGeo = new THREE.BufferGeometry();
    const taipei = this.landmarkDirs[0];
    const markerPos = new Float32Array([taipei.x * 1.02, taipei.y * 1.02, taipei.z * 1.02]);
    const markerCol = new Float32Array([1.0, 0.25, 1.0]);
    const markerSize = new Float32Array([0.02]);
    const markerAlphaArr = new Float32Array([1]);
    markerGeo.setAttribute('position', new THREE.BufferAttribute(markerPos, 3));
    markerGeo.setAttribute('aColor', new THREE.BufferAttribute(markerCol, 3));
    markerGeo.setAttribute('aSize', new THREE.BufferAttribute(markerSize, 1));
    this.markerAlpha = new THREE.BufferAttribute(markerAlphaArr, 1).setUsage(THREE.DynamicDrawUsage);
    markerGeo.setAttribute('aAlpha', this.markerAlpha);
    this.markerMat = this.material.clone();
    this.marker = new THREE.Points(markerGeo, this.markerMat);
    this.marker.frustumCulled = false;
    this.marker.renderOrder = 15;
    this.marker.visible = this.mode === 'calib';
    this.group.add(this.marker);

    this.group.visible = true;
  }

  /**
   * Show mode (embed-only signal): while on, the festival-date scheduler is
   * replaced by the immediate night-side openings in refreshShowModeShows().
   * Turning it off closes every show it opened; festival scheduling resumes
   * next refresh.
   */
  public setShowMode(on: boolean): void {
    if (this.showMode === on) return;
    this.showMode = on;
    this.showModeRestUntilMs.fill(-1); // every night-side landmark is eligible at once
    this.showOpenDelayMs.fill(0);
    this.showOpening.fill(false);
    if (!on) this.showActive.fill(false);
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.group.visible = enabled;
    if (!enabled) {
      for (const b of this.bursts) {
        b.active = false;
        b.phase = 0;
      }
      this.kindArr.fill(KIND_DEAD);
      this.alphaArr.fill(0);
      this.lineAlphaArr.fill(0);
      this.lineAlphaAttr.needsUpdate = true;
      this.flashAlphaArr.fill(0);
      this.flashAlphaAttr.needsUpdate = true;
      this.points.visible = false;
      this.lines.visible = false;
    }
  }

  public update(
    dt: number,
    frame: EphemerisFrame,
    originWorld: Vec3D,
    simEpochMs: number,
    camera: THREE.PerspectiveCamera,
  ): void {
    if (!this.enabled || dt <= 0) return;
    this.elapsed += dt;

    // Local-space sun direction for this frame (night-side tests in Earth body frame)
    this._invQ.copy(frame.earth.orientation).invert();
    this._sunLocal
      .set(frame.earth.trueSunDir.x, frame.earth.trueSunDir.y, frame.earth.trueSunDir.z)
      .applyQuaternion(this._invQ)
      .normalize();

    // Point-size scale factors (world radius converts local sizes to world units)
    const earthWorldR = Math.max(frame.earth.worldRadius, 1e-6);
    this.material.uniforms.uWorldScale.value = earthWorldR;
    this.markerMat.uniforms.uWorldScale.value = earthWorldR;
    const viewportH =
      (typeof window !== 'undefined' ? window.innerHeight || 1080 : 1080) *
      Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2);
    this.material.uniforms.uViewportH.value = viewportH;
    this.markerMat.uniforms.uViewportH.value = viewportH;

    if (this.mode === 'calib') {
      const pulse = 0.7 + 0.3 * Math.sin(this.elapsed * 3.2);
      (this.markerAlpha.array as Float32Array)[0] = pulse;
      this.markerAlpha.needsUpdate = true;
      return;
    }

    // Camera distance (in Earth radii) gently scales burst size: readable from the
    // full-globe view, restrained in close-up.
    const earthRelX = frame.earth.worldPos.x - originWorld.x;
    const earthRelY = frame.earth.worldPos.y - originWorld.y;
    const earthRelZ = frame.earth.worldPos.z - originWorld.z;
    const camDist = Math.hypot(
      camera.position.x - earthRelX,
      camera.position.y - earthRelY,
      camera.position.z - earthRelZ,
    );
    const normDist = camDist / earthWorldR;
    const burstScale = normDist > 10 ? 1.35 : normDist < 3.5 ? 0.8 : 1.0;

    // ---- Spawning ----
    if (this.mode === 'demo') {
      this.demoTimer -= dt;
      if (this.demoTimer <= 0) {
        if (this.trySpawnRandomNightLandmark(burstScale)) {
          this.demoTimer = 3.0 + Math.random() * 2.0;
        } else {
          this.demoTimer = 0.8; // no night-side landmark right now; check again soon
        }
      }
    } else {
      this.festivalTimer -= dt;
      if (this.festivalTimer <= 0) {
        this.festivalTimer = 0.5;
        if (this.showMode) this.refreshShowModeShows(simEpochMs);
        else this.refreshShows(simEpochMs);
      }
      // Arm any show that has just opened. Festival shows fire their first
      // shell right at local midnight, on the dot; show-mode openings carry
      // a small per-landmark offset so the opening wave spreads over ~2 s.
      for (let i = 0; i < FIREWORK_LANDMARKS.length; i++) {
        if (!this.showActive[i]) continue;
        if (this.showArmedMs[i] !== this.showStartMs[i]) {
          this.showArmedMs[i] = this.showStartMs[i];
          this.nextLaunchMs[i] =
            this.showStartMs[i] + (this.showMode ? this.showOpenDelayMs[i] : 0);
          this.lastPaletteIdx[i] = -1;
        }
      }
      // Collect the shows whose next shell is due, then serve them
      // round-robin — least-recently-served first — so when several shows
      // share the ≤3-burst cap, no show can hog the slots while another
      // starves. (Insertion sort over at most 8 entries, scratch-reused.)
      let dueCount = 0;
      for (let i = 0; i < FIREWORK_LANDMARKS.length; i++) {
        if (!this.showActive[i] || simEpochMs < this.nextLaunchMs[i]) continue;
        let j = dueCount++;
        while (j > 0 && this.lastLaunchMs[this.dueScratch[j - 1]] > this.lastLaunchMs[i]) {
          this.dueScratch[j] = this.dueScratch[j - 1];
          j--;
        }
        this.dueScratch[j] = i;
      }
      for (let d = 0; d < dueCount; d++) {
        const i = this.dueScratch[d];
        // Phase is judged by the moment this shell actually fires, so every gap
        // that starts inside the finale window uses the finale cadence.
        const finale = (simEpochMs - this.showStartMs[i]) / 1000 >= SHOW_FINALE_START_SEC;
        let spawned = false;
        if (this.isNight(i)) {
          const opening = this.showMode && this.showOpening[i];
          if (this.trySpawn(i, burstScale, this.nextPalette(i), opening)) {
            spawned = true;
            this.lastLaunchMs[i] = simEpochMs;
            if (opening) this.showOpening[i] = false;
            // No twin on an opening shell: the opening wave is one shell per
            // landmark, and a twin's full-length slot would push a co-opening
            // landmark's first shell past the opening window.
            if (!opening && !finale && Math.random() < SHOW_DOUBLE_CHANCE) {
              this.trySpawn(i, burstScale, this.nextPalette(i)); // twin launch
            }
          }
        }
        if (!spawned && this.showMode && this.isNight(i)) {
          // Show mode only: every burst slot is busy right now — retry after
          // a short beat instead of losing a whole cadence interval, so the
          // opening wave and the shared finale never leave a show dry.
          this.nextLaunchMs[i] = simEpochMs + SHOW_MODE_RETRY_MS;
          continue;
        }
        // The schedule always advances from *now*: a shell that found every
        // burst slot busy (or its landmark momentarily off the night side) is
        // skipped for good — never queued, never made up later.
        let interval = finale
          ? SHOW_FINALE_MIN_MS + Math.random() * (SHOW_FINALE_MAX_MS - SHOW_FINALE_MIN_MS)
          : SHOW_MAIN_MIN_MS + Math.random() * (SHOW_MAIN_MAX_MS - SHOW_MAIN_MIN_MS);
        if (!finale) {
          // Never let a long main-segment interval overshoot the finale: the
          // next shell lands right on the 280 s mark and the finale begins
          // on time, every show.
          const msToFinale =
            this.showStartMs[i] + SHOW_FINALE_START_SEC * 1000 - simEpochMs;
          if (msToFinale > 0 && interval > msToFinale) interval = msToFinale;
        }
        this.nextLaunchMs[i] = simEpochMs + interval;
      }

      // ---- Serendipitous one-offs: rare, unannounced, at a random night-side
      // landmark. Never stacked on a landmark whose festival show is live. ----
      if (this.nextRandomEventMs < 0) {
        this.nextRandomEventMs = simEpochMs + this.sampleRandomEventDelayMs();
      }
      if (this.volleyRemaining > 0) {
        if (simEpochMs >= this.volleyNextMs) {
          const li = this.volleyLandmark;
          if (li >= 0 && !this.showActive[li] && this.isNight(li)) {
            this.trySpawn(li, burstScale);
          }
          this.volleyRemaining--;
          this.volleyNextMs = simEpochMs + 1500 + Math.random() * 1500;
        }
      } else if (simEpochMs >= this.nextRandomEventMs) {
        this.nextRandomEventMs = simEpochMs + this.sampleRandomEventDelayMs();
        this.startRandomEvent(burstScale, simEpochMs);
      }
    }

    // ---- Simulation ----
    let anyAlive = false;
    for (let b = 0; b < MAX_BURSTS; b++) {
      const burst = this.bursts[b];
      if (burst.active) {
        anyAlive = true;
        this.updateBurst(b, burst, dt);
      }
    }
    this.updateParticles(dt);
    this.points.visible = anyAlive;
    this.lines.visible = anyAlive;
    if (anyAlive) {
      this.updateGeometry();
    }
  }

  /** Vertex-buffer index of a particle's streak segment (tail vertex; head is +1). -1 for the flash. */
  private segVertBase(particleIdx: number): number {
    const burst = Math.floor(particleIdx / PER_BURST);
    const within = particleIdx - burst * PER_BURST;
    if (within === 1) return -1; // flash lives in the points pool
    const seg = burst * SEG_PER_BURST + (within === 0 ? 0 : within - 1);
    return seg * 2;
  }

  private setSegColor(particleIdx: number, r: number, g: number, b: number): void {
    const vb = this.segVertBase(particleIdx);
    if (vb < 0) return;
    const c3 = vb * 3;
    this.lineColArr[c3] = r;
    this.lineColArr[c3 + 1] = g;
    this.lineColArr[c3 + 2] = b;
    this.lineColArr[c3 + 3] = r;
    this.lineColArr[c3 + 4] = g;
    this.lineColArr[c3 + 5] = b;
  }

  /**
   * Writes the GPU buffers from simulation state: flash slots into the points pool,
   * every other live particle into its streak segment. The tail trails behind the
   * head along the particle's own velocity, so streaks swing naturally from the
   * radial burst into the downward fall — meteor-like, never a static dot ball.
   */
  private updateGeometry(): void {
    for (let b = 0; b < MAX_BURSTS; b++) {
      const f = b * PER_BURST + 1;
      const f3 = f * 3;
      this.flashPosArr[b * 3] = this.posArr[f3];
      this.flashPosArr[b * 3 + 1] = this.posArr[f3 + 1];
      this.flashPosArr[b * 3 + 2] = this.posArr[f3 + 2];
      this.flashColArr[b * 3] = this.colArr[f3];
      this.flashColArr[b * 3 + 1] = this.colArr[f3 + 1];
      this.flashColArr[b * 3 + 2] = this.colArr[f3 + 2];
      this.flashSizeArr[b] = this.sizeArr[f];
      this.flashAlphaArr[b] = this.alphaArr[f];
    }
    this.flashPosAttr.needsUpdate = true;
    this.flashColAttr.needsUpdate = true;
    this.flashSizeAttr.needsUpdate = true;
    this.flashAlphaAttr.needsUpdate = true;

    for (let i = 0; i < TOTAL_PARTICLES; i++) {
      const vb = this.segVertBase(i);
      if (vb < 0) continue;
      const i3 = i * 3;
      const px = this.posArr[i3];
      const py = this.posArr[i3 + 1];
      const pz = this.posArr[i3 + 2];
      let tx = px;
      let ty = py;
      let tz = pz;
      const kind = this.kindArr[i];
      if (kind === KIND_SPARK) {
        // Tail = where the spark was SPARK_STREAK_TAU ago, plus a whisper of
        // downward drip (gravArr = -up * g, so gravArr * 0.09 = -up * 0.0009 R)
        // so the streak never fully collapses at the top of the arc.
        tx = px - this.velArr[i3] * SPARK_STREAK_TAU + this.gravArr[i3] * 0.09;
        ty = py - this.velArr[i3 + 1] * SPARK_STREAK_TAU + this.gravArr[i3 + 1] * 0.09;
        tz = pz - this.velArr[i3 + 2] * SPARK_STREAK_TAU + this.gravArr[i3 + 2] * 0.09;
      } else if (kind === KIND_ROCKET) {
        const burst = this.bursts[Math.floor(i / PER_BURST)];
        tx = px - this.velArr[i3] * ROCKET_STREAK_TAU - burst.up.x * 0.0012;
        ty = py - this.velArr[i3 + 1] * ROCKET_STREAK_TAU - burst.up.y * 0.0012;
        tz = pz - this.velArr[i3 + 2] * ROCKET_STREAK_TAU - burst.up.z * 0.0012;
      } else if (kind === KIND_TRAIL) {
        const burst = this.bursts[Math.floor(i / PER_BURST)];
        tx = px - burst.up.x * TRAIL_STREAK_LEN;
        ty = py - burst.up.y * TRAIL_STREAK_LEN;
        tz = pz - burst.up.z * TRAIL_STREAK_LEN;
      }
      const v3 = vb * 3;
      this.linePosArr[v3] = tx;
      this.linePosArr[v3 + 1] = ty;
      this.linePosArr[v3 + 2] = tz;
      this.linePosArr[v3 + 3] = px;
      this.linePosArr[v3 + 4] = py;
      this.linePosArr[v3 + 5] = pz;
      this.lineAlphaArr[vb] = 0;
      this.lineAlphaArr[vb + 1] = this.alphaArr[i];
    }
    this.linePosAttr.needsUpdate = true;
    this.lineColAttr.needsUpdate = true;
    this.lineAlphaAttr.needsUpdate = true;
  }

  private isNight(landmarkIdx: number): boolean {
    return this.landmarkDirs[landmarkIdx].dot(this._sunLocal) < NIGHT_DOT;
  }

  private trySpawnRandomNightLandmark(burstScale: number): boolean {
    // Collect night-side landmarks (allocation-free: two passes over a fixed tiny list)
    let count = 0;
    for (let i = 0; i < FIREWORK_LANDMARKS.length; i++) {
      if (this.isNight(i)) count++;
    }
    if (count === 0) return false;
    let pick = Math.floor(Math.random() * count);
    for (let i = 0; i < FIREWORK_LANDMARKS.length; i++) {
      if (!this.isNight(i)) continue;
      if (pick === 0) return this.trySpawn(i, burstScale);
      pick--;
    }
    return false;
  }

  /** Exponential (Poisson) delay to the next serendipitous one-off. */
  private sampleRandomEventDelayMs(): number {
    return Math.max(5000, -Math.log(1 - Math.random()) * RANDOM_EVENT_MEAN_MS);
  }

  /**
   * Fires a one-off at a random landmark that is (a) on the night side and
   * (b) not currently staging its festival show. ~25% of events grow into a
   * small volley: the remaining 1–2 shells are scheduled 1.5–3 s apart.
   */
  private startRandomEvent(burstScale: number, simEpochMs: number): void {
    let count = 0;
    for (let i = 0; i < FIREWORK_LANDMARKS.length; i++) {
      if (!this.showActive[i] && this.isNight(i)) count++;
    }
    if (count === 0) return;
    let pick = Math.floor(Math.random() * count);
    for (let i = 0; i < FIREWORK_LANDMARKS.length; i++) {
      if (this.showActive[i] || !this.isNight(i)) continue;
      if (pick > 0) {
        pick--;
        continue;
      }
      if (this.trySpawn(i, burstScale) && Math.random() < RANDOM_VOLLEY_CHANCE) {
        this.volleyLandmark = i;
        this.volleyRemaining = Math.random() < 0.5 ? 1 : 2; // volley totals 2–3 shells
        this.volleyNextMs = simEpochMs + 1500 + Math.random() * 1500;
      }
      return;
    }
  }

  /** Next palette index for a landmark's show — never repeats the previous shell's colour. */
  private nextPalette(landmarkIdx: number): number {
    let p = Math.floor(Math.random() * PALETTE.length);
    if (p === this.lastPaletteIdx[landmarkIdx]) p = (p + 1) % PALETTE.length;
    this.lastPaletteIdx[landmarkIdx] = p;
    return p;
  }

  private trySpawn(
    landmarkIdx: number,
    burstScale: number,
    paletteIdx = -1,
    fastAscent = false,
  ): boolean {
    let slot = -1;
    for (let b = 0; b < MAX_BURSTS; b++) {
      if (!this.bursts[b].active) {
        slot = b;
        break;
      }
    }
    if (slot < 0) return false;

    const burst = this.bursts[slot];
    burst.active = true;
    burst.phase = 1;
    burst.phaseAge = 0;
    // A show-mode opening shell rises a touch faster than usual, so when
    // several landmarks open at once the fourth opening still finds a freed
    // slot inside the opening window instead of waiting out a full burst.
    burst.rocketDur = fastAscent ? 0.4 + Math.random() * 0.15 : 0.85 + Math.random() * 0.4;
    burst.burstAlt = 1.025 + Math.random() * 0.022; // burst at 0.025–0.047 R altitude
    burst.burstRadius = (0.034 + Math.random() * 0.024) * burstScale; // 0.034–0.058 R shell
    burst.landmarkIdx = landmarkIdx;
    burst.up.copy(this.landmarkDirs[landmarkIdx]);
    const c =
      paletteIdx >= 0
        ? PALETTE[paletteIdx]
        : PALETTE[Math.floor(Math.random() * PALETTE.length)];
    burst.color.setRGB(c[0], c[1], c[2]);
    burst.trailAcc = 0;
    burst.trailCursor = 0;

    // Rocket head particle
    const base = slot * PER_BURST;
    const head = base;
    this.kindArr[head] = KIND_ROCKET;
    this.ageArr[head] = 0;
    this.lifeArr[head] = burst.rocketDur + 0.01;
    this.posArr[head * 3] = burst.up.x * 1.0015;
    this.posArr[head * 3 + 1] = burst.up.y * 1.0015;
    this.posArr[head * 3 + 2] = burst.up.z * 1.0015;
    this.colArr[head * 3] = 1.0;
    this.colArr[head * 3 + 1] = 0.9;
    this.colArr[head * 3 + 2] = 0.7;
    this.setSegColor(head, 1.0, 0.9, 0.7);
    this.baseSizeArr[head] = 0.0062;
    this.baseAlphaArr[head] = 1.0;
    this.sizeArr[head] = this.baseSizeArr[head];
    this.alphaArr[head] = 1.0;
    return true;
  }

  private updateBurst(b: number, burst: BurstSlot, dt: number): void {
    const base = b * PER_BURST;
    burst.phaseAge += dt;

    if (burst.phase === 1) {
      // Rocket ascent: ease-out rise along the local vertical
      const t = Math.min(1, burst.phaseAge / burst.rocketDur);
      const eased = 1 - Math.pow(1 - t, 3);
      const r = 1.0015 + (burst.burstAlt - 1.0015) * eased;
      const head = base;
      this.posArr[head * 3] = burst.up.x * r;
      this.posArr[head * 3 + 1] = burst.up.y * r;
      this.posArr[head * 3 + 2] = burst.up.z * r;
      // Analytic ascent velocity (derivative of the ease-out rise) — drives the
      // rocket's streak direction and length; eases to zero right at detonation.
      const drdt = ((burst.burstAlt - 1.0015) * 3 * Math.pow(1 - t, 2)) / burst.rocketDur;
      this.velArr[head * 3] = burst.up.x * drdt;
      this.velArr[head * 3 + 1] = burst.up.y * drdt;
      this.velArr[head * 3 + 2] = burst.up.z * drdt;
      this.alphaArr[head] = 0.88 + 0.12 * Math.sin(this.elapsed * 46.0);

      // Emit trail particles
      burst.trailAcc += dt;
      while (burst.trailAcc >= 0.028) {
        burst.trailAcc -= 0.028;
        const idx = base + 2 + burst.trailCursor;
        burst.trailCursor = (burst.trailCursor + 1) % TRAIL_PER_BURST;
        this.kindArr[idx] = KIND_TRAIL;
        this.ageArr[idx] = 0;
        this.lifeArr[idx] = 0.5;
        const jitter = 0.0012;
        this.posArr[idx * 3] = burst.up.x * r + (Math.random() - 0.5) * jitter;
        this.posArr[idx * 3 + 1] = burst.up.y * r + (Math.random() - 0.5) * jitter;
        this.posArr[idx * 3 + 2] = burst.up.z * r + (Math.random() - 0.5) * jitter;
        this.velArr[idx * 3] = -burst.up.x * 0.002;
        this.velArr[idx * 3 + 1] = -burst.up.y * 0.002;
        this.velArr[idx * 3 + 2] = -burst.up.z * 0.002;
        this.gravArr[idx * 3] = 0;
        this.gravArr[idx * 3 + 1] = 0;
        this.gravArr[idx * 3 + 2] = 0;
        this.colArr[idx * 3] = 1.0;
        this.colArr[idx * 3 + 1] = 0.82;
        this.colArr[idx * 3 + 2] = 0.55;
        this.setSegColor(idx, 1.0, 0.82, 0.55);
        this.baseSizeArr[idx] = 0.0038;
        this.baseAlphaArr[idx] = 0.75;
      }

      if (t >= 1) {
        this.detonate(b, burst);
      }
    } else if (burst.phase === 2) {
      // Burst ends once every particle is dead: the longest-lived spark dies
      // at 2.2 s (flash 0.22 s, trails long gone), so 2.25 s is a lossless
      // bound — the slot held ~0.35 s of pure dead time per burst before.
      if (burst.phaseAge > 2.25) {
        burst.active = false;
        burst.phase = 0;
      }
    }
  }

  private detonate(b: number, burst: BurstSlot): void {
    const base = b * PER_BURST;
    burst.phase = 2;
    burst.phaseAge = 0;

    const cx = burst.up.x * burst.burstAlt;
    const cy = burst.up.y * burst.burstAlt;
    const cz = burst.up.z * burst.burstAlt;

    // Rocket head dies, flash ignites
    this.kindArr[base] = KIND_DEAD;
    this.alphaArr[base] = 0;
    const flash = base + 1;
    this.kindArr[flash] = KIND_FLASH;
    this.ageArr[flash] = 0;
    this.lifeArr[flash] = 0.22;
    this.posArr[flash * 3] = cx;
    this.posArr[flash * 3 + 1] = cy;
    this.posArr[flash * 3 + 2] = cz;
    this.velArr[flash * 3] = 0;
    this.velArr[flash * 3 + 1] = 0;
    this.velArr[flash * 3 + 2] = 0;
    this.gravArr[flash * 3] = 0;
    this.gravArr[flash * 3 + 1] = 0;
    this.gravArr[flash * 3 + 2] = 0;
    this.colArr[flash * 3] = 1.0;
    this.colArr[flash * 3 + 1] = 0.98;
    this.colArr[flash * 3 + 2] = 0.92;
    this.baseSizeArr[flash] = burst.burstRadius * 0.85;
    this.baseAlphaArr[flash] = 0.9;

    // Sparks: near-uniform shell speeds so the burst reads as a coherent sphere,
    // dragged and gently pulled back toward the surface along the local vertical.
    const vMax = burst.burstRadius / 0.72;
    const g = 0.010; // R/s^2 along -up
    for (let s = 0; s < SPARKS_PER_BURST; s++) {
      const idx = base + 2 + TRAIL_PER_BURST + s;
      // Uniform random direction on the sphere
      const z = Math.random() * 2 - 1;
      const theta = Math.random() * Math.PI * 2;
      const xy = Math.sqrt(Math.max(0, 1 - z * z));
      const dx = xy * Math.cos(theta);
      const dy = xy * Math.sin(theta);
      const speed = vMax * (0.55 + 0.45 * Math.random());
      this.kindArr[idx] = KIND_SPARK;
      this.ageArr[idx] = 0;
      this.lifeArr[idx] = 1.5 + Math.random() * 0.7;
      this.posArr[idx * 3] = cx;
      this.posArr[idx * 3 + 1] = cy;
      this.posArr[idx * 3 + 2] = cz;
      this.velArr[idx * 3] = dx * speed;
      this.velArr[idx * 3 + 1] = dy * speed;
      this.velArr[idx * 3 + 2] = z * speed;
      this.gravArr[idx * 3] = -burst.up.x * g;
      this.gravArr[idx * 3 + 1] = -burst.up.y * g;
      this.gravArr[idx * 3 + 2] = -burst.up.z * g;
      this.colArr[idx * 3] = burst.color.r;
      this.colArr[idx * 3 + 1] = burst.color.g;
      this.colArr[idx * 3 + 2] = burst.color.b;
      this.setSegColor(idx, burst.color.r, burst.color.g, burst.color.b);
      this.baseSizeArr[idx] = 0.0048 + Math.random() * 0.0022;
      this.baseAlphaArr[idx] = 0.95;
    }
  }

  private updateParticles(dt: number): void {
    const dragK = Math.exp(-1.1 * dt);
    for (let i = 0; i < TOTAL_PARTICLES; i++) {
      const kind = this.kindArr[i];
      if (kind === KIND_DEAD || kind === KIND_ROCKET) continue;
      this.ageArr[i] += dt;
      const age = this.ageArr[i];
      const life = this.lifeArr[i];
      if (age >= life) {
        this.kindArr[i] = KIND_DEAD;
        this.alphaArr[i] = 0;
        continue;
      }
      const i3 = i * 3;
      if (kind === KIND_SPARK) {
        this.velArr[i3] = this.velArr[i3] * dragK + this.gravArr[i3] * dt;
        this.velArr[i3 + 1] = this.velArr[i3 + 1] * dragK + this.gravArr[i3 + 1] * dt;
        this.velArr[i3 + 2] = this.velArr[i3 + 2] * dragK + this.gravArr[i3 + 2] * dt;
      }
      this.posArr[i3] += this.velArr[i3] * dt;
      this.posArr[i3 + 1] += this.velArr[i3 + 1] * dt;
      this.posArr[i3 + 2] += this.velArr[i3 + 2] * dt;

      const f = age / life;
      let a: number;
      if (kind === KIND_FLASH) {
        a = this.baseAlphaArr[i] * (1 - f);
        this.sizeArr[i] = this.baseSizeArr[i] * (0.6 + f * 1.1);
      } else if (kind === KIND_TRAIL) {
        a = this.baseAlphaArr[i] * (1 - f);
        this.sizeArr[i] = this.baseSizeArr[i];
      } else {
        // Spark: quick fade-in, long glowing fall, flicker, fade-out in the last 45%
        const fadeIn = Math.min(1, age / 0.05);
        const fadeOut = f < 0.55 ? 1 : 1 - (f - 0.55) / 0.45;
        const flicker = 0.86 + 0.14 * Math.sin(age * 34.0 + i * 1.7);
        a = this.baseAlphaArr[i] * fadeIn * fadeOut * flicker;
        this.sizeArr[i] = this.baseSizeArr[i];
      }
      this.alphaArr[i] = a;
    }
  }

  /**
   * Show-mode openings (embed signal): no rotation, no waiting — every
   * landmark on the night side opens the standard five-minute show the
   * moment it can: when the mode engages, when its rest ends, or when it
   * rotates into the night. Landmarks opening in the same refresh tick are
   * ranked so their first shells spread across ~2 s (SHOW_MODE_OPEN_STAGGER_MS
   * apart) instead of bursting in a single frame. A show whose 300 s run out
   * — or whose landmark rotates onto the day side — closes and rests 15–30 s
   * before its next opening; shells already in flight when a show closes
   * finish on their own, no new ones launch. All shows share the ≤3-burst
   * cap through the common launch loop, served round-robin.
   */
  private refreshShowModeShows(simEpochMs: number): void {
    let openRank = 0;
    for (let i = 0; i < FIREWORK_LANDMARKS.length; i++) {
      if (this.showActive[i]) {
        const done = simEpochMs - this.showStartMs[i] >= SHOW_DURATION_SEC * 1000;
        if (done || !this.isNight(i)) {
          this.showActive[i] = false;
          this.showOpening[i] = false;
          this.showModeRestUntilMs[i] =
            simEpochMs +
            SHOW_MODE_REST_MIN_MS +
            Math.random() * (SHOW_MODE_REST_MAX_MS - SHOW_MODE_REST_MIN_MS);
        }
      } else if (
        this.isNight(i) &&
        (this.showModeRestUntilMs[i] < 0 || simEpochMs >= this.showModeRestUntilMs[i])
      ) {
        this.showActive[i] = true;
        this.showStartMs[i] = simEpochMs;
        this.showOpenDelayMs[i] = openRank * SHOW_MODE_OPEN_STAGGER_MS;
        openRank++;
        this.showOpening[i] = true;
        this.showModeRestUntilMs[i] = -1;
      }
    }
  }

  /**
   * Five-minute-show arming (festival mode): a landmark's show is live while the sim
   * clock sits inside [local midnight, +300 s) of a festival date. The local midnight
   * is recomputed from the landmark's own time zone, so on 1/1 the shows open one by
   * one as the midnight line sweeps around the planet.
   */
  private refreshShows(simEpochMs: number): void {
    const date = new Date(simEpochMs);
    for (let i = 0; i < FIREWORK_LANDMARKS.length; i++) {
      const mid = this.localMidnight(i, date);
      if (!mid) {
        this.showActive[i] = false;
        continue;
      }
      const elapsedSec = (simEpochMs - mid.startMs) / 1000;
      if (elapsedSec < 0 || elapsedSec >= SHOW_DURATION_SEC) {
        this.showActive[i] = false;
        continue;
      }
      if (this.festivalDateKey[i] !== mid.startMs) {
        this.festivalDateKey[i] = mid.startMs;
        this.festivalDateVal[i] = this.isFestivalDate(i, mid.month, mid.day, mid.startMs);
      }
      this.showActive[i] = this.festivalDateVal[i];
      if (this.showActive[i]) this.showStartMs[i] = mid.startMs;
    }
  }

  private tzParts(
    landmarkIdx: number,
    date: Date,
  ): { year: number; month: number; day: number; hour: number; minute: number } | null {
    const fmt = this.tzFormatters[landmarkIdx];
    if (!fmt) return null;
    try {
      let year = 0;
      let month = 0;
      let day = 0;
      let hour = 0;
      let minute = 0;
      for (const p of fmt.formatToParts(date)) {
        if (p.type === 'year') year = parseInt(p.value, 10);
        else if (p.type === 'month') month = parseInt(p.value, 10);
        else if (p.type === 'day') day = parseInt(p.value, 10);
        else if (p.type === 'hour') hour = parseInt(p.value, 10) % 24;
        else if (p.type === 'minute') minute = parseInt(p.value, 10);
      }
      if (!year || !month || !day) return null;
      return { year, month, day, hour, minute };
    } catch {
      return null;
    }
  }

  /**
   * Epoch ms of the local midnight that opened the landmark's current local date,
   * plus that date's month/day. The zone's UTC offset is derived from Intl parts
   * (reinterpret the local wall time as UTC) and refined once at midnight itself,
   * so DST edges stay correct.
   */
  private localMidnight(
    landmarkIdx: number,
    date: Date,
  ): { startMs: number; month: number; day: number } | null {
    const p = this.tzParts(landmarkIdx, date);
    if (!p) return null;
    const offsetAt = (d: Date): number | null => {
      const q = this.tzParts(landmarkIdx, d);
      if (!q) return null;
      return (
        Date.UTC(q.year, q.month - 1, q.day, q.hour, q.minute) -
        Math.floor(d.getTime() / 60000) * 60000
      );
    };
    const off1 = offsetAt(date);
    if (off1 === null) return null;
    const dayStartUtc = Date.UTC(p.year, p.month - 1, p.day);
    let startMs = dayStartUtc - off1;
    const off2 = offsetAt(new Date(startMs));
    if (off2 !== null && off2 !== off1) startMs = dayStartUtc - off2;
    return { startMs, month: p.month, day: p.day };
  }

  /**
   * Is the local date opened by `startMs` a festival date for this landmark?
   * Lunar entries (Taipei) are judged on the date the midnight OPENS: the show
   * that opens lunar 1/1 is the midnight that crosses from Lunar New Year's Eve
   * into the New Year — not the 00:00 that opens New Year's Eve day itself.
   * Taipei then keeps celebrating across the New Year stretch: lunar 1/1–1/4
   * each open a show, and lunar 1/15's 00:00 opens the Lantern Festival show.
   * Lunar dates come from Intl's Chinese calendar with an astronomical
   * correction (see lunarParts); no hand-maintained lunar tables.
   */
  private isFestivalDate(
    landmarkIdx: number,
    month: number,
    day: number,
    startMs: number,
  ): boolean {
    const lm = FIREWORK_LANDMARKS[landmarkIdx];
    for (const f of FIXED_FESTIVALS) {
      if (f.landmarkId !== 'all' && f.landmarkId !== lm.id) continue;
      if (f.month === month && f.day === day) return true;
    }
    // Tokyo: Sumida River Fireworks Festival — the last Saturday of July, computed
    // per year (never a hard-coded date).
    if (lm.id === 'tokyo' && month === 7) {
      const parts = this.tzParts(landmarkIdx, new Date(startMs + 3600000));
      if (parts && day === lastSaturdayOfJuly(parts.year)) return true;
    }
    if (lm.id === 'taipei' && this.lunarFormatter) {
      try {
        // One hour past the opening midnight is safely inside the same local
        // (and lunar) date on every day of the year.
        const lunar = this.lunarParts(new Date(startMs + 3600000));
        if (
          lunar &&
          lunar.month === 1 &&
          ((lunar.day >= 1 && lunar.day <= 4) || lunar.day === 15)
        ) {
          return true;
        }
      } catch {
        /* lunar calendar unavailable — fixed table still applies */
      }
    }
    return false;
  }

  /**
   * Lunar (month, day) of an instant in Asia/Taipei. Intl's Chinese calendar
   * is the primary source, but its simplified astronomy can put a new moon on
   * the wrong local day when the true conjunction falls in the last minutes
   * before local midnight — the 2027 New Year conjunction is such a case
   * (Feb 6, ~23:56 +08): ICU calls Feb 6 臘月三十 and Feb 7 正月初一, while
   * the official calendar — and the annular eclipse that day — put 初一 on
   * Feb 6. The day-of-month is therefore re-derived from the Meeus
   * conjunction above; the month number still comes from Intl, sampled one
   * day into the corrected month. Any failure falls back to the raw Intl
   * verdict.
   */
  private lunarParts(date: Date): { month: number; day: number } | null {
    if (!this.lunarFormatter) return null;
    let month = 0;
    let day = 0;
    for (const p of this.lunarFormatter.formatToParts(date)) {
      if (p.type === 'month') month = parseInt(p.value.replace(/[^0-9]/g, ''), 10);
      else if (p.type === 'day') day = parseInt(p.value.replace(/[^0-9]/g, ''), 10);
    }
    if (!month || !day) return null;
    try {
      const tp = this.tzParts(0, date); // landmark 0 is Taipei
      if (tp) {
        const dayCount = Math.floor(Date.UTC(tp.year, tp.month - 1, tp.day) / 86400000);
        const start = lunarMonthStartDay(dayCount);
        if (start !== null) {
          const dom = dayCount - start + 1;
          const probe = new Date((start + 1) * 86400000 + 4 * 3600000); // (start+1) at 12:00 +08
          let m2 = 0;
          for (const p of this.lunarFormatter.formatToParts(probe)) {
            if (p.type === 'month') m2 = parseInt(p.value.replace(/[^0-9]/g, ''), 10);
          }
          if (m2 && dom >= 1 && dom <= 30) return { month: m2, day: dom };
        }
      }
    } catch {
      /* astronomical correction unavailable — raw Intl verdict stands */
    }
    return { month, day };
  }

  public dispose(): void {
    this.points.geometry.dispose();
    this.material.dispose();
    this.lines.geometry.dispose();
    this.lineMaterial.dispose();
    this.marker.geometry.dispose();
    this.markerMat.dispose();
  }
}
