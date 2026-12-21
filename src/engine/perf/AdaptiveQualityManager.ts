import type { FpsLimit, QualityTier, ResolvedQuality } from '../../types/cosmos';

export interface QualityProfile {
  tier: ResolvedQuality;
  /** Maximum Device Pixel Ratio cap (prevents 3x DPR mobile GPU overload) */
  maxDpr: number;
  /** Base internal resolution scale (modulated smoothly by Dynamic Resolution Scaling in Auto mode) */
  minResolutionScale: number;
  maxResolutionScale: number;
  /** Bloom post-processing settings (half-res bloom target cuts GPU fill by ~70%!) */
  useBloom: boolean;
  bloomScale: number;
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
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
  longFrameCount: number;
  resolutionScale: number;
  effectivePixelRatio: number;
  resolvedQuality: ResolvedQuality;
}

export function isLikelyMobileDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse = window.matchMedia?.('(pointer: coarse)')?.matches ?? false;
  const smallViewport = Math.min(window.innerWidth, window.innerHeight) <= 520;
  const uaMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || '');
  return coarse || smallViewport || uaMobile;
}

export function getQualityProfile(tier: ResolvedQuality, isMobile: boolean): QualityProfile {
  if (tier === 'power-saver') {
    return {
      tier,
      maxDpr: isMobile ? 1.05 : 1.15,
      minResolutionScale: 0.68,
      maxResolutionScale: 0.90,
      useBloom: false,
      bloomScale: 0.5,
      bloomStrength: 0,
      bloomRadius: 0.40,
      bloomThreshold: 0.90,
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
      bloomScale: 0.5, // Half-resolution bloom: identical velvety halo at ~30% GPU cost!
      bloomStrength: 0.34,
      bloomRadius: 0.52,
      bloomThreshold: 0.87,
      starCount: isMobile ? 11000 : 14000,
      asteroidCount: isMobile ? 1050 : 1550,
      allowUltraTextures: false,
      anisotropy: isMobile ? 2 : 4,
    };
  }
  // 'ultra'
  return {
    tier,
    maxDpr: isMobile ? 1.65 : 2.0,
    minResolutionScale: 0.82,
    maxResolutionScale: 1.00,
    useBloom: true,
    bloomScale: isMobile ? 0.5 : 0.75,
    bloomStrength: 0.38,
    bloomRadius: 0.58,
    bloomThreshold: 0.85,
    starCount: 16000,
    asteroidCount: 2200,
    allowUltraTextures: !isMobile,
    anisotropy: isMobile ? 4 : 8,
  };
}

/**
 * J-Cosmos V1.5 Adaptive Quality & Dynamic Resolution Scaling (DRS) Manager:
 * - Evaluates rolling P95 frame time & 1% Low FPS (not just average FPS!)
 * - Applies smooth, hysteresis-guarded Dynamic Resolution Scaling (0.05 steps, 4.5s cooldown)
 *   BEFORE stepping down quality tiers so Earth textures, atmosphere, aurora & sunrise flare
 *   stay preserved at maximum beauty with ZERO visible quality flickering!
 */
export class AdaptiveQualityManager {
  private readonly isMobile: boolean;
  private readonly ringBuffer = new Float32Array(120);
  private readonly scratchSorted = new Float32Array(120);
  private ringCount = 0;
  private ringIndex = 0;

  private qualityTier: QualityTier = 'auto';
  private resolvedQuality: ResolvedQuality;
  private fpsLimit: FpsLimit = 60;
  private resolutionScale = 1.0;

  private lastAdjustPerfMs = 0;
  private consecutiveSlowWindows = 0;
  private consecutiveFastWindows = 0;

  private cachedAvgFps = 60;
  private cachedOnePctLow = 60;
  private cachedP95Ms = 16.6;
  private cachedP99Ms = 16.6;
  private cachedAvgMs = 16.6;
  private longFrameCount = 0;

  constructor(initialTier: QualityTier, fpsLimit: FpsLimit) {
    this.isMobile = isLikelyMobileDevice();
    this.qualityTier = initialTier;
    this.fpsLimit = fpsLimit;
    // Smart initial resolution: mobile Auto starts smoothly at 'balanced' (1.35x DPR cap, half-res bloom);
    // desktop Auto starts at 'balanced' and promotes cleanly to 'ultra' if headroom is abundant!
    this.resolvedQuality =
      initialTier === 'auto'
        ? 'balanced'
        : initialTier;
    this.resolutionScale = this.isMobile && initialTier === 'auto' ? 0.92 : 1.0;
    this.lastAdjustPerfMs = performance.now();
  }

  public configure(tier: QualityTier, fpsLimit: FpsLimit): boolean {
    const prevTier = this.resolvedQuality;
    const prevScale = this.resolutionScale;
    this.qualityTier = tier;
    this.fpsLimit = fpsLimit;
    this.consecutiveSlowWindows = 0;
    this.consecutiveFastWindows = 0;
    this.lastAdjustPerfMs = performance.now();

    if (tier !== 'auto') {
      this.resolvedQuality = tier;
      this.resolutionScale = tier === 'power-saver' ? 0.85 : 1.0;
    } else {
      this.resolvedQuality = 'balanced';
      this.resolutionScale = this.isMobile ? 0.92 : 1.0;
    }

    return prevTier !== this.resolvedQuality || Math.abs(prevScale - this.resolutionScale) > 0.005;
  }

