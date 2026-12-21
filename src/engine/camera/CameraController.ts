import * as THREE from 'three';
import type { BodyId, CameraMode, ScaleMode } from '../../types/cosmos';
import type { EphemerisFrame, Vec3D } from '../astronomy/Ephemeris';
import { AutoRoamDirector, enforceCollisionSafety } from './AutoRoamDirector';

function smootherstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * c * (c * (c * 6 - 15) + 10);
}

/**
 * Cinema-grade Floating-Origin Camera Controller:
 * - Completely decoupled from TimeEngine (moving/orbiting/flying never affects astronomy time)
 * - Smooth damped orbital controls (mouse drag, scroll wheel, touch orbit + pinch zoom)
 * - Smooth cubic-eased flights to any clicked celestial body or Solar System Panorama
 * - Seamless zero-jump handoff into and out of AutoRoamDirector
 * - Floating-Origin Float64 anchoring eliminates Float32 GPU jitter even at 30 AU in Astronomical Scale
 */
export class CameraController {
  public readonly roamDirector = new AutoRoamDirector();

  private mode: CameraMode = 'free';
  private focusBody: BodyId | null = 'earth';

  // Orbital spherical state relative to current anchor (`anchorWorld`)
  private anchorWorld: Vec3D = { x: 0, y: 0, z: 0 };
  private theta = 0.85; // azimuth
  private phi = 1.32; // polar from +Y
  private radius = 5.6;

  private targetTheta = 0.85;
  private targetPhi = 1.32;
  private targetRadius = 5.6;

  // Current Float64 world pose
  private camWorld: Vec3D = { x: 0, y: 0, z: 10 };
  private lookWorld: Vec3D = { x: 0, y: 0, z: 0 };

  // Smooth flight transition state
  private flightElapsed = 0;
  private flightDuration = 2.0;
  private flightStartCam: Vec3D = { x: 0, y: 0, z: 0 };
  private flightStartLook: Vec3D = { x: 0, y: 0, z: 0 };
  private flightEndBody: BodyId | null = 'earth';
  private flightEndTheta = 0.85;
  private flightEndPhi = 1.32;
  private flightEndRadius = 5.6;

  // Pointer & touch gesture tracking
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
    this.attachEvents();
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
   * Positions camera cleanly on initial launch framing Earth's sunlit crescent & twilight city lights!
   */
  public initializeAtEarth(frame: EphemerisFrame): void {
    if (this.initialized) return;
    this.initialized = true;
    this.focusBody = 'earth';
    const earth = frame.earth;
    this.anchorWorld = { ...earth.worldPos };

    // Choose azimuth slightly toward Earth's sunlit twilight side so day, ocean glint,
    // sunrise terminator, AND glowing city lights are all visible on the very first frame!
    const sunAz = Math.atan2(earth.trueSunDir.z, earth.trueSunDir.x);
    this.theta = sunAz + 1.08;
    this.phi = 1.32;
    this.radius = earth.worldRadius * 3.15;

    this.targetTheta = this.theta;
    this.targetPhi = this.phi;
    this.targetRadius = this.radius;

    this.lookWorld = { ...this.anchorWorld };
    this.camWorld = this.sphericalToWorld(this.anchorWorld, this.radius, this.theta, this.phi);
  }

  /**
   * Smoothly flies the camera to inspect a celestial body along a curved sunlit framing angle.
   */
  public flyToBody(id: BodyId, frame: EphemerisFrame): void {
    if (this.mode === 'roam') {
      this.roamDirector.stop();
    }
    const target = frame[id];
    const sunAz =
      id === 'sun' ? 0.8 : Math.atan2(target.trueSunDir.z, target.trueSunDir.x) + 0.72;

    const distMult =
      id === 'sun'
        ? 4.2
        : id === 'saturn'
          ? 4.8
          : id === 'jupiter'
            ? 3.7
            : id === 'earth'
              ? 3.1
              : id === 'uranus'
                ? 3.8
                : 3.0;

    this.flightStartCam = { ...this.camWorld };
    this.flightStartLook = { ...this.lookWorld };
    this.flightEndBody = id;
    this.flightEndTheta = sunAz;
    this.flightEndPhi = id === 'saturn' ? 1.18 : 1.32;
    this.flightEndRadius = target.worldRadius * distMult;
    this.flightElapsed = 0;
    this.flightDuration = 2.1;
    this.focusBody = id;
    this.mode = 'transition';
  }

  /**
   * Smoothly pulls out to a sweeping Solar System Overview panorama.
   */
  public flyToOverview(frame: EphemerisFrame, scaleMode: ScaleMode): void {
    if (this.mode === 'roam') {
      this.roamDirector.stop();
    }
    this.flightStartCam = { ...this.camWorld };
    this.flightStartLook = { ...this.lookWorld };
    this.flightEndBody = null;
    this.flightEndTheta = this.theta + 0.35;
    this.flightEndPhi = 0.92;
    this.flightEndRadius = scaleMode === 'viewing' ? 235 : 52000;
    this.flightElapsed = 0;
    this.flightDuration = 2.4;
    this.focusBody = null;
    this.anchorWorld = { ...frame.sun.worldPos };
    this.mode = 'transition';
  }

