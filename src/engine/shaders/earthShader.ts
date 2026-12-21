import * as THREE from 'three';

/**
 * Cinema-grade Earth Surface Shader:
 * - High-resolution daylight albedo with procedural land micro-relief normal perturbation
 * - Physically inspired ocean specular sunglint derived directly from daymap RGB chromaticity
 * - Warm Rayleigh amber-crimson sunrise/sunset twilight band along the real-time terminator
 * - Nighttime city lights strictly synchronized to the true dark hemisphere & softened by clouds
 * - Cloud shadow projection onto Earth's surface
 * - Real-time Moon eclipse shadow (solar eclipse umbra/penumbra)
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
      uEclipseOrigin: { value: new THREE.Vector3(0, 0, 0) },
      uEclipseOccluderPos: { value: new THREE.Vector3(1e9, 0, 0) },
      uEclipseOccluderRadius: { value: 0 },
      uSunAngularRadius: { value: 0.00465 },
    },
    vertexShader: /* glsl */ `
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
      }
    `,
    fragmentShader: /* glsl */ `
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
        vec2 cloudUv = vec2(fract(vUv.x + uCloudOffset), vUv.y);
        float cloudCover = texture2D(uCloudMap, cloudUv).r;

        // Estimate ocean mask directly from Blue Marble chromaticity (deep oceans have strong blue dominance)
        float maxRG = max(dayCol.r, dayCol.g);
        float blueExcess = dayCol.b - maxRG;
        float oceanMask = smoothstep(0.025, 0.095, blueExcess) * smoothstep(0.45, 0.25, dayCol.r);
        // Exclude bright polar ice caps from ocean specular
        float iceMask = smoothstep(0.62, 0.78, min(dayCol.r, min(dayCol.g, dayCol.b)));
        oceanMask *= (1.0 - iceMask);

        // Subtle landmass micro-relief via screen-space luminance gradient
        float h = dot(dayCol, vec3(0.3, 0.55, 0.15));
        vec3 dpdx = dFdx(vWorldPos);
        vec3 dpdy = dFdy(vWorldPos);
        float dhdx = dFdx(h);
        float dhdy = dFdy(h);
        vec3 surfGrad = (dhdx * cross(dpdy, N) + dhdy * cross(N, dpdx));
        float bumpStrength = (1.0 - oceanMask) * 0.22;
        vec3 N_bumped = normalize(N - surfGrad * bumpStrength);

        float ndotlRaw = dot(N, L);
        float ndotl = dot(N_bumped, L);
        float eclipse = computeEclipseFactor(vWorldPos, L);

        // Soft twilight wrap for realistic atmospheric scattering across the terminator
        float dayDiffuse = smoothstep(-0.07, 0.16, ndotl) * max(0.0, ndotl * 0.92 + 0.08);
        // Cloud shadow projected gently onto surface (shifted slightly away from sun)
        vec2 shadowUv = vec2(fract(cloudUv.x - 0.0018), clamp(cloudUv.y + 0.0012, 0.0, 1.0));
        float cloudShadow = 1.0 - texture2D(uCloudMap, shadowUv).r * 0.38 * smoothstep(0.0, 0.25, ndotlRaw);

        // Ocean sunglint (Fresnel + GGX-like specular lobe, masked by clouds)
        vec3 H = normalize(L + V);
        float ndoth = max(dot(N, H), 0.0);
        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 4.0);
        float specLobe = pow(ndoth, 64.0) * 0.58 + pow(ndoth, 16.0) * 0.14;
        vec3 oceanSpec = vec3(1.0, 0.93, 0.82) * specLobe * oceanMask * (1.0 - cloudCover * 0.85)
          * smoothstep(-0.02, 0.18, ndotlRaw) * (0.45 + 0.55 * fresnel);

        // Warm golden-amber sunset/sunrise twilight band along terminator
        float twilightBand = exp(-pow((ndotlRaw - 0.02) / 0.11, 2.0));
        vec3 twilightTint = vec3(1.0, 0.42, 0.16) * twilightBand * 0.24 * (0.4 + 0.6 * (1.0 - oceanMask));

        // Daylight contribution with subtle limb atmospheric perspective
        vec3 atmosHaze = vec3(0.24, 0.54, 0.95) * pow(1.0 - max(dot(N, V), 0.0), 3.0) * smoothstep(-0.1, 0.25, ndotlRaw) * 0.32;
        vec3 litDay = (dayCol * dayDiffuse * cloudShadow * 1.18 + oceanSpec + twilightTint) * eclipse + atmosHaze * eclipse;

        // Night hemisphere: warm golden-amber incandescent city lights strictly synced to dark side
        float nightMask = smoothstep(0.08, -0.18, ndotlRaw);
        float cityMask = nightMask * (1.0 - cloudCover * 0.58);
        // Enhance warm gold tone of urban centers while suppressing dark texture floor
        vec3 cityGlow = pow(max(nightCol - vec3(0.03), vec3(0.0)), vec3(1.15)) * vec3(1.45, 1.12, 0.72) * 1.55;
        // Very subtle starlight/moonlight ambient floor on night side so Earth silhouette retains depth
        vec3 nightAmbient = dayCol * vec3(0.014, 0.020, 0.036) * nightMask;

        vec3 finalCol = litDay + cityGlow * cityMask + nightAmbient;
        gl_FragColor = vec4(finalCol, 1.0);
      }
    `,
  });
}

