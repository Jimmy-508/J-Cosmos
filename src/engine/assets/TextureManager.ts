import * as THREE from 'three';
import type { ResolvedQuality } from '../../types/cosmos';
import { createGalileanMoonTexture, createUranusRingTexture } from './ProceduralTextures';

export type TextureKey =
  | 'earth_day'
  | 'earth_night'
  | 'earth_clouds'
  | 'moon'
  | 'sun'
  | 'mercury'
  | 'venus_surface'
  | 'venus_atmosphere'
  | 'mars'
  | 'jupiter'
  | 'saturn'
  | 'saturn_ring'
  | 'uranus'
  | 'uranus_ring'
  | 'neptune'
  | 'milky_way'
  | 'io'
  | 'europa'
  | 'ganymede'
  | 'callisto';

interface TextureEntry {
  baseUrl?: string;
  ultraUrl?: string;
  srgb: boolean;
  wrapRepeatX?: boolean;
}

export type GalileanMoonKey = 'io' | 'europa' | 'ganymede' | 'callisto';

const GALILEAN_MOON_KEYS: readonly GalileanMoonKey[] = ['io', 'europa', 'ganymede', 'callisto'];

function isGalileanMoonKey(key: TextureKey): key is GalileanMoonKey {
  return key === 'io' || key === 'europa' || key === 'ganymede' || key === 'callisto';
}

const TEX_BASE = `${import.meta.env.BASE_URL}textures/`;

const TEXTURE_MANIFEST: Record<TextureKey, TextureEntry> = {
  earth_day: { baseUrl: `${TEX_BASE}2k_earth_daymap.jpg`, ultraUrl: `${TEX_BASE}8k_earth_daymap.jpg`, srgb: true, wrapRepeatX: true },
  earth_night: { baseUrl: `${TEX_BASE}2k_earth_nightmap.jpg`, ultraUrl: `${TEX_BASE}8k_earth_nightmap.jpg`, srgb: true, wrapRepeatX: true },
  earth_clouds: { baseUrl: `${TEX_BASE}2k_earth_clouds.jpg`, ultraUrl: `${TEX_BASE}8k_earth_clouds.jpg`, srgb: false, wrapRepeatX: true },
  moon: { baseUrl: `${TEX_BASE}2k_moon.jpg`, ultraUrl: `${TEX_BASE}8k_moon.jpg`, srgb: true, wrapRepeatX: true },
  sun: { baseUrl: `${TEX_BASE}2k_sun.jpg`, srgb: true, wrapRepeatX: true },
  mercury: { baseUrl: `${TEX_BASE}2k_mercury.jpg`, srgb: true, wrapRepeatX: true },
  venus_surface: { baseUrl: `${TEX_BASE}2k_venus_surface.jpg`, srgb: true, wrapRepeatX: true },
  venus_atmosphere: { baseUrl: `${TEX_BASE}2k_venus_atmosphere.jpg`, srgb: true, wrapRepeatX: true },
  mars: { baseUrl: `${TEX_BASE}2k_mars.jpg`, srgb: true, wrapRepeatX: true },
  jupiter: { baseUrl: `${TEX_BASE}2k_jupiter.jpg`, srgb: true, wrapRepeatX: true },
  saturn: { baseUrl: `${TEX_BASE}2k_saturn.jpg`, srgb: true, wrapRepeatX: true },
  saturn_ring: { baseUrl: `${TEX_BASE}2k_saturn_ring_alpha.png`, srgb: true, wrapRepeatX: false },
  uranus: { baseUrl: `${TEX_BASE}2k_uranus.jpg`, srgb: true, wrapRepeatX: true },
  uranus_ring: { srgb: true, wrapRepeatX: false },
  neptune: { baseUrl: `${TEX_BASE}2k_neptune.jpg`, srgb: true, wrapRepeatX: true },
  milky_way: { baseUrl: `${TEX_BASE}2k_stars_milky_way.jpg`, ultraUrl: `${TEX_BASE}8k_stars_milky_way.jpg`, srgb: true, wrapRepeatX: true },
  io: { srgb: true, wrapRepeatX: true },
  europa: { srgb: true, wrapRepeatX: true },
  ganymede: { srgb: true, wrapRepeatX: true },
  callisto: { srgb: true, wrapRepeatX: true },
};

/**
 * Lazy-loading, LOD-aware GPU Texture Manager.
 *
 * - Immediately provides a clean 1x1 fallback while 2K base textures stream asynchronously.
 * - Upgrades Earth, Moon, and Milky Way to 8K textures ONLY on demand (when quality is 'ultra'
 *   or 'high' and the user inspects those targets) to keep VRAM footprint disciplined.
 * - Cleanly disposes superseded GPU textures when downgrading quality or unmounting.
 */
