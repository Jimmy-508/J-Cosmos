import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { BODIES, BODY_ORDER } from '../data/bodies';
import type { BodyId } from '../types/cosmos';
import { TextureManager } from './assets/TextureManager';
import {
  computeBlendedEphemerisFrame,
  type EphemerisFrame,
  type Vec3D,
} from './astronomy/Ephemeris';
import { CinematicDirector } from './camera/CinematicDirector';
import { AdaptiveQualityManager } from './perf/AdaptiveQualityManager';
import { SolarLensFlare } from './scene/SolarLensFlare';
import { SolarSystem } from './scene/SolarSystem';
import { TimeEngine } from './time/TimeEngine';

/**
 * J-Cosmos Pure Windows Screen Saver Engine (Shared Core, Zero Interactive Overhead):
 * - Reuses the EXACT same TimeEngine, VSOP87/ELP2000 Ephemeris, SolarSystem shaders,
 *   SolarLensFlare, CinematicDirector, and AdaptiveQualityManager as Web & Desktop editions.
 * - Immediately starts in Auto-Roam on frame 0 (ZERO 10-second wait!).
 * - Strictly skips IdleDetector, Raycaster, OrbitLines, AmbientAudio, ProjectedLabels,
 *   and all mouse/touch exploration controllers to minimize CPU/GPU/RAM footprint.
 * - Fixed Screensaver Policy:
 *   * Real-time 1x astronomy (resyncs cleanly on Windows sleep/wake)
 *   * Quality: 'ultra' (NEVER silently downgraded to power-saver!)
 *   * FPS: 'auto' (adapts smoothly between 60 FPS and rock-steady 30 FPS by actual load!)
 *   * Orbits: OFF, Labels: OFF, Audio: OFF, Meteors: ON
 */
export interface EmbedOptions {
  level: number;
  auroraHex: string | null;
  onScene?: (title: string, settled: boolean) => void;
}
const LEVEL_SHOTS: Record<number,string[]> = {
  1:['earth-night-cities'],
  2:['earth-night-cities','earth-orbital-sunrise'],
  3:['earth-night-cities','earth-orbital-sunrise','earth-orbital-sunset','earth-limb-glide','earth-closeup-pullback'],
  4:['earth-night-cities','earth-orbital-sunrise','earth-orbital-sunset','earth-limb-glide','earth-closeup-pullback','earth-aurora-dawn','earth-polar-aurora'],
  5:['earth-night-cities','earth-orbital-sunrise','earth-orbital-sunset','earth-limb-glide','earth-closeup-pullback','earth-aurora-dawn','earth-polar-aurora','moon-earthrise'],
  6:['earth-night-cities','earth-orbital-sunrise','earth-orbital-sunset','earth-limb-glide','earth-closeup-pullback','earth-aurora-dawn','earth-polar-aurora','moon-earthrise','saturn-backlit-rings','saturn-ring-skim','jupiter-from-moon','mars-twilight-horizon','mercury-venus-crescent','ice-giants-solitude'],
};
const EMBED_LABELS: Record<string,string> = {
  'earth-orbital-sunrise':'・日出','earth-orbital-sunset':'・暮光','earth-aurora-dawn':'・極光','earth-polar-aurora':'・極光',
  'earth-limb-glide':'・地球','earth-night-cities':'・地球','earth-closeup-pullback':'・地球',
  'moon-earthrise':'・月球','saturn-backlit-rings':'・土星','saturn-ring-skim':'・土星',
  'jupiter-from-moon':'・木星','mars-twilight-horizon':'・火星','mercury-venus-crescent':'・金星',
  'ice-giants-solitude':'・海王星','sun-coronal-majesty':'・太陽','solar-cosmos-vista':'・太陽系',
};
export class ScreenSaverEngine {
  private readonly timeEngine = new TimeEngine();
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly textures: TextureManager;
  private readonly solarSystem: SolarSystem;
  private readonly lensFlare: SolarLensFlare;
  private readonly director = new CinematicDirector();
  private readonly qualityManager: AdaptiveQualityManager;

  private useComposer = true;
  private isContextLost = false;
  private isDocumentHidden = false;
  private disposed = false;
  private rafId: number | null = null;

  private startPerfMs = performance.now();
  private lastFramePerfMs = performance.now();
  private lastRenderPerfMs = 0;
  private lastEphemerisPerfMs = -1000;
  private lastEphemerisSimMs = 0;
  private lastSimEpochMsForInterp = 0;
  private lastLumEmitMs = 0;
  private lastPrewarmedBody: BodyId | null = null;

  private smoothedDt = 1 / 60;
  private fastSunVis = 0;
  private irisAdaptedVis = 0;
  private smoothedClockLum = 0;
  private baseBloomStrength = 0.36;

  private currentFov = 42;
  private currentUp: Vec3D = { x: 0, y: 1, z: 0 };
  private latestFrame: EphemerisFrame;

  private readonly simDate = new Date();
  private readonly projVec = new THREE.Vector3();
  private readonly _rotAxis = new THREE.Vector3();
  private readonly _rotDeltaQ = new THREE.Quaternion();

