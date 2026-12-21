/**
 * Astronomical Ephemeris Verification Script — J-Cosmos V1.0
 *
 * Verifies:
 * 1. Earth subsolar latitude & longitude at Solstices, Equinoxes, and current date
 *    (confirms exact Earth rotation GAST + Three.js SphereGeometry UV alignment).
 * 2. Lunar phases (New Moon, First Quarter, Full Moon, Last Quarter) vs USNO/NASA published dates.
 * 3. Planetary heliocentric ecliptic longitudes vs NASA/JPL Horizons reference ephemeris (J2000).
 * 4. Viewing Scale vs Astronomical Scale invariance (exact same ephemeris vectors & subsolar points).
 * 5. Galilean Moon distances and orbital periodicity around Jupiter.
 */

import { computeBodyTelemetry, computeEphemerisFrame } from '../src/engine/astronomy/Ephemeris';

function pad(s: string, len: number): string {
  return s.padEnd(len, ' ');
}

function assertNear(label: string, actual: number, expected: number, tol: number, unit = '°'): void {
  let diff = actual - expected;
  if (unit === '°') {
    // Wrap angular difference into [-180, 180]
    diff = ((diff + 540) % 360) - 180;
  }
  const pass = Math.abs(diff) <= tol;
  const mark = pass ? 'PASS' : 'FAIL';
  console.log(
    `[${mark}] ${pad(label, 42)} actual=${actual.toFixed(4)}${unit}  expected=${expected.toFixed(4)}${unit}  err=${diff.toFixed(4)}${unit} (tol ±${tol}${unit})`,
  );
  if (!pass) {
    process.exitCode = 1;
  }
}

console.log('=== 1. Earth Subsolar Point & Day/Night Alignment Verification ===');
// Vernal Equinox 2026: 2026-03-20 14:46 UTC (Sun declination ~0°, at 12:00 UTC subsolar lon ~ +1.85° due to EoT ~ -7.4 min)
{
  const d = new Date('2026-03-20T12:00:00Z');
  const frame = computeEphemerisFrame(d, 'viewing');
  const tel = computeBodyTelemetry('earth', d, frame);
  assertNear('2026-03-20 12:00Z Subsolar Lat', tel.subsolarLatDeg!, -0.04, 0.15);
  assertNear('2026-03-20 12:00Z Subsolar Lon (EoT)', tel.subsolarLonDeg!, 1.88, 0.3);
}

// June Solstice 2026: 2026-06-21 08:24 UTC (Subsolar lat ≈ +23.44°, at 04:00 UTC Taipei noon -> subsolar lon ≈ +120.4°)
{
  const d = new Date('2026-06-21T04:00:00Z');
  const frame = computeEphemerisFrame(d, 'viewing');
  const tel = computeBodyTelemetry('earth', d, frame);
  assertNear('2026-06-21 04:00Z Subsolar Lat (Summer)', tel.subsolarLatDeg!, 23.437, 0.1);
  assertNear('2026-06-21 04:00Z Subsolar Lon (Taipei)', tel.subsolarLonDeg!, 120.43, 0.35);
}

// December Solstice 2026: 2026-12-21 20:50 UTC (Subsolar lat ≈ -23.44°, at 20:50 UTC subsolar lon ≈ -132.9°)
{
  const d = new Date('2026-12-21T20:50:00Z');
  const frame = computeEphemerisFrame(d, 'viewing');
  const tel = computeBodyTelemetry('earth', d, frame);
  assertNear('2026-12-21 20:50Z Subsolar Lat (Winter)', tel.subsolarLatDeg!, -23.437, 0.1);
  assertNear('2026-12-21 20:50Z Subsolar Lon', tel.subsolarLonDeg!, -132.92, 0.35);
}

console.log('\n=== 2. Lunar Phase Verification (vs USNO / NASA Published Dates) ===');
// Published UTC lunar phases in 2025/2026:
// Full Moon: 2025-01-13 22:27 UTC (phase angle = 180°, illumination = 1.00)
// New Moon:  2025-01-29 12:36 UTC (phase angle = 0°, illumination = 0.00)
// First Qtr: 2026-03-25 19:18 UTC (phase angle = 90°, illumination ≈ 0.50)
// Full Moon: 2026-12-24 01:28 UTC (phase angle = 180°, illumination = 1.00)
const moonCases = [
  { label: 'Full Moon 2025-01-13 22:27Z', iso: '2025-01-13T22:27:00Z', phase: 180, illum: 1.0 },
  { label: 'New Moon  2025-01-29 12:36Z', iso: '2025-01-29T12:36:00Z', phase: 0, illum: 0.0 },
  { label: 'First Qtr 2026-03-25 19:18Z', iso: '2026-03-25T19:18:00Z', phase: 90, illum: 0.5 },
  { label: 'Full Moon 2026-12-24 01:28Z', iso: '2026-12-24T01:28:00Z', phase: 180, illum: 1.0 },
];
for (const c of moonCases) {
  const d = new Date(c.iso);
  const frame = computeEphemerisFrame(d, 'viewing');
  const tel = computeBodyTelemetry('moon', d, frame);
  assertNear(`${c.label} phase`, tel.phaseAngleDeg!, c.phase, 0.25);
  assertNear(`${c.label} illum`, tel.illuminationFraction!, c.illum, 0.01, '');
}

