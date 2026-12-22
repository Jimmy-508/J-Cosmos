import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { BODY_ORDER } from '../data/bodies';
import type { BodyId } from '../types/cosmos';
import { TextureManager } from './assets/TextureManager';
import {
  computeBlendedEphemerisFrame,
  type EphemerisFrame,
  type Vec3D,
} from './astronomy/Ephemeris';
import { CinematicDirector } from './camera/CinematicDirector';
import { AdaptiveQualityManager } from './perf/AdaptiveQualityManager';
import { SolarLensFlare } from './scene/SolarLensFlare';
import { SolarSystem } from './scene/SolarSystem';
import { TimeEngine } from './time/TimeEngine';

/**
 * J-Cosmos Pure Windows Screen Saver Engine (Shared Core, Zero Interactive Overhead):
 * - Reuses the EXACT same TimeEngine, VSOP87/ELP2000 Ephemeris, SolarSystem shaders,
 *   SolarLensFlare, CinematicDirector, and AdaptiveQualityManager as Web & Desktop editions.
 * - Immediately starts in Auto-Roam on frame 0 (ZERO 10-second wait!).
 * - Strictly skips IdleDetector, Raycaster, OrbitLines, AmbientAudio, ProjectedLabels,
 *   and all mouse/touch exploration controllers to minimize CPU/GPU/RAM footprint.
 * - Fixed Screensaver Policy:
 *   * Real-time 1x astronomy (resyncs cleanly on Windows sleep/wake)
 *   * Quality: 'ultra' (NEVER silently downgraded to power-saver!)
 *   * FPS: 'auto' (adapts smoothly between 60 FPS and rock-steady 30 FPS by actual load!)
 *   * Orbits: OFF, Labels: OFF, Audio: OFF, Meteors: ON
 */
export class ScreenSaverEngine {
  private readonly timeEngine = new TimeEngine();
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly textures: TextureManager;
  private readonly solarSystem: SolarSystem;
  private readonly lensFlare: SolarLensFlare;
  private readonly director = new CinematicDirector();
  private readonly qualityManager: AdaptiveQualityManager;

  private useComposer = true;
  private isContextLost = false;
  private isDocumentHidden = false;
  private disposed = false;
  private rafId: number | null = null;

  private startPerfMs = performance.now();
  private lastFramePerfMs = performance.now();
  private lastRenderPerfMs = 0;
  private lastEphemerisPerfMs = -1000;
  private lastEphemerisSimMs = 0;
  private lastSimEpochMsForInterp = 0;
  private lastLumEmitMs = 0;
  private lastPrewarmedBody: BodyId | null = null;

  private smoothedDt = 1 / 60;
  private fastSunVis = 0;
  private irisAdaptedVis = 0;
  private smoothedClockLum = 0;
  private baseBloomStrength = 0.36;

  private currentFov = 42;
  private currentUp: Vec3D = { x: 0, y: 1, z: 0 };
  private latestFrame: EphemerisFrame;

  private readonly simDate = new Date();
  private readonly projVec = new THREE.Vector3();
  private readonly _rotAxis = new THREE.Vector3();
  private readonly _rotDeltaQ = new THREE.Quaternion();

  constructor(
    private readonly container: HTMLElement,
    private readonly onBackdropLuminance: (lum: number) => void,
  ) {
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
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#020309');

    this.camera = new THREE.PerspectiveCamera(42, aspect, 0.002, 2_200_000);

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.36, 0.55, 0.86);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    this.textures = new TextureManager(this.renderer);
    this.solarSystem = new SolarSystem(this.textures);
    this.lensFlare = new SolarLensFlare();
    this.scene.add(this.solarSystem.root);
    this.solarSystem.setOrbitsVisible(false);
    this.solarSystem.setMeteorsVisible(true);

    const initialSnap = this.timeEngine.getSnapshot();
    this.simDate.setTime(initialSnap.simEpochMs);
    this.latestFrame = computeBlendedEphemerisFrame(this.simDate, 0);

    // Fixed Screensaver policy: Ultra quality + Independent Auto FPS (never downgrades Ultra to power-saver!)
    this.qualityManager = new AdaptiveQualityManager('ultra', 'auto');
    this.applyActiveQualityProfile('earth');

    // Enter Cinematic Auto-Roam IMMEDIATELY on frame 0 (no 10s wait!)
    const earthPos = this.latestFrame.earth.worldPos;
    const initCam: Vec3D = {
      x: earthPos.x + this.latestFrame.earth.worldRadius * 2.5,
      y: earthPos.y + this.latestFrame.earth.worldRadius * 0.5,
      z: earthPos.z + this.latestFrame.earth.worldRadius * 2.5,
    };
    this.director.start(initCam, earthPos, 'earth', 'earth-orbital-sunrise', true, 38, { x: 0, y: 1, z: 0 });

    try {
      this.renderer.compile(this.scene, this.camera);
      this.renderer.compile(this.lensFlare.overlayScene, this.lensFlare.overlayCamera);
    } catch {
      // Ignore compile hint failure
    }

