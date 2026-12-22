import type { FpsLimit, QualityTier, ResolvedQuality } from '../../types/cosmos';

export interface QualityProfile {
  tier: ResolvedQuality;
  /** Maximum Device Pixel Ratio cap (prevents 3x DPR mobile GPU overload) */
  maxDpr: number;
  /** Base internal resolution scale bounds (modulated smoothly by Dynamic Resolution Scaling) */
  minResolutionScale: number;
  maxResolutionScale: number;
  /** Bloom post-processing settings (adaptive internal resolution cuts GPU fill by 70–85%!) */
  useBloom: boolean;
  bloomScale: number;
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
  /** Shader detail budget (1.0 = full dual-octave noise, 0.65 = optimized single secondary octave) */
  shaderDetail: number;
  /** Particle & geometry density budgets */
  starCount: number;
  asteroidCount: number;
  /** Allow 8K ultra hero textures (strictly Desktop Ultra only!) */
  allowUltraTextures: boolean;
  /** Texture anisotropy */
  anisotropy: number;
}

export interface PerfMetricsSnapshot {
  avgFps: number;
  onePctLowFps: number;
  p95FrameMs: number;
  p99FrameMs: number;
  avgFrameMs: number;
  frameJitterMs: number;
  longFrameCount: number;
  resolutionScale: number;
  effectivePixelRatio: number;
  effectiveFpsTarget: 30 | 60;
  resolvedQuality: ResolvedQuality;
}

export function isLikelyMobileDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse = window.matchMedia?.('(pointer: coarse)')?.matches ?? false;
  const smallViewport = Math.min(window.innerWidth, window.innerHeight) <= 520;
  const uaMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || '');
  return coarse || smallViewport || uaMobile;
}

export function getQualityProfile(
  tier: ResolvedQuality,
  isMobile: boolean,
  loadLevel = 0, // 0 = nominal, 1 = light trim (shader+bloom), 2 = medium trim (bg+bloom)
): QualityProfile {
  if (tier === 'power-saver') {
    return {
      tier,
      maxDpr: isMobile ? 1.05 : 1.15,
      minResolutionScale: 0.68,
      maxResolutionScale: 0.90,
      useBloom: false,
      bloomScale: 0.35,
      bloomStrength: 0,
      bloomRadius: 0.40,
      bloomThreshold: 0.90,
      shaderDetail: 0.65,
      starCount: 7500,
      asteroidCount: 550,
      allowUltraTextures: false,
      anisotropy: 1,
    };
  }
  if (tier === 'balanced') {
    return {
      tier,
      maxDpr: isMobile ? 1.35 : 1.50,
      minResolutionScale: 0.72,
      maxResolutionScale: 1.00,
      useBloom: true,
      bloomScale: loadLevel >= 2 ? 0.28 : loadLevel >= 1 ? 0.38 : 0.50,
      bloomStrength: 0.34,
      bloomRadius: 0.52,
      bloomThreshold: 0.87,
      shaderDetail: loadLevel >= 1 ? 0.65 : 1.0,
      starCount: loadLevel >= 2 ? 8500 : isMobile ? 11000 : 14000,
      asteroidCount: loadLevel >= 2 ? 750 : isMobile ? 1050 : 1550,
      allowUltraTextures: false,
      anisotropy: isMobile ? 2 : 4,
    };
  }
  // 'ultra'
  return {
    tier,
    maxDpr: isMobile ? 1.65 : 2.0,
    minResolutionScale: 0.80,
    maxResolutionScale: 1.00,
    useBloom: true,
    bloomScale: loadLevel >= 2 ? 0.35 : loadLevel >= 1 ? 0.45 : isMobile ? 0.50 : 0.65,
    bloomStrength: 0.36,
    bloomRadius: 0.55,
    bloomThreshold: 0.86,
    shaderDetail: loadLevel >= 2 ? 0.65 : 1.0,
    starCount: loadLevel >= 2 ? 12000 : 16000,
    asteroidCount: loadLevel >= 2 ? 1400 : 2200,
    allowUltraTextures: !isMobile,
    anisotropy: isMobile ? 4 : 8,
  };
}

