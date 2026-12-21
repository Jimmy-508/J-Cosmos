import * as THREE from 'three';

/**
 * J-Cosmos V1.4 Optical Cinema Lens Flare System:
 * - Renders a physically motivated, restrained camera-space optical flare overlay when the Sun
 *   is visible inside or near the camera frustum.
 * - Strictly driven by exact analytical Sun occlusion (`visibility` in [0..1]):
 *   * `visibility <= 0.002` (Sun occluded behind Earth/planet): ALL direct flare elements vanish cleanly to 0.0!
 *   * `0.002..0.55` (First Light limb kiss): warm golden diamond-ring burst, delicate horizon anamorphic streak,
 *     organic multi-ray diffraction starburst, and subtle internal optical glass ghosts along the optical axis!
 *   * `0.55..1.00` (Full Sun): serene, balanced cinema halo & gentle glass reflections — zero garish rainbow circles
 *     and zero rigid fixed-size crosses!
 */
export class SolarLensFlare {
  public readonly overlayScene = new THREE.Scene();
  public readonly overlayCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  private readonly material: THREE.ShaderMaterial;
  private readonly quad: THREE.Mesh;
  private readonly projVec = new THREE.Vector3();
  private smoothedIntensity = 0;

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
        uniform float uTime;

        varying vec2 vUv;

        float softGhost(vec2 uv, vec2 center, float radius, float aspect, float ringWeight) {
          vec2 d = uv - center;
          d.x *= aspect;
          float r = length(d) / max(radius, 1e-4);
          float disc = smoothstep(1.0, 0.0, r);
          float softFill = disc * disc * 0.45;
          float ring = exp(-pow((r - 0.78) / 0.16, 2.0)) * ringWeight;
          return softFill + ring;
        }

