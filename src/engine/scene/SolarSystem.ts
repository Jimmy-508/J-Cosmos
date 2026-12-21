import * as THREE from 'three';
import {
  BODIES,
  BODY_ORDER,
  GALILEAN_MOON_IDS,
  PLANET_IDS,
  SATURN_RING_INNER_MULT,
  SATURN_RING_OUTER_MULT,
  URANUS_RING_INNER_MULT,
  URANUS_RING_OUTER_MULT,
} from '../../data/bodies';
import type { BodyId, ResolvedQuality, ScaleMode } from '../../types/cosmos';
import {
  ASTRO_UNITS_PER_AU,
  type EphemerisFrame,
  type Vec3D,
  sampleOrbitPath,
} from '../astronomy/Ephemeris';
import type { TextureManager } from '../assets/TextureManager';
import {
  createAtmosphereMaterial,
  createAuroraGeometry,
  createAuroraMaterial,
  createEarthAtmosphereMaterial,
  createEarthCloudMaterial,
  createEarthSurfaceMaterial,
} from '../shaders/earthShader';
import { createJupiterMaterial } from '../shaders/jupiterShader';
import { createMoonMaterial } from '../shaders/moonShader';
import { createTailoredPlanetMaterial, createUranusRingMaterial } from '../shaders/planetShader';
import {
  createPlanetaryRingGeometry,
  createSaturnRingMaterial,
  createSaturnSurfaceMaterial,
} from '../shaders/saturnShader';
import {
  createAsteroidBelt,
  createMilkyWayDome,
  createParallaxStarfield,
  type AsteroidBeltHandle,
} from '../shaders/spaceBackground';
import {
  createSunCoronaMaterial,
  createSunPhotosphereMaterial,
} from '../shaders/sunShader';
import type { QualityProfile } from '../perf/AdaptiveQualityManager';
import { MeteorSystem } from './MeteorSystem';

/**
 * Pre-allocated 29-point Eddington-Barbier limb-darkened concentric disk quadrature
 * for computing the exact luminance-weighted centroid of a partially eclipsed Sun
 * across ALL occluding bodies (Earth, Moon, Jupiter, Saturn, etc.) with ZERO per-frame GC!
 */
interface DiskSample {
  u: number;
  v: number;
  w: number;
}
const SUN_DISK_SAMPLES: DiskSample[] = (() => {
  const pts: DiskSample[] = [{ u: 0, v: 0, w: 1.0 }];
  const rings = [
    { r: 0.42, count: 8 },
    { r: 0.76, count: 12 },
    { r: 0.94, count: 8 },
  ];
  for (const ring of rings) {
    // Physical solar limb darkening weighting: pow(1 - r^2, 0.30)
    const mu = Math.sqrt(Math.max(0.02, 1 - ring.r * ring.r));
    const w = Math.pow(mu, 0.30);
    for (let i = 0; i < ring.count; i++) {
      const a = (i / ring.count) * Math.PI * 2 + ring.r * 0.5;
      pts.push({ u: Math.cos(a) * ring.r, v: Math.sin(a) * ring.r, w });
    }
  }
  return pts;
})();

export interface CelestialNode {
  id: BodyId;
  root: THREE.Group;
  bodyMesh: THREE.Mesh;
  hitMesh: THREE.Mesh;
  extras: THREE.Object3D[];
}

/**
 * Computes exact analytical visible fraction [0..1] of a disk of angular radius r1 (Sun)
 * when partially or fully eclipsed by an occluder disk of angular radius r2 at angular separation d.
 */
export function computeCircleVisibleFraction(r1: number, r2: number, d: number): number {
  if (r1 <= 1e-9) return 1;
  if (d >= r1 + r2) return 1; // No overlap
  if (d + r1 <= r2) return 0; // Sun completely behind occluder!
  if (d + r2 <= r1) {
    // Small transit completely inside solar disk
    return Math.max(0, 1 - (r2 * r2) / (r1 * r1));
  }
  const r1Sq = r1 * r1;
  const r2Sq = r2 * r2;
  const dSq = d * d;
  const cosA = Math.max(-1, Math.min(1, (dSq + r1Sq - r2Sq) / (2 * d * r1)));
  const cosB = Math.max(-1, Math.min(1, (dSq + r2Sq - r1Sq) / (2 * d * r2)));
  const part1 = r1Sq * Math.acos(cosA);
  const part2 = r2Sq * Math.acos(cosB);
  const part3 = 0.5 * Math.sqrt(Math.max(0, (-d + r1 + r2) * (d + r1 - r2) * (d - r1 + r2) * (d + r1 + r2)));
  const overlapArea = part1 + part2 - part3;
  const sunArea = Math.PI * r1Sq;
  return Math.max(0, Math.min(1, 1 - overlapArea / sunArea));
}

/**
 * Manages the entire 3D Solar System hierarchy, shaders, rings, atmospheres, aurorae,
 * asteroid belt, starfield, Milky Way, meteors, and orbital lines with Floating-Origin precision.
 */
export class SolarSystem {
  public readonly root = new THREE.Group();
  public readonly nodes = {} as Record<BodyId, CelestialNode>;
  public readonly hitMeshes: THREE.Mesh[] = [];
  public readonly meteors = new MeteorSystem();

  private readonly orbitGroup = new THREE.Group();
  private readonly orbitLines = new Map<BodyId, THREE.Line>();
  private readonly orbitMaterials = new Map<BodyId, THREE.LineBasicMaterial>();

  private readonly milkyWayDome: THREE.Mesh;
  private readonly starfield: THREE.Points;
  private readonly asteroidBelt: AsteroidBeltHandle;
  private readonly sunLight: THREE.PointLight;
  private readonly ambientLight: THREE.AmbientLight;

  private sunPhotoMat!: THREE.ShaderMaterial;
  private sunCoronaMat!: THREE.ShaderMaterial;

