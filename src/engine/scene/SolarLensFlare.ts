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

        // Organic, irregular micro-diffraction angular envelope (temporally stable, zero flicker!)
        float organicRays(float angle) {
          float a1 = sin(angle * 5.0 + 0.42);
          float a2 = sin(angle * 7.0 - 1.15);
          float a3 = sin(angle * 11.0 + 2.08);
          float a4 = sin(angle * 17.0 - 0.65);
          float combined = 0.42 * a1 + 0.30 * a2 + 0.18 * a3 + 0.10 * a4;
          float positive = max(0.0, combined * 0.55 + 0.45);
          return positive * positive * positive;
        }

        void main() {
          if (uIntensity <= 0.001 || uVisibility <= 0.0015) discard;

          vec2 aspectScale = vec2(uAspect, 1.0);
          vec2 delta = (vUv - uSunUv) * aspectScale;
          float dist = length(delta);
          float angle = atan(delta.y, delta.x);

          // True optical axis vector (from visible Sun centroid through lens center)
          vec2 fromCenter = (uSunUv - vec2(0.5)) * aspectScale;
          float axisAngle = atan(fromCenter.y, fromCenter.x);
          float offAxis = clamp(length(fromCenter), 0.0, 1.25);

          // Strictly monotonic optical spread (never inflates then abruptly shrinks during sunrise!)
          float visRoot = sqrt(clamp(uVisibility, 0.0, 1.0));
          float sizeK = 0.68 + 0.48 * visRoot;

          // LAYER 1: Radiant Incandescent Core & Multi-Scale Corona / Atmospheric Veiling Glare
          // Strong emotional presence both at First Light AND when the full Sun rises above Earth!
          float invCore = 1.0 / (1.0 + pow(dist * (22.0 / sizeK), 2.05));
          float corePinpoint = exp(-dist * (26.0 / sizeK)) * (0.95 + uFirstLight * 1.15 + uCrescent * 0.32);
          float innerHalo = invCore * (0.52 + uFirstLight * 0.38);
          float softVeil = exp(-dist * (4.6 / sizeK)) * (0.32 + uFirstLight * 0.24)
                         + exp(-dist * (1.75 / sizeK)) * (0.075 + uFirstLight * 0.055);

          // LAYER 2: Delicate Organic Diffraction Glint (soft, irregular, lens-axis locked — zero flicker!)
          float rayEnv = organicRays(angle - axisAngle * 0.28);
          float rayFalloff = exp(-dist * (6.2 / sizeK)) * smoothstep(0.005, 0.030, dist);
          float organicGlint = rayEnv * rayFalloff * (0.28 + uFirstLight * 0.46);

          // LAYER 3: Cinema Anamorphic Glare Streak with delicate R/G/B chromatic dispersion
          float sY = abs(delta.y);
          float sX = abs(delta.x);
          float disp = 0.0048 * (0.62 + offAxis * 0.55);
          float streakR = exp(-sY * (128.0 / sizeK)) * exp(-abs(delta.x - disp) * (1.85 / sizeK));
          float streakG = exp(-sY * (142.0 / sizeK)) * exp(-sX * (1.95 / sizeK));
          float streakB = exp(-sY * (124.0 / sizeK)) * exp(-abs(delta.x + disp) * (2.05 / sizeK));
          float streakWide = exp(-sY * (28.0 / sizeK)) * exp(-sX * (2.5 / sizeK));
          float streakAmp = (0.58 + uFirstLight * 0.92) * smoothstep(0.0, 0.14, uVisibility);

          vec3 coreCol = vec3(1.00, 0.98, 0.92);
          vec3 warmGold = vec3(1.00, 0.78, 0.42);
          vec3 deepAmber = vec3(0.98, 0.54, 0.20);

          vec3 haloTint = mix(deepAmber, warmGold, exp(-dist * 4.2));
          haloTint = mix(haloTint, coreCol, exp(-dist * 12.0));

          vec3 col = coreCol * corePinpoint
                   + haloTint * (innerHalo + softVeil + organicGlint);

          vec3 dispStreak = vec3(streakR * 1.06, streakG * 0.96, streakB * 0.88) * 0.58
                          + vec3(0.98, 0.88, 0.72) * streakWide * 0.22;
          col += dispStreak * streakAmp;

          // LAYER 4: Viewing-Angle-Reactive Internal Optical Ghosts along the true optical axis
          vec2 axisVec = vec2(0.5) - uSunUv;
          float ghostFade = smoothstep(0.03, 0.22, offAxis) * smoothstep(1.36, 0.85, offAxis)
                          * (0.55 + uFirstLight * 0.45);
          if (ghostFade > 0.01) {
            vec2 dispAxis = normalize(axisVec + vec2(1e-5)) * 0.0058 * offAxis;

            // Ghost 1: subtle warm-champagne bokeh between Sun & optical center
            vec2 g1Pos = uSunUv + axisVec * 0.58;
            float g1 = cinemaGhost(vUv, g1Pos, 0.056 * sizeK, uAspect, 0.20);
            col += vec3(1.00, 0.82, 0.52) * g1 * 0.068 * ghostFade;

            // Ghost 2: delicate chromatic-dispersed anti-reflective coating ring across center
            vec2 g2Pos = uSunUv + axisVec * 1.36;
            float g2R = cinemaGhost(vUv, g2Pos + dispAxis, 0.086 * sizeK, uAspect, 0.30);
            float g2G = cinemaGhost(vUv, g2Pos, 0.084 * sizeK, uAspect, 0.28);
            float g2B = cinemaGhost(vUv, g2Pos - dispAxis, 0.082 * sizeK, uAspect, 0.32);
            col += vec3(g2R * 0.46, g2G * 0.68, g2B * 0.98) * 0.064 * ghostFade;

            // Ghost 3: warm optical pinpoint reflection on opposite quadrant
            vec2 g3Pos = uSunUv + axisVec * 1.84;
            float g3 = cinemaGhost(vUv, g3Pos, 0.026 * sizeK, uAspect, 0.14);
            col += vec3(1.00, 0.90, 0.72) * g3 * 0.082 * ghostFade;
          }

          col *= uIntensity;
          // Filmic shoulder preserves incandescent white-gold brilliance without harsh digital clipping
          col = col / (vec3(1.0) + col * 0.32);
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
    const rawUvX = THREE.MathUtils.clamp(this.projVec.x * 0.5 + 0.5, -0.5, 1.5);
    const rawUvY = THREE.MathUtils.clamp(this.projVec.y * 0.5 + 0.5, -0.5, 1.5);

    // Strictly zero when occluded behind any planet or moon or behind camera!
    const visActive = inFront && sunVisibility > 0.0015 ? sunVisibility : 0.0;

    // Frame-rate-independent exponential tracking of the C-infinity analytical crescent UV!
    // Exact snap when hidden or initialized; silky continuous tracking while visible in front of camera.
    if (!inFront) {
      this.uvInitialized = false;
    } else if (!this.uvInitialized || visActive <= 0.0015) {
      this.smoothedUv.set(rawUvX, rawUvY);
      this.uvInitialized = true;
    } else {
      const uvAlpha = 1.0 - Math.exp(-26.0 * Math.max(0.001, dt));
      this.smoothedUv.x += (rawUvX - this.smoothedUv.x) * uvAlpha;
      this.smoothedUv.y += (rawUvY - this.smoothedUv.y) * uvAlpha;
    }

    // Attenuate cleanly when Sun moves outside viewport margin
    const marginDist = Math.max(Math.abs(this.projVec.x) - 1.0, Math.abs(this.projVec.y) - 1.0);
    const screenFade = inFront ? 1.0 - THREE.MathUtils.smoothstep(marginDist, 0.0, 0.34) : 0.0;

    const distToSun = Math.max(1.0, camera.position.distanceTo(visibleSunPosInCameraFrame));
    const distanceFactor = THREE.MathUtils.clamp(
      1.08 - THREE.MathUtils.smoothstep(distToSun, 130, 440) * 0.34,
      0.70,
      1.08,
    );

    const targetIntensity =
      visActive > 0
        ? Math.pow(visActive, 0.60) * screenFade * distanceFactor * 1.24
        : 0.0;

    // Frame-rate-independent exponential smoothing: immediate clean shutoff on occlusion (zero residual glow!),
    // silky luminous rise on sunrise emergence (zero frame-to-frame steps!).
    if (visActive <= 0.0015) {
      this.smoothedIntensity = 0;
    } else {
      const smoothK = targetIntensity < this.smoothedIntensity ? 24.0 : 12.0;
      const intAlpha = 1.0 - Math.exp(-smoothK * Math.max(0.001, dt));
      this.smoothedIntensity += (targetIntensity - this.smoothedIntensity) * intAlpha;
    }

    // Smooth, gentle First-Light bloom curve (vis = 0.02..0.55) with zero sharp peak bounce
    const firstLightPeak = Math.sin(THREE.MathUtils.clamp(visActive * 1.85, 0, 1) * Math.PI);

    this.material.uniforms.uSunUv.value.copy(this.smoothedUv);
    this.material.uniforms.uAspect.value = camera.aspect;
    this.material.uniforms.uVisibility.value = visActive;
    this.material.uniforms.uIntensity.value = this.smoothedIntensity;
    this.material.uniforms.uFirstLight.value = firstLightPeak * firstLightPeak;
    this.material.uniforms.uCrescent.value = crescentTightness;
    this.material.uniforms.uTime.value = elapsedSec;
    this.quad.visible = visActive > 0.0015 && this.smoothedIntensity > 0.001;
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
