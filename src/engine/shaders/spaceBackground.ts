import * as THREE from 'three';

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
 * Creates a serene, low-saturation deep-space Milky Way dome aligned approximately
 * to the real Galactic Plane (60.2° inclined to the Ecliptic) with rich deep-black negative space.
 */
export function createMilkyWayDome(milkyWayMap: THREE.Texture): THREE.Mesh {
  const geo = new THREE.SphereGeometry(950000, 48, 32);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uMap: { value: milkyWayMap },
      uExposure: { value: 0.44 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vDir;
      void main() {
        vUv = uv;
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uExposure;
      varying vec2 vUv;
      varying vec3 vDir;

      void main() {
        vec3 tex = texture2D(uMap, vUv).rgb;
        // Compress darks to preserve deep velvety black negative space & calm contrast
        vec3 shaped = pow(max(tex, vec3(0.0)), vec3(1.55)) * uExposure;
        // Subtle desaturation toward cool cosmic twilight tones (avoid neon/garish hues)
        float lum = dot(shaped, vec3(0.299, 0.587, 0.114));
        vec3 calm = mix(vec3(lum) * vec3(0.88, 0.93, 1.05), shaped, 0.62);

        // Ultra-subtle distant nebula whisper along galactic band
        float band = exp(-pow(vDir.y * 3.2, 2.0));
        vec3 dustTint = vec3(0.012, 0.016, 0.026) * band * smoothstep(0.02, 0.25, lum);

        gl_FragColor = vec4(calm + dustTint, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  // Tilt galactic plane ~60.2° relative to J2000 Ecliptic
  mesh.rotation.set(1.05, 0.48, 0.32);
  mesh.frustumCulled = false;
  mesh.renderOrder = -100;
  return mesh;
}

/**
 * Multi-layer 3D Parallax Starfield with physically inspired stellar blackbody color temperatures
 * (O/B blue-white, A white, F/G cream-yellow, K amber, M soft coral), realistic magnitude distribution,
 * and serene pinpoint radiance (no noisy twinkling particles).
 */
export function createParallaxStarfield(starCount = 12000): THREE.Points {
  const rng = mulberry32(20261221);
  const positions = new Float32Array(starCount * 3);
  const colors = new Float32Array(starCount * 3);
  const sizes = new Float32Array(starCount);
  const brightness = new Float32Array(starCount);

  // Realistic stellar blackbody spectral palette (O, B, A, F, G, K, M)
  const palette: Array<[number, number, number]> = [
    [0.68, 0.80, 1.0],  // O/B blue-white
    [0.84, 0.90, 1.0],  // B/A cool white
    [0.98, 0.98, 1.0],  // A pure white
    [1.0, 0.96, 0.88],  // F/G warm white
    [1.0, 0.88, 0.72],  // K champagne-amber
    [1.0, 0.74, 0.56],  // M soft coral-gold
  ];

  // Galactic plane basis so ~38% of stars subtly concentrate along the Milky Way plane
  const galQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(1.05, 0.48, 0.32));
  const tmp = new THREE.Vector3();

  for (let i = 0; i < starCount; i++) {
    const inGalacticPlane = rng() < 0.38;
    const phi = rng() * Math.PI * 2;
    let cosTheta: number;
    if (inGalacticPlane) {
      // Gaussian-like concentration near galactic equator
      const g = (rng() + rng() + rng() - 1.5) * 0.24;
      cosTheta = Math.max(-1, Math.min(1, g));
    } else {
      cosTheta = rng() * 2 - 1;
    }
    const sinTheta = Math.sqrt(Math.max(0, 1 - cosTheta * cosTheta));
    tmp.set(sinTheta * Math.cos(phi), cosTheta, sinTheta * Math.sin(phi));
    if (inGalacticPlane) {
      tmp.applyQuaternion(galQuat);
    }

    // Three depth bands for gentle parallax during orbital sweeps (far enough never to collide with planets)
    const layerRoll = rng();
    const radius =
      layerRoll < 0.12
        ? 420000 + rng() * 140000
        : layerRoll < 0.45
          ? 580000 + rng() * 160000
          : 760000 + rng() * 150000;

    positions[i * 3] = tmp.x * radius;
    positions[i * 3 + 1] = tmp.y * radius;
    positions[i * 3 + 2] = tmp.z * radius;

    // Power-law visual magnitude distribution: many crisp faint stars, few luminous navigational stars
    const magRoll = Math.pow(rng(), 4.2);
    sizes[i] = 1.15 + magRoll * 4.4;
    brightness[i] = 0.26 + magRoll * 0.74;

    // Weighted spectral class
    const specRoll = rng();
    const specIdx =
      specRoll < 0.08 ? 0 : specRoll < 0.22 ? 1 : specRoll < 0.48 ? 2 : specRoll < 0.72 ? 3 : specRoll < 0.90 ? 4 : 5;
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
        gl_PointSize = clamp(aSize * uPixelRatio, 1.0, 9.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vBrightness;
      void main() {
        vec2 p = (gl_PointCoord - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;
        // Soft airy-disk pinpoint profile — tranquil, crisp, zero hard pixel squares
        float core = exp(-r * r * 7.5);
        float halo = exp(-r * 3.0) * 0.35;
        float alpha = (core + halo) * vBrightness;
        gl_FragColor = vec4(vColor * alpha, clamp(alpha, 0.0, 1.0));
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
 * - Irregular sculpted rocky icosahedra rendered in a single InstancedMesh draw call
 * - Automatically remaps orbital radii cleanly between Viewing Scale and Astronomical Scale.
 */
export function createAsteroidBelt(count = 2400): AsteroidBeltHandle {
  const rng = mulberry32(424242);

  // Sculpted irregular rock geometry (low-poly icosahedron with seeded vertex displacement)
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
    color: new THREE.Color('#8e857a'),
    roughness: 0.94,
    metalness: 0.06,
    flatShading: true,
  });

  const mesh = new THREE.InstancedMesh(baseGeo, mat, count);
  mesh.frustumCulled = false;

  // Store orbital parameters per asteroid
  const params = new Float32Array(count * 7); // [rAU, angle0, inclRad, ySpread, scale, rotX, rotY]
  const color = new THREE.Color();

  for (let i = 0; i < count; i++) {
    // Realistic belt density peaking around 2.3 - 3.1 AU
    const rAU = 2.15 + (rng() + rng()) * 0.55;
    const angle0 = rng() * Math.PI * 2;
    const inclRad = (rng() - 0.5) * 0.16;
    const ySpread = (rng() - 0.5) * 0.28;
    const scale = 0.055 + Math.pow(rng(), 3.2) * 0.24;
    const rotX = rng() * Math.PI * 2;
    const rotY = rng() * Math.PI * 2;

    params[i * 7 + 0] = rAU;
    params[i * 7 + 1] = angle0;
    params[i * 7 + 2] = inclRad;
    params[i * 7 + 3] = ySpread;
    params[i * 7 + 4] = scale;
    params[i * 7 + 5] = rotX;
    params[i * 7 + 6] = rotY;

    // Subtle rocky grey / carbonaceous / silicate albedo variation
    const shade = 0.42 + rng() * 0.36;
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
        // Map 2.15..3.25 AU cleanly between Mars (78) and Jupiter (140) -> 98..118
        const norm = (rAU - 2.15) / 1.1;
        radius = 98 + norm * 22;
        y = Math.sin(angle) * radius * Math.sin(incl) + ySpread * 3.8;
        s = baseScale * 0.44;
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

  // Slow collective Keplerian precession (~4.6 year mean period -> 0.0037 rad/day)
  const updateRotation = (simDays: number) => {
    mesh.rotation.y = (simDays / 1680) * Math.PI * 2;
  };

  const dispose = () => {
    baseGeo.dispose();
    mat.dispose();
  };

  return { mesh, updateScale, updateRotation, dispose };
}
