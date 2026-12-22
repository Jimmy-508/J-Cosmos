import React, { useState } from 'react';
import {
  Clock,
  Compass,
  Eye,
  Globe,
  Maximize2,
  Minimize2,
  Orbit,
  Pause,
  Play,
  RotateCcw,
  Ruler,
  Settings,
  Sparkles,
  Sunrise,
  Tag,
  Wind,
} from 'lucide-react';
import { BODIES, BODY_ORDER } from '../data/bodies';
import { TIME_SPEED_PRESETS } from '../engine/time/TimeEngine';
import type {
  AppSettings,
  BodyId,
  FeaturedSceneId,
  OfflineStatusState,
  RuntimeStats,
  TimeSnapshot,
} from '../types/cosmos';
import { SettingsPanel } from './SettingsPanel';

type PopoverKind = 'targets' | 'time' | 'settings' | null;

interface GlassDockProps {
  settings: AppSettings;
  focusBody: BodyId | null;
  timeSnapshot: TimeSnapshot;
  stats: RuntimeStats;
  offlineStatus: OfflineStatusState;
  hidden: boolean;
  isFullscreen: boolean;
  onSettingsChange: (next: AppSettings) => void;
  onSelectBody: (id: BodyId) => void;
  onSelectFeaturedScene: (scene: FeaturedSceneId) => void;
  onOverview: () => void;
  onTogglePause: () => void;
  onSetTimeScale: (scale: number) => void;
  onSetDate: (date: Date) => void;
  onReturnToNow: () => void;
  onStartRoam: () => void;
  onToggleFullscreen: () => void;
  onMenuOpenChange?: (isOpen: boolean) => void;
}

