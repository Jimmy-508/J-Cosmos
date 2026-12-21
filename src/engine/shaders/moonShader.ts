import * as THREE from 'three';

/**
 * Cinema-grade Lunar Surface Shader:
 * - Oren-Nayar dusty regolith scattering (powdery lunar backscatter instead of plastic Phong)
 * - Micro-relief crater normal perturbation derived from luminance gradients along the terminator
 * - Real-time Earth shadow projection (lunar eclipse umbra with subtle coppery-red Rayleigh tint)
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
      uniform vec3 uEarthPos;
      uniform float uEarthRadius;
      uniform float uSunAngularRadius;

      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      // Oren-Nayar diffuse BRDF for rough dusty regolith (sigma ~ 0.85 rad)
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

        vec3 albedo = texture2D(uMap, vUv).rgb;
        float h = dot(albedo, vec3(0.33, 0.34, 0.33));

        // Crisp crater terrain relief via local surface gradient
        vec3 dpdx = dFdx(vWorldPos);
        vec3 dpdy = dFdy(vWorldPos);
        float dhdx = dFdx(h);
        float dhdy = dFdy(h);
        vec3 surfGrad = dhdx * cross(dpdy, N) + dhdy * cross(N, dpdx);
        vec3 N_crater = normalize(N - surfGrad * 0.85);

        float ndotlBase = dot(N, L);
        float diff = orenNayar(N_crater, L, V, 0.88);
        // Shadow crispness along the lunar terminator
        float terminatorMask = smoothstep(-0.025, 0.055, ndotlBase);
        diff *= terminatorMask;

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
            // Subtle coppery-red atmospheric refraction inside Earth's umbra (Blood Moon)
            vec3 bloodTint = vec3(0.18, 0.045, 0.02);
            eclipseTint = mix(bloodTint, vec3(1.0), litFactor);
          }
        }

        // Faint earthshine on the dark side so lunar silhouette has gentle presence
        vec3 earthshine = albedo * vec3(0.015, 0.018, 0.024);
        vec3 col = albedo * diff * 1.28 * eclipseTint + earthshine;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}
