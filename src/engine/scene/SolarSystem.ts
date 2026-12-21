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
  createSunFlareMaterial,
  createSunPhotosphereMaterial,
} from '../shaders/sunShader';

export interface CelestialNode {
  id: BodyId;
  root: THREE.Group;
  bodyMesh: THREE.Mesh;
  hitMesh: THREE.Mesh; // Raycast target
  extras: THREE.Object3D[];
}

/**
 * Manages the entire 3D Solar System hierarchy, shaders, rings, atmospheres, aurorae,
 * asteroid belt, starfield, Milky Way, and orbital lines with Floating-Origin precision.
 */
export class SolarSystem {
  public readonly root = new THREE.Group();
  public readonly nodes = {} as Record<BodyId, CelestialNode>;
  public readonly hitMeshes: THREE.Mesh[] = [];

  private readonly orbitGroup = new THREE.Group();
  private readonly orbitLines = new Map<BodyId, THREE.Line>();
  private readonly orbitMaterials = new Map<BodyId, THREE.LineBasicMaterial>();

  private readonly milkyWayDome: THREE.Mesh;
  private readonly starfield: THREE.Points;
  private readonly asteroidBelt: AsteroidBeltHandle;
  private readonly sunLight: THREE.PointLight;
  private readonly ambientLight: THREE.AmbientLight;

  // Special shader material refs for fast per-frame uniform updates (zero allocations)
  private sunPhotoMat!: THREE.ShaderMaterial;
  private sunCoronaMat!: THREE.ShaderMaterial;
  private sunFlareMat!: THREE.ShaderMaterial;
  private sunFlareMesh!: THREE.Mesh;

  private earthSurfaceMat!: THREE.ShaderMaterial;
  private earthCloudMat!: THREE.ShaderMaterial;
  private earthAtmosMat!: THREE.ShaderMaterial;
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

  // Reusable scratch vectors (zero per-frame GC churn)
  private readonly _vSun = new THREE.Vector3();
  private readonly _vCam = new THREE.Vector3();
  private readonly _vToSun = new THREE.Vector3();
  private readonly _vToOcc = new THREE.Vector3();
  private readonly _vPole = new THREE.Vector3();

  constructor(private readonly textures: TextureManager) {
    // Subtle light for the instanced asteroid belt (planets use custom shader lighting)
    this.sunLight = new THREE.PointLight('#fff0dc', 1.45, 0, 0);
    this.root.add(this.sunLight);
    this.ambientLight = new THREE.AmbientLight('#141a28', 0.22);
    this.root.add(this.ambientLight);

    // 1. Deep space Milky Way & 3D parallax starfield
    const mwPlaceholder = this.textures.acquire('milky_way', (tex) => {
      if (this.milkyWayDome) {
        (this.milkyWayDome.material as THREE.ShaderMaterial).uniforms.uMap.value = tex;
      }
    });
    this.milkyWayDome = createMilkyWayDome(mwPlaceholder);
    this.root.add(this.milkyWayDome);

    this.starfield = createParallaxStarfield(13000);
    this.root.add(this.starfield);

    // 2. Main Asteroid Belt
    this.asteroidBelt = createAsteroidBelt(2400);
    this.asteroidBelt.updateScale('viewing', ASTRO_UNITS_PER_AU);
    this.root.add(this.asteroidBelt.mesh);

    // 3. Build all 14 celestial bodies
    this.buildSun();
    this.buildEarth();
    this.buildMoon();
    this.buildJupiter();
    this.buildSaturn();
    this.buildOtherPlanets();
    this.buildGalileanMoons();

    // 4. Orbital path group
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

    // Slightly enlarged invisible sphere for comfortable click/tap selection even at distance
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

    // Volumetric corona outer shell
    const coronaGeo = new THREE.SphereGeometry(1.42, 48, 36);
    this.sunCoronaMat = createSunCoronaMaterial();
    const coronaMesh = new THREE.Mesh(coronaGeo, this.sunCoronaMat);
    node.root.add(coronaMesh);
    node.extras.push(coronaMesh);

    // Billboard solar lens flare & radial glow (always faces camera, scales gracefully with occlusion)
    const flareGeo = new THREE.PlaneGeometry(1, 1);
    this.sunFlareMat = createSunFlareMaterial();
    this.sunFlareMesh = new THREE.Mesh(flareGeo, this.sunFlareMat);
    this.sunFlareMesh.renderOrder = 50;
    this.sunFlareMesh.frustumCulled = false;
    node.root.add(this.sunFlareMesh);
    node.extras.push(this.sunFlareMesh);
  }