export class TextureManager {
  private loader = new THREE.TextureLoader();
  private renderer: THREE.WebGLRenderer;
  private cache = new Map<TextureKey, THREE.Texture>();
  private ultraLoaded = new Set<TextureKey>();
  private loading = new Set<string>();
  private maxAnisotropy = 4;
  private subscribers = new Map<TextureKey, Set<(tex: THREE.Texture) => void>>();
  /** Ultra upgrades that must also be pushed to the GPU the moment they arrive. */
  private prewarmUltraKeys = new Set<TextureKey>();
  /** Galilean moon maps whose real procedural texture has been generated. */
  private proceduralReady = new Set<GalileanMoonKey>();
  /** Galilean moon maps queued for background generation (one per idle slice). */
  private proceduralQueue: GalileanMoonKey[] = [];
  private proceduralHandle: number | null = null;
  private proceduralHandleIsIdle = false;

  constructor(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer;
    this.maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  }

  public setQuality(quality: ResolvedQuality, allowUltra = quality === 'ultra'): void {
    const aniso =
      quality === 'power-saver' ? 1 : quality === 'balanced' ? 3 : this.maxAnisotropy;
    for (const tex of this.cache.values()) {
      // Only upload / refresh texture parameters when anisotropy actually changes!
      // Prevents 200ms GPU stalls from redundant full-texture re-uploads during scene switches.
      if (tex.anisotropy !== aniso) {
        tex.anisotropy = aniso;
        tex.needsUpdate = true;
      }
    }

    // Release heavy 8K textures whenever not in desktop Ultra mode to protect mobile VRAM!
    if (!allowUltra) {
      for (const key of Array.from(this.ultraLoaded)) {
        this.ultraLoaded.delete(key);
        this.loadBase(key);
      }
    }
  }

  /**
   * Returns current texture (or tiny neutral placeholder while loading) and invokes `onReady`
   * whenever the base or upgraded LOD texture finishes loading.
   */
  public acquire(key: TextureKey, onReady: (tex: THREE.Texture) => void): THREE.Texture {
    let subs = this.subscribers.get(key);
    if (!subs) {
      subs = new Set();
      this.subscribers.set(key, subs);
    }
    subs.add(onReady);

    const existing = this.cache.get(key);
    if (existing) {
      return existing;
    }

    // Galilean moon maps are DEFERRED: generating them costs ~half of the entire
    // entry CPU budget, so acquire() hands out the same placeholder used for
    // streaming file textures and the real procedural map is generated in the
    // background (see prepareGalileanMoons) and swapped in via the subscriber
    // callback — identical lifecycle to an async file texture.
    if (isGalileanMoonKey(key)) {
      const placeholder = this.makePlaceholder();
      this.cache.set(key, placeholder);
      return placeholder;
    }
    if (key === 'uranus_ring') {
      const tex = createUranusRingTexture();
      this.cache.set(key, tex);
      return tex;
    }

    // Placeholder 2x2 dark texture until async load finishes
    const placeholder = this.makePlaceholder();
    this.cache.set(key, placeholder);
    this.loadBase(key);
    return placeholder;
  }

  private makePlaceholder(): THREE.DataTexture {
    const placeholder = new THREE.DataTexture(
      new Uint8Array([18, 22, 30, 255, 18, 22, 30, 255, 18, 22, 30, 255, 18, 22, 30, 255]),
      2,
      2,
    );
    placeholder.needsUpdate = true;
    return placeholder;
  }

  /**
   * Schedules background generation of the Galilean moon maps (one texture per
   * idle slice) so the heavy per-pixel procedural work never lands on the
   * entry path nor on the frame where Jupiter first fills the screen.
   * Called from SolarSystem.applyQuality whenever Jupiter or one of its moons
   * is the current — or pre-warmed upcoming — focus.
   */
  public prepareGalileanMoons(): void {
    for (const key of GALILEAN_MOON_KEYS) {
      if (this.proceduralReady.has(key) || this.proceduralQueue.includes(key)) continue;
      // Only generate moons whose placeholder is actually in use.
      if (!this.cache.has(key)) continue;
      this.proceduralQueue.push(key);
    }
    this.pumpProceduralQueue();
  }

