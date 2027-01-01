import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { BODIES, BODY_ORDER } from '../data/bodies';
import type {
  AppSettings,
  BodyId,
  BodyTelemetry,
  ClockPosition,
  ProjectedLabel,
  QualityTier,
  ResolvedQuality,
  RuntimeStats,
  TimeSnapshot,
} from '../types/cosmos';
import { TextureManager } from './assets/TextureManager';
import {
  computeBlendedEphemerisFrame,
  computeBodyTelemetry,
  computeEphemerisFrame,
  type EphemerisFrame,
} from './astronomy/Ephemeris';
import { AmbientAudio } from './audio/AmbientAudio';
import { CameraController } from './camera/CameraController';
import { IdleDetector } from './input/IdleDetector';
import { AdaptiveQualityManager } from './perf/AdaptiveQualityManager';
import { SolarLensFlare } from './scene/SolarLensFlare';
import { SolarSystem } from './scene/SolarSystem';
import { TimeEngine } from './time/TimeEngine';

export interface CosmosEmbedOptions {
  level: number;
  auroraHex: string | null;
  /** Host session signal (JLS "firework" phrase): night-side landmarks stage
   *  rotating five-minute fireworks shows for this embed's lifetime only. */
  fireworksShow?: boolean;
  onScene?: (title: string, settled: boolean) => void;
}
const EMBED_LEVEL_SHOTS: Record<number, string[]> = {
  1: ['earth-night-cities'],
  2: ['earth-night-cities', 'earth-orbital-sunrise'],
  3: ['earth-night-cities', 'earth-orbital-sunrise', 'earth-orbital-sunset', 'earth-limb-glide', 'earth-closeup-pullback'],
  4: ['earth-night-cities', 'earth-orbital-sunrise', 'earth-orbital-sunset', 'earth-limb-glide', 'earth-closeup-pullback', 'earth-aurora-dawn', 'earth-polar-aurora'],
  5: ['earth-night-cities', 'earth-orbital-sunrise', 'earth-orbital-sunset', 'earth-limb-glide', 'earth-closeup-pullback', 'earth-aurora-dawn', 'earth-polar-aurora', 'moon-earthrise'],
  6: ['earth-night-cities', 'earth-orbital-sunrise', 'earth-orbital-sunset', 'earth-limb-glide', 'earth-closeup-pullback', 'earth-aurora-dawn', 'earth-polar-aurora', 'moon-earthrise', 'saturn-backlit-rings', 'saturn-ring-skim', 'jupiter-from-moon', 'mars-twilight-horizon', 'mercury-venus-crescent', 'ice-giants-solitude'],
};
const EMBED_LABELS: Record<string, string> = {
  'earth-orbital-sunrise': '・日出', 'earth-orbital-sunset': '・暮光', 'earth-aurora-dawn': '・極光', 'earth-polar-aurora': '・極光',
  'earth-limb-glide': '・地球', 'earth-night-cities': '・地球', 'earth-closeup-pullback': '・地球',
  'moon-earthrise': '・月球', 'saturn-backlit-rings': '・土星', 'saturn-ring-skim': '・土星',
  'jupiter-from-moon': '・木星', 'mars-twilight-horizon': '・火星', 'mercury-venus-crescent': '・金星',
  'ice-giants-solitude': '・海王星', 'sun-coronal-majesty': '・太陽', 'solar-cosmos-vista': '・太陽系',
};

export interface EngineCallbacks {
  onTimeUpdate: (snapshot: TimeSnapshot) => void;
  onFocusChange: (bodyId: BodyId | null) => void;
  onTelemetryUpdate: (telemetry: BodyTelemetry | null) => void;
  onStatsUpdate: (stats: RuntimeStats) => void;
  onIdleStateChange: (isIdle: boolean) => void;
  onFeaturedStateChange?: (isFeatured: boolean) => void;
  onLabelsUpdate: (labels: ProjectedLabel[]) => void;
}

/**
 * Core Real-Time 3D Engine Orchestrator for J-Cosmos V1.5 — Optical Realism & Performance Edition.
 */
export class CosmosEngine {
  public readonly timeEngine = new TimeEngine();

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly textures: TextureManager;
  private readonly solarSystem: SolarSystem;
  private readonly lensFlare: SolarLensFlare;
  private readonly cameraController: CameraController;
  private readonly idleDetector: IdleDetector;
  private readonly qualityManager: AdaptiveQualityManager;
  private readonly audio = new AmbientAudio();

  private settings: AppSettings;
  private readonly embedOpts: CosmosEmbedOptions | null;
  private embedInteractive = false;
  private embedPaused = false;
  private embedLevel(): number { return this.embedOpts ? Math.max(1, Math.min(10, this.embedOpts.level)) : 0; }
  private bodyUnlocked(id: BodyId): boolean { const lv = this.embedLevel(); if (!this.embedOpts) return true; if (id === 'earth') return lv >= 1; if (id === 'moon') return lv >= 5; if (id === 'sun') return lv >= 7; return lv >= 6; }
  public setEmbedPaused(v: boolean): void { this.embedPaused = v; }
  public setEmbedInteractive(v: boolean): void {
    this.embedInteractive = v;
    this.cameraController.setInputEnabled(v);
    this.renderer.domElement.style.touchAction = v ? 'none' : 'pan-y';
    this.renderer.domElement.style.pointerEvents = v ? 'auto' : 'none';
    if (v) { this.idleDetector.notifyActivity(); }
    else { this.cameraController.enterAutoRoam(); this.solarSystem.setOrbitsVisible(false); this.idleDetector.enterIdleSilently(true); this.callbacks.onIdleStateChange(true); }
    this.applyActiveQualityProfile();
  }
  private resolvedQuality: ResolvedQuality = 'balanced';
  private useComposer = true;
  private isContextLost = false;