function toLocalDateTimeInputValue(epochMs: number): string {
  const d = new Date(epochMs);
  const pad2 = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(
    d.getHours(),
  )}:${pad2(d.getMinutes())}`;
}

function formatReadableLocal(epochMs: number): string {
  const d = new Date(epochMs);
  const pad2 = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${pad2(
    d.getHours(),
  )}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

export const GlassDock: React.FC<GlassDockProps> = ({
  settings,
  focusBody,
  timeSnapshot,
  stats,
  offlineStatus,
  hidden,
  isFullscreen,
  onSettingsChange,
  onSelectBody,
  onSelectFeaturedScene,
  onOverview,
  onTogglePause,
  onSetTimeScale,
  onSetDate,
  onReturnToNow,
  onStartRoam,
  onToggleFullscreen,
  onMenuOpenChange,
}) => {
  const [openPopover, setOpenPopover] = useState<PopoverKind>(null);
  const [dateDraft, setDateDraft] = useState(() =>
    toLocalDateTimeInputValue(timeSnapshot.simEpochMs),
  );

  const setPopover = (next: PopoverKind) => {
    setOpenPopover(next);
    onMenuOpenChange?.(next !== null);
  };

  const togglePopover = (kind: PopoverKind) => {
    if (kind === 'time') {
      setDateDraft(toLocalDateTimeInputValue(timeSnapshot.simEpochMs));
    }
    const next = openPopover === kind ? null : kind;
    setPopover(next);
  };

  const applyCustomDate = () => {
    const parsed = new Date(dateDraft);
    if (!Number.isNaN(parsed.getTime())) {
      onSetDate(parsed);
    }
  };

  return (
    <div className={`dock-wrapper ui-chrome ${hidden ? 'ui-hidden' : ''}`}>
      {/* Collapsible Popovers */}
      {!hidden && openPopover === 'targets' && (
        <div className="dock-popover glass-panel">
          <div className="popover-title">
            <span>精選觀賞場景</span>
          </div>
          <div className="featured-scene-grid">
            <button
              type="button"
              className="featured-scene-btn"
              onClick={() => {
                onSelectFeaturedScene('earth-sunrise');
                setPopover(null);
              }}
            >
              <Sunrise size={14} />
              <span>地球日出</span>
            </button>
            <button
              type="button"
              className="featured-scene-btn featured-scene-btn-hero"
              onClick={() => {
                onSelectFeaturedScene('earth-aurora-dawn');
                setPopover(null);
              }}
            >
              <Sparkles size={14} />
              <span>極光晨曦</span>
            </button>
            <button
              type="button"
              className="featured-scene-btn"
              onClick={() => {
                onSelectFeaturedScene('earth-aurora');
                setPopover(null);
              }}
            >
              <Wind size={14} />
              <span>地球極光</span>
            </button>
            <button
              type="button"
              className={`featured-scene-btn ${focusBody === null ? 'active' : ''}`}
              onClick={() => {
                onOverview();
                setPopover(null);
              }}
            >
              <Globe size={14} />
              <span>太陽系全景</span>
            </button>
          </div>

          <div className="popover-title" style={{ marginTop: 12 }}>
            <span>星體導覽</span>
          </div>
          <div className="body-grid">
            {BODY_ORDER.map((id) => {
              const meta = BODIES[id];
              return (
                <button
                  key={id}
                  type="button"
                  className={`body-chip ${focusBody === id ? 'selected' : ''}`}
                  onClick={() => {
                    onSelectBody(id);
                    setPopover(null);
                  }}
                >
                  <span
                    className="body-swatch"
                    style={{ backgroundColor: meta.accentColor }}
                  />
                  <span className="body-chip-text">
                    <span className="body-name-main">{meta.nameZh}</span>
                    {meta.aliasZh && (
                      <span className="body-name-alias">{meta.aliasZh}</span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {!hidden && openPopover === 'time' && (
        <div className="dock-popover glass-panel">
          <div className="popover-title">
            <span>天文時間引擎</span>
            <button
              type="button"
              className={`pill-btn ${timeSnapshot.isRealTime ? 'active' : ''}`}
              onClick={onReturnToNow}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
            >
              <RotateCcw size={12} />
              回到現在
            </button>
          </div>

          <div className="time-status-bar">
            <div>
              <div className="time-label-small">現實當地時間</div>
              <div className="time-value-mono">{formatReadableLocal(timeSnapshot.realEpochMs)}</div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div className="time-label-small">
                {timeSnapshot.isRealTime ? '宇宙時間（即時 1×）' : '模擬宇宙時間'}
              </div>
              <div
                className="time-value-mono"
                style={{ color: timeSnapshot.isRealTime ? 'var(--text-primary)' : 'var(--accent-champagne)' }}
              >
                {formatReadableLocal(timeSnapshot.simEpochMs)}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
            <button
              type="button"
              className={`pill-btn ${timeSnapshot.isPaused ? 'active' : ''}`}
              onClick={onTogglePause}
              style={{ flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
            >
              {timeSnapshot.isPaused ? <Play size={13} /> : <Pause size={13} />}
              {timeSnapshot.isPaused ? '繼續模擬' : '暫停模擬'}
            </button>
          </div>

          <div className="speed-grid">
            {TIME_SPEED_PRESETS.map((p) => (
              <button
                key={p.scale}
                type="button"
                className={`pill-btn ${
                  !timeSnapshot.isPaused && timeSnapshot.timeScale === p.scale ? 'active' : ''
                }`}
                onClick={() => onSetTimeScale(p.scale)}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="date-input-row">
            <input
              type="datetime-local"
              className="cosmos-input"
              value={dateDraft}
              onChange={(e) => setDateDraft(e.target.value)}
              aria-label="指定模擬日期與時間"
            />
            <button type="button" className="pill-btn active" onClick={applyCustomDate}>
              前往日期
            </button>
          </div>
        </div>
      )}

      {!hidden && openPopover === 'settings' && (
        <SettingsPanel
          settings={settings}
          stats={stats}
          offlineStatus={offlineStatus}
          onChange={onSettingsChange}
        />
      )}

      {/* Floating Minimal Glass Toolbar */}
      <nav className="dock-bar glass-surface" aria-label="宇宙探索工具列">
        <button
          type="button"
          className={`dock-btn ${openPopover === 'targets' ? 'active' : ''}`}
          onClick={() => togglePopover('targets')}
          title="星體快速選擇"
        >
          <Compass size={15} />
          <span className="btn-label">
            {focusBody ? BODIES[focusBody].nameZh : '太陽系全景'}
          </span>
        </button>

        <button
          type="button"
          className={`dock-btn ${focusBody === null ? 'active' : ''}`}
          onClick={() => {
            onOverview();
            setPopover(null);
          }}
          title="太陽系全景"
        >
          <Globe size={15} />
          <span className="btn-label">全景</span>
        </button>

        <div className="dock-divider" />

        <button
          type="button"
          className={`dock-btn ${openPopover === 'time' || !timeSnapshot.isRealTime ? 'active' : ''}`}
          onClick={() => togglePopover('time')}
          title="天文時間控制"
        >
          {timeSnapshot.isPaused ? <Pause size={15} /> : <Clock size={15} />}
          <span className="btn-label">
            {timeSnapshot.isRealTime
              ? '1× 即時'
              : timeSnapshot.isPaused
                ? '已暫停'
                : `${timeSnapshot.timeScale > 0 ? '+' : ''}${timeSnapshot.timeScale}×`}
          </span>
        </button>

        <button
          type="button"
          className={`dock-btn ${settings.scaleMode === 'astronomical' ? 'active' : ''}`}
          onClick={() =>
            onSettingsChange({
              ...settings,
              scaleMode: settings.scaleMode === 'viewing' ? 'astronomical' : 'viewing',
            })
          }
          title="切換觀賞比例與真實天文比例"
        >
          <Ruler size={15} />
          <span className="btn-label">
            {settings.scaleMode === 'viewing' ? '觀賞比例' : '天文比例'}
          </span>
        </button>

        <div className="dock-divider" />

        <button
          type="button"
          className={`dock-btn dock-btn-icon-only ${settings.showLabels ? 'active' : ''}`}
          onClick={() => onSettingsChange({ ...settings, showLabels: !settings.showLabels })}
          title="切換星體名稱顯示"
        >
          <Tag size={15} />
        </button>

        <button
          type="button"
          className={`dock-btn dock-btn-icon-only ${settings.showOrbits ? 'active' : ''}`}
          onClick={() => onSettingsChange({ ...settings, showOrbits: !settings.showOrbits })}
          title="切換公轉軌道顯示"
        >
          <Orbit size={15} />
        </button>

        <button
          type="button"
          className={`dock-btn ${settings.clock.enabled ? 'active' : ''}`}
          onClick={() =>
            onSettingsChange({
              ...settings,
              clock: { ...settings.clock, enabled: !settings.clock.enabled },
            })
          }
          title="開啟／關閉時間模式"
        >
          <Eye size={15} />
          <span className="btn-label">時鐘</span>
        </button>

        <button
          type="button"
          className="dock-btn"
          onClick={() => {
            setPopover(null);
            onStartRoam();
          }}
          title="立即進入電影式自動漫遊"
        >
          <Sparkles size={15} />
          <span className="btn-label">漫遊</span>
        </button>

        <div className="dock-divider" />

        <button
          type="button"
          className={`dock-btn dock-btn-icon-only ${openPopover === 'settings' ? 'active' : ''}`}
          onClick={() => togglePopover('settings')}
          title="畫質、時鐘、漫遊與音效設定"
        >
          <Settings size={15} />
        </button>

        <button
          type="button"
          className="dock-btn dock-btn-icon-only"
          onClick={onToggleFullscreen}
          title={isFullscreen ? '退出全螢幕' : '進入全螢幕'}
        >
          {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
        </button>
      </nav>
    </div>
  );
};