/**
 * Independent Earth Cloud Layer Shader with gentle zonal drift, soft terminator sunset tint,
 * and dark night side.
 */
export function createEarthCloudMaterial(cloudMap: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uCloudMap: { value: cloudMap },
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uCloudOffset: { value: 0 },
      uTime: { value: 0 },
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
      uniform sampler2D uCloudMap;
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

        // Independent zonal wind drift + subtle latitude-dependent shear wave
        float shear = sin(vUv.y * 12.566 + uTime * 0.025) * 0.0022;
        vec2 uv1 = vec2(fract(vUv.x + uCloudOffset + shear), vUv.y);
        vec2 uv2 = vec2(fract(vUv.x + uCloudOffset * 1.18 - shear * 0.6), clamp(vUv.y + 0.0015 * cos(uTime * 0.02 + vUv.x * 18.0), 0.0, 1.0));
        float c1 = texture2D(uCloudMap, uv1).r;
        float c2 = texture2D(uCloudMap, uv2).r;
        float cloud = mix(c1, c2, 0.25);

        float alpha = smoothstep(0.08, 0.85, cloud) * 0.86;
        if (alpha < 0.01) discard;

        float ndotl = dot(N, L);
        float lit = smoothstep(-0.10, 0.24, ndotl);
        float twilight = exp(-pow((ndotl - 0.01) / 0.10, 2.0));

        vec3 dayWhite = vec3(0.95, 0.97, 1.0) * (0.28 + 0.82 * max(0.0, ndotl));
        vec3 sunsetGlow = vec3(1.0, 0.50, 0.24) * twilight * 0.55;
        vec3 nightCloud = vec3(0.016, 0.022, 0.036);

        vec3 col = mix(nightCloud, dayWhite, lit) + sunsetGlow;
        // Subtle silver-lining forward scattering near limb
        float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0);
        col += vec3(0.65, 0.80, 1.0) * rim * lit * 0.14;

        gl_FragColor = vec4(col, alpha * mix(0.32, 1.0, lit + twilight * 0.5));
      }
    `,
  });
}

/**
 * Physically inspired Rayleigh-Mie Atmospheric Scattering Halo (BackSide outer shell).
 * Reusable across Earth, Venus, Mars, Jupiter, Saturn, Uranus, and Neptune with tuned colors.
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
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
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

        // BackSide sphere: dot(-N, V) peaks at the planet edge halo and fades cleanly to 0 at outer edge
        float edge = clamp(dot(-N, V), 0.0, 1.0);
        float halo = pow(edge, uPower);

        float ndotl = dot(N, L);
        float sunWrap = smoothstep(-0.32, 0.35, ndotl);
        float twilight = exp(-pow((ndotl + 0.04) / 0.22, 2.0));

        // Forward Mie scattering boost when looking toward the Sun past the planet limb (backlit crescent!)
        float forwardScatter = pow(max(dot(-V, L), 0.0), 4.0) * 0.55;

        vec3 col = mix(uDayColor, uTwilightColor, twilight * 0.62);
        float alpha = halo * (sunWrap * 0.88 + twilight * 0.35 + forwardScatter * smoothstep(-0.35, 0.2, ndotl)) * uIntensity;

        gl_FragColor = vec4(col * alpha, clamp(alpha, 0.0, 1.0));
      }
    `,
  });
}

