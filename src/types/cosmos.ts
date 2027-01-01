export type BodyId =
  | 'sun'
  | 'mercury'
  | 'venus'
  | 'earth'
  | 'moon'
  | 'mars'
  | 'jupiter'
  | 'io'
  | 'europa'
  | 'ganymede'
  | 'callisto'
  | 'saturn'
  | 'uranus'
  | 'neptune';

export type ScaleMode = 'viewing' | 'astronomical';

export type QualityTier = 'auto' | 'ultra' | 'balanced' | 'power-saver';
export type ResolvedQuality = 'power-saver' | 'balanced' | 'ultra';

export type FpsLimit = 'auto' | 30 | 60;

export type ClockPosition =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'center'
  | 'bottom-left';

export type ClockColorPreset = 'champagne' | 'warm-white' | 'silver-mist' | 'aurora-ice';

export interface ClockSettings {
  enabled: boolean;
  format24h: boolean;
  showSeconds: boolean;
  position: ClockPosition;
  size: 'sm' | 'md' | 'lg' | 'xl';
  colorPreset: ClockColorPreset;
  opacity: number; // 0.35 - 1.0
  antiBurnIn: boolean;
}

export interface AudioSettings {
  enabled: boolean;
  volume: number; // 0 - 1
}

export interface AutoRoamSettings {
  enabled: boolean;
  idleSeconds: number; // default 10
}

export interface AppSettings {
  scaleMode: ScaleMode;
  quality: QualityTier;
  fpsLimit: FpsLimit;
  showLabels: boolean;
  showOrbits: boolean;
  showMeteors: boolean;
  showFireworks: boolean;
  showPerfOverlay: boolean;
  clock: ClockSettings;
  audio: AudioSettings;
  autoRoam: AutoRoamSettings;
}

export interface TimeSnapshot {
  /** Current simulated universe time in UTC epoch ms */
  simEpochMs: number;
  /** Current system wall-clock time in UTC epoch ms */
  realEpochMs: number;
  /** Time speed multiplier (1 = real-time, 0 = paused when paused flag set) */
  timeScale: number;
  isPaused: boolean;
  /** True only when running at 1x and synced to real wall-clock time */
  isRealTime: boolean;
}

export type FeaturedSceneId = 'earth-sunrise' | 'earth-aurora-dawn' | 'earth-aurora';

export interface OfflineStatusState {
  phase: 'checking' | 'downloading' | 'ready' | 'offline' | 'unsupported';
  loaded: number;
  total: number;
  percent: number;
  cacheVersion?: string;
  isNavigatorOffline: boolean;
}

export interface BodyMetadata {
  id: BodyId;
  nameZh: string;
  /** Optional bracketed alias displayed as an unbreakable secondary text block, e.g. '（歐羅巴）' */
  aliasZh?: string;
  nameEn: string;
  category: 'star' | 'planet' | 'moon';
  parentId?: BodyId;
  /** Physical equatorial radius in km */
  radiusKm: number;
  /** Mean orbital radius in AU (for planets) or km (for moons) */
  orbitRadiusDesc: string;
  /** Sidereal orbital period in Earth days */
  orbitalPeriodDays: number;
  /** Sidereal rotation period in hours (negative = retrograde) */
  rotationPeriodHours: number;
  /** Axial obliquity in degrees */
  obliquityDeg: number;
  /** Viewing-scale radius in Three.js world units */
  viewingRadius: number;
  /** Viewing-scale orbital distance in world units (from parent) */
  viewingOrbitDistance: number;
  /** Accent color for subtle UI highlights & orbit line */
  accentColor: string;
  descriptionZh: string;
}

export interface BodyTelemetry {
  id: BodyId;
  distanceFromSunAU: number;
  distanceFromEarthAU: number;
  distanceFromEarthKm: number;
  eclipticLonDeg: number;
  eclipticLatDeg: number;
  /** Optional Moon phase angle (0=New, 180=Full) & illuminated fraction 0..1 */
  phaseAngleDeg?: number;
  illuminationFraction?: number;
  /** Subsolar lat/lon in degrees (computed for Earth) */
  subsolarLatDeg?: number;
  subsolarLonDeg?: number;
}

export type CameraMode = 'free' | 'transition' | 'roam';

export interface RoamSceneInfo {
  id: string;
  titleZh: string;
  subtitleZh: string;
  focusBody: BodyId | 'solar-system' | 'deep-space';
}

export interface ProjectedLabel {
  id: BodyId;
  nameZh: string;
  nameEn: string;
  x: number;
  y: number;
  visible: boolean;
  isSelected: boolean;
  category: 'star' | 'planet' | 'moon';
}

export interface RuntimeStats {
  fps: number;
  avgFrameMs?: number;
  p95FrameMs?: number;
  onePctLowFps?: number;
  frameJitterMs?: number;
  resolutionScale?: number;
  effectivePixelRatio?: number;
  effectiveFpsTarget?: 30 | 60;
  drawCalls?: number;
  triangles?: number;
  memoryGeometries?: number;
  memoryTextures?: number;
  gpuRenderer?: string | null;
  jsHeapUsedMB?: number | null;
  jsHeapLimitMB?: number | null;
  resolvedQuality: ResolvedQuality;
  cameraMode: CameraMode;
  activeRoamScene: RoamSceneInfo | null;
  clockBackdropLuminance: number; // 0..1 sampled behind clock
}
