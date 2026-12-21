import * as THREE from 'three';

const NOISE_GLSL = /* glsl */ `
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 1.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(
    i.z + vec4(0.0, i1.z, i2.z, 1.0))
    + i.y + vec4(0.0, i1.y, i2.y, 1.0))
    + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}

float fbm(vec3 p) {
  float f = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 4; i++) {
    f += amp * snoise(p);
    p *= 2.05;
    amp *= 0.5;
  }
  return f;
}
`;

/**
 * Cinema-grade Solar Photosphere Shader:
 * - Animated 3D plasma convection & solar granulation blended with real photosphere texture
 * - Physical Eddington-Barbier limb darkening so the Sun displays fiery golden-amber texture
 *   instead of blowing out into a flat overexposed white ball.
 */
export function createSunPhotosphereMaterial(sunMap: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: sunMap },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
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
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vLocalPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      ${NOISE_GLSL}

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float mu = max(dot(N, V), 0.0);

        // Domain-warped 3D plasma convection (seamless across sphere)
        float t = uTime * 0.045;
        vec3 q = vLocalPos * 3.8;
        float warp = fbm(q + vec3(t, -t * 0.7, t * 0.4));
        float gran = fbm(vLocalPos * 9.5 + vec3(warp * 1.4) + vec3(-t * 1.1, t * 0.6, 0.0));
        float fine = snoise(vLocalPos * 22.0 + vec3(t * 1.8));

        // Base photosphere texture blended with live granulation
        vec2 flowUv = vUv + vec2(warp * 0.008, gran * 0.006);
        vec3 texCol = texture2D(uMap, flowUv).rgb;
        float texLum = dot(texCol, vec3(0.3, 0.55, 0.15));

        float plasma = clamp(0.55 * texLum + 0.35 * (gran * 0.5 + 0.5) + 0.15 * (fine * 0.5 + 0.5), 0.0, 1.0);
        // Occasional sunspot umbra depression
        float spotField = snoise(vLocalPos * 4.2 + vec3(0.0, t * 0.15, 0.0));
        float sunspot = smoothstep(0.68, 0.85, spotField) * (1.0 - abs(vLocalPos.y) * 1.6);
        plasma *= (1.0 - clamp(sunspot, 0.0, 0.75) * 0.62);

        // Physically inspired Eddington-Barbier limb darkening (warm crimson-orange rim, rich amber-gold center)
        float limb = pow(mu, 0.56);
        vec3 deepRed = vec3(0.64, 0.14, 0.015);
        vec3 richOrange = vec3(1.06, 0.40, 0.05);
        vec3 warmGold = vec3(1.32, 0.80, 0.24);
        vec3 brightCore = vec3(1.42, 1.10, 0.58);

        vec3 col = mix(deepRed, richOrange, smoothstep(0.06, 0.42, plasma));
        col = mix(col, warmGold, smoothstep(0.36, 0.74, plasma));
        col = mix(col, brightCore, smoothstep(0.68, 0.98, plasma) * limb);

        // Apply limb darkening + subtle bright chromosphere edge glow
        col *= mix(0.42, 0.98, limb);
        float chromo = pow(1.0 - mu, 4.0) * (0.45 + 0.55 * (gran * 0.5 + 0.5));
        col += vec3(1.05, 0.32, 0.04) * chromo * 0.58;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

/**
 * Volumetric Solar Corona Shell (outer BackSide sphere around the Sun).
 */
export function createSunCoronaMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.BackSide,
    uniforms: {
      uTime: { value: 0 },
      uOcclusion: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vLocalPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vLocalPos = normalize(position);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOcclusion;
      varying vec3 vLocalPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      ${NOISE_GLSL}

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        // For BackSide sphere, dot(N, -V) is positive at center and 0 at outer rim
        float rim = clamp(dot(-N, V), 0.0, 1.0);
        float glow = pow(rim, 3.2);

        float streamer = snoise(vLocalPos * 5.0 + vec3(uTime * 0.04, -uTime * 0.03, uTime * 0.02)) * 0.5 + 0.5;
        float fine = snoise(vLocalPos * 11.0 - vec3(uTime * 0.07)) * 0.5 + 0.5;
        float intensity = glow * (0.68 + 0.32 * streamer + 0.14 * fine);

        // Attenuate gracefully when occluded by a planet/moon
        float vis = mix(1.0, 0.25, uOcclusion);
        vec3 col = mix(vec3(0.95, 0.36, 0.06), vec3(1.15, 0.78, 0.32), pow(rim, 1.8));
        gl_FragColor = vec4(col * intensity * 0.85 * vis, clamp(intensity * vis, 0.0, 1.0));
      }
    `,
  });
}

/**
 * Cinema-grade Solar Lens Flare & Radial Halo Billboard.
 * Automatically modulates intensity & warm anamorphic streak based on real-time planetary occlusion (`uOcclusion`).
 */
export function createSunFlareMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uOcclusion: { value: 0 }, // 0 = full Sun visible, 1 = completely eclipsed
      uIntensity: { value: 1.0 },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOcclusion;
      uniform float uIntensity;
      uniform float uTime;
      varying vec2 vUv;

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;

        float visibility = pow(max(0.0, 1.0 - uOcclusion), 1.65) * uIntensity;
        if (visibility < 0.002) discard;

        // Soft inverse-power radial solar halo
        float halo = exp(-r * 5.2) * 0.58 + exp(-r * 14.0) * 0.45;
        // Subtle 6-point diffraction spikes + restrained cinema anamorphic horizontal streak
        float angle = atan(p.y, p.x);
        float rays = pow(abs(cos(angle * 3.0 + 0.15)), 18.0) * exp(-r * 3.6) * 0.22;
        float anamorphic = exp(-abs(p.y) * 26.0) * exp(-abs(p.x) * 2.6) * 0.28;
        float shimmer = 0.96 + 0.04 * sin(uTime * 1.4 + angle * 4.0);

        vec3 coreCol = vec3(1.0, 0.90, 0.72);
        vec3 outerCol = vec3(0.95, 0.54, 0.20);
        vec3 streakCol = vec3(0.75, 0.84, 1.0);

        vec3 col = mix(outerCol, coreCol, exp(-r * 4.0)) * (halo + rays) * shimmer;
        col += streakCol * anamorphic * 0.55;

        // Smooth edge feathering so quad boundary is completely invisible
        float edgeFade = smoothstep(1.0, 0.65, r);
        col *= edgeFade * visibility;

        gl_FragColor = vec4(col, clamp(length(col), 0.0, 1.0));
      }
    `,
  });
}
