import * as THREE from 'three';
import type { BodyId, CameraMode, ScaleMode } from '../../types/cosmos';
import type { EphemerisFrame, Vec3D } from '../astronomy/Ephemeris';
import {
  CinematicDirector,
  enforceCollisionSafety,
  evaluateEarthAuroraDawnPose,
  evaluateEarthAuroraPose,
  evaluateEarthSunrisePose,
  getAspectDistanceMultiplier,
} from './CinematicDirector';

function smootherstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * c * (c * (c * 6 - 15) + 10);
}

/**
 * J-Cosmos V1.1 Responsive Floating-Origin Camera Controller:
 * - Aspect-ratio aware framing: automatically adapts viewing distance & vertical headroom for
 *   portrait phones (iPhone 16 393x852), landscape phones, and wide desktop screens!
 * - Smooth damped orbital controls (mouse drag, scroll wheel, touch orbit + pinch zoom)
 * - Smooth curved cubic flights & zero-jump Auto-Roam handoff
 * - Completely decoupled from TimeEngine
 */
export class CameraController {
  public readonly director = new CinematicDirector();
  public get roamDirector(): CinematicDirector {
    return this.director;
  }

  private mode: CameraMode = 'free';
  private focusBody: BodyId | null = 'earth';
  private viewportAspect = 16 / 9;

  private currentFov = 44;
  private targetFov = 44;
  private currentUp: Vec3D = { x: 0, y: 1, z: 0 };
  private targetUp: Vec3D = { x: 0, y: 1, z: 0 };
  private customFov: number | null = null;
  private customUp: Vec3D | null = null;

  private anchorWorld: Vec3D = { x: 0, y: 0, z: 0 };
  private theta = 0.85;
  private phi = 1.32;
  private radius = 5.6;

  private targetTheta = 0.85;
  private targetPhi = 1.32;
  private targetRadius = 5.6;

  private camWorld: Vec3D = { x: 0, y: 0, z: 10 };
  private lookWorld: Vec3D = { x: 0, y: 0, z: 0 };
  /** Preserves intentional off-center look offset during QA/verification stills until user flies elsewhere */
  private customLookOffset: Vec3D | null = null;

  private flightElapsed = 0;
  private flightDuration = 2.1;
  private flightStartCam: Vec3D = { x: 0, y: 0, z: 0 };
  private flightStartLook: Vec3D = { x: 0, y: 0, z: 0 };
  private flightEndBody: BodyId | null = 'earth';
  private flightEndTheta = 0.85;
  private flightEndPhi = 1.32;
  private flightEndRadius = 5.6;

  private isDragging = false;
  private pointerDownPos = { x: 0, y: 0 };
  private lastPointerPos = { x: 0, y: 0 };
  private activePointers = new Map<number, { x: number; y: number }>();
  private lastPinchDist = 0;
  private dragMoved = false;

  private onBodyClick?: (clientX: number, clientY: number) => void;
  private onUserTakeover?: () => void;

  private domElement: HTMLElement;
  private initialized = false;

  constructor(
    domElement: HTMLElement,
    callbacks: {
      onBodyClick?: (clientX: number, clientY: number) => void;
      onUserTakeover?: () => void;
    },
  ) {
    this.domElement = domElement;
    this.onBodyClick = callbacks.onBodyClick;
    this.onUserTakeover = callbacks.onUserTakeover;
    this.viewportAspect = Math.max(0.3, domElement.clientWidth / Math.max(1, domElement.clientHeight));
    const baseFov = this.getFreeBaseFov();
    this.currentFov = baseFov;
    this.targetFov = baseFov;
    this.attachEvents();
  }

  public getFreeBaseFov(): number {
    return this.viewportAspect < 0.75 ? 48 : 44;
  }