        void main() {
          if (uIntensity <= 0.001 || uVisibility <= 0.002) discard;

          vec2 aspectScale = vec2(uAspect, 1.0);
          vec2 delta = (vUv - uSunUv) * aspectScale;
          float dist = length(delta);
          float angle = atan(delta.y, delta.x);

          // Rotate diffraction rays subtly based on Sun screen angle relative to optical center
          vec2 fromCenter = (uSunUv - vec2(0.5)) * aspectScale;
          float axisAngle = atan(fromCenter.y, fromCenter.x);
          float offAxis = clamp(length(fromCenter), 0.0, 1.2);

          // Scale flare size naturally with emergence + slight breathing with off-axis angle
          float sizeK = mix(0.85, 1.22, uFirstLight) * (0.88 + 0.24 * clamp(uVisibility, 0.0, 1.0));

          // 1. Soft Diamond-Ring Core & Warm Atmospheric Veiling Glare
          float coreBloom = exp(-dist * (18.0 / sizeK)) * (0.42 + uFirstLight * 0.92);
          float warmVeil = exp(-dist * (4.6 / sizeK)) * (0.20 + uFirstLight * 0.28)
                         + exp(-dist * (1.8 / sizeK)) * (0.045 + uFirstLight * 0.075);

          // 2. Organic Multi-Ray Aperture Diffraction (varied harmonic ray lengths — NOT a static 4-point cross!)
          float rayAngle = angle - axisAngle * 0.22;
          float primary6 = pow(abs(cos(rayAngle * 3.0 + 0.16)), 42.0) * exp(-dist * (5.2 / sizeK));
          float secondary12 = pow(abs(cos(rayAngle * 6.0 - 0.35)), 64.0) * exp(-dist * (8.5 / sizeK));
          float shimmer = 0.96 + 0.04 * sin(uTime * 1.4 + rayAngle * 6.0);
          float starburst = (primary6 * 0.42 + secondary12 * 0.22) * (0.45 + uFirstLight * 1.10) * shimmer;

          // 3. Cinema Anamorphic Horizontal Streak (warm champagne core -> delicate cool-gold wings)
          float streakY = abs(delta.y);
          float streakX = abs(delta.x);
          float anamorphicTight = exp(-streakY * (145.0 / sizeK)) * exp(-streakX * (1.85 / sizeK));
          float anamorphicSoft = exp(-streakY * (34.0 / sizeK)) * exp(-streakX * (2.6 / sizeK));
          float anamorphic = (anamorphicTight * 0.56 + anamorphicSoft * 0.18) * (0.38 + uFirstLight * 1.05);

          vec3 coreCol = vec3(1.00, 0.96, 0.86);
          vec3 goldCol = vec3(1.00, 0.68, 0.30);
          vec3 streakCol = mix(vec3(0.82, 0.91, 1.00), vec3(1.00, 0.84, 0.56), exp(-streakX * 2.4) * 0.85 + uFirstLight * 0.15);

          vec3 col = coreCol * coreBloom
                   + mix(goldCol, coreCol, exp(-dist * 7.0)) * (warmVeil + starburst)
                   + streakCol * anamorphic;

          // 4. Subtle Optical Internal Lens Reflections (low-opacity cinema glass ghosts along optical axis)
          // Strictly restrained warm-champagne & soft sapphire tints — zero garish rainbow circles!
          vec2 axisVec = vec2(0.5) - uSunUv;
          float ghostFade = smoothstep(0.02, 0.22, offAxis) * (0.45 + uFirstLight * 0.55);
          if (ghostFade > 0.01) {
            // Ghost 1: soft warm gold bokeh near center
            float g1 = softGhost(vUv, uSunUv + axisVec * 0.62, 0.055 * sizeK, uAspect, 0.22);
            // Ghost 2: subtle cool-sapphire anti-reflective coating ring past center
            float g2 = softGhost(vUv, uSunUv + axisVec * 1.38, 0.085 * sizeK, uAspect, 0.35);
            // Ghost 3: tiny crisp warm glint on opposite side
            float g3 = softGhost(vUv, uSunUv + axisVec * 1.82, 0.028 * sizeK, uAspect, 0.15);
            // Ghost 4: broad ultra-faint warm aperture haze on far opposite edge
            float g4 = softGhost(vUv, uSunUv + axisVec * 2.25, 0.145 * sizeK, uAspect, 0.28);

            col += vec3(1.00, 0.78, 0.46) * g1 * 0.055 * ghostFade;
            col += vec3(0.42, 0.70, 1.00) * g2 * 0.048 * ghostFade;
            col += vec3(1.00, 0.88, 0.66) * g3 * 0.070 * ghostFade;
            col += vec3(0.95, 0.64, 0.36) * g4 * 0.032 * ghostFade;
          }

          col *= uIntensity;
          // Soft filmic shoulder to prevent harsh screen clipping
          col = col / (vec3(1.0) + col * 0.42);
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
    sunWorldInCameraFrame: THREE.Vector3,
    camera: THREE.PerspectiveCamera,
    sunVisibility: number,
    dt: number,
    elapsedSec: number,
  ): void {
    this.projVec.copy(sunWorldInCameraFrame).project(camera);

    const inFront = this.projVec.z >= -1.0 && this.projVec.z <= 1.0;
    const uvX = this.projVec.x * 0.5 + 0.5;
    const uvY = this.projVec.y * 0.5 + 0.5;

    // Gracefully attenuate flare when Sun moves well outside the viewport
    const marginDist = Math.max(Math.abs(this.projVec.x) - 1.0, Math.abs(this.projVec.y) - 1.0);
    const screenFade = inFront ? 1.0 - THREE.MathUtils.smoothstep(marginDist, 0.0, 0.35) : 0.0;

    // Smooth response to analytical Sun visibility: strictly 0 when occluded!
    const visActive = sunVisibility > 0.002 ? sunVisibility : 0.0;
    const distToSun = Math.max(1.0, camera.position.distanceTo(sunWorldInCameraFrame));
    // Slightly stronger flare when observing planetary sunrise vs distant overview
    const distanceFactor = THREE.MathUtils.clamp(1.05 - THREE.MathUtils.smoothstep(distToSun, 120, 420) * 0.35, 0.65, 1.05);

    const targetIntensity =
      visActive > 0
        ? Math.pow(visActive, 0.72) * screenFade * distanceFactor * 0.92
        : 0.0;

    // Fast drop to zero when occluded so flare NEVER lingers behind Earth; smooth rise on First Light
    const rate = targetIntensity < this.smoothedIntensity ? 14.0 : 8.0;
    this.smoothedIntensity += (targetIntensity - this.smoothedIntensity) * Math.min(1, dt * rate);
    if (visActive <= 0.002 && this.smoothedIntensity < 0.008) {
      this.smoothedIntensity = 0;
    }

    // First-Light emergence peak (highest around vis = 0.08..0.55 during Earth limb kiss!)
    const firstLightPeak = Math.sin(THREE.MathUtils.clamp(visActive * 1.9, 0, 1) * Math.PI);

    this.material.uniforms.uSunUv.value.set(uvX, uvY);
    this.material.uniforms.uAspect.value = camera.aspect;
    this.material.uniforms.uVisibility.value = visActive;
    this.material.uniforms.uIntensity.value = this.smoothedIntensity;
    this.material.uniforms.uFirstLight.value = firstLightPeak * firstLightPeak;
    this.material.uniforms.uTime.value = elapsedSec;
    this.quad.visible = this.smoothedIntensity > 0.001;
  }

  public isVisible(): boolean {
    return this.quad.visible;
  }

  public dispose(): void {
    this.quad.geometry.dispose();
    this.material.dispose();
  }
}
