import React, { useEffect, useState } from 'react';
import type { ClockColorPreset, ClockSettings, TimeSnapshot } from '../types/cosmos';

interface ClockOverlayProps {
  settings: ClockSettings;
  timeSnapshot: TimeSnapshot;
  backdropLuminance: number; // Low-pass smoothed 0..1 brightness behind timepiece
  nativeLocale?: string;
}

const COLOR_MAP: Record<ClockColorPreset, string> = {
  champagne: '#EAD8B8',
  'warm-white': '#F6F2EA',
  'silver-mist': '#DDE4EE',
  'aurora-ice': '#C4ECE3',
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

/**
 * J-Cosmos V1.1 Luxury Art Timepiece Overlay:
 * - Zero rectangular box or card backdrop — typography melts organically into deep space!
 * - Sculptural thin serif HH:MM primary focal point; optional subtle seconds
 * - Guaranteed single-line non-wrapping date + weekday on both Desktop & iPhone 16
 * - Smooth, flicker-free localized multi-layer text-shadow contrast compensation
 * - OLED anti-burn-in micro-drift
 */
export const ClockOverlay: React.FC<ClockOverlayProps> = ({
  settings,
  timeSnapshot,
  backdropLuminance,
  nativeLocale,
}) => {
  const [burnShift, setBurnShift] = useState({ x: 0, y: 0 });
  const [nowDate, setNowDate] = useState(() => new Date());
  const [isMobilePortrait, setIsMobilePortrait] = useState(
    () => typeof window !== 'undefined' && window.innerWidth < 768 && window.innerHeight > window.innerWidth,
  );

  useEffect(() => {
    const check = () =>
      setIsMobilePortrait(window.innerWidth < 768 && window.innerHeight > window.innerWidth);
    window.addEventListener('resize', check);
    window.addEventListener('orientationchange', check);
    return () => {
      window.removeEventListener('resize', check);
      window.removeEventListener('orientationchange', check);
    };
  }, []);

  useEffect(() => {
    if (!settings.enabled) return;
    const id = window.setInterval(() => setNowDate(new Date()), 500);
    return () => window.clearInterval(id);
  }, [settings.enabled]);

  // Screen-size-adaptive OLED anti-burn-in: shifts the entire clock+date group together
  // every 90 seconds along a gentle golden-angle multi-directional orbit (imperceptible 4.5s glide).
  useEffect(() => {
    if (!settings.enabled || !settings.antiBurnIn) {
      setBurnShift({ x: 0, y: 0 });
      return;
    }
    let step = 0;
    const computeAdaptiveShift = (idx: number) => {
      const minDim = typeof window !== 'undefined' ? Math.min(window.innerWidth, window.innerHeight) : 900;
      const maxX = minDim < 520 ? 8 : minDim < 900 ? 14 : 22;
      const maxY = minDim < 520 ? 6 : minDim < 900 ? 10 : 14;
      // Golden-angle multi-directional distribution prevents any pixel from accumulating static wear
      const angle = idx * 2.39996323;
      const radial = 0.55 + 0.45 * Math.sin(idx * 0.61803399);
      return {
        x: Math.round(Math.cos(angle) * maxX * radial),
        y: Math.round(Math.sin(angle) * maxY * radial),
      };
    };

    const shiftTimer = window.setInterval(() => {
      step += 1;
      setBurnShift(computeAdaptiveShift(step));
    }, 90_000);
    return () => window.clearInterval(shiftTimer);
  }, [settings.enabled, settings.antiBurnIn]);

  if (!settings.enabled) return null;

  const clockTestOverride =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('clockTest')
      : null;

  const hoursRaw = nowDate.getHours();
  const minutesReal = String(nowDate.getMinutes()).padStart(2, '0');
  const seconds = String(nowDate.getSeconds()).padStart(2, '0');
  const isPm = hoursRaw >= 12;
  const displayHourReal = settings.format24h
    ? String(hoursRaw).padStart(2, '0')
    : String(hoursRaw % 12 === 0 ? 12 : hoursRaw % 12).padStart(2, '0');

  const testMatch = clockTestOverride?.match(/^(\d{2}):(\d{2})$/);
  const displayHour = testMatch ? testMatch[1] : displayHourReal;
  const minutes = testMatch ? testMatch[2] : minutesReal;

  const h0 = displayHour[0];
  const h1 = displayHour[1];
  const m0 = minutes[0];
  const m1 = minutes[1];
  const s0 = seconds[0];
  const s1 = seconds[1];

  const year = nowDate.getFullYear();
  const month = nowDate.getMonth() + 1;
  const day = nowDate.getDate();
  const weekday = WEEKDAYS_ZH[nowDate.getDay()];

  const resolvedLocale = nativeLocale || (typeof navigator !== 'undefined' ? navigator.language : 'zh-TW');
  const useZhDate = /^zh/i.test(resolvedLocale);
  const localizedDateStr = useZhDate
    ? null
    : new Intl.DateTimeFormat(resolvedLocale, {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        weekday: 'long',
      }).format(nowDate);

  const baseColor = COLOR_MAP[settings.colorPreset];

  // On narrow portrait phones, default top-right gracefully centers at top-center for balanced mobile composition
  const effectivePos =
    isMobilePortrait && settings.position === 'top-right' ? 'top-center' : settings.position;

  // Smooth localized typography shadow compensation — ZERO rectangular card background & ZERO abrupt color jumps!
  const lum = Math.max(0, Math.min(1, backdropLuminance));
  const softShadowA = (0.52 + lum * 0.36).toFixed(2);
  const tightShadowA = (0.72 + lum * 0.24).toFixed(2);
  const wideHaloA = (0.28 + lum * 0.44).toFixed(2);
  const effectiveOpacity = Math.min(1, settings.opacity + lum * 0.08);

  let baseTransform = '';
  if (effectivePos === 'top-center') {
    baseTransform = `translate(calc(-50% + ${burnShift.x}px), ${burnShift.y}px)`;
  } else if (effectivePos === 'center') {
    baseTransform = `translate(calc(-50% + ${burnShift.x}px), calc(-56% + ${burnShift.y}px))`;
  } else {
    baseTransform = `translate(${burnShift.x}px, ${burnShift.y}px)`;
  }

  return (
    <div
      className={`clock-overlay clock-pos-${effectivePos} clock-size-${settings.size}`}
      style={{
        color: baseColor,
        opacity: effectiveOpacity,
        transform: baseTransform,
        textShadow: `0 1px 4px rgba(2, 4, 12, ${tightShadowA}), 0 4px 18px rgba(2, 4, 12, ${softShadowA}), 0 0 38px rgba(2, 4, 12, ${wideHaloA})`,
      }}
      aria-label="即時星際時鐘"
    >
      <div className="clock-time">
        <span className="clock-hm-group">
          <span className="clock-digit">{h0}</span>
          <span className="clock-digit">{h1}</span>
          <span className="clock-colon">:</span>
          <span className="clock-digit">{m0}</span>
          <span className="clock-digit">{m1}</span>
        </span>
        {settings.showSeconds && (
          <span className="clock-seconds" aria-label="秒數">
            <span className="clock-sec-digit">{s0}</span>
            <span className="clock-sec-digit">{s1}</span>
          </span>
        )}
        {!settings.format24h && <span className="clock-ampm">{isPm ? 'PM' : 'AM'}</span>}
      </div>

      <div className="clock-date-row">
        {useZhDate ? (
          <>
            <span className="clock-date-text">
              <span className="clock-date-num">{year}</span>年
              <span className="clock-date-num-sm">{month}</span>月
              <span className="clock-date-num-sm">{day}</span>日
            </span>
            <span className="clock-date-sep">·</span>
            <span className="clock-weekday">{weekday}</span>
          </>
        ) : (
          <span className="clock-date-text">{localizedDateStr}</span>
        )}
      </div>

      {!timeSnapshot.isRealTime && (
        <div className="clock-sim-badge">
          <span className="sim-dot" />
          <span>
            模擬宇宙 {formatLocalSimDateTime(timeSnapshot.simEpochMs)}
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
