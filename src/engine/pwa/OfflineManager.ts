import type { OfflineStatusState } from '../../types/cosmos';

type Listener = (status: OfflineStatusState) => void;

/**
 * Manages Service Worker registration, versioned offline caching progress,
 * and online/offline connectivity state for J-Cosmos V1.2 PWA.
 */
export class OfflineManager {
  private status: OfflineStatusState = {
    phase: 'checking',
    loaded: 0,
    total: 0,
    percent: 0,
    isNavigatorOffline: typeof navigator !== 'undefined' ? !navigator.onLine : false,
  };
  private listeners = new Set<Listener>();
  private registration: ServiceWorkerRegistration | null = null;
  private initialized = false;

  public getStatus(): OfflineStatusState {
    return this.status;
  }

  public subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.status);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public start(): void {
    if (this.initialized) return;
    this.initialized = true;

    window.addEventListener('online', this.handleConnectivity);
    window.addEventListener('offline', this.handleConnectivity);

    if (!('serviceWorker' in navigator)) {
      this.update({ phase: 'unsupported' });
      return;
    }

    navigator.serviceWorker.addEventListener('message', this.handleSwMessage);

    const swUrl = `${import.meta.env.BASE_URL}sw.js`;
    navigator.serviceWorker
      .register(swUrl, { scope: import.meta.env.BASE_URL })
      .then((reg) => {
        this.registration = reg;
        // If already controlled and active, query cached status immediately
        const activeWorker = reg.active || navigator.serviceWorker.controller;
        if (activeWorker) {
          activeWorker.postMessage({ type: 'GET_OFFLINE_STATUS' });
        }
        reg.addEventListener('updatefound', () => {
          const installing = reg.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'activated') {
              installing.postMessage({ type: 'GET_OFFLINE_STATUS' });
            }
          });
        });
      })
      .catch(() => {
        this.update({ phase: 'unsupported' });
      });
  }

  public async checkForUpdates(): Promise<void> {
    if (!this.registration) return;
    try {
      await this.registration.update();
      const active = this.registration.active || navigator.serviceWorker.controller;
      active?.postMessage({ type: 'GET_OFFLINE_STATUS' });
    } catch {
      // Offline: ignore update check failure gracefully
    }
  }

  private handleConnectivity = () => {
    const offline = !navigator.onLine;
    this.update({
      isNavigatorOffline: offline,
      phase: offline && this.status.phase === 'ready' ? 'offline' : offline ? 'offline' : this.status.phase === 'offline' ? 'ready' : this.status.phase,
    });
  };

  private handleSwMessage = (event: MessageEvent) => {
    const msg = event.data;
    if (!msg || msg.type !== 'OFFLINE_PROGRESS') return;
    const isOffline = !navigator.onLine;
    const nextPhase =
      isOffline && msg.phase === 'ready'
        ? 'offline'
        : (msg.phase as OfflineStatusState['phase']);
    this.update({
      phase: nextPhase,
      loaded: Number(msg.loaded) || 0,
      total: Number(msg.total) || 0,
      percent: Number(msg.percent) || 0,
      cacheVersion: typeof msg.cacheVersion === 'string' ? msg.cacheVersion : this.status.cacheVersion,
      isNavigatorOffline: isOffline,
    });
  };

  private update(patch: Partial<OfflineStatusState>): void {
    this.status = { ...this.status, ...patch };
    for (const cb of this.listeners) {
      cb(this.status);
    }
  }

  public dispose(): void {
    window.removeEventListener('online', this.handleConnectivity);
    window.removeEventListener('offline', this.handleConnectivity);
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.removeEventListener('message', this.handleSwMessage);
    }
    this.listeners.clear();
  }
}
