import React from 'react';
import type { FpsLimit, RuntimeStats } from '../types/cosmos';

interface PerfDiagnosticsOverlayProps {
  visible: boolean;
  stats: RuntimeStats;
  fpsMode: FpsLimit;
  onClose: () => void;
}

const QUALITY_ZH: Record<string, string> = {
  ultra: '極致',
  balanced: '平衡',
  'power-saver': '省電',
};

/**
 * Default-hidden Real-Time Performance Diagnostics HUD (toggle in Settings or Shift+P).
 * Displays strictly real runtime measurements — marks unavailable browser APIs explicitly as "不支援".
 */
export const PerfDiagnosticsOverlay: React.FC<PerfDiagnosticsOverlayProps> = ({
  visible,
  stats,
  fpsMode,
  onClose,
}) => {
  if (!visible) return null;

  const fpsModeLabel =
    fpsMode === 'auto'
      ? `自動 (${stats.effectiveFpsTarget ?? 60})`
      : `${fpsMode} FPS`;

  const renderScalePct =
    stats.resolutionScale !== undefined ? `${Math.round(stats.resolutionScale * 100)}%` : '100%';
  const dprLabel =
    stats.effectivePixelRatio !== undefined ? `${stats.effectivePixelRatio.toFixed(2)}×` : '不支援';
  const gpuLabel = stats.gpuRenderer ? stats.gpuRenderer : '不支援（瀏覽器隱私限制）';
  const heapLabel =
    stats.jsHeapUsedMB !== null && stats.jsHeapUsedMB !== undefined
      ? `${stats.jsHeapUsedMB.toFixed(1)} / ${stats.jsHeapLimitMB ?? '?'} MB`
      : '不支援';
  const trisLabel =
    stats.triangles !== undefined ? `${(stats.triangles / 1000).toFixed(1)}k` : '—';

  return (
    <aside className="perf-diag-panel glass-panel" aria-label="效能診斷面板">
      <div className="perf-diag-header">
        <span>效能診斷（即時實測）</span>
        <button type="button" className="perf-diag-close" onClick={onClose} title="關閉診斷面板 (Shift+P)">
          ✕
        </button>
      </div>
      <div className="perf-diag-grid">
        <div className="perf-diag-item">
          <span className="perf-diag-label">即時 FPS / 模式</span>
          <span className="perf-diag-val">
            {stats.fps} FPS · {fpsModeLabel}
          </span>
        </div>
        <div className="perf-diag-item">
          <span className="perf-diag-label">平均 / P95 Frame Time</span>
          <span className="perf-diag-val">
            {stats.avgFrameMs !== undefined ? `${stats.avgFrameMs.toFixed(1)} ms` : '—'} /{' '}
            {stats.p95FrameMs !== undefined ? `${stats.p95FrameMs.toFixed(1)} ms` : '—'}
          </span>
        </div>
        <div className="perf-diag-item">
          <span className="perf-diag-label">1% Low / 影格波動</span>
          <span className="perf-diag-val">
            {stats.onePctLowFps !== undefined ? `${stats.onePctLowFps} FPS` : '—'} · ±
            {stats.frameJitterMs !== undefined ? `${stats.frameJitterMs.toFixed(2)} ms` : '—'}
          </span>
        </div>
        <div className="perf-diag-item">
          <span className="perf-diag-label">Render Scale / 畫質</span>
          <span className="perf-diag-val">
            {renderScalePct} ({dprLabel}) · {QUALITY_ZH[stats.resolvedQuality] ?? stats.resolvedQuality}
          </span>
        </div>
        <div className="perf-diag-item">
          <span className="perf-diag-label">Draw Calls / 三角形</span>
          <span className="perf-diag-val">
            {stats.drawCalls ?? '—'} calls · {trisLabel} tris
          </span>
        </div>
        <div className="perf-diag-item">
          <span className="perf-diag-label">JS 記憶體 / WebGL</span>
          <span className="perf-diag-val">
            {heapLabel} · {stats.memoryGeometries ?? 0}G / {stats.memoryTextures ?? 0}T
          </span>
        </div>
        <div className="perf-diag-item perf-diag-wide">
          <span className="perf-diag-label">GPU 渲染資訊</span>
          <span className="perf-diag-val perf-diag-gpu" title={gpuLabel}>
            {gpuLabel}
          </span>
        </div>
      </div>
    </aside>
  );
};