  public setViewportAspect(aspect: number): void {
    const prevAspect = this.viewportAspect;
    this.viewportAspect = Math.max(0.3, aspect);
    if (this.mode !== 'roam' && this.customFov === null) {
      this.targetFov = this.getFreeBaseFov();
    }
    // When rotating phone between portrait & landscape, rescale current radius proportionally
    if (this.initialized && this.mode === 'free' && Math.abs(prevAspect - this.viewportAspect) > 0.15) {
      const prevK = getAspectDistanceMultiplier(prevAspect, false);
      const nextK = getAspectDistanceMultiplier(this.viewportAspect, false);
      const ratio = nextK / Math.max(prevK, 0.1);
      this.targetRadius *= ratio;
    }
  }

  public getMode(): CameraMode {
    return this.mode;
  }

  public getFocusBody(): BodyId | null {
    return this.mode === 'roam' ? this.roamDirector.getFocusedBody() : this.focusBody;
  }

  public getFloatingOrigin(): Vec3D {
    return this.lookWorld;
  }

  /**
   * Initial hero framing of Earth: twilight crescent with glowing city lights, crisp clouds,
   * sapphire-amber atmosphere rim, and polar aurora — sized gracefully for both desktop & iPhone 16!
   */
  public initializeAtEarth(frame: EphemerisFrame): void {
    if (this.initialized) return;
    this.initialized = true;
    this.focusBody = 'earth';
    const earth = frame.earth;
    this.anchorWorld = { ...earth.worldPos };

    const sunAz = Math.atan2(earth.trueSunDir.z, earth.trueSunDir.x);
    this.theta = sunAz + 1.15;
    this.phi = 1.30;
    const aspectK = getAspectDistanceMultiplier(this.viewportAspect, false);
    this.radius = earth.worldRadius * 3.15 * aspectK;

    this.targetTheta = this.theta;
    this.targetPhi = this.phi;
    this.targetRadius = this.radius;

    this.lookWorld = this.computeResponsiveAnchor(earth.worldPos, earth.worldRadius);
    this.camWorld = this.sphericalToWorld(this.lookWorld, this.radius, this.theta, this.phi);
  }

  /**
   * Positions camera immediately at an exact Earth Sunrise verification stage
   * ('occluded' | 'partial' | 'full') without altering real-time astronomy!
   */
  public jumpToSunriseVerification(
    frame: EphemerisFrame,
    stage: 'occluded' | 'partial' | 'full',
  ): void {
    this.roamDirector.stop();
    this.mode = 'free';
    this.focusBody = 'earth';
    // Beat 1 occluded (u=0.18 -> glowing pre-dawn limb, vis=0), Beat 2 partial (u=0.38 -> First Light limb kiss!), Beat 3/4 full (u=0.78)
    const u = stage === 'occluded' ? 0.18 : stage === 'partial' ? 0.38 : 0.78;
    const pose = evaluateEarthSunrisePose(frame, u, this.viewportAspect);
    this.camWorld = enforceCollisionSafety(pose.cam, frame);
    this.lookWorld = { ...pose.target };
    this.anchorWorld = { ...frame.earth.worldPos };
    this.customLookOffset = {
      x: pose.target.x - frame.earth.worldPos.x,
      y: pose.target.y - frame.earth.worldPos.y,
      z: pose.target.z - frame.earth.worldPos.z,
    };
    this.customFov = pose.fov;
    this.currentFov = pose.fov;
    this.targetFov = pose.fov;
    this.customUp = pose.up ? { ...pose.up } : { x: 0, y: 1, z: 0 };
    this.currentUp = { ...this.customUp };
    this.targetUp = { ...this.customUp };
    this.syncSphericalFromPose();
  }

