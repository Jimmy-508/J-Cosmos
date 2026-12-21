import * as THREE from 'three';

/**
 * Cinema-grade Saturn Surface Shader:
 * - Warm creamy-gold gas giant banding with subtle polar hue shift
 * - Exact analytical Saturn Ring shadow cast across Saturn's hemisphere (sampling uRingMap
 *   at the exact solar ray-plane intersection so Cassini Division & ringlets cast real shadows!)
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

        vec3 albedo = texture2D(uMap, vUv).rgb;
        float ndotl = dot(N, L);
        float ndotv = max(dot(N, V), 0.0);

        // Analytical ray-plane intersection from surface point along L toward Saturn's equatorial ring plane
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
              // Add fine ringlet opacity modulation
              float fine = 0.85 + 0.15 * sin(uRing * 240.0);
              ringShadow = 1.0 - clamp(ringAlpha * fine * 0.88, 0.0, 0.88);
            }
          }
        }

        float limbDark = pow(max(ndotv, 0.08), 0.20);
        float diff = smoothstep(-0.08, 0.18, ndotl) * pow(max(0.0, ndotl * 0.92 + 0.08), 0.88);

        // Soft golden-butterscotch atmospheric limb scatter
        float rim = pow(1.0 - ndotv, 3.4) * smoothstep(-0.15, 0.25, ndotl);
        vec3 rimGlow = vec3(0.95, 0.86, 0.68) * rim * 0.30;

        vec3 ambient = albedo * vec3(0.016, 0.015, 0.014);
        vec3 col = (albedo * diff * limbDark * 1.15 + rimGlow) * ringShadow + ambient;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

/**
 * Builds an annular ring BufferGeometry in the local XZ plane (normal +Y)
 * with UV.x cleanly mapped from 0.0 (inner edge) to 1.0 (outer edge).
 */
export function createPlanetaryRingGeometry(
  innerRadius: number,
  outerRadius: number,
  radialSegments = 180,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= radialSegments; i++) {
    const theta = (i / radialSegments) * Math.PI * 2;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);

    // Inner vertex (u = 0)
    positions.push(cosT * innerRadius, 0, sinT * innerRadius);
    normals.push(0, 1, 0);
    uvs.push(0, i / radialSegments);

    // Outer vertex (u = 1)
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
 * Cinema-grade Saturn Ring Shader:
 * - Multi-band ring albedo & transparency enhanced with high-frequency concentric ringlets
 * - Exact analytical Saturn sphere shadow cast sharply across the rings
 * - Physically inspired backlit Mie forward-scattering (rings glow luminously when viewed against the Sun!)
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
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uRingMap;
      uniform vec3 uSunDir;
      uniform vec3 uSaturnCenter;
      uniform float uSaturnRadius;

      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      void main() {
        float u = vUv.x;
        vec4 tex = texture2D(uRingMap, vec2(u, 0.5));

        // High-frequency radial ringlet structure (Cassini Division & Encke micro-grooves)
        float microGrooves =
          0.86 +
          0.09 * sin(u * 380.0) +
          0.05 * cos(u * 890.0 + 1.2);
        // Subtle Encke gap accent near outer A ring (u ~ 0.87)
        float enckeGap = 1.0 - 0.72 * exp(-pow((u - 0.875) / 0.008, 2.0));
        float alpha = clamp(tex.a * microGrooves * enckeGap, 0.0, 0.96);
        if (alpha < 0.015) discard;

        vec3 L = normalize(uSunDir);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 RN = normalize(vWorldNormal);

        // Analytical Saturn planet shadow cast onto the ring plane
        vec3 rel = vWorldPos - uSaturnCenter;
        float proj = dot(rel, L);
        float planetShadow = 1.0;
        if (proj < 0.0) {
          // Point is on the antisolar side of Saturn — check cylinder distance from Sun-Saturn axis
          float perpDist = length(rel - L * proj);
          float penumbra = uSaturnRadius * 0.035;
          planetShadow = smoothstep(uSaturnRadius - penumbra, uSaturnRadius + penumbra, perpDist);
        }

        // Viewing phase angle: forward scattering when looking toward Sun through ice particles!
        float cosPhase = dot(-V, L);
        float forwardScatter = pow(max(0.0, cosPhase), 5.0) * 0.85 + pow(max(0.0, cosPhase), 18.0) * 0.95;
        // Backscatter opposition surge (Seeliger effect when Sun is behind viewer)
        float oppositionSurge = pow(max(0.0, dot(V, L)), 6.0) * 0.28;

        // Transmitted illumination when viewing unlit face of translucent rings
        float sunSide = sign(dot(RN, L));
        float viewSide = sign(dot(RN, V));
        float sameSide = step(0.0, sunSide * viewSide);
        float sideTransmission = mix(0.42 + forwardScatter * 0.45, 1.0 + oppositionSurge, sameSide);

        // Subtle warm-icy color grading across C/B/A rings
        vec3 ringTint = mix(vec3(0.76, 0.74, 0.72), vec3(1.0, 0.95, 0.86), smoothstep(0.18, 0.55, u));
        vec3 baseCol = tex.rgb * ringTint * microGrooves;
        vec3 backlitGlow = vec3(1.0, 0.92, 0.78) * forwardScatter * (1.0 - alpha * 0.45) * 0.65;

        vec3 litCol = (baseCol * sideTransmission * 1.15 + backlitGlow) * mix(0.04, 1.0, planetShadow);
        gl_FragColor = vec4(litCol, alpha * mix(0.95, 1.0, planetShadow));
      }
    `,
  });
}
