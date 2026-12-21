import * as THREE from 'three';
import {
  LOGDEPTH_FRAG,
  LOGDEPTH_FRAG_PARS,
  LOGDEPTH_VERT,
  LOGDEPTH_VERT_PARS,
  OREN_NAYAR_GLSL,
} from './shaderCommon';

/**
 * J-Cosmos V1.1 Cinema-Grade Lunar Surface Shader:
 * - Full logarithmic depth buffer support
 * - NaN-safe Qualitative Oren-Nayar powdery regolith scattering
 * - Multi-tap Sobel UV relief derivation for deeply sculpted craters & sharp terminator shadows
 * - Real-time Earth shadow projection (lunar eclipse umbra with coppery-red Rayleigh tint)
 */
export function createMoonMaterial(moonMap: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: moonMap },
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uEarthPos: { value: new THREE.Vector3(1e9, 0, 0) },
      uEarthRadius: { value: 0 },
      uSunAngularRadius: { value: 0.00465 },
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
      uniform vec3 uSunDir;
      uniform vec3 uEarthPos;
      uniform float uEarthRadius;
      uniform float uSunAngularRadius;

      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(uSunDir);
        vec3 V = normalize(cameraPosition - vWorldPos);

        vec3 albedo = texture2D(uMap, vUv).rgb;

        // Multi-scale UV finite-difference relief for dramatic crater walls & mountain ridges
        vec2 du1 = vec2(0.00045, 0.0);
        vec2 dv1 = vec2(0.0, 0.00045);
        vec2 du2 = vec2(0.0014, 0.0);
        vec2 dv2 = vec2(0.0, 0.0014);

        float hL1 = dot(texture2D(uMap, vUv - du1).rgb, vec3(0.33, 0.34, 0.33));
        float hR1 = dot(texture2D(uMap, vUv + du1).rgb, vec3(0.33, 0.34, 0.33));
        float hD1 = dot(texture2D(uMap, vec2(vUv.x, max(0.001, vUv.y - dv1.y))).rgb, vec3(0.33, 0.34, 0.33));
        float hU1 = dot(texture2D(uMap, vec2(vUv.x, min(0.999, vUv.y + dv1.y))).rgb, vec3(0.33, 0.34, 0.33));

        float hL2 = dot(texture2D(uMap, vUv - du2).rgb, vec3(0.33, 0.34, 0.33));
        float hR2 = dot(texture2D(uMap, vUv + du2).rgb, vec3(0.33, 0.34, 0.33));
        float hD2 = dot(texture2D(uMap, vec2(vUv.x, max(0.001, vUv.y - dv2.y))).rgb, vec3(0.33, 0.34, 0.33));
        float hU2 = dot(texture2D(uMap, vec2(vUv.x, min(0.999, vUv.y + dv2.y))).rgb, vec3(0.33, 0.34, 0.33));

        float gradX = (hL1 - hR1) * 2.6 + (hL2 - hR2) * 1.4;
        float gradY = (hD1 - hU1) * 2.6 + (hD2 - hU2) * 1.4;

        vec3 upRef = abs(N.y) < 0.96 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
        vec3 T = normalize(cross(upRef, N));
        vec3 B = cross(N, T);
        vec3 N_crater = normalize(N + T * gradX + B * gradY);

        float ndotlBase = dot(N, L);
        // Stronger grazing relief right along the lunar terminator!
        float termBoost = 1.0 + 0.55 * exp(-pow((ndotlBase - 0.15) / 0.25, 2.0));
        vec3 N_eff = normalize(mix(N, N_crater, clamp(termBoost * 0.72, 0.0, 1.0)));

        float diff = orenNayarSafe(N_eff, L, V, 0.92);
        // Crisp terminator self-shadowing
        float selfShadow = smoothstep(-0.02, 0.07, ndotlBase) * smoothstep(-0.08, 0.14, dot(N_crater, L));
        diff *= mix(0.22, 1.0, selfShadow);

        // Real-time Earth shadow calculation (lunar eclipse)
        vec3 eclipseTint = vec3(1.0);
        if (uEarthRadius > 0.0) {
          vec3 toEarth = uEarthPos - vWorldPos;
          float proj = dot(toEarth, L);
          if (proj > 0.0) {
            float dist = length(toEarth - L * proj);
            float penumbra = uEarthRadius + proj * uSunAngularRadius * 1.6;
            float umbra = max(0.0, uEarthRadius - proj * uSunAngularRadius * 0.9);
            float litFactor = smoothstep(umbra, penumbra, dist);
            vec3 bloodTint = vec3(0.20, 0.048, 0.022);
            eclipseTint = mix(bloodTint, vec3(1.0), litFactor);
          }
        }

        // Subtle cool-blue earthshine on the lunar night side so silhouette retains gentle presence
        vec3 earthshine = albedo * vec3(0.020, 0.025, 0.036);
        vec3 col = albedo * diff * 1.24 * eclipseTint + earthshine;

        gl_FragColor = vec4(col, 1.0);
        ${LOGDEPTH_FRAG}
      }
    `,
  });
}