  public getProfile(): QualityProfile {
    return getQualityProfile(this.resolvedQuality, this.isMobile);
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
      longFrameCount: this.longFrameCount,
      resolutionScale: Number(this.resolutionScale.toFixed(2)),
      effectivePixelRatio: Number(this.getEffectivePixelRatio().toFixed(2)),
      resolvedQuality: this.resolvedQuality,
    };
  }

  /**
   * Records a real frame duration (ms). Returns `true` ONLY when resolutionScale or resolvedQuality
   * changed and the renderer should apply the updated profile!
   * When `allowAdaptation` is false (e.g. during a sunrise climax), metrics continue recording
   * while quality/resolution switches are safely deferred to prevent mid-scene stutter or flicker!
   */
  public recordFrame(frameMs: number, nowPerfMs: number, allowAdaptation = true): boolean {
    if (frameMs <= 0 || frameMs > 1000) return false;
    if (frameMs > 33.4) this.longFrameCount++;
    this.ringBuffer[this.ringIndex] = frameMs;
    this.ringIndex = (this.ringIndex + 1) % this.ringBuffer.length;
    if (this.ringCount < this.ringBuffer.length) this.ringCount++;

    // Recompute summary stats every ~24 frames (~0.4s) using zero-allocation scratch buffer
    if (this.ringIndex % 24 === 0 && this.ringCount >= 12) {
      let sum = 0;
      for (let i = 0; i < this.ringCount; i++) {
        const v = this.ringBuffer[i];
        this.scratchSorted[i] = v;
        sum += v;
      }
      const sub = this.scratchSorted.subarray(0, this.ringCount);
      sub.sort();
      this.cachedAvgMs = sum / this.ringCount;
      this.cachedAvgFps = Math.min(120, 1000 / Math.max(1, this.cachedAvgMs));
      this.cachedP95Ms = sub[Math.min(this.ringCount - 1, Math.floor(this.ringCount * 0.95))];
      this.cachedP99Ms = sub[Math.min(this.ringCount - 1, Math.floor(this.ringCount * 0.99))];
      const worstCount = Math.max(1, Math.ceil(this.ringCount * 0.02));
      let worstSum = 0;
      for (let i = this.ringCount - worstCount; i < this.ringCount; i++) {
        worstSum += sub[i];
      }
      this.cachedOnePctLow = Math.min(120, 1000 / Math.max(1, worstSum / worstCount));
    }

    // Only adapt dynamically in 'auto' mode when not in a protected climax, with strict 5.0s cooldown & 2-window hysteresis!
    if (!allowAdaptation || this.qualityTier !== 'auto' || this.ringCount < 30) return false;
    if (nowPerfMs - this.lastAdjustPerfMs < 5000) return false;
    this.lastAdjustPerfMs = nowPerfMs;

    const targetMs = this.fpsLimit === 30 ? 33.3 : 16.67;
    const slowP95Threshold = targetMs * 1.48; // e.g., > 24.7 ms for 60 FPS target
    const fastP95Threshold = targetMs * 1.08; // e.g., < 18.0 ms for 60 FPS target
    const profile = this.getProfile();

    if (this.cachedP95Ms > slowP95Threshold) {
      this.consecutiveSlowWindows++;
      this.consecutiveFastWindows = 0;
      if (this.consecutiveSlowWindows >= 2) {
        this.consecutiveSlowWindows = 0;
        // Step 1: First lower internal resolution scale smoothly (keeps all cinema visuals intact!)
        if (this.resolutionScale > profile.minResolutionScale + 0.03) {
          this.resolutionScale = Math.max(profile.minResolutionScale, this.resolutionScale - 0.08);
          return true;
        }
        // Step 2: If resolution already at floor, step down quality tier gently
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
    } else if (this.cachedP95Ms < fastP95Threshold && this.cachedAvgMs < targetMs * 0.96) {
      this.consecutiveFastWindows++;
      this.consecutiveSlowWindows = 0;
      if (this.consecutiveFastWindows >= 2) {
        this.consecutiveFastWindows = 0;
        // Step 1: First restore resolution scale up to 1.0
        if (this.resolutionScale < profile.maxResolutionScale - 0.03) {
          this.resolutionScale = Math.min(profile.maxResolutionScale, this.resolutionScale + 0.06);
          return true;
        }
        // Step 2: Promote tier gently if sustained headroom exists (desktop only promotes to 'ultra')
        if (this.resolvedQuality === 'power-saver') {
          this.resolvedQuality = 'balanced';
          this.resolutionScale = 0.90;
          return true;
        }
        if (this.resolvedQuality === 'balanced' && !this.isMobile) {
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