  private earthSurfaceMat!: THREE.ShaderMaterial;
  private earthCloudMat!: THREE.ShaderMaterial;
  private earthCloudMesh!: THREE.Mesh;
  private earthAtmosMat!: THREE.ShaderMaterial;
  private earthAtmosMesh!: THREE.Mesh;
  private earthAuroraMat!: THREE.ShaderMaterial;
  private earthAuroraMesh!: THREE.Mesh;

  private moonMat!: THREE.ShaderMaterial;
  private jupiterMat!: THREE.ShaderMaterial;
  private saturnSurfaceMat!: THREE.ShaderMaterial;
  private saturnRingMat!: THREE.ShaderMaterial;
  private uranusRingMat!: THREE.ShaderMaterial;
  private planetMats = new Map<BodyId, THREE.ShaderMaterial>();
  private atmosMats = new Map<BodyId, THREE.ShaderMaterial>();

  private currentScaleMode: ScaleMode = 'viewing';
  private lastOrbitDateMs = 0;
  public lastSunVisibility = 1.0;
  public lastSunCrescentTightness = 0.0;
  public readonly lastVisibleSunPos = new THREE.Vector3();
  public lastSunRenderRadius = 10.0;
  private smoothedSunRenderR = 10.0;
  private sunRenderRInitialized = false;

  private readonly _vSun = new THREE.Vector3();
  private readonly _vCam = new THREE.Vector3();
  private readonly _vToSun = new THREE.Vector3();
  private readonly _vToOcc = new THREE.Vector3();
  private readonly _vPole = new THREE.Vector3();
  private readonly _vTanRight = new THREE.Vector3();
  private readonly _vTanUp = new THREE.Vector3();
  private readonly _vSampleDir = new THREE.Vector3();
  private readonly _vCentroid = new THREE.Vector3();
  private readonly _occDirs: THREE.Vector3[] = Array.from({ length: 14 }, () => new THREE.Vector3());
  private readonly _occCosAlpha = new Float64Array(14);

  constructor(private readonly textures: TextureManager) {
    this.sunLight = new THREE.PointLight('#fff0dc', 1.45, 0, 0);
    this.root.add(this.sunLight);
    this.ambientLight = new THREE.AmbientLight('#141a28', 0.22);
    this.root.add(this.ambientLight);

    // 1. Layered Deep-Space Milky Way & Subtle Nebulae + 16,000 Parallax Stars
    const mwPlaceholder = this.textures.acquire('milky_way', (tex) => {
      if (this.milkyWayDome) {
        (this.milkyWayDome.material as THREE.ShaderMaterial).uniforms.uMap.value = tex;
      }
    });
    this.milkyWayDome = createMilkyWayDome(mwPlaceholder);
    this.root.add(this.milkyWayDome);

    this.starfield = createParallaxStarfield(16000);
    this.root.add(this.starfield);

    // 2. Main Asteroid Belt
    this.asteroidBelt = createAsteroidBelt(2200);
    this.asteroidBelt.updateScale('viewing', ASTRO_UNITS_PER_AU);
    this.root.add(this.asteroidBelt.mesh);

    // 3. All 14 celestial bodies
    this.buildSun();
    this.buildEarth();
    this.buildMoon();
    this.buildJupiter();
    this.buildSaturn();
    this.buildOtherPlanets();
    this.buildGalileanMoons();

    // 4. Low-frequency natural meteors
    this.root.add(this.meteors.group);

    // 5. Orbital path group
    this.root.add(this.orbitGroup);
    this.rebuildOrbitLines(new Date(), 'viewing');
  }

  private createNode(
    id: BodyId,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
  ): CelestialNode {
    const root = new THREE.Group();
    root.name = `body-${id}`;
    const bodyMesh = new THREE.Mesh(geo, mat);
    bodyMesh.name = id;
    bodyMesh.userData.bodyId = id;
    root.add(bodyMesh);

    const hitGeo = new THREE.SphereGeometry(1.18, 16, 12);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    const hitMesh = new THREE.Mesh(hitGeo, hitMat);
    hitMesh.userData.bodyId = id;
    root.add(hitMesh);

    this.hitMeshes.push(hitMesh);
    this.root.add(root);

    const node: CelestialNode = { id, root, bodyMesh, hitMesh, extras: [] };
    this.nodes[id] = node;
    return node;
  }

  private buildSun(): void {
    const geo = new THREE.SphereGeometry(1, 64, 48);
    const sunTex = this.textures.acquire('sun', (tex) => {
      if (this.sunPhotoMat) this.sunPhotoMat.uniforms.uMap.value = tex;
    });
    this.sunPhotoMat = createSunPhotosphereMaterial(sunTex);
    const node = this.createNode('sun', geo, this.sunPhotoMat);

    const coronaGeo = new THREE.SphereGeometry(1.44, 48, 36);
    this.sunCoronaMat = createSunCoronaMaterial();
    const coronaMesh = new THREE.Mesh(coronaGeo, this.sunCoronaMat);
    node.root.add(coronaMesh);
    node.extras.push(coronaMesh);
  }

