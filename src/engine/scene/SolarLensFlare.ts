import * as THREE from 'three';

/**
 * J-Cosmos V1.5 Cinema-Grade Optical Lens Flare System:
 * - Light-source origin is driven strictly by the LUMINANCE-WEIGHTED VISIBLE SOLAR CRESCENT
 *   computed in SolarSystem.computeSunOcclusionState() — NEVER the occluded Sun center!
 * - Strictly 0.0 when Sun is fully occluded (`visibility <= 0.002`): zero false glow on foreground planets!
 * - Organic, non-mechanical cinema optics:
 *   * Soft multi-scale atmospheric veiling glare & natural inverse-power falloff
 *   * Subtle irregular optical micro-rays (zero rigid 6-point/12-point geometric star filters!)
 *   * Delicate horizontal anamorphic streak with subtle R/G/B optical chromatic dispersion
 *   * 3 restrained, viewing-angle-reactive glass lens reflections along the true optical axis
 *   * Zero GPU cost when occluded or offscreen (`quad.visible = false`)
 */
export class SolarLensFlare {
  public readonly overlayScene = new THREE.Scene();
  public readonly overlayCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  private readonly material: THREE.ShaderMaterial;
  private readonly quad: THREE.Mesh;
  private readonly projVec = new THREE.Vector3();
  private smoothedIntensity = 0;
  private smoothedUv = new THREE.Vector2(0.5, 0.5);
  private uvInitialized = false;