  public jumpToAuroraVerification(frame: EphemerisFrame): void {
    this.roamDirector.stop();
    this.mode = 'free';
    this.focusBody = 'earth';
    const pose = evaluateEarthAuroraPose(frame, 0.42, this.viewportAspect);
    this.camWorld = enforceCollisionSafety(pose.cam, frame);
    this.lookWorld = { ...pose.target };
    this.anchorWorld = { ...frame.earth.worldPos };
    this.customLookOffset = {
      x: pose.target.x - frame.earth.worldPos.x,
      y: pose.target.y - frame.earth.worldPos.y,
      z: pose.target.z - frame.earth.worldPos.z,
    };
    this.customFov = pose.fov;
    this.currentFov = pose.fov;
    this.targetFov = pose.fov;
    this.customUp = pose.up ? { ...pose.up } : { x: 0, y: 1, z: 0 };
    this.currentUp = { ...this.customUp };
    this.targetUp = { ...this.customUp };
    this.syncSphericalFromPose();
  }

  public jumpToAuroraDawnVerification(
    frame: EphemerisFrame,
    stage: 'occluded' | 'partial' | 'full',
  ): void {
    this.roamDirector.stop();
    this.mode = 'free';
    this.focusBody = 'earth';
    const u = stage === 'occluded' ? 0.16 : stage === 'partial' ? 0.41 : 0.78;
    const pose = evaluateEarthAuroraDawnPose(frame, u, this.viewportAspect);
    this.camWorld = enforceCollisionSafety(pose.cam, frame);
    this.lookWorld = { ...pose.target };
    this.anchorWorld = { ...frame.earth.worldPos };
    this.customLookOffset = {
      x: pose.target.x - frame.earth.worldPos.x,
      y: pose.target.y - frame.earth.worldPos.y,
      z: pose.target.z - frame.earth.worldPos.z,
    };
    this.customFov = pose.fov;
    this.currentFov = pose.fov;
    this.targetFov = pose.fov;
    this.customUp = pose.up ? { ...pose.up } : { x: 0, y: 1, z: 0 };
    this.currentUp = { ...this.customUp };
    this.targetUp = { ...this.customUp };
    this.syncSphericalFromPose();
  }

  public flyToBody(id: BodyId, frame: EphemerisFrame): void {
    this.customLookOffset = null;
    this.customFov = null;
    this.customUp = null;
    this.targetFov = this.getFreeBaseFov();
    this.targetUp = { x: 0, y: 1, z: 0 };
    if (this.mode === 'roam') {
      this.roamDirector.stop();
    }
    const target = frame[id];
    const sunAz =
      id === 'sun' ? 0.8 : Math.atan2(target.trueSunDir.z, target.trueSunDir.x) + 0.78;

    const baseMult =
      id === 'sun'
        ? 4.2
        : id === 'saturn'
          ? 4.9
          : id === 'jupiter'
            ? 3.75
            : id === 'earth'
              ? 3.15
              : id === 'uranus'
                ? 3.85
                : 3.05;

    const aspectK = getAspectDistanceMultiplier(this.viewportAspect, false);

    this.flightStartCam = { ...this.camWorld };
    this.flightStartLook = { ...this.lookWorld };
    this.flightEndBody = id;
    this.flightEndTheta = sunAz;
    this.flightEndPhi = id === 'saturn' ? 1.18 : 1.30;
    this.flightEndRadius = target.worldRadius * baseMult * aspectK;
    this.flightElapsed = 0;
    this.flightDuration = 2.1;
    this.focusBody = id;
    this.mode = 'transition';
  }

  public flyToOverview(frame: EphemerisFrame, scaleMode: ScaleMode): void {
    this.customLookOffset = null;
    this.customFov = null;
    this.customUp = null;
    this.targetFov = this.getFreeBaseFov();
    this.targetUp = { x: 0, y: 1, z: 0 };
    if (this.mode === 'roam') {
      this.roamDirector.stop();
    }
    const aspectK = getAspectDistanceMultiplier(this.viewportAspect, false);
    this.flightStartCam = { ...this.camWorld };
    this.flightStartLook = { ...this.lookWorld };
    this.flightEndBody = null;
    this.flightEndTheta = this.theta + 0.35;
    this.flightEndPhi = 0.92;
    this.flightEndRadius = (scaleMode === 'viewing' ? 235 : 52000) * aspectK;
    this.flightElapsed = 0;
    this.flightDuration = 2.4;
    this.focusBody = null;
    this.anchorWorld = { ...frame.sun.worldPos };
    this.mode = 'transition';
  }

