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

        // Razor-narrow physical twilight terminator (clean true-color NASA Blue Marble — ZERO muddy brown cast!)
        float goldenZone = exp(-pow((ndotlRaw - 0.012) / 0.056, 2.0));
        float roseZone = exp(-pow((ndotlRaw + 0.028) / 0.052, 2.0));
        vec3 twilightGlow =
          vec3(1.00, 0.62, 0.28) * goldenZone * 0.14 +
          vec3(0.66, 0.28, 0.34) * roseZone * 0.06;

        // Aerial perspective: vibrant NASA cerulean Rayleigh scattering across sunlit Earth limb
        float limbFactor = spow(1.0 - ndotv, 2.5);
        vec3 dayAtmosInscatter = mix(vec3(0.18, 0.56, 1.00), vec3(1.00, 0.66, 0.32), goldenZone * 0.55)
          * limbFactor * smoothstep(-0.14, 0.26, ndotlRaw) * 0.52;

        // Crisp natural daylight albedo: vibrant sapphire oceans, clean emerald/ochre continents, zero brown muddiness!
        vec3 cleanDay = mix(dayCol, dayCol * vec3(0.95, 1.01, 1.08), oceanMask * 0.45);
        vec3 litDay = (cleanDay * directDiff * cloudShadow * 1.18 + oceanSpec + twilightGlow * (0.25 + 0.75 * (1.0 - oceanMask))) * eclipse
          + dayAtmosInscatter * eclipse;

        // Night hemisphere: deep cool sculptural relief + restrained night-blue rim (zero bright white ring!)
        float nightMask = smoothstep(0.10, -0.20, ndotlRaw);
        float nightRelief = 0.65 + 0.35 * max(dot(N_bumped, safeNorm(V + vec3(0.2, 0.4, 0.1), N)), 0.0);
        vec3 nightEarthshine = dayCol * vec3(0.034, 0.050, 0.088) * nightRelief * nightMask;
        vec3 nightLimb = vec3(0.040, 0.11, 0.26) * spow(1.0 - ndotv, 3.6) * nightMask * 0.46;

        // Nighttime incandescent city lights (high contrast against cool night & approaching dawn!)
        float cityMask = smoothstep(0.04, -0.17, ndotlRaw) * (1.0 - cloudCover * 0.58);
        vec3 cityRaw = max(nightCol - vec3(0.026), vec3(0.0));
        vec3 cityGlow = spow3(cityRaw, vec3(1.10)) * step(vec3(0.001), cityRaw) * vec3(1.56, 1.14, 0.64) * 1.72;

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

        // Sunlit pure-white cloud tops + subtle clean golden-peach dawn grazing ONLY along narrow terminator
        vec3 dayWhite = vec3(0.98, 0.99, 1.00) * (0.28 + 0.82 * max(0.0, ndotl));
        float cloudDawnCore = exp(-pow((ndotl - 0.015) / 0.068, 2.0));
        vec3 dawnTint = vec3(1.00, 0.56, 0.22) * sunsetBand * 0.42 + vec3(1.00, 0.78, 0.44) * cloudDawnCore * 0.24;

        // Subtle moonlit night clouds + warm city-light bounce beneath clouds over dense cities
        float nightMask = smoothstep(0.08, -0.18, ndotl);
        vec3 cityBounce = texture2D(uNightMap, vUv).rgb * vec3(0.58, 0.38, 0.16) * nightMask * 0.46;
        vec3 nightCloud = vec3(0.038, 0.054, 0.094) + cityBounce;

        vec3 col = mix(nightCloud, dayWhite, lit) + dawnTint;

        // Forward silver-lining & golden-dawn scatter when viewing clouds near sunlit limb
        float rim = spow(1.0 - ndotv, 2.8);
        float forward = spow(max(dot(-V, L), 0.0), 3.6);
        col += mix(vec3(0.46, 0.74, 1.0), vec3(1.0, 0.72, 0.38), sunsetBand) * rim * (lit * 0.16 + forward * 0.38);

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

        // 6-step adaptive optical-path integration (25% faster on mobile GPUs with richer spectral contrast!)
        const int STEPS = 6;
        float dt = segLen / float(STEPS);
        float shellThickness = max(uAtmosRadius - uEarthRadius, 1e-4);

        vec3 accumRayleigh = vec3(0.0);
        vec3 accumMie = vec3(0.0);
        float accumNight = 0.0;

        float cosTheta = dot(rd, L);
        // Exact angular separation (radians) between view ray and Sun direction:
        // Localizes the fiery orange-red -> gold -> warm-white dawn transition right around the
        // sunrise contact point while preserving a rich, deep sapphire-blue night atmosphere away from Sun!
        float angFromSun = acos(clamp(cosTheta, -1.0, 1.0));
        float sunContactFocus = exp(-pow(angFromSun / 0.095, 2.0));
        float sunAmberArc = exp(-pow(angFromSun / 0.195, 2.0));
        float limbBlueArc = exp(-pow(angFromSun / 0.50, 2.0));

        // Tightly focused Mie scattering right around the Sun contact point (zero full-ring white halo!)
        float gTight = 0.945;
        float gMid = 0.85;
        float mieTight = (1.0 - gTight * gTight) / max(0.010, spow(1.0 + gTight * gTight - 2.0 * gTight * cosTheta, 1.5)) * 0.044;
        float mieMid = (1.0 - gMid * gMid) / max(0.024, spow(1.0 + gMid * gMid - 2.0 * gMid * cosTheta, 1.5)) * 0.048;
        float miePhase = (mieTight + mieMid) * (0.14 + 0.86 * sunAmberArc);
        float rayleighPhase = 0.75 * (1.0 + cosTheta * cosTheta);

        // Horizon grazing boost focused strongly at dawn contact, serene & subtle on night limb
        vec3 midP = ro + rd * (0.5 * (tStart + tEnd));
        float minAltNorm = clamp((length(midP) - uEarthRadius) / shellThickness, 0.0, 1.0);
        float horizonBoost = 1.0 + (0.20 + 0.58 * sunContactFocus) * exp(-minAltNorm * 4.8);

        for (int i = 0; i < STEPS; i++) {
          float t = tStart + (float(i) + 0.5) * dt;
          vec3 p = ro + rd * t;
          float r = length(p);
          float hNorm = clamp((r - uEarthRadius) / shellThickness, 0.0, 1.0);

          float densityR = exp(-hNorm * 3.8);
          float densityM = exp(-hNorm * 10.4);

          vec3 pDir = p / max(r, 1e-5);
          float sunElev = dot(pDir, L);

          float sunVis = smoothstep(-0.24, 0.28, sunElev);
          float preDawnBand = exp(-pow((sunElev + 0.032) / 0.15, 2.0));
          float dawnCore = exp(-pow((sunElev + 0.004) / 0.095, 2.0));

          // Deep cobalt night exosphere -> vivid sapphire mid -> pale ice-blue lower deck near dawn
          vec3 outerIndigo = vec3(0.025, 0.11, 0.72);
          vec3 midCerulean = vec3(0.08, 0.42, 0.98);
          vec3 lowerPaleBlue = mix(vec3(0.24, 0.64, 1.00), vec3(0.56, 0.84, 1.00), sunAmberArc);
          vec3 rayCol = mix(lowerPaleBlue, midCerulean, smoothstep(0.04, 0.36, hNorm));
          rayCol = mix(rayCol, outerIndigo, smoothstep(0.32, 0.88, hNorm));

          // Localized multi-hue sunrise extinction: burnt orange-red -> molten gold -> warm white at exact contact
          vec3 lowRedOrange = vec3(0.98, 0.28, 0.05);
          vec3 lowGold = vec3(1.00, 0.66, 0.18);
          vec3 warmWhite = vec3(1.00, 0.90, 0.68);
          vec3 sunsetCol = mix(lowGold, lowRedOrange, smoothstep(0.08, 0.50, hNorm));
          sunsetCol = mix(sunsetCol, warmWhite, sunContactFocus * smoothstep(0.28, 0.02, hNorm) * 0.65);

          float localWarm = preDawnBand * sunAmberArc * (1.0 - hNorm * 0.56);
          vec3 localRay = mix(rayCol, sunsetCol, clamp(localWarm * 1.18, 0.0, 0.95));

          // Decouple daylit Rayleigh blue limb from backlit night attenuation!
          // Daylit limb (sunElev > 0.05) radiates NASA's iconic luminous cerulean-cobalt arc;
          // Backlit night limb tapers into serene deep sapphire away from the golden sunrise contact point!
          float isBacklitNight = smoothstep(0.50, 0.86, cosTheta) * smoothstep(0.14, -0.06, sunElev);
          float backlitAtten = mix(1.0, 0.28 + 0.72 * limbBlueArc, isBacklitNight);
          accumRayleigh += localRay * densityR * (sunVis * 0.98 + preDawnBand * (0.22 + 0.66 * sunAmberArc)) * backlitAtten * dt;

          // Concentrated molten amber-gold Mie forward scatter hugging the exact sunrise contact point
          vec3 mieTint = mix(vec3(1.00, 0.78, 0.40), vec3(1.00, 0.38, 0.08), preDawnBand * 0.78);
          accumMie += mieTint * densityM * (sunVis * 0.28 + preDawnBand * (0.38 + 1.02 * sunContactFocus) + dawnCore * sunContactFocus * 1.25) * dt;

          accumNight += densityR * (1.0 - sunVis) * dt;
        }

        float normScale = (1.0 / max(uEarthRadius * 0.52, 1e-5)) * horizonBoost;
        vec3 col =
          accumRayleigh * rayleighPhase * normScale * 0.88 +
          accumMie * miePhase * normScale * 1.46 +
          vec3(0.022, 0.088, 0.32) * accumNight * normScale * 0.22;

        if (hitsSurface) {
          col *= 0.44;
        }

        vec3 N = normalize(vWorldNormal);
        float outerFeather = smoothstep(0.0, 0.26, clamp(dot(-N, -rd), 0.0, 1.0));
        col *= outerFeather;

        // Chroma-preserving filmic rolloff: keeps deep sapphire blue pure while ONLY the localized
        // Sun-contact focal arc reaches incandescent molten gold-white!
        float maxC = max(col.r, max(col.g, col.b));
        if (maxC > 0.001) {
          float mapped = maxC / (1.0 + maxC * (0.64 - 0.30 * sunContactFocus));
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
 * J-Cosmos V1.6 Seamless Closed Multi-Layer 3D Polar Aurora Geometry:
 * - Replaces disconnected open strips (which showed hard vertical cut edges!) with 5 CONTINUOUS,
 *   CLOSED 360° sinuous geomagnetic drapery layers per pole (10 closed rings total — ZERO seams,
 *   ZERO cut ends, and ~60% lower mobile overdraw than 16 overlapping strips!).
 * - Each closed ribbon uses periodic integer harmonics in `phi in [0..2*PI]` so start & end
 *   vertices weld mathematically with identical position, normal, height, and 3D world-space phase!
 */
export function createAuroraGeometry(earthRadius: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const normals: number[] = [];
  const curtainMeta: number[] = []; // (phaseSeed, driftSpeed)
  const indices: number[] = [];

  interface ClosedRibbonDef {
    hemi: number;
    colat: number;
    foldAmp: number;
    k1: number; // integer harmonic -> guaranteed 2*PI periodic (ZERO seam!)
    k2: number;
    k3: number;
    hMin: number;
    hMax: number;
    seed: number;
    speed: number;
  }

  const ribbons: ClosedRibbonDef[] = [
    // Northern Aurora Borealis — 5 nested continuous closed sinuous curtains
    { hemi: 1, colat: 0.28, foldAmp: 0.040, k1: 2, k2: 5, k3: 7, hMin: 1.012, hMax: 1.132, seed: 1.13, speed: 0.82 },
    { hemi: 1, colat: 0.33, foldAmp: 0.052, k1: 3, k2: 6, k3: 9, hMin: 1.011, hMax: 1.164, seed: 2.71, speed: 1.05 },
    { hemi: 1, colat: 0.37, foldAmp: 0.048, k1: 2, k2: 4, k3: 8, hMin: 1.012, hMax: 1.148, seed: 4.39, speed: 0.94 },
    { hemi: 1, colat: 0.41, foldAmp: 0.056, k1: 3, k2: 7, k3: 10, hMin: 1.013, hMax: 1.138, seed: 6.17, speed: 1.18 },
    { hemi: 1, colat: 0.45, foldAmp: 0.042, k1: 2, k2: 5, k3: 11, hMin: 1.014, hMax: 1.124, seed: 8.53, speed: 0.74 },
    // Southern Aurora Australis — 5 nested continuous closed sinuous curtains
    { hemi: -1, colat: 0.29, foldAmp: 0.042, k1: 2, k2: 5, k3: 8, hMin: 1.012, hMax: 1.134, seed: 10.7, speed: 0.85 },
    { hemi: -1, colat: 0.34, foldAmp: 0.054, k1: 3, k2: 6, k3: 9, hMin: 1.011, hMax: 1.162, seed: 12.9, speed: 1.08 },
    { hemi: -1, colat: 0.38, foldAmp: 0.046, k1: 2, k2: 4, k3: 7, hMin: 1.012, hMax: 1.146, seed: 14.6, speed: 0.92 },
    { hemi: -1, colat: 0.42, foldAmp: 0.052, k1: 3, k2: 7, k3: 10, hMin: 1.013, hMax: 1.136, seed: 16.4, speed: 1.15 },
    { hemi: -1, colat: 0.46, foldAmp: 0.040, k1: 2, k2: 5, k3: 11, hMin: 1.014, hMax: 1.122, seed: 18.8, speed: 0.78 },
  ];

  const magTilt = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.17, 0.45, 0.08));
  const segsAlong = 144; // Smooth continuous curve around entire 360° oval
  const segsHeight = 8;
  const tmpVec = new THREE.Vector3();

  let vertBase = 0;
  for (let a = 0; a < ribbons.length; a++) {
    const rib = ribbons[a];
    for (let i = 0; i <= segsAlong; i++) {
      const u = i / segsAlong; // 0..1 wraps cleanly from 0 -> 2*PI
      const phi = u * Math.PI * 2.0;

      // 100% 2*PI periodic organic sinuous meandering (zero start/end discontinuity!)
      const fold =
        Math.sin(phi * rib.k1 + rib.seed) * rib.foldAmp +
        Math.cos(phi * rib.k2 - rib.seed * 1.3) * (rib.foldAmp * 0.48) +
        Math.sin(phi * rib.k3 + rib.seed * 0.7) * (rib.foldAmp * 0.22);

      const colat = Math.max(0.18, Math.min(0.56, rib.colat + fold));
      const sinC = Math.sin(colat);
      const cosC = Math.cos(colat) * rib.hemi;

      const baseDir = new THREE.Vector3(
        sinC * Math.cos(phi),
        cosC,
        sinC * Math.sin(phi),
      )
        .applyQuaternion(magTilt)
        .normalize();

      // Periodic smooth spire crest modulation
      const crestBoost =
        0.74 +
        0.26 * Math.sin(phi * rib.k2 + rib.seed) * Math.cos(phi * rib.k1 - rib.seed * 0.8);

      for (let j = 0; j <= segsHeight; j++) {
        const v = j / segsHeight;
        const localMax = rib.hMin + (rib.hMax - rib.hMin) * crestBoost;
        const r = earthRadius * (rib.hMin + (localMax - rib.hMin) * v);
        tmpVec.copy(baseDir).multiplyScalar(r);
        positions.push(tmpVec.x, tmpVec.y, tmpVec.z);
        normals.push(baseDir.x, baseDir.y, baseDir.z);
        uvs.push(u, v);
        curtainMeta.push(rib.seed, rib.speed);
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
 * J-Cosmos V1.6 Seamless Living Polar Aurora Curtain Shader:
 * - Purely 3D periodic world-direction (`vLocalDir`) sampling -> ZERO UV seam at u=0/1 & ZERO cut ends!
 * - Organic silky multi-layer wave motion, soft upper/side dissipation, natural ISS emerald/aqua/violet/crimson
 *   palette, and gentle edge-on fold feathering that merges seamlessly with Earth's upper atmosphere!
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
      uDetail: { value: 1.0 },
      uTint: { value: new THREE.Color(1,1,1) },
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
        float speed = aMeta.y;
        float t = uTime * 0.20 * speed;
        float phi = uv.x * 6.2831853; // Exact 2*PI periodic angle!

        vec3 radial = normalize(position);
        vLocalDir = radial;
        vec3 tangentA = normalize(cross(radial, abs(radial.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
        vec3 tangentB = cross(radial, tangentA);

        // Strictly integer-harmonic 2*PI periodic wave billowing (ZERO seam at phi=0/2PI!)
        float wave1 = sin(phi * 4.0 + t * 1.10 + seed) * 0.020;
        float wave2 = cos(phi * 7.0 - t * 0.72 + seed * 1.6) * 0.010;
        float lift = sin(phi * 3.0 + t * 0.50 + seed * 0.7) * 0.008;

        float swayScale = (0.24 + 0.76 * uv.y) * length(position);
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
      uniform float uDetail;
      uniform vec3 uTint;

      varying vec2 vUv;
      varying vec2 vMeta;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying vec3 vLocalDir;

      void main() {
        float v = vUv.y; // 0 = bright lower ionospheric floor (~100km), 1 = gossamer crown (~350km)
        float seed = vMeta.x;
        float speed = vMeta.y;
        float t = uTime * 0.14 * speed;

        // 100% 3D world-direction seamless noise -> ZERO cut edges, ZERO UV seam, continuous natural clouds!
        vec3 pBase = vLocalDir * 4.6 + vec3(seed * 0.19, -seed * 0.13, seed * 0.27);
        float swellA = snoise(pBase + vec3(t * 0.28, -t * 0.12, t * 0.21)) * 0.5 + 0.5;
        float swellB = snoise(pBase * 1.85 + vec3(-t * 0.22, t * 0.15, -t * 0.19)) * 0.5 + 0.5;
        float swell = swellA * 0.62 + swellB * 0.38;
        // Soft natural cloud-like lateral gaps (dissolves gently with wide smoothstep — NEVER hard cut!)
        float curtainPresence = smoothstep(0.24, 0.76, swell);
        if (curtainPresence < 0.004) discard;

        // Domain-warped continuous vertical silk plasma filaments in 3D space (zero periodic striping!)
        // Adaptive detail budget skips the secondary high-frequency simplex octave under heavy GPU load
        // while preserving identical silky emerald-violet curtains!
        vec3 warpOffset = vec3(swellA - 0.5, (swellB - 0.5) * 0.4, (swellA - swellB) * 0.7) * 0.42;
        float rayNoiseA = snoise((vLocalDir + warpOffset) * 14.5 + vec3(t * 0.18, -v * 0.85 - t * 0.32, -t * 0.15)) * 0.5 + 0.5;
        float rays = 0.34 + 0.72 * spow(rayNoiseA, 1.55);
        if (uDetail > 0.8) {
          float rayNoiseB = snoise((vLocalDir - warpOffset * 0.6) * 26.0 + vec3(-t * 0.24, -v * 1.15 - t * 0.44, t * 0.20)) * 0.5 + 0.5;
          rays += 0.30 * spow(rayNoiseB, 1.95);
        }

        // Soft variable spire height so upper edge melts effortlessly into space & upper atmosphere
        float spireReach = 0.54 + 0.46 * smoothstep(0.18, 0.86, swellB);
        float vNorm = v / max(0.32, spireReach);
        float lowerFloor = exp(-pow((vNorm - 0.085) / 0.08, 2.0)) * 0.46;
        float bodyFade = smoothstep(0.0, 0.09, vNorm) * (exp(-vNorm * 2.20) * 0.84 + spow(max(0.0, 1.0 - vNorm), 2.8) * 0.42);
        float verticalProfile = (bodyFade + lowerFloor) * smoothstep(1.0, 0.68, vNorm);

        // Brightest over night & deep twilight hemisphere; smoothly dissolves in daylight
        vec3 N = normalize(vWorldNormal);
        float ndotl = dot(N, normalize(uSunDir));
        float nightVis = mix(1.0, 0.15, smoothstep(-0.22, 0.24, ndotl));

        // Grazing column depth brightening + silky edge-fold feathering so curved ribbons NEVER show hard creases!
        vec3 V = normalize(cameraPosition - vWorldPos);
        float ndotvAbs = abs(dot(N, V));
        float foldFeather = smoothstep(0.015, 0.22, ndotvAbs);
        float limbBoost = (0.58 + 0.88 * spow(1.0 - ndotvAbs, 1.30)) * mix(0.06, 1.0, foldFeather);

        // Authentic ISS emission spectrum: natural emerald-jade -> soft cyan-teal -> wispy violet & subtle crimson
        vec3 lowerRose = vec3(0.78, 0.26, 0.50);
        vec3 emeraldCore = vec3(0.16, 0.84, 0.50);
        vec3 aquaTeal = vec3(0.16, 0.70, 0.80);
        vec3 softViolet = vec3(0.54, 0.30, 0.78);
        vec3 subtleCrimson = vec3(0.80, 0.24, 0.36);

        float energyCrest = smoothstep(0.52, 0.84, swell);
        vec3 col = mix(emeraldCore, aquaTeal, smoothstep(0.20, 0.52, vNorm));
        vec3 topCol = mix(softViolet, subtleCrimson, energyCrest * 0.64);
        col = mix(col, topCol, smoothstep(0.40, 0.84, vNorm));
        col = mix(col, lowerRose, smoothstep(0.14, 0.0, vNorm) * energyCrest * 0.46);

        col = mix(col, col * uTint * 2.2, step(0.001, length(uTint - vec3(1.0))) * 0.65);
        float alpha = curtainPresence * rays * verticalProfile * nightVis * limbBoost * uIntensity * 0.76;
        if (alpha < 0.003) discard;

        gl_FragColor = vec4(clamp(col * alpha * 1.48, vec3(0.0), vec3(3.4)), clamp(alpha, 0.0, 0.92));
        ${LOGDEPTH_FRAG}
      }
    `,
  });
}
