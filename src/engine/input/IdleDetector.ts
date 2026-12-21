/**
 * User Inactivity Detector for J-Cosmos V1.0.
 *
 * - Default timeout: 10 seconds (configurable).
 * - Filters out sub-4px pointer micro-jitter so resting mice do not accidentally cancel screensaver mode.
 * - Immediately fires `onActive()` upon any genuine pointer, wheel, keyboard, or touch interaction.
 */
export class IdleDetector {
  private timeoutMs: number;
  private enabled: boolean;
  private isIdle = false;
  private lastActivityMs = Date.now();
  private lastPointerX = -9999;
  private lastPointerY = -9999;
  private timerId: number | null = null;

  constructor(
    private readonly callbacks: {
      onIdle: () => void;
      onActive: () => void;
    },
    timeoutSeconds = 10,
    enabled = true,
  ) {
    this.timeoutMs = Math.max(3, timeoutSeconds) * 1000;
    this.enabled = enabled;
    this.attach();
    this.scheduleCheck();
  }

  public configure(enabled: boolean, timeoutSeconds: number): void {
    this.enabled = enabled;
    this.timeoutMs = Math.max(3, timeoutSeconds) * 1000;
    if (!enabled && this.isIdle) {
      this.isIdle = false;
      this.callbacks.onActive();
    }
    this.resetTimer();
  }

  public getIsIdle(): boolean {
    return this.isIdle;
  }

  /** Manually triggers idle roam (useful for testing or user shortcut). */
  public triggerIdleNow(): void {
    if (!this.isIdle) {
      this.isIdle = true;
      this.callbacks.onIdle();
    }
  }

  /** Marks detector as idle without invoking onIdle (used when launching a direct featured scene). */
  public enterIdleSilently(): void {
    if (this.timerId !== null) {
      window.clearTimeout(this.timerId);
      this.timerId = null;
    }
    this.isIdle = true;
  }

  public notifyActivity(): void {
    this.lastActivityMs = Date.now();
    if (this.isIdle) {
      this.isIdle = false;
      this.callbacks.onActive();
    }
    this.scheduleCheck();
  }

  private resetTimer(): void {
    this.lastActivityMs = Date.now();
    this.scheduleCheck();
  }

  private scheduleCheck(): void {
    if (this.timerId !== null) {
      window.clearTimeout(this.timerId);
      this.timerId = null;
    }
    if (!this.enabled || this.isIdle) return;

    const remaining = Math.max(50, this.timeoutMs - (Date.now() - this.lastActivityMs));
    this.timerId = window.setTimeout(() => {
      this.timerId = null;
      if (!this.enabled) return;
      if (Date.now() - this.lastActivityMs >= this.timeoutMs - 40) {
        this.isIdle = true;
        this.callbacks.onIdle();
      } else {
        this.scheduleCheck();
      }
    }, remaining);
  }

  private handlePointerMove = (e: PointerEvent) => {
    const dist = Math.hypot(e.clientX - this.lastPointerX, e.clientY - this.lastPointerY);
    if (dist < 4) return; // Ignore sensor noise
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.notifyActivity();
  };

  private handleDirectActivity = () => {
    this.notifyActivity();
  };

  private attach(): void {
    window.addEventListener('pointermove', this.handlePointerMove, { passive: true });
    window.addEventListener('pointerdown', this.handleDirectActivity, { passive: true });
    window.addEventListener('wheel', this.handleDirectActivity, { passive: true });
    window.addEventListener('keydown', this.handleDirectActivity, { passive: true });
    window.addEventListener('touchstart', this.handleDirectActivity, { passive: true });
  }

  public dispose(): void {
    if (this.timerId !== null) {
      window.clearTimeout(this.timerId);
    }
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerdown', this.handleDirectActivity);
    window.removeEventListener('wheel', this.handleDirectActivity);
    window.removeEventListener('keydown', this.handleDirectActivity);
    window.removeEventListener('touchstart', this.handleDirectActivity);
  }
}
