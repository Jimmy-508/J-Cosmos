import * as THREE from 'three';
import {
  LOGDEPTH_FRAG,
  LOGDEPTH_FRAG_PARS,
  LOGDEPTH_VERT,
  LOGDEPTH_VERT_PARS,
  SIMPLEX_3D_GLSL,
} from './shaderCommon';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * J-Cosmos V1.1 Deep-Space Milky Way, Subtle Nebulae & Interstellar Dust Dome:
 * - Preserves deep velvety cosmic black while adding real photographic spatial depth:
 *   * Soft, luminous Milky Way galactic band (aligned ~60.2° to J2000 Ecliptic)
 *   * Low-saturation indigo-blue, muted violet-amethyst, and warm golden star-forming nebula wisps
 *   * Subtle dark interstellar dust rifts carving contrast along the galactic equator
 * - Serene, realistic, healing — NEVER gaudy or over-saturated sci-fi neon!
 */
export function createMilkyWayDome(milkyWayMap: THREE.Texture): THREE.Mesh {
  const geo = new THREE.SphereGeometry(950000, 64, 42);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uMap: { value: milkyWayMap },
      uExposure: { value: 0.62 },
      uDetail: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      ${LOGDEPTH_VERT_PARS}
      varying vec2 vUv;
      varying vec3 vDir;
      void main() {
        vUv = uv;
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        ${LOGDEPTH_VERT}
      }
    `,
    fragmentShader: /* glsl */ `
      ${LOGDEPTH_FRAG_PARS}
      ${SIMPLEX_3D_GLSL}
      uniform sampler2D uMap;
      uniform float uExposure;
      uniform float uDetail;
      varying vec2 vUv;
      varying vec3 vDir;

      void main() {
        vec3 tex = texture2D(uMap, vUv).rgb;
        // Preserve deep velvety cosmic black floor while revealing crisp Milky Way structure (NaN-safe spow3!)
        // Soft-cap peaks below Bloom threshold (0.86) so baked background stars NEVER spawn low-res Bloom squares!
        vec3 mw = min(spow3(max(tex, vec3(0.0)), vec3(1.55)) * uExposure, vec3(0.72));
        float mwLum = dot(mw, vec3(0.299, 0.587, 0.114));

        vec3 coolMw = vec3(mwLum) * vec3(0.86, 0.92, 1.06);
        vec3 gradedMw = mix(coolMw, mw * vec3(1.03, 0.98, 0.93), 0.78);

        float galBand = exp(-pow(vDir.y * 3.8, 2.0));
        float wideHalo = exp(-pow(vDir.y * 2.2, 2.0));

        float n1 = fbm(vDir * 3.4 + vec3(1.4, -0.7, 2.1)) * 0.5 + 0.5;
        float n2 = uDetail > 0.8
          ? fbm(vDir * 7.2 + vec3(n1 * 1.15, 0.5, -1.8)) * 0.5 + 0.5
          : n1;
        float fineDust = uDetail > 0.8
          ? fbm(vDir * 11.5 + vec3(-2.3, 1.1, 0.9)) * 0.5 + 0.5
          : n1 * 0.92;
        float dustRift = smoothstep(0.42, 0.72, fineDust);

        // Restrained, high-contrast deep-space filaments & interstellar dust rifts (NO blurry purple fog!)
        vec3 blueNeb = vec3(0.011, 0.022, 0.048) * smoothstep(0.52, 0.88, n1) * wideHalo;
        vec3 violetNeb = vec3(0.011, 0.008, 0.022) * smoothstep(0.58, 0.90, n2) * galBand;
        vec3 warmGoldDust = vec3(0.048, 0.034, 0.020) * smoothstep(0.56, 0.88, n1 * n2 * 1.40) * galBand;

        float darkLaneMask = 1.0 - dustRift * galBand * 0.64;
        vec3 deepSpaceBase = vec3(0.0022, 0.0034, 0.0068);
        vec3 finalCol = min(deepSpaceBase + (gradedMw + blueNeb + violetNeb + warmGoldDust) * darkLaneMask, vec3(0.76));

        gl_FragColor = vec4(finalCol, 1.0);
        ${LOGDEPTH_FRAG}
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.set(1.05, 0.48, 0.32);
  mesh.frustumCulled = false;
  mesh.renderOrder = -100;
  return mesh;
}

/**
 * J-Cosmos V1.1 Multi-Depth Parallax Blackbody Starfield:
 * - 16,000 stars spanning 3 parallax shells with physically authentic spectral temperatures
 * - Realistic magnitude hierarchy: crisp faint star dust + luminous navigational stars with soft halos
 * - Full logarithmic depth buffer support
 */
export function createParallaxStarfield(starCount = 16000): THREE.Points {
  const rng = mulberry32(20261221);
  const positions = new Float32Array(starCount * 3);
  const colors = new Float32Array(starCount * 3);
  const sizes = new Float32Array(starCount);
  const brightness = new Float32Array(starCount);

  const palette: Array<[number, number, number]> = [
    [0.64, 0.78, 1.0],  // O/B blue-white (Rigel, Spica)
    [0.82, 0.89, 1.0],  // B/A cool white (Vega, Sirius)
    [0.98, 0.98, 1.0],  // A pure white
    [1.0, 0.96, 0.86],  // F/G warm cream (Capella)
    [1.0, 0.85, 0.66],  // K champagne-amber (Arcturus)
    [1.0, 0.70, 0.50],  // M soft coral-gold (Betelgeuse, Antares)
  ];

  const galQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(1.05, 0.48, 0.32));
  const tmp = new THREE.Vector3();

  for (let i = 0; i < starCount; i++) {
    const inGalacticPlane = rng() < 0.44;
    const phi = rng() * Math.PI * 2;
    let cosTheta: number;
    if (inGalacticPlane) {
      const g = (rng() + rng() + rng() - 1.5) * 0.22;
      cosTheta = Math.max(-1, Math.min(1, g));
    } else {
      cosTheta = rng() * 2 - 1;
    }
    const sinTheta = Math.sqrt(Math.max(0, 1 - cosTheta * cosTheta));
    tmp.set(sinTheta * Math.cos(phi), cosTheta, sinTheta * Math.sin(phi));
    if (inGalacticPlane) {
      tmp.applyQuaternion(galQuat);
    }

    const layerRoll = rng();
    const radius =
      layerRoll < 0.14
        ? 420000 + rng() * 140000
        : layerRoll < 0.48
          ? 580000 + rng() * 160000
          : 760000 + rng() * 150000;

    positions[i * 3] = tmp.x * radius;
    positions[i * 3 + 1] = tmp.y * radius;
    positions[i * 3 + 2] = tmp.z * radius;

    // Power-law visual magnitude distribution: rich field of fine stars + select hero navigational stars
    const magRoll = Math.pow(rng(), 4.5);
    sizes[i] = 1.05 + magRoll * 5.2;
    brightness[i] = 0.24 + magRoll * 0.76;

    const specRoll = rng();
    const specIdx =
      specRoll < 0.10 ? 0 : specRoll < 0.26 ? 1 : specRoll < 0.50 ? 2 : specRoll < 0.72 ? 3 : specRoll < 0.89 ? 4 : 5;
    const c = palette[specIdx];
    colors[i * 3] = c[0];
    colors[i * 3 + 1] = c[1];
    colors[i * 3 + 2] = c[2];
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geo.setAttribute('aBrightness', new THREE.BufferAttribute(brightness, 1));

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
    },
    vertexShader: /* glsl */ `
      ${LOGDEPTH_VERT_PARS}
      attribute float aSize;
      attribute float aBrightness;
      attribute vec3 color;
      uniform float uPixelRatio;
      varying vec3 vColor;
      varying float vBrightness;
      void main() {
        vColor = color;
        vBrightness = aBrightness;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        gl_PointSize = clamp(aSize * uPixelRatio, 1.25, 13.5);
        ${LOGDEPTH_VERT}
      }
    `,
    fragmentShader: /* glsl */ `
      ${LOGDEPTH_FRAG_PARS}
      varying vec3 vColor;
      varying float vBrightness;
      void main() {
        vec2 p = (gl_PointCoord - 0.5) * 2.0;
        float r2 = dot(p, p);
        if (r2 >= 1.0) discard;
        float r = sqrt(r2);

        // Smooth circular window guaranteed to reach EXACT 0.0 well before the point-sprite boundary (r=0.94):
        // completely eliminates any visible point-sprite edge or square bounding box!
        float edgeFade = 1.0 - smoothstep(0.40, 0.94, r);
        edgeFade *= edgeFade;

        // Crisp pinpoint optical Airy core + serene circular radial halo (rendered at full native resolution)
        float core = exp(-r2 * 18.0);
        float halo = exp(-r2 * 4.2) * (0.16 + 0.16 * vBrightness) * edgeFade;
        // Strictly cap peak luminance below Bloom high-pass threshold (0.86) so pinpoint stars NEVER alias
        // into UnrealBloomPass low-res mip-4 squares or flicker during sub-pixel camera motion!
        float intensity = min((core * edgeFade + halo) * vBrightness * 0.84, 0.78);
        if (intensity < 0.002) discard;

        gl_FragColor = vec4(vColor * intensity, 1.0);
        ${LOGDEPTH_FRAG}
      }
    `,
  });

  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.renderOrder = -90;
  return pts;
}