  private buildEarth(): void {
    const geo = new THREE.SphereGeometry(1, 96, 64);
    const dayTex = this.textures.acquire('earth_day', (t) => {
      if (this.earthSurfaceMat) this.earthSurfaceMat.uniforms.uDayMap.value = t;
    });
    const nightTex = this.textures.acquire('earth_night', (t) => {
      if (this.earthSurfaceMat) this.earthSurfaceMat.uniforms.uNightMap.value = t;
      if (this.earthCloudMat) this.earthCloudMat.uniforms.uNightMap.value = t;
    });
    const cloudTex = this.textures.acquire('earth_clouds', (t) => {
      if (this.earthSurfaceMat) this.earthSurfaceMat.uniforms.uCloudMap.value = t;
      if (this.earthCloudMat) this.earthCloudMat.uniforms.uCloudMap.value = t;
    });

    this.earthSurfaceMat = createEarthSurfaceMaterial(dayTex, nightTex, cloudTex);
    const node = this.createNode('earth', geo, this.earthSurfaceMat);

    // Independent drifting cloud layer
    const cloudGeo = new THREE.SphereGeometry(1.0085, 84, 58);
    this.earthCloudMat = createEarthCloudMaterial(cloudTex, nightTex);
    this.earthCloudMesh = new THREE.Mesh(cloudGeo, this.earthCloudMat);
    node.bodyMesh.add(this.earthCloudMesh);
    node.extras.push(this.earthCloudMesh);

    // Multi-band optical-path Rayleigh + Mie Earth Atmosphere Shell (outer radius 1.072 R)
    const atmosGeo = new THREE.SphereGeometry(1.072, 72, 54);
    this.earthAtmosMat = createEarthAtmosphereMaterial();
    this.earthAtmosMesh = new THREE.Mesh(atmosGeo, this.earthAtmosMat);
    this.earthAtmosMesh.renderOrder = 12;
    node.root.add(this.earthAtmosMesh);
    node.extras.push(this.earthAtmosMesh);
    this.atmosMats.set('earth', this.earthAtmosMat);

    // Living 16-curtain organic North & South Polar Aurora
    const auroraGeo = createAuroraGeometry(1.0);
    this.earthAuroraMat = createAuroraMaterial();
    this.earthAuroraMesh = new THREE.Mesh(auroraGeo, this.earthAuroraMat);
    this.earthAuroraMesh.renderOrder = 11;
    node.bodyMesh.add(this.earthAuroraMesh);
    node.extras.push(this.earthAuroraMesh);
  }

  private buildMoon(): void {
    const geo = new THREE.SphereGeometry(1, 72, 54);
    const moonTex = this.textures.acquire('moon', (t) => {
      if (this.moonMat) this.moonMat.uniforms.uMap.value = t;
    });
    this.moonMat = createMoonMaterial(moonTex);
    this.createNode('moon', geo, this.moonMat);
  }

  private buildJupiter(): void {
    const geo = new THREE.SphereGeometry(1, 80, 60);
    const jupTex = this.textures.acquire('jupiter', (t) => {
      if (this.jupiterMat) this.jupiterMat.uniforms.uMap.value = t;
    });
    this.jupiterMat = createJupiterMaterial(jupTex);
    const node = this.createNode('jupiter', geo, this.jupiterMat);
    node.bodyMesh.scale.set(1, 0.945, 1);

    const atmosGeo = new THREE.SphereGeometry(1.032, 48, 36);
    const atmosMat = createAtmosphereMaterial({
      dayColor: '#dfbe94',
      twilightColor: '#c98856',
      intensity: 0.40,
      power: 4.0,
    });
    const atmosMesh = new THREE.Mesh(atmosGeo, atmosMat);
    atmosMesh.scale.set(1, 0.945, 1);
    node.root.add(atmosMesh);
    node.extras.push(atmosMesh);
    this.atmosMats.set('jupiter', atmosMat);
  }

  private buildSaturn(): void {
    const geo = new THREE.SphereGeometry(1, 72, 54);
    const satTex = this.textures.acquire('saturn', (t) => {
      if (this.saturnSurfaceMat) this.saturnSurfaceMat.uniforms.uMap.value = t;
    });
    const ringTex = this.textures.acquire('saturn_ring', (t) => {
      if (this.saturnSurfaceMat) this.saturnSurfaceMat.uniforms.uRingMap.value = t;
      if (this.saturnRingMat) this.saturnRingMat.uniforms.uRingMap.value = t;
    });

    this.saturnSurfaceMat = createSaturnSurfaceMaterial(
      satTex,
      ringTex,
      SATURN_RING_INNER_MULT,
      SATURN_RING_OUTER_MULT,
    );
    const node = this.createNode('saturn', geo, this.saturnSurfaceMat);
    node.bodyMesh.scale.set(1, 0.91, 1);

    const ringGeo = createPlanetaryRingGeometry(
      SATURN_RING_INNER_MULT,
      SATURN_RING_OUTER_MULT,
      220,
    );
    this.saturnRingMat = createSaturnRingMaterial(ringTex, 1.0);
    const ringMesh = new THREE.Mesh(ringGeo, this.saturnRingMat);
    ringMesh.renderOrder = 8;
    node.bodyMesh.add(ringMesh);
    node.extras.push(ringMesh);

    const atmosGeo = new THREE.SphereGeometry(1.034, 48, 36);
    const atmosMat = createAtmosphereMaterial({
      dayColor: '#ecd5a4',
      twilightColor: '#d99e62',
      intensity: 0.44,
      power: 3.8,
    });
    const atmosMesh = new THREE.Mesh(atmosGeo, atmosMat);
    atmosMesh.scale.set(1, 0.91, 1);
    node.root.add(atmosMesh);
    node.extras.push(atmosMesh);
    this.atmosMats.set('saturn', atmosMat);
  }

