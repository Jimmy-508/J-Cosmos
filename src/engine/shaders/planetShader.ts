import * as THREE from 'three';
import {
  LOGDEPTH_FRAG,
  LOGDEPTH_FRAG_PARS,
  LOGDEPTH_VERT,
  LOGDEPTH_VERT_PARS,
  OREN_NAYAR_GLSL,
} from './shaderCommon';

export interface PlanetShaderConfig {
  map: THREE.Texture;
  roughness: number;
  bumpStrength: number;
  limbColor: THREE.ColorRepresentation;
  limbIntensity: number;
  limbPower: number;
  twilightColor?: THREE.ColorRepresentation;
  twilightIntensity?: number;
  cloudDriftSpeed?: number;
  secondaryMap?: THREE.Texture;
  secondaryMix?: number;
}

/**
 * J-Cosmos V1.1 Tailored Planet Shader:
 * - Full logarithmic depth buffer support (eliminates asteroid/star depth bleed on Venus & other planets!)
 * - Hardware RepeatWrapping with ZERO fract() mip discontinuities
 * - NaN-safe Qualitative Oren-Nayar BRDF + 4-tap UV terrain gradient relief (zero black dots on mobile GPUs!)
 */
export function createTailoredPlanetMaterial(cfg: PlanetShaderConfig): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: cfg.map },
      uSecondaryMap: { value: cfg.secondaryMap ?? cfg.map },
      uSecondaryMix: { value: cfg.secondaryMix ?? 0 },
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uTime: { value: 0 },
      uRoughness: { value: cfg.roughness },
      uBumpStrength: { value: cfg.bumpStrength },
      uLimbColor: { value: new THREE.Color(cfg.limbColor) },
      uLimbIntensity: { value: cfg.limbIntensity },
      uLimbPower: { value: cfg.limbPower },
      uTwilightColor: { value: new THREE.Color(cfg.twilightColor ?? cfg.limbColor) },
      uTwilightIntensity: { value: cfg.twilightIntensity ?? 0 },
      uDriftSpeed: { value: cfg.cloudDriftSpeed ?? 0 },
      uOccluderPos: { value: new THREE.Vector3(1e9, 0, 0) },
      uOccluderRadius: { value: 0 },
    },
    vertexShader: /* glsl */ `
      ${LOGDEPTH_VERT_PARS}
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
        ${LOGDEPTH_VERT}
      }
    `,
    fragmentShader: /* glsl */ `
      ${LOGDEPTH_FRAG_PARS}
      ${OREN_NAYAR_GLSL}
      uniform sampler2D uMap;
      uniform sampler2D uSecondaryMap;
      uniform float uSecondaryMix;
      uniform vec3 uSunDir;
      uniform float uTime;
      uniform float uRoughness;
      uniform float uBumpStrength;
      uniform vec3 uLimbColor;
      uniform float uLimbIntensity;
      uniform float uLimbPower;
      uniform vec3 uTwilightColor;
      uniform float uTwilightIntensity;
      uniform float uDriftSpeed;
      uniform vec3 uOccluderPos;
      uniform float uOccluderRadius;

      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(uSunDir);
        vec3 V = normalize(cameraPosition - vWorldPos);

        // Seamless hardware RepeatWrapping (NO fract() -> zero mip seam artifacts!)
        vec2 uvMain = vec2(vUv.x + uTime * uDriftSpeed, vUv.y);
        vec3 col1 = texture2D(uMap, uvMain).rgb;
        vec3 albedo = col1;
        if (uSecondaryMix > 0.001) {
          vec2 uvSec = vec2(vUv.x + uTime * uDriftSpeed * 1.45, vUv.y);
          vec3 col2 = texture2D(uSecondaryMap, uvSec).rgb;
          albedo = mix(col1, col2, uSecondaryMix);
        }

        // Safe 4-tap UV micro-relief perturbation for rocky worlds (Mercury, Mars, Galilean moons)
        vec3 N_eff = N;
        if (uBumpStrength > 0.001) {
          vec2 du = vec2(0.0006, 0.0);
          vec2 dv = vec2(0.0, 0.0006);
          float hL = dot(texture2D(uMap, uvMain - du).rgb, vec3(0.33, 0.34, 0.33));
          float hR = dot(texture2D(uMap, uvMain + du).rgb, vec3(0.33, 0.34, 0.33));
          float hD = dot(texture2D(uMap, vec2(uvMain.x, max(0.001, uvMain.y - dv.y))).rgb, vec3(0.33, 0.34, 0.33));
          float hU = dot(texture2D(uMap, vec2(uvMain.x, min(0.999, uvMain.y + dv.y))).rgb, vec3(0.33, 0.34, 0.33));
          vec3 upRef = abs(N.y) < 0.96 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
          vec3 T = normalize(cross(upRef, N));
          vec3 B = cross(N, T);
          N_eff = normalize(N + (T * (hL - hR) + B * (hD - hU)) * uBumpStrength * 2.2);
        }

        float ndotlRaw = dot(N, L);
        float ndotv = max(dot(N, V), 0.0);
        float diff = orenNayarSafe(N_eff, L, V, uRoughness);

        float atmosWeight = clamp(uLimbIntensity * 1.4, 0.0, 1.0);
        float wrapLo = mix(-0.02, -0.12, atmosWeight);
        float wrapHi = mix(0.06, 0.24, atmosWeight);
        diff *= smoothstep(wrapLo, wrapHi, ndotlRaw);

        // Parent eclipse shadow (Galilean moons behind Jupiter)
        float eclipse = 1.0;
        if (uOccluderRadius > 0.0) {
          vec3 toOcc = uOccluderPos - vWorldPos;
          float proj = dot(toOcc, L);
          if (proj > 0.0) {
            float dist = length(toOcc - L * proj);
            float soft = uOccluderRadius * 0.05;
            eclipse = smoothstep(uOccluderRadius - soft, uOccluderRadius + soft, dist);
          }
        }

        // Atmospheric limb scatter + subtle backlit forward glow (NaN-safe spow!)
        float rim = spow(1.0 - ndotv, uLimbPower) * smoothstep(-0.22, 0.30, ndotlRaw);
        float forward = spow(max(dot(-V, L), 0.0), 4.0) * spow(1.0 - ndotv, 2.5) * smoothstep(-0.35, 0.22, ndotlRaw);
        vec3 limbGlow = uLimbColor * (rim + forward * 0.55) * uLimbIntensity;

        float twi = exp(-pow((ndotlRaw - 0.015) / 0.145, 2.0));
        vec3 twilight = uTwilightColor * twi * uTwilightIntensity;

        // Subtle sculptural night-side relief so silhouettes never vanish into flat cutouts
        vec3 ambient = albedo * vec3(0.018, 0.020, 0.026);
        vec3 finalCol = (albedo * diff * 1.18 + limbGlow + twilight) * mix(0.03, 1.0, eclipse) + ambient;

        gl_FragColor = vec4(finalCol, 1.0);
        ${LOGDEPTH_FRAG}
      }
    `,
  });
}

/**
 * Faint translucent ring material for Uranus's inclined vertical ring system.
 */
export function createUranusRingMaterial(ringMap: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uRingMap: { value: ringMap },
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
    },
    vertexShader: /* glsl */ `
      ${LOGDEPTH_VERT_PARS}
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        ${LOGDEPTH_VERT}
      }
    `,
    fragmentShader: /* glsl */ `
      ${LOGDEPTH_FRAG_PARS}
      uniform sampler2D uRingMap;
      varying vec2 vUv;
      void main() {
        vec4 t = texture2D(uRingMap, vec2(vUv.x, 0.5));
        float a = t.a * 0.44;
        if (a < 0.01) discard;
        gl_FragColor = vec4(t.rgb * 0.88, a);
        ${LOGDEPTH_FRAG}
      }
    `,
  });
}
