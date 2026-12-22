import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ClockOverlay } from './components/ClockOverlay';
import { ScreenSaverEngine } from './engine/ScreenSaverEngine';
import type { ClockSettings, TimeSnapshot } from './types/cosmos';

interface NativeHostConfig {
  format24h?: boolean;
  locale?: string;
}

declare global {
  interface Window {
    __JCOSMOS_NATIVE__?: NativeHostConfig;
  }
}

function detectSystem24h(): boolean {
  const nativeCfg = window.__JCOSMOS_NATIVE__;
  if (typeof nativeCfg?.format24h === 'boolean') {
    return nativeCfg.format24h;
  }
  try {
    const resolved = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions();
    return resolved.hour12 === false;
  } catch {
    return true;
  }
}

/**
 * J-Cosmos Pure Windows Screen Saver App:
 * - Zero toolbar, zero settings panel, zero telemetry pill, zero watermark, zero offline toast!
 * - Displays ONLY the live 3D universe canvas and the center XL Champagne Gold luxury timepiece.
 * - Immediately starts real-time 1x Auto-Roam with Ultra quality, Auto FPS, and OLED Anti-Burn-In.
 */
export const ScreenSaverApp: React.FC = () => {
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const [backdropLuminance, setBackdropLuminance] = useState(0);

  const clockSettings: ClockSettings = useMemo(
    () => ({
      enabled: true,
      format24h: detectSystem24h(),
      showSeconds: false,
      position: 'center',
      size: 'xl',
      colorPreset: 'champagne',
      opacity: 0.94,
      antiBurnIn: true,
    }),
    [],
  );

  // Real-time 1x snapshot (ClockOverlay reads system wall-clock directly; never shows sim badge)
  const realTimeSnapshot: TimeSnapshot = useMemo(() => {
    const now = Date.now();
    return {
      simEpochMs: now,
      realEpochMs: now,
      timeScale: 1,
      isPaused: false,
      isRealTime: true,
    };
  }, []);

  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) return;
    document.documentElement.classList.add('jcosmos-cursor-hidden');
    document.body.classList.add('jcosmos-cursor-hidden');

    const engine = new ScreenSaverEngine(host, setBackdropLuminance);
    return () => {
      engine.dispose();
      document.documentElement.classList.remove('jcosmos-cursor-hidden');
      document.body.classList.remove('jcosmos-cursor-hidden');
    };
  }, []);

  return (
    <main className="cosmos-viewport cursor-hidden">
      <div ref={canvasHostRef} className="cosmos-canvas-host" />
      <ClockOverlay
        settings={clockSettings}
        timeSnapshot={realTimeSnapshot}
        backdropLuminance={backdropLuminance}
        nativeLocale={window.__JCOSMOS_NATIVE__?.locale}
      />
    </main>
  );
};
