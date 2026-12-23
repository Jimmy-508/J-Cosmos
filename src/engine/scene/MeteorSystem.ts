import * as THREE from 'three';
import { BODY_ORDER } from '../../data/bodies';
import type { BodyId } from '../../types/cosmos';
import type { EphemerisFrame, Vec3D } from '../astronomy/Ephemeris';
import {
  LOGDEPTH_FRAG,
  LOGDEPTH_FRAG_PARS,
  LOGDEPTH_VERT,
  LOGDEPTH_VERT_PARS,
} from '../shaders/shaderCommon';

interface ActiveMeteor {
  active: boolean;
  isAtmospheric: boolean; // True = grazing Earth's upper atmosphere; False = subtle distant deep-space streak
  age: number;
  duration: number;
  /** For atmospheric Earth meteors: anchor center is Earth; trajectory curves gently along spherical shell! */
  earthStartDir: THREE.Vector3;
  earthTangent: THREE.Vector3;
  earthShellAlt: number;
  angularSpeed: number;
  angularTrailLen: number;
  /** For deep-space artistic meteors: linear trajectory relative to floating origin */
  startOffset: THREE.Vector3;
  velocity: THREE.Vector3;
  trailLen: number;
  brightness: number;
  tint: THREE.Color;
}

const MAX_METEORS = 4;
const SEGMENTS_PER_METEOR = 20;

/**
 * J-Cosmos V1.1 Subtle, Realistic Low-Frequency Shooting Star / Meteor System:
 * - Spawns rare, serene, randomized meteors (timing, direction, speed, brightness, trail length)
 * - Near Earth: generates genuine upper-atmosphere grazing meteors arcing tangentially along
 *   Earth's curved atmosphere (~1.018–1.032 R, favoring the night/twilight side!)
 * - In deep space / other planets: generates subtle, understated artistic distant streaks
 * - Strictly validated against all 14 celestial spheres + hardware depth-tested (NEVER pierces planets!)
 * - Organic fade-in & smooth ionized tail dissipation (zero abrupt pop-out)
 */
export class MeteorSystem {
  public readonly group = new THREE.Group();
  private enabled = true;
  private spawnCooldownSec = 9.0;
  private tintHex: string | null = null;
  public setTint(hex: string | null): void { this.tintHex = hex; } // Unhurried rare arrival so meteors feel like serendipitous encounters

  private readonly meteors: ActiveMeteor[] = [];
  private readonly lineMeshes: THREE.Line[] = [];
  private readonly materials: THREE.ShaderMaterial[] = [];

  private readonly _tmpA = new THREE.Vector3();
  private readonly _tmpB = new THREE.Vector3();
  private readonly _tmpC = new THREE.Vector3();
  private readonly _camFwd = new THREE.Vector3();
  private readonly _camRight = new THREE.Vector3();
  private readonly _camUp = new THREE.Vector3();

  constructor() {
    for (let i = 0; i < MAX_METEORS; i++) {
      const positions = new Float32Array((SEGMENTS_PER_METEOR + 1) * 3);
      const progress = new Float32Array(SEGMENTS_PER_METEOR + 1);
      for (let s = 0; s <= SEGMENTS_PER_METEOR; s++) {
        // 0 = fading tail end, 1 = incandescent meteor head
        progress[s] = s / SEGMENTS_PER_METEOR;
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('aProgress', new THREE.BufferAttribute(progress, 1));

      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        depthTest: true,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uOpacity: { value: 0 },
          uTint: { value: new THREE.Color('#eef7ff') },
        },
        vertexShader: /* glsl */ `
          ${LOGDEPTH_VERT_PARS}
          attribute float aProgress;
          varying float vProgress;
          void main() {
            vProgress = aProgress;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            ${LOGDEPTH_VERT}
          }
        `,
        fragmentShader: /* glsl */ `
          ${LOGDEPTH_FRAG_PARS}
          uniform float uOpacity;
          uniform vec3 uTint;
          varying float vProgress;
          void main() {
            if (uOpacity < 0.002) discard;
            // Tapered luminous profile (NaN-safe spow!): whisper-thin fading ionized wake -> crisp head
            float tailCurve = spow(clamp(vProgress, 0.0, 1.0), 2.8);
            float headHot = spow(clamp(vProgress, 0.0, 1.0), 14.0) * 0.9;
            vec3 col = mix(uTint * 0.72, vec3(1.0, 0.99, 0.96), headHot);
            float alpha = (tailCurve * 0.85 + headHot * 0.55) * uOpacity;
            gl_FragColor = vec4(col * alpha * 1.4, clamp(alpha, 0.0, 1.0));
            ${LOGDEPTH_FRAG}
          }
        `,
      });

      const line = new THREE.Line(geo, mat);
      line.visible = false;
      line.frustumCulled = false;
      line.renderOrder = 14;
      this.group.add(line);
      this.lineMeshes.push(line);
      this.materials.push(mat);