  private embedOpts: EmbedOptions | null = null;
  private paused = false;
  private interactive = false;
  private zoom = 1; private zoomGoal = 1; private panX = 0; private panY = 0;
  private orbitYaw = 0; private orbitPitch = 0;
  private yawVel = 0; private pitchVel = 0; private panVelX = 0; private panVelY = 0;
  private gesturing = false;
  private flyback: { t0:number; dur:number; zoom:number; panX:number; panY:number; yaw:number; pitch:number; intensity:number } | null = null;
  private flightFovBoost = 0; private flybackArc = 0;
  private roamHoldUntil = 0; private roamBlend = 1;
  // 手動全景/行星模式（Lv7+ 捏小切全景、全景點行星飛過去）
  private manualMode: 'roam'|'vista'|'body' = 'roam';
  private manualBody: BodyId | null = null;
  private prevBody: BodyId | null = null;
  private vistaAngle = 0.55;
  private flight: { t0:number; dur:number; fromCam:THREE.Vector3; fromTarget:THREE.Vector3; toMode:'vista'|'body'|'roam'; toBody:BodyId|null } | null = null;
  private lastAbsCam = new THREE.Vector3(); private lastAbsTarget = new THREE.Vector3();
  private level(){ return this.embedOpts ? Math.max(1,Math.min(10,this.embedOpts.level)) : 0; }
  private bodyUnlocked(id:BodyId){ const lv=this.level(); if(id==='earth')return lv>=1; if(id==='moon')return lv>=5; if(id==='sun')return lv>=7; return lv>=6; }
  private flyTo(toMode:'vista'|'body'|'roam', toBody:BodyId|null){
    this.yawVel=0;this.pitchVel=0;this.panVelX=0;this.panVelY=0;this.gesturing=false;this.flyback=null;
    this.flight={ t0:performance.now(), dur:0, fromCam:this.lastAbsCam.clone(), fromTarget:this.lastAbsTarget.clone(), toMode, toBody };
    this.holdRoam();
  }
  private manualPose(aspect:number, dt:number, canonical=false): { cam:THREE.Vector3; target:THREE.Vector3 } {
    const f=this.latestFrame;
    if(this.manualMode==='vista' || (this.flight&&this.flight.toMode==='vista')){
      if(!this.flight) this.vistaAngle += dt*0.012;
      const sun=f.sun.worldPos;
      const radius=(aspect<0.85?163:118)/(canonical?1:Math.max(0.2,this.zoom));
      const ang=this.vistaAngle+(canonical?0:this.orbitYaw);
      const elev=Math.max(-0.2,Math.min(1.2,0.26+(canonical?0:this.orbitPitch)));
      return { cam:new THREE.Vector3(sun.x+Math.cos(ang)*Math.cos(elev)*radius, sun.y+Math.sin(elev)*radius, sun.z+Math.sin(ang)*Math.cos(elev)*radius),
               target:new THREE.Vector3(sun.x,sun.y,sun.z) };
    }
    const id=(this.flight&&this.flight.toMode==='body'?this.flight.toBody:this.manualBody) ?? 'earth';
    const b=f[id]; const sun=f.sun.worldPos;
    const dir=new THREE.Vector3(b.worldPos.x-sun.x,0,b.worldPos.z-sun.z);
    if(dir.lengthSq()<1e-6) dir.set(1,0,0); dir.normalize();
    const baseAng=Math.atan2(dir.z,dir.x)+(canonical?0:this.orbitYaw);
    const dist=b.worldRadius*(id==='saturn'?7:id==='sun'?4.5:4.6)/(canonical?1:Math.max(0.2,this.zoom));
    const elev=Math.max(-1.2,Math.min(1.2,0.32+(canonical?0:this.orbitPitch)));
    return { cam:new THREE.Vector3(b.worldPos.x+Math.cos(baseAng)*Math.cos(elev)*dist, b.worldPos.y+Math.sin(elev)*dist, b.worldPos.z+Math.sin(baseAng)*Math.cos(elev)*dist),
             target:new THREE.Vector3(b.worldPos.x,b.worldPos.y,b.worldPos.z) };
  }
  private holdRoam(){ this.roamHoldUntil = performance.now() + 8000; }
  public setPaused(v:boolean){this.paused=v;}
  public setInteractive(v:boolean){this.interactive=v; this.renderer.domElement.style.touchAction = v ? 'none' : 'pan-y'; if(!v)this.resetView(); this.handleResize();}
  public resetView(){this.manualMode='roam';this.manualBody=null;this.flight=null;this.solarSystem?.setOrbitsVisible(false);this.flyback=null;this.flightFovBoost=0;this.flybackArc=0;this.zoom=1;this.zoomGoal=1;this.panX=0;this.panY=0;this.orbitYaw=0;this.orbitPitch=0;this.yawVel=0;this.pitchVel=0;this.panVelX=0;this.panVelY=0;this.roamHoldUntil=0;}
  // 雙擊重置：電影運鏡飛回（緩入緩出＋弧線掃掠＋景深呼吸）
  public flybackReset(){
    const dist = Math.abs(Math.log(Math.max(0.05,this.zoom))) + Math.hypot(this.panX,this.panY)*1.6 + Math.hypot(this.orbitYaw,this.orbitPitch)*0.55;
    if (dist < 0.03) { this.resetView(); return; }
    this.yawVel=0; this.pitchVel=0; this.panVelX=0; this.panVelY=0; this.gesturing=false;
    this.flyback = { t0: performance.now(), dur: 2600 + Math.min(1000, dist*500), zoom:this.zoom, panX:this.panX, panY:this.panY, yaw:this.orbitYaw, pitch:this.orbitPitch, intensity: Math.max(0.18, Math.min(1, dist/1.5)) };
    this.holdRoam();
  }
  private applyZoomFactor(f:number){
    if(this.embedOpts && this.level()>=7 && !this.flight){
      if(f<1 && this.manualMode!=='vista' && this.zoomGoal<=0.46){
        this.prevBody=this.manualMode==='body'?this.manualBody:(this.director.getFocusedBody()??'earth');
        this.zoomGoal=1; this.flyTo('vista',null); return;
      }
      if(f>1 && this.manualMode==='vista' && this.zoomGoal>=1.55){
        this.zoomGoal=1; this.flyTo('body',this.prevBody??'earth'); return;
      }
    }
    // 0.4x-5x 軟邊界：超出部分以對數阻力壓縮，放開後彈回（橡皮筋）
    const lo=Math.log(0.4), hi=Math.log(5);
    let l=Math.log(this.zoomGoal)+Math.log(f);
    if(l<lo) l=lo+(l-lo)*0.35; else if(l>hi) l=hi+(l-hi)*0.35;
    this.zoomGoal=Math.exp(l);
  }
  constructor(
    private readonly container: HTMLElement,
    private readonly onBackdropLuminance: (lum: number) => void,
    embedOpts?: EmbedOptions,
  ) {
    this.embedOpts = embedOpts ?? null;
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    const aspect = width / height;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      logarithmicDepthBuffer: true,
      alpha: false,
    });
    this.renderer.setSize(width, height);
    this.renderer.info.autoReset = false;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#020309');

    this.camera = new THREE.PerspectiveCamera(42, aspect, 0.002, 2_200_000);

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.36, 0.55, 0.86);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    this.textures = new TextureManager(this.renderer);
    this.solarSystem = new SolarSystem(this.textures);
    this.lensFlare = new SolarLensFlare();
    this.scene.add(this.solarSystem.root);
    this.solarSystem.setOrbitsVisible(false);
    this.solarSystem.setMeteorsVisible(!this.embedOpts || this.embedOpts.level >= 8);
    if (this.embedOpts) {
      const lv = Math.max(1, Math.min(10, this.embedOpts.level));
      if (lv < 7) this.director.setAllowedShotIds(LEVEL_SHOTS[Math.min(6,lv)]);
      this.solarSystem.setEmbedTint(this.embedOpts.auroraHex, lv < 4 ? 0 : lv === 4 || lv === 5 ? 0.45 : lv >= 8 ? 1.25 : 1);
    }

    const initialSnap = this.timeEngine.getSnapshot();
    this.simDate.setTime(initialSnap.simEpochMs);
    this.latestFrame = computeBlendedEphemerisFrame(this.simDate, 0);

    // Fixed Screensaver policy: Ultra quality + Independent Auto FPS (never downgrades Ultra to power-saver!)
    this.qualityManager = new AdaptiveQualityManager('ultra', 'auto');
    this.applyActiveQualityProfile('earth');

    // Enter Cinematic Auto-Roam IMMEDIATELY on frame 0 (no 10s wait!)
    const earthPos = this.latestFrame.earth.worldPos;
    const initCam: Vec3D = {
      x: earthPos.x + this.latestFrame.earth.worldRadius * 2.5,
      y: earthPos.y + this.latestFrame.earth.worldRadius * 0.5,
      z: earthPos.z + this.latestFrame.earth.worldRadius * 2.5,
    };
    this.director.start(initCam, earthPos, 'earth', this.embedOpts && this.embedOpts.level < 2 ? 'earth-night-cities' : 'earth-orbital-sunrise', true, 38, { x: 0, y: 1, z: 0 });

    try {
      this.renderer.compile(this.scene, this.camera);
      this.renderer.compile(this.lensFlare.overlayScene, this.lensFlare.overlayCamera);
    } catch {
      // Ignore compile hint failure
    }

    window.addEventListener('resize', this.handleResize);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost, false);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.handleContextRestored, false);

    // Lightweight diagnostic hook for automated SCR verification
    (window as unknown as Record<string, unknown>).__JCOSMOS_SCR__ = {
      getState: () => ({
        mode: 'screensaver-roam',
        scene: this.director.getActiveSceneInfo(),
        perf: this.qualityManager.getMetrics(),
        orbitsVisible: this.solarSystem.isOrbitsVisible(),
        simEpochMs: this.timeEngine.getSnapshot().simEpochMs,
        isRealTime: this.timeEngine.getSnapshot().isRealTime,
      }),
    };

    if (this.embedOpts) {
      this.attachGestures();
    }
    this.startLoop();
  }
  private doubleTapReset(){
    if(this.manualMode==='body' && this.level()>=7){ this.flyTo('vista',null); return; }
    if(this.manualMode==='vista'){ this.flyTo('roam',null); return; }
    this.flybackReset();
  }
  private attachGestures(): void {
    const el = this.renderer.domElement;
    el.style.touchAction = 'pan-y';
    const PITCH_MAX = 80 * Math.PI / 180;
    let lastX=0,lastY=0,lastT=0,dragging=false,pinchDist=0,pinchMidX=0,pinchMidY=0,lastTap=0,downX=0,downY=0,downT=0;
    const pointers = new Set<number>();
    el.addEventListener('pointerdown',e=>{
      if(!this.interactive)return;
      if(this.flyback && performance.now()-this.flyback.t0>350){ this.flyback=null; this.flightFovBoost=0; this.flybackArc=0; }
      this.holdRoam(); pointers.add(e.pointerId);
      const now=performance.now();
      if(pointers.size===1 && now-lastTap<320){ lastTap=0; dragging=false; this.doubleTapReset(); return; }
      lastTap=now;
      if(pointers.size>1){ dragging=false; return; }
      dragging=true; this.gesturing=true; downX=e.clientX; downY=e.clientY; downT=now;
      this.yawVel=0; this.pitchVel=0; this.panVelX=0; this.panVelY=0;
      lastX=e.clientX; lastY=e.clientY; lastT=now;
    });
    el.addEventListener('pointermove',e=>{
      if(!this.interactive||!dragging||pointers.size>1)return;
      this.holdRoam();
      const now=performance.now(), dt=Math.max(1,now-lastT)/1000;
      const dx=e.clientX-lastX, dy=e.clientY-lastY;
      const dYaw=-dx*0.0052, dPitch=-dy*0.0052;
      this.orbitYaw+=dYaw;
      this.orbitPitch=Math.max(-PITCH_MAX,Math.min(PITCH_MAX,this.orbitPitch+dPitch));
      // 慣性速度（指數平滑）
      this.yawVel=this.yawVel*0.7+(dYaw/dt)*0.3;
      this.pitchVel=this.pitchVel*0.7+(dPitch/dt)*0.3;
      lastX=e.clientX; lastY=e.clientY; lastT=now;
    });
    const endPointer=(e:PointerEvent)=>{
      // 全景中輕點行星：已解鎖才飛過去，未解鎖完全沒反應（不提示）
      if(this.interactive && this.manualMode==='vista' && !this.flight && e.type==='pointerup'
         && performance.now()-downT<350 && Math.hypot(e.clientX-downX,e.clientY-downY)<9){
        const rect=el.getBoundingClientRect();
        let best:BodyId|null=null, bestD=44;
        for(const id of BODY_ORDER){
          if(id==='io'||id==='europa'||id==='ganymede'||id==='callisto') continue;
          const pos=this.solarSystem.nodes[id].root.position.clone().project(this.camera);
          if(pos.z>1) continue;
          const sx=rect.left+(pos.x*0.5+0.5)*rect.width, sy=rect.top+(-pos.y*0.5+0.5)*rect.height;
          const d=Math.hypot(e.clientX-sx,e.clientY-sy);
          if(d<bestD){bestD=d;best=id;}
        }
        if(best && this.bodyUnlocked(best)){ this.prevBody=best; this.flyTo('body',best); }
      }
      pointers.delete(e.pointerId);
      if(pointers.size===0){ dragging=false; this.gesturing=false; }
      this.holdRoam();
    };
    el.addEventListener('pointerup',endPointer);
    el.addEventListener('pointercancel',endPointer);
    el.addEventListener('wheel',e=>{if(!this.interactive)return;e.preventDefault();this.holdRoam();this.applyZoomFactor(e.deltaY<0?1.08:0.92);},{passive:false});
    el.addEventListener('touchmove',e=>{
      if(!this.interactive||e.touches.length!==2)return;
      e.preventDefault(); this.holdRoam(); dragging=false; this.gesturing=true;
      const d=Math.hypot(e.touches[0].clientX-e.touches[1].clientX,e.touches[0].clientY-e.touches[1].clientY);
      const mx=(e.touches[0].clientX+e.touches[1].clientX)/2,my=(e.touches[0].clientY+e.touches[1].clientY)/2;
      if(pinchDist>0){
        this.applyZoomFactor(d/pinchDist);
        const dPanX=(mx-pinchMidX)/Math.max(1,el.clientWidth);
        const dPanY=(my-pinchMidY)/Math.max(1,el.clientHeight);
        this.panX+=dPanX; this.panY+=dPanY;
        this.panVelX=this.panVelX*0.7+dPanX*8; this.panVelY=this.panVelY*0.7+dPanY*8;
      }
      pinchDist=d; pinchMidX=mx; pinchMidY=my;
    },{passive:false});
    el.addEventListener('touchend',e=>{pinchDist=0; if(e.touches.length===0)this.gesturing=false; this.holdRoam();});
    el.addEventListener('dblclick',()=>{if(this.interactive)this.doubleTapReset();});
  }

  private applyActiveQualityProfile(focusBody: BodyId | null): void {
    const profile = this.qualityManager.getProfile();
    const effectiveDpr = this.embedOpts && !this.interactive ? Math.min(2, window.devicePixelRatio || 1) : this.qualityManager.getEffectivePixelRatio();
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);

    this.renderer.setPixelRatio(effectiveDpr);
    this.renderer.setSize(w, h);
    this.composer.setPixelRatio(effectiveDpr);
    this.composer.setSize(w, h);

    this.useComposer = profile.useBloom;
    this.baseBloomStrength = profile.bloomStrength;
    if (profile.useBloom) {
      this.bloomPass.strength = profile.bloomStrength;
      this.bloomPass.radius = profile.bloomRadius;
      this.bloomPass.threshold = profile.bloomThreshold;
      this.bloomPass.setSize(
        Math.max(1, Math.floor(w * effectiveDpr * profile.bloomScale)),
        Math.max(1, Math.floor(h * effectiveDpr * profile.bloomScale)),
      );
    }

    this.solarSystem.setStarfieldPixelRatio(effectiveDpr);
    this.solarSystem.applyQuality(profile.tier, focusBody, profile);
  }

  private handleResize = () => {
    if (this.disposed) return;
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.applyActiveQualityProfile(this.director.getFocusedBody());
  };

  private handleVisibilityChange = () => {
    this.isDocumentHidden = document.hidden;
    if (!this.isDocumentHidden) {
      this.timeEngine.resyncAfterWake();
      this.lastEphemerisPerfMs = -1000;
      this.lastFramePerfMs = performance.now();
    }
  };

  private handleContextLost = (e: Event) => {
    e.preventDefault();
    this.isContextLost = true;
  };

  private handleContextRestored = () => {
    this.isContextLost = false;
    this.timeEngine.resyncAfterWake();
    this.lastEphemerisPerfMs = -1000;
    this.lastFramePerfMs = performance.now();
    this.applyActiveQualityProfile(this.director.getFocusedBody());
  };

  private startLoop(): void {
    const tick = (nowPerf: number) => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(tick);

      if (this.isDocumentHidden || this.isContextLost || this.paused) return;
      if (this.embedOpts && nowPerf - this.lastRenderPerfMs < 31) return;

      const effectiveFpsTarget = this.qualityManager.getEffectiveFpsTarget();
      if (effectiveFpsTarget === 30 && nowPerf - this.lastRenderPerfMs < 27.5) {
        return;
      }

      const rawFrameMs = Math.max(1, nowPerf - this.lastFramePerfMs);
      const clampedDt = Math.min(0.12, rawFrameMs / 1000);
      this.smoothedDt =
        Math.abs(clampedDt - this.smoothedDt) > 0.045
          ? clampedDt
          : this.smoothedDt * 0.35 + clampedDt * 0.65;
      const dt = this.embedOpts ? clampedDt : this.smoothedDt;
      this.lastFramePerfMs = nowPerf;
      this.lastRenderPerfMs = nowPerf;

      const activeScene = this.director.getActiveSceneInfo();
      const shotProg = this.director.getShotProgress();
      const isClimax =
        activeScene !== null &&
        (activeScene.id === 'earth-orbital-sunrise' || activeScene.id === 'earth-aurora-dawn') &&
        shotProg >= 0.20 &&
        shotProg <= 0.84;

      // Auto-FPS adapts smoothly between 60 and 30 FPS without downgrading Ultra quality!
      if (this.qualityManager.recordFrame(rawFrameMs, nowPerf, !isClimax)) {
        this.applyActiveQualityProfile(this.director.getFocusedBody());
      }

      const timeSnap = this.timeEngine.tick();
      this.simDate.setTime(timeSnap.simEpochMs);

      const needFreshEphemeris =
        Math.abs(timeSnap.simEpochMs - this.lastEphemerisSimMs) > 600 ||
        nowPerf - this.lastEphemerisPerfMs >= 250;

      if (needFreshEphemeris) {
        this.latestFrame = computeBlendedEphemerisFrame(this.simDate, 0);
        this.lastEphemerisPerfMs = nowPerf;
        this.lastEphemerisSimMs = timeSnap.simEpochMs;
        this.lastSimEpochMsForInterp = timeSnap.simEpochMs;
      } else if (this.lastSimEpochMsForInterp > 0) {
        const simDeltaSec = (timeSnap.simEpochMs - this.lastSimEpochMsForInterp) / 1000;
        if (Math.abs(simDeltaSec) > 1e-4) {
          const earthState = this.latestFrame.earth;
          const siderealAngle = simDeltaSec * 7.292115e-5;
          this._rotAxis.set(earthState.northPole.x, earthState.northPole.y, earthState.northPole.z);
          this._rotDeltaQ.setFromAxisAngle(this._rotAxis, siderealAngle);
          earthState.orientation.premultiply(this._rotDeltaQ).normalize();
          this.lastSimEpochMsForInterp = timeSnap.simEpochMs;
        }
      }

      const aspect = Math.max(0.3, this.container.clientWidth / Math.max(1, this.container.clientHeight));
      const roamHeld = this.embedOpts !== null && performance.now() < this.roamHoldUntil;
      this.roamBlend = Math.max(0, Math.min(1, this.roamBlend + (roamHeld ? -dt * 3 : dt / 3.5)));
      // 飛回預設：緩入緩出插值＋景深呼吸＋弧線掃掠
      if (this.flyback) {
        const fb=this.flyback, t=Math.min(1,(nowPerf-fb.t0)/fb.dur);
        const e=t*t*t*(t*(t*6-15)+10); // smootherstep
        this.zoom=this.zoomGoal=Math.exp(Math.log(fb.zoom)*(1-e));
        this.panX=fb.panX*(1-e); this.panY=fb.panY*(1-e);
        this.orbitYaw=fb.yaw*(1-e); this.orbitPitch=fb.pitch*(1-e);
        const breath=Math.sin(Math.PI*t);
        this.flightFovBoost=breath*Math.min(1.8,0.6+fb.intensity*1.2);
        this.flybackArc=breath*0.05*(fb.yaw>=0?1:-1)*Math.min(1,fb.intensity+0.3);
        if(t>=1){ this.flyback=null; this.flightFovBoost=0; this.flybackArc=0; this.roamHoldUntil=0; }
      }
      // 慣性滑動（放開後衰減）
      if (!this.gesturing && this.embedOpts && !this.flyback) {
        const PITCH_MAX = 80 * Math.PI / 180;
        this.orbitYaw += this.yawVel * dt;
        this.orbitPitch = Math.max(-PITCH_MAX, Math.min(PITCH_MAX, this.orbitPitch + this.pitchVel * dt));
        if (Math.abs(this.orbitPitch) >= PITCH_MAX) this.pitchVel = 0;
        this.panX += this.panVelX * dt; this.panY += this.panVelY * dt;
        const decay = Math.exp(-2.2 * dt);
        this.yawVel *= decay; this.pitchVel *= decay; this.panVelX *= decay; this.panVelY *= decay;
      }
      // 縮放橡皮筋：放開後目標彈回 0.4-5，顯示值平順跟隨
      if (!this.gesturing) {
        const clamped = Math.max(0.4, Math.min(5, this.zoomGoal));
        this.zoomGoal += (clamped - this.zoomGoal) * (1 - Math.exp(-7 * dt));
      }
      this.zoom += (this.zoomGoal - this.zoom) * (1 - Math.exp(-14 * dt));
      // 漫遊恢復：視角偏移緩慢消退平順銜接，不硬拉回
      if (!roamHeld && this.roamBlend > 0 && !this.flyback && this.manualMode==='roam' && !this.flight) {
        const fade = Math.exp(-0.14 * dt * this.roamBlend);
        this.orbitYaw *= fade; this.orbitPitch *= fade;
        this.panX *= fade; this.panY *= fade;
        this.zoomGoal += (1 - this.zoomGoal) * (1 - Math.exp(-0.14 * dt * this.roamBlend));
      }
      const pose = this.director.update(this.manualMode!=='roam'||this.flight ? 0 : dt * this.roamBlend, this.latestFrame, 'viewing', aspect);
      const cineDamp = 1 - Math.exp(-5.0 * dt);
      this.currentFov += (pose.fov - this.currentFov) * cineDamp;
      const targetUp = pose.up ?? { x: 0, y: 1, z: 0 };
      const ux = this.currentUp.x + (targetUp.x - this.currentUp.x) * cineDamp;
      const uy = this.currentUp.y + (targetUp.y - this.currentUp.y) * cineDamp;
      const uz = this.currentUp.z + (targetUp.z - this.currentUp.z) * cineDamp;
      const uLen = Math.hypot(ux, uy, uz);
      if (uLen > 1e-5) {
        this.currentUp = { x: ux / uLen, y: uy / uLen, z: uz / uLen };
      }

      if (this.embedOpts?.onScene) {
        if (this.flight) this.embedOpts.onScene('', false);
        else if (this.manualMode==='vista') this.embedOpts.onScene('・太陽系', true);
        else if (this.manualMode==='body' && this.manualBody) this.embedOpts.onScene('・'+BODIES[this.manualBody].nameZh, true);
        else {
          const info = this.director.getActiveSceneInfo();
          const prog = this.director.getShotProgress();
          if (info) this.embedOpts.onScene(EMBED_LABELS[info.id] ?? '・地球', prog > 0.12 && prog < 0.92);
        }
      }
      let originWorld = pose.target;
      this.camera.up.set(this.currentUp.x, this.currentUp.y, this.currentUp.z);
      this.camera.position.set(
        (pose.cam.x - originWorld.x) / this.zoom,
        (pose.cam.y - originWorld.y) / this.zoom,
        (pose.cam.z - originWorld.z) / this.zoom,
      );
      // 一指 orbit：繞主體旋轉相機偏移
      if (this.orbitYaw || this.orbitPitch || this.flybackArc) {
        const right0 = new THREE.Vector3().crossVectors(this.camera.up, this.camera.position).normalize();
        this.camera.position.applyAxisAngle(right0, this.orbitPitch);
        this.camera.position.applyAxisAngle(this.camera.up, this.orbitYaw + this.flybackArc);
      }
      // 兩指平移：相機與視線目標同步移，主體真的離開中央
      const lookTarget = new THREE.Vector3(0, 0, 0);
      if (this.panX || this.panY) {
        const dist = this.camera.position.length();
        const right = new THREE.Vector3().crossVectors(this.camera.up, this.camera.position).normalize();
        const upv = new THREE.Vector3().crossVectors(this.camera.position, right).normalize();
        const shift = new THREE.Vector3()
          .addScaledVector(right, -this.panX * dist)
          .addScaledVector(upv, this.panY * dist);
        this.camera.position.add(shift);
        lookTarget.add(shift);
      }
      this.camera.lookAt(lookTarget);
      this.camera.updateMatrixWorld();
      // 手動全景/行星電影運鏡：順順滑行（非飛移）
      // 相機與視線目標連續插值：目標 smootherstep、相機偏移方向 slerp＋距離 log 插值，
      // 每幀連續無跳格；終點為 canonical 構圖（zoom1/無偏移），到位重置偏移不跳變。
      if (this.embedOpts && (this.manualMode!=='roam' || this.flight)) {
        if (!this.flight) this.holdRoam();
        let dest = this.flight && this.flight.toMode==='roam'
          ? { cam:new THREE.Vector3(pose.cam.x,pose.cam.y,pose.cam.z), target:new THREE.Vector3(pose.target.x,pose.target.y,pose.target.z) }
          : this.manualPose(aspect, dt, !!this.flight);
        let absCam = dest.cam, absTarget = dest.target;
        if (this.flight) {
          const fl=this.flight;
          if (!fl.dur) {
            const travel=fl.fromCam.distanceTo(dest.cam);
            const ratio=Math.max(1, travel/Math.max(0.001, fl.fromCam.distanceTo(fl.fromTarget)));
            fl.dur=Math.max(3000, Math.min(4200, 2900 + Math.log10(ratio)*700));
          }
          const t=Math.min(1,(nowPerf-fl.t0)/fl.dur);
          const smooth=(x:number)=>{x=Math.max(0,Math.min(1,x));return x*x*x*(x*(x*6-15)+10);};
          // 電影長鏡頭：視線先自然轉移（略領先），相機隨後順順推軌跟上
          const eTarget=smooth(t*1.12);
          const e=smooth((t-0.07)/0.93);
          absTarget=fl.fromTarget.clone().lerp(dest.target,eTarget);
          const fromOff=fl.fromCam.clone().sub(fl.fromTarget);
          const toOff=dest.cam.clone().sub(dest.target);
          const fromDist=Math.max(1e-4,fromOff.length()), toDist=Math.max(1e-4,toOff.length());
          const q=new THREE.Quaternion().setFromUnitVectors(fromOff.clone().normalize(), toOff.clone().normalize());
          const qPart=new THREE.Quaternion().slerp(q,e);
          const dist=Math.exp(Math.log(fromDist)*(1-e)+Math.log(toDist)*e);
          const off=fromOff.normalize().applyQuaternion(qPart).multiplyScalar(dist);
          // 輕微弧度：中段緩緩抬升，幅度克制
          off.y += Math.sin(Math.PI*e)*dist*0.045;
          absCam=absTarget.clone().add(off);
          this.flightFovBoost=Math.sin(Math.PI*t)*1.2;
          if (t>=1) {
            this.manualMode = fl.toMode; this.manualBody = fl.toBody; this.flight=null; this.flightFovBoost=0;
            this.zoom=1; this.zoomGoal=1; this.panX=0; this.panY=0; this.orbitYaw=0; this.orbitPitch=0;
            this.solarSystem.setOrbitsVisible(this.manualMode==='vista');
            if (this.manualMode==='roam') { this.roamHoldUntil=0; }
            absCam=dest.cam; absTarget=dest.target;
          }
        }
        originWorld = { x:absTarget.x, y:absTarget.y, z:absTarget.z };
        this.camera.position.copy(absCam).sub(absTarget);
        const lt = new THREE.Vector3(0,0,0);
        if (!this.flight && (this.panX || this.panY)) {
          const dist=this.camera.position.length();
          const right=new THREE.Vector3().crossVectors(this.camera.up,this.camera.position).normalize();
          const upv=new THREE.Vector3().crossVectors(this.camera.position,right).normalize();
          const shift=new THREE.Vector3().addScaledVector(right,-this.panX*dist).addScaledVector(upv,this.panY*dist);
          this.camera.position.add(shift); lt.add(shift);
        }
        this.camera.lookAt(lt);
        this.camera.updateMatrixWorld();
        this.lastAbsCam.copy(absCam); this.lastAbsTarget.copy(absTarget);
        if (!this.flight && (this.panX || this.panY)) {
          // lastAbs 含平移，下一段滑行起點不跳
          this.lastAbsCam.add(new THREE.Vector3(this.camera.position.x-(absCam.x-absTarget.x), this.camera.position.y-(absCam.y-absTarget.y), this.camera.position.z-(absCam.z-absTarget.z)));
          this.lastAbsTarget.add(lt);
        }
      } else {
        this.lastAbsCam.set(pose.target.x+this.camera.position.x,pose.target.y+this.camera.position.y,pose.target.z+this.camera.position.z);
        this.lastAbsTarget.set(pose.target.x+lookTarget.x,pose.target.y+lookTarget.y,pose.target.z+lookTarget.z);
      }
      const effFov=this.currentFov+this.flightFovBoost;
      if (Math.abs(this.camera.fov - effFov) > 0.005) {
        this.camera.fov = effFov;
        this.camera.updateProjectionMatrix();
      }

      const elapsedSec = (nowPerf - this.startPerfMs) / 1000;
      this.solarSystem.update(
        this.latestFrame,
        originWorld,
        this.camera,
        dt,
        elapsedSec,
        timeSnap.simEpochMs,
        'viewing',
        pose.focusBody,
        0,
      );

      const rawSunVis = this.solarSystem.lastSunVisibility;
      const fastAlpha = 1.0 - Math.exp(-6.0 * Math.max(0.001, dt));
      const irisAlpha = 1.0 - Math.exp(-0.95 * Math.max(0.001, dt));
      this.fastSunVis += (rawSunVis - this.fastSunVis) * fastAlpha;
      this.irisAdaptedVis += (rawSunVis - this.irisAdaptedVis) * irisAlpha;
      const irisFirstLightKiss = Math.max(0, this.fastSunVis - this.irisAdaptedVis);
      const diamondPulse = Math.sin(Math.min(1, this.fastSunVis * 1.9) * Math.PI);

      this.renderer.toneMappingExposure =
        1.12 - this.irisAdaptedVis * 0.16 + irisFirstLightKiss * 0.14;
      if (this.useComposer) {
        this.bloomPass.strength =
          this.baseBloomStrength *
          (0.86 + this.fastSunVis * 0.22 + diamondPulse * 0.24 + irisFirstLightKiss * 0.18 + this.flightFovBoost * 0.02);
      }

      const rawLum = this.estimateCenterBackdropLuminance();
      this.smoothedClockLum += (rawLum - this.smoothedClockLum) * (1.0 - Math.exp(-1.8 * Math.max(0.001, dt)));

      this.renderer.info.reset();
      if (this.useComposer) {
        this.composer.render();
      } else {
        this.renderer.render(this.scene, this.camera);
      }

      this.lensFlare.update(
        this.solarSystem.lastVisibleSunPos,
        this.camera,
        rawSunVis,
        this.solarSystem.lastSunCrescentTightness,
        dt,
        elapsedSec,
      );
      if (this.lensFlare.isVisible()) {
        const prevAutoClear = this.renderer.autoClear;
        this.renderer.autoClear = false;
        this.renderer.render(this.lensFlare.overlayScene, this.lensFlare.overlayCamera);
        this.renderer.autoClear = prevAutoClear;
      }

      // Low-frequency (1 Hz) luminance sync + upcoming texture pre-warm
      if (nowPerf - this.lastLumEmitMs >= 950) {
        this.lastLumEmitMs = nowPerf;
        this.onBackdropLuminance(this.smoothedClockLum);
        const upcoming = this.director.peekUpcomingFocusBody();
        if (upcoming && upcoming !== this.lastPrewarmedBody) {
          this.lastPrewarmedBody = upcoming;
          const prof = this.qualityManager.getProfile();
          this.solarSystem.applyQuality(prof.tier, upcoming, prof);
        }
      }
    };

    this.rafId = requestAnimationFrame(tick);
  }

  private estimateCenterBackdropLuminance(): number {
    let maxLum = 0;
    for (const id of BODY_ORDER) {
      const node = this.solarSystem.nodes[id];
      this.projVec.copy(node.root.position);
      const dist = this.camera.position.distanceTo(this.projVec);
      if (dist < 1e-4) continue;
      this.projVec.project(this.camera);
      if (this.projVec.z < -1 || this.projVec.z > 1) continue;
      const r = this.latestFrame[id].worldRadius;
      const angularHalfSize = Math.min(
        1.2,
        (r / dist) / Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5)),
      );
      const dNdc = Math.hypot(this.projVec.x, this.projVec.y - 0.06);
      const influenceRadius = (id === 'sun' ? 0.56 : 0.34) + angularHalfSize * 1.1;
      if (dNdc < influenceRadius) {
        const proximity = 1 - dNdc / influenceRadius;
        const sunVisScale = id === 'sun' ? this.solarSystem.lastSunVisibility : 1;
        const brightness = id === 'sun' ? sunVisScale : id === 'earth' ? 0.72 : 0.52;
        maxLum = Math.max(maxLum, proximity * brightness);
      }
    }
    return THREE.MathUtils.clamp(maxLum, 0, 1);
  }

  public dispose(): void {
    this.disposed = true;
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestored);
    this.solarSystem.dispose();
    this.lensFlare.dispose();
    this.textures.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