  public onScaleModeChanged(oldFrame: EphemerisFrame, newFrame: EphemerisFrame, newScale: ScaleMode): void {
    const bodyId = this.focusBody;
    if (bodyId) {
      const oldR = oldFrame[bodyId].worldRadius;
      const newR = newFrame[bodyId].worldRadius;
      const ratio = newR / Math.max(oldR, 1e-9);
      this.radius *= ratio;
      this.targetRadius *= ratio;
      this.anchorWorld = { ...newFrame[bodyId].worldPos };
      this.lookWorld = this.computeResponsiveAnchor(this.anchorWorld, newR);
      this.camWorld = this.sphericalToWorld(this.lookWorld, this.radius, this.theta, this.phi);
    } else {
      const newDist = (newScale === 'viewing' ? 235 : 52000) * getAspectDistanceMultiplier(this.viewportAspect, false);
      this.radius = newDist;
      this.targetRadius = newDist;
      this.anchorWorld = { ...newFrame.sun.worldPos };
      this.lookWorld = { ...this.anchorWorld };
      this.camWorld = this.sphericalToWorld(this.anchorWorld, this.radius, this.theta, this.phi);
    }

    if (this.mode === 'roam') {
      this.roamDirector.start(this.camWorld, this.lookWorld, this.focusBody);
    }
  }

  public enterAutoRoam(forcedShotId?: string, instantStart = false): void {
    if (this.mode === 'roam' && !forcedShotId) return;
    this.customLookOffset = null;
    this.customFov = null;
    this.customUp = null;
    this.mode = 'roam';
    this.director.start(
      this.camWorld,
      this.lookWorld,
      this.focusBody,
      forcedShotId,
      instantStart,
      this.currentFov,
      this.currentUp,
    );
  }

  /**
   * Synchronously rescales camera orbit radius & anchors during continuous scale-blend morphs
   * (Viewing <-> Astronomical) so the currently framed planet NEVER pops, shrinks, or teleports!
   */
  public rescaleForContinuousScaleMorph(oldFrame: EphemerisFrame, newFrame: EphemerisFrame): void {
    if (this.mode === 'roam') {
      this.director.rescaleTransitionOrigin(oldFrame, newFrame);
    }
    const bodyId = this.focusBody;
    if (bodyId) {
      const oldR = Math.max(oldFrame[bodyId].worldRadius, 1e-9);
      const newR = Math.max(newFrame[bodyId].worldRadius, 1e-9);
      const ratio = newR / oldR;
      this.radius *= ratio;
      this.targetRadius *= ratio;
      this.flightEndRadius *= ratio;

      const oldCenter = oldFrame[bodyId].worldPos;
      const newCenter = newFrame[bodyId].worldPos;
      const rescalePoint = (p: Vec3D): Vec3D => ({
        x: newCenter.x + (p.x - oldCenter.x) * ratio,
        y: newCenter.y + (p.y - oldCenter.y) * ratio,
        z: newCenter.z + (p.z - oldCenter.z) * ratio,
      });

      this.anchorWorld = { ...newCenter };
      this.lookWorld = rescalePoint(this.lookWorld);
      this.camWorld = rescalePoint(this.camWorld);
      this.flightStartCam = rescalePoint(this.flightStartCam);
      this.flightStartLook = rescalePoint(this.flightStartLook);
      if (this.customLookOffset) {
        this.customLookOffset = {
          x: this.customLookOffset.x * ratio,
          y: this.customLookOffset.y * ratio,
          z: this.customLookOffset.z * ratio,
        };
      }
    } else {
      const oldDist = Math.max(1e-6, Math.hypot(oldFrame.earth.worldPos.x, oldFrame.earth.worldPos.y, oldFrame.earth.worldPos.z));
      const newDist = Math.max(1e-6, Math.hypot(newFrame.earth.worldPos.x, newFrame.earth.worldPos.y, newFrame.earth.worldPos.z));
      const ratio = newDist / oldDist;
      this.radius *= ratio;
      this.targetRadius *= ratio;
      this.flightEndRadius *= ratio;
      this.camWorld = { x: this.camWorld.x * ratio, y: this.camWorld.y * ratio, z: this.camWorld.z * ratio };
      this.lookWorld = { x: this.lookWorld.x * ratio, y: this.lookWorld.y * ratio, z: this.lookWorld.z * ratio };
    }
  }