  private rafId: number | null = null;
  private disposed = false;
  private isDocumentHidden = false;
  private startPerfMs = performance.now();
  private lastFramePerfMs = performance.now();
  private lastRenderPerfMs = 0;
  private lastEphemerisPerfMs = -1000;
  private lastEphemerisSimMs = 0;

  private lastUiSyncMs = 0;
  private lastReportedFocus: BodyId | null = 'earth';
  private lastPrewarmedBody: BodyId | null = null;
  private embedPreheatTimers: number[] = [];
  private compileSweepHandle: number | null = null;
  private smoothedClockLum = 0;
  private fastSunVis = 0;
  private irisAdaptedVis = 0;
  private baseBloomStrength = 0.34;
  /** Independent continuous visual scale morph: 0 = Viewing Scale, 1 = Astronomical Scale */
  private astroScaleBlend = 0;
  private latestFrame: EphemerisFrame;

  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private readonly projVec = new THREE.Vector3();
  private readonly _rotAxis = new THREE.Vector3();
  private readonly _rotDeltaQ = new THREE.Quaternion();
  private readonly simDate = new Date();
  private lastSimEpochMsForInterp = 0;
  private smoothedDt = 1 / 60;
  private lastSceneDrawCalls = 0;
  private lastSceneTriangles = 0;
  private gpuRendererInfo: string | null = null;

