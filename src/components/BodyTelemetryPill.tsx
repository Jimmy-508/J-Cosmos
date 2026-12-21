import React from 'react';
import { BODIES } from '../data/bodies';
import type {
  BodyId,
  BodyTelemetry,
  ClockPosition,
  RuntimeStats,
  ScaleMode,
  TimeSnapshot,
} from '../types/cosmos';

interface BodyTelemetryPillProps {
  focusBody: BodyId | null;
  telemetry: BodyTelemetry | null;
  timeSnapshot: TimeSnapshot;
  scaleMode: ScaleMode;
  stats: RuntimeStats;
  clockEnabled: boolean;
  clockPosition: ClockPosition;
  hidden: boolean;
}

function getMoonPhaseLabel(angleDeg: number): string {
  const a = ((angleDeg % 360) + 360) % 360;
  if (a < 18 || a >= 342) return '朔月（新月）';
  if (a < 72) return '眉月';
  if (a < 108) return '上弦月';
  if (a < 162) return '盈凸月';
  if (a < 198) return '望月（滿月）';
  if (a < 252) return '虧凸月';
  if (a < 288) return '下弦月';
  return '殘月';
}

function formatDistance(au: number, km: number): string {
  if (au < 0.02) {
    return `${Math.round(km).toLocaleString()} km`;
  }
  return `${au.toFixed(3)} AU`;
}

function formatUtcShort(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
    d.getUTCDate(),
  ).padStart(2, '0')} ${String(d.getUTCHours()).padStart(2, '0')}:${String(
    d.getUTCMinutes(),
  ).padStart(2, '0')} UTC`;
}

export const BodyTelemetryPill: React.FC<BodyTelemetryPillProps> = ({
  focusBody,
  telemetry,
  timeSnapshot,
  scaleMode,
  stats,
  clockEnabled,
  clockPosition,
  hidden,
}) => {
  const shiftRight = clockEnabled && clockPosition === 'top-left';
  const meta = focusBody ? BODIES[focusBody] : null;

  return (
    <aside
      className={`telemetry-pill glass-surface ui-chrome ${shiftRight ? 'shift-right' : ''} ${
        hidden ? 'ui-hidden' : ''
      }`}
    >
      <div className="telemetry-header">
        <span className="telemetry-name-zh">{meta ? meta.nameZh : '太陽系全景'}</span>
        <span className="telemetry-name-en">{meta ? meta.nameEn : 'SOLAR SYSTEM'}</span>
      </div>

      <p className="telemetry-desc">
        {meta
          ? meta.descriptionZh
          : '即時 VSOP87 行星軌道與 ELP/MPP02 月球星曆驅動，自由拖曳旋轉或點選星體飛近探索。'}
      </p>

      <div className="telemetry-grid">
        {telemetry && meta && meta.id !== 'sun' && (
          <div className="telemetry-kv">
            <span className="telemetry-k">日心距離</span>
            <span className="telemetry-v">{telemetry.distanceFromSunAU.toFixed(3)} AU</span>
          </div>
        )}
        {telemetry && meta && meta.id !== 'earth' && (
          <div className="telemetry-kv">
            <span className="telemetry-k">距地球</span>
            <span className="telemetry-v">
              {formatDistance(telemetry.distanceFromEarthAU, telemetry.distanceFromEarthKm)}
            </span>
          </div>
        )}
        {telemetry?.subsolarLatDeg !== undefined && telemetry.subsolarLonDeg !== undefined && (
          <div className="telemetry-kv">
            <span className="telemetry-k">太陽直射點</span>
            <span className="telemetry-v">
              {telemetry.subsolarLatDeg >= 0
                ? `${telemetry.subsolarLatDeg.toFixed(1)}°N`
                : `${Math.abs(telemetry.subsolarLatDeg).toFixed(1)}°S`}{' '}
              {telemetry.subsolarLonDeg >= 0
                ? `${telemetry.subsolarLonDeg.toFixed(1)}°E`
                : `${Math.abs(telemetry.subsolarLonDeg).toFixed(1)}°W`}
            </span>
          </div>
        )}
        {telemetry?.phaseAngleDeg !== undefined && telemetry.illuminationFraction !== undefined && (
          <div className="telemetry-kv">
            <span className="telemetry-k">即時月相</span>
            <span className="telemetry-v">
              {getMoonPhaseLabel(telemetry.phaseAngleDeg)} ·{' '}
              {Math.round(telemetry.illuminationFraction * 100)}%
            </span>
          </div>
        )}
        <div className="telemetry-kv">
          <span className="telemetry-k">天文基準 (UTC)</span>
          <span className="telemetry-v">{formatUtcShort(timeSnapshot.simEpochMs)}</span>
        </div>
        <div className="telemetry-kv">
          <span className="telemetry-k">狀態 / 比例</span>
          <span className="telemetry-v">
            {timeSnapshot.isRealTime ? '真實 1×' : timeSnapshot.isPaused ? '暫停' : '模擬'} ·{' '}
            {scaleMode === 'viewing' ? '觀賞' : '天文'} · {stats.fps} FPS
          </span>
        </div>
      </div>
    </aside>
  );
};
