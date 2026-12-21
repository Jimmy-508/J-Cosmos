import * as THREE from 'three';

export interface PlanetShaderConfig {
  map: THREE.Texture;
  roughness: number; // 0.3..0.95 (Oren-Nayar regolith roughness)
  bumpStrength: number;
  limbColor: THREE.ColorRepresentation;
  limbIntensity: number;
  limbPower: number;
  twilightColor?: THREE.ColorRepresentation;
  twilightIntensity?: number;
  cloudDriftSpeed?: number; // For Venus super-rotation or Neptune cirrus
  secondaryMap?: THREE.Texture;
  secondaryMix?: number;
  receiveParentEclipse?: boolean;
}

/**
 * Tailored per-planet shader supporting distinct physical surface & atmospheric personalities:
 * - Mercury: high-contrast cratered Oren-Nayar regolith with zero atmosphere
 * - Venus: thick super-rotating sulfurous cloud canopy + warm Rayleigh/Mie limb glow
 * - Mars: dusty iron-oxide Oren-Nayar terrain with micro-relief + thin dusty twilight rim
 * - Uranus & Neptune: serene/cobalt methane ice-giant limb scattering & high-altitude streaks
 * - Galilean Moons: regolith shading + real-time Jupiter eclipse shadow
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
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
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

      float orenNayar(vec3 N, vec3 L, vec3 V, float roughness) {
        float ndotl = max(dot(N, L), 0.0);
        float ndotv = max(dot(N, V), 0.0);
        float s2 = roughness * roughness;
        float A = 1.0 - 0.5 * (s2 / (s2 + 0.33));
        float B = 0.45 * (s2 / (s2 + 0.09));
        float thetaI = acos(clamp(ndotl, 0.0, 1.0));
        float thetaR = acos(clamp(ndotv, 0.0, 1.0));
        float alpha = max(thetaI, thetaR);
        float beta = min(thetaI, thetaR);
        vec3 Lp = normalize(L - N * ndotl + vec3(1e-5));
        vec3 Vp = normalize(V - N * ndotv + vec3(1e-5));
        float cosPhi = max(0.0, dot(Lp, Vp));
        return ndotl * (A + B * cosPhi * sin(alpha) * tan(beta));
      }

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(uSunDir);
        vec3 V = normalize(cameraPosition - vWorldPos);

        vec2 uvMain = vec2(fract(vUv.x + uTime * uDriftSpeed), vUv.y);
        vec3 col1 = texture2D(uMap, uvMain).rgb;
        vec3 albedo = col1;
        if (uSecondaryMix > 0.001) {
          vec2 uvSec = vec2(fract(vUv.x + uTime * uDriftSpeed * 1.65), vUv.y);
          vec3 col2 = texture2D(uSecondaryMap, uvSec).rgb;
          albedo = mix(col1, col2, uSecondaryMix);
        }

        // Micro-relief normal perturbation for rocky worlds (Mercury, Mars, Galilean moons)
        vec3 N_eff = N;
        if (uBumpStrength > 0.001) {
          float h = dot(albedo, vec3(0.33, 0.34, 0.33));
          vec3 dpdx = dFdx(vWorldPos);
          vec3 dpdy = dFdy(vWorldPos);
          float dhdx = dFdx(h);
          float dhdy = dFdy(h);
          vec3 surfGrad = dhdx * cross(dpdy, N) + dhdy * cross(N, dpdx);
          N_eff = normalize(N - surfGrad * uBumpStrength);
        }

        float ndotlRaw = dot(N, L);
        float ndotv = max(dot(N, V), 0.0);
        float diff = orenNayar(N_eff, L, V, uRoughness);

        // Soft terminator wrap for worlds with atmosphere vs crisp terminator for airless rock
        float wrapLo = mix(-0.02, -0.10, clamp(uLimbIntensity * 1.4, 0.0, 1.0));
        float wrapHi = mix(0.05, 0.22, clamp(uLimbIntensity * 1.4, 0.0, 1.0));
        diff *= smoothstep(wrapLo, wrapHi, ndotlRaw);

        // Optional parent eclipse shadow (e.g. Galilean moons passing behind Jupiter)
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

        // Atmospheric limb scatter & twilight band
        float rim = pow(1.0 - ndotv, uLimbPower) * smoothstep(-0.18, 0.28, ndotlRaw);
        vec3 limbGlow = uLimbColor * rim * uLimbIntensity;

        float twi = exp(-pow((ndotlRaw - 0.02) / 0.14, 2.0));
        vec3 twilight = uTwilightColor * twi * uTwilightIntensity;

        vec3 ambient = albedo * vec3(0.014, 0.015, 0.018);
        vec3 finalCol = (albedo * diff * 1.24 + limbGlow + twilight) * mix(0.03, 1.0, eclipse) + ambient;

        gl_FragColor = vec4(finalCol, 1.0);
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
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uRingMap;
      varying vec2 vUv;
      void main() {
        vec4 t = texture2D(uRingMap, vec2(vUv.x, 0.5));
        float a = t.a * 0.42;
        if (a < 0.01) discard;
        gl_FragColor = vec4(t.rgb * 0.85, a);
      }
    `,
  });
}