/**
 * J-Cosmos V1.7 Smart Performance, Frame-Pacing & Progressive Adaptive Quality Manager:
 * - Independent FPS control ('auto' | 30 | 60) completely decoupled from visual quality!
 *   Steady 30 FPS is always prioritized over stuttery 40–50 FPS when running in 'auto' FPS mode.
 * - Real load-driven progressive adjustment ladder (never assumes hardware by name):
 *   1. Shader secondary-octave trim + lower internal Bloom scale (0.50 -> 0.38 -> 0.28)
 *   2. Background star/asteroid count trim
 *   3. Smooth hysteresis-guarded 3D Render Scale (CSS HUD & Clock remain 100% native crisp!)
 *   4. Only as last resort step down quality tier — NEVER strips atmosphere, aurora, or sunrise flare!
 * - Strictly locked during Sunrise/Aurora Dawn climaxes with 5.5s cooldown & 2-window hysteresis.
 */
export class AdaptiveQualityManager {
  private readonly isMobile: boolean;
  private readonly ringBuffer = new Float32Array(120);
  private readonly scratchSorted = new Float32Array(120);
  private ringCount = 0;
  private ringIndex = 0;

  private qualityTier: QualityTier = 'auto';
  private resolvedQuality: ResolvedQuality;
  private fpsLimit: FpsLimit = 'auto';
  private effectiveFpsTarget: 30 | 60 = 60;
  private resolutionScale = 1.0;
  private loadLevel = 0; // 0, 1, 2 progressive pre-DRS shader/bloom/bg optimization

  private lastAdjustPerfMs = 0;
  private lastFpsSwitchPerfMs = 0;
  private consecutiveSlowWindows = 0;
  private consecutiveFastWindows = 0;

  private cachedAvgFps = 60;
  private cachedOnePctLow = 60;
  private cachedP95Ms = 16.6;
  private cachedP99Ms = 16.6;
  private cachedAvgMs = 16.6;
  private cachedJitterMs = 0.4;
  private longFrameCount = 0;

  constructor(initialTier: QualityTier, fpsLimit: FpsLimit) {
    this.isMobile = isLikelyMobileDevice();
    this.qualityTier = initialTier;
    this.fpsLimit = fpsLimit;
    this.effectiveFpsTarget = fpsLimit === 30 ? 30 : 60;
    this.resolvedQuality = initialTier === 'auto' ? 'balanced' : initialTier;
    this.resolutionScale = this.isMobile && initialTier === 'auto' ? 0.92 : 1.0;
    const now = typeof performance !== 'undefined' ? performance.now() : 0;
    this.lastAdjustPerfMs = now;
    this.lastFpsSwitchPerfMs = now;
  }

  public configure(tier: QualityTier, fpsLimit: FpsLimit): boolean {
    const prevTier = this.resolvedQuality;
    const prevScale = this.resolutionScale;
    const prevLoad = this.loadLevel;
    const prevFps = this.effectiveFpsTarget;

    this.qualityTier = tier;
    this.fpsLimit = fpsLimit;
    this.effectiveFpsTarget = fpsLimit === 30 ? 30 : 60;
    this.consecutiveSlowWindows = 0;
    this.consecutiveFastWindows = 0;
    this.loadLevel = 0;
    const now = typeof performance !== 'undefined' ? performance.now() : 0;
    this.lastAdjustPerfMs = now;
    this.lastFpsSwitchPerfMs = now;

    if (tier !== 'auto') {
      this.resolvedQuality = tier;
      this.resolutionScale = tier === 'power-saver' ? 0.85 : 1.0;
    } else {
      this.resolvedQuality = 'balanced';
      this.resolutionScale = this.isMobile ? 0.92 : 1.0;
    }

    return (
      prevTier !== this.resolvedQuality ||
      Math.abs(prevScale - this.resolutionScale) > 0.005 ||
      prevLoad !== this.loadLevel ||
      prevFps !== this.effectiveFpsTarget
    );
  }