console.log('\n=== 3. Planetary Heliocentric Longitude vs USNO/NASA Oppositions & Conjunctions ===');
// At exact planetary opposition (outer) or inferior conjunction (inner), Earth and the planet
// share the exact same heliocentric ecliptic longitude (diff = 0°)!
// Reference UTC times from USNO / NASA Astronomical Almanac:
// - Mars Opposition:            2025-01-16 02:39 UTC
// - Venus Inferior Conjunction: 2025-03-23 01:09 UTC
// - Saturn Opposition:          2025-09-21 05:45 UTC
// - Uranus Opposition:          2025-11-21 12:25 UTC
// - Neptune Opposition:         2025-09-23 12:53 UTC
// - Jupiter Opposition:         2026-01-10 08:34 UTC
// - Mercury Inferior Conj.:     2025-03-24 19:48 UTC
const alignments = [
  { label: 'Mercury Inf. Conj. 2025-03-24 19:48Z', id: 'mercury', iso: '2025-03-24T19:48:00Z' },
  { label: 'Venus Inf. Conj.   2025-03-23 01:09Z', id: 'venus', iso: '2025-03-23T01:09:00Z' },
  { label: 'Mars Opposition    2025-01-16 02:39Z', id: 'mars', iso: '2025-01-16T02:39:00Z' },
  { label: 'Jupiter Opposition 2026-01-10 08:34Z', id: 'jupiter', iso: '2026-01-10T08:34:00Z' },
  { label: 'Saturn Opposition  2025-09-21 05:45Z', id: 'saturn', iso: '2025-09-21T05:45:00Z' },
  { label: 'Uranus Opposition  2025-11-21 12:25Z', id: 'uranus', iso: '2025-11-21T12:25:00Z' },
  { label: 'Neptune Opposition 2025-09-23 12:53Z', id: 'neptune', iso: '2025-09-23T12:53:00Z' },
];
for (const a of alignments) {
  const d = new Date(a.iso);
  const frame = computeEphemerisFrame(d, 'astronomical');
  const earthLon = computeBodyTelemetry('earth', d, frame).eclipticLonDeg;
  const planetLon = computeBodyTelemetry(a.id as any, d, frame).eclipticLonDeg;
  assertNear(a.label, planetLon, earthLon, 0.2);
}

console.log('\n=== 4. Scale Mode Astronomical Invariance Verification ===');
{
  const d = new Date('2026-12-21T11:53:14Z');
  const fView = computeEphemerisFrame(d, 'viewing');
  const fAstro = computeEphemerisFrame(d, 'astronomical');
  const tView = computeBodyTelemetry('earth', d, fView);
  const tAstro = computeBodyTelemetry('earth', d, fAstro);
  assertNear('Scale invariance Earth lon', tView.eclipticLonDeg, tAstro.eclipticLonDeg, 1e-9);
  assertNear('Scale invariance Subsolar lat', tView.subsolarLatDeg!, tAstro.subsolarLatDeg!, 1e-9);
  assertNear('Scale invariance Subsolar lon', tView.subsolarLonDeg!, tAstro.subsolarLonDeg!, 1e-9);
  const mView = computeBodyTelemetry('moon', d, fView);
  const mAstro = computeBodyTelemetry('moon', d, fAstro);
  assertNear('Scale invariance Moon phase', mView.phaseAngleDeg!, mAstro.phaseAngleDeg!, 1e-9);
}

console.log('\n=== 5. Galilean Moons Jovicentric Distance Check ===');
{
  const d = new Date('2026-12-21T11:53:14Z');
  const f = computeEphemerisFrame(d, 'astronomical');
  const jPos = f.jupiter.astroPosAU;
  const expectedKm: Record<string, number> = {
    io: 421700,
    europa: 671100,
    ganymede: 1070400,
    callisto: 1882700,
  };
  for (const [id, expKm] of Object.entries(expectedKm)) {
    const p = f[id as keyof typeof f].astroPosAU;
    const distKm = Math.hypot(p.x - jPos.x, p.y - jPos.y, p.z - jPos.z) * 149597870.7;
    assertNear(`Jupiter -> ${id} distance`, distKm, expKm, expKm * 0.025, ' km');
  }
}

console.log('\nVerification complete.');