  private buildOtherPlanets(): void {
    // Mercury
    {
      const geo = new THREE.SphereGeometry(1, 64, 48);
      const tex = this.textures.acquire('mercury', (t) => {
        const m = this.planetMats.get('mercury');
        if (m) m.uniforms.uMap.value = t;
      });
      const mat = createTailoredPlanetMaterial({
        map: tex,
        roughness: 0.92,
        bumpStrength: 0.85,
        limbColor: '#c2bbb2',
        limbIntensity: 0.03,
        limbPower: 5.0,
      });
      this.planetMats.set('mercury', mat);
      this.createNode('mercury', geo, mat);
    }

    // Venus — silky sulfurous super-rotating atmosphere (zero black dots!)
    {
      const geo = new THREE.SphereGeometry(1, 64, 48);
      const atmTex = this.textures.acquire('venus_atmosphere', (t) => {
        const m = this.planetMats.get('venus');
        if (m) m.uniforms.uMap.value = t;
      });
      const surfTex = this.textures.acquire('venus_surface', (t) => {
        const m = this.planetMats.get('venus');
        if (m) m.uniforms.uSecondaryMap.value = t;
      });
      const mat = createTailoredPlanetMaterial({
        map: atmTex,
        secondaryMap: surfTex,
        secondaryMix: 0.10,
        roughness: 0.50,
        bumpStrength: 0.0,
        limbColor: '#ffdfa0',
        limbIntensity: 0.56,
        limbPower: 2.8,
        twilightColor: '#f59f45',
        twilightIntensity: 0.24,
        cloudDriftSpeed: 0.0020,
      });
      this.planetMats.set('venus', mat);
      const node = this.createNode('venus', geo, mat);

      const atmosGeo = new THREE.SphereGeometry(1.050, 48, 36);
      const atmosMat = createAtmosphereMaterial({
        dayColor: '#f7d894',
        twilightColor: '#e88b3a',
        intensity: 0.88,
        power: 3.1,
      });
      const atmosMesh = new THREE.Mesh(atmosGeo, atmosMat);
      node.root.add(atmosMesh);
      node.extras.push(atmosMesh);
      this.atmosMats.set('venus', atmosMat);
    }

    // Mars
    {
      const geo = new THREE.SphereGeometry(1, 72, 54);
      const tex = this.textures.acquire('mars', (t) => {
        const m = this.planetMats.get('mars');
        if (m) m.uniforms.uMap.value = t;
      });
      const mat = createTailoredPlanetMaterial({
        map: tex,
        roughness: 0.88,
        bumpStrength: 0.72,
        limbColor: '#e69b75',
        limbIntensity: 0.36,
        limbPower: 3.3,
        twilightColor: '#7ca7d9',
        twilightIntensity: 0.18,
      });
      this.planetMats.set('mars', mat);
      const node = this.createNode('mars', geo, mat);

      const atmosGeo = new THREE.SphereGeometry(1.038, 48, 36);
      const atmosMat = createAtmosphereMaterial({
        dayColor: '#df8c64',
        twilightColor: '#7fa8d8',
        intensity: 0.54,
        power: 3.6,
      });
      const atmosMesh = new THREE.Mesh(atmosGeo, atmosMat);
      node.root.add(atmosMesh);
      node.extras.push(atmosMesh);
      this.atmosMats.set('mars', atmosMat);
    }

    // Uranus
    {
      const geo = new THREE.SphereGeometry(1, 64, 48);
      const tex = this.textures.acquire('uranus', (t) => {
        const m = this.planetMats.get('uranus');
        if (m) m.uniforms.uMap.value = t;
      });
      const mat = createTailoredPlanetMaterial({
        map: tex,
        roughness: 0.45,
        bumpStrength: 0.0,
        limbColor: '#a0edf7',
        limbIntensity: 0.54,
        limbPower: 2.9,
        twilightColor: '#69c2d9',
        twilightIntensity: 0.12,
      });
      this.planetMats.set('uranus', mat);
      const node = this.createNode('uranus', geo, mat);

      const ringTex = this.textures.acquire('uranus_ring', (t) => {
        if (this.uranusRingMat) this.uranusRingMat.uniforms.uRingMap.value = t;
      });
      const ringGeo = createPlanetaryRingGeometry(
        URANUS_RING_INNER_MULT,
        URANUS_RING_OUTER_MULT,
        120,
      );
      this.uranusRingMat = createUranusRingMaterial(ringTex);
      const ringMesh = new THREE.Mesh(ringGeo, this.uranusRingMat);
      node.bodyMesh.add(ringMesh);
      node.extras.push(ringMesh);

      const atmosGeo = new THREE.SphereGeometry(1.044, 48, 36);
      const atmosMat = createAtmosphereMaterial({
        dayColor: '#8ee6f2',
        twilightColor: '#4c9ec4',
        intensity: 0.64,
        power: 3.4,
      });
      const atmosMesh = new THREE.Mesh(atmosGeo, atmosMat);
      node.root.add(atmosMesh);
      node.extras.push(atmosMesh);
      this.atmosMats.set('uranus', atmosMat);
    }

    // Neptune
    {
      const geo = new THREE.SphereGeometry(1, 64, 48);
      const tex = this.textures.acquire('neptune', (t) => {
        const m = this.planetMats.get('neptune');
        if (m) m.uniforms.uMap.value = t;
      });
      const mat = createTailoredPlanetMaterial({
        map: tex,
        roughness: 0.44,
        bumpStrength: 0.0,
        limbColor: '#5c9dff',
        limbIntensity: 0.70,
        limbPower: 2.8,
        twilightColor: '#365bd6',
        twilightIntensity: 0.18,
        cloudDriftSpeed: 0.0014,
      });
      this.planetMats.set('neptune', mat);
      const node = this.createNode('neptune', geo, mat);

      const atmosGeo = new THREE.SphereGeometry(1.046, 48, 36);
      const atmosMat = createAtmosphereMaterial({
        dayColor: '#4e8dff',
        twilightColor: '#2a4ab8',
        intensity: 0.80,
        power: 3.2,
      });
      const atmosMesh = new THREE.Mesh(atmosGeo, atmosMat);
      node.root.add(atmosMesh);
      node.extras.push(atmosMesh);
      this.atmosMats.set('neptune', atmosMat);
    }
  }

