import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BodyTelemetryPill } from './components/BodyTelemetryPill';
import { ClockOverlay } from './components/ClockOverlay';
import { GlassDock } from './components/GlassDock';
import { LabelsOverlay } from './components/LabelsOverlay';
import { OfflineToast } from './components/OfflineToast';
import { PerfDiagnosticsOverlay } from './components/PerfDiagnosticsOverlay';
import { CosmosEngine } from './engine/CosmosEngine';
import { OfflineManager } from './engine/pwa/OfflineManager';
import type {
  AppSettings,
  BodyId,
  BodyTelemetry,
  FeaturedSceneId,
  OfflineStatusState,
  ProjectedLabel,
  RuntimeStats,
  TimeSnapshot,
} from './types/cosmos';

const SETTINGS_STORAGE_KEY = 'j-cosmos-settings-v1-5';
const LEGACY_V13_STORAGE_KEY = 'j-cosmos-settings-v1-3';
const LEGACY_SETTINGS_STORAGE_KEY = 'j-cosmos-settings-v1-1';

const DEFAULT_SETTINGS: AppSettings = {
  scaleMode: 'viewing',
  quality: 'auto',
  fpsLimit: 'auto',
  showLabels: false,
  showOrbits: false,
  showMeteors: true,
  showPerfOverlay: false,
  clock: {
    enabled: true,
    format24h: true,
    showSeconds: false,
    position: 'top-right',
    size: 'md',
    colorPreset: 'champagne',
    opacity: 0.92,
    antiBurnIn: true,
  },
  audio: {
    enabled: false,
    volume: 0.35,
  },
  autoRoam: {
    enabled: true,
    idleSeconds: 10,
  },
};

function normalizeQualityTier(q: unknown): AppSettings['quality'] {
  if (q === 'auto' || q === 'ultra' || q === 'balanced' || q === 'power-saver') return q;
  if (q === 'low') return 'power-saver';
  if (q === 'medium' || q === 'high') return 'auto';
  return 'auto';
}

function normalizeFpsLimit(f: unknown): AppSettings['fpsLimit'] {
  if (f === 'auto' || f === 30 || f === 60) return f;
  return 'auto';
}

