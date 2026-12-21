import * as THREE from 'three';
import {
  LOGDEPTH_FRAG,
  LOGDEPTH_FRAG_PARS,
  LOGDEPTH_VERT,
  LOGDEPTH_VERT_PARS,
  SIMPLEX_3D_GLSL,
} from './shaderCommon';

/**
 * J-Cosmos V1.1 Cinema-Grade Earth Surface Shader:
 * - Full logarithmic depth buffer support (zero depth mismatch with standard meshes)
 * - Hardware seamless UV wrapping (zero fract() seam/mip artifacts)
 * - Soft multi-hue Rayleigh sunrise/sunset terminator (warm ivory -> amber-gold -> cobalt twilight)
 * - Sculptural moonlit/starlit night hemisphere (retains natural continent/ocean depth!)
 * - Crisp glowing warm-gold city lights with cloud occlusion & subtle atmospheric bloom
 * - Ocean Fresnel sunglint & real-time lunar eclipse shadow
 */
export function createEarthSurfaceMaterial(
  dayMap: THREE.Texture,
  nightMap: THREE.Texture,
  cloudMap: THREE.Texture,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uDayMap: { value: dayMap },
      uNightMap: { value: nightMap },
      uCloudMap: { value: cloudMap },
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uCloudOffset: { value: 0 },
      uEclipseOccluderPos: { value: new THREE.Vector3(1e9, 0, 0) },
      uEclipseOccluderRadius: { value: 0 },
      uSunAngularRadius: { value: 0.00465 },
    },
    vertexShader: /* glsl */ `
      ${LOGDEPTH_VERT_PARS}
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying vec3 vLocalPos;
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
      uniform sampler2D uDayMap;
      uniform sampler2D uNightMap;
      uniform sampler2D uCloudMap;
      uniform vec3 uSunDir;
      uniform float uCloudOffset;
      uniform vec3 uEclipseOccluderPos;
      uniform float uEclipseOccluderRadius;
      uniform float uSunAngularRadius;

      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying vec3 vLocalPos;

      float computeEclipseFactor(vec3 worldPos, vec3 sunDir) {
        if (uEclipseOccluderRadius <= 0.0) return 1.0;
        vec3 toOcc = uEclipseOccluderPos - worldPos;
        float proj = dot(toOcc, sunDir);
        if (proj <= 0.0) return 1.0;
        vec3 perp = toOcc - sunDir * proj;
        float dist = length(perp);
        float penumbra = uEclipseOccluderRadius + proj * uSunAngularRadius * 1.8;
        float umbra = max(0.0, uEclipseOccluderRadius - proj * uSunAngularRadius * 0.8);
        return smoothstep(umbra, penumbra, dist);
      }

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(uSunDir);
        vec3 V = normalize(cameraPosition - vWorldPos);

        vec3 dayCol = texture2D(uDayMap, vUv).rgb;
        vec3 nightCol = texture2D(uNightMap, vUv).rgb;
        vec2 cloudUv = vec2(vUv.x + uCloudOffset, vUv.y);
        float cloudCover = texture2D(uCloudMap, cloudUv).r;

        // Ocean mask derived from Blue Marble chromaticity (deep oceans have strong blue dominance)
        float maxRG = max(dayCol.r, dayCol.g);
        float blueExcess = dayCol.b - maxRG;
        float oceanMask = smoothstep(0.022, 0.095, blueExcess) * smoothstep(0.46, 0.24, dayCol.r);
        float iceMask = smoothstep(0.62, 0.78, min(dayCol.r, min(dayCol.g, dayCol.b)));
        oceanMask *= (1.0 - iceMask);

        // Safe landmass micro-relief via 4-tap UV luminance gradient (zero dFdx NaN artifacts on mobile!)
        vec2 du = vec2(0.0005, 0.0);
        vec2 dv = vec2(0.0, 0.0005);
        float hL = dot(texture2D(uDayMap, vUv - du).rgb, vec3(0.3, 0.55, 0.15));
        float hR = dot(texture2D(uDayMap, vUv + du).rgb, vec3(0.3, 0.55, 0.15));
        float hD = dot(texture2D(uDayMap, vec2(vUv.x, max(0.001, vUv.y - dv.y))).rgb, vec3(0.3, 0.55, 0.15));
        float hU = dot(texture2D(uDayMap, vec2(vUv.x, min(0.999, vUv.y + dv.y))).rgb, vec3(0.3, 0.55, 0.15));
        vec3 upRef = abs(N.y) < 0.96 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
        vec3 T = normalize(cross(upRef, N));
        vec3 B = cross(N, T);
        float reliefScale = (1.0 - oceanMask) * 1.15;
        vec3 N_bumped = normalize(N + (T * (hL - hR) + B * (hD - hU)) * reliefScale);

        float ndotlRaw = dot(N, L);
        float ndotl = dot(N_bumped, L);
        float ndotv = max(dot(N, V), 0.0);
        float eclipse = computeEclipseFactor(vWorldPos, L);

        // Smooth, wide atmospheric twilight wrap (avoids abrupt harsh line between day & night)
        float dayEnvelope = smoothstep(-0.14, 0.26, ndotlRaw);
        float directDiff = spow(max(0.0, ndotl * 0.88 + 0.12), 1.05) * dayEnvelope;

        // Soft cloud shadow projected slightly anti-solar onto surface
        vec2 shadowUv = vec2(cloudUv.x - 0.0016, clamp(cloudUv.y + 0.0010, 0.0, 1.0));
        float cloudShadow = 1.0 - texture2D(uCloudMap, shadowUv).r * 0.34 * smoothstep(0.0, 0.30, ndotlRaw);

        // Ocean Fresnel specular sunglint (NaN-safe even when L == -V!)
        vec3 H = safeNorm(L + V, N);
        float ndoth = max(dot(N, H), 0.0);
        float fresnel = spow(1.0 - ndotv, 4.2);
        float specSharp = spow(ndoth, 84.0) * 0.55;
        float specBroad = spow(ndoth, 18.0) * 0.14;
        vec3 oceanSpec = vec3(1.0, 0.92, 0.80) * (specSharp + specBroad) * oceanMask
          * (1.0 - cloudCover * 0.86) * smoothstep(-0.04, 0.20, ndotlRaw) * (0.42 + 0.58 * fresnel);

        // Multi-band Rayleigh sunrise/sunset twilight scattering across the terminator (delicate, authentic!)
        float goldenZone = exp(-pow((ndotlRaw - 0.015) / 0.088, 2.0));
        float crimsonZone = exp(-pow((ndotlRaw + 0.045) / 0.078, 2.0));
        vec3 twilightGlow =
          vec3(1.0, 0.54, 0.22) * goldenZone * 0.16 +
          vec3(0.68, 0.22, 0.20) * crimsonZone * 0.09;

        // Aerial perspective: Earth's blue atmosphere subtly wraps sunlit limb
        float limbFactor = spow(1.0 - ndotv, 2.6);
        vec3 dayAtmosInscatter = mix(vec3(0.20, 0.52, 0.96), vec3(0.95, 0.62, 0.34), goldenZone * 0.55)
          * limbFactor * smoothstep(-0.18, 0.28, ndotlRaw) * 0.42;

        vec3 litDay = (dayCol * directDiff * cloudShadow * 1.14 + oceanSpec + twilightGlow * (0.28 + 0.72 * (1.0 - oceanMask))) * eclipse
          + dayAtmosInscatter * eclipse;

        // Night hemisphere: preserve subtle moonlit/starlit 3D relief
        float nightMask = smoothstep(0.10, -0.20, ndotlRaw);
        float nightRelief = 0.65 + 0.35 * max(dot(N_bumped, safeNorm(V + vec3(0.2, 0.4, 0.1), N)), 0.0);
        vec3 nightEarthshine = dayCol * vec3(0.036, 0.052, 0.088) * nightRelief * nightMask;
        vec3 nightLimb = vec3(0.055, 0.11, 0.22) * spow(1.0 - ndotv, 3.2) * nightMask * 0.55;

        // Nighttime incandescent city lights (NaN-safe spow3 prevents Bloom black-box bug!)
        float cityMask = smoothstep(0.06, -0.16, ndotlRaw) * (1.0 - cloudCover * 0.60);
        vec3 cityRaw = max(nightCol - vec3(0.028), vec3(0.0));
        vec3 cityGlow = spow3(cityRaw, vec3(1.12)) * step(vec3(0.001), cityRaw) * vec3(1.52, 1.12, 0.66) * 1.65;

        vec3 finalCol = clamp(litDay + nightEarthshine + nightLimb + cityGlow * cityMask, vec3(0.0), vec3(6.0));
        gl_FragColor = vec4(finalCol, 1.0);
        ${LOGDEPTH_FRAG}
      }
    `,
  });
}