  public exitAutoRoamSeamlessly(frame: EphemerisFrame, pullBackForScaleRestore = false): void {
    if (this.mode !== 'roam') return;
    const roamFocus = this.director.getFocusedBody();
    this.director.stop();
    this.mode = 'free';
    this.customLookOffset = null;
    this.customFov = null;
    this.customUp = null;
    this.targetFov = this.getFreeBaseFov();
    this.targetUp = { x: 0, y: 1, z: 0 };

    this.focusBody = roamFocus;
    this.anchorWorld = roamFocus ? { ...frame[roamFocus].worldPos } : { ...frame.sun.worldPos };
    this.syncSphericalFromPose();

    // When returning to user's Astronomical Scale preference from an intimate cinematic closeup,
    // gracefully pull camera out to a comfortable orbital vantage as the scale morphs smoothly!
    if (pullBackForScaleRestore && roamFocus) {
      const bodyR = frame[roamFocus].worldRadius;
      const aspectK = getAspectDistanceMultiplier(this.viewportAspect, false);
      const comfortableR = bodyR * 3.6 * aspectK;
      if (this.targetRadius < comfortableR) {
        this.targetRadius = comfortableR;
      }
    }
  }

  public update(
    dt: number,
    frame: EphemerisFrame,
    camera: THREE.PerspectiveCamera,
    scaleMode: ScaleMode,
  ): void {
    if (!this.initialized) {
      this.initializeAtEarth(frame);
    }

    if (this.mode === 'roam') {
      const res = this.director.update(dt, frame, scaleMode, this.viewportAspect);
      this.camWorld = res.cam;
      this.lookWorld = res.target;
      this.focusBody = res.focusBody;
      this.targetFov = res.fov;
      this.targetUp = res.up ?? { x: 0, y: 1, z: 0 };
      const cineDamp = 1 - Math.exp(-5.0 * dt);
      this.currentFov += (this.targetFov - this.currentFov) * cineDamp;
      this.currentUp = this.lerpNormUp(this.currentUp, this.targetUp, cineDamp);
    } else if (this.mode === 'transition') {
      this.flightElapsed += dt;
      const u = smootherstep(this.flightElapsed / this.flightDuration);
      const endCenter = this.flightEndBody ? frame[this.flightEndBody].worldPos : frame.sun.worldPos;
      const endR = this.flightEndBody ? frame[this.flightEndBody].worldRadius : 10;
      const endLook = this.flightEndBody
        ? this.computeResponsiveAnchor(endCenter, endR)
        : endCenter;
      const endCam = this.sphericalToWorld(
        endLook,
        this.flightEndRadius,
        this.flightEndTheta,
        this.flightEndPhi,
      );

      const dx = endCam.x - this.flightStartCam.x;
      const dy = endCam.y - this.flightStartCam.y;
      const dz = endCam.z - this.flightStartCam.z;
      const dist = Math.hypot(dx, dy, dz);
      const arcLift = Math.sin(u * Math.PI) * Math.min(dist * 0.14, 38);

      this.camWorld = {
        x: this.flightStartCam.x + dx * u,
        y: this.flightStartCam.y + dy * u + arcLift,
        z: this.flightStartCam.z + dz * u,
      };
      this.lookWorld = {
        x: this.flightStartLook.x + (endLook.x - this.flightStartLook.x) * u,
        y: this.flightStartLook.y + (endLook.y - this.flightStartLook.y) * u,
        z: this.flightStartLook.z + (endLook.z - this.flightStartLook.z) * u,
      };

      this.camWorld = enforceCollisionSafety(this.camWorld, frame);

      if (this.flightElapsed >= this.flightDuration) {
        this.mode = 'free';
        this.anchorWorld = { ...endCenter };
        this.lookWorld = { ...endLook };
        this.theta = this.flightEndTheta;
        this.targetTheta = this.flightEndTheta;
        this.phi = this.flightEndPhi;
        this.targetPhi = this.flightEndPhi;
        this.radius = this.flightEndRadius;
        this.targetRadius = this.flightEndRadius;
      }
    } else {
      const center = this.focusBody ? frame[this.focusBody].worldPos : frame.sun.worldPos;
      const bodyR = this.focusBody ? frame[this.focusBody].worldRadius : 10;
      const desiredLook = this.customLookOffset
        ? {
            x: center.x + this.customLookOffset.x,
            y: center.y + this.customLookOffset.y,
            z: center.z + this.customLookOffset.z,
          }
        : this.focusBody
          ? this.computeResponsiveAnchor(center, bodyR)
          : center;

      const minR = this.focusBody
        ? bodyR * (this.focusBody === 'sun' ? 1.8 : 1.38)
        : scaleMode === 'viewing'
          ? 24
          : 400;
      const maxR = scaleMode === 'viewing' ? 760 : 520000;

      this.targetRadius = THREE.MathUtils.clamp(this.targetRadius, minR, maxR);
      this.targetPhi = THREE.MathUtils.clamp(this.targetPhi, 0.08, Math.PI - 0.08);

      const damp = 1 - Math.exp(-9.5 * dt);
      this.theta += (this.targetTheta - this.theta) * damp;
      this.phi += (this.targetPhi - this.phi) * damp;
      this.radius += (this.targetRadius - this.radius) * damp;

      const anchorDamp = 1 - Math.exp(-5.5 * dt);
      this.anchorWorld = { ...center };
      this.lookWorld.x += (desiredLook.x - this.lookWorld.x) * anchorDamp;
      this.lookWorld.y += (desiredLook.y - this.lookWorld.y) * anchorDamp;
      this.lookWorld.z += (desiredLook.z - this.lookWorld.z) * anchorDamp;

      this.camWorld = this.sphericalToWorld(this.lookWorld, this.radius, this.theta, this.phi);
      this.camWorld = enforceCollisionSafety(this.camWorld, frame);
    }

    if (this.mode !== 'roam') {
      const freeDamp = 1 - Math.exp(-4.5 * dt);
      const desiredFov = this.customFov ?? this.getFreeBaseFov();
      const desiredUp = this.customUp ?? { x: 0, y: 1, z: 0 };
      this.currentFov += (desiredFov - this.currentFov) * freeDamp;
      this.currentUp = this.lerpNormUp(this.currentUp, desiredUp, freeDamp);
    }

    if (Math.abs(camera.fov - this.currentFov) > 0.01) {
      camera.fov = this.currentFov;
      camera.updateProjectionMatrix();
    }

    camera.up.set(this.currentUp.x, this.currentUp.y, this.currentUp.z);
    camera.position.set(
      this.camWorld.x - this.lookWorld.x,
      this.camWorld.y - this.lookWorld.y,
      this.camWorld.z - this.lookWorld.z,
    );
    camera.lookAt(0, 0, 0);
  }