  private buildGalileanMoons(): void {
    const configs: Record<'io' | 'europa' | 'ganymede' | 'callisto', { rough: number; bump: number }> = {
      io: { rough: 0.78, bump: 0.55 },
      europa: { rough: 0.54, bump: 0.42 },
      ganymede: { rough: 0.84, bump: 0.62 },
      callisto: { rough: 0.90, bump: 0.74 },
    };

    for (const id of GALILEAN_MOON_IDS) {
      const mKey = id as 'io' | 'europa' | 'ganymede' | 'callisto';
      const geo = new THREE.SphereGeometry(1, 48, 36);
      const tex = this.textures.acquire(mKey, (t) => {
        const m = this.planetMats.get(id);
        if (m) m.uniforms.uMap.value = t;
      });
      const mat = createTailoredPlanetMaterial({
        map: tex,
        roughness: configs[mKey].rough,
        bumpStrength: configs[mKey].bump,
        limbColor: '#ffffff',
        limbIntensity: 0.03,
        limbPower: 4.5,
      });
      this.planetMats.set(id, mat);
      this.createNode(id, geo, mat);
    }
  }

  public rebuildOrbitLines(date: Date, scaleMode: ScaleMode): void {
    this.currentScaleMode = scaleMode;
    this.lastOrbitDateMs = date.getTime();

    for (const line of this.orbitLines.values()) {
      line.geometry.dispose();
      this.orbitGroup.remove(line);
    }
    this.orbitLines.clear();
    for (const mat of this.orbitMaterials.values()) {
      mat.dispose();
    }
    this.orbitMaterials.clear();

    const orbitBodies: BodyId[] = [...PLANET_IDS, 'moon', ...GALILEAN_MOON_IDS];
    for (const id of orbitBodies) {
      const isMoon = BODIES[id].category === 'moon';
      const pts = sampleOrbitPath(id, date, scaleMode, isMoon ? 96 : 192);
      const arr = new Float32Array(pts.length * 3);
      for (let i = 0; i < pts.length; i++) {
        arr[i * 3] = pts[i].x;
        arr[i * 3 + 1] = pts[i].y;
        arr[i * 3 + 2] = pts[i].z;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      const mat = new THREE.LineBasicMaterial({
        color: new THREE.Color(BODIES[id].accentColor),
        transparent: true,
        opacity: isMoon ? 0.14 : 0.15,
        depthWrite: false,
      });
      const line = new THREE.Line(geo, mat);
      line.frustumCulled = false;
      this.orbitLines.set(id, line);
      this.orbitMaterials.set(id, mat);
      this.orbitGroup.add(line);
    }

    this.asteroidBelt.updateScale(scaleMode, ASTRO_UNITS_PER_AU);
  }

  public setOrbitsVisible(visible: boolean): void {
    this.orbitGroup.visible = visible;
  }

  public isOrbitsVisible(): boolean {
    return this.orbitGroup.visible;
  }

  public setMeteorsVisible(visible: boolean): void {
    this.meteors.setEnabled(visible);
  }

  public setSelectedBodyHighlight(selectedId: BodyId | null): void {
    for (const [id, mat] of this.orbitMaterials.entries()) {
      const isMoon = BODIES[id].category === 'moon';
      mat.opacity = id === selectedId ? 0.44 : isMoon ? 0.13 : 0.14;
    }
  }

  public applyQuality(
    quality: ResolvedQuality,
    focusBody: BodyId | null,
    profile?: QualityProfile,
  ): void {
    const allowUltra = profile ? profile.allowUltraTextures : quality === 'ultra';
    this.textures.setQuality(quality, allowUltra);
    this.asteroidBelt.mesh.count = profile
      ? profile.asteroidCount
      : quality === 'power-saver'
        ? 550
        : quality === 'balanced'
          ? 1400
          : 2200;
    if (profile) {
      this.starfield.geometry.setDrawRange(0, profile.starCount);
    }
    this.earthAuroraMat.uniforms.uIntensity.value = quality === 'power-saver' ? 0.96 : 1.08;

    // 8K hero textures load ONLY on Desktop Ultra — keeps mobile VRAM lean & stutter-free!
    if (allowUltra && quality === 'ultra') {
      this.textures.requestUltraUpgrade('milky_way', quality, true);
      if (focusBody === 'earth' || focusBody === null) {
        this.textures.requestUltraUpgrade('earth_day', quality, true);
        this.textures.requestUltraUpgrade('earth_night', quality, true);
        this.textures.requestUltraUpgrade('earth_clouds', quality, true);
      }
      if (focusBody === 'moon') {
        this.textures.requestUltraUpgrade('moon', quality, true);
      }
    }
  }

  public update(
    frame: EphemerisFrame,
    originWorld: Vec3D,
    camera: THREE.PerspectiveCamera,
    dt: number,
    elapsedSec: number,
    simEpochMs: number,
    scaleMode: ScaleMode,
    focusBody: BodyId | null,
    astroScaleBlend = scaleMode === 'astronomical' ? 1 : 0,
  ): void {
    if (
      scaleMode !== this.currentScaleMode ||
      Math.abs(simEpochMs - this.lastOrbitDateMs) > 120 * 86400 * 1000
    ) {
      this.rebuildOrbitLines(new Date(simEpochMs), scaleMode);
    }

    // 1. Spatially-continuous, focus-independent & temporally-damped Sun display radius!
    // Fixes the 36.5s-37s sudden Sun pop permanently: when a sunrise or planetary scene ends and
    // transitions to another planet or overview, the Sun NEVER jumps on focusBody change — it only
    // expands smoothly once the camera physically pulls far away from all planets into deep space!
    let targetSunR = frame.sun.worldRadius;
    if (astroScaleBlend < 0.999) {
      let minPlanetNormDist = Infinity;
      for (const id of BODY_ORDER) {
        if (id === 'sun') continue;
        const st = frame[id];
        const dx = camera.position.x - (st.worldPos.x - originWorld.x);
        const dy = camera.position.y - (st.worldPos.y - originWorld.y);
        const dz = camera.position.z - (st.worldPos.z - originWorld.z);
        const normD = Math.hypot(dx, dy, dz) / Math.max(st.worldRadius, 0.05);
        if (normD < minPlanetNormDist) minPlanetNormDist = normD;
      }
      const camToSunDist = Math.hypot(
        camera.position.x - (frame.sun.worldPos.x - originWorld.x),
        camera.position.y - (frame.sun.worldPos.y - originWorld.y),
        camera.position.z - (frame.sun.worldPos.z - originWorld.z),
      );
      // Close to ANY planet/moon (< 7.5 R) -> realistic compact telephoto Sun (~2.8° apparent diameter);
      // Smoothly blends back to full viewing radius ONLY after pulling far away (7.5 -> 24 R) or approaching Sun itself!
      const planetCloseFactor = 1.0 - THREE.MathUtils.smoothstep(minPlanetNormDist, 7.5, 24.0);
      const sunCloseRelease = 1.0 - THREE.MathUtils.smoothstep(camToSunDist, 18.0, 38.0);
      const orbitalClampWeight =
        Math.max(0, planetCloseFactor * (1.0 - sunCloseRelease)) * (1.0 - astroScaleBlend);
      const realisticOrbitalSunR = Math.min(
        frame.sun.worldRadius,
        Math.max(1.32, camToSunDist * 0.0255),
      );
      targetSunR = THREE.MathUtils.lerp(
        frame.sun.worldRadius,
        realisticOrbitalSunR,
        orbitalClampWeight,
      );
    }

    if (!this.sunRenderRInitialized) {
      this.smoothedSunRenderR = targetSunR;
      this.sunRenderRInitialized = true;
    } else {
      const sunDamp = 1.0 - Math.exp(-2.2 * Math.max(0.001, dt));
      this.smoothedSunRenderR += (targetSunR - this.smoothedSunRenderR) * sunDamp;
    }
    const sunRenderR = this.smoothedSunRenderR;
    this.lastSunRenderRadius = sunRenderR;

    for (const id of BODY_ORDER) {
      const state = frame[id];
      const node = this.nodes[id];
      node.root.position.set(
        state.worldPos.x - originWorld.x,
        state.worldPos.y - originWorld.y,
        state.worldPos.z - originWorld.z,
      );
      node.root.scale.setScalar(id === 'sun' ? sunRenderR : state.worldRadius);
      node.bodyMesh.quaternion.copy(state.orientation);
    }

    // Skybox & multi-layer starfield anchored around camera
    this.milkyWayDome.position.copy(camera.position);
    this.starfield.position.set(
      camera.position.x * 0.996,
      camera.position.y * 0.996,
      camera.position.z * 0.996,
    );

    const sunNode = this.nodes.sun;
    const sunPos = sunNode.root.position;
    const earthPos = this.nodes.earth.root.position;
    const jupiterPos = this.nodes.jupiter.root.position;

    this.sunLight.position.copy(sunPos);
    this.asteroidBelt.mesh.position.copy(sunPos);
    const simDaysSinceJ2000 = (simEpochMs - Date.UTC(2000, 0, 1, 12, 0, 0)) / 86400000;
    this.asteroidBelt.updateRotation(simDaysSinceJ2000);

    for (const [id, line] of this.orbitLines.entries()) {
      if (id === 'moon') {
        line.position.copy(earthPos);
      } else if (GALILEAN_MOON_IDS.includes(id)) {
        line.position.copy(jupiterPos);
      } else {
        line.position.copy(sunPos);
      }
    }

    // 2. Exact analytical Sun occlusion + Luminance-Weighted Visible Solar Crescent Centroid!
    this.computeSunOcclusionState(frame, originWorld, camera, sunRenderR);
    this.sunPhotoMat.uniforms.uTime.value = elapsedSec;
    this.sunCoronaMat.uniforms.uTime.value = elapsedSec;
    this.sunCoronaMat.uniforms.uVisibility.value = this.lastSunVisibility;

    // 3. Earth uniforms + Distance-Aware Layer LOD (skip heavy clouds/aurora/atmos when Earth is tiny/far!)
    const eSun = frame.earth.trueSunDir;
    const earthR = frame.earth.worldRadius;
    const camToEarth = camera.position.distanceTo(earthPos);
    const earthCloseLod = camToEarth < earthR * 36.0;
    this.earthCloudMesh.visible = earthCloseLod;
    this.earthAuroraMesh.visible = camToEarth < earthR * 24.0;
    this.earthAtmosMesh.visible = camToEarth < earthR * 72.0;

    this.earthSurfaceMat.uniforms.uSunDir.value.set(eSun.x, eSun.y, eSun.z);
    if (earthCloseLod) {
      this.earthCloudMat.uniforms.uSunDir.value.set(eSun.x, eSun.y, eSun.z);
      this.earthCloudMat.uniforms.uTime.value = elapsedSec;
    }
    if (this.earthAtmosMesh.visible) {
      this.earthAtmosMat.uniforms.uSunDir.value.set(eSun.x, eSun.y, eSun.z);
      this.earthAtmosMat.uniforms.uEarthCenter.value.copy(earthPos);
      this.earthAtmosMat.uniforms.uEarthRadius.value = earthR;
      this.earthAtmosMat.uniforms.uAtmosRadius.value = earthR * 1.072;
    }
    if (this.earthAuroraMesh.visible) {
      this.earthAuroraMat.uniforms.uSunDir.value.set(eSun.x, eSun.y, eSun.z);
      this.earthAuroraMat.uniforms.uTime.value = elapsedSec;
    }

    const cloudOffset = (elapsedSec * 0.00095) % 1.0;
    this.earthSurfaceMat.uniforms.uCloudOffset.value = cloudOffset;
    if (earthCloseLod) {
      this.earthCloudMat.uniforms.uCloudOffset.value = cloudOffset;
    }

    this.earthSurfaceMat.uniforms.uEclipseOccluderPos.value.copy(this.nodes.moon.root.position);
    this.earthSurfaceMat.uniforms.uEclipseOccluderRadius.value = frame.moon.worldRadius;

    // 4. Moon uniforms
    const mSun = frame.moon.trueSunDir;
    this.moonMat.uniforms.uSunDir.value.set(mSun.x, mSun.y, mSun.z);
    this.moonMat.uniforms.uEarthPos.value.copy(earthPos);
    this.moonMat.uniforms.uEarthRadius.value = earthR;

    // 5. Jupiter & Galilean moons (cull tiny sub-pixel Galilean moons when far from Jupiter!)
    const jSun = frame.jupiter.trueSunDir;
    const camToJupiter = camera.position.distanceTo(jupiterPos);
    const showGalilean =
      camToJupiter < frame.jupiter.worldRadius * 48.0 ||
      focusBody === 'jupiter' ||
      focusBody === 'io' ||
      focusBody === 'europa' ||
      focusBody === 'ganymede' ||
      focusBody === 'callisto';

    this.jupiterMat.uniforms.uSunDir.value.set(jSun.x, jSun.y, jSun.z);
    this.jupiterMat.uniforms.uTime.value = elapsedSec;
    const jAtmos = this.atmosMats.get('jupiter');
    if (jAtmos) jAtmos.uniforms.uSunDir.value.set(jSun.x, jSun.y, jSun.z);

    const moonPosArr = this.jupiterMat.uniforms.uMoonPositions.value as THREE.Vector3[];
    const moonRadArr = this.jupiterMat.uniforms.uMoonRadii.value as number[];
    for (let i = 0; i < GALILEAN_MOON_IDS.length; i++) {
      const mId = GALILEAN_MOON_IDS[i];
      const mNode = this.nodes[mId];
      mNode.root.visible = showGalilean;
      moonPosArr[i].copy(mNode.root.position);
      moonRadArr[i] = frame[mId].worldRadius;

      if (showGalilean) {
        const mMat = this.planetMats.get(mId);
        if (mMat) {
          const ms = frame[mId].trueSunDir;
          mMat.uniforms.uSunDir.value.set(ms.x, ms.y, ms.z);
          mMat.uniforms.uTime.value = elapsedSec;
          mMat.uniforms.uOccluderPos.value.copy(jupiterPos);
          mMat.uniforms.uOccluderRadius.value = frame.jupiter.worldRadius;
        }
      }
    }

    // 6. Saturn & Rings mutual shadows
    const sSun = frame.saturn.trueSunDir;
    const satPos = this.nodes.saturn.root.position;
    const satR = frame.saturn.worldRadius;
    this._vPole.set(frame.saturn.northPole.x, frame.saturn.northPole.y, frame.saturn.northPole.z);

    this.saturnSurfaceMat.uniforms.uSunDir.value.set(sSun.x, sSun.y, sSun.z);
    this.saturnSurfaceMat.uniforms.uSaturnCenter.value.copy(satPos);
    this.saturnSurfaceMat.uniforms.uRingNormal.value.copy(this._vPole);
    this.saturnSurfaceMat.uniforms.uRingInner.value = satR * SATURN_RING_INNER_MULT;
    this.saturnSurfaceMat.uniforms.uRingOuter.value = satR * SATURN_RING_OUTER_MULT;

    this.saturnRingMat.uniforms.uSunDir.value.set(sSun.x, sSun.y, sSun.z);
    this.saturnRingMat.uniforms.uSaturnCenter.value.copy(satPos);
    this.saturnRingMat.uniforms.uSaturnRadius.value = satR * 0.96;

    const sAtmos = this.atmosMats.get('saturn');
    if (sAtmos) sAtmos.uniforms.uSunDir.value.set(sSun.x, sSun.y, sSun.z);

    // 7. Remaining planets
    const others: BodyId[] = ['mercury', 'venus', 'mars', 'uranus', 'neptune'];
    for (const id of others) {
      const pSun = frame[id].trueSunDir;
      const mat = this.planetMats.get(id);
      if (mat) {
        mat.uniforms.uSunDir.value.set(pSun.x, pSun.y, pSun.z);
        mat.uniforms.uTime.value = elapsedSec;
      }
      const atmos = this.atmosMats.get(id);
      if (atmos) {
        atmos.uniforms.uSunDir.value.set(pSun.x, pSun.y, pSun.z);
      }
    }
    this.uranusRingMat.uniforms.uSunDir.value.set(
      frame.uranus.trueSunDir.x,
      frame.uranus.trueSunDir.y,
      frame.uranus.trueSunDir.z,
    );

    // 8. Low-frequency natural meteors
    this.meteors.update(dt, frame, originWorld, camera, focusBody);
  }

  /**
   * Computes exact visible solar disk fraction [0..1] AND the luminance-weighted 3D position
   * of the exposed solar crescent across ALL foreground occluding bodies (zero per-frame GC).
   *
   * - Fully occluded -> visibility = 0 (direct lens flare strictly disabled!)
   * - Partially emerged -> visibleSunPos shifts onto the EXPOSED solar crescent outside Earth's/planet's limb
   *   so the Lens Flare NEVER appears centered on the dark foreground planet surface!
   * - Fully visible -> visibleSunPos matches the exact geometric Sun center!
   */
  public computeSunOcclusionState(
    frame: EphemerisFrame,
    originWorld: Vec3D,
    camera: THREE.PerspectiveCamera,
    effectiveSunRadius?: number,
  ): void {
    this._vCam.copy(camera.position);
    this._vSun.set(
      frame.sun.worldPos.x - originWorld.x,
      frame.sun.worldPos.y - originWorld.y,
      frame.sun.worldPos.z - originWorld.z,
    );
    this.lastVisibleSunPos.copy(this._vSun);
    this.lastSunCrescentTightness = 0;

    this._vToSun.subVectors(this._vSun, this._vCam);
    const distSun = this._vToSun.length();
    if (distSun < 1e-4) {
      this.lastSunVisibility = 1;
      return;
    }
    this._vToSun.divideScalar(distSun);

    // Behind camera -> strictly 0 visibility
    const camForward = this._vPole.set(0, 0, -1).applyQuaternion(camera.quaternion);
    if (camForward.dot(this._vToSun) < -0.15) {
      this.lastSunVisibility = 0;
      return;
    }

    const sunR = effectiveSunRadius ?? frame.sun.worldRadius;
    const alphaSun = Math.asin(Math.min(0.9999, sunR / distSun));
    let minVis = 1.0;
    let activeOccCount = 0;

    for (const id of BODY_ORDER) {
      if (id === 'sun') continue;
      const st = frame[id];
      this._vToOcc.set(
        st.worldPos.x - originWorld.x - this._vCam.x,
        st.worldPos.y - originWorld.y - this._vCam.y,
        st.worldPos.z - originWorld.z - this._vCam.z,
      );
      const proj = this._vToOcc.dot(this._vToSun);
      if (proj <= 0 || proj >= distSun) continue;
      const distOcc = this._vToOcc.length();
      if (distOcc <= st.worldRadius) {
        this.lastSunVisibility = 0;
        return;
      }

      const cosSep = THREE.MathUtils.clamp(proj / distOcc, -1, 1);
      const sep = Math.acos(cosSep);
      const alphaOcc = Math.asin(Math.min(0.9999, st.worldRadius / distOcc));

      if (sep < alphaSun + alphaOcc) {
        const vis = computeCircleVisibleFraction(alphaSun, alphaOcc, sep);
        if (vis < minVis) minVis = vis;
        if (activeOccCount < this._occDirs.length) {
          this._occDirs[activeOccCount].copy(this._vToOcc).divideScalar(distOcc);
          this._occCosAlpha[activeOccCount] = Math.cos(alphaOcc);
          activeOccCount++;
        }
      }
    }

    const analyticalVis = THREE.MathUtils.clamp(minVis, 0, 1);
    this.lastSunVisibility = analyticalVis;

    // Fast path: 100% occluded or 100% unobstructed -> centroid is exact Sun center (or flare hidden!)
    if (analyticalVis <= 0.002 || analyticalVis >= 0.996 || activeOccCount === 0) {
      return;
    }

    // Partial eclipse: 29-point Eddington-Barbier weighted visible-crescent centroid calculation!
    // Build orthonormal tangent basis perpendicular to _vToSun
    if (Math.abs(this._vToSun.y) < 0.92) {
      this._vTanRight.set(0, 1, 0).cross(this._vToSun).normalize();
    } else {
      this._vTanRight.set(1, 0, 0).cross(this._vToSun).normalize();
    }
    this._vTanUp.crossVectors(this._vToSun, this._vTanRight).normalize();

    const tanAlphaSun = Math.tan(alphaSun);
    this._vCentroid.set(0, 0, 0);
    let visibleWeight = 0;

    for (let i = 0; i < SUN_DISK_SAMPLES.length; i++) {
      const s = SUN_DISK_SAMPLES[i];
      this._vSampleDir
        .copy(this._vToSun)
        .addScaledVector(this._vTanRight, s.u * tanAlphaSun)
        .addScaledVector(this._vTanUp, s.v * tanAlphaSun)
        .normalize();

      let occluded = false;
      for (let k = 0; k < activeOccCount; k++) {
        if (this._vSampleDir.dot(this._occDirs[k]) > this._occCosAlpha[k]) {
          occluded = true;
          break;
        }
      }
      if (!occluded) {
        this._vCentroid.addScaledVector(this._vSampleDir, s.w);
        visibleWeight += s.w;
      }
    }

    if (visibleWeight > 1e-6) {
      this._vCentroid.normalize();
      this.lastVisibleSunPos.copy(this._vCam).addScaledVector(this._vCentroid, distSun);
      this.lastSunCrescentTightness = 1.0 - analyticalVis;
    } else {
      // Edge sliver thinner than quadrature spacing: shift analytically to outer exposed limb away from primary occluder!
      this._vCentroid
        .copy(this._vToSun)
        .addScaledVector(this._occDirs[0], -this._vToSun.dot(this._occDirs[0]));
      if (this._vCentroid.lengthSq() > 1e-10) {
        this._vCentroid.normalize();
        this._vSampleDir
          .copy(this._vToSun)
          .addScaledVector(this._vCentroid, tanAlphaSun * 0.94)
          .normalize();
        this.lastVisibleSunPos.copy(this._vCam).addScaledVector(this._vSampleDir, distSun);
        this.lastSunCrescentTightness = 1.0;
      }
    }
  }

  public dispose(): void {
    for (const node of Object.values(this.nodes)) {
      node.bodyMesh.geometry.dispose();
      (node.bodyMesh.material as THREE.Material).dispose();
      node.hitMesh.geometry.dispose();
      (node.hitMesh.material as THREE.Material).dispose();
      for (const extra of node.extras) {
        if (extra instanceof THREE.Mesh) {
          extra.geometry.dispose();
          (extra.material as THREE.Material).dispose();
        }
      }
    }
    for (const line of this.orbitLines.values()) {
      line.geometry.dispose();
    }
    for (const mat of this.orbitMaterials.values()) {
      mat.dispose();
    }
    this.meteors.dispose();
    this.milkyWayDome.geometry.dispose();
    (this.milkyWayDome.material as THREE.Material).dispose();
    this.starfield.geometry.dispose();
    (this.starfield.material as THREE.Material).dispose();
    this.asteroidBelt.dispose();
  }
}
