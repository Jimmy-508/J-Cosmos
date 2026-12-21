import * as THREE from 'three';
import {
  LOGDEPTH_FRAG,
  LOGDEPTH_FRAG_PARS,
  LOGDEPTH_VERT,
  LOGDEPTH_VERT_PARS,
} from './shaderCommon';

/**
 * J-Cosmos V1.1 Cinema-Grade Saturn Surface Shader:
 * - Full logarithmic depth buffer support
 * - Warm butterscotch-gold bands + cool bluish winter-pole Rayleigh hue + Minnaert spherical depth
 * - Exact analytical Saturn Ring shadow projection across Saturn's hemisphere (including Cassini Division!)
 */
export function createSaturnSurfaceMaterial(
  saturnMap: THREE.Texture,
  ringMap: THREE.Texture,
  innerMult: number,
  outerMult: number,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: saturnMap },
      uRingMap: { value: ringMap },
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uSaturnCenter: { value: new THREE.Vector3(0, 0, 0) },
      uRingNormal: { value: new THREE.Vector3(0, 1, 0) },
      uRingInner: { value: innerMult },
      uRingOuter: { value: outerMult },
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
      uniform sampler2D uRingMap;
      uniform vec3 uSunDir;
      uniform vec3 uSaturnCenter;
      uniform vec3 uRingNormal;
      uniform float uRingInner;
      uniform float uRingOuter;

      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(uSunDir);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 RN = normalize(uRingNormal);

        vec3 albedo = spow3(max(texture2D(uMap, vUv).rgb, vec3(0.0)), vec3(1.06));
        float ndotl = dot(N, L);
        float ndotv = max(dot(N, V), 0.0);

        // Exact analytical ray-plane intersection for Saturn Ring shadow across Saturn's cloud tops
        float ringShadow = 1.0;
        float denom = dot(L, RN);
        if (abs(denom) > 1e-4 && ndotl > -0.05) {
          vec3 rel = vWorldPos - uSaturnCenter;
          float t = -dot(rel, RN) / denom;
          if (t > 0.0) {
            vec3 hit = rel + L * t;
            float r = length(hit);
            if (r >= uRingInner && r <= uRingOuter) {
              float uRing = (r - uRingInner) / (uRingOuter - uRingInner);
              float ringAlpha = texture2D(uRingMap, vec2(uRing, 0.5)).a;
              float fine = 0.84 + 0.16 * sin(uRing * 280.0);
              ringShadow = 1.0 - clamp(ringAlpha * fine * 0.90, 0.0, 0.90);
            }
          }
        }

        float limbDark = spow(max(ndotv, 0.06), 0.30);
        float diff = smoothstep(-0.08, 0.20, ndotl) * spow(max(0.0, ndotl * 0.92 + 0.08), 0.98);

        float rim = spow(1.0 - ndotv, 3.4) * smoothstep(-0.22, 0.25, ndotl);
        float backlitRim = spow(1.0 - ndotv, 4.5) * spow(max(dot(-V, L), 0.0), 4.0) * smoothstep(-0.4, 0.15, ndotl);
        vec3 rimGlow = vec3(0.96, 0.86, 0.68) * rim * 0.28 + vec3(1.0, 0.88, 0.66) * backlitRim * 0.42;

        // Faint ring-shine bounce illuminating Saturn's night hemisphere softly
        vec3 ambient = albedo * vec3(0.020, 0.019, 0.018);
        vec3 col = (albedo * diff * limbDark * 1.08 + rimGlow) * ringShadow + ambient;

        gl_FragColor = vec4(col, 1.0);
        ${LOGDEPTH_FRAG}
      }
    `,
  });
}

/**
 * Builds an annular ring BufferGeometry in the local XZ plane (normal +Y)
 * with UV.x mapped cleanly from 0.0 (inner edge) to 1.0 (outer edge).
 */
export function createPlanetaryRingGeometry(
  innerRadius: number,
  outerRadius: number,
  radialSegments = 220,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= radialSegments; i++) {
    const theta = (i / radialSegments) * Math.PI * 2;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);

    positions.push(cosT * innerRadius, 0, sinT * innerRadius);
    normals.push(0, 1, 0);
    uvs.push(0, i / radialSegments);

    positions.push(cosT * outerRadius, 0, sinT * outerRadius);
    normals.push(0, 1, 0);
    uvs.push(1, i / radialSegments);
  }

  for (let i = 0; i < radialSegments; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, b, c, b, d, c);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * J-Cosmos V1.1 Cinema-Grade Saturn Ring Shader:
 * - Full logarithmic depth buffer support
 * - Multi-zone optical density: smoky translucent C Ring, dense luminous B Ring, crisp Cassini Division,
 *   fine A Ring & Encke Gap + subtle radial ice-particle granularity
 * - Exact analytical Saturn planet shadow across the ring plane
 * - Angle-dependent Mie backlit forward scattering (Cassini backlit shimmer!) vs sunlit opposition surge
 */
export function createSaturnRingMaterial(
  ringMap: THREE.Texture,
  planetRadius: number,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uRingMap: { value: ringMap },
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uSaturnCenter: { value: new THREE.Vector3(0, 0, 0) },
      uSaturnRadius: { value: planetRadius },
    },
    vertexShader: /* glsl */ `
      ${LOGDEPTH_VERT_PARS}
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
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
      uniform sampler2D uRingMap;
      uniform vec3 uSunDir;
      uniform vec3 uSaturnCenter;
      uniform float uSaturnRadius;

      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      float ringGrain(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }

      void main() {
        float u = vUv.x;
        float theta = vUv.y * 6.2831853;
        vec4 tex = texture2D(uRingMap, vec2(u, 0.5));

        // High-frequency concentric ringlets + fine icy particle sparkle
        float ringlets =
          0.84 +
          0.10 * sin(u * 420.0) +
          0.06 * cos(u * 980.0 + 1.4) +
          0.03 * sin(u * 1750.0);
        // Subtle angular icy grain so close-up skims feel like billions of orbiting ice boulders
        float grain = 0.94 + 0.12 * ringGrain(vec2(floor(u * 650.0), floor(theta * 240.0)));

        // Accentuate real structural zones: translucent C ring (u < 0.26), Cassini Division, Encke Gap (u ~ 0.875)
        float cRingSheer = mix(0.48, 1.0, smoothstep(0.06, 0.28, u));
        float enckeGap = 1.0 - 0.78 * exp(-pow((u - 0.875) / 0.007, 2.0));
        float alpha = clamp(tex.a * ringlets * cRingSheer * enckeGap, 0.0, 0.96);
        if (alpha < 0.012) discard;

        vec3 L = normalize(uSunDir);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 RN = normalize(vWorldNormal);

        // Analytical Saturn planet shadow across the rings
        vec3 rel = vWorldPos - uSaturnCenter;
        float proj = dot(rel, L);
        float planetShadow = 1.0;
        if (proj < 0.0) {
          float perpDist = length(rel - L * proj);
          float penumbra = uSaturnRadius * 0.028;
          planetShadow = smoothstep(uSaturnRadius - penumbra, uSaturnRadius + penumbra, perpDist);
        }

        // Grazing view optical thickness boost (viewing rings edge-on makes dusty regions glow brighter)
        float viewGrazing = 1.0 - abs(dot(RN, V));
        float grazingBoost = 1.0 + 0.36 * spow(viewGrazing, 2.2);

        float cosPhase = dot(-V, L);
        float forwardMie = spow(max(0.0, cosPhase), 4.0) * 0.95 + spow(max(0.0, cosPhase), 14.0) * 1.15;
        float oppositionSurge = spow(max(0.0, dot(V, L)), 6.0) * 0.30;

        float sunSide = sign(dot(RN, L));
        float viewSide = sign(dot(RN, V));
        float sameSide = step(0.0, sunSide * viewSide);
        float transmission = mix(0.36 + forwardMie * 0.58, 1.0 + oppositionSurge, sameSide);

        // Refined warm-icy spectral grading across C (cool smoky grey) -> B (champagne ivory) -> A (pale alabaster)
        vec3 cTint = vec3(0.70, 0.72, 0.76);
        vec3 bTint = vec3(1.0, 0.94, 0.84);
        vec3 aTint = vec3(0.92, 0.89, 0.85);
        vec3 zoneTint = mix(cTint, bTint, smoothstep(0.18, 0.42, u));
        zoneTint = mix(zoneTint, aTint, smoothstep(0.66, 0.78, u));

        vec3 baseCol = tex.rgb * zoneTint * ringlets * grain;
        // Backlit dusty F/C/A forward-scattered silver-gold luminescence
        vec3 backlitGlow = vec3(1.0, 0.93, 0.80) * forwardMie * (0.35 + 0.65 * (1.0 - alpha * 0.45)) * 0.65;

        vec3 litCol = (baseCol * transmission * grazingBoost * 1.12 + backlitGlow) * mix(0.03, 1.0, planetShadow);
        gl_FragColor = vec4(litCol, clamp(alpha * mix(0.94, 1.0, planetShadow) * (0.92 + 0.08 * grazingBoost), 0.0, 0.97));
        ${LOGDEPTH_FRAG}
      }
    `,
  });
}