  private lerpNormUp(a: Vec3D, b: Vec3D, t: number): Vec3D {
    const x = a.x + (b.x - a.x) * t;
    const y = a.y + (b.y - a.y) * t;
    const z = a.z + (b.z - a.z) * t;
    const l = Math.hypot(x, y, z);
    return l > 1e-5 ? { x: x / l, y: y / l, z: z / l } : { x: 0, y: 1, z: 0 };
  }

  /**
   * On portrait mobile viewports, gently shifts vertical lookTarget slightly above planet center
   * so the planet rests gracefully in the lower-middle sweet spot, keeping the upper luxury clock clear!
   */
  private computeResponsiveAnchor(center: Vec3D, bodyR: number): Vec3D {
    if (this.viewportAspect >= 0.85) return { ...center };
    return {
      x: center.x,
      y: center.y + bodyR * 0.24,
      z: center.z,
    };
  }

  private syncSphericalFromPose(): void {
    const dx = this.camWorld.x - this.lookWorld.x;
    const dy = this.camWorld.y - this.lookWorld.y;
    const dz = this.camWorld.z - this.lookWorld.z;
    const r = Math.max(1e-4, Math.hypot(dx, dy, dz));
    const phi = Math.acos(THREE.MathUtils.clamp(dy / r, -0.999, 0.999));
    const theta = Math.atan2(dz, dx);

    this.radius = r;
    this.targetRadius = r;
    this.theta = theta;
    this.targetTheta = theta;
    this.phi = phi;
    this.targetPhi = phi;
  }

