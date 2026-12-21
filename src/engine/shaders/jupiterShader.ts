import * as THREE from 'three';
import {
  LOGDEPTH_FRAG,
  LOGDEPTH_FRAG_PARS,
  LOGDEPTH_VERT,
  LOGDEPTH_VERT_PARS,
} from './shaderCommon';

/**
 * J-Cosmos V1.1 Cinema-Grade Jupiter Shader:
 * - Full logarithmic depth buffer support, zero fract() UV mipmap seams
 * - Multi-band differential zonal wind shear + turbulent vortex curls along cloud belts
 * - Balanced sculptural spherical contrast & Minnaert limb darkening (never washed-out or flat!)
 * - Real-time transit shadows cast by all 4 Galilean moons
 */
export function createJupiterMaterial(jupiterMap: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: jupiterMap },
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uTime: { value: 0 },
      uMoonPositions: {
        value: [
          new THREE.Vector3(1e9, 0, 0),
          new THREE.Vector3(1e9, 0, 0),
          new THREE.Vector3(1e9, 0, 0),
          new THREE.Vector3(1e9, 0, 0),
        ],
      },
      uMoonRadii: { value: [0, 0, 0, 0] },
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
      uniform sampler2D uMap;
      uniform vec3 uSunDir;
      uniform float uTime;
      uniform vec3 uMoonPositions[4];
      uniform float uMoonRadii[4];

      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      float computeMoonShadow(vec3 worldPos, vec3 sunDir) {
        float shadow = 1.0;
        for (int i = 0; i < 4; i++) {
          float r = uMoonRadii[i];
          if (r <= 0.0) continue;
          vec3 toMoon = uMoonPositions[i] - worldPos;
          float proj = dot(toMoon, sunDir);
          if (proj <= 0.0) continue;
          float dist = length(toMoon - sunDir * proj);
          float soft = r * 0.22;
          float s = smoothstep(r - soft, r + soft, dist);
          shadow = min(shadow, mix(0.06, 1.0, s));
        }
        return shadow;
      }

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(uSunDir);
        vec3 V = normalize(cameraPosition - vWorldPos);

        // Multi-band zonal wind shear + subtle eddy ripples along belt interfaces
        float lat = (vUv.y - 0.5) * 3.14159265;
        float jetProfile = sin(lat * 6.0) * 0.55 + cos(lat * 13.0) * 0.28 + sin(lat * 21.0) * 0.12;
        float drift = jetProfile * uTime * 0.00055;
        float eddy =
          sin(vUv.x * 50.265 + sin(vUv.y * 32.0) * 2.4 + uTime * 0.09) * 0.0011 +
          cos(vUv.x * 113.1 - vUv.y * 44.0 - uTime * 0.07) * 0.00055;

        // Hardware RepeatWrapping handles seamless X wrap cleanly with zero mip spikes
        vec2 flowUv = vec2(vUv.x + drift, clamp(vUv.y + eddy, 0.002, 0.998));
        vec3 baseCol = texture2D(uMap, flowUv).rgb;
        vec3 shearCol = texture2D(uMap, vec2(flowUv.x + 0.0014, clamp(flowUv.y - 0.0009, 0.002, 0.998))).rgb;
        vec3 albedo = mix(baseCol, shearCol, 0.24);

        // Enhance sculptural tonal richness between warm rust storm belts & ivory ammonia zones
        albedo = spow3(max(albedo, vec3(0.0)), vec3(1.08));

        // Subtle cloud-band relief shading along latitude edges
        float hU = dot(texture2D(uMap, vec2(flowUv.x, min(0.998, flowUv.y + 0.0012))).rgb, vec3(0.3, 0.5, 0.2));
        float hD = dot(texture2D(uMap, vec2(flowUv.x, max(0.002, flowUv.y - 0.0012))).rgb, vec3(0.3, 0.5, 0.2));
        vec3 upRef = abs(N.y) < 0.96 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
        vec3 T = normalize(cross(upRef, N));
        vec3 B = cross(N, T);
        vec3 N_cloud = normalize(N + B * (hD - hU) * 0.45);

        float ndotl = dot(N_cloud, L);
        float ndotlRaw = dot(N, L);
        float ndotv = max(dot(N, V), 0.0);

        // Authentic gas-giant Minnaert limb darkening & sculptural twilight shading (never overexposed!)
        float limbDark = spow(max(ndotv, 0.05), 0.34);
        float diff = smoothstep(-0.08, 0.22, ndotlRaw) * spow(max(0.0, ndotl * 0.92 + 0.08), 1.04);
        float moonShadow = computeMoonShadow(vWorldPos, L);

        float limbHaze = spow(1.0 - ndotv, 3.8) * smoothstep(-0.14, 0.28, ndotlRaw);
        vec3 hazeCol = vec3(0.84, 0.74, 0.60) * limbHaze * 0.24;

        // Faint polar haze cooling near high latitudes (authentic Juno observation)
        float polarMask = smoothstep(0.62, 0.96, abs(vUv.y - 0.5) * 2.0);
        albedo = mix(albedo, albedo * vec3(0.82, 0.88, 0.96), polarMask * 0.35);

        vec3 ambient = albedo * vec3(0.018, 0.017, 0.022);
        vec3 col = (albedo * diff * limbDark * 1.08 + hazeCol) * moonShadow + ambient;

        gl_FragColor = vec4(col, 1.0);
        ${LOGDEPTH_FRAG}
      }
    `,
  });
}
