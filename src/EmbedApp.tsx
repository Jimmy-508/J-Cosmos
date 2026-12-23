import React, { useEffect, useRef, useState } from 'react';
import { ScreenSaverEngine } from './engine/ScreenSaverEngine';

export const EmbedApp: React.FC = () => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<ScreenSaverEngine | null>(null);
  const [label, setLabel] = useState('');
  const [settled, setSettled] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [chromeVisible, setChromeVisible] = useState(false);
  const idleTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const level = Math.max(1, Math.min(10, Number(params.get('level') ?? 1) || 1));
    const aurora = params.get('aurora');
    const host = hostRef.current;
    if (!host) return;
    const engine = new ScreenSaverEngine(host, () => undefined, {
      level,
      auroraHex: aurora && /^[0-9a-fA-F]{6}$/.test(aurora) ? aurora : null,
      onScene: (title, isSettled) => {
        setLabel((prev) => (prev === title ? prev : title));
        setSettled((prev) => (prev === isSettled ? prev : isSettled));
      },
    });
    engineRef.current = engine;

    function wake() {
      setChromeVisible(true);
      window.clearTimeout(idleTimer.current);
      idleTimer.current = window.setTimeout(() => setChromeVisible(false), 4000);
    }
    function onMessage(event: MessageEvent) {
      const type = event.data?.type;
      if (type === 'sunrise-fullscreen') {
        const value = Boolean(event.data.value);
        setFullscreen(value);
        engine.setInteractive(value);
        if (value) wake();
      } else if (type === 'pause') engine.setPaused(true);
      else if (type === 'resume') engine.setPaused(false);
    }
    window.addEventListener('message', onMessage);
    window.addEventListener('pointerdown', wake);
    window.addEventListener('mousemove', wake);
    window.parent?.postMessage({ type: 'embed-ready' }, '*');
    return () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('pointerdown', wake);
      window.removeEventListener('mousemove', wake);
      engine.dispose();
    };
  }, []);

  return (
    <div style={{ position: 'fixed', inset: 0, background: '#020309', overflow: 'hidden' }}>
      <div ref={hostRef} style={{ position: 'absolute', inset: 0 }} />
      <div
        style={{
          position: 'absolute', left: 14, bottom: 12, color: 'rgba(255,255,255,.92)',
          fontFamily: "'Noto Serif TC', serif", fontSize: 15, letterSpacing: '.18em',
          textShadow: '0 1px 12px rgba(0,0,0,.8)', opacity: settled ? 1 : 0,
          transition: 'opacity .8s ease', pointerEvents: 'none',
        }}
      >
        {label}
      </div>
      {fullscreen && (
        <button
          type="button"
          aria-label="離開全螢幕"
          onClick={() => window.parent?.postMessage({ type: 'sunrise-exit-fullscreen' }, '*')}
          style={{
            position: 'absolute', top: 12, right: 12, width: 36, height: 36, borderRadius: 999,
            border: '1px solid rgba(255,255,255,.35)', background: 'rgba(10,16,28,.45)',
            color: '#fff', cursor: 'pointer', opacity: chromeVisible ? 1 : 0,
            pointerEvents: chromeVisible ? 'auto' : 'none', transition: 'opacity .6s ease',
            transform: `translate(${Math.sin(Date.now() / 9000) * 4}px, ${Math.cos(Date.now() / 11000) * 4}px)`,
          }}
        >
          ✕
        </button>
      )}
    </div>
  );
};
