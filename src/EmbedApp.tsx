import React, { useEffect, useRef, useState } from 'react';
import { ScreenSaverEngine } from './engine/ScreenSaverEngine';

export const EmbedApp: React.FC = () => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<ScreenSaverEngine | null>(null);
  const [label, setLabel] = useState('');
  const [settled, setSettled] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [chromeVisible, setChromeVisible] = useState(false);
  const [curtain, setCurtain] = useState(true);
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
      window.parent?.postMessage({ type: 'sunrise-wake' }, '*');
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
    const curtainTimer = window.setTimeout(() => setCurtain(false), 2800);
    return () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('pointerdown', wake);
      window.removeEventListener('mousemove', wake);
      window.clearTimeout(curtainTimer);
      engine.dispose();
    };
  }, []);

  return (
    <div style={{ position: 'fixed', inset: 0, background: '#020309', overflow: 'hidden' }}>
      <div ref={hostRef} style={{ position: 'absolute', inset: 0 }} />
      <div
        style={{
          position: 'absolute', left: 14, bottom: 12, color: 'rgba(255,255,255,.92)',
          fontFamily: "'Noto Serif TC', serif", fontSize: 14, letterSpacing: '.32em', fontWeight: 300,
          textShadow: '0 1px 12px rgba(0,0,0,.8)', opacity: settled ? 1 : 0,
          transition: 'opacity .8s ease', pointerEvents: 'none',
        }}
      >
        {label}
      </div>
      <div aria-hidden style={{
        position:'absolute', inset:0, background:'radial-gradient(ellipse at 50% 62%, #0a1226 0%, #020309 62%)',
        opacity: curtain ? 1 : 0, transition:'opacity 1.1s ease', pointerEvents:'none',
        display:'flex', alignItems:'center', justifyContent:'center',
      }}>
        <style>{`@keyframes embed-breathe{0%,100%{opacity:.25;transform:scale(1)}50%{opacity:.9;transform:scale(1.35)}}
        @keyframes embed-drift{from{transform:translateY(6px)}to{transform:translateY(-6px)}}`}</style>
        <div style={{position:'relative',width:120,height:120,animation:'embed-drift 5s ease-in-out infinite alternate'}}>
          {[[60,58,3],[34,40,2],[86,36,2],[24,78,1.6],[96,80,1.6],[52,18,1.4],[74,98,1.4]].map(([x,y,r],i)=>(
            <span key={i} style={{position:'absolute',left:x,top:y,width:r,height:r,borderRadius:999,background:'#dfe9ff',boxShadow:'0 0 12px 2px rgba(160,190,255,.55)',animation:`embed-breathe ${2.6+i*0.35}s ease-in-out ${i*0.3}s infinite`}}/>
          ))}
        </div>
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
