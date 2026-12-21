import React, { useEffect, useState } from 'react';
import type { ClockColorPreset, ClockSettings, TimeSnapshot } from '../types/cosmos';

interface ClockOverlayProps {
  settings: ClockSettings;
  timeSnapshot: TimeSnapshot;
  backdropLuminance: number; // 0..1 estimated brightness of Sun/planets behind clock
}

const COLOR_MAP: Record<ClockColorPreset, string> = {
  champagne: '#E9D6B5',
  'warm-white': '#F6F2EA',
  'silver-mist': '#D9E1EC',
  'aurora-ice': '#BFEBE2',
};

const WEEKDAYS_ZH = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

function formatLocalSimDateTime(epochMs: number): string {
  const d = new Date(epochMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}/${m}/${day} ${hh}:${mm}`;
}

export const ClockOverlay: React.FC<ClockOverlayProps> = ({
  settings,
  timeSnapshot,
  backdropLuminance,
}) => {
  // Subtle OLED anti-burn-in pixel shift updated smoothly every 45 seconds
  const [burnShift, setBurnShift] = useState({ x: 0, y: 0 });
  const [nowDate, setNowDate] = useState(() => new Date());

  useEffect(() => {
    if (!settings.enabled) return;
    const id = window.setInterval(() => setNowDate(new Date()), 500);
    return () => window.clearInterval(id);
  }, [settings.enabled]);

  useEffect(() => {
    if (!settings.enabled || !settings.antiBurnIn) {
      setBurnShift({ x: 0, y: 0 });
      return;
    }
    let step = 0;
    const shiftTimer = window.setInterval(() => {
      step += 1;
      // Imperceptible slow Lissajous micro-drift within ±7px
      setBurnShift({
        x: Math.round(Math.sin(step * 0.7) * 7),
        y: Math.round(Math.cos(step * 0.5) * 6),
      });
    }, 45000);
    return () => window.clearInterval(shiftTimer);
  }, [settings.enabled, settings.antiBurnIn]);

  if (!settings.enabled) return null;

  const hoursRaw = nowDate.getHours();
  const minutes = String(nowDate.getMinutes()).padStart(2, '0');
  const seconds = String(nowDate.getSeconds()).padStart(2, '0');
  const isPm = hoursRaw >= 12;
  const displayHour = settings.format24h
    ? String(hoursRaw).padStart(2, '0')
    : String(hoursRaw % 12 === 0 ? 12 : hoursRaw % 12).padStart(2, '0');

  const year = nowDate.getFullYear();
  const month = nowDate.getMonth() + 1;
  const day = nowDate.getDate();
  const weekday = WEEKDAYS_ZH[nowDate.getDay()];

  const baseColor = COLOR_MAP[settings.colorPreset];

  // Dynamic contrast adaptation when Sun or a bright planet drifts behind the timepiece
  const lum = Math.max(0, Math.min(1, backdropLuminance));
  const scrimAlpha = 0.08 + lum * 0.54;
  const shadowStrength = 0.45 + lum * 0.50;
  const effectiveOpacity = Math.min(1, settings.opacity + lum * 0.14);

  // Compose base centering transform with anti-burn-in micro-shift
  let baseTransform = '';
  if (settings.position === 'top-center') {
    baseTransform = `translate(calc(-50% + ${burnShift.x}px), ${burnShift.y}px)`;
  } else if (settings.position === 'center') {
    baseTransform = `translate(calc(-50% + ${burnShift.x}px), calc(-56% + ${burnShift.y}px))`;
  } else {
    baseTransform = `translate(${burnShift.x}px, ${burnShift.y}px)`;
  }

  return (
    <div
      className={`clock-overlay clock-pos-${settings.position} clock-size-${settings.size}`}
      style={{
        color: baseColor,
        opacity: effectiveOpacity,
        transform: baseTransform,
        background:
          lum > 0.06
            ? `radial-gradient(ellipse at center, rgba(4, 7, 15, ${scrimAlpha.toFixed(2)}) 0%, rgba(4, 7, 15, ${(scrimAlpha * 0.42).toFixed(2)}) 58%, transparent 100%)`
            : 'transparent',
        textShadow: `0 2px 18px rgba(0, 0, 0, ${shadowStrength.toFixed(2)}), 0 1px 4px rgba(0, 0, 0, ${Math.min(0.95, shadowStrength + 0.22).toFixed(2)})`,
      }}
      aria-label="即時星際時鐘"
    >
      <div className="clock-time">
        {displayHour}:{minutes}
        <span className="clock-seconds">{seconds}</span>
        {!settings.format24h && <span className="clock-ampm">{isPm ? 'PM' : 'AM'}</span>}
      </div>

      <div className="clock-date-row">
        <span>
          {year} 年 {month} 月 {day} 日
        </span>
        <span>·</span>
        <span>{weekday}</span>
      </div>

      {/* Clearly distinguish Real-Time Clock vs Simulated Universe Time when not synced to real time */}
      {!timeSnapshot.isRealTime && (
        <div className="clock-sim-badge">
          <span className="sim-dot" />
          <span>
            模擬宇宙時間 {formatLocalSimDateTime(timeSnapshot.simEpochMs)}
            {timeSnapshot.isPaused
              ? '（已暫停）'
              : timeSnapshot.timeScale !== 1
                ? `（${timeSnapshot.timeScale > 0 ? '+' : ''}${timeSnapshot.timeScale}×）`
                : ''}
          </span>
        </div>
      )}
    </div>
  );
};
