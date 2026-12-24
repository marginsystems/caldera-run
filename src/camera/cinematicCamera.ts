import { REMIX } from '../remix.config.ts';
import { directorPose, SWEEP_SECONDS } from './director.ts';
import * as THREE from 'three';
import type { CrawlerState } from '../sim/crawlerSim.ts';
import { clamp, lerp, smoothstep, stepSpring, wrapAngle, type SpringAxis } from '../sim/math.ts';
import { raycastWorld, terrainHeightAt, type RayHit } from '../sim/worldLayout.ts';

export type CameraMode = 'chase' | 'bogie' | 'tactical' | 'director' | 'cab';

export const CAMERA_MODE_LABELS: Record<CameraMode, string> = {
  chase: 'Hero Chase',
  bogie: 'Low Bogie',
  tactical: 'Tactical 3/4',
  director: 'AAA Director',
  cab: 'Flight Deck',
};

const MODE_ORDER: readonly CameraMode[] = ['chase', 'bogie', 'tactical', 'director', 'cab'];

/**
 * AAA Spring-Gimbal Cinematic Camera Controller:
 * - Critically-damped 2nd-order spring physics on camera position, look target, orbit inertia & dynamic Dutch bank roll
 * - Exact raycastWorld line-of-sight pull-in so canyon rocks, arches, or gallery pillars NEVER block the crawler!
 * - Telephoto FOV breathing with speed + velocity rule-of-thirds composition framing
 */
export class CinematicCamera {
  mode: CameraMode = 'chase';
  private targetYawOffset = 0.68;
  private targetPitchOffset = 0.42;
  private targetZoom = 1.0;

  private orbitYawSmooth = 0.68;
  private orbitPitchSmooth = 0.42;
  private zoomSmooth = 1.0;

  private dragId: number | null = null; // one finger orbits; a second one must not yank the view
  private lastPointerX = 0;
  private lastPointerY = 0;
  private idleSinceDrag = 10;

  private readonly posX: SpringAxis = { x: 0, v: 0 };
  private readonly posY: SpringAxis = { x: 0, v: 0 };
  private readonly posZ: SpringAxis = { x: 0, v: 0 };
  private readonly lookX: SpringAxis = { x: 0, v: 0 };
  private readonly lookY: SpringAxis = { x: 0, v: 0 };
  private readonly lookZ: SpringAxis = { x: 0, v: 0 };
  private readonly bankRoll: SpringAxis = { x: 0, v: 0 };

  private readonly desiredPos = new THREE.Vector3();
  private readonly desiredLook = new THREE.Vector3();
  private readonly upVec = new THREE.Vector3(0, 1, 0);
  private readonly rayScratch: RayHit = {
    hit: false, t: 0, x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0,
    ar: 0, ag: 0, ab: 0, er: 0, eg: 0, eb: 0,
  };

  private smoothedYaw = Math.PI;
  private initialized = false;
  private directorTimer = 0;

