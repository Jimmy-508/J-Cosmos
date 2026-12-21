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

        // Eddington-Barbier limb darkening with true HDR stellar incandescence (radiant star, not flat yellow ball!)
        float limb = spow(mu, 0.52);
        vec3 deepRed = vec3(0.76, 0.18, 0.02);
        vec3 richOrange = vec3(1.28, 0.52, 0.09);
        vec3 warmGold = vec3(1.75, 1.18, 0.48);
        vec3 brightCore = vec3(2.30, 1.96, 1.42);

        vec3 col = mix(deepRed, richOrange, smoothstep(0.05, 0.40, plasma));
        col = mix(col, warmGold, smoothstep(0.32, 0.72, plasma));
        col = mix(col, brightCore, smoothstep(0.60, 0.96, plasma) * limb);

        col *= mix(0.48, 1.18, limb);
        float chromo = spow(1.0 - mu, 3.6) * (0.50 + 0.50 * (gran * 0.5 + 0.5));
        col += vec3(1.30, 0.46, 0.08) * chromo * 0.65;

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

        float vis = mix(0.02, 1.0, smoothstep(0.0, 0.30, uVisibility));
        vec3 col = mix(vec3(1.08, 0.48, 0.12), vec3(1.62, 1.28, 0.82), spow(rim, 1.6));
        gl_FragColor = vec4(col * intensity * 1.05 * vis, clamp(intensity * vis, 0.0, 1.0));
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

        // Smooth emergence response: tight diamond-ring brilliance right at First Light (vis ~ 0.04..0.52)
        float visCurve = spow(clamp(uVisibility, 0.0, 1.0), 1.18) * uIntensity;
        float firstLight = sin(clamp(uVisibility * 2.1, 0.0, 1.0) * 3.14159265);
        float diamondPeak = firstLight * firstLight;

        // Physically smooth radial falloff + pinpoint incandescent core (zero cheap circular halos!)
        float corePinpoint = exp(-r * 22.0) * (0.72 + diamondPeak * 0.95);
        float softScatter = exp(-r * 6.8) * 0.46 + exp(-r * 3.4) * 0.14;
        float angle = atan(p.y, p.x);

        // Delicate 6-point optical diffraction starburst that kisses the horizon at First Light
        float fineStar = spow(abs(cos(angle * 3.0 + 0.18)), 36.0) * exp(-r * 4.4) * (0.14 + diamondPeak * 0.36);
        // Whisper-thin cinema anamorphic horizontal lens streak that ignites gracefully during limb kiss!
        float anamorphicCore = exp(-abs(p.y) * 58.0) * exp(-abs(p.x) * 2.1) * (0.28 + diamondPeak * 0.92);
        float anamorphicSoft = exp(-abs(p.y) * 20.0) * exp(-abs(p.x) * 3.0) * (0.10 + diamondPeak * 0.34);
        float shimmer = 0.98 + 0.02 * sin(uTime * 1.1 + angle * 3.0);

        vec3 coreCol = vec3(1.0, 0.96, 0.88);
        vec3 outerCol = vec3(0.98, 0.64, 0.28);
        vec3 glintCol = mix(vec3(0.92, 0.95, 1.0), vec3(1.0, 0.86, 0.60), 0.55 + firstLight * 0.45);

        vec3 col = mix(outerCol, coreCol, exp(-r * 5.0)) * (corePinpoint + softScatter + fineStar) * shimmer;
        col += glintCol * (anamorphicCore + anamorphicSoft) * 0.68;

        float edgeFade = smoothstep(1.0, 0.52, r);
        col *= edgeFade * visCurve;

        gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(5.0)), clamp(max(col.r, max(col.g, col.b)), 0.0, 1.0));
        ${LOGDEPTH_FRAG}
      }
    `,
  });
}