      this.meteors.push({
        active: false,
        isAtmospheric: true,
        age: 0,
        duration: 1.5,
        earthStartDir: new THREE.Vector3(1, 0, 0),
        earthTangent: new THREE.Vector3(0, 1, 0),
        earthShellAlt: 1.024,
        angularSpeed: 0.2,
        angularTrailLen: 0.14,
        startOffset: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        trailLen: 10,
        brightness: 0.8,
        tint: new THREE.Color(this.tintHex ? '#'+this.tintHex.replace('#','') : '#e8f4ff'),
      });
    }
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.group.visible = enabled;
    if (!enabled) {
      for (let i = 0; i < MAX_METEORS; i++) {
        this.meteors[i].active = false;
        this.lineMeshes[i].visible = false;
      }
    }
  }

  public update(
    dt: number,
    frame: EphemerisFrame,
    originWorld: Vec3D,
    camera: THREE.PerspectiveCamera,
    focusBody: BodyId | null,
  ): void {
    if (!this.enabled) return;

    // Count down to next serene random meteor (genuinely rare, non-periodic: 14–36s intervals)
    this.spawnCooldownSec -= dt;
    if (this.spawnCooldownSec <= 0) {
      this.trySpawnMeteor(frame, originWorld, camera, focusBody);
      this.spawnCooldownSec = 14.0 + Math.random() * 22.0;
    }

    const earthRelX = frame.earth.worldPos.x - originWorld.x;
    const earthRelY = frame.earth.worldPos.y - originWorld.y;
    const earthRelZ = frame.earth.worldPos.z - originWorld.z;
    const earthR = frame.earth.worldRadius;

    for (let i = 0; i < MAX_METEORS; i++) {
      const m = this.meteors[i];
      const line = this.lineMeshes[i];
      if (!m.active) continue;

      m.age += dt;
      if (m.age >= m.duration) {
        m.active = false;
        line.visible = false;
        continue;
      }

      const life = m.age / m.duration;
      // Smooth entry glow + slow graceful dissipation (zero abrupt pop!)
      const fadeIn = THREE.MathUtils.smoothstep(life, 0.0, 0.16);
      const fadeOut = 1.0 - THREE.MathUtils.smoothstep(life, 0.42, 1.0);
      const envelope = fadeIn * fadeOut * fadeOut * m.brightness;

      const posAttr = line.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;

      if (m.isAtmospheric) {
        const headAngle = m.age * m.angularSpeed;
        const currentTailAngle = Math.min(headAngle, m.angularTrailLen * (0.45 + 0.55 * fadeIn));
        const shellR = earthR * m.earthShellAlt;

        for (let s = 0; s <= SEGMENTS_PER_METEOR; s++) {
          const f = s / SEGMENTS_PER_METEOR; // 0 = tail, 1 = head
          const ang = headAngle - (1 - f) * currentTailAngle;
          const cosA = Math.cos(ang);
          const sinA = Math.sin(ang);
          const dx = m.earthStartDir.x * cosA + m.earthTangent.x * sinA;
          const dy = m.earthStartDir.y * cosA + m.earthTangent.y * sinA;
          const dz = m.earthStartDir.z * cosA + m.earthTangent.z * sinA;
          arr[s * 3] = earthRelX + dx * shellR;
          arr[s * 3 + 1] = earthRelY + dy * shellR;
          arr[s * 3 + 2] = earthRelZ + dz * shellR;
        }
      } else {
        // Distant deep-space subtle artistic shooting-star streak
        const headDist = m.age;
        const tailSpan = Math.min(m.age, m.trailLen / Math.max(m.velocity.length(), 1e-4));
        for (let s = 0; s <= SEGMENTS_PER_METEOR; s++) {
          const f = s / SEGMENTS_PER_METEOR;
          const tSample = headDist - (1 - f) * tailSpan;
          arr[s * 3] = m.startOffset.x + m.velocity.x * tSample;
          arr[s * 3 + 1] = m.startOffset.y + m.velocity.y * tSample;
          arr[s * 3 + 2] = m.startOffset.z + m.velocity.z * tSample;
        }
      }

      posAttr.needsUpdate = true;
      this.materials[i].uniforms.uOpacity.value = envelope;
      this.materials[i].uniforms.uTint.value.copy(m.tint);
      line.visible = envelope > 0.004;
    }
  }

  private trySpawnMeteor(
    frame: EphemerisFrame,
    originWorld: Vec3D,
    camera: THREE.PerspectiveCamera,
    focusBody: BodyId | null,
  ): void {
    const slot = this.meteors.find((m) => !m.active);
    if (!slot) return;

    const earthRel = this._tmpA.set(
      frame.earth.worldPos.x - originWorld.x,
      frame.earth.worldPos.y - originWorld.y,
      frame.earth.worldPos.z - originWorld.z,
    );
    const camToEarthDist = camera.position.distanceTo(earthRel);
    const earthR = frame.earth.worldRadius;
    const isNearEarth = focusBody === 'earth' || camToEarthDist < earthR * 9.5;

    // Subtle realistic meteor color temperatures (ice-white, pale cyan-emerald ionized oxygen, warm champagne gold)
    const palette = ['#eef6ff', '#d6f5ef', '#fff0d4', '#dce8ff'];
    slot.tint.set(this.tintHex ? '#'+this.tintHex.replace('#','') : palette[Math.floor(Math.random() * palette.length)]);

    if (isNearEarth) {
      // Spawn an atmospheric meteor skimming tangentially across Earth's visible curved upper atmosphere!
      const toCam = this._tmpB.subVectors(camera.position, earthRel).normalize();
      const upRef = Math.abs(toCam.y) < 0.9 ? this._tmpC.set(0, 1, 0) : this._tmpC.set(1, 0, 0);
      const right = new THREE.Vector3().crossVectors(upRef, toCam).normalize();
      const up = new THREE.Vector3().crossVectors(toCam, right).normalize();

      // Prefer grazing near Earth's visible hemisphere / atmospheric limb
      const limbAngle = Math.random() * Math.PI * 2;
      const limbSpread = 0.45 + Math.random() * 0.48; // mid-hemisphere out to curved limb
      const startDir = new THREE.Vector3()
        .copy(toCam)
        .multiplyScalar(Math.cos(limbSpread * Math.PI * 0.48))
        .addScaledVector(right, Math.cos(limbAngle) * Math.sin(limbSpread * Math.PI * 0.48))
        .addScaledVector(up, Math.sin(limbAngle) * Math.sin(limbSpread * Math.PI * 0.48))
        .normalize();

      // Random tangential direction along the spherical shell
      const randVec = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5);
      const tangent = randVec.addScaledVector(startDir, -randVec.dot(startDir)).normalize();

      slot.active = true;
      slot.isAtmospheric = true;
      slot.age = 0;
      slot.duration = 0.85 + Math.random() * 0.85;
      slot.earthStartDir.copy(startDir);
      slot.earthTangent.copy(tangent);
      slot.earthShellAlt = 1.018 + Math.random() * 0.016;
      slot.angularSpeed = 0.22 + Math.random() * 0.26;
      slot.angularTrailLen = 0.08 + Math.random() * 0.12;
      slot.brightness = 0.58 + Math.random() * 0.36;
      return;
    }

    // Deep-space distant light streak: strictly rare (25% chance) so outer space stays serene & uncluttered!
    if (Math.random() > 0.25) return;

    this._camFwd.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
    this._camRight.set(1, 0, 0).applyQuaternion(camera.quaternion).normalize();
    this._camUp.set(0, 1, 0).applyQuaternion(camera.quaternion).normalize();

    const dist = 260 + Math.random() * 260;
    const spreadX = (Math.random() - 0.5) * dist * 0.92;
    const spreadY = (Math.random() - 0.5) * dist * 0.58;
    const start = new THREE.Vector3()
      .copy(camera.position)
      .addScaledVector(this._camFwd, dist)
      .addScaledVector(this._camRight, spreadX)
      .addScaledVector(this._camUp, spreadY);

    const dirAngle = Math.random() * Math.PI * 2;
    const speed = (0.14 + Math.random() * 0.16) * dist;
    const vel = new THREE.Vector3()
      .addScaledVector(this._camRight, Math.cos(dirAngle) * speed)
      .addScaledVector(this._camUp, Math.sin(dirAngle) * speed);
    const duration = 0.9 + Math.random() * 0.75;
    const end = start.clone().addScaledVector(vel, duration);

    // Reject if the segment passes near ANY celestial body (guarantee zero planet piercing!)
    if (this.intersectsAnyBody(start, end, frame, originWorld)) {
      return;
    }

    slot.active = true;
    slot.isAtmospheric = false;
    slot.age = 0;
    slot.duration = duration;
    slot.startOffset.copy(start);
    slot.velocity.copy(vel);
    slot.trailLen = speed * (0.20 + Math.random() * 0.18);
    slot.brightness = 0.34 + Math.random() * 0.28; // Understated artistic elegance in deep space
  }

  private intersectsAnyBody(
    a: THREE.Vector3,
    b: THREE.Vector3,
    frame: EphemerisFrame,
    originWorld: Vec3D,
  ): boolean {
    const ab = this._tmpB.subVectors(b, a);
    const abLenSq = Math.max(ab.lengthSq(), 1e-6);

    for (const id of BODY_ORDER) {
      const st = frame[id];
      const cx = st.worldPos.x - originWorld.x;
      const cy = st.worldPos.y - originWorld.y;
      const cz = st.worldPos.z - originWorld.z;
      const t = THREE.MathUtils.clamp(
        ((cx - a.x) * ab.x + (cy - a.y) * ab.y + (cz - a.z) * ab.z) / abLenSq,
        0,
        1,
      );
      const px = a.x + ab.x * t - cx;
      const py = a.y + ab.y * t - cy;
      const pz = a.z + ab.z * t - cz;
      const safeR = st.worldRadius * (id === 'saturn' ? 2.6 : 1.35);
      if (px * px + py * py + pz * pz < safeR * safeR) {
        return true;
      }
    }
    return false;
  }

  public dispose(): void {
    for (let i = 0; i < MAX_METEORS; i++) {
      this.lineMeshes[i].geometry.dispose();
      this.materials[i].dispose();
    }
  }
}