/**
 * Builds multi-layered 3D volumetric vertical curtain ribbons along BOTH North and South
 * geomagnetic auroral ovals (~65°-73° geomagnetic latitude, tilted ~10.8° toward Canada/Siberia).
 */
export function createAuroraGeometry(earthRadius: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];

  // 3 nested irregular ovals per pole (North + South) for organic depth & curtain folding
  const configs = [
    // Northern Aurora Borealis (geomagnetic pole shifted ~10.5° toward 72°W Canada)
    { hemi: 1, colat: 0.33, waveAmp: 0.032, waveFreq: 5, seed: 1.1, hMin: 1.012, hMax: 1.064 },
    { hemi: 1, colat: 0.38, waveAmp: 0.042, waveFreq: 7, seed: 2.7, hMin: 1.013, hMax: 1.058 },
    { hemi: 1, colat: 0.29, waveAmp: 0.025, waveFreq: 4, seed: 4.3, hMin: 1.014, hMax: 1.052 },
    // Southern Aurora Australis
    { hemi: -1, colat: 0.34, waveAmp: 0.035, waveFreq: 5, seed: 6.2, hMin: 1.012, hMax: 1.064 },
    { hemi: -1, colat: 0.39, waveAmp: 0.044, waveFreq: 6, seed: 8.1, hMin: 1.013, hMax: 1.056 },
    { hemi: -1, colat: 0.29, waveAmp: 0.028, waveFreq: 4, seed: 9.7, hMin: 1.014, hMax: 1.050 },
  ];

  // Geomagnetic dipole tilt (~10.5°)
  const magTilt = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.16, 0.4, 0.09));
  const radialSegs = 128;
  const heightSegs = 8;
  const tmpVec = new THREE.Vector3();

  let vertBase = 0;
  for (let c = 0; c < configs.length; c++) {
    const cfg = configs[c];
    for (let i = 0; i <= radialSegs; i++) {
      const u = i / radialSegs;
      const phi = u * Math.PI * 2;
      // Organic folding along the oval so curtains undulate like draped silk
      const fold =
        Math.sin(phi * cfg.waveFreq + cfg.seed) * cfg.waveAmp +
        Math.cos(phi * (cfg.waveFreq + 3) - cfg.seed * 1.7) * (cfg.waveAmp * 0.55) +
        Math.sin(phi * 11 + cfg.seed * 0.5) * (cfg.waveAmp * 0.28);
      const colat = cfg.colat + fold;
      const sinC = Math.sin(colat);
      const cosC = Math.cos(colat) * cfg.hemi;

      const baseDir = new THREE.Vector3(
        sinC * Math.cos(phi),
        cosC,
        sinC * Math.sin(phi),
      ).applyQuaternion(magTilt).normalize();

      for (let j = 0; j <= heightSegs; j++) {
        const v = j / heightSegs; // 0 = bottom bright edge, 1 = upper wispy fringe
        const r = earthRadius * (cfg.hMin + (cfg.hMax - cfg.hMin) * v);
        tmpVec.copy(baseDir).multiplyScalar(r);
        positions.push(tmpVec.x, tmpVec.y, tmpVec.z);
        normals.push(baseDir.x, baseDir.y, baseDir.z);
        // Pack curtain index into U offset so each layer animates independently
        uvs.push(u + c * 1.37, v);
      }
    }

    const row = heightSegs + 1;
    for (let i = 0; i < radialSegs; i++) {
      for (let j = 0; j < heightSegs; j++) {
        const a = vertBase + i * row + j;
        const b = vertBase + (i + 1) * row + j;
        const d = vertBase + (i + 1) * row + (j + 1);
        const e = vertBase + i * row + (j + 1);
        indices.push(a, b, e, b, d, e);
      }
    }
    vertBase += (radialSegs + 1) * row;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * Dynamic Organic Aurora Borealis & Australis Curtain Shader:
 * - Multi-frequency undulating plasma waves, irregular patchy breaks, flowing vertical rays
 * - Physically inspired spectral emission: bright emerald-green (557.7nm) base fading into
 *   cyan-teal mid-curtain and subtle violet-magenta (630.0nm) upper wisps
 * - Naturally intensified on Earth's night side, softly suppressed in direct polar daylight.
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
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        // Gentle real-time vertex sway of upper curtain tips
        float angle = uv.x * 6.2831853;
        float sway = sin(angle * 7.0 + uTime * 0.45) * 0.012 + cos(angle * 13.0 - uTime * 0.32) * 0.007;
        vec3 displaced = position + normal * (sway * uv.y * length(position));
        vec4 wp = modelMatrix * vec4(displaced, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform float uIntensity;
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      float hash(float n) { return fract(sin(n) * 43758.5453123); }
      float noise1(float x) {
        float i = floor(x);
        float f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(hash(i), hash(i + 1.0), f);
      }

      void main() {
        float u = vUv.x;
        float v = vUv.y; // 0 = bottom atmospheric edge, 1 = top fading fringe
        float t = uTime * 0.22;

        // Irregular organic curtain breaks (never a continuous mechanical ring!)
        float macroWave = noise1(u * 9.0 + t * 0.35) * 0.55 + noise1(u * 21.0 - t * 0.55) * 0.45;
        float patchMask = smoothstep(0.32, 0.78, macroWave);

        // Flowing vertical magnetic-field-aligned rays
        float rayWarp = sin(u * 31.4159 + t * 1.1) * 0.06;
        float rays =
          pow(0.5 + 0.5 * sin((u + rayWarp) * 145.0 + t * 2.4), 3.0) * 0.55 +
          pow(0.5 + 0.5 * sin((u - rayWarp * 0.7) * 260.0 - t * 3.1), 4.0) * 0.45;
        rays = 0.25 + 0.75 * rays;

        // Vertical luminous profile: sharp glowing base edge + long wispy vertical fade
        float heightVar = 0.55 + 0.45 * noise1(u * 17.0 + t * 0.6);
        float vScaled = v / max(0.35, heightVar);
        float verticalProfile = smoothstep(0.0, 0.14, vScaled) * pow(max(0.0, 1.0 - vScaled), 2.15);

        // Naturally brighter on the night/twilight side of the pole, very faint in bright daylight
        vec3 N = normalize(vWorldNormal);
        float ndotl = dot(N, normalize(uSunDir));
        float nightBoost = mix(1.0, 0.18, smoothstep(-0.18, 0.28, ndotl));

        // Spectral color shift with altitude: emerald green -> cyan-teal -> violet/crimson upper fringe
        vec3 emerald = vec3(0.14, 0.96, 0.52);
        vec3 cyanTeal = vec3(0.10, 0.78, 0.82);
        vec3 violetTop = vec3(0.62, 0.18, 0.78);
        vec3 col = mix(emerald, cyanTeal, smoothstep(0.18, 0.52, v));
        col = mix(col, violetTop, smoothstep(0.45, 0.88, v));

        // Breathing slow intensity modulation
        float pulse = 0.72 + 0.28 * sin(t * 0.8 + u * 12.566);
        float alpha = patchMask * rays * verticalProfile * nightBoost * pulse * uIntensity * 0.68;
        if (alpha < 0.004) discard;

        gl_FragColor = vec4(col * alpha * 1.35, clamp(alpha, 0.0, 1.0));
      }
    `,
  });
}