  public getEffectiveFpsTarget(): 30 | 60 {
    return this.effectiveFpsTarget;
  }

  public getProfile(): QualityProfile {
    return getQualityProfile(this.resolvedQuality, this.isMobile, this.loadLevel);
  }

  public getEffectivePixelRatio(): number {
    const nativeDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const profile = this.getProfile();
    const capped = Math.min(nativeDpr, profile.maxDpr);
    return Math.max(0.65, capped * this.resolutionScale);
  }

  public getMetrics(): PerfMetricsSnapshot {
    return {
      avgFps: Math.round(this.cachedAvgFps),
      onePctLowFps: Math.round(this.cachedOnePctLow),
      p95FrameMs: Number(this.cachedP95Ms.toFixed(1)),
      p99FrameMs: Number(this.cachedP99Ms.toFixed(1)),
      avgFrameMs: Number(this.cachedAvgMs.toFixed(1)),
      frameJitterMs: Number(this.cachedJitterMs.toFixed(2)),
      longFrameCount: this.longFrameCount,
      resolutionScale: Number(this.resolutionScale.toFixed(2)),
      effectivePixelRatio: Number(this.getEffectivePixelRatio().toFixed(2)),
      effectiveFpsTarget: this.effectiveFpsTarget,
      resolvedQuality: this.resolvedQuality,
    };
  }

