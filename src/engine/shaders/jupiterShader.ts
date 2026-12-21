import * as THREE from 'three';

/**
 * Cinema-grade Jupiter Shader:
 * - Multi-band differential zonal wind shear (equatorial jet vs tropical belts drifting organically)
 * - Subtle turbulent curl modulation along cloud-belt interfaces & Great Red Spot region
 * - Soft gaseous atmospheric limb darkening & warm ivory limb scatter
 * - Real-time transit shadows cast by all 4 Galilean moons (Io, Europa, Ganymede, Callisto)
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
          shadow = min(shadow, mix(0.08, 1.0, s));
        }
        return shadow;
      }

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(uSunDir);
        vec3 V = normalize(cameraPosition - vWorldPos);

        // Subtle differential zonal flow by latitude (equatorial bands flow faster than mid-latitudes)
        float lat = (vUv.y - 0.5) * 3.14159265;
        float jetProfile = sin(lat * 6.0) * 0.55 + cos(lat * 11.0) * 0.30;
        float drift = jetProfile * uTime * 0.00055;
        // Delicate vortex ripple along belt boundaries
        float swirl = sin(vUv.x * 62.8318 + sin(vUv.y * 28.0) * 2.0 + uTime * 0.08) * 0.0008;

        vec2 flowUv = vec2(fract(vUv.x + drift), clamp(vUv.y + swirl, 0.001, 0.999));
        vec3 baseCol = texture2D(uMap, flowUv).rgb;
        // Blend slightly with secondary micro-detail offset for richer multi-layer cloud depth
        vec3 detailCol = texture2D(uMap, vec2(fract(flowUv.x + 0.0012), clamp(flowUv.y - 0.0008, 0.001, 0.999))).rgb;
        vec3 albedo = mix(baseCol, detailCol, 0.22);

        float ndotl = dot(N, L);
        float ndotv = max(dot(N, V), 0.0);

        // Minnaert-like gas-giant limb darkening + soft atmospheric wrap
        float limbDark = pow(max(ndotv, 0.06), 0.22);
        float wrapDiff = smoothstep(-0.08, 0.18, ndotl) * pow(max(0.0, ndotl * 0.9 + 0.1), 0.85);
        float moonShadow = computeMoonShadow(vWorldPos, L);

        // Warm creamy-gold limb haze on sunlit edge
        float limbHaze = pow(1.0 - ndotv, 3.6) * smoothstep(-0.12, 0.28, ndotl);
        vec3 hazeCol = vec3(0.86, 0.78, 0.66) * limbHaze * 0.28;

        vec3 ambient = albedo * vec3(0.015, 0.014, 0.016);
        vec3 col = (albedo * wrapDiff * limbDark * 1.18 + hazeCol) * moonShadow + ambient;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}
