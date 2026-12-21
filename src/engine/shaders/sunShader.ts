import * as THREE from 'three';
import {
  LOGDEPTH_FRAG,
  LOGDEPTH_FRAG_PARS,
  LOGDEPTH_VERT,
  LOGDEPTH_VERT_PARS,
  SIMPLEX_3D_GLSL,
} from './shaderCommon';

/**
 * J-Cosmos V1.1 Solar Photosphere Shader:
 * - Logarithmic depth buffer enabled (exact depth occlusion behind planets!)
 * - Animated 3D plasma granulation + sunspot activity + physical Eddington-Barbier limb darkening
 */
export function createSunPhotosphereMaterial(sunMap: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: sunMap },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      ${LOGDEPTH_VERT_PARS}
      varying vec2 vUv;
      varying vec3 vLocalPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vLocalPos = normalize(position);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
        ${LOGDEPTH_VERT}
      }
    `,
    fragmentShader: /* glsl */ `
      ${LOGDEPTH_FRAG_PARS}
      ${SIMPLEX_3D_GLSL}
      uniform sampler2D uMap;
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vLocalPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float mu = max(dot(N, V), 0.0);

        float t = uTime * 0.045;
        vec3 q = vLocalPos * 3.8;
        float warp = fbm(q + vec3(t, -t * 0.7, t * 0.4));
        float gran = fbm(vLocalPos * 9.5 + vec3(warp * 1.35) + vec3(-t * 1.1, t * 0.6, 0.0));
        float fine = snoise(vLocalPos * 22.0 + vec3(t * 1.8));

        vec2 flowUv = vUv + vec2(warp * 0.008, gran * 0.006);
        vec3 texCol = texture2D(uMap, flowUv).rgb;
        float texLum = dot(texCol, vec3(0.3, 0.55, 0.15));

        float plasma = clamp(0.55 * texLum + 0.35 * (gran * 0.5 + 0.5) + 0.14 * (fine * 0.5 + 0.5), 0.0, 1.0);
        float spotField = snoise(vLocalPos * 4.2 + vec3(0.0, t * 0.15, 0.0));
        float sunspot = smoothstep(0.68, 0.85, spotField) * (1.0 - abs(vLocalPos.y) * 1.6);
        plasma *= (1.0 - clamp(sunspot, 0.0, 0.75) * 0.62);

        // Eddington-Barbier limb darkening (rich fiery texture without flat white blowout)
        float limb = spow(mu, 0.58);
        vec3 deepRed = vec3(0.62, 0.13, 0.015);
        vec3 richOrange = vec3(1.04, 0.39, 0.05);
        vec3 warmGold = vec3(1.30, 0.78, 0.24);
        vec3 brightCore = vec3(1.42, 1.08, 0.58);

        vec3 col = mix(deepRed, richOrange, smoothstep(0.06, 0.42, plasma));
        col = mix(col, warmGold, smoothstep(0.36, 0.74, plasma));
        col = mix(col, brightCore, smoothstep(0.68, 0.98, plasma) * limb);

        col *= mix(0.42, 0.98, limb);
        float chromo = spow(1.0 - mu, 4.0) * (0.45 + 0.55 * (gran * 0.5 + 0.5));
        col += vec3(1.05, 0.32, 0.04) * chromo * 0.55;

        gl_FragColor = vec4(col, 1.0);
        ${LOGDEPTH_FRAG}
      }
    `,
  });
}

/**
 * Volumetric Solar Corona Shell (depth-tested with logarithmic depth buffer so planets cleanly eclipse it!).
 */
export function createSunCoronaMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.BackSide,
    uniforms: {
      uTime: { value: 0 },
      uVisibility: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      ${LOGDEPTH_VERT_PARS}
      varying vec3 vLocalPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vLocalPos = normalize(position);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
        ${LOGDEPTH_VERT}
      }
    `,
    fragmentShader: /* glsl */ `
      ${LOGDEPTH_FRAG_PARS}
      ${SIMPLEX_3D_GLSL}
      uniform float uTime;
      uniform float uVisibility;
      varying vec3 vLocalPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float rim = clamp(dot(-N, V), 0.0, 1.0);
        float glow = spow(rim, 3.4);

        float streamer = snoise(vLocalPos * 5.0 + vec3(uTime * 0.04, -uTime * 0.03, uTime * 0.02)) * 0.5 + 0.5;
        float fine = snoise(vLocalPos * 11.0 - vec3(uTime * 0.07)) * 0.5 + 0.5;
        float intensity = glow * (0.66 + 0.34 * streamer + 0.14 * fine);

        float vis = mix(0.06, 1.0, smoothstep(0.0, 0.35, uVisibility));
        vec3 col = mix(vec3(0.95, 0.36, 0.06), vec3(1.15, 0.78, 0.34), spow(rim, 1.8));
        gl_FragColor = vec4(col * intensity * 0.80 * vis, clamp(intensity * vis, 0.0, 1.0));
        ${LOGDEPTH_FRAG}
      }
    `,
  });
}