  constructor(
    private readonly container: HTMLElement,
    initialSettings: AppSettings,
    private readonly callbacks: EngineCallbacks,
    embedOpts?: CosmosEmbedOptions,
  ) {
    this.embedOpts = embedOpts ?? null;
    this.settings = structuredClone(initialSettings);

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    const aspect = width / height;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      logarithmicDepthBuffer: true,
      alpha: false,
    });
    this.renderer.setSize(width, height);
    this.renderer.info.autoReset = false;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.touchAction = 'none';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#020309');

    // Slightly wider vertical FOV on portrait mobile helps frame expansive horizons gracefully
    const fov = aspect < 0.75 ? 48 : 44;
    this.camera = new THREE.PerspectiveCamera(fov, aspect, 0.002, 2_200_000);

    // Refined post-processing bloom: subtle threshold so Earth's atmosphere & Sun corona glow softly without bleed
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      0.34,
      0.52,
      0.88,
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    this.textures = new TextureManager(this.renderer);
    this.solarSystem = new SolarSystem(this.textures);
    this.lensFlare = new SolarLensFlare();
    this.scene.add(this.solarSystem.root);
    this.solarSystem.setOrbitsVisible(this.settings.showOrbits);
    this.solarSystem.setMeteorsVisible(this.settings.showMeteors);
    this.solarSystem.setFireworksVisible(this.settings.showFireworks);
    this.solarSystem.setSelectedBodyHighlight('earth');

    const initialSnap = this.timeEngine.getSnapshot();
    this.astroScaleBlend = this.settings.scaleMode === 'astronomical' ? 1 : 0;
    this.latestFrame = computeBlendedEphemerisFrame(
      new Date(initialSnap.simEpochMs),
      this.astroScaleBlend,
    );

    this.cameraController = new CameraController(this.renderer.domElement, {
      onBodyClick: (cx, cy) => this.handleCanvasClick(cx, cy),
      onDoubleActivate: (cx, cy, pointerType) => this.handleCanvasDoubleActivate(cx, cy, pointerType),
      onUserTakeover: () => this.handleUserActivity(),
    });
    this.cameraController.setViewportAspect(aspect);
    this.cameraController.initializeAtEarth(this.latestFrame);
    if (this.embedOpts) {
      const lv = this.embedLevel();
      if (lv < 7) this.cameraController.roamDirector.setAllowedShotIds(EMBED_LEVEL_SHOTS[Math.min(6, lv)]);
      this.solarSystem.setMeteorsVisible(lv >= 8);
      if (this.embedOpts.fireworksShow) this.solarSystem.setFireworksShowMode(true);
      this.solarSystem.setEmbedTint(this.embedOpts.auroraHex, lv < 4 ? 0 : lv === 4 || lv === 5 ? 0.45 : lv >= 8 ? 1.25 : 1);
      this.cameraController.setInputEnabled(false);
      this.renderer.domElement.style.touchAction = 'pan-y';
      this.renderer.domElement.style.pointerEvents = 'none';
      this.cameraController.enterAutoRoam(undefined, true);
      this.solarSystem.setOrbitsVisible(false);
    }

    // Optional QA scene query parameter for verifying exact sunrise, aurora & aurora-dawn scenes
    const sceneParam = new URLSearchParams(window.location.search).get('scene');
    if (sceneParam === 'sunrise-occluded' || sceneParam === 'sunrise-partial' || sceneParam === 'sunrise-full') {
      const stage = sceneParam.replace('sunrise-', '') as 'occluded' | 'partial' | 'full';
      this.astroScaleBlend = 0;
      this.latestFrame = computeEphemerisFrame(new Date(initialSnap.simEpochMs), 'viewing');
      this.solarSystem.setOrbitsVisible(false);
      this.cameraController.jumpToSunriseVerification(this.latestFrame, stage);
    } else if (
      sceneParam === 'aurora-dawn-occluded' ||
      sceneParam === 'aurora-dawn-partial' ||
      sceneParam === 'aurora-dawn-full'
    ) {
      const stage = sceneParam.replace('aurora-dawn-', '') as 'occluded' | 'partial' | 'full';
      this.astroScaleBlend = 0;
      this.latestFrame = computeEphemerisFrame(new Date(initialSnap.simEpochMs), 'viewing');
      this.solarSystem.setOrbitsVisible(false);
      this.cameraController.jumpToAuroraDawnVerification(this.latestFrame, stage);
    } else if (sceneParam === 'aurora') {
      this.astroScaleBlend = 0;
      this.latestFrame = computeEphemerisFrame(new Date(initialSnap.simEpochMs), 'viewing');
      this.solarSystem.setOrbitsVisible(false);
      this.cameraController.jumpToAuroraVerification(this.latestFrame);
      this.callbacks.onIdleStateChange(true);
    } else if (
      sceneParam === 'saturn-backlit' ||
      sceneParam === 'sunrise-roam' ||
      sceneParam === 'sunrise-cinema' ||
      sceneParam === 'aurora-cinema' ||
      sceneParam === 'aurora-dawn-cinema' ||
      sceneParam === 'jupiter-moon' ||
      sceneParam === 'moon-earthrise' ||
      sceneParam === 'earth-limb' ||
      sceneParam === 'solar-vista' ||
      sceneParam === 'auto-roam'
    ) {
      const shotMap: Record<string, string | undefined> = {
        'saturn-backlit': 'saturn-backlit-rings',
        'sunrise-roam': 'earth-orbital-sunrise',
        'sunrise-cinema': 'earth-orbital-sunrise',
        'aurora-cinema': 'earth-polar-aurora',
        'aurora-dawn-cinema': 'earth-aurora-dawn',
        'jupiter-moon': 'jupiter-from-moon',
        'moon-earthrise': 'moon-earthrise',
        'earth-limb': 'earth-limb-glide',
        'solar-vista': 'solar-cosmos-vista',
        'auto-roam': undefined,
      };
      const shotId = shotMap[sceneParam];
      const instant =
        sceneParam === 'saturn-backlit' ||
        sceneParam === 'sunrise-cinema' ||
        sceneParam === 'aurora-cinema' ||
        sceneParam === 'aurora-dawn-cinema' ||
        sceneParam === 'jupiter-moon' ||
        sceneParam === 'moon-earthrise' ||
        sceneParam === 'earth-limb' ||
        sceneParam === 'solar-vista';
      this.astroScaleBlend = 0;
      this.latestFrame = computeEphemerisFrame(new Date(initialSnap.simEpochMs), 'viewing');
      this.cameraController.enterAutoRoam(shotId, instant);
      this.solarSystem.setOrbitsVisible(false);
      this.callbacks.onIdleStateChange(true);
    }

    this.idleDetector = new IdleDetector(
      {
        onIdle: () => {
          this.cameraController.enterAutoRoam();
          this.solarSystem.setOrbitsVisible(false);
          this.callbacks.onFeaturedStateChange?.(false);
          this.callbacks.onIdleStateChange(true);
        },
        onActive: () => {
          if (this.embedOpts && !this.embedInteractive) {
            this.cameraController.enterAutoRoam();
            this.solarSystem.setOrbitsVisible(false);
            this.idleDetector.enterIdleSilently(true);
            this.callbacks.onIdleStateChange(true);
            return;
          }
          const willMorphToAstro = this.settings.scaleMode === 'astronomical' && this.astroScaleBlend < 0.99;
          this.cameraController.exitAutoRoamSeamlessly(this.latestFrame, willMorphToAstro);
          this.solarSystem.setOrbitsVisible(this.settings.showOrbits);
          this.callbacks.onFeaturedStateChange?.(false);
          this.callbacks.onIdleStateChange(false);
        },
      },
      this.settings.autoRoam.idleSeconds,
      this.settings.autoRoam.enabled,
    );

    if (this.embedOpts) { this.idleDetector.enterIdleSilently(true); this.callbacks.onIdleStateChange(true); }
    this.qualityManager = new AdaptiveQualityManager(this.settings.quality, this.settings.fpsLimit);
    this.applyActiveQualityProfile();
    this.scheduleEmbedUltraPreheat();
    this.audio.configure(this.settings.audio.enabled, this.settings.audio.volume);

    // Query real GPU renderer info once (null if browser blocks WEBGL_debug_renderer_info — NEVER faked!)
    try {
      const gl = this.renderer.getContext();
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      if (dbg) {
        const rawRenderer = gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL);
        if (typeof rawRenderer === 'string' && rawRenderer.trim().length > 0) {
          this.gpuRendererInfo = rawRenderer.trim();
        }
      }
    } catch {
      this.gpuRendererInfo = null;
    }

    // Pre-compile BOTH main 3D scene AND lens flare overlay shaders once at startup!
    try {
      this.renderer.compile(this.scene, this.camera);
      this.renderer.compile(this.lensFlare.overlayScene, this.lensFlare.overlayCamera);
    } catch {
      // Ignore compile hint failure on restricted WebGL contexts
    }
    // One extra compile sweep on an idle slice shortly after the loop starts:
    // catches any program the startup pass could not see yet, so its link cost
    // lands in the entry window instead of on a later scene transition.
    this.scheduleCompileSweep();

    window.addEventListener('resize', this.handleResize);
    window.addEventListener('orientationchange', this.handleResize);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost, false);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.handleContextRestored, false);

    // Expose verification, optical inspection & performance benchmarking hooks
    (window as unknown as Record<string, unknown>).__JCOSMOS__ = {
      getTime: () => this.timeEngine.getSnapshot(),
      getSunVisibility: () => this.solarSystem.lastSunVisibility,
      getStats: () => {
        const perf = this.qualityManager.getMetrics();
        this.projVec.copy(this.solarSystem.nodes.sun.root.position).project(this.camera);
        const sunCenterUv = {
          x: Number((this.projVec.x * 0.5 + 0.5).toFixed(4)),
          y: Number((this.projVec.y * 0.5 + 0.5).toFixed(4)),
        };
        const flareUv = this.lensFlare.getFlareScreenUv();
        return {
          fps: perf.avgFps,
          avgFrameMs: perf.avgFrameMs,
          onePctLowFps: perf.onePctLowFps,
          p95FrameMs: perf.p95FrameMs,
          p99FrameMs: perf.p99FrameMs,
          frameJitterMs: perf.frameJitterMs,
          longFrameCount: perf.longFrameCount,
          effectiveFpsTarget: perf.effectiveFpsTarget,
          resolutionScale: perf.resolutionScale,
          effectivePixelRatio: perf.effectivePixelRatio,
          quality: perf.resolvedQuality,
          gpuRenderer: this.gpuRendererInfo,
          mode: this.cameraController.getMode(),
          focus: this.cameraController.getFocusBody(),
          roamScene: this.cameraController.roamDirector.getActiveSceneInfo(),
          roamProgress: this.cameraController.roamDirector.getShotProgress(),
          sunVisibility: this.solarSystem.lastSunVisibility,
          sunRenderRadius: this.solarSystem.lastSunRenderRadius,
          astroScaleBlend: this.astroScaleBlend,
          lensFlareVisible: this.lensFlare.isVisible(),
          sunCenterScreenUv: sunCenterUv,
          flareScreenUv: {
            x: Number(flareUv.x.toFixed(4)),
            y: Number(flareUv.y.toFixed(4)),
          },
          orbitsVisible: this.solarSystem.isOrbitsVisible(),
          isFeaturedScene: this.idleDetector.isFeaturedSceneMode(),
          cameraFov: this.camera.fov,
          panOffset: this.cameraController.getPanOffset(),
          drawCalls: this.lastSceneDrawCalls,
          triangles: this.lastSceneTriangles,
          memoryGeometries: this.renderer.info.memory.geometries,
          memoryTextures: this.renderer.info.memory.textures,
        };
      },
      getSunScreenNdc: () => {
        const sunPos = this.solarSystem.nodes.sun.root.position.clone();
        sunPos.project(this.camera);
        return { x: sunPos.x, y: sunPos.y, z: sunPos.z };
      },
      playFeaturedScene: (scene: 'earth-sunrise' | 'earth-aurora-dawn' | 'earth-aurora') =>
        this.playFeaturedScene(scene),
      flyTo: (id: BodyId) => this.flyToBody(id),
      flyToOverview: () => this.flyToOverview(),
      resetView: () => this.resetView(),
      triggerIdleRoam: (shotId?: string) => {
        this.cameraController.enterAutoRoam(shotId);
        this.solarSystem.setOrbitsVisible(false);
        this.callbacks.onIdleStateChange(true);
      },
      previewSunriseStage: (stage: 'occluded' | 'partial' | 'full') => {
        this.idleDetector.notifyActivity();
        this.solarSystem.setOrbitsVisible(false);
        this.cameraController.jumpToSunriseVerification(this.latestFrame, stage);
      },
      wakeFromRoam: () => this.idleDetector.notifyActivity(),
      setDate: (iso: string) => {
        this.timeEngine.setDate(new Date(iso));
        this.callbacks.onTimeUpdate(this.timeEngine.getSnapshot());
      },
      returnToNow: () => {
        this.timeEngine.returnToNow();
        this.callbacks.onTimeUpdate(this.timeEngine.getSnapshot());
      },
    };

    this.startLoop();
  }

  public updateSettings(next: AppSettings): void {
    const prev = this.settings;
    this.settings = structuredClone(next);

    if (prev.scaleMode !== next.scaleMode) {
      // Smooth scale morphing handles worldPos & radius transition gracefully with zero pop!
      // Orbit lines rebuild cleanly once the morph settles on the target scale.
      this.solarSystem.rebuildOrbitLines(this.timeEngine.getSimDate(), next.scaleMode);
    }

    if (prev.showOrbits !== next.showOrbits) {
      const isCinematicMode =
        this.idleDetector.getIsIdle() || this.cameraController.getMode() === 'roam';
      if (!isCinematicMode) {
        this.solarSystem.setOrbitsVisible(next.showOrbits);
      }
    }

    if (prev.showMeteors !== next.showMeteors) {
      this.solarSystem.setMeteorsVisible(next.showMeteors);
    }

    if (prev.showFireworks !== next.showFireworks) {
      this.solarSystem.setFireworksVisible(next.showFireworks);
    }

    if (prev.quality !== next.quality || prev.fpsLimit !== next.fpsLimit) {
      this.qualityManager.configure(next.quality, next.fpsLimit);
      this.applyActiveQualityProfile();
    }

    if (
      prev.autoRoam.enabled !== next.autoRoam.enabled ||
      prev.autoRoam.idleSeconds !== next.autoRoam.idleSeconds
    ) {
      this.idleDetector.configure(next.autoRoam.enabled, next.autoRoam.idleSeconds);
    }

    if (prev.audio.enabled !== next.audio.enabled || prev.audio.volume !== next.audio.volume) {
      this.audio.configure(next.audio.enabled, next.audio.volume);
    }
  }

  public flyToBody(id: BodyId): void {
    this.idleDetector.notifyActivity();
    this.cameraController.flyToBody(id, this.latestFrame);
    this.solarSystem.setOrbitsVisible(this.settings.showOrbits);
    this.solarSystem.setSelectedBodyHighlight(id);
    const prof = this.qualityManager.getProfile();
    this.solarSystem.applyQuality(prof.tier, id, prof);
    this.callbacks.onFocusChange(id);
  }

  public flyToOverview(): void {
    this.idleDetector.notifyActivity();
    this.cameraController.flyToOverview(this.latestFrame, this.settings.scaleMode);
    this.solarSystem.setOrbitsVisible(this.settings.showOrbits);
    this.solarSystem.setSelectedBodyHighlight(null);
    this.callbacks.onFocusChange(null);
  }

  public resetView(): void {
    this.idleDetector.notifyActivity();
    this.cameraController.resetView(this.latestFrame, this.settings.scaleMode);
    this.solarSystem.setOrbitsVisible(this.settings.showOrbits);
  }

  public playFeaturedScene(scene: 'earth-sunrise' | 'earth-aurora-dawn' | 'earth-aurora'): void {
    const shotId =
      scene === 'earth-sunrise'
        ? 'earth-orbital-sunrise'
        : scene === 'earth-aurora-dawn'
          ? 'earth-aurora-dawn'
          : 'earth-polar-aurora';
    this.idleDetector.enterIdleSilently(true);
    this.cameraController.enterAutoRoam(shotId, false);
    this.solarSystem.setOrbitsVisible(false);
    this.solarSystem.setSelectedBodyHighlight('earth');
    const prof = this.qualityManager.getProfile();
    this.solarSystem.applyQuality(prof.tier, 'earth', prof);
    this.callbacks.onFocusChange('earth');
    this.callbacks.onFeaturedStateChange?.(true);
    this.callbacks.onIdleStateChange(true);
  }

  public triggerRoamPreview(): void {
    this.idleDetector.triggerIdleNow();
  }

  private handleUserActivity(): void {
    this.idleDetector.notifyActivity();
  }

  private handleCanvasClick(clientX: number, clientY: number): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hits = this.raycaster.intersectObjects(this.solarSystem.hitMeshes, false);
    if (hits.length > 0) {
      const id = hits[0].object.userData.bodyId as BodyId | undefined;
      if (id && this.bodyUnlocked(id) && id !== this.cameraController.getFocusBody()) {
        this.flyToBody(id);
      }
    }
  }

  /**
   * Resets the current view cleanly on:
   * - Double-click left mouse button anywhere on the canvas
   * - Double-tap on empty space (touch/pen), preserving single/double tap on other bodies
   */
  private handleCanvasDoubleActivate(
    clientX: number,
    clientY: number,
    pointerType: string,
  ): void {
    if (pointerType === 'mouse') {
      this.resetView();
      return;
    }

    // Touch / pen: trigger view reset when double-tapping empty space
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hits = this.raycaster.intersectObjects(this.solarSystem.hitMeshes, false);
    if (hits.length === 0) {
      this.resetView();
    }
  }

  /**
   * Embed-only 8K pre-heat: the Earth hero set is already requested by the
   * initial applyQuality (Earth is the entry focus), but the Moon's 8K upgrade
   * previously waited for the ~6.5s Auto-Roam pre-warm ahead of the
   * moon-earthrise shot — far too late for a multi-MB download + decode +
   * GPU upload + mipmap chain, which then landed mid-shot as a giant stall
   * (worst on desktop browsers, where Ultra textures are allowed).
   * Pull the Moon upgrade into the entry curtain window instead. The load is
   * fully async, so frame one is never blocked; quality stays Ultra (8K kept).
   */
  private scheduleEmbedUltraPreheat(): void {
    if (!this.embedOpts) return;
    const profile = this.qualityManager.getProfile();
    if (profile.tier !== 'ultra' || !profile.allowUltraTextures) return;
    const timer = window.setTimeout(() => {
      if (this.disposed) return;
      // moon-earthrise unlocks at embed level 5 — only pre-heat where the
      // shot (and its mid-roam stall) can actually occur. prewarmUltraUpgrade
      // also forces the GPU upload on arrival: the Moon is frustum-culled
      // during the Earth shots, so a download alone would still leave its
      // decode + upload + mipmap cost for its first visible frame.
      if (this.embedLevel() >= 5) {
        this.textures.prewarmUltraUpgrade('moon', profile.tier, true);
      }
    }, 600);
    this.embedPreheatTimers.push(timer);
  }

  /** Schedules a single idle-time shader compile sweep (see constructor). */
  private scheduleCompileSweep(): void {
    const run = () => {
      this.compileSweepHandle = null;
      if (this.disposed) return;
      try {
        this.renderer.compile(this.scene, this.camera);
        this.renderer.compile(this.lensFlare.overlayScene, this.lensFlare.overlayCamera);
      } catch {
        // Ignore compile hint failure on restricted WebGL contexts
      }
    };
    const ric = (
      window as unknown as {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      }
    ).requestIdleCallback;
    if (typeof ric === 'function') {
      this.compileSweepHandle = ric(run, { timeout: 4000 });
    } else {
      this.compileSweepHandle = window.setTimeout(run, 1200);
    }
  }

  private applyActiveQualityProfile(): void {
    const profile = this.qualityManager.getProfile();
    this.resolvedQuality = profile.tier;
    const effectiveDpr = this.embedOpts && !this.embedInteractive ? Math.min(2, window.devicePixelRatio || 1) : this.qualityManager.getEffectivePixelRatio();

    this.renderer.setPixelRatio(effectiveDpr);
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h);
    this.composer.setPixelRatio(effectiveDpr);
    this.composer.setSize(w, h);

    this.useComposer = profile.useBloom;
    this.baseBloomStrength = profile.bloomStrength;
    if (profile.useBloom) {
      this.bloomPass.strength = profile.bloomStrength;
      this.bloomPass.radius = profile.bloomRadius;
      this.bloomPass.threshold = profile.bloomThreshold;
      // Half-resolution bloom target: preserves velvety cinema glow at ~30% GPU pixel fill cost!
      const bloomW = Math.max(1, Math.floor(w * effectiveDpr * profile.bloomScale));
      const bloomH = Math.max(1, Math.floor(h * effectiveDpr * profile.bloomScale));
      this.bloomPass.setSize(bloomW, bloomH);
    }

    this.solarSystem.setStarfieldPixelRatio(effectiveDpr);
    this.solarSystem.applyQuality(profile.tier, this.cameraController.getFocusBody(), profile);
  }

  private handleResize = () => {
    if (this.disposed) return;
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    const aspect = w / h;
    this.camera.fov = aspect < 0.75 ? 48 : 44;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.cameraController.setViewportAspect(aspect);
    this.applyActiveQualityProfile();
  };

  private handleVisibilityChange = () => {
    this.isDocumentHidden = document.hidden;
    if (!this.isDocumentHidden) {
      const snap = this.timeEngine.resyncAfterWake();
      this.lastEphemerisPerfMs = -1000; // Force immediate fresh ephemeris upon wake!
      this.callbacks.onTimeUpdate(snap);
      this.lastFramePerfMs = performance.now();
    }
  };

  private handleContextLost = (e: Event) => {
    e.preventDefault();
    this.isContextLost = true;
  };

  private handleContextRestored = () => {
    this.isContextLost = false;
    this.lastEphemerisPerfMs = -1000;
    this.lastFramePerfMs = performance.now();
    this.applyActiveQualityProfile();
    const snap = this.timeEngine.resyncAfterWake();
    this.callbacks.onTimeUpdate(snap);
  };

  private startLoop(): void {
    const tick = (nowPerf: number) => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(tick);

      // Pause GPU/CPU load completely while tab is hidden or WebGL context is lost
      if (this.isDocumentHidden || this.isContextLost || this.embedPaused) return;

      // Vsync-aligned Frame Pacing:
      // At 30 FPS target, gate at 27.5ms (midway between 1 vsync 16.7ms and 2 vsyncs 33.3ms)
      // so 60Hz/120Hz displays lock cleanly to uniform 33.33ms cadence without 50ms beat hitches!
      const effectiveFpsTarget = this.qualityManager.getEffectiveFpsTarget();
      if (effectiveFpsTarget === 30 && nowPerf - this.lastRenderPerfMs < 27.5) {
        return;
      }

      const rawFrameMs = Math.max(1, nowPerf - this.lastFramePerfMs);
      // Wall-clock independent delta time (clamped against sleep spikes) + gentle jitter smoothing
      // for silk-smooth camera panning even under OS/screen-recorder timer wobble!
      const clampedDt = Math.min(0.12, rawFrameMs / 1000);
      this.smoothedDt =
        Math.abs(clampedDt - this.smoothedDt) > 0.045
          ? clampedDt
          : this.smoothedDt * 0.35 + clampedDt * 0.65;
      const dt = this.smoothedDt;
      this.lastFramePerfMs = nowPerf;
      this.lastRenderPerfMs = nowPerf;

      // Protect emotional sunrise climax from disruptive mid-shot DPR/quality transitions!
      const activeScene = this.cameraController.roamDirector.getActiveSceneInfo();
      const shotProg = this.cameraController.roamDirector.getShotProgress();
      const isClimaxScene =
        activeScene !== null &&
        (activeScene.id === 'earth-orbital-sunrise' || activeScene.id === 'earth-aurora-dawn') &&
        shotProg >= 0.20 &&
        shotProg <= 0.84;

      // Feed real frame time into hysteresis-guarded Adaptive Quality & Auto-FPS manager
      if (this.qualityManager.recordFrame(rawFrameMs, nowPerf, !isClimaxScene)) {
        this.applyActiveQualityProfile();
      }

      const timeSnap = this.timeEngine.tick();
      this.simDate.setTime(timeSnap.simEpochMs);
      const simDate = this.simDate;

      // Independent display scale management:
      // - Cinematic / Auto-Roam scenes always render in authored viewing proportions (blend = 0)
      // - Free Exploration honors the user's preserved settings.scaleMode ('viewing'=0, 'astronomical'=1)
      // - Transitions morph smoothly over ~2.4s in log-space with synchronized camera rescaling -> ZERO pop!
      const isCinematicMode = this.cameraController.getMode() === 'roam';
      const targetAstroBlend = isCinematicMode
        ? 0
        : this.settings.scaleMode === 'astronomical'
          ? 1
          : 0;
      const prevFrame = this.latestFrame;
      const scaleDiff = targetAstroBlend - this.astroScaleBlend;
      const isScaleMorphing = Math.abs(scaleDiff) > 0.0005;
      if (isScaleMorphing) {
        const step = Math.min(Math.abs(scaleDiff), dt / 2.4);
        this.astroScaleBlend += Math.sign(scaleDiff) * step;
      } else {
        this.astroScaleBlend = targetAstroBlend;
      }

      const activeScaleMode = this.astroScaleBlend >= 0.5 ? 'astronomical' : 'viewing';

      // Decoupled 4 Hz Ephemeris Cadence + 60 FPS Continuous Sidereal Rotation Interpolation:
      // Cuts astronomy-engine CPU & GC cost by >90% at 1x real-time while keeping Earth rotation
      // and planetary framing silky smooth every single rendered frame (zero 10 Hz micro-stutter!).
      const needFreshEphemeris =
        isScaleMorphing ||
        Math.abs(timeSnap.timeScale) > 10 ||
        Math.abs(timeSnap.simEpochMs - this.lastEphemerisSimMs) > 600 ||
        nowPerf - this.lastEphemerisPerfMs >= 250;

      if (needFreshEphemeris) {
        this.latestFrame = computeBlendedEphemerisFrame(simDate, this.astroScaleBlend);
        this.lastEphemerisPerfMs = nowPerf;
        this.lastEphemerisSimMs = timeSnap.simEpochMs;
        this.lastSimEpochMsForInterp = timeSnap.simEpochMs;
      } else if (this.lastSimEpochMsForInterp > 0 && !timeSnap.isPaused) {
        // Smoothly advance Earth's sidereal rotation every frame between 4 Hz ephemeris keyframes!
        const simDeltaSec = (timeSnap.simEpochMs - this.lastSimEpochMsForInterp) / 1000;
        if (Math.abs(simDeltaSec) > 1e-4) {
          const earthState = this.latestFrame.earth;
          const siderealAngle = simDeltaSec * 7.292115e-5; // Exact Earth sidereal angular rate (rad/s)
          this._rotAxis.set(earthState.northPole.x, earthState.northPole.y, earthState.northPole.z);
          this._rotDeltaQ.setFromAxisAngle(this._rotAxis, siderealAngle);
          earthState.orientation.premultiply(this._rotDeltaQ).normalize();
          this.lastSimEpochMsForInterp = timeSnap.simEpochMs;
        }
      }
      if (isScaleMorphing) {
        this.cameraController.rescaleForContinuousScaleMorph(prevFrame, this.latestFrame);
      }

      if (this.embedOpts && this.embedInteractive && this.embedLevel() >= 7 && this.cameraController.getMode() === 'free' && this.cameraController.getFocusBody() && this.cameraController.getTargetRadius() > 85) {
        this.flyToOverview();
      }
      this.cameraController.update(dt, this.latestFrame, this.camera, activeScaleMode);
      // CRITICAL: Synchronize camera world/inverse matrices IMMEDIATELY so SolarSystem occlusion
      // and SolarLensFlare screen-space projection share identical same-frame matrices (zero 1-frame lag!).
      this.camera.updateMatrixWorld();
      const originWorld = this.cameraController.getFloatingOrigin();
      const focus = this.cameraController.getFocusBody();

      const elapsedSec = (nowPerf - this.startPerfMs) / 1000;
      this.solarSystem.update(
        this.latestFrame,
        originWorld,
        this.camera,
        dt,
        elapsedSec,
        timeSnap.simEpochMs,
        activeScaleMode,
        focus,
        this.astroScaleBlend,
      );

      // Smooth Frame-Rate-Independent Cinema Auto-Iris Exposure Adaptation:
      // First beam of sunlight creates a brief, organic optical exposure kiss as the camera iris
      // smoothly adapts over ~1.4s — zero harsh blowout and zero sudden jump!
      const rawSunVis = this.solarSystem.lastSunVisibility;
      const fastAlpha = 1.0 - Math.exp(-6.0 * Math.max(0.001, dt));
      const irisAlpha = 1.0 - Math.exp(-0.95 * Math.max(0.001, dt));
      this.fastSunVis += (rawSunVis - this.fastSunVis) * fastAlpha;
      this.irisAdaptedVis += (rawSunVis - this.irisAdaptedVis) * irisAlpha;
      const irisFirstLightKiss = Math.max(0, this.fastSunVis - this.irisAdaptedVis);
      const diamondPulse = Math.sin(Math.min(1, this.fastSunVis * 1.9) * Math.PI);

      // Night limb gets rich exposure (1.12); First Light gives subtle iris breath (+0.14);
      // adapted full Sun gracefully settles down to 0.96!
      this.renderer.toneMappingExposure =
        1.12 - this.irisAdaptedVis * 0.16 + irisFirstLightKiss * 0.14;
      if (this.useComposer) {
        this.bloomPass.strength =
          this.baseBloomStrength *
          (0.86 + this.fastSunVis * 0.22 + diamondPulse * 0.24 + irisFirstLightKiss * 0.18);
      }

      // Low-pass filter clock backdrop luminance smoothly so clock readability NEVER flickers!
      const rawLum = this.estimateClockBackdropLuminance(this.settings.clock.position);
      this.smoothedClockLum += (rawLum - this.smoothedClockLum) * (1.0 - Math.exp(-1.8 * Math.max(0.001, dt)));

      this.renderer.info.reset();
      if (this.useComposer) {
        this.composer.render();
      } else {
        this.renderer.render(this.scene, this.camera);
      }

      // Optical Cinema Lens Flare Overlay: anchored strictly to LUMINANCE-WEIGHTED VISIBLE SOLAR CRESCENT!
      // Strictly zero when occluded behind Earth or any foreground planet/moon!
      this.lensFlare.update(
        this.solarSystem.lastVisibleSunPos,
        this.camera,
        rawSunVis,
        this.solarSystem.lastSunCrescentTightness,
        dt,
        elapsedSec,
      );
      if (this.lensFlare.isVisible()) {
        const prevAutoClear = this.renderer.autoClear;
        this.renderer.autoClear = false;
        this.renderer.render(this.lensFlare.overlayScene, this.lensFlare.overlayCamera);
        this.renderer.autoClear = prevAutoClear;
      }
      // Capture true total frame draw calls & triangles across 3D scene + post-processing + flare overlay!
      this.lastSceneDrawCalls = this.renderer.info.render.calls;
      this.lastSceneTriangles = this.renderer.info.render.triangles;

      if (this.settings.showLabels && !this.idleDetector.getIsIdle()) {
        this.emitProjectedLabels();
      }

      // Decoupled React HUD sync: ~3.5 Hz while active or diagnostics visible, ~1 Hz while idle screensaver!
      const isIdleNow = this.idleDetector.getIsIdle();
      const uiSyncIntervalMs = isIdleNow && !this.settings.showPerfOverlay ? 950 : 280;
      if (nowPerf - this.lastUiSyncMs >= uiSyncIntervalMs) {
        this.lastUiSyncMs = nowPerf;
        this.callbacks.onTimeUpdate(timeSnap);
        if (this.embedOpts?.onScene) {
          const mode = this.cameraController.getMode();
          if (mode === 'roam') {
            const info = this.cameraController.roamDirector.getActiveSceneInfo();
            const prog = this.cameraController.roamDirector.getShotProgress();
            if (info) this.embedOpts.onScene(EMBED_LABELS[info.id] ?? '・地球', prog > 0.25 && prog < 0.85);
          } else if (mode === 'transition') this.embedOpts.onScene('', false);
          else {
            const f = this.cameraController.getFocusBody();
            this.embedOpts.onScene(f ? '・' + BODIES[f].nameZh : '・太陽系', true);
          }
        }

        const profile = this.qualityManager.getProfile();
        if (focus !== this.lastReportedFocus) {
          this.lastReportedFocus = focus;
          this.solarSystem.setSelectedBodyHighlight(focus);
          this.solarSystem.applyQuality(profile.tier, focus, profile);
          this.callbacks.onFocusChange(focus);
        }

        // Pre-warm upcoming Auto-Roam scene ~6s ahead so scene transitions stay butter-smooth!
        if (isCinematicMode) {
          const upcoming = this.cameraController.roamDirector.peekUpcomingFocusBody();
          if (upcoming && upcoming !== this.lastPrewarmedBody) {
            this.lastPrewarmedBody = upcoming;
            this.solarSystem.applyQuality(profile.tier, upcoming, profile);
            // Also pre-compile the upcoming scene's shader programs inside the
            // same pre-warm window so no link cost survives to the transition.
            try {
              this.renderer.compile(this.scene, this.camera);
            } catch {
              // Ignore compile hint failure on restricted WebGL contexts
            }
          }
        }

        if (!isIdleNow) {
          const telemetry = focus
            ? computeBodyTelemetry(focus, simDate, this.latestFrame)
            : null;
          this.callbacks.onTelemetryUpdate(telemetry);
        }

        const perf = this.qualityManager.getMetrics();
        const mem = (performance as unknown as { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } }).memory;
        this.callbacks.onStatsUpdate({
          fps: perf.avgFps,
          avgFrameMs: perf.avgFrameMs,
          p95FrameMs: perf.p95FrameMs,
          onePctLowFps: perf.onePctLowFps,
          frameJitterMs: perf.frameJitterMs,
          resolutionScale: perf.resolutionScale,
          effectivePixelRatio: perf.effectivePixelRatio,
          effectiveFpsTarget: perf.effectiveFpsTarget,
          drawCalls: this.lastSceneDrawCalls,
          triangles: this.lastSceneTriangles,
          memoryGeometries: this.renderer.info.memory.geometries,
          memoryTextures: this.renderer.info.memory.textures,
          gpuRenderer: this.gpuRendererInfo,
          jsHeapUsedMB: mem ? Number((mem.usedJSHeapSize / 1048576).toFixed(1)) : null,
          jsHeapLimitMB: mem ? Number((mem.jsHeapSizeLimit / 1048576).toFixed(0)) : null,
          resolvedQuality: perf.resolvedQuality,
          cameraMode: this.cameraController.getMode(),
          activeRoamScene: this.cameraController.roamDirector.getActiveSceneInfo(),
          clockBackdropLuminance: this.smoothedClockLum,
        });
      }
    };

    this.rafId = requestAnimationFrame(tick);
  }

  private emitProjectedLabels(): void {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    const focus = this.cameraController.getFocusBody();
    const labels: ProjectedLabel[] = [];

    for (const id of BODY_ORDER) {
      const meta = BODIES[id];
      const node = this.solarSystem.nodes[id];

      if (meta.parentId === 'jupiter') {
        const isJupiterContext =
          focus === 'jupiter' ||
          focus === 'io' ||
          focus === 'europa' ||
          focus === 'ganymede' ||
          focus === 'callisto';
        if (!isJupiterContext) continue;
      }

      this.projVec.copy(node.root.position);
      const camDist = this.camera.position.distanceTo(this.projVec);
      const r = this.latestFrame[id].worldRadius;
      this.projVec.y += r * 1.18;
      this.projVec.project(this.camera);

      const inFront = this.projVec.z > -1 && this.projVec.z < 1;
      const sx = (this.projVec.x * 0.5 + 0.5) * w;
      const sy = (-this.projVec.y * 0.5 + 0.5) * h;
      const inBounds = sx > 24 && sx < w - 24 && sy > 24 && sy < h - 84;

      labels.push({
        id,
        nameZh: meta.nameZh,
        nameEn: meta.nameEn,
        x: sx,
        y: sy,
        visible: inFront && inBounds && camDist > r * 1.15,
        isSelected: focus === id,
        category: meta.category,
      });
    }

    this.callbacks.onLabelsUpdate(labels);
  }

  private estimateClockBackdropLuminance(pos: ClockPosition): number {
    const isNarrow = this.container.clientWidth < 768;
    const effectivePos: ClockPosition = isNarrow && pos === 'top-right' ? 'top-center' : pos;

    const anchorNdc: Record<ClockPosition, { x: number; y: number }> = {
      'top-left': { x: -0.66, y: 0.72 },
      'top-center': { x: 0.0, y: 0.76 },
      'top-right': { x: 0.66, y: 0.72 },
      center: { x: 0.0, y: 0.06 },
      'bottom-left': { x: -0.66, y: -0.62 },
    };
    const anchor = anchorNdc[effectivePos];
    let maxLum = 0;

    for (const id of BODY_ORDER) {
      const node = this.solarSystem.nodes[id];
      this.projVec.copy(node.root.position);
      const dist = this.camera.position.distanceTo(this.projVec);
      if (dist < 1e-4) continue;
      this.projVec.project(this.camera);
      if (this.projVec.z < -1 || this.projVec.z > 1) continue;

      const r = this.latestFrame[id].worldRadius;
      const angularHalfSize = Math.min(
        1.2,
        (r / dist) / Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5)),
      );
      const dNdc = Math.hypot(this.projVec.x - anchor.x, this.projVec.y - anchor.y);
      const influenceRadius = (id === 'sun' ? 0.56 : 0.34) + angularHalfSize * 1.1;

      if (dNdc < influenceRadius) {
        const proximity = 1 - dNdc / influenceRadius;
        const sunVisScale = id === 'sun' ? this.solarSystem.lastSunVisibility : 1;
        const brightness =
          id === 'sun'
            ? 1.0 * sunVisScale
            : id === 'venus' || id === 'earth' || id === 'saturn' || id === 'jupiter'
              ? 0.72
              : 0.48;
        maxLum = Math.max(maxLum, proximity * brightness);
      }
    }

    return THREE.MathUtils.clamp(maxLum, 0, 1);
  }

  public dispose(): void {
    this.disposed = true;
    for (const t of this.embedPreheatTimers) {
      window.clearTimeout(t);
    }
    this.embedPreheatTimers = [];
    if (this.compileSweepHandle !== null) {
      window.clearTimeout(this.compileSweepHandle);
      const cic = (
        window as unknown as { cancelIdleCallback?: (h: number) => void }
      ).cancelIdleCallback;
      if (typeof cic === 'function') cic(this.compileSweepHandle);
      this.compileSweepHandle = null;
    }
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
    }
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('orientationchange', this.handleResize);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestored);
    this.idleDetector.dispose();
    this.cameraController.dispose();
    this.audio.dispose();
    this.solarSystem.dispose();
    this.lensFlare.dispose();
    this.textures.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
