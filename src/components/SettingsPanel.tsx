import React from 'react';
import type {
  AppSettings,
  ClockColorPreset,
  ClockPosition,
  FpsLimit,
  QualityTier,
  RuntimeStats,
} from '../types/cosmos';

interface SettingsPanelProps {
  settings: AppSettings;
  stats: RuntimeStats;
  onChange: (next: AppSettings) => void;
}

const QUALITY_LABELS: Array<{ id: QualityTier; label: string }> = [
  { id: 'low', label: '低' },
  { id: 'medium', label: '中' },
  { id: 'high', label: '高' },
  { id: 'ultra', label: '極致' },
  { id: 'auto', label: '自動' },
];

const CLOCK_POSITIONS: Array<{ id: ClockPosition; label: string }> = [
  { id: 'top-left', label: '左上' },
  { id: 'top-center', label: '上方置中' },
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

export const SettingsPanel: React.FC<SettingsPanelProps> = ({ settings, stats, onChange }) => {
  const update = (patch: Partial<AppSettings>) => onChange({ ...settings, ...patch });
  const updateClock = (patch: Partial<AppSettings['clock']>) =>
    onChange({ ...settings, clock: { ...settings.clock, ...patch } });
  const updateRoam = (patch: Partial<AppSettings['autoRoam']>) =>
    onChange({ ...settings, autoRoam: { ...settings.autoRoam, ...patch } });
  const updateAudio = (patch: Partial<AppSettings['audio']>) =>
    onChange({ ...settings, audio: { ...settings.audio, ...patch } });

  return (
    <div className="dock-popover glass-panel" style={{ minWidth: 356 }}>
      <div className="popover-title">
        <span>系統與視覺設定</span>
        <span style={{ fontSize: 10.5, opacity: 0.72 }}>
          即時 {stats.fps} FPS · 畫質 {stats.resolvedQuality.toUpperCase()}
        </span>
      </div>

      {/* 1. Performance & Quality */}
      <div className="settings-section">
        <div className="settings-section-title">渲染畫質與效能</div>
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
            {([60, 30] as FpsLimit[]).map((fps) => (
              <button
                key={fps}
                type="button"
                className={settings.fpsLimit === fps ? 'active' : ''}
                onClick={() => update({ fpsLimit: fps })}
              >
                {fps} FPS
              </button>
            ))}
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
              24 小時制
            </button>
            <button
              type="button"
              className={!settings.clock.format24h ? 'active' : ''}
              onClick={() => updateClock({ format24h: false })}
            >
              12 小時制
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
          <span>防烙印微幅位移 (OLED)</span>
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

      {/* 5. Ephemeris & Credits */}
      <div className="settings-section">
        <div className="settings-section-title">天文引擎與材質授權說明</div>
        <p style={{ fontSize: 11, lineHeight: 1.55, color: 'var(--text-muted)' }}>
          天文運算採 <strong style={{ color: 'var(--text-secondary)' }}>astronomy-engine</strong>（VSOP87 行星理論、ELP/MPP02 月球理論、IAU 2006/2000A 地球自轉 GAST、Meeus 伽利略衛星理論）及 IAU 2018 軸向自轉元素；適用期間約西元 1900–2100 年（精度 ±1 角分內）。雲層與極光為藝術化即時物理模擬。星體材質來源：Solar System Scope (INOVE, CC BY 4.0) 源自 NASA 公開觀測資料。
        </p>
      </div>
    </div>
  );
};