/**
 * J-Cosmos V1.1 Zero-Pierce Depth-Tested Solar Glare & Emergence Flare:
 * - `depthTest: true` + logarithmic depth buffer: hardware Z-buffer guarantees the flare
 *   can NEVER bleed or pierce in front of Earth, Moon, Saturn, or any opaque celestial body!
 * - `uVisibility` (exact analytical circle-circle visible disk fraction 0..1):
 *   * 0.0 (fully eclipsed): glare & flare completely vanish (0.0)
 *   * 0.01..0.45 (sunrise emergence): warm diamond-ring emergence gleam right at the horizon
 *   * 1.0 (fully visible): restrained, natural cinema solar halo (zero artificial hard circles!)
 */
export function createSunFlareMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uVisibility: { value: 1.0 },
      uIntensity: { value: 1.0 },
      uTime: { value: 0 },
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
      uniform float uVisibility;
      uniform float uIntensity;
      uniform float uTime;
      varying vec2 vUv;

      void main() {
        // Strictly vanish when completely occluded behind an opaque planet!
        if (uVisibility <= 0.002) discard;

        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;

        float visCurve = spow(clamp(uVisibility, 0.0, 1.0), 1.35) * uIntensity;
        float emergenceBoost = sin(clamp(uVisibility * 2.2, 0.0, 1.0) * 3.14159265) * 0.35;

        float softHalo = exp(-r * 6.2) * 0.52 + exp(-r * 16.0) * 0.42;
        float angle = atan(p.y, p.x);
        float fineRays = spow(abs(cos(angle * 3.0 + 0.12)), 24.0) * exp(-r * 4.8) * 0.16;
        // Restrained cinema anamorphic horizontal whisper
        float anamorphic = exp(-abs(p.y) * 34.0) * exp(-abs(p.x) * 3.2) * (0.20 + emergenceBoost * 0.45);
        float shimmer = 0.97 + 0.03 * sin(uTime * 1.2 + angle * 3.0);

        vec3 coreCol = vec3(1.0, 0.92, 0.76);
        vec3 outerCol = vec3(0.96, 0.58, 0.24);
        vec3 streakCol = mix(vec3(0.76, 0.86, 1.0), vec3(1.0, 0.78, 0.52), emergenceBoost);

        vec3 col = mix(outerCol, coreCol, exp(-r * 4.5)) * (softHalo + fineRays) * shimmer;
        col += streakCol * anamorphic * 0.48;

        float edgeFade = smoothstep(1.0, 0.58, r);
        col *= edgeFade * visCurve;

        gl_FragColor = vec4(col, clamp(max(col.r, max(col.g, col.b)), 0.0, 1.0));
        ${LOGDEPTH_FRAG}
      }
    `,
  });
}