  /**
   * Records a real rendered frame interval (ms). Returns `true` ONLY when profile or render scale
   * changed and CosmosEngine should re-apply renderer/bloom parameters!
   */
  public recordFrame(frameMs: number, nowPerfMs: number, allowAdaptation = true): boolean {
    if (frameMs <= 0 || frameMs > 1000) return false;
    const longThreshold = this.effectiveFpsTarget === 30 ? 46.0 : 28.0;
    if (frameMs > longThreshold) this.longFrameCount++;

    this.ringBuffer[this.ringIndex] = frameMs;
    this.ringIndex = (this.ringIndex + 1) % this.ringBuffer.length;
    if (this.ringCount < this.ringBuffer.length) this.ringCount++;

    // Recompute summary stats + real standard-deviation jitter every 20 frames (zero allocation)
    if (this.ringIndex % 20 === 0 && this.ringCount >= 12) {
      let sum = 0;
      for (let i = 0; i < this.ringCount; i++) {
        const v = this.ringBuffer[i];
        this.scratchSorted[i] = v;
        sum += v;
      }
      const mean = sum / this.ringCount;
      let varSum = 0;
      for (let i = 0; i < this.ringCount; i++) {
        const diff = this.ringBuffer[i] - mean;
        varSum += diff * diff;
      }
      const sub = this.scratchSorted.subarray(0, this.ringCount);
      sub.sort();
      this.cachedAvgMs = mean;
      this.cachedJitterMs = Math.sqrt(varSum / this.ringCount);
      this.cachedAvgFps = Math.min(120, 1000 / Math.max(1, mean));
      this.cachedP95Ms = sub[Math.min(this.ringCount - 1, Math.floor(this.ringCount * 0.95))];
      this.cachedP99Ms = sub[Math.min(this.ringCount - 1, Math.floor(this.ringCount * 0.99))];
      const worstCount = Math.max(1, Math.ceil(this.ringCount * 0.02));
      let worstSum = 0;
      for (let i = this.ringCount - worstCount; i < this.ringCount; i++) {
        worstSum += sub[i];
      }
      this.cachedOnePctLow = Math.min(120, 1000 / Math.max(1, worstSum / worstCount));
    }

    if (!allowAdaptation || this.ringCount < 30) return false;
    if (nowPerfMs - this.lastAdjustPerfMs < 5500) return false;
    this.lastAdjustPerfMs = nowPerfMs;

    // 1. Independent Auto-FPS Pace Adaptation:
    //    If FPS is set to 'auto' and hardware cannot hold steady 60 FPS (P95 > 24.5ms or high jitter),
    //    lock cleanly to rock-steady 30 FPS BEFORE degrading visuals!
    if (this.fpsLimit === 'auto' && nowPerfMs - this.lastFpsSwitchPerfMs >= 10000) {
      if (
        this.effectiveFpsTarget === 60 &&
        (this.cachedP95Ms > 24.5 || (this.cachedAvgMs > 20.5 && this.cachedJitterMs > 4.5))
      ) {
        this.effectiveFpsTarget = 30;
        this.lastFpsSwitchPerfMs = nowPerfMs;
        this.consecutiveSlowWindows = 0;
        this.consecutiveFastWindows = 0;
        return false; // No renderer reallocation needed — keeps full visual fidelity at silky 30 FPS!
      }
    }

    // 2. Progressive Quality & DRS Adaptation (strictly in 'auto' quality mode, 2-window hysteresis!)
    if (this.qualityTier !== 'auto') return false;

    const targetMs = this.effectiveFpsTarget === 30 ? 33.33 : 16.67;
    const slowP95Threshold = targetMs * 1.38; // > 46ms for 30fps, > 23ms for 60fps
    const fastP95Threshold = targetMs * 1.08;
    const profile = this.getProfile();

    if (this.cachedP95Ms > slowP95Threshold) {
      this.consecutiveSlowWindows++;
      this.consecutiveFastWindows = 0;
      if (this.consecutiveSlowWindows >= 2) {
        this.consecutiveSlowWindows = 0;
        // Priority 1 & 2: Trim secondary shader octave, Bloom internal resolution, and background counts first!
        if (this.loadLevel < 2) {
          this.loadLevel++;
          return true;
        }
        // Priority 3: Smoothly reduce 3D Render Scale (UI/clock remain 100% crisp native!)
        if (this.resolutionScale > profile.minResolutionScale + 0.03) {
          this.resolutionScale = Math.max(profile.minResolutionScale, this.resolutionScale - 0.08);
          return true;
        }
        // Priority 4 (Last Resort): Gently step down quality tier
        if (this.resolvedQuality === 'ultra') {
          this.resolvedQuality = 'balanced';
          this.resolutionScale = 0.92;
          return true;
        }
        if (this.resolvedQuality === 'balanced') {
          this.resolvedQuality = 'power-saver';
          this.resolutionScale = 0.85;
          return true;
        }
      }
    } else if (this.cachedP95Ms < fastP95Threshold && this.cachedAvgMs < targetMs * 0.94) {
      this.consecutiveFastWindows++;
      this.consecutiveSlowWindows = 0;
      if (this.consecutiveFastWindows >= 2) {
        this.consecutiveFastWindows = 0;
        if (this.resolutionScale < profile.maxResolutionScale - 0.03) {
          this.resolutionScale = Math.min(profile.maxResolutionScale, this.resolutionScale + 0.06);
          return true;
        }
        if (this.loadLevel > 0) {
          this.loadLevel--;
          return true;
        }
        if (this.resolvedQuality === 'power-saver') {
          this.resolvedQuality = 'balanced';
          this.resolutionScale = 0.90;
          return true;
        }
        if (this.resolvedQuality === 'balanced' && !this.isMobile && this.effectiveFpsTarget === 60) {
          this.resolvedQuality = 'ultra';
          this.resolutionScale = 0.92;
          return true;
        }
      }
    } else {
      this.consecutiveSlowWindows = 0;
      this.consecutiveFastWindows = 0;
    }

    return false;
  }
}
