import React from 'react';
import type {
  AppSettings,
  ClockColorPreset,
  ClockPosition,
  FpsLimit,
  OfflineStatusState,
  QualityTier,
  RuntimeStats,
} from '../types/cosmos';

interface SettingsPanelProps {
  settings: AppSettings;
  stats: RuntimeStats;
  offlineStatus: OfflineStatusState;
  onChange: (next: AppSettings) => void;
}

const QUALITY_LABELS: Array<{ id: QualityTier; label: string }> = [
  { id: 'auto', label: '自動' },
  { id: 'ultra', label: '極致' },
  { id: 'balanced', label: '平衡' },
  { id: 'power-saver', label: '省電' },
];

const RESOLVED_QUALITY_ZH: Record<string, string> = {
  ultra: '極致',
  balanced: '平衡',
  'power-saver': '省電',
};

const CLOCK_POSITIONS: Array<{ id: ClockPosition; label: string }> = [
  { id: 'top-left', label: '左上' },
  { id: 'top-center', label: '置中' },
  { id: 'top-right', label: '右上' },
  { id: 'center', label: '中央' },
  { id: 'bottom-left', label: '左下' },
];

const CLOCK_COLORS: Array<{ id: ClockColorPreset; label: string }> = [
  { id: 'champagne', label: '香檳金' },
  { id: 'warm-white', label: '暖白' },
  { id: 'silver-mist', label: '銀霧' },
  { id: 'aurora-ice', label: '極光青' },
];