  private buildEarth(): void {
    const geo = new THREE.SphereGeometry(1, 96, 64);
    const dayTex = this.textures.acquire('earth_day', (t) => {
      if (this.earthSurfaceMat) this.earthSurfaceMat.uniforms.uDayMap.value = t;
    });
    const nightTex = this.textures.acquire('earth_night', (t) => {
      if (this.earthSurfaceMat) this.earthSurfaceMat.uniforms.uNightMap.value = t;
    });
    const cloudTex = this.textures.acquire('earth_clouds', (t) => {
      if (this.earthSurfaceMat) this.earthSurfaceMat.uniforms.uCloudMap.value = t;
      if (this.earthCloudMat) this.earthCloudMat.uniforms.uCloudMap.value = t;
    });

    this.earthSurfaceMat = createEarthSurfaceMaterial(dayTex, nightTex, cloudTex);
    const node = this.createNode('earth', geo, this.earthSurfaceMat);

    // Independent cloud shell (parented to bodyMesh so clouds share Earth's tilt & rotation + add independent drift)
    const cloudGeo = new THREE.SphereGeometry(1.009, 80, 56);
    this.earthCloudMat = createEarthCloudMaterial(cloudTex);
    const cloudMesh = new THREE.Mesh(cloudGeo, this.earthCloudMat);
    node.bodyMesh.add(cloudMesh);
    node.extras.push(cloudMesh);

    // Rayleigh-Mie blue atmosphere halo
    const atmosGeo = new THREE.SphereGeometry(1.052, 64, 48);
    this.earthAtmosMat = createAtmosphereMaterial({
      dayColor: '#4fa3ff',
      twilightColor: '#ff7e42',
      intensity: 1.22,
      power: 3.1,
    });
    const atmosMesh = new THREE.Mesh(atmosGeo, this.earthAtmosMat);
    node.root.add(atmosMesh);
    node.extras.push(atmosMesh);
    this.atmosMats.set('earth', this.earthAtmosMat);

    // Organic multi-curtain North & South Polar Aurora Borealis / Australis (anchored to Earth's geomagnetic poles)
    const auroraGeo = createAuroraGeometry(1.0);
    this.earthAuroraMat = createAuroraMaterial();
    this.earthAuroraMesh = new THREE.Mesh(auroraGeo, this.earthAuroraMat);
    this.earthAuroraMesh.renderOrder = 10;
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
    // Subtle oblateness of rapidly spinning Jupiter (polar radius ~0.935 equatorial)
    node.bodyMesh.scale.set(1, 0.945, 1);

    const atmosGeo = new THREE.SphereGeometry(1.032, 48, 36);
    const atmosMat = createAtmosphereMaterial({
      dayColor: '#dfbe94',
      twilightColor: '#c98856',
      intensity: 0.42,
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
    // Saturn oblateness (~0.902 polar ratio)
    node.bodyMesh.scale.set(1, 0.91, 1);

    // Multi-layered Saturn Ring mesh parented to Saturn's equatorial plane (rotates with axial tilt)
    const ringGeo = createPlanetaryRingGeometry(
      SATURN_RING_INNER_MULT,
      SATURN_RING_OUTER_MULT,
      200,
    );
    this.saturnRingMat = createSaturnRingMaterial(ringTex, 1.0);
    const ringMesh = new THREE.Mesh(ringGeo, this.saturnRingMat);
    ringMesh.renderOrder = 6;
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
    // Mercury — crisp cratered airless regolith
    {
      const geo = new THREE.SphereGeometry(1, 64, 48);
      const tex = this.textures.acquire('mercury', (t) => {
        this.planetMats.get('mercury')!.uniforms.uMap.value = t;
      });
      const mat = createTailoredPlanetMaterial({
        map: tex,
        roughness: 0.92,
        bumpStrength: 0.72,
        limbColor: '#c2bbb2',
        limbIntensity: 0.04,
        limbPower: 5.0,
      });
      this.planetMats.set('mercury', mat);
      this.createNode('mercury', geo, mat);
    }

    // Venus — thick super-rotating sulfurous golden-ivory cloud deck + dense warm limb scatter
    {
      const geo = new THREE.SphereGeometry(1, 64, 48);
      const atmTex = this.textures.acquire('venus_atmosphere', (t) => {
        this.planetMats.get('venus')!.uniforms.uMap.value = t;
      });
      const surfTex = this.textures.acquire('venus_surface', (t) => {
        this.planetMats.get('venus')!.uniforms.uSecondaryMap.value = t;
      });
      const mat = createTailoredPlanetMaterial({
        map: atmTex,
        secondaryMap: surfTex,
        secondaryMix: 0.14,
        roughness: 0.52,
        bumpStrength: 0.04,
        limbColor: '#ffdfa0',
        limbIntensity: 0.56,
        limbPower: 2.8,
        twilightColor: '#f59f45',
        twilightIntensity: 0.24,
        cloudDriftSpeed: 0.0022,
      });
      this.planetMats.set('venus', mat);
      const node = this.createNode('venus', geo, mat);

      const atmosGeo = new THREE.SphereGeometry(1.048, 48, 36);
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

    // Mars — iron-oxide dusty terrain + micro-relief + thin dusty salmon/blue twilight atmosphere
    {
      const geo = new THREE.SphereGeometry(1, 72, 54);
      const tex = this.textures.acquire('mars', (t) => {
        this.planetMats.get('mars')!.uniforms.uMap.value = t;
      });
      const mat = createTailoredPlanetMaterial({
        map: tex,
        roughness: 0.86,
        bumpStrength: 0.58,
        limbColor: '#e69b75',
        limbIntensity: 0.34,
        limbPower: 3.3,
        twilightColor: '#7ca7d9', // Authentic Martian blue-tinted sunset scattering!
        twilightIntensity: 0.16,
      });
      this.planetMats.set('mars', mat);
      const node = this.createNode('mars', geo, mat);

      const atmosGeo = new THREE.SphereGeometry(1.036, 48, 36);
      const atmosMat = createAtmosphereMaterial({
        dayColor: '#df8c64',
        twilightColor: '#7fa8d8',
        intensity: 0.52,
        power: 3.6,
      });
      const atmosMesh = new THREE.Mesh(atmosGeo, atmosMat);
      node.root.add(atmosMesh);
      node.extras.push(atmosMesh);
      this.atmosMats.set('mars', atmosMat);
    }

    // Uranus — serene cyan-aquamarine methane ice giant + faint vertical rings
    {
      const geo = new THREE.SphereGeometry(1, 64, 48);
      const tex = this.textures.acquire('uranus', (t) => {
        this.planetMats.get('uranus')!.uniforms.uMap.value = t;
      });
      const mat = createTailoredPlanetMaterial({
        map: tex,
        roughness: 0.45,
        bumpStrength: 0.0,
        limbColor: '#a0edf7',
        limbIntensity: 0.52,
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

      const atmosGeo = new THREE.SphereGeometry(1.042, 48, 36);
      const atmosMat = createAtmosphereMaterial({
        dayColor: '#8ee6f2',
        twilightColor: '#4c9ec4',
        intensity: 0.62,
        power: 3.4,
      });
      const atmosMesh = new THREE.Mesh(atmosGeo, atmosMat);
      node.root.add(atmosMesh);
      node.extras.push(atmosMesh);
      this.atmosMats.set('uranus', atmosMat);
    }

    // Neptune — rich deep cobalt-azure ice giant with subtle atmospheric streaks
    {
      const geo = new THREE.SphereGeometry(1, 64, 48);
      const tex = this.textures.acquire('neptune', (t) => {
        this.planetMats.get('neptune')!.uniforms.uMap.value = t;
      });
      const mat = createTailoredPlanetMaterial({
        map: tex,
        roughness: 0.44,
        bumpStrength: 0.02,
        limbColor: '#5c9dff',
        limbIntensity: 0.68,
        limbPower: 2.8,
        twilightColor: '#365bd6',
        twilightIntensity: 0.18,
        cloudDriftSpeed: 0.0014,
      });
      this.planetMats.set('neptune', mat);
      const node = this.createNode('neptune', geo, mat);

      const atmosGeo = new THREE.SphereGeometry(1.045, 48, 36);
      const atmosMat = createAtmosphereMaterial({
        dayColor: '#4e8dff',
        twilightColor: '#2a4ab8',
        intensity: 0.78,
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
      io: { rough: 0.78, bump: 0.45 },
      europa: { rough: 0.56, bump: 0.35 },
      ganymede: { rough: 0.84, bump: 0.52 },
      callisto: { rough: 0.90, bump: 0.64 },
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
        limbIntensity: 0.04,
        limbPower: 4.5,
      });
      this.planetMats.set(id, mat);
      this.createNode(id, geo, mat);
    }
  }

  /**
   * Rebuilds orbital path geometries from real ephemeris sampling across each body's orbital period.
   */
  public rebuildOrbitLines(date: Date, scaleMode: ScaleMode): void {
    this.currentScaleMode = scaleMode;
    this.lastOrbitDateMs = date.getTime();

    // Dispose old orbit geometries cleanly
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
        opacity: isMoon ? 0.16 : 0.17,
        depthWrite: false,
      });
      const line = new THREE.Line(geo, mat);
      line.frustumCulled = false;
      this.orbitLines.set(id, line);
      this.orbitMaterials.set(id, mat);
      this.orbitGroup.add(line);
    }

    // Update asteroid belt scale
    this.asteroidBelt.updateScale(scaleMode, ASTRO_UNITS_PER_AU);
  }

  public setOrbitsVisible(visible: boolean): void {
    this.orbitGroup.visible = visible;
  }

  public setSelectedBodyHighlight(selectedId: BodyId | null): void {
    for (const [id, mat] of this.orbitMaterials.entries()) {
      const isMoon = BODIES[id].category === 'moon';
      if (id === selectedId) {
        mat.opacity = 0.48;
      } else {
        mat.opacity = isMoon ? 0.14 : 0.16;
      }
    }
  }

  public applyQuality(quality: ResolvedQuality, focusBody: BodyId | null): void {
    this.textures.setQuality(quality);
    // Keep asteroid belt & aurora detail responsive to quality tier
    this.asteroidBelt.mesh.count =
      quality === 'low' ? 600 : quality === 'medium' ? 1200 : quality === 'high' ? 1900 : 2400;
    this.earthAuroraMesh.visible = true;
    this.earthAuroraMat.uniforms.uIntensity.value = quality === 'low' ? 0.78 : 1.05;

    // Lazy-load 8K ultra textures on demand when inspecting hero bodies at high/ultra quality
    if (quality === 'ultra') {
      this.textures.requestUltraUpgrade('milky_way', quality);
    }
    if (focusBody === 'earth' || focusBody === null) {
      this.textures.requestUltraUpgrade('earth_day', quality);
      this.textures.requestUltraUpgrade('earth_night', quality);
      if (quality === 'ultra') {
        this.textures.requestUltraUpgrade('earth_clouds', quality);
      }
    }
    if (focusBody === 'moon' && quality === 'ultra') {
      this.textures.requestUltraUpgrade('moon', quality);
    }
  }

  /**
   * Updates all celestial positions, orientations, shader uniforms, eclipse shadows,
   * ring shadows, and Sun occlusion in Floating-Origin camera-relative GPU space.
   */
  public update(
    frame: EphemerisFrame,
    originWorld: Vec3D,
    camera: THREE.PerspectiveCamera,
    elapsedSec: number,
    simEpochMs: number,
    scaleMode: ScaleMode,
  ): void {
    // Rebuild orbits if scale mode changed or simulated date jumped by > 120 days (keeps moon/planet ellipses fresh)
    if (
      scaleMode !== this.currentScaleMode ||
      Math.abs(simEpochMs - this.lastOrbitDateMs) > 120 * 86400 * 1000
    ) {
      this.rebuildOrbitLines(new Date(simEpochMs), scaleMode);
    }

    // 1. Place every celestial body relative to Floating Origin (eliminates Float32 jitter at 30 AU!)
    for (const id of BODY_ORDER) {
      const state = frame[id];
      const node = this.nodes[id];
      const rx = state.worldPos.x - originWorld.x;
      const ry = state.worldPos.y - originWorld.y;
      const rz = state.worldPos.z - originWorld.z;

      node.root.position.set(rx, ry, rz);
      node.root.scale.setScalar(state.worldRadius);
      node.bodyMesh.quaternion.copy(state.orientation);
    }

    // Keep Skybox & Starfield centered on camera (infinite parallax feel + subtle foreground star parallax)
    this.milkyWayDome.position.copy(camera.position);
    this.starfield.position.set(
      camera.position.x * 0.996,
      camera.position.y * 0.996,
      camera.position.z * 0.996,
    );

    // Position Sun light & asteroid belt relative to floating origin
    const sunNode = this.nodes.sun;
    this.sunLight.position.copy(sunNode.root.position);
    this.asteroidBelt.mesh.position.copy(sunNode.root.position);
    const simDaysSinceJ2000 = (simEpochMs - Date.UTC(2000, 0, 1, 12, 0, 0)) / 86400000;
    this.asteroidBelt.updateRotation(simDaysSinceJ2000);

    // Anchor orbit lines to their parent bodies in floating-origin space
    const sunPos = sunNode.root.position;
    const earthPos = this.nodes.earth.root.position;
    const jupiterPos = this.nodes.jupiter.root.position;
    for (const [id, line] of this.orbitLines.entries()) {
      if (id === 'moon') {
        line.position.copy(earthPos);
      } else if (GALILEAN_MOON_IDS.includes(id)) {
        line.position.copy(jupiterPos);
      } else {
        line.position.copy(sunPos);
      }
    }

    // 2. Compute real-time Solar Occlusion by all planets & moons for Sun corona & lens flare!
    const occlusion = this.computeSunOcclusion(frame, originWorld, camera);
    this.sunPhotoMat.uniforms.uTime.value = elapsedSec;
    this.sunCoronaMat.uniforms.uTime.value = elapsedSec;
    this.sunCoronaMat.uniforms.uOcclusion.value = occlusion;
    this.sunFlareMat.uniforms.uTime.value = elapsedSec;
    this.sunFlareMat.uniforms.uOcclusion.value = occlusion;

    // Orient and dynamically size the solar flare billboard so it looks cinematic at both close & distant views
    this.sunFlareMesh.quaternion.copy(camera.quaternion);
    const camDistToSun = camera.position.distanceTo(sunPos);
    const sunR = frame.sun.worldRadius;
    // Apparent flare size scales smoothly with distance so Sun looks luminous even from Saturn/Neptune
    const flareWorldSize = Math.max(sunR * 7.2, camDistToSun * 0.24);
    this.sunFlareMesh.scale.setScalar(flareWorldSize / Math.max(sunR, 1e-4));
    this.sunFlareMat.uniforms.uIntensity.value = THREE.MathUtils.clamp(
      1.15 - THREE.MathUtils.smoothstep(camDistToSun, sunR * 2.2, sunR * 6.0) * 0.25,
      0.72,
      1.15,
    );

    // 3. Update Earth uniforms (trueSunDir, independent cloud drift, aurora animation, Moon eclipse shadow)
    const eSun = frame.earth.trueSunDir;
    this.earthSurfaceMat.uniforms.uSunDir.value.set(eSun.x, eSun.y, eSun.z);
    this.earthCloudMat.uniforms.uSunDir.value.set(eSun.x, eSun.y, eSun.z);
    this.earthAtmosMat.uniforms.uSunDir.value.set(eSun.x, eSun.y, eSun.z);
    this.earthAuroraMat.uniforms.uSunDir.value.set(eSun.x, eSun.y, eSun.z);

    // Independent natural cloud drift (subtle zonal trade-wind progression)
    const cloudOffset = (elapsedSec * 0.0011) % 1.0;
    this.earthSurfaceMat.uniforms.uCloudOffset.value = cloudOffset;
    this.earthCloudMat.uniforms.uCloudOffset.value = cloudOffset;
    this.earthCloudMat.uniforms.uTime.value = elapsedSec;
    this.earthAuroraMat.uniforms.uTime.value = elapsedSec;

    // Moon eclipse shadow on Earth
    this.earthSurfaceMat.uniforms.uEclipseOccluderPos.value.copy(this.nodes.moon.root.position);
    this.earthSurfaceMat.uniforms.uEclipseOccluderRadius.value = frame.moon.worldRadius;

    // 4. Update Moon uniforms (exact astronomical sun direction + Earth shadow lunar eclipse!)
    const mSun = frame.moon.trueSunDir;
    this.moonMat.uniforms.uSunDir.value.set(mSun.x, mSun.y, mSun.z);
    this.moonMat.uniforms.uEarthPos.value.copy(earthPos);
    this.moonMat.uniforms.uEarthRadius.value = frame.earth.worldRadius;

    // 5. Update Jupiter uniforms & Galilean moon transit shadows
    const jSun = frame.jupiter.trueSunDir;
    this.jupiterMat.uniforms.uSunDir.value.set(jSun.x, jSun.y, jSun.z);
    this.jupiterMat.uniforms.uTime.value = elapsedSec;
    const jAtmos = this.atmosMats.get('jupiter');
    if (jAtmos) jAtmos.uniforms.uSunDir.value.set(jSun.x, jSun.y, jSun.z);

    const moonPosArr = this.jupiterMat.uniforms.uMoonPositions.value as THREE.Vector3[];
    const moonRadArr = this.jupiterMat.uniforms.uMoonRadii.value as number[];
    for (let i = 0; i < GALILEAN_MOON_IDS.length; i++) {
      const mId = GALILEAN_MOON_IDS[i];
      moonPosArr[i].copy(this.nodes[mId].root.position);
      moonRadArr[i] = frame[mId].worldRadius;

      // Also pass Jupiter's position/radius to each Galilean moon so it enters eclipse behind Jupiter!
      const mMat = this.planetMats.get(mId);
      if (mMat) {
        const ms = frame[mId].trueSunDir;
        mMat.uniforms.uSunDir.value.set(ms.x, ms.y, ms.z);
        mMat.uniforms.uTime.value = elapsedSec;
        mMat.uniforms.uOccluderPos.value.copy(jupiterPos);
        mMat.uniforms.uOccluderRadius.value = frame.jupiter.worldRadius;
      }
    }

    // 6. Update Saturn & Ring mutual shadows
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

    // 7. Update remaining planets (Mercury, Venus, Mars, Uranus, Neptune)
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
  }

  /**
   * Computes smooth [0..1] solar occlusion fraction by intersecting the camera->Sun sightline
   * against every planet and moon sphere.
   */
  private computeSunOcclusion(
    frame: EphemerisFrame,
    originWorld: Vec3D,
    camera: THREE.PerspectiveCamera,
  ): number {
    this._vCam.copy(camera.position);
    this._vSun.set(
      frame.sun.worldPos.x - originWorld.x,
      frame.sun.worldPos.y - originWorld.y,
      frame.sun.worldPos.z - originWorld.z,
    );
    this._vToSun.subVectors(this._vSun, this._vCam);
    const distSun = this._vToSun.length();
    if (distSun < 1e-4) return 0;
    this._vToSun.divideScalar(distSun);

    // Also fade flare gently if Sun is behind camera
    const camForward = this._vPole.set(0, 0, -1).applyQuaternion(camera.quaternion);
    if (camForward.dot(this._vToSun) < -0.1) return 1;

    const alphaSun = Math.atan(frame.sun.worldRadius / distSun);
    let maxOcc = 0;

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
      if (distOcc < st.worldRadius) return 1;

      const cosSep = THREE.MathUtils.clamp(proj / distOcc, -1, 1);
      const sep = Math.acos(cosSep);
      const alphaOcc = Math.asin(Math.min(0.9999, st.worldRadius / distOcc));

      if (sep < alphaSun + alphaOcc) {
        let occ: number;
        if (sep + alphaSun <= alphaOcc) {
          occ = 1.0;
        } else {
          const linearOverlap = (alphaSun + alphaOcc - sep) / Math.max(2 * alphaSun, 1e-6);
          const areaCap = Math.min(1, (alphaOcc / Math.max(alphaSun, 1e-6)) ** 2);
          occ = THREE.MathUtils.clamp(linearOverlap, 0, 1) * Math.max(areaCap, 0.25);
        }
        if (occ > maxOcc) maxOcc = occ;
      }
    }

    return THREE.MathUtils.clamp(maxOcc, 0, 1);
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
    this.milkyWayDome.geometry.dispose();
    (this.milkyWayDome.material as THREE.Material).dispose();
    this.starfield.geometry.dispose();
    (this.starfield.material as THREE.Material).dispose();
    this.asteroidBelt.dispose();
  }
}