/**
 * Cinema-Grade Independent Earth Cloud Layer:
 * - Seamless repeating UV drift with gentle zonal wind shear
 * - Warm copper-amber sunrise/sunset cloud edges along the terminator
 * - Sculptural cool moonlit clouds + subtle warm city-light underglow on the night side
 */
export function createEarthCloudMaterial(
  cloudMap: THREE.Texture,
  nightMap: THREE.Texture,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uCloudMap: { value: cloudMap },
      uNightMap: { value: nightMap },
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uCloudOffset: { value: 0 },
      uTime: { value: 0 },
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
      uniform sampler2D uCloudMap;
      uniform sampler2D uNightMap;
      uniform vec3 uSunDir;
      uniform float uCloudOffset;
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(uSunDir);
        vec3 V = normalize(cameraPosition - vWorldPos);

        // Gentle latitude-dependent zonal shear without fract() mip discontinuities
        float shear = sin(vUv.y * 12.566 + uTime * 0.022) * 0.0020;
        vec2 uv1 = vec2(vUv.x + uCloudOffset + shear, vUv.y);
        vec2 uv2 = vec2(vUv.x + uCloudOffset * 1.15 - shear * 0.55, clamp(vUv.y + 0.0012 * cos(uTime * 0.018 + vUv.x * 16.0), 0.001, 0.999));
        float c1 = texture2D(uCloudMap, uv1).r;
        float c2 = texture2D(uCloudMap, uv2).r;
        float cloud = mix(c1, c2, 0.24);

        float alpha = smoothstep(0.08, 0.86, cloud) * 0.85;
        if (alpha < 0.01) discard;

        float ndotl = dot(N, L);
        float ndotv = max(dot(N, V), 0.0);
        float lit = smoothstep(-0.12, 0.26, ndotl);
        float sunsetBand = exp(-pow((ndotl - 0.005) / 0.115, 2.0));

        // Sunlit crisp cloud tops + warm apricot-gold terminator glow
        vec3 dayWhite = vec3(0.96, 0.97, 1.0) * (0.24 + 0.84 * max(0.0, ndotl));
        vec3 dawnTint = vec3(1.0, 0.48, 0.20) * sunsetBand * 0.68;

        // Subtle moonlit night clouds + faint warm city-light bounce beneath clouds over dense cities
        float nightMask = smoothstep(0.08, -0.18, ndotl);
        vec3 cityBounce = texture2D(uNightMap, vUv).rgb * vec3(0.55, 0.36, 0.16) * nightMask * 0.42;
        vec3 nightCloud = vec3(0.042, 0.058, 0.095) + cityBounce;

        vec3 col = mix(nightCloud, dayWhite, lit) + dawnTint;

        // Forward silver-lining scatter when viewing clouds near sunlit limb (NaN-safe!)
        float rim = spow(1.0 - ndotv, 2.8);
        float forward = spow(max(dot(-V, L), 0.0), 3.0);
        col += mix(vec3(0.58, 0.78, 1.0), vec3(1.0, 0.74, 0.46), sunsetBand) * rim * (lit * 0.18 + forward * 0.35);

        float outAlpha = alpha * mix(0.46, 1.0, lit + sunsetBand * 0.55);
        gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(4.0)), clamp(outAlpha, 0.0, 0.94));
        ${LOGDEPTH_FRAG}
      }
    `,
  });
}

/**
 * J-Cosmos V1.1 Multi-Band Optical-Path Earth Atmosphere Shader:
 * - Integrates optical depth through the spherical atmosphere shell along the view ray
 * - Produces genuine ISS-photography spectral transitions:
 *   deep indigo exosphere -> vivid cerulean day limb -> warm white-gold horizon -> rich amber-orange sunrise/sunset Mie scatter
 * - Naturally ignites with a cobalt-to-amber dawn arc as the Sun approaches from behind Earth's dark limb!
 */
export function createEarthAtmosphereMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.BackSide,
    uniforms: {
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uEarthCenter: { value: new THREE.Vector3(0, 0, 0) },
      uEarthRadius: { value: 1.75 },
      uAtmosRadius: { value: 1.88 },
    },
    vertexShader: /* glsl */ `
      ${LOGDEPTH_VERT_PARS}
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
        ${LOGDEPTH_VERT}
      }
    `,
    fragmentShader: /* glsl */ `
      ${LOGDEPTH_FRAG_PARS}
      uniform vec3 uSunDir;
      uniform vec3 uEarthCenter;
      uniform float uEarthRadius;
      uniform float uAtmosRadius;

      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      // Analytical ray-sphere intersection returning (tNear, tFar)
      vec2 raySphere(vec3 ro, vec3 rd, float r) {
        float b = dot(ro, rd);
        float c = dot(ro, ro) - r * r;
        float h = b * b - c;
        if (h < 0.0) return vec2(1e9, -1e9);
        h = sqrt(h);
        return vec2(-b - h, -b + h);
      }

      void main() {
        vec3 rd = normalize(vWorldPos - cameraPosition);
        vec3 ro = cameraPosition - uEarthCenter;
        vec3 L = normalize(uSunDir);

        vec2 hitAtmos = raySphere(ro, rd, uAtmosRadius);
        if (hitAtmos.y <= 0.0) discard;

        float tStart = max(0.0, hitAtmos.x);
        float tEnd = hitAtmos.y;

        // Clip ray against opaque Earth surface if intersecting the planet
        vec2 hitPlanet = raySphere(ro, rd, uEarthRadius * 0.997);
        bool hitsSurface = (hitPlanet.x > 0.0 && hitPlanet.x < tEnd);
        if (hitsSurface) {
          tEnd = hitPlanet.x;
        }

        float segLen = tEnd - tStart;
        if (segLen <= 0.0) discard;

        // 8-step optical-path integration with separate Rayleigh (high blue) & Mie (dense low golden-amber horizon) scale heights
        const int STEPS = 8;
        float dt = segLen / float(STEPS);
        float shellThickness = max(uAtmosRadius - uEarthRadius, 1e-4);

        vec3 accumRayleigh = vec3(0.0);
        vec3 accumMie = vec3(0.0);
        float accumNight = 0.0;

        float cosTheta = dot(rd, L);
        // Exact angular separation (radians) between view ray and Sun direction!
        // Because Earth's limb subtends ~25° (cos=0.90) from LEO, linear cosTheta would light up
        // the entire 360° limb uniformly white. Using exact angular distance localizes the fiery
        // golden-amber sunrise glow right at the Sun-limb contact focal point while preserving
        // a rich, cool sapphire-blue atmosphere along the rest of Earth's curved horizon!
        float angFromSun = acos(clamp(cosTheta, -1.0, 1.0));
        float sunContactFocus = exp(-pow(angFromSun / 0.105, 2.0));
        float sunAmberArc = exp(-pow(angFromSun / 0.215, 2.0));
        float limbBlueArc = exp(-pow(angFromSun / 0.56, 2.0));

        // Tightly focused Mie scattering right around the Sun contact point (zero full-ring white wash!)
        float gTight = 0.945;
        float gMid = 0.84;
        float mieTight = (1.0 - gTight * gTight) / max(0.010, spow(1.0 + gTight * gTight - 2.0 * gTight * cosTheta, 1.5)) * 0.044;
        float mieMid = (1.0 - gMid * gMid) / max(0.025, spow(1.0 + gMid * gMid - 2.0 * gMid * cosTheta, 1.5)) * 0.052;
        float miePhase = (mieTight + mieMid) * (0.20 + 0.80 * sunAmberArc);
        float rayleighPhase = 0.75 * (1.0 + cosTheta * cosTheta);

        // Horizon grazing boost stronger right at the dawn arc, gentle & restrained far from Sun
        vec3 midP = ro + rd * (0.5 * (tStart + tEnd));
        float minAltNorm = clamp((length(midP) - uEarthRadius) / shellThickness, 0.0, 1.0);
        float horizonBoost = 1.0 + (0.28 + 0.52 * sunContactFocus) * exp(-minAltNorm * 4.8);

        for (int i = 0; i < STEPS; i++) {
          float t = tStart + (float(i) + 0.5) * dt;
          vec3 p = ro + rd * t;
          float r = length(p);
          float hNorm = clamp((r - uEarthRadius) / shellThickness, 0.0, 1.0);

          float densityR = exp(-hNorm * 3.8);
          float densityM = exp(-hNorm * 10.2);

          vec3 pDir = p / max(r, 1e-5);
          float sunElev = dot(pDir, L);

          float sunVis = smoothstep(-0.24, 0.28, sunElev);
          float preDawnBand = exp(-pow((sunElev + 0.035) / 0.16, 2.0));
          float dawnCore = exp(-pow((sunElev + 0.005) / 0.10, 2.0));

          // Rich, saturated cool sapphire-cobalt Rayleigh palette (never washed out to white!)
          vec3 outerIndigo = vec3(0.03, 0.14, 0.78);
          vec3 midCerulean = vec3(0.10, 0.46, 0.98);
          vec3 lowerCyan = vec3(0.32, 0.72, 1.00);
          vec3 rayCol = mix(lowerCyan, midCerulean, smoothstep(0.04, 0.36, hNorm));
          rayCol = mix(rayCol, outerIndigo, smoothstep(0.32, 0.88, hNorm));

          // Localized fiery amber-orange sunrise band strictly centered at the Sun-atmosphere contact point
          vec3 lowRedOrange = vec3(0.98, 0.32, 0.07);
          vec3 lowGold = vec3(1.00, 0.68, 0.22);
          vec3 sunsetCol = mix(lowGold, lowRedOrange, smoothstep(0.08, 0.52, hNorm));

          // Blend warm amber ONLY within the localized sunrise contact arc; keep rest of limb cool sapphire!
          float localWarm = preDawnBand * sunAmberArc * (1.0 - hNorm * 0.56);
          vec3 localRay = mix(rayCol, sunsetCol, clamp(localWarm * 1.15, 0.0, 0.94));

          // Taper backlit limb luminance away from the Sun so Earth's silhouette doesn't glow as a uniform white ring!
          float backlitAtten = mix(1.0, 0.36 + 0.64 * limbBlueArc, smoothstep(0.55, 0.88, cosTheta));
          accumRayleigh += localRay * densityR * (sunVis * 0.86 + preDawnBand * (0.24 + 0.58 * sunAmberArc)) * backlitAtten * dt;

          // Concentrated molten amber-gold Mie forward scatter peaking right where Sun kisses Earth's edge
          vec3 mieTint = mix(vec3(1.00, 0.76, 0.38), vec3(1.00, 0.42, 0.10), preDawnBand * 0.76);
          accumMie += mieTint * densityM * (sunVis * 0.32 + preDawnBand * (0.45 + 0.95 * sunContactFocus) + dawnCore * sunContactFocus * 1.15) * dt;

          accumNight += densityR * (1.0 - sunVis) * dt;
        }

        float normScale = (1.0 / max(uEarthRadius * 0.52, 1e-5)) * horizonBoost;
        vec3 col =
          accumRayleigh * rayleighPhase * normScale * 0.92 +
          accumMie * miePhase * normScale * 1.48 +
          vec3(0.025, 0.090, 0.28) * accumNight * normScale * 0.16;

        if (hitsSurface) {
          col *= 0.44;
        }

        vec3 N = normalize(vWorldNormal);
        float outerFeather = smoothstep(0.0, 0.26, clamp(dot(-N, -rd), 0.0, 1.0));
        col *= outerFeather;

        // Chroma-preserving filmic rolloff: keeps deep sapphire blue rich while only the localized
        // Sun-contact peak reaches incandescent molten gold-white!
        float maxC = max(col.r, max(col.g, col.b));
        if (maxC > 0.001) {
          float mapped = maxC / (1.0 + maxC * (0.58 - 0.24 * sunContactFocus));
          col *= mapped / maxC;
        }

        float alpha = clamp(max(col.r, max(col.g, col.b)), 0.0, 1.0);
        if (alpha < 0.002) discard;

        gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(5.0)), alpha);
        ${LOGDEPTH_FRAG}
      }
    `,
  });
}

/**
 * Reusable Rayleigh-Mie Atmospheric Scattering Halo for Venus, Mars, Jupiter, Saturn, Uranus, Neptune.
 */
export function createAtmosphereMaterial(options: {
  dayColor: THREE.ColorRepresentation;
  twilightColor: THREE.ColorRepresentation;
  intensity: number;
  power: number;
}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.BackSide,
    uniforms: {
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uDayColor: { value: new THREE.Color(options.dayColor) },
      uTwilightColor: { value: new THREE.Color(options.twilightColor) },
      uIntensity: { value: options.intensity },
      uPower: { value: options.power },
    },
    vertexShader: /* glsl */ `
      ${LOGDEPTH_VERT_PARS}
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
        ${LOGDEPTH_VERT}
      }
    `,
    fragmentShader: /* glsl */ `
      ${LOGDEPTH_FRAG_PARS}
      uniform vec3 uSunDir;
      uniform vec3 uDayColor;
      uniform vec3 uTwilightColor;
      uniform float uIntensity;
      uniform float uPower;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(uSunDir);
        vec3 V = normalize(cameraPosition - vWorldPos);

        float edge = clamp(dot(-N, V), 0.0, 1.0);
        float halo = spow(edge, uPower);

        float ndotl = dot(N, L);
        float sunWrap = smoothstep(-0.30, 0.34, ndotl);
        float twilight = exp(-pow((ndotl + 0.04) / 0.22, 2.0));
        float forwardScatter = spow(max(dot(-V, L), 0.0), 4.0) * 0.50;

        vec3 col = mix(uDayColor, uTwilightColor, twilight * 0.62);
        float alpha = halo * (sunWrap * 0.85 + twilight * 0.35 + forwardScatter * smoothstep(-0.34, 0.2, ndotl)) * uIntensity;

        gl_FragColor = vec4(col * alpha, clamp(alpha, 0.0, 1.0));
        ${LOGDEPTH_FRAG}
      }
    `,
  });
}

/**
 * Builds 16 organic, fragmented, multi-altitude 3D auroral curtain arcs (8 North + 8 South)
 * distributed along realistic geomagnetic ovals with varied lengths, sinuous horseshoe folds,
 * and variable vertical spire heights (1.012 R -> 1.095 R) — NEVER a rigid uniform ring!
 */
export function createAuroraGeometry(earthRadius: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const normals: number[] = [];
  const curtainMeta: number[] = []; // (phaseSeed, curtainLengthNorm)
  const indices: number[] = [];

  interface ArcDef {
    hemi: number;
    startPhi: number;
    spanPhi: number;
    colat: number;
    foldAmp: number;
    foldFreq: number;
    hMin: number;
    hMax: number;
    seed: number;
  }

  // Asymmetric, broken, overlapping organic curtains per pole (inspired by real ISS photography)
  const arcs: ArcDef[] = [
    // Northern Aurora Borealis — 8 distinct tall drifting 3D curtains (crafted for low-angle grazing side views!)
    { hemi: 1, startPhi: 0.15, spanPhi: 2.45, colat: 0.34, foldAmp: 0.052, foldFreq: 3.2, hMin: 1.012, hMax: 1.148, seed: 1.13 },
    { hemi: 1, startPhi: 1.85, spanPhi: 2.05, colat: 0.39, foldAmp: 0.060, foldFreq: 4.1, hMin: 1.013, hMax: 1.126, seed: 2.41 },
    { hemi: 1, startPhi: 3.10, spanPhi: 2.60, colat: 0.31, foldAmp: 0.048, foldFreq: 3.6, hMin: 1.012, hMax: 1.156, seed: 3.77 },
    { hemi: 1, startPhi: 4.75, spanPhi: 1.90, colat: 0.37, foldAmp: 0.056, foldFreq: 5.0, hMin: 1.014, hMax: 1.124, seed: 5.19 },
    { hemi: 1, startPhi: 0.90, spanPhi: 1.50, colat: 0.27, foldAmp: 0.040, foldFreq: 4.5, hMin: 1.015, hMax: 1.116, seed: 6.83 },
    { hemi: 1, startPhi: 2.65, spanPhi: 1.55, colat: 0.42, foldAmp: 0.044, foldFreq: 5.4, hMin: 1.013, hMax: 1.120, seed: 8.27 },
    { hemi: 1, startPhi: 4.10, spanPhi: 1.40, colat: 0.29, foldAmp: 0.038, foldFreq: 6.2, hMin: 1.014, hMax: 1.138, seed: 9.61 },
    { hemi: 1, startPhi: 5.55, spanPhi: 1.65, colat: 0.35, foldAmp: 0.050, foldFreq: 3.8, hMin: 1.012, hMax: 1.132, seed: 11.07 },
    // Southern Aurora Australis — 8 distinct tall organic curtains
    { hemi: -1, startPhi: 0.35, spanPhi: 2.45, colat: 0.35, foldAmp: 0.054, foldFreq: 3.4, hMin: 1.012, hMax: 1.150, seed: 13.3 },
    { hemi: -1, startPhi: 2.05, spanPhi: 2.00, colat: 0.40, foldAmp: 0.058, foldFreq: 4.3, hMin: 1.013, hMax: 1.126, seed: 14.9 },
    { hemi: -1, startPhi: 3.40, spanPhi: 2.40, colat: 0.32, foldAmp: 0.050, foldFreq: 3.9, hMin: 1.012, hMax: 1.154, seed: 16.4 },
    { hemi: -1, startPhi: 4.95, spanPhi: 1.85, colat: 0.38, foldAmp: 0.052, foldFreq: 4.8, hMin: 1.014, hMax: 1.122, seed: 18.1 },
    { hemi: -1, startPhi: 1.15, spanPhi: 1.45, colat: 0.28, foldAmp: 0.038, foldFreq: 5.1, hMin: 1.015, hMax: 1.116, seed: 19.7 },
    { hemi: -1, startPhi: 2.85, spanPhi: 1.60, colat: 0.42, foldAmp: 0.046, foldFreq: 5.5, hMin: 1.013, hMax: 1.122, seed: 21.2 },
    { hemi: -1, startPhi: 4.30, spanPhi: 1.45, colat: 0.30, foldAmp: 0.042, foldFreq: 6.0, hMin: 1.014, hMax: 1.140, seed: 22.8 },
    { hemi: -1, startPhi: 5.70, spanPhi: 1.70, colat: 0.36, foldAmp: 0.048, foldFreq: 4.0, hMin: 1.012, hMax: 1.132, seed: 24.5 },
  ];

  // Geomagnetic dipole tilt (~10.8° toward Northern Canada / Greenland)
  const magTilt = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.17, 0.45, 0.08));
  const segsAlong = 76;
  const segsHeight = 10;
  const tmpVec = new THREE.Vector3();

  let vertBase = 0;
  for (let a = 0; a < arcs.length; a++) {
    const arc = arcs[a];
    for (let i = 0; i <= segsAlong; i++) {
      const u = i / segsAlong; // 0..1 along this individual open curtain ribbon
      const phi = arc.startPhi + u * arc.spanPhi;

      // Sinuous multi-harmonic drapery folding (like silk curtains in solar wind)
      const fold =
        Math.sin(u * Math.PI * arc.foldFreq + arc.seed) * arc.foldAmp +
        Math.cos(u * Math.PI * (arc.foldFreq * 1.9) - arc.seed * 1.4) * (arc.foldAmp * 0.52) +
        Math.sin(u * Math.PI * 7.3 + arc.seed * 0.7) * (arc.foldAmp * 0.24);

      const colat = Math.max(0.18, Math.min(0.54, arc.colat + fold));
      const sinC = Math.sin(colat);
      const cosC = Math.cos(colat) * arc.hemi;

      const baseDir = new THREE.Vector3(
        sinC * Math.cos(phi),
        cosC,
        sinC * Math.sin(phi),
      )
        .applyQuaternion(magTilt)
        .normalize();

      // Local height modulation along the arc so tall spires rise organically above lower folds
      const crestBoost =
        0.72 +
        0.28 * Math.sin(u * Math.PI * 3.0 + arc.seed) * Math.cos(u * Math.PI * 5.0 - arc.seed);

      for (let j = 0; j <= segsHeight; j++) {
        const v = j / segsHeight; // 0 = bright lower altitude edge, 1 = tall wispy crown
        const localMax = arc.hMin + (arc.hMax - arc.hMin) * crestBoost;
        const r = earthRadius * (arc.hMin + (localMax - arc.hMin) * v);
        tmpVec.copy(baseDir).multiplyScalar(r);
        positions.push(tmpVec.x, tmpVec.y, tmpVec.z);
        normals.push(baseDir.x, baseDir.y, baseDir.z);
        uvs.push(u, v);
        curtainMeta.push(arc.seed, arc.spanPhi);
      }
    }

    const row = segsHeight + 1;
    for (let i = 0; i < segsAlong; i++) {
      for (let j = 0; j < segsHeight; j++) {
        const p0 = vertBase + i * row + j;
        const p1 = vertBase + (i + 1) * row + j;
        const p2 = vertBase + (i + 1) * row + (j + 1);
        const p3 = vertBase + i * row + (j + 1);
        indices.push(p0, p1, p3, p1, p2, p3);
      }
    }
    vertBase += (segsAlong + 1) * row;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aMeta', new THREE.Float32BufferAttribute(curtainMeta, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * J-Cosmos V1.1 Living Polar Aurora Curtain Shader:
 * - Organic 3D vertex billowing & rippling waves across Earth's curved magnetosphere
 * - Domain-warped soft vertical plasma filaments (zero rigid picket-fence pillars!)
 * - Authentic ISS color spectrum: natural jade-emerald core, intermittent pink-magenta lower edge,
 *   ethereal cyan-teal mid-height, and wispy violet/warm-crimson upper fringe
 * - Grazing view-angle column brightening for breathtaking depth from orbital perspectives
 */
export function createAuroraMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uIntensity: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      ${LOGDEPTH_VERT_PARS}
      attribute vec2 aMeta;
      uniform float uTime;
      varying vec2 vUv;
      varying vec2 vMeta;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying vec3 vLocalDir;

      void main() {
        vUv = uv;
        vMeta = aMeta;
        float seed = aMeta.x;
        float t = uTime * 0.24;

        // Organic slow billowing & curtain fold propagation in tangent plane
        vec3 radial = normalize(position);
        vLocalDir = radial;
        vec3 tangentA = normalize(cross(radial, abs(radial.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
        vec3 tangentB = cross(radial, tangentA);

        float wave1 = sin(uv.x * 11.0 + t * 1.15 + seed) * 0.022;
        float wave2 = cos(uv.x * 21.0 - t * 0.78 + seed * 1.7) * 0.011;
        float lift = sin(uv.x * 7.5 + t * 0.55 + seed * 0.6) * 0.010;

        float swayScale = (0.28 + 0.72 * uv.y) * length(position);
        vec3 displaced = position
          + tangentA * (wave1 * swayScale)
          + tangentB * (wave2 * swayScale)
          + radial * (lift * uv.y * length(position));

        vec4 wp = modelMatrix * vec4(displaced, 1.0);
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
      uniform vec3 uSunDir;
      uniform float uIntensity;

      varying vec2 vUv;
      varying vec2 vMeta;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying vec3 vLocalDir;

      void main() {
        float u = vUv.x;
        float v = vUv.y; // 0 = bright lower ionospheric floor, 1 = wispy upper crown
        float seed = vMeta.x;
        float span = vMeta.y;
        float t = uTime * 0.16;

        // Soft organic taper at both ends of each open arc (eliminates hard ribbon ends!)
        float endFade = smoothstep(0.0, 0.16, u) * smoothstep(1.0, 0.84, u);
        if (endFade < 0.005) discard;

        // 3D domain-warped organic curtain modulation (living waves & irregular brightness swells)
        vec3 pNoise = vLocalDir * 5.2 + vec3(t * 0.35, -t * 0.18, seed * 0.37);
        float swell = fbm(pNoise) * 0.5 + 0.5;
        float patchMask = smoothstep(0.24, 0.74, swell);

        // Organic flowing vertical filaments (NaN-safe spow!)
        float uScaled = u * span * 4.2;
        float warp = snoise(vec3(uScaled * 0.85, v * 0.6, t * 0.65 + seed)) * 0.85;
        float filamentA = snoise(vec3((uScaled + warp) * 3.4, v * 0.22 - t * 0.35, seed)) * 0.5 + 0.5;
        float filamentB = snoise(vec3((uScaled - warp * 0.6) * 6.8, v * 0.35 - t * 0.52, seed + 4.3)) * 0.5 + 0.5;
        float rays = spow(filamentA, 1.7) * 0.68 + spow(filamentB, 2.3) * 0.42;
        rays = 0.28 + 0.92 * rays;

        // Variable spire heights along the curtain so upper tips feather unevenly like real silk drapes
        float spireReach = 0.56 + 0.44 * smoothstep(0.18, 0.85, snoise(vec3(uScaled * 1.4, t * 0.28, seed + 9.1)) * 0.5 + 0.5);
        float vNorm = v / max(0.32, spireReach);
        float verticalProfile =
          smoothstep(0.0, 0.10, vNorm) *
          (exp(-vNorm * 2.25) * 0.90 + spow(max(0.0, 1.0 - vNorm), 2.6) * 0.48);
        verticalProfile *= smoothstep(1.0, 0.78, vNorm);

        // Brightest over night & deep twilight hemisphere; gently dissolves in bright polar daylight
        vec3 N = normalize(vWorldNormal);
        float ndotl = dot(N, normalize(uSunDir));
        float nightVis = mix(1.0, 0.14, smoothstep(-0.22, 0.24, ndotl));

        // Optical column depth: curtains glow dramatically richer when viewed tangentially side-on across Earth's limb
        vec3 V = normalize(cameraPosition - vWorldPos);
        float limbBoost = 0.72 + 0.88 * spow(1.0 - abs(dot(N, V)), 1.32);

        // Refined real-ISS spectral emission palette (natural jade-emerald -> teal -> violet/warm crimson)
        vec3 lowerPink = vec3(0.84, 0.28, 0.56);
        vec3 naturalGreen = vec3(0.20, 0.90, 0.54);
        vec3 aquaTeal = vec3(0.16, 0.74, 0.82);
        vec3 upperViolet = vec3(0.60, 0.28, 0.80);
        vec3 upperCrimson = vec3(0.86, 0.24, 0.36);

        float energyCrest = smoothstep(0.50, 0.82, swell);
        vec3 col = mix(naturalGreen, aquaTeal, smoothstep(0.18, 0.50, vNorm));
        vec3 topCol = mix(upperViolet, upperCrimson, energyCrest * 0.72);
        col = mix(col, topCol, smoothstep(0.40, 0.82, vNorm));
        col = mix(col, lowerPink, smoothstep(0.14, 0.0, vNorm) * energyCrest * 0.55);

        float breathe = 0.82 + 0.18 * sin(t * 1.1 + seed + u * 5.0);
        float alpha = endFade * patchMask * rays * verticalProfile * nightVis * limbBoost * breathe * uIntensity * 0.84;
        if (alpha < 0.003) discard;

        gl_FragColor = vec4(clamp(col * alpha * 1.56, vec3(0.0), vec3(4.0)), clamp(alpha, 0.0, 0.94));
        ${LOGDEPTH_FRAG}
      }
    `,
  });
}
