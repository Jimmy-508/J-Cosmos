import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BodyTelemetryPill } from './components/BodyTelemetryPill';
import { ClockOverlay } from './components/ClockOverlay';
import { GlassDock } from './components/GlassDock';
import { LabelsOverlay } from './components/LabelsOverlay';
import { CosmosEngine } from './engine/CosmosEngine';
import type {
  AppSettings,
  BodyId,
  BodyTelemetry,
  ProjectedLabel,
  RuntimeStats,
  TimeSnapshot,
} from './types/cosmos';

const SETTINGS_STORAGE_KEY = 'j-cosmos-settings-v1';

const DEFAULT_SETTINGS: AppSettings = {
  scaleMode: 'viewing',
  quality: 'high',
  fpsLimit: 60,
  showLabels: false,
  showOrbits: true,
  clock: {
    enabled: true,
    format24h: true,
    position: 'top-right',
    size: 'md',
    colorPreset: 'champagne',
    opacity: 0.9,
    antiBurnIn: true,
  },
  audio: {
    enabled: false, // Silent by default per specification
    volume: 0.35,
  },
  autoRoam: {
    enabled: true,
    idleSeconds: 10, // Default 10s idle auto-roam
  },
};

function loadInitialSettings(): AppSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      clock: { ...DEFAULT_SETTINGS.clock, ...(parsed.clock ?? {}) },
      audio: { ...DEFAULT_SETTINGS.audio, ...(parsed.audio ?? {}), enabled: false },
      autoRoam: { ...DEFAULT_SETTINGS.autoRoam, ...(parsed.autoRoam ?? {}) },
    };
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
    resolvedQuality: 'high',
    cameraMode: 'free',
    activeRoamScene: null,
    clockBackdropLuminance: 0,
  });

  // Boot 3D Cosmos Engine once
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

  // Propagate settings updates to engine & persist cleanly
  const handleSettingsChange = useCallback((next: AppSettings) => {
    setSettings(next);
    engineRef.current?.updateSettings(next);
    try {
      window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  // Track browser fullscreen state
  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const handleToggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Fullscreen may be blocked in embedded contexts
    }
  }, []);

  const handleSelectBody = useCallback((id: BodyId) => {
    engineRef.current?.flyToBody(id);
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
      {/* Real-time 3D WebGL Canvas */}
      <div ref={canvasHostRef} className="cosmos-canvas-host" />

      {/* Projected 3D Celestial Labels (hidden during idle auto-roam) */}
      <LabelsOverlay
        labels={labels}
        visible={settings.showLabels && !isIdle}
        onSelectBody={handleSelectBody}
      />

      {/* Luxury Timepiece Overlay — independent of Free Exploration & Auto-Roam */}
      <ClockOverlay
        settings={settings.clock}
        timeSnapshot={timeSnapshot}
        backdropLuminance={stats.clockBackdropLuminance}
      />

      {/* Understated Celestial Telemetry Pill (fades out cleanly on 10s idle) */}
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

      {/* Floating Minimal Frosted-Glass Dock (fades out cleanly on 10s idle) */}
      <GlassDock
        settings={settings}
        focusBody={focusBody}
        timeSnapshot={timeSnapshot}
        stats={stats}
        hidden={isIdle}
        isFullscreen={isFullscreen}
        onSettingsChange={handleSettingsChange}
        onSelectBody={handleSelectBody}
        onOverview={handleOverview}
        onTogglePause={handleTogglePause}
        onSetTimeScale={handleSetTimeScale}
        onSetDate={handleSetDate}
        onReturnToNow={handleReturnToNow}
        onStartRoam={handleStartRoam}
        onToggleFullscreen={handleToggleFullscreen}
      />

      {/* Understated Designer Signature */}
      <footer className="watermark">© Designed by Jimmy Lin</footer>
    </main>
  );
};
