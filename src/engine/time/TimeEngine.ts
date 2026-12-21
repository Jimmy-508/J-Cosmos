import type { TimeSnapshot } from '../../types/cosmos';

export const TIME_SPEED_PRESETS = [
  { label: '-1 月/秒', scale: -2592000 },
  { label: '-1 日/秒', scale: -86400 },
  { label: '-1 時/秒', scale: -3600 },
  { label: '1× 即時', scale: 1 },
  { label: '1 分/秒', scale: 60 },
  { label: '1 時/秒', scale: 3600 },
  { label: '1 日/秒', scale: 86400 },
  { label: '7 日/秒', scale: 604800 },
  { label: '30 日/秒', scale: 2592000 },
] as const;

/**
 * Unified Universe Time Engine for J-Cosmos V1.0.
 *
 * - Initializes directly from system UTC wall-clock (`Date.now()`).
 * - In Real-Time 1x mode (`isRealTime === true`), the simulated timestamp is ALWAYS
 *   anchored directly to `Date.now()`, guaranteeing zero drift across tab backgrounding,
 *   OS sleep/wake cycles, or frame-rate fluctuations.
 * - Independent of camera motion and auto-roam: auto-roam NEVER modifies `timeScale` or `isRealTime`.
 */
export class TimeEngine {
  private simEpochMs: number;
  private lastWallMs: number;
  private timeScale = 1;
  private isPaused = false;
  private isRealTime = true;

  constructor(initialDate?: Date) {
    const now = Date.now();
    this.lastWallMs = now;
    if (initialDate) {
      this.simEpochMs = initialDate.getTime();
      this.isRealTime = false;
    } else {
      this.simEpochMs = now;
      this.isRealTime = true;
    }
  }

  /**
   * Advances universe time based on current wall-clock time.
   * Call once per animation frame.
   */
  public tick(): TimeSnapshot {
    const now = Date.now();
    const wallDeltaMs = now - this.lastWallMs;
    this.lastWallMs = now;

    if (this.isRealTime && !this.isPaused) {
      // Strictly locked to real system clock — immune to sleep/background lag
      this.simEpochMs = now;
    } else if (!this.isPaused && wallDeltaMs > 0) {
      // Clamp single-frame wall delta when resuming from long background sleep in accelerated mode
      // so accelerated simulation advances smoothly rather than leaping centuries.
      const clampedWallMs = Math.min(wallDeltaMs, 250);
      this.simEpochMs += clampedWallMs * this.timeScale;
    }

    return this.getSnapshot(now);
  }

  /**
   * Called on visibilitychange / window focus / wake recovery.
   * Immediately resynchronizes real-time mode to current system UTC clock.
   */
  public resyncAfterWake(): TimeSnapshot {
    const now = Date.now();
    this.lastWallMs = now;
    if (this.isRealTime && !this.isPaused) {
      this.simEpochMs = now;
    }
    return this.getSnapshot(now);
  }

  public getSnapshot(realNowMs = Date.now()): TimeSnapshot {
    return {
      simEpochMs: this.simEpochMs,
      realEpochMs: realNowMs,
      timeScale: this.timeScale,
      isPaused: this.isPaused,
      isRealTime: this.isRealTime,
    };
  }

  public getSimDate(): Date {
    return new Date(this.simEpochMs);
  }

  public setPaused(paused: boolean): void {
    const now = Date.now();
    this.lastWallMs = now;
    this.isPaused = paused;
    if (paused) {
      // Pausing breaks real-time lock until user explicitly returns to now
      this.isRealTime = false;
    }
  }

  public togglePaused(): boolean {
    this.setPaused(!this.isPaused);
    return this.isPaused;
  }

  public setTimeScale(scale: number): void {
    const now = Date.now();
    this.lastWallMs = now;
    this.timeScale = scale;
    this.isPaused = false;
    // Only consider real-time if scale === 1 AND close to now (within 2 seconds)
    if (scale === 1 && Math.abs(this.simEpochMs - now) < 2000) {
      this.isRealTime = true;
      this.simEpochMs = now;
    } else {
      this.isRealTime = false;
    }
  }

  public setDate(date: Date): void {
    const now = Date.now();
    this.lastWallMs = now;
    this.simEpochMs = date.getTime();
    this.isRealTime = Math.abs(this.simEpochMs - now) < 2000 && this.timeScale === 1 && !this.isPaused;
  }

  public returnToNow(): void {
    const now = Date.now();
    this.lastWallMs = now;
    this.simEpochMs = now;
    this.timeScale = 1;
    this.isPaused = false;
    this.isRealTime = true;
  }
}