export interface AsteroidBeltHandle {
  mesh: THREE.InstancedMesh;
  updateScale: (mode: 'viewing' | 'astronomical', astroUnitsPerAU: number) => void;
  updateRotation: (simDays: number) => void;
  dispose: () => void;
}

/**
 * Main Asteroid Belt between Mars (1.52 AU) and Jupiter (5.20 AU):
 * - Now depth-tests 100% accurately against all custom planets & Sun (zero foreground speckles!)
 */
export function createAsteroidBelt(count = 2200): AsteroidBeltHandle {
  const rng = mulberry32(424242);

  const baseGeo = new THREE.IcosahedronGeometry(1, 1);
  const posAttr = baseGeo.attributes.position;
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);
    const n = 0.72 + 0.45 * Math.abs(Math.sin(x * 3.7 + y * 5.1 + z * 2.9));
    posAttr.setXYZ(i, x * n, y * n * 0.82, z * n);
  }
  baseGeo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#867e75'),
    roughness: 0.94,
    metalness: 0.05,
    flatShading: true,
  });

  const mesh = new THREE.InstancedMesh(baseGeo, mat, count);
  mesh.frustumCulled = false;

  const params = new Float32Array(count * 7);
  const color = new THREE.Color();

  for (let i = 0; i < count; i++) {
    const rAU = 2.15 + (rng() + rng()) * 0.55;
    const angle0 = rng() * Math.PI * 2;
    const inclRad = (rng() - 0.5) * 0.14;
    const ySpread = (rng() - 0.5) * 0.22;
    const scale = 0.045 + Math.pow(rng(), 3.4) * 0.18;
    const rotX = rng() * Math.PI * 2;
    const rotY = rng() * Math.PI * 2;

    params[i * 7 + 0] = rAU;
    params[i * 7 + 1] = angle0;
    params[i * 7 + 2] = inclRad;
    params[i * 7 + 3] = ySpread;
    params[i * 7 + 4] = scale;
    params[i * 7 + 5] = rotX;
    params[i * 7 + 6] = rotY;

    const shade = 0.40 + rng() * 0.34;
    color.setRGB(shade * 1.05, shade * 0.98, shade * 0.9);
    mesh.setColorAt(i, color);
  }
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

  const dummy = new THREE.Object3D();

  const updateScale = (mode: 'viewing' | 'astronomical', astroUnitsPerAU: number) => {
    for (let i = 0; i < count; i++) {
      const rAU = params[i * 7 + 0];
      const angle = params[i * 7 + 1];
      const incl = params[i * 7 + 2];
      const ySpread = params[i * 7 + 3];
      const baseScale = params[i * 7 + 4];
      const rx = params[i * 7 + 5];
      const ry = params[i * 7 + 6];

      let radius: number;
      let y: number;
      let s: number;
      if (mode === 'viewing') {
        const norm = (rAU - 2.15) / 1.1;
        radius = 98 + norm * 22;
        y = Math.sin(angle) * radius * Math.sin(incl) + ySpread * 3.4;
        s = baseScale * 0.42;
      } else {
        radius = rAU * astroUnitsPerAU;
        y = Math.sin(angle) * radius * Math.sin(incl) + ySpread * astroUnitsPerAU * 0.08;
        s = baseScale * 8.0;
      }

      dummy.position.set(Math.cos(angle) * radius, y, -Math.sin(angle) * radius);
      dummy.rotation.set(rx, ry, rx * 0.5);
      dummy.scale.setScalar(s);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  };

  const updateRotation = (simDays: number) => {
    mesh.rotation.y = (simDays / 1680) * Math.PI * 2;
  };

  const dispose = () => {
    baseGeo.dispose();
    mat.dispose();
  };

  return { mesh, updateScale, updateRotation, dispose };
}