  private pumpProceduralQueue(): void {
    if (this.proceduralHandle !== null) return;
    const key = this.proceduralQueue.shift();
    if (!key) return;

    const run = () => {
      this.proceduralHandle = null;
      const tex = createGalileanMoonTexture(key, 512, 256);
      tex.anisotropy = this.maxAnisotropy;
      const prev = this.cache.get(key);
      this.cache.set(key, tex);
      this.proceduralReady.add(key);
      this.notify(key, tex);
      if (prev && prev !== tex) {
        prev.dispose();
      }
      this.pumpProceduralQueue();
    };

    const ric = (
      window as unknown as {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      }
    ).requestIdleCallback;
    if (typeof ric === 'function') {
      this.proceduralHandleIsIdle = true;
      this.proceduralHandle = ric(run, { timeout: 1500 });
    } else {
      this.proceduralHandleIsIdle = false;
      this.proceduralHandle = window.setTimeout(run, 60);
    }
  }

  /**
   * Requests an on-demand 8K LOD upgrade for high-priority hero targets (STRICTLY Desktop Ultra only!).
   */
  public requestUltraUpgrade(key: TextureKey, quality: ResolvedQuality, allowUltra = quality === 'ultra'): void {
    if (!allowUltra || quality !== 'ultra') {
      return;
    }
    const entry = TEXTURE_MANIFEST[key];
    if (!entry?.ultraUrl || this.ultraLoaded.has(key)) return;
    const tag = `${key}:ultra`;
    if (this.loading.has(tag)) return;

    this.loading.add(tag);
    this.loader.load(
      entry.ultraUrl,
      (tex) => {
        this.loading.delete(tag);
        this.configureTexture(tex, entry);
        const prev = this.cache.get(key);
        this.cache.set(key, tex);
        this.ultraLoaded.add(key);
        this.notify(key, tex);
        if (prev && prev !== tex) {
          prev.dispose();
        }
        // Pre-heated targets are pushed to the GPU immediately: a texture that
        // is only downloaded still pays its decode + upload + mipmap cost on
        // the first frame that binds it (e.g. the Moon entering the frustum
        // mid-shot) — initTexture moves that cost to arrival time.
        if (this.prewarmUltraKeys.delete(key)) {
          try {
            this.renderer.initTexture(tex);
          } catch {
            // Upload will simply happen on first bind instead.
          }
        }
      },
      undefined,
      () => {
        this.loading.delete(tag);
      },
    );
  }

  /**
   * Like requestUltraUpgrade, but the texture is also uploaded to the GPU
   * (decode + texStorage + mipmaps) as soon as it arrives, instead of waiting
   * for the first frame that happens to bind it.
   */
  public prewarmUltraUpgrade(
    key: TextureKey,
    quality: ResolvedQuality,
    allowUltra = quality === 'ultra',
  ): void {
    if (!allowUltra || quality !== 'ultra') return;
    const entry = TEXTURE_MANIFEST[key];
    if (!entry?.ultraUrl || this.ultraLoaded.has(key)) return;
    this.prewarmUltraKeys.add(key);
    this.requestUltraUpgrade(key, quality, allowUltra);
  }

  private loadBase(key: TextureKey): void {
    const entry = TEXTURE_MANIFEST[key];
    if (!entry?.baseUrl) return;
    const tag = `${key}:base`;
    if (this.loading.has(tag)) return;

    this.loading.add(tag);
    this.loader.load(
      entry.baseUrl,
      (tex) => {
        this.loading.delete(tag);
        // Do not overwrite if an ultra texture already beat base
        if (this.ultraLoaded.has(key)) {
          tex.dispose();
          return;
        }
        this.configureTexture(tex, entry);
        const prev = this.cache.get(key);
        this.cache.set(key, tex);
        this.notify(key, tex);
        if (prev && prev !== tex) {
          prev.dispose();
        }
      },
      undefined,
      () => {
        this.loading.delete(tag);
      },
    );
  }

  private configureTexture(tex: THREE.Texture, entry: TextureEntry): void {
    tex.colorSpace = entry.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = entry.wrapRepeatX ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = this.maxAnisotropy;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
  }

  private notify(key: TextureKey, tex: THREE.Texture): void {
    const subs = this.subscribers.get(key);
    if (!subs) return;
    for (const cb of subs) {
      cb(tex);
    }
  }

  public dispose(): void {
    if (this.proceduralHandle !== null) {
      if (this.proceduralHandleIsIdle) {
        const cic = (
          window as unknown as { cancelIdleCallback?: (h: number) => void }
        ).cancelIdleCallback;
        if (typeof cic === 'function') cic(this.proceduralHandle);
      } else {
        window.clearTimeout(this.proceduralHandle);
      }
      this.proceduralHandle = null;
    }
    this.proceduralQueue = [];
    for (const tex of this.cache.values()) {
      tex.dispose();
    }
    this.cache.clear();
    this.ultraLoaded.clear();
    this.subscribers.clear();
  }
}
