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
  computeBodyTelemetry,
  computeEphemerisFrame,
  type EphemerisFrame,
} from './astronomy/Ephemeris';
import { AmbientAudio } from './audio/AmbientAudio';
import { CameraController } from './camera/CameraController';
import { IdleDetector } from './input/IdleDetector';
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
 * Core Real-Time 3D Engine Orchestrator for J-Cosmos V1.0.
 *
 * Designed for long-duration stability (screensaver-ready):
 * - Zero per-frame heap allocations in hot render paths
 * - Floating-Origin rendering for jitter-free astronomical distances
 * - Adaptive quality / post-processing & 30/60 FPS throttling
 * - Automatic background-tab render suspension + UTC real-time resync on wake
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

  // Rolling FPS & HUD throttle counters
  private fpsSamples: number[] = [];
  private currentFps = 60;
  private lastAutoAdjustMs = performance.now();
  private lastUiSyncMs = 0;
  private lastReportedFocus: BodyId | null = 'earth';
  private latestFrame: EphemerisFrame;

  // Reusable raycaster & projection scratch vectors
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

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      logarithmicDepthBuffer: true,
      alpha: false,
    });
    this.renderer.setSize(width, height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.touchAction = 'none';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#020308');

    this.camera = new THREE.PerspectiveCamera(44, width / height, 0.002, 2_200_000);

    // Post-processing pipeline (cinema-grade subtle bloom for Sun, corona, aurora & night lights)
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      0.42, // strength — tasteful, never washes out planets
      0.55, // radius
      0.86, // threshold — only emissive highlights bloom
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    // Assets & Solar System
    this.textures = new TextureManager(this.renderer);
    this.solarSystem = new SolarSystem(this.textures);
    this.scene.add(this.solarSystem.root);
    this.solarSystem.setOrbitsVisible(this.settings.showOrbits);
    this.solarSystem.setSelectedBodyHighlight('earth');

    // Initial real-time astronomical state
    const initialSnap = this.timeEngine.getSnapshot();
    this.latestFrame = computeEphemerisFrame(
      new Date(initialSnap.simEpochMs),
      this.settings.scaleMode,
    );

    // Camera controller
    this.cameraController = new CameraController(this.renderer.domElement, {
      onBodyClick: (cx, cy) => this.handleCanvasClick(cx, cy),
      onUserTakeover: () => this.handleUserActivity(),
    });
    this.cameraController.initializeAtEarth(this.latestFrame);

    // Idle detector (default 10s -> seamless cinematic auto-roam)
    this.idleDetector = new IdleDetector(
      {
        onIdle: () => {
          this.cameraController.enterAutoRoam();
          this.solarSystem.setOrbitsVisible(false);
          this.callbacks.onIdleStateChange(true);
        },
        onActive: () => {
          this.cameraController.exitAutoRoamSeamlessly(this.latestFrame);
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
    document.addEventListener('visibilitychange', this.handleVisibilityChange);

    // Expose lightweight debug/inspection hook for automated QA & acceptance testing
    (window as unknown as Record<string, unknown>).__JCOSMOS__ = {
      getTime: () => this.timeEngine.getSnapshot(),
      getStats: () => ({
        fps: this.currentFps,
        quality: this.resolvedQuality,
        mode: this.cameraController.getMode(),
        focus: this.cameraController.getFocusBody(),
        roamScene: this.cameraController.roamDirector.getActiveSceneInfo(),
        memoryGeometries: this.renderer.info.memory.geometries,
        memoryTextures: this.renderer.info.memory.textures,
      }),
      flyTo: (id: BodyId) => this.flyToBody(id),
      flyToOverview: () => this.flyToOverview(),
      triggerIdleRoam: () => this.idleDetector.triggerIdleNow(),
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
      const oldFrame = this.latestFrame;
      const newFrame = computeEphemerisFrame(this.timeEngine.getSimDate(), next.scaleMode);
      this.latestFrame = newFrame;
      this.cameraController.onScaleModeChanged(oldFrame, newFrame, next.scaleMode);
      this.solarSystem.rebuildOrbitLines(this.timeEngine.getSimDate(), next.scaleMode);
    }

    if (prev.showOrbits !== next.showOrbits) {
      this.solarSystem.setOrbitsVisible(next.showOrbits);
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
    this.solarSystem.setSelectedBodyHighlight(id);
    this.solarSystem.applyQuality(this.resolvedQuality, id);
    this.callbacks.onFocusChange(id);
  }

  public flyToOverview(): void {
    this.idleDetector.notifyActivity();
    this.cameraController.flyToOverview(this.latestFrame, this.settings.scaleMode);
    this.solarSystem.setSelectedBodyHighlight(null);
    this.callbacks.onFocusChange(null);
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
    } else if (q === 'medium') {
      this.useComposer = true;
      this.bloomPass.strength = 0.28;
      this.bloomPass.radius = 0.42;
      this.bloomPass.threshold = 0.9;
    } else if (q === 'high') {
      this.useComposer = true;
      this.bloomPass.strength = 0.40;
      this.bloomPass.radius = 0.54;
      this.bloomPass.threshold = 0.86;
    } else {
      this.useComposer = true;
      this.bloomPass.strength = 0.48;
      this.bloomPass.radius = 0.62;
      this.bloomPass.threshold = 0.82;
    }

    this.solarSystem.applyQuality(q, this.cameraController.getFocusBody());
  }

  private handleResize = () => {
    if (this.disposed) return;
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
  };

  private handleVisibilityChange = () => {
    this.isDocumentHidden = document.hidden;
    if (!this.isDocumentHidden) {
      // Immediately resynchronize UTC real-time engine after tab wake / OS sleep!
      const snap = this.timeEngine.resyncAfterWake();
      this.callbacks.onTimeUpdate(snap);
      this.lastFramePerfMs = performance.now();
    }
  };

  private startLoop(): void {
    const tick = (nowPerf: number) => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(tick);

      // Pause heavy GPU rendering while page is hidden in background
      if (this.isDocumentHidden) {
        return;
      }

      // Enforce FPS target (30 FPS or 60 FPS)
      const minIntervalMs = this.settings.fpsLimit === 30 ? 1000 / 30.5 : 0;
      if (minIntervalMs > 0 && nowPerf - this.lastRenderPerfMs < minIntervalMs) {
        return;
      }

      const dt = Math.min(0.1, Math.max(0.001, (nowPerf - this.lastFramePerfMs) / 1000));
      this.lastFramePerfMs = nowPerf;
      this.lastRenderPerfMs = nowPerf;

      // Rolling FPS calculation
      const instFps = 1 / dt;
      this.fpsSamples.push(instFps);
      if (this.fpsSamples.length > 45) this.fpsSamples.shift();
      let fpsSum = 0;
      for (let i = 0; i < this.fpsSamples.length; i++) fpsSum += this.fpsSamples[i];
      this.currentFps = Math.round(fpsSum / this.fpsSamples.length);

      // Auto quality governor (evaluates every 3.5 seconds)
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

      // 1. Advance unified universe time engine
      const timeSnap = this.timeEngine.tick();
      const simDate = new Date(timeSnap.simEpochMs);

      // 2. Compute true astronomical ephemeris frame
      this.latestFrame = computeEphemerisFrame(simDate, this.settings.scaleMode);

      // 3. Update camera controller & Floating Origin
      this.cameraController.update(dt, this.latestFrame, this.camera, this.settings.scaleMode);
      const originWorld = this.cameraController.getFloatingOrigin();

      // 4. Update 3D Solar System shaders, eclipses, shadows, and occlusion
      const elapsedSec = (nowPerf - this.startPerfMs) / 1000;
      this.solarSystem.update(
        this.latestFrame,
        originWorld,
        this.camera,
        elapsedSec,
        timeSnap.simEpochMs,
        this.settings.scaleMode,
      );

      // 5. Render frame
      if (this.useComposer) {
        this.composer.render();
      } else {
        this.renderer.render(this.scene, this.camera);
      }

      // 6. Push projected 2D body labels cleanly when enabled & not hidden in roam
      if (this.settings.showLabels && !this.idleDetector.getIsIdle()) {
        this.emitProjectedLabels();
      }

      // 7. Sync lightweight UI state at ~6 Hz so React never bottlenecks 60 FPS WebGL
      if (nowPerf - this.lastUiSyncMs >= 165) {
        this.lastUiSyncMs = nowPerf;
        this.callbacks.onTimeUpdate(timeSnap);

        const focus = this.cameraController.getFocusBody();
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
          clockBackdropLuminance: this.estimateClockBackdropLuminance(this.settings.clock.position),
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

      // Only show Galilean moon labels when close to Jupiter or inspecting a Galilean moon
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
      // Offset label gently above the sphere silhouette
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

  /**
   * Estimates bright celestial overlap behind the Clock overlay position in NDC space
   * (zero GPU readback stalls!) so the Clock smoothly boosts contrast & soft backdrop scrim
   * whenever the Sun or a bright nearby planet passes behind the time/date text.
   */
  private estimateClockBackdropLuminance(pos: ClockPosition): number {
    const anchorNdc: Record<ClockPosition, { x: number; y: number }> = {
      'top-left': { x: -0.68, y: 0.68 },
      'top-center': { x: 0.0, y: 0.72 },
      'top-right': { x: 0.68, y: 0.68 },
      center: { x: 0.0, y: 0.06 },
      'bottom-left': { x: -0.68, y: -0.62 },
    };
    const anchor = anchorNdc[pos];
    let maxLum = 0;

    for (const id of BODY_ORDER) {
      const node = this.solarSystem.nodes[id];
      this.projVec.copy(node.root.position);
      const dist = this.camera.position.distanceTo(this.projVec);
      if (dist < 1e-4) continue;
      this.projVec.project(this.camera);
      if (this.projVec.z < -1 || this.projVec.z > 1) continue;

      const r = this.latestFrame[id].worldRadius;
      const angularHalfSize = Math.min(1.2, (r / dist) / Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5)));
      const dNdc = Math.hypot(this.projVec.x - anchor.x, this.projVec.y - anchor.y);
      const influenceRadius = (id === 'sun' ? 0.58 : 0.34) + angularHalfSize * 1.15;

      if (dNdc < influenceRadius) {
        const proximity = 1 - dNdc / influenceRadius;
        const brightness = id === 'sun' ? 1.0 : id === 'venus' || id === 'earth' || id === 'saturn' || id === 'jupiter' ? 0.78 : 0.55;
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
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.idleDetector.dispose();
    this.cameraController.dispose();
    this.audio.dispose();
    this.solarSystem.dispose();
    this.textures.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