  private sphericalToWorld(center: Vec3D, r: number, theta: number, phi: number): Vec3D {
    const sinP = Math.sin(phi);
    return {
      x: center.x + r * sinP * Math.cos(theta),
      y: center.y + r * Math.cos(phi),
      z: center.z + r * sinP * Math.sin(theta),
    };
  }

  private handlePointerDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    this.domElement.setPointerCapture?.(e.pointerId);
    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (this.activePointers.size === 1) {
      this.isDragging = true;
      this.dragMoved = false;
      this.pointerDownPos = { x: e.clientX, y: e.clientY };
      this.lastPointerPos = { x: e.clientX, y: e.clientY };
    } else if (this.activePointers.size === 2) {
      const pts = Array.from(this.activePointers.values());
      this.lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    }
    this.onUserTakeover?.();
  };

  private handlePointerMove = (e: PointerEvent) => {
    if (!this.activePointers.has(e.pointerId)) return;
    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (this.activePointers.size === 2) {
      const pts = Array.from(this.activePointers.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      if (this.lastPinchDist > 1) {
        const factor = this.lastPinchDist / Math.max(dist, 1);
        this.targetRadius *= THREE.MathUtils.clamp(factor, 0.85, 1.18);
      }
      this.lastPinchDist = dist;
      this.dragMoved = true;
      return;
    }

    if (!this.isDragging) return;
    const dx = e.clientX - this.lastPointerPos.x;
    const dy = e.clientY - this.lastPointerPos.y;
    this.lastPointerPos = { x: e.clientX, y: e.clientY };

    if (Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y) > 5) {
      this.dragMoved = true;
      this.customLookOffset = null;
      this.customFov = null;
      this.customUp = null;
      if (this.mode === 'transition') {
        this.mode = 'free';
      }
    }

    const sensitivity = this.viewportAspect < 0.85 ? 0.0068 : 0.0052;
    this.targetTheta += dx * sensitivity;
    this.targetPhi -= dy * sensitivity;
  };

  private handlePointerUp = (e: PointerEvent) => {
    this.activePointers.delete(e.pointerId);
    if (this.activePointers.size < 2) {
      this.lastPinchDist = 0;
    }
    if (this.activePointers.size === 0) {
      if (this.isDragging && !this.dragMoved) {
        this.onBodyClick?.(e.clientX, e.clientY);
      }
      this.isDragging = false;
    }
  };

  private handleWheel = (e: WheelEvent) => {
    e.preventDefault();
    this.onUserTakeover?.();
    if (this.mode === 'transition') {
      this.mode = 'free';
    }
    const delta = THREE.MathUtils.clamp(e.deltaY, -180, 180);
    const zoomFactor = Math.exp(delta * 0.00145);
    this.targetRadius *= zoomFactor;
  };

  private attachEvents(): void {
    this.domElement.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerUp);
    this.domElement.addEventListener('wheel', this.handleWheel, { passive: false });
  }

  public dispose(): void {
    this.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerUp);
    this.domElement.removeEventListener('wheel', this.handleWheel);
  }
}