    window.addEventListener('resize', this.handleResize);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost, false);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.handleContextRestored, false);

    // Lightweight diagnostic hook for automated SCR verification
    (window as unknown as Record<string, unknown>).__JCOSMOS_SCR__ = {
      getState: () => ({
        mode: 'screensaver-roam',
        scene: this.director.getActiveSceneInfo(),
        perf: this.qualityManager.getMetrics(),
        orbitsVisible: this.solarSystem.isOrbitsVisible(),
        simEpochMs: this.timeEngine.getSnapshot().simEpochMs,
        isRealTime: this.timeEngine.getSnapshot().isRealTime,
      }),
    };

    this.startLoop();
  }

  private applyActiveQualityProfile(focusBody: BodyId | null): void {
    const profile = this.qualityManager.getProfile();
    const effectiveDpr = this.qualityManager.getEffectivePixelRatio();
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);

    this.renderer.setPixelRatio(effectiveDpr);
    this.renderer.setSize(w, h);
    this.composer.setPixelRatio(effectiveDpr);
    this.composer.setSize(w, h);

    this.useComposer = profile.useBloom;
    this.baseBloomStrength = profile.bloomStrength;
    if (profile.useBloom) {
      this.bloomPass.strength = profile.bloomStrength;
      this.bloomPass.radius = profile.bloomRadius;
      this.bloomPass.threshold = profile.bloomThreshold;
      this.bloomPass.setSize(
        Math.max(1, Math.floor(w * effectiveDpr * profile.bloomScale)),
        Math.max(1, Math.floor(h * effectiveDpr * profile.bloomScale)),
      );
    }

    this.solarSystem.setStarfieldPixelRatio(effectiveDpr);
    this.solarSystem.applyQuality(profile.tier, focusBody, profile);
  }

  private handleResize = () => {
    if (this.disposed) return;
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.applyActiveQualityProfile(this.director.getFocusedBody());
  };

  private handleVisibilityChange = () => {
    this.isDocumentHidden = document.hidden;
    if (!this.isDocumentHidden) {
      this.timeEngine.resyncAfterWake();
      this.lastEphemerisPerfMs = -1000;
      this.lastFramePerfMs = performance.now();
    }
  };

  private handleContextLost = (e: Event) => {
    e.preventDefault();
    this.isContextLost = true;
  };

  private handleContextRestored = () => {
    this.isContextLost = false;
    this.timeEngine.resyncAfterWake();
    this.lastEphemerisPerfMs = -1000;
    this.lastFramePerfMs = performance.now();
    this.applyActiveQualityProfile(this.director.getFocusedBody());
  };

  private startLoop(): void {
    const tick = (nowPerf: number) => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(tick);

      if (this.isDocumentHidden || this.isContextLost) return;

      const effectiveFpsTarget = this.qualityManager.getEffectiveFpsTarget();
      if (effectiveFpsTarget === 30 && nowPerf - this.lastRenderPerfMs < 27.5) {
        return;
      }

      const rawFrameMs = Math.max(1, nowPerf - this.lastFramePerfMs);
      const clampedDt = Math.min(0.12, rawFrameMs / 1000);
      this.smoothedDt =
        Math.abs(clampedDt - this.smoothedDt) > 0.045
          ? clampedDt
          : this.smoothedDt * 0.35 + clampedDt * 0.65;
      const dt = this.smoothedDt;
      this.lastFramePerfMs = nowPerf;
      this.lastRenderPerfMs = nowPerf;

      const activeScene = this.director.getActiveSceneInfo();
      const shotProg = this.director.getShotProgress();
      const isClimax =
        activeScene !== null &&
        (activeScene.id === 'earth-orbital-sunrise' || activeScene.id === 'earth-aurora-dawn') &&
        shotProg >= 0.20 &&
        shotProg <= 0.84;

      // Auto-FPS adapts smoothly between 60 and 30 FPS without downgrading Ultra quality!
      if (this.qualityManager.recordFrame(rawFrameMs, nowPerf, !isClimax)) {
        this.applyActiveQualityProfile(this.director.getFocusedBody());
      }

      const timeSnap = this.timeEngine.tick();
      this.simDate.setTime(timeSnap.simEpochMs);

      const needFreshEphemeris =
        Math.abs(timeSnap.simEpochMs - this.lastEphemerisSimMs) > 600 ||
        nowPerf - this.lastEphemerisPerfMs >= 250;

      if (needFreshEphemeris) {
        this.latestFrame = computeBlendedEphemerisFrame(this.simDate, 0);
        this.lastEphemerisPerfMs = nowPerf;
        this.lastEphemerisSimMs = timeSnap.simEpochMs;
        this.lastSimEpochMsForInterp = timeSnap.simEpochMs;
      } else if (this.lastSimEpochMsForInterp > 0) {
        const simDeltaSec = (timeSnap.simEpochMs - this.lastSimEpochMsForInterp) / 1000;
        if (Math.abs(simDeltaSec) > 1e-4) {
          const earthState = this.latestFrame.earth;
          const siderealAngle = simDeltaSec * 7.292115e-5;
          this._rotAxis.set(earthState.northPole.x, earthState.northPole.y, earthState.northPole.z);
          this._rotDeltaQ.setFromAxisAngle(this._rotAxis, siderealAngle);
          earthState.orientation.premultiply(this._rotDeltaQ).normalize();
          this.lastSimEpochMsForInterp = timeSnap.simEpochMs;
        }
      }

      const aspect = Math.max(0.3, this.container.clientWidth / Math.max(1, this.container.clientHeight));
      const pose = this.director.update(dt, this.latestFrame, 'viewing', aspect);
      const cineDamp = 1 - Math.exp(-5.0 * dt);
      this.currentFov += (pose.fov - this.currentFov) * cineDamp;
      const targetUp = pose.up ?? { x: 0, y: 1, z: 0 };
      const ux = this.currentUp.x + (targetUp.x - this.currentUp.x) * cineDamp;
      const uy = this.currentUp.y + (targetUp.y - this.currentUp.y) * cineDamp;
      const uz = this.currentUp.z + (targetUp.z - this.currentUp.z) * cineDamp;
      const uLen = Math.hypot(ux, uy, uz);
      if (uLen > 1e-5) {
        this.currentUp = { x: ux / uLen, y: uy / uLen, z: uz / uLen };
      }

      if (Math.abs(this.camera.fov - this.currentFov) > 0.01) {
        this.camera.fov = this.currentFov;
        this.camera.updateProjectionMatrix();
      }

      const originWorld = pose.target;
      this.camera.up.set(this.currentUp.x, this.currentUp.y, this.currentUp.z);
      this.camera.position.set(
        pose.cam.x - originWorld.x,
        pose.cam.y - originWorld.y,
        pose.cam.z - originWorld.z,
      );
      this.camera.lookAt(0, 0, 0);
      this.camera.updateMatrixWorld();

      const elapsedSec = (nowPerf - this.startPerfMs) / 1000;
      this.solarSystem.update(
        this.latestFrame,
        originWorld,
        this.camera,
        dt,
        elapsedSec,
        timeSnap.simEpochMs,
        'viewing',
        pose.focusBody,
        0,
      );

      const rawSunVis = this.solarSystem.lastSunVisibility;
      const fastAlpha = 1.0 - Math.exp(-6.0 * Math.max(0.001, dt));
      const irisAlpha = 1.0 - Math.exp(-0.95 * Math.max(0.001, dt));
      this.fastSunVis += (rawSunVis - this.fastSunVis) * fastAlpha;
      this.irisAdaptedVis += (rawSunVis - this.irisAdaptedVis) * irisAlpha;
      const irisFirstLightKiss = Math.max(0, this.fastSunVis - this.irisAdaptedVis);
      const diamondPulse = Math.sin(Math.min(1, this.fastSunVis * 1.9) * Math.PI);

      this.renderer.toneMappingExposure =
        1.12 - this.irisAdaptedVis * 0.16 + irisFirstLightKiss * 0.14;
      if (this.useComposer) {
        this.bloomPass.strength =
          this.baseBloomStrength *
          (0.86 + this.fastSunVis * 0.22 + diamondPulse * 0.24 + irisFirstLightKiss * 0.18);
      }

      const rawLum = this.estimateCenterBackdropLuminance();
      this.smoothedClockLum += (rawLum - this.smoothedClockLum) * (1.0 - Math.exp(-1.8 * Math.max(0.001, dt)));

      this.renderer.info.reset();
      if (this.useComposer) {
        this.composer.render();
      } else {
        this.renderer.render(this.scene, this.camera);
      }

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

      // Low-frequency (1 Hz) luminance sync + upcoming texture pre-warm
      if (nowPerf - this.lastLumEmitMs >= 950) {
        this.lastLumEmitMs = nowPerf;
        this.onBackdropLuminance(this.smoothedClockLum);
        const upcoming = this.director.peekUpcomingFocusBody();
        if (upcoming && upcoming !== this.lastPrewarmedBody) {
          this.lastPrewarmedBody = upcoming;
          const prof = this.qualityManager.getProfile();
          this.solarSystem.applyQuality(prof.tier, upcoming, prof);
        }
      }
    };

    this.rafId = requestAnimationFrame(tick);
  }

  private estimateCenterBackdropLuminance(): number {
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
      const dNdc = Math.hypot(this.projVec.x, this.projVec.y - 0.06);
      const influenceRadius = (id === 'sun' ? 0.56 : 0.34) + angularHalfSize * 1.1;
      if (dNdc < influenceRadius) {
        const proximity = 1 - dNdc / influenceRadius;
        const sunVisScale = id === 'sun' ? this.solarSystem.lastSunVisibility : 1;
        const brightness = id === 'sun' ? sunVisScale : id === 'earth' ? 0.72 : 0.52;
        maxLum = Math.max(maxLum, proximity * brightness);
      }
    }
    return THREE.MathUtils.clamp(maxLum, 0, 1);
  }

  public dispose(): void {
    this.disposed = true;
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestored);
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