  constructor() {
    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uSunUv: { value: new THREE.Vector2(0.5, 0.5) },
        uAspect: { value: 16 / 9 },
        uVisibility: { value: 0 },
        uIntensity: { value: 0 },
        uFirstLight: { value: 0 },
        uCrescent: { value: 0 },
        uTime: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec2 uSunUv;
        uniform float uAspect;
        uniform float uVisibility;
        uniform float uIntensity;
        uniform float uFirstLight;
        uniform float uCrescent;
        uniform float uTime;

        varying vec2 vUv;

        // Soft feathered cinema glass reflection (non-garish, natural falloff)
        float cinemaGhost(vec2 uv, vec2 center, float radius, float aspect, float ringWeight) {
          vec2 d = (uv - center) * vec2(aspect, 1.0);
          float r = length(d) / max(radius, 1e-4);
          if (r > 1.45) return 0.0;
          float softDisc = exp(-r * r * 2.6) * 0.48;
          float ring = exp(-pow((r - 0.84) / 0.17, 2.0)) * ringWeight;
          return softDisc + ring;
        }

        // Organic, irregular micro-diffraction angular envelope (NO rigid symmetric cross/star!)
        float organicRays(float angle, float t) {
          float a1 = sin(angle * 5.0 + 0.42 + t * 0.18);
          float a2 = sin(angle * 7.0 - 1.15 - t * 0.13);
          float a3 = sin(angle * 11.0 + 2.08 + t * 0.09);
          float a4 = sin(angle * 17.0 - 0.65);
          float combined = 0.42 * a1 + 0.30 * a2 + 0.18 * a3 + 0.10 * a4;
          float positive = max(0.0, combined * 0.55 + 0.45);
          return positive * positive * positive;
        }

        void main() {
          if (uIntensity <= 0.001 || uVisibility <= 0.002) discard;

          vec2 aspectScale = vec2(uAspect, 1.0);
          vec2 delta = (vUv - uSunUv) * aspectScale;
          float dist = length(delta);
          float angle = atan(delta.y, delta.x);

          // True optical axis vector (from visible Sun centroid through lens center)
          vec2 fromCenter = (uSunUv - vec2(0.5)) * aspectScale;
          float axisAngle = atan(fromCenter.y, fromCenter.x);
          float offAxis = clamp(length(fromCenter), 0.0, 1.25);

          // Scale flare organically with visible fraction: tight pinpoint diamond-ring on First Light,
          // opening smoothly into a natural soft halo as the full solar disk clears the horizon.
          float visSpread = 0.62 + 0.44 * sqrt(clamp(uVisibility, 0.0, 1.0));
          float sizeK = visSpread * (1.0 + uFirstLight * 0.22);

          // 1. Soft Diamond-Ring Core & Multi-Scale Atmospheric Veiling Glare
          //    Natural inverse-power decay (never a hard circular ring!)
          float invCore = 1.0 / (1.0 + pow(dist * (26.0 / sizeK), 2.15));
          float corePinpoint = exp(-dist * (30.0 / sizeK)) * (0.48 + uFirstLight * 0.96 + uCrescent * 0.30);
          float innerHalo = invCore * (0.28 + uFirstLight * 0.34);
          float softVeil = exp(-dist * (5.2 / sizeK)) * (0.19 + uFirstLight * 0.24)
                         + exp(-dist * (1.9 / sizeK)) * (0.042 + uFirstLight * 0.055);

          // 2. Subtle Organic Optical Rays (softly feathered, irregular lengths, rotates with lens angle)
          float rayEnv = organicRays(angle - axisAngle * 0.35, uTime);
          float rayFalloff = exp(-dist * (7.2 / sizeK)) * smoothstep(0.006, 0.032, dist);
          float organicGlint = rayEnv * rayFalloff * (0.16 + uFirstLight * 0.44);

          // 3. Delicate Anamorphic Horizontal Streak with subtle optical chromatic dispersion (R/G/B offset!)
          float sY = abs(delta.y);
          float sX = abs(delta.x);
          float disp = 0.0045 * (0.6 + offAxis * 0.55);
          float streakR = exp(-sY * (140.0 / sizeK)) * exp(-abs(delta.x - disp) * (2.05 / sizeK));
          float streakG = exp(-sY * (155.0 / sizeK)) * exp(-sX * (2.15 / sizeK));
          float streakB = exp(-sY * (135.0 / sizeK)) * exp(-abs(delta.x + disp) * (2.25 / sizeK));
          float streakWide = exp(-sY * (34.0 / sizeK)) * exp(-sX * (2.9 / sizeK));
          float streakAmp = (0.34 + uFirstLight * 0.95) * (0.65 + 0.35 * clamp(uVisibility * 2.5, 0.0, 1.0));

          vec3 coreCol = vec3(1.00, 0.97, 0.90);
          vec3 warmGold = vec3(1.00, 0.72, 0.34);
          vec3 deepAmber = vec3(0.96, 0.48, 0.16);

          vec3 haloTint = mix(deepAmber, warmGold, exp(-dist * 4.5));
          haloTint = mix(haloTint, coreCol, exp(-dist * 14.0));

          vec3 col = coreCol * corePinpoint
                   + haloTint * (innerHalo + softVeil + organicGlint);

          vec3 dispStreak = vec3(streakR * 1.04, streakG * 0.94, streakB * 0.86) * 0.50
                          + vec3(0.96, 0.86, 0.68) * streakWide * 0.16;
          col += dispStreak * streakAmp;

          // 4. Restrained Viewing-Angle-Reactive Internal Lens Reflections (with subtle optical dispersion)
          vec2 axisVec = vec2(0.5) - uSunUv;
          float ghostFade = smoothstep(0.03, 0.24, offAxis) * smoothstep(1.32, 0.85, offAxis)
                          * (0.40 + uFirstLight * 0.60);
          if (ghostFade > 0.01) {
            vec2 dispAxis = normalize(axisVec + vec2(1e-5)) * 0.0055 * offAxis;

            // Ghost 1: subtle warm-champagne bokeh between Sun & optical center
            vec2 g1Pos = uSunUv + axisVec * 0.58;
            float g1 = cinemaGhost(vUv, g1Pos, 0.052 * sizeK, uAspect, 0.18);
            col += vec3(1.00, 0.80, 0.50) * g1 * 0.048 * ghostFade;

            // Ghost 2: delicate chromatic-dispersed anti-reflective coating ring across center
            vec2 g2Pos = uSunUv + axisVec * 1.36;
            float g2R = cinemaGhost(vUv, g2Pos + dispAxis, 0.082 * sizeK, uAspect, 0.30);
            float g2G = cinemaGhost(vUv, g2Pos, 0.080 * sizeK, uAspect, 0.28);
            float g2B = cinemaGhost(vUv, g2Pos - dispAxis, 0.078 * sizeK, uAspect, 0.32);
            col += vec3(g2R * 0.44, g2G * 0.66, g2B * 0.96) * 0.046 * ghostFade;

            // Ghost 3: tiny warm optical glint on opposite quadrant
            vec2 g3Pos = uSunUv + axisVec * 1.84;
            float g3 = cinemaGhost(vUv, g3Pos, 0.024 * sizeK, uAspect, 0.12);
            col += vec3(1.00, 0.88, 0.68) * g3 * 0.062 * ghostFade;
          }

          col *= uIntensity;
          // Filmic shoulder preserves warm-gold core & prevents harsh clipping
          col = col / (vec3(1.0) + col * 0.46);
          float alpha = clamp(max(col.r, max(col.g, col.b)), 0.0, 1.0);
          if (alpha < 0.001) discard;
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });

    const geo = new THREE.PlaneGeometry(2, 2);
    this.quad = new THREE.Mesh(geo, this.material);
    this.quad.frustumCulled = false;
    this.overlayScene.add(this.quad);
  }

  public update(
    visibleSunPosInCameraFrame: THREE.Vector3,
    camera: THREE.PerspectiveCamera,
    sunVisibility: number,
    crescentTightness: number,
    dt: number,
    elapsedSec: number,
  ): void {
    this.projVec.copy(visibleSunPosInCameraFrame).project(camera);

    const inFront = this.projVec.z >= -1.0 && this.projVec.z <= 1.0;
    const rawUvX = this.projVec.x * 0.5 + 0.5;
    const rawUvY = this.projVec.y * 0.5 + 0.5;

    // Smoothly track the visible crescent centroid UV so micro-steps never jitter
    if (!this.uvInitialized || sunVisibility <= 0.002) {
      this.smoothedUv.set(rawUvX, rawUvY);
      this.uvInitialized = true;
    } else {
      const uvRate = Math.min(1, dt * 18.0);
      this.smoothedUv.x += (rawUvX - this.smoothedUv.x) * uvRate;
      this.smoothedUv.y += (rawUvY - this.smoothedUv.y) * uvRate;
    }

    // Attenuate cleanly when Sun moves outside viewport margin
    const marginDist = Math.max(Math.abs(this.projVec.x) - 1.0, Math.abs(this.projVec.y) - 1.0);
    const screenFade = inFront ? 1.0 - THREE.MathUtils.smoothstep(marginDist, 0.0, 0.32) : 0.0;

    // Strictly zero when occluded behind any planet or moon!
    const visActive = sunVisibility > 0.002 ? sunVisibility : 0.0;
    const distToSun = Math.max(1.0, camera.position.distanceTo(visibleSunPosInCameraFrame));
    const distanceFactor = THREE.MathUtils.clamp(
      1.04 - THREE.MathUtils.smoothstep(distToSun, 120, 420) * 0.36,
      0.62,
      1.04,
    );

    const targetIntensity =
      visActive > 0
        ? Math.pow(visActive, 0.68) * screenFade * distanceFactor * 0.88
        : 0.0;

    // Immediate clean shutoff on occlusion; silky optical rise on emergence
    const rate = targetIntensity < this.smoothedIntensity ? 18.0 : 9.0;
    this.smoothedIntensity += (targetIntensity - this.smoothedIntensity) * Math.min(1, dt * rate);
    if (visActive <= 0.002 && this.smoothedIntensity < 0.01) {
      this.smoothedIntensity = 0;
    }

    // First-Light emergence peak (brief, delicate optical flourish right around vis = 0.04..0.48)
    const firstLightPeak = Math.sin(THREE.MathUtils.clamp(visActive * 2.05, 0, 1) * Math.PI);

    this.material.uniforms.uSunUv.value.copy(this.smoothedUv);
    this.material.uniforms.uAspect.value = camera.aspect;
    this.material.uniforms.uVisibility.value = visActive;
    this.material.uniforms.uIntensity.value = this.smoothedIntensity;
    this.material.uniforms.uFirstLight.value = firstLightPeak * firstLightPeak;
    this.material.uniforms.uCrescent.value = crescentTightness;
    this.material.uniforms.uTime.value = elapsedSec;
    this.quad.visible = this.smoothedIntensity > 0.001;
  }

  public getFlareScreenUv(): { x: number; y: number } {
    return { x: this.smoothedUv.x, y: this.smoothedUv.y };
  }

  public isVisible(): boolean {
    return this.quad.visible;
  }

  public dispose(): void {
    this.quad.geometry.dispose();
    this.material.dispose();
  }
}
