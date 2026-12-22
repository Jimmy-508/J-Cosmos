/**
 * User Inactivity Detector for J-Cosmos V1.8:
 * - Default timeout: 10 seconds (configurable).
 * - Filters out sub-4px pointer micro-jitter so resting mice do not accidentally cancel screensaver mode.
 * - Supports Featured Cinema Scene mode (`featuredSceneMode`):
 *   * Pure mouse movement (`pointermove`) NEVER interrupts or resets a featured scene's cinematography!
 *   * Direct pointer clicks/drags on canvas, wheel zooms, touch interactions, or non-Esc key presses
 *     still allow seamless manual takeover whenever the user chooses to interact.
 */
export class IdleDetector {
  private timeoutMs: number;
  private enabled: boolean;
  private isIdle = false;
  private featuredSceneMode = false;
  private lastActivityMs = Date.now();
  private lastPointerX = -9999;
  private lastPointerY = -9999;
  private timerId: number | null = null;

  constructor(
    private readonly callbacks: {
      onIdle: () => void;
      onActive: () => void;
      onFeaturedMouseMove?: () => void;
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
    if (!enabled && this.isIdle && !this.featuredSceneMode) {
      this.isIdle = false;
      this.callbacks.onActive();
    }
    this.resetTimer();
  }

  public getIsIdle(): boolean {
    return this.isIdle;
  }

  public isFeaturedSceneMode(): boolean {
    return this.featuredSceneMode;
  }

  /** Manually triggers idle roam (useful for testing or user shortcut). */
  public triggerIdleNow(): void {
    this.featuredSceneMode = false;
    if (!this.isIdle) {
      this.isIdle = true;
      this.callbacks.onIdle();
    }
  }

  /** Marks detector as idle in protected Featured Scene mode (pure mouse move will NOT break the shot!). */
  public enterIdleSilently(featured = true): void {
    if (this.timerId !== null) {
      window.clearTimeout(this.timerId);
      this.timerId = null;
    }
    this.isIdle = true;
    this.featuredSceneMode = featured;
  }

  public notifyActivity(): void {
    this.lastActivityMs = Date.now();
    this.featuredSceneMode = false;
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
        this.featuredSceneMode = false;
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

    // Pure mouse movement during Featured Cinema Scenes NEVER interrupts or resets camera choreography!
    if (this.featuredSceneMode && e.pointerType === 'mouse') {
      this.callbacks.onFeaturedMouseMove?.();
      return;
    }
    this.notifyActivity();
  };

  private handlePointerDown = (e: PointerEvent) => {
    // Clicking inside interactive UI chrome during a featured scene should open/use that UI
    // without forcefully canceling the cinema camera unless the user selects another target!
    if (this.featuredSceneMode) {
      const target = e.target as HTMLElement | null;
      if (target && target.closest('.ui-chrome, .perf-diag-panel')) {
        return;
      }
    }
    this.notifyActivity();
  };

  private handleKeyDown = (e: KeyboardEvent) => {
    // Allow Escape (exit fullscreen) and Shift+P (diagnostics HUD) without breaking featured scene!
    if (this.featuredSceneMode && (e.key === 'Escape' || e.key === 'Shift' || (e.shiftKey && e.key.toLowerCase() === 'p'))) {
      return;
    }
    this.notifyActivity();
  };

  private handleDirectActivity = () => {
    this.notifyActivity();
  };

  private attach(): void {
    window.addEventListener('pointermove', this.handlePointerMove, { passive: true });
    window.addEventListener('pointerdown', this.handlePointerDown, { passive: true });
    window.addEventListener('wheel', this.handleDirectActivity, { passive: true });
    window.addEventListener('keydown', this.handleKeyDown, { passive: true });
    window.addEventListener('touchstart', this.handleDirectActivity, { passive: true });
  }

  public dispose(): void {
    if (this.timerId !== null) {
      window.clearTimeout(this.timerId);
    }
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('wheel', this.handleDirectActivity);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('touchstart', this.handleDirectActivity);
  }
}