export const SettingsPanel: React.FC<SettingsPanelProps> = ({
  settings,
  stats,
  offlineStatus,
  onChange,
}) => {
  const update = (patch: Partial<AppSettings>) => onChange({ ...settings, ...patch });
  const updateClock = (patch: Partial<AppSettings['clock']>) =>
    onChange({ ...settings, clock: { ...settings.clock, ...patch } });
  const updateRoam = (patch: Partial<AppSettings['autoRoam']>) =>
    onChange({ ...settings, autoRoam: { ...settings.autoRoam, ...patch } });
  const updateAudio = (patch: Partial<AppSettings['audio']>) =>
    onChange({ ...settings, audio: { ...settings.audio, ...patch } });

  return (
    <div className="dock-popover glass-panel settings-popover">
      <div className="popover-title">
        <span>系統與視覺設定</span>
        <span style={{ fontSize: 10.5, opacity: 0.72 }}>
          即時 {stats.fps} FPS · {RESOLVED_QUALITY_ZH[stats.resolvedQuality] ?? stats.resolvedQuality}
          {stats.resolutionScale && stats.resolutionScale < 0.99
            ? ` · ${Math.round(stats.resolutionScale * 100)}%`
            : ''}
        </span>
      </div>

      {/* 1. Performance & Quality */}
      <div className="settings-section">
        <div className="settings-section-title">渲染畫質與天象特效</div>
        <div className="settings-row">
          <span>畫質等級</span>
          <div className="segmented">
            {QUALITY_LABELS.map((q) => (
              <button
                key={q.id}
                type="button"
                className={settings.quality === q.id ? 'active' : ''}
                onClick={() => update({ quality: q.id })}
              >
                {q.label}
              </button>
            ))}
          </div>
        </div>
        <div className="settings-row">
          <span>幀率目標</span>
          <div className="segmented">
            {(['auto', 30, 60] as FpsLimit[]).map((fps) => (
              <button
                key={String(fps)}
                type="button"
                className={settings.fpsLimit === fps ? 'active' : ''}
                onClick={() => update({ fpsLimit: fps })}
              >
                {fps === 'auto' ? '自動' : `${fps} FPS`}
              </button>
            ))}
          </div>
        </div>
        <div className="settings-row">
          <span>效能診斷面板</span>
          <div className="segmented">
            <button
              type="button"
              className={settings.showPerfOverlay ? 'active' : ''}
              onClick={() => update({ showPerfOverlay: true })}
            >
              顯示
            </button>
            <button
              type="button"
              className={!settings.showPerfOverlay ? 'active' : ''}
              onClick={() => update({ showPerfOverlay: false })}
            >
              隱藏
            </button>
          </div>
        </div>
        <div className="settings-row">
          <span>隨機流星效果</span>
          <div className="segmented">
            <button
              type="button"
              className={settings.showMeteors ? 'active' : ''}
              onClick={() => update({ showMeteors: true })}
            >
              開啟
            </button>
            <button
              type="button"
              className={!settings.showMeteors ? 'active' : ''}
              onClick={() => update({ showMeteors: false })}
            >
              關閉
            </button>
          </div>
        </div>
        <div className="settings-row">
          <span>節慶煙火</span>
          <div className="segmented">
            <button
              type="button"
              className={settings.showFireworks ? 'active' : ''}
              onClick={() => update({ showFireworks: true })}
            >
              開啟
            </button>
            <button
              type="button"
              className={!settings.showFireworks ? 'active' : ''}
              onClick={() => update({ showFireworks: false })}
            >
              關閉
            </button>
          </div>
        </div>
      </div>

      {/* 2. Idle Auto-Roam */}
      <div className="settings-section">
        <div className="settings-section-title">閒置自動漫遊（螢保模式）</div>
        <div className="settings-row">
          <span>自動進入漫遊</span>
          <div className="segmented">
            <button
              type="button"
              className={settings.autoRoam.enabled ? 'active' : ''}
              onClick={() => updateRoam({ enabled: true })}
            >
              開啟
            </button>
            <button
              type="button"
              className={!settings.autoRoam.enabled ? 'active' : ''}
              onClick={() => updateRoam({ enabled: false })}
            >
              關閉
            </button>
          </div>
        </div>
        <div className="settings-row">
          <span>閒置觸發秒數（{settings.autoRoam.idleSeconds} 秒）</span>
          <input
            className="cosmos-range"
            type="range"
            min={5}
            max={60}
            step={1}
            value={settings.autoRoam.idleSeconds}
            onChange={(e) => updateRoam({ idleSeconds: Number(e.target.value) })}
          />
        </div>
      </div>

      {/* 3. Luxury Timepiece Mode */}
      <div className="settings-section">
        <div className="settings-section-title">時間模式（精品時鐘）</div>
        <div className="settings-row">
          <span>顯示時鐘</span>
          <div className="segmented">
            <button
              type="button"
              className={settings.clock.enabled ? 'active' : ''}
              onClick={() => updateClock({ enabled: true })}
            >
              開啟
            </button>
            <button
              type="button"
              className={!settings.clock.enabled ? 'active' : ''}
              onClick={() => updateClock({ enabled: false })}
            >
              關閉
            </button>
          </div>
        </div>

        <div className="settings-row">
          <span>時間格式</span>
          <div className="segmented">
            <button
              type="button"
              className={settings.clock.format24h ? 'active' : ''}
              onClick={() => updateClock({ format24h: true })}
            >
              24H
            </button>
            <button
              type="button"
              className={!settings.clock.format24h ? 'active' : ''}
              onClick={() => updateClock({ format24h: false })}
            >
              12H
            </button>
          </div>
        </div>

        <div className="settings-row">
          <span>顯示秒數</span>
          <div className="segmented">
            <button
              type="button"
              className={settings.clock.showSeconds ? 'active' : ''}
              onClick={() => updateClock({ showSeconds: true })}
            >
              顯示
            </button>
            <button
              type="button"
              className={!settings.clock.showSeconds ? 'active' : ''}
              onClick={() => updateClock({ showSeconds: false })}
            >
              隱藏
            </button>
          </div>
        </div>

        <div className="settings-row">
          <span>位置</span>
          <div className="segmented">
            {CLOCK_POSITIONS.map((p) => (
              <button
                key={p.id}
                type="button"
                className={settings.clock.position === p.id ? 'active' : ''}
                onClick={() => updateClock({ position: p.id })}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="settings-row">
          <span>大小</span>
          <div className="segmented">
            {(['sm', 'md', 'lg', 'xl'] as const).map((sz) => (
              <button
                key={sz}
                type="button"
                className={settings.clock.size === sz ? 'active' : ''}
                onClick={() => updateClock({ size: sz })}
              >
                {sz.toUpperCase()}
              </button>
            ))}
          </div>
        </div>

        <div className="settings-row">
          <span>色調</span>
          <div className="segmented">
            {CLOCK_COLORS.map((c) => (
              <button
                key={c.id}
                type="button"
                className={settings.clock.colorPreset === c.id ? 'active' : ''}
                onClick={() => updateClock({ colorPreset: c.id })}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>

        <div className="settings-row">
          <span>透明度（{Math.round(settings.clock.opacity * 100)}%）</span>
          <input
            className="cosmos-range"
            type="range"
            min={0.35}
            max={1}
            step={0.05}
            value={settings.clock.opacity}
            onChange={(e) => updateClock({ opacity: Number(e.target.value) })}
          />
        </div>

        <div className="settings-row">
          <span>防螢幕烙印模式（每 90 秒微幅位移）</span>
          <div className="segmented">
            <button
              type="button"
              className={settings.clock.antiBurnIn ? 'active' : ''}
              onClick={() => updateClock({ antiBurnIn: true })}
            >
              開啟
            </button>
            <button
              type="button"
              className={!settings.clock.antiBurnIn ? 'active' : ''}
              onClick={() => updateClock({ antiBurnIn: false })}
            >
              關閉
            </button>
          </div>
        </div>
      </div>

      {/* 4. Ambient Audio (OFF by default) */}
      <div className="settings-section">
        <div className="settings-section-title">宇宙環境音（預設靜音）</div>
        <div className="settings-row">
          <span>深空氛圍音效</span>
          <div className="segmented">
            <button
              type="button"
              className={settings.audio.enabled ? 'active' : ''}
              onClick={() => updateAudio({ enabled: true })}
            >
              開啟
            </button>
            <button
              type="button"
              className={!settings.audio.enabled ? 'active' : ''}
              onClick={() => updateAudio({ enabled: false })}
            >
              靜音
            </button>
          </div>
        </div>
        {settings.audio.enabled && (
          <div className="settings-row">
            <span>音量（{Math.round(settings.audio.volume * 100)}%）</span>
            <input
              className="cosmos-range"
              type="range"
              min={0.05}
              max={1}
              step={0.05}
              value={settings.audio.volume}
              onChange={(e) => updateAudio({ volume: Number(e.target.value) })}
            />
          </div>
        )}
      </div>

      {/* 5. Offline PWA Status & Ephemeris Attribution */}
      <div className="settings-section">
        <div className="settings-section-title">離線運作狀態 (PWA)</div>
        <div className="settings-row">
          <span>快取狀態</span>
          <span
            style={{
              fontSize: 11.5,
              color:
                offlineStatus.phase === 'ready' || offlineStatus.phase === 'offline'
                  ? '#9ee6c2'
                  : 'var(--accent-champagne)',
            }}
          >
            {offlineStatus.phase === 'downloading'
              ? `下載中 ${offlineStatus.percent}% (${offlineStatus.loaded}/${offlineStatus.total})`
              : offlineStatus.phase === 'offline'
                ? '目前為離線模式（正常運作）'
                : offlineStatus.phase === 'ready'
                  ? '已可離線使用'
                  : offlineStatus.phase === 'unsupported'
                    ? '此瀏覽器不支援 Service Worker'
                    : '檢查離線快取中…'}
          </span>
        </div>
        {offlineStatus.cacheVersion && (
          <div className="settings-row">
            <span>快取版本</span>
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              {offlineStatus.cacheVersion}
            </span>
          </div>
        )}
      </div>

      {/* 6. Ephemeris & Credits */}
      <div className="settings-section">
        <div className="settings-section-title">J-Cosmos V2.0 — 關於與天文引擎授權</div>
        <p style={{ fontSize: 11, lineHeight: 1.55, color: 'var(--text-muted)' }}>
          <strong style={{ color: 'var(--accent-champagne)' }}>© Designed by Jimmy Lin</strong>
          <br />
          天文運算採 <strong style={{ color: 'var(--text-secondary)' }}>astronomy-engine</strong>（VSOP87 行星理論、ELP/MPP02 月球理論、IAU 2006/2000A 地球自轉 GAST、Meeus 伽利略衛星理論）及 IAU 2018 軸向自轉元素（適用 1900–2100 年，精度 ±1 角分內）。支援完整離線 PWA 與自託管 OFL 1.1 字型。
          <br />
          <span style={{ color: 'rgba(218, 226, 240, 0.78)' }}>
            藝術模擬說明：南北極光、大氣雲層流動與偶發流星均為程序化藝術物理近似模擬，非即時太空氣象或氣象衛星資料。
          </span>
          <br />
          材質來源：Solar System Scope (INOVE, CC BY 4.0)。
        </p>
      </div>
    </div>
  );
};