function loadInitialSettings(): AppSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AppSettings>;
      return {
        ...DEFAULT_SETTINGS,
        ...parsed,
        quality: normalizeQualityTier(parsed.quality),
        fpsLimit: normalizeFpsLimit(parsed.fpsLimit),
        showPerfOverlay: Boolean(parsed.showPerfOverlay),
        clock: { ...DEFAULT_SETTINGS.clock, ...(parsed.clock ?? {}) },
        audio: { ...DEFAULT_SETTINGS.audio, ...(parsed.audio ?? {}), enabled: false },
        autoRoam: { ...DEFAULT_SETTINGS.autoRoam, ...(parsed.autoRoam ?? {}) },
      };
    }
    const v13Raw = window.localStorage.getItem(LEGACY_V13_STORAGE_KEY);
    if (v13Raw) {
      const v13 = JSON.parse(v13Raw) as Partial<AppSettings>;
      return {
        ...DEFAULT_SETTINGS,
        ...v13,
        quality: normalizeQualityTier(v13.quality),
        clock: { ...DEFAULT_SETTINGS.clock, ...(v13.clock ?? {}) },
        audio: { ...DEFAULT_SETTINGS.audio, ...(v13.audio ?? {}), enabled: false },
        autoRoam: { ...DEFAULT_SETTINGS.autoRoam, ...(v13.autoRoam ?? {}) },
      };
    }
    const legacyRaw = window.localStorage.getItem(LEGACY_SETTINGS_STORAGE_KEY);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw) as Partial<AppSettings>;
      return {
        ...DEFAULT_SETTINGS,
        ...legacy,
        quality: 'auto',
        showOrbits: false,
        clock: { ...DEFAULT_SETTINGS.clock, ...(legacy.clock ?? {}) },
        audio: { ...DEFAULT_SETTINGS.audio, ...(legacy.audio ?? {}), enabled: false },
        autoRoam: { ...DEFAULT_SETTINGS.autoRoam, ...(legacy.autoRoam ?? {}) },
      };
    }
    return DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export const App: React.FC = () => {
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<CosmosEngine | null>(null);

  const [settings, setSettings] = useState<AppSettings>(loadInitialSettings);
  const [focusBody, setFocusBody] = useState<BodyId | null>('earth');
  const [telemetry, setTelemetry] = useState<BodyTelemetry | null>(null);
  const [isIdle, setIsIdle] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [labels, setLabels] = useState<ProjectedLabel[]>([]);
  const [offlineStatus, setOfflineStatus] = useState<OfflineStatusState>({
    phase: 'checking',
    loaded: 0,
    total: 0,
    percent: 0,
    isNavigatorOffline: typeof navigator !== 'undefined' ? !navigator.onLine : false,
  });
  const [timeSnapshot, setTimeSnapshot] = useState<TimeSnapshot>(() => {
    const now = Date.now();
    return {
      simEpochMs: now,
      realEpochMs: now,
      timeScale: 1,
      isPaused: false,
      isRealTime: true,
    };
  });
  const [stats, setStats] = useState<RuntimeStats>({
    fps: 60,
    resolvedQuality: 'balanced',
    cameraMode: 'free',
    activeRoamScene: null,
    clockBackdropLuminance: 0,
  });

  // Boot 3D Cosmos Engine
  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) return;

    const engine = new CosmosEngine(host, settings, {
      onTimeUpdate: setTimeSnapshot,
      onFocusChange: setFocusBody,
      onTelemetryUpdate: setTelemetry,
      onStatsUpdate: setStats,
      onIdleStateChange: setIsIdle,
      onLabelsUpdate: setLabels,
    });
    engineRef.current = engine;

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Boot Offline PWA Service Worker Manager
  useEffect(() => {
    const mgr = new OfflineManager();
    const unsub = mgr.subscribe(setOfflineStatus);
    mgr.start();
    return () => {
      unsub();
      mgr.dispose();
    };
  }, []);

  const handleSettingsChange = useCallback((next: AppSettings) => {
    setSettings(next);
    engineRef.current?.updateSettings(next);
    try {
      window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Keyboard shortcut Shift+P toggles default-hidden Performance Diagnostics Panel
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'p') {
        setSettings((prev) => {
          const next = { ...prev, showPerfOverlay: !prev.showPerfOverlay };
          engineRef.current?.updateSettings(next);
          try {
            window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
          } catch {
            // Ignore storage errors
          }
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleToggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Fullscreen may be unavailable on iOS Safari
    }
  }, []);

  const handleSelectBody = useCallback((id: BodyId) => {
    engineRef.current?.flyToBody(id);
  }, []);

  const handleSelectFeaturedScene = useCallback((scene: FeaturedSceneId) => {
    engineRef.current?.playFeaturedScene(scene);
  }, []);

  const handleOverview = useCallback(() => {
    engineRef.current?.flyToOverview();
  }, []);

  const handleTogglePause = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.timeEngine.togglePaused();
    setTimeSnapshot(engine.timeEngine.getSnapshot());
  }, []);

  const handleSetTimeScale = useCallback((scale: number) => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.timeEngine.setTimeScale(scale);
    setTimeSnapshot(engine.timeEngine.getSnapshot());
  }, []);

  const handleSetDate = useCallback((date: Date) => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.timeEngine.setDate(date);
    setTimeSnapshot(engine.timeEngine.getSnapshot());
  }, []);

  const handleReturnToNow = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.timeEngine.returnToNow();
    setTimeSnapshot(engine.timeEngine.getSnapshot());
  }, []);

  const handleStartRoam = useCallback(() => {
    engineRef.current?.triggerRoamPreview();
  }, []);

  return (
    <main className="cosmos-viewport">
      <div ref={canvasHostRef} className="cosmos-canvas-host" />

      <LabelsOverlay
        labels={labels}
        visible={settings.showLabels && !isIdle}
        onSelectBody={handleSelectBody}
      />

      <ClockOverlay
        settings={settings.clock}
        timeSnapshot={timeSnapshot}
        backdropLuminance={stats.clockBackdropLuminance}
      />

      <OfflineToast status={offlineStatus} hidden={isIdle} />

      <BodyTelemetryPill
        focusBody={focusBody}
        telemetry={telemetry}
        timeSnapshot={timeSnapshot}
        scaleMode={settings.scaleMode}
        stats={stats}
        clockEnabled={settings.clock.enabled}
        clockPosition={settings.clock.position}
        hidden={isIdle}
      />

      <GlassDock
        settings={settings}
        focusBody={focusBody}
        timeSnapshot={timeSnapshot}
        stats={stats}
        offlineStatus={offlineStatus}
        hidden={isIdle}
        isFullscreen={isFullscreen}
        onSettingsChange={handleSettingsChange}
        onSelectBody={handleSelectBody}
        onSelectFeaturedScene={handleSelectFeaturedScene}
        onOverview={handleOverview}
        onTogglePause={handleTogglePause}
        onSetTimeScale={handleSetTimeScale}
        onSetDate={handleSetDate}
        onReturnToNow={handleReturnToNow}
        onStartRoam={handleStartRoam}
        onToggleFullscreen={handleToggleFullscreen}
      />

      <PerfDiagnosticsOverlay
        visible={settings.showPerfOverlay}
        stats={stats}
        fpsMode={settings.fpsLimit}
        onClose={() => handleSettingsChange({ ...settings, showPerfOverlay: false })}
      />

      <footer className="watermark">© Designed by Jimmy Lin</footer>
    </main>
  );
};