  /**
   * Rescales viewing radius smoothly when toggling between Viewing Scale and Astronomical Scale
   * so the focused body maintains the exact same apparent screen size!
   */
  public onScaleModeChanged(oldFrame: EphemerisFrame, newFrame: EphemerisFrame, newScale: ScaleMode): void {
    const bodyId = this.focusBody;
    if (bodyId) {
      const oldR = oldFrame[bodyId].worldRadius;
      const newR = newFrame[bodyId].worldRadius;
      const ratio = newR / Math.max(oldR, 1e-9);
      this.radius *= ratio;
      this.targetRadius *= ratio;
      this.anchorWorld = { ...newFrame[bodyId].worldPos };
      this.lookWorld = { ...this.anchorWorld };
      this.camWorld = this.sphericalToWorld(this.anchorWorld, this.radius, this.theta, this.phi);
    } else {
      const newDist = newScale === 'viewing' ? 235 : 52000;
      this.radius = newDist;
      this.targetRadius = newDist;
      this.anchorWorld = { ...newFrame.sun.worldPos };
      this.lookWorld = { ...this.anchorWorld };
      this.camWorld = this.sphericalToWorld(this.anchorWorld, this.radius, this.theta, this.phi);
    }

    // If auto-roam is running, smoothly re-anchor it to the new scale without jarring jumps
    if (this.mode === 'roam') {
      this.roamDirector.start(this.camWorld, this.lookWorld, this.focusBody);
    }
  }

  /**
   * Enters idle Auto-Roam seamlessly from the EXACT current camera pose.
   */
  public enterAutoRoam(): void {
    if (this.mode === 'roam') return;
    this.mode = 'roam';
    this.roamDirector.start(this.camWorld, this.lookWorld, this.focusBody);
  }

  /**
   * Immediately exits Auto-Roam upon user input, retaining the EXACT current viewpoint,
   * celestial target, and universe time with zero jump!
   */
  public exitAutoRoamSeamlessly(frame: EphemerisFrame): void {
    if (this.mode !== 'roam') return;
    const roamFocus = this.roamDirector.getFocusedBody();
    this.roamDirector.stop();
    this.mode = 'free';

    this.focusBody = roamFocus;
    this.anchorWorld = roamFocus ? { ...frame[roamFocus].worldPos } : { ...frame.sun.worldPos };

    // Convert current world camera position into spherical coords around the current anchor
    // so dragging & zooming resumes continuously from the exact pixel on screen!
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

  /**
   * Updates camera pose and writes camera-relative Floating-Origin coordinates into the Three.js Camera.
   */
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
      const res = this.roamDirector.update(dt, frame, scaleMode);
      this.camWorld = res.cam;
      this.lookWorld = res.target;
      this.focusBody = res.focusBody;
    } else if (this.mode === 'transition') {
      this.flightElapsed += dt;
      const u = smootherstep(this.flightElapsed / this.flightDuration);
      const endAnchor = this.flightEndBody ? frame[this.flightEndBody].worldPos : frame.sun.worldPos;
      const endCam = this.sphericalToWorld(
        endAnchor,
        this.flightEndRadius,
        this.flightEndTheta,
        this.flightEndPhi,
      );

      // Gentle arc lift for sweeping spaceflight feel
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
        x: this.flightStartLook.x + (endAnchor.x - this.flightStartLook.x) * u,
        y: this.flightStartLook.y + (endAnchor.y - this.flightStartLook.y) * u,
        z: this.flightStartLook.z + (endAnchor.z - this.flightStartLook.z) * u,
      };

      this.camWorld = enforceCollisionSafety(this.camWorld, frame);

      if (this.flightElapsed >= this.flightDuration) {
        this.mode = 'free';
        this.anchorWorld = { ...endAnchor };
        this.theta = this.flightEndTheta;
        this.targetTheta = this.flightEndTheta;
        this.phi = this.flightEndPhi;
        this.targetPhi = this.flightEndPhi;
        this.radius = this.flightEndRadius;
        this.targetRadius = this.flightEndRadius;
      }
    } else {
      // Free damped orbital exploration following focused body in real time
      const anchor = this.focusBody ? frame[this.focusBody].worldPos : frame.sun.worldPos;
      const minR = this.focusBody
        ? frame[this.focusBody].worldRadius * (this.focusBody === 'sun' ? 1.8 : 1.38)
        : scaleMode === 'viewing'
          ? 24
          : 400;
      const maxR = scaleMode === 'viewing' ? 680 : 480000;

      this.targetRadius = THREE.MathUtils.clamp(this.targetRadius, minR, maxR);
      this.targetPhi = THREE.MathUtils.clamp(this.targetPhi, 0.08, Math.PI - 0.08);

      // Exponential smoothing independent of frame rate
      const damp = 1 - Math.exp(-9.5 * dt);
      this.theta += (this.targetTheta - this.theta) * damp;
      this.phi += (this.targetPhi - this.phi) * damp;
      this.radius += (this.targetRadius - this.radius) * damp;

      // Smoothly converge lookWorld toward focused body anchor (prevents snap after exiting off-center roam!)
      const anchorDamp = 1 - Math.exp(-5.0 * dt);
      this.anchorWorld = { ...anchor };
      this.lookWorld.x += (anchor.x - this.lookWorld.x) * anchorDamp;
      this.lookWorld.y += (anchor.y - this.lookWorld.y) * anchorDamp;
      this.lookWorld.z += (anchor.z - this.lookWorld.z) * anchorDamp;

      this.camWorld = this.sphericalToWorld(this.lookWorld, this.radius, this.theta, this.phi);
      this.camWorld = enforceCollisionSafety(this.camWorld, frame);
    }

    // Apply Floating-Origin coordinates to Three.js camera (lookWorld sits at GPU origin (0,0,0)!)
    camera.position.set(
      this.camWorld.x - this.lookWorld.x,
      this.camWorld.y - this.lookWorld.y,
      this.camWorld.z - this.lookWorld.z,
    );
    camera.lookAt(0, 0, 0);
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
      if (this.mode === 'transition') {
        this.mode = 'free';
      }
    }

    const sensitivity = 0.0052;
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
