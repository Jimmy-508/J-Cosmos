import React, { useEffect, useRef, useState } from 'react';
import { CosmosEngine } from './engine/CosmosEngine';
import type { AppSettings } from './types/cosmos';

const STARS = Array.from({length:110},(_,i)=>{const r=(n:number)=>{const x=Math.sin(i*127.1+n*311.7)*43758.5453;return x-Math.floor(x)};return{x:r(1)*100,y:r(2)*82,r:.8+r(3)*1.5,o:.25+r(4)*.65,d:2.6+r(5)*4.5,delay:r(6)*5}});

export const EmbedApp: React.FC = () => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<CosmosEngine | null>(null);
  const [label, setLabel] = useState('');
  const [settled, setSettled] = useState(false);
  const [labelVisible, setLabelVisible] = useState(false);
  const [labelFade, setLabelFade] = useState<'in' | 'out' | 'none'>('none');
  const [displayLabel, setDisplayLabel] = useState('');
  const [fullscreen, setFullscreen] = useState(false);
  const [hostChrome, setHostChrome] = useState(false);
  const [navLift, setNavLift] = useState(0);
  const [chromeVisible, setChromeVisible] = useState(false);
  const [curtain, setCurtain] = useState(true);
  const idleTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const level = Math.max(1, Math.min(10, Number(params.get('level') ?? 1) || 1));
    const aurora = params.get('aurora');
    // 宿主 session 煙火訊號（JLS 隱藏口令）：只在帶此參數的 embed 載入期間有效，
    // 讓夜面景點輪流演出五分鐘煙火秀；無此參數的 embed 與獨立站完全不受影響。
    const fireworksShow = params.get('fireworks') === '1';
    // 宿主自備全螢幕離開控制時（hostchrome=1，如 JLS 觀景窗），embed 不再疊自己的 ✕；
    // 無此參數的獨立 embed 用法維持原行為（含 safe-area 頂部偏移）。
    setHostChrome(params.get('hostchrome') === '1');
    const host = hostRef.current;
    if (!host) return;
    const settings: AppSettings = {
      scaleMode: 'viewing', quality: 'ultra', fpsLimit: 30,
      showLabels: false, showOrbits: false, showMeteors: level >= 8, showFireworks: level >= 8, showPerfOverlay: false,
      clock: { enabled: false, format24h: true, showSeconds: false, position: 'top-right', size: 'md', colorPreset: 'champagne', opacity: 0.92, antiBurnIn: true },
      audio: { enabled: false, volume: 0 },
      autoRoam: { enabled: true, idleSeconds: 10 },
    };
    const engine = new CosmosEngine(host, settings, {
      onTimeUpdate: () => undefined,
      onFocusChange: () => undefined,
      onTelemetryUpdate: () => undefined,
      onStatsUpdate: () => undefined,
      onIdleStateChange: () => undefined,
      onLabelsUpdate: () => undefined,
    }, {
      level,
      fireworksShow,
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
        engine.setEmbedInteractive(value);
        if (!value) setNavLift(0);
        if (value) wake();
      } else if (type === 'sunrise-nav') {
        // 宿主功能列高度：標籤活跟隨，滑出滑入同步移動，不固定保留高度
        const lift = Number(event.data.lift);
        setNavLift(Number.isFinite(lift) && lift > 0 ? lift : 0);
      } else if (type === 'pause') engine.setEmbedPaused(true);
      else if (type === 'resume') engine.setEmbedPaused(false);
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

  useEffect(() => {
    // 模式切換（transition 送空標籤）：瞬間隱藏防閃現，不播淡出
    if (!label) { setLabelFade('none'); setLabelVisible(false); return; }
    // 未到位：溫和淡出，displayLabel 凍結舊字不換，避免新字被淡出演給人看
    if (!settled) { setLabelFade('out'); setLabelVisible(false); return; }
    setDisplayLabel(label);
    const raf = requestAnimationFrame(() => { setLabelFade('in'); setLabelVisible(true); });
    return () => cancelAnimationFrame(raf);
  }, [settled, label]);

  return (
    <div style={{ position: 'fixed', inset: 0, background: '#020309', overflow: 'hidden' }}>
      <div ref={hostRef} style={{ position: 'absolute', inset: 0 }} />
      <div aria-hidden style={{
        position:'absolute', left:'50%', bottom:26 + navLift, transform:`translateX(-50%) translateY(${labelVisible?0:6}px)`,
        display:'flex', flexDirection:'column', alignItems:'center', gap:9,
        opacity: labelVisible && !curtain ? 1 : 0, transition: (labelFade === 'in' ? 'opacity .9s cubic-bezier(.22,.61,.36,1), transform .9s cubic-bezier(.22,.61,.36,1), ' : labelFade === 'out' ? 'opacity .7s cubic-bezier(.22,.61,.36,1), transform .7s cubic-bezier(.22,.61,.36,1), ' : '') + 'bottom .5s ease', pointerEvents:'none',
      }}>
        <span style={{width:4,height:4,borderRadius:999,background:'#f3e2b8',boxShadow:'0 0 10px 2px rgba(243,210,150,.75), 0 0 26px 6px rgba(243,210,150,.28)'}}/>
        <span style={{
          color:'#f6ecd7', fontFamily:"'Noto Serif TC', serif", fontSize:17, fontWeight:400,
          letterSpacing:'.5em', paddingLeft:'.5em', lineHeight:1.2,
          textShadow:'0 1px 14px rgba(0,0,0,.85), 0 0 30px rgba(0,0,0,.5)',
        }}>{displayLabel.replace(/^・/,'')}</span>
        <span style={{width:96,height:1,background:'linear-gradient(90deg, rgba(216,178,106,0) 0%, rgba(232,200,138,.55) 28%, rgba(250,230,185,.95) 50%, rgba(232,200,138,.55) 72%, rgba(216,178,106,0) 100%)'}}/>
      </div>
      <div aria-hidden style={{
        position:'absolute', inset:0, overflow:'hidden',
        background:'radial-gradient(ellipse 120% 90% at 50% 108%, #101a33 0%, #050914 42%, #020309 72%)',
        opacity: curtain ? 1 : 0, transition:'opacity 1.6s ease', pointerEvents:'none',
      }}>
        <style>{`
          @keyframes embed-twinkle{0%,100%{opacity:var(--o)}50%{opacity:calc(var(--o)*.25)}}
          @keyframes embed-star-drift{from{transform:translate3d(0,0,0)}to{transform:translate3d(-14px,-22px,0)}}
          @keyframes embed-arc-rise{from{transform:translateX(-50%) translateY(46px);opacity:.35}to{transform:translateX(-50%) translateY(0);opacity:1}}
          @keyframes embed-glow-breathe{0%,100%{opacity:.55;transform:translateX(-50%) scale(1)}50%{opacity:.95;transform:translateX(-50%) scale(1.12)}}
          @keyframes embed-line-pulse{0%,100%{opacity:.35;transform:scaleX(.72)}50%{opacity:1;transform:scaleX(1)}}
          @keyframes embed-dot-pulse{0%,100%{opacity:.5}50%{opacity:1}}
        `}</style>
        <div style={{position:'absolute',inset:-40,animation:'embed-star-drift 26s ease-in-out infinite alternate'}}>
          {STARS.map((st,i)=>(
            <span key={i} style={{position:'absolute',left:`${st.x}%`,top:`${st.y}%`,width:st.r,height:st.r,borderRadius:999,background:'#e8eeff',boxShadow:st.r>1.4?'0 0 6px 1px rgba(190,210,255,.5)':'none',['--o' as string]:st.o,opacity:st.o,animation:`embed-twinkle ${st.d}s ease-in-out ${st.delay}s infinite`} as React.CSSProperties}/>
          ))}
        </div>
        <div style={{position:'absolute',left:'50%',bottom:'-38%',width:'130%',aspectRatio:'1',borderRadius:'50%',
          background:'radial-gradient(circle at 50% 0%, rgba(255,214,150,.20) 0%, rgba(255,190,120,.07) 26%, rgba(0,0,0,0) 52%)',
          animation:'embed-glow-breathe 5.5s ease-in-out infinite'}}/>
        <div style={{position:'absolute',left:'50%',bottom:'-118%',width:'150%',aspectRatio:'1',borderRadius:'50%',
          borderTop:'1px solid rgba(255,222,168,.85)',
          boxShadow:'0 -1px 18px rgba(255,205,140,.45), 0 -14px 44px rgba(255,190,120,.16), inset 0 30px 60px rgba(10,18,38,.9)',
          background:'radial-gradient(circle at 50% 0%, rgba(16,26,51,.0) 0%, rgba(4,7,17,.92) 30%)',
          animation:'embed-arc-rise 4.2s cubic-bezier(.22,.8,.3,1) both'}}/>
        <div style={{position:'absolute',left:0,right:0,bottom:'21%',display:'flex',flexDirection:'column',alignItems:'center',gap:14}}>
          <span style={{width:4,height:4,borderRadius:999,background:'#f3e2b8',boxShadow:'0 0 12px 3px rgba(243,210,150,.7)',animation:'embed-dot-pulse 2.8s ease-in-out infinite'}}/>
          <span style={{width:120,height:1,background:'linear-gradient(90deg, rgba(216,178,106,0), rgba(250,230,185,.95) 50%, rgba(216,178,106,0))',animation:'embed-line-pulse 2.8s ease-in-out infinite'}}/>
        </div>
      </div>
      {fullscreen && !hostChrome && (
        <button
          type="button"
          aria-label="離開全螢幕"
          onClick={() => window.parent?.postMessage({ type: 'sunrise-exit-fullscreen' }, '*')}
          style={{
            position: 'absolute', top: 'calc(12px + env(safe-area-inset-top, 0px))', right: 12, width: 36, height: 36, borderRadius: 999,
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
