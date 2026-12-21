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
import { SolarLensFlare } from './scene/SolarLensFlare';
import { SolarSystem } from './scene/SolarSystem';
import { TimeEngine } from './time/TimeEngine';

export interface EngineCallbacks {
  onTimeUpdate: (snapshot: TimeSnapshot) => void;
  onFocusChange: (bodyId: BodyId | null) => void;
  onTelemetryUpdate: (telemetry: BodyTelemetry | null) => void;
  onStatsUpdate: (stats: RuntimeStats) => void;
  onIdleStateChange: (isIdle: boolean) => void;
  onLabelsUpdate: (labels: ProjectedLabel[]) => void;
}

const QUALITY_ORDER: ResolvedQuality[] = ['low', 'medium', 'high', 'ultra'];

/**
 * Core Real-Time 3D Engine Orchestrator for J-Cosmos V1.1 — Cinematic Edition.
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
  private readonly audio = new AmbientAudio();

  private settings: AppSettings;
  private resolvedQuality: ResolvedQuality = 'high';
  private useComposer = true;

  private rafId: number | null = null;
  private disposed = false;
  private isDocumentHidden = false;
  private startPerfMs = performance.now();
  private lastFramePerfMs = performance.now();
  private lastRenderPerfMs = 0;

  private fpsSamples: number[] = [];
  private currentFps = 60;
  private lastAutoAdjustMs = performance.now();
  private lastUiSyncMs = 0;
  private lastReportedFocus: BodyId | null = 'earth';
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

  constructor(
    private readonly container: HTMLElement,
    initialSettings: AppSettings,
    private readonly callbacks: EngineCallbacks,
  ) {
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
    this.solarSystem.setSelectedBodyHighlight('earth');

    const initialSnap = this.timeEngine.getSnapshot();
    this.astroScaleBlend = this.settings.scaleMode === 'astronomical' ? 1 : 0;
    this.latestFrame = computeBlendedEphemerisFrame(
      new Date(initialSnap.simEpochMs),
      this.astroScaleBlend,
    );

    this.cameraController = new CameraController(this.renderer.domElement, {
      onBodyClick: (cx, cy) => this.handleCanvasClick(cx, cy),
      onUserTakeover: () => this.handleUserActivity(),
    });
    this.cameraController.setViewportAspect(aspect);
    this.cameraController.initializeAtEarth(this.latestFrame);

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
      sceneParam === 'aurora-dawn-cinema'
    ) {
      const shotId =
        sceneParam === 'saturn-backlit'
          ? 'saturn-backlit-rings'
          : sceneParam === 'aurora-cinema'
            ? 'earth-polar-aurora'
            : sceneParam === 'aurora-dawn-cinema'
              ? 'earth-aurora-dawn'
              : 'earth-orbital-sunrise';
      const instant =
        sceneParam === 'sunrise-cinema' ||
        sceneParam === 'aurora-cinema' ||
        sceneParam === 'aurora-dawn-cinema';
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
          this.callbacks.onIdleStateChange(true);
        },
        onActive: () => {
          const willMorphToAstro = this.settings.scaleMode === 'astronomical' && this.astroScaleBlend < 0.99;
          this.cameraController.exitAutoRoamSeamlessly(this.latestFrame, willMorphToAstro);
          this.solarSystem.setOrbitsVisible(this.settings.showOrbits);
          this.callbacks.onIdleStateChange(false);
        },
      },
      this.settings.autoRoam.idleSeconds,
      this.settings.autoRoam.enabled,
    );

    this.applyQualitySetting(this.settings.quality);
    this.audio.configure(this.settings.audio.enabled, this.settings.audio.volume);

    window.addEventListener('resize', this.handleResize);
    window.addEventListener('orientationchange', this.handleResize);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);

    // Expose verification & cinematic testing hooks
    (window as unknown as Record<string, unknown>).__JCOSMOS__ = {
      getTime: () => this.timeEngine.getSnapshot(),
      getSunVisibility: () => this.solarSystem.lastSunVisibility,
      getStats: () => ({
        fps: this.currentFps,
        quality: this.resolvedQuality,
        mode: this.cameraController.getMode(),
        focus: this.cameraController.getFocusBody(),
        roamScene: this.cameraController.roamDirector.getActiveSceneInfo(),
        roamProgress: this.cameraController.roamDirector.getShotProgress(),
        sunVisibility: this.solarSystem.lastSunVisibility,
        sunRenderRadius: this.solarSystem.lastSunRenderRadius,
        astroScaleBlend: this.astroScaleBlend,
        lensFlareVisible: this.lensFlare.isVisible(),
        orbitsVisible: this.solarSystem.isOrbitsVisible(),
        cameraFov: this.camera.fov,
        memoryGeometries: this.renderer.info.memory.geometries,
        memoryTextures: this.renderer.info.memory.textures,
      }),
      getSunScreenNdc: () => {
        const sunPos = this.solarSystem.nodes.sun.root.position.clone();
        sunPos.project(this.camera);
        return { x: sunPos.x, y: sunPos.y, z: sunPos.z };
      },
      playFeaturedScene: (scene: 'earth-sunrise' | 'earth-aurora-dawn' | 'earth-aurora') =>
        this.playFeaturedScene(scene),
      flyTo: (id: BodyId) => this.flyToBody(id),
      flyToOverview: () => this.flyToOverview(),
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

    if (prev.quality !== next.quality) {
      this.applyQualitySetting(next.quality);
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
    this.solarSystem.applyQuality(this.resolvedQuality, id);
    this.callbacks.onFocusChange(id);
  }

  public flyToOverview(): void {
    this.idleDetector.notifyActivity();
    this.cameraController.flyToOverview(this.latestFrame, this.settings.scaleMode);
    this.solarSystem.setOrbitsVisible(this.settings.showOrbits);
    this.solarSystem.setSelectedBodyHighlight(null);
    this.callbacks.onFocusChange(null);
  }

  public playFeaturedScene(scene: 'earth-sunrise' | 'earth-aurora-dawn' | 'earth-aurora'): void {
    const shotId =
      scene === 'earth-sunrise'
        ? 'earth-orbital-sunrise'
        : scene === 'earth-aurora-dawn'
          ? 'earth-aurora-dawn'
          : 'earth-polar-aurora';
    this.idleDetector.enterIdleSilently();
    this.cameraController.enterAutoRoam(shotId, false);
    this.solarSystem.setOrbitsVisible(false);
    this.solarSystem.setSelectedBodyHighlight('earth');
    this.solarSystem.applyQuality(this.resolvedQuality, 'earth');
    this.callbacks.onFocusChange('earth');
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
      if (id) {
        this.flyToBody(id);
      }
    }
  }

  private applyQualitySetting(tier: QualityTier): void {
    const resolved: ResolvedQuality = tier === 'auto' ? this.resolvedQuality : tier;
    this.applyResolvedQuality(resolved);
  }

  private applyResolvedQuality(q: ResolvedQuality): void {
    this.resolvedQuality = q;
    const dpr = window.devicePixelRatio || 1;
    const targetPixelRatio =
      q === 'low'
        ? Math.min(dpr, 0.85)
        : q === 'medium'
          ? Math.min(dpr, 1.15)
          : q === 'high'
            ? Math.min(dpr, 1.55)
            : Math.min(dpr, 2.0);

    this.renderer.setPixelRatio(targetPixelRatio);
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h);
    this.composer.setPixelRatio(targetPixelRatio);
    this.composer.setSize(w, h);

    if (q === 'low') {
      this.useComposer = false;
      this.baseBloomStrength = 0;
    } else if (q === 'medium') {
      this.useComposer = true;
      this.baseBloomStrength = 0.24;
      this.bloomPass.strength = 0.24;
      this.bloomPass.radius = 0.44;
      this.bloomPass.threshold = 0.90;
    } else if (q === 'high') {
      this.useComposer = true;
      this.baseBloomStrength = 0.34;
      this.bloomPass.strength = 0.34;
      this.bloomPass.radius = 0.54;
      this.bloomPass.threshold = 0.87;
    } else {
      this.useComposer = true;
      this.baseBloomStrength = 0.40;
      this.bloomPass.strength = 0.40;
      this.bloomPass.radius = 0.60;
      this.bloomPass.threshold = 0.84;
    }

    this.solarSystem.applyQuality(q, this.cameraController.getFocusBody());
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
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
  };

  private handleVisibilityChange = () => {
    this.isDocumentHidden = document.hidden;
    if (!this.isDocumentHidden) {
      const snap = this.timeEngine.resyncAfterWake();
      this.callbacks.onTimeUpdate(snap);
      this.lastFramePerfMs = performance.now();
    }
  };

  private startLoop(): void {
    const tick = (nowPerf: number) => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(tick);

      if (this.isDocumentHidden) return;

      const minIntervalMs = this.settings.fpsLimit === 30 ? 1000 / 30.5 : 0;
      if (minIntervalMs > 0 && nowPerf - this.lastRenderPerfMs < minIntervalMs) {
        return;
      }

      const dt = Math.min(0.1, Math.max(0.001, (nowPerf - this.lastFramePerfMs) / 1000));
      this.lastFramePerfMs = nowPerf;
      this.lastRenderPerfMs = nowPerf;

      const instFps = 1 / dt;
      this.fpsSamples.push(instFps);
      if (this.fpsSamples.length > 45) this.fpsSamples.shift();
      let fpsSum = 0;
      for (let i = 0; i < this.fpsSamples.length; i++) fpsSum += this.fpsSamples[i];
      this.currentFps = Math.round(fpsSum / this.fpsSamples.length);

      if (this.settings.quality === 'auto' && nowPerf - this.lastAutoAdjustMs > 3500) {
        this.lastAutoAdjustMs = nowPerf;
        const idx = QUALITY_ORDER.indexOf(this.resolvedQuality);
        const lowMark = this.settings.fpsLimit === 30 ? 24 : 42;
        const highMark = this.settings.fpsLimit === 30 ? 29 : 56;
        if (this.currentFps < lowMark && idx > 0) {
          this.applyResolvedQuality(QUALITY_ORDER[idx - 1]);
        } else if (this.currentFps >= highMark && idx < QUALITY_ORDER.length - 1) {
          this.applyResolvedQuality(QUALITY_ORDER[idx + 1]);
        }
      }

      const timeSnap = this.timeEngine.tick();
      const simDate = new Date(timeSnap.simEpochMs);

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
      this.latestFrame = computeBlendedEphemerisFrame(simDate, this.astroScaleBlend);
      if (isScaleMorphing) {
        this.cameraController.rescaleForContinuousScaleMorph(prevFrame, this.latestFrame);
      }

      this.cameraController.update(dt, this.latestFrame, this.camera, activeScaleMode);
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

      // Smooth Cinema Auto-Iris Exposure Adaptation:
      // First beam of sunlight creates a brief, organic optical exposure kiss as the camera iris
      // smoothly adapts over ~1.4s — zero harsh blowout and zero sudden jump!
      const rawSunVis = this.solarSystem.lastSunVisibility;
      this.fastSunVis += (rawSunVis - this.fastSunVis) * Math.min(1, dt * 6.0);
      this.irisAdaptedVis += (rawSunVis - this.irisAdaptedVis) * Math.min(1, dt * 0.95);
      const irisFirstLightKiss = Math.max(0, this.fastSunVis - this.irisAdaptedVis);
      const diamondPulse = Math.sin(Math.min(1, this.fastSunVis * 2.0) * Math.PI);

      // Night limb gets rich exposure (1.12); First Light gives subtle iris breath (+0.16);
      // adapted full Sun gracefully settles down to 0.95!
      this.renderer.toneMappingExposure =
        1.12 - this.irisAdaptedVis * 0.17 + irisFirstLightKiss * 0.16;
      if (this.useComposer) {
        this.bloomPass.strength =
          this.baseBloomStrength *
          (0.84 + this.fastSunVis * 0.20 + diamondPulse * 0.28 + irisFirstLightKiss * 0.22);
      }

      // Low-pass filter clock backdrop luminance smoothly so clock readability NEVER flickers!
      const rawLum = this.estimateClockBackdropLuminance(this.settings.clock.position);
      this.smoothedClockLum += (rawLum - this.smoothedClockLum) * Math.min(1, dt * 1.8);

      if (this.useComposer) {
        this.composer.render();
      } else {
        this.renderer.render(this.scene, this.camera);
      }

      // Optical Cinema Lens Flare Overlay (strictly zero when Sun is occluded!)
      this.lensFlare.update(
        this.solarSystem.nodes.sun.root.position,
        this.camera,
        rawSunVis,
        dt,
        elapsedSec,
      );
      if (this.lensFlare.isVisible()) {
        const prevAutoClear = this.renderer.autoClear;
        this.renderer.autoClear = false;
        this.renderer.render(this.lensFlare.overlayScene, this.lensFlare.overlayCamera);
        this.renderer.autoClear = prevAutoClear;
      }

      if (this.settings.showLabels && !this.idleDetector.getIsIdle()) {
        this.emitProjectedLabels();
      }

      if (nowPerf - this.lastUiSyncMs >= 165) {
        this.lastUiSyncMs = nowPerf;
        this.callbacks.onTimeUpdate(timeSnap);

        if (focus !== this.lastReportedFocus) {
          this.lastReportedFocus = focus;
          this.solarSystem.setSelectedBodyHighlight(focus);
          this.solarSystem.applyQuality(this.resolvedQuality, focus);
          this.callbacks.onFocusChange(focus);
        }

        const telemetry = focus
          ? computeBodyTelemetry(focus, simDate, this.latestFrame)
          : null;
        this.callbacks.onTelemetryUpdate(telemetry);

        this.callbacks.onStatsUpdate({
          fps: this.currentFps,
          resolvedQuality: this.resolvedQuality,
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
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
    }
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('orientationchange', this.handleResize);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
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