  constructor(canvas: HTMLCanvasElement) {
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || this.dragId !== null) return;
      this.dragId = e.pointerId;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      this.idleSinceDrag = 0;
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.dragId) return;
      const dx = e.clientX - this.lastPointerX;
      const dy = e.clientY - this.lastPointerY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      this.targetYawOffset = wrapAngle(this.targetYawOffset - dx * 0.0058);
      this.targetPitchOffset = clamp(this.targetPitchOffset + dy * 0.0046, -0.02, 1.02);
      this.idleSinceDrag = 0;
    });
    const endDrag = (e: PointerEvent) => {
      if (e.pointerId === this.dragId) this.dragId = null;
    };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
    canvas.addEventListener('lostpointercapture', endDrag);
    window.addEventListener('blur', () => { this.dragId = null; });
    document.addEventListener('visibilitychange', () => { this.dragId = null; });
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.targetZoom = clamp(this.targetZoom * (1 + Math.sign(e.deltaY) * 0.08), 0.58, 1.75);
    }, { passive: false });
  }

  cycleMode(): CameraMode {
    const idx = MODE_ORDER.indexOf(this.mode);
    this.mode = MODE_ORDER[(idx + 1) % MODE_ORDER.length]!;
    this.directorTimer = 0;
    if (this.mode === 'chase') {
      // Cut back to chase without springing through the cab from a front view.
      this.initialized = false;
      this.orbitYawSmooth = 0.68;
      this.orbitPitchSmooth = 0.42;
      this.targetYawOffset = 0.68;
      this.targetPitchOffset = 0.42;
    } else if (this.mode === 'bogie') {
      this.targetYawOffset = 1.24;
      this.targetPitchOffset = 0.08;
    } else if (this.mode === 'tactical') {
      this.targetYawOffset = 0.72;
      this.targetPitchOffset = 0.54;
    }
    return this.mode;
  }

  setOrbit(yawOffset: number, pitchOffset: number, zoom = 1.0): void {
    this.targetYawOffset = this.orbitYawSmooth = yawOffset;
    this.targetPitchOffset = this.orbitPitchSmooth = pitchOffset;
    this.targetZoom = this.zoomSmooth = zoom;
    this.initialized = false;
  }

  snapTo(state: CrawlerState, camera: THREE.PerspectiveCamera): void {
    this.smoothedYaw = state.yaw;
    this.initialized = false;
    this.update(state, camera, 1 / 60, 0);
  }

  update(state: CrawlerState, camera: THREE.PerspectiveCamera, dt: number, elapsed: number): void {
    if (this.mode === 'cab') {
      camera.quaternion.set(state.qx,state.qy,state.qz,state.qw);
      camera.position.set(-.60,1.67,8.45).applyQuaternion(camera.quaternion);
      camera.position.x += state.x;
      camera.position.y += state.y;
      camera.position.z += state.z;
      camera.rotateX(-.04);
      camera.fov = 21;
      camera.updateProjectionMatrix();
      return;
    }
    const safeDt = Math.min(dt, 0.05);
    this.idleSinceDrag += safeDt;

    // Silky cinema-gimbal damping on mouse orbit & zoom
    const gimbalAlpha = 1 - Math.exp(-11.0 * safeDt);
    this.orbitYawSmooth = wrapAngle(this.orbitYawSmooth + wrapAngle(this.targetYawOffset - this.orbitYawSmooth) * gimbalAlpha);
    this.orbitPitchSmooth = lerp(this.orbitPitchSmooth, this.targetPitchOffset, gimbalAlpha);
    this.zoomSmooth = lerp(this.zoomSmooth, this.targetZoom, gimbalAlpha);

    if (!this.initialized) {
      this.smoothedYaw = state.yaw;
    } else {
      const yawDiff = wrapAngle(state.yaw - this.smoothedYaw);
      this.smoothedYaw = wrapAngle(this.smoothedYaw + yawDiff * (1 - Math.exp(-2.8 * safeDt)));
    }

    let orbitYaw = this.smoothedYaw + Math.PI + this.orbitYawSmooth;
    let orbitPitch = this.orbitPitchSmooth;
    let dist = 22.5 * this.zoomSmooth;
    let targetFov = 39;
    let lookAhead = clamp(state.forwardSpeed * 0.24, -2.0, 5.2);
    let lookYOffset = 0.4;
    const inGallery = smoothstep(34, 24, Math.abs(state.z + 23));

    if (this.mode === 'chase') {
      dist = lerp(REMIX.camera.distance, 17.6, inGallery) * this.zoomSmooth;
      const boostFov = state.boosting ? 5.8 : 0;
      targetFov = lerp(REMIX.camera.fov, 45, inGallery) + clamp(Math.abs(state.forwardSpeed) * 0.16, 0, 4.4) + boostFov;
      if (inGallery > 0.25 && this.idleSinceDrag > 1.6) {
        this.targetYawOffset = lerp(this.targetYawOffset, 0.34, Math.min(1, safeDt * 1.6));
        this.targetPitchOffset = lerp(this.targetPitchOffset, 0.14, Math.min(1, safeDt * 1.6));
      }
    } else if (this.mode === 'bogie') {
      dist = 15.6 * this.zoomSmooth;
      targetFov = 33;
      lookAhead = 0.35;
      lookYOffset = -0.82;
    } else if (this.mode === 'tactical') {
      dist = 30.5 * this.zoomSmooth;
      targetFov = 37;
      lookAhead = 4.6;
    } else if (this.mode === 'director') {
      this.directorTimer = (this.directorTimer + safeDt) % SWEEP_SECONDS;
      const pose = directorPose(this.directorTimer, camera.aspect, inGallery);
      orbitYaw = this.smoothedYaw + Math.PI + pose.yaw;
      orbitPitch = pose.pitch;
      dist = pose.distance;
      targetFov = pose.fov;
      lookAhead = pose.lead;
      lookYOffset = -0.42;
    }

    const cp = Math.cos(orbitPitch);
    const sp = Math.sin(orbitPitch);
    const ox = Math.sin(orbitYaw) * cp * dist;
    const oy = sp * dist + 1.45;
    const oz = Math.cos(orbitYaw) * cp * dist;

    this.desiredPos.set(state.x + ox, state.y + oy, state.z + oz);

    // Line-of-sight raycast pull-in against terrain & concrete gallery walls/pillars!
    const pivotY = state.y + 1.1;
    const rdx = this.desiredPos.x - state.x;
    const rdy = this.desiredPos.y - pivotY;
    const rdz = this.desiredPos.z - state.z;
    const rLen = Math.hypot(rdx, rdy, rdz);
    if (rLen > 1.5) {
      const hit = raycastWorld(
        state.x, pivotY, state.z,
        rdx / rLen, rdy / rLen, rdz / rLen,
        rLen,
        this.rayScratch,
      );
      if (hit && this.rayScratch.t < rLen - 0.6) {
        const safeT = Math.max(8.5, this.rayScratch.t - 1.15);
        const ratio = safeT / rLen;
        this.desiredPos.set(state.x + rdx * ratio, pivotY + rdy * ratio, state.z + rdz * ratio);
      }
    }

    const groundAtCam = terrainHeightAt(this.desiredPos.x, this.desiredPos.z);
    if (this.desiredPos.y < groundAtCam + 1.65) {
      this.desiredPos.y = groundAtCam + 1.65;
    }
    if (this.desiredPos.z < 5.5 && this.desiredPos.z > -51.5) {
      this.desiredPos.x = clamp(this.desiredPos.x, -15.2, 7.2);
      this.desiredPos.y = Math.min(this.desiredPos.y, 12.2);
    }

    // Rule-of-thirds velocity lead + lateral cornering lead
    const fx = Math.sin(state.yaw);
    const fz = Math.cos(state.yaw);
    const rx = fz;
    const rz = -fx;
    const latLead = clamp(-state.yawRate * 2.2, -1.8, 1.8);

    this.desiredLook.set(
      state.x + fx * lookAhead + rx * latLead,
      state.y + lookYOffset,
      state.z + fz * lookAhead + rz * latLead,
    );

    if (!this.initialized) {
      this.posX.x = this.desiredPos.x; this.posX.v = 0;
      this.posY.x = this.desiredPos.y; this.posY.v = 0;
      this.posZ.x = this.desiredPos.z; this.posZ.v = 0;
      this.lookX.x = this.desiredLook.x; this.lookX.v = 0;
      this.lookY.x = this.desiredLook.y; this.lookY.v = 0;
      this.lookZ.x = this.desiredLook.z; this.lookZ.v = 0;
      this.bankRoll.x = 0; this.bankRoll.v = 0;
      this.initialized = true;
    } else {
      // Critically-damped horizontal follow + floating heavy vertical gimbal so you visibly
      // SEE the 55-ton pod heave slowly at 0.45 Hz, compress deeply into its coilovers, and rebound!
      const pFreq = this.mode === 'bogie' ? 8.2 : 5.4;
      stepSpring(this.posX, this.desiredPos.x, pFreq, 0.94, safeDt);
      stepSpring(this.posY, this.desiredPos.y, pFreq * 0.48, 0.90, safeDt);
      stepSpring(this.posZ, this.desiredPos.z, pFreq, 0.94, safeDt);

      stepSpring(this.lookX, this.desiredLook.x, 9.4, 0.95, safeDt);
      stepSpring(this.lookY, this.desiredLook.y, 4.2, 0.90, safeDt);
      stepSpring(this.lookZ, this.desiredLook.z, 9.4, 0.95, safeDt);

      const targetBank = clamp(-state.yawRate * state.forwardSpeed * 0.0045, -0.042, 0.042);
      stepSpring(this.bankRoll, targetBank, 5.5, 0.92, safeDt);
    }

    const shakeAmt = state.cameraImpulse * 0.19;
    const sx = Math.sin(elapsed * 41.0) * shakeAmt;
    const sy = Math.cos(elapsed * 53.0) * shakeAmt;

    // Subtle cinema Dutch horizon bank roll into corners
    this.upVec.set(Math.sin(this.bankRoll.x), Math.cos(this.bankRoll.x), 0);
    camera.up.copy(this.upVec);
    camera.position.set(this.posX.x + sx, this.posY.x + sy, this.posZ.x);
    camera.lookAt(this.lookX.x, this.lookY.x, this.lookZ.x);

    if (Math.abs(camera.fov - targetFov) > 0.04) {
      camera.fov = lerp(camera.fov, targetFov, 1 - Math.exp(-4.5 * safeDt));
      camera.updateProjectionMatrix();
    }
  }
}
