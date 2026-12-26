import { REMIX } from '../remix.config.ts';
import {whips,whipReach} from './shell.ts';
import cadManifest from '../vehicle/cadManifest.json' with { type: 'json' };
import { clamp, lerp, stepSpring, wrapAngle, type SpringAxis } from './math.ts';
import {
  initRapierPhysics,
  quatToEulerYXZ,
  RAPIER_RIG_SPEC,
  RapierCrawlerRig,
} from './rapierEngine.ts';
import { collisionHeightAt, spineSlopeX, spineX, terrainMeshHeightAt } from './worldLayout.ts';

export { initRapierPhysics };

export type UnitKind = 'wheel' | 'bogie';

export interface SuspensionSpec {
  readonly id: string;
  readonly kind: UnitKind;
  readonly side: -1 | 1; // -1 left (-X), +1 right (+X)
  readonly localX: number; // lateral offset from hull center
  readonly localZ: number; // longitudinal offset (+Z = front, -Z = rear)
  readonly mountY: number; // hull attachment height relative to chassis origin
  /** Static equilibrium ride length below mountY */
  readonly restLength: number;
  /** Unloaded free spring length */
  readonly freeLength: number;
  readonly minLength: number;
  readonly maxLength: number;
  readonly contactRadius: number;
  readonly trackHalfSpan: number; // 0 for wheels, >0 for dual-sprocket pitching bogies
  readonly steerRatio: number; // +1 front steer, -0.32 rear counter-steer, 0 fixed
  readonly unsprungMass: number;
  readonly stiffness: number;
  readonly bumpDamping: number;
  readonly reboundDamping: number;
  readonly tireStiffness: number;
  readonly tireDamping: number;
  readonly maxTireDeflection: number;
  readonly damping: number;
}

/**
 * 8 independent heavy suspension assemblies with mathematically verified OpenCASCADE clearances!
 */
export const CRAWLER_ENVELOPE = {
  hullMinY: 0.08,
  hullHalfWidth: 1.92,
  wheelHalfWidth: 0.63,
  ladderMinZ: -0.49,
  ladderMaxZ: -0.09,
  ladderMinY: 0.28,
  airlockMinZ: 0.06,
  airlockMaxZ: 0.86,
  bogieHalfSpan: 0.86,
  bogieSprocketRadius: 0.44,
  bogieCleatHeight: 0.06,
  bogieTrackHalfWidth: 0.45,
} as const;

/**
 * Shared architectural linkage geometry driven directly from OpenCASCADE B-Rep `cadManifest.json`.
 */
export const BOGIE_LINKAGE_SPEC = {
  outerArmX: cadManifest.bogie.outer_arm_x,
  outerArmPivotY: cadManifest.bogie.outer_arm_pivot_y,
  outerArmPivotAbsZ: cadManifest.bogie.outer_arm_pivot_abs_z,
  outerArmHalfWidth: cadManifest.bogie.outer_arm_half_width,
  outerArmL1: cadManifest.bogie.outer_arm_l1,
  outerArmL2: cadManifest.bogie.outer_arm_l2,
  outerArmKneeRadius: cadManifest.bogie.outer_arm_knee_radius,
  innerStrutX: cadManifest.bogie.inner_strut_x,
  innerStrutPivotY: cadManifest.bogie.inner_strut_pivot_y,
  innerStrutPivotAbsZ: cadManifest.bogie.inner_strut_pivot_abs_z,
  innerStrutRadius: cadManifest.bogie.inner_strut_spring_major_r + cadManifest.bogie.inner_strut_spring_wire_r,
  wheelArmPivotX: cadManifest.wheel.arm_pivot_x,
  wheelArmPivotY: cadManifest.wheel.arm_pivot_y,
  wheelArmPivotAbsZ: cadManifest.wheel.arm_pivot_abs_z,
  wheelArmL1: cadManifest.wheel.arm_l1,
  wheelArmL2: cadManifest.wheel.arm_l2,
  wheelPortalOffsetX: cadManifest.wheel.portal_offset_x,
} as const;

/**
 * Exact analytical 2-bar planar IK in the chassis (Y, Z) plane (1:1 match with `cad/cr07_params.py`).
 */
export function solve2BarIkYZ(
  p0Y: number,
  p0Z: number,
  p2Y: number,
  p2Z: number,
  l1: number,
  l2: number,
  bendZSign: number,
): { y: number; z: number } {
  const dy = p2Y - p0Y;
  const dz = p2Z - p0Z;
  const d = Math.hypot(dy, dz);
  const maxReach = (l1 + l2) * 0.998;
  const minReach = Math.abs(l1 - l2) + 0.02;
  const dc = Math.max(minReach, Math.min(maxReach, d));

  const a = (l1 * l1 - l2 * l2 + dc * dc) / (2 * dc);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  const invD = 1 / Math.max(1e-9, d);
  const uy = dy * invD;
  const uz = dz * invD;

  const ny1 = -uz, nz1 = uy;
  const ny2 = uz, nz2 = -uy;
  const pick1 = nz1 * bendZSign >= nz2 * bendZSign;
  const ny = pick1 ? ny1 : ny2;
  const nz = pick1 ? nz1 : nz2;

  return {
    y: p0Y + a * uy + h * ny,
    z: p0Z + a * uz + h * nz,
  };
}

/**
 * Articulated Rapier3D Multi-Body Suspension Specs matching OpenCASCADE CAD 1:1.
 * Real physics runs inside `RapierCrawlerRig` (Revolute swing-axles + Prismatic hydraulic bogies + Trimesh).
 */
export const SUSPENSION_SPECS: readonly SuspensionSpec[] = [
  {
    id: 'FL', kind: 'wheel', side: -1, localX: -3.44, localZ: 6.10, mountY: -0.15,
    restLength: 1.71, freeLength: 3.16, minLength: 1.48, maxLength: 3.05, contactRadius: 1.56,
    trackHalfSpan: 0, steerRatio: 1.0,
    unsprungMass: 960, stiffness: 32000, bumpDamping: 8500, reboundDamping: 8500, damping: 8500,
    tireStiffness: 350000, tireDamping: 20000, maxTireDeflection: 0.165,
  },
  {
    id: 'FR', kind: 'wheel', side: 1, localX: 3.44, localZ: 6.10, mountY: -0.15,
    restLength: 1.71, freeLength: 3.16, minLength: 1.48, maxLength: 3.05, contactRadius: 1.56,
    trackHalfSpan: 0, steerRatio: 1.0,
    unsprungMass: 960, stiffness: 32000, bumpDamping: 8500, reboundDamping: 8500, damping: 8500,
    tireStiffness: 350000, tireDamping: 20000, maxTireDeflection: 0.165,
  },
  {
    id: 'ML1', kind: 'bogie', side: -1, localX: -2.06, localZ: 2.10, mountY: -0.35,
    restLength: 2.60, freeLength: 4.10, minLength: 1.42, maxLength: 4.98, contactRadius: 0.50,
    trackHalfSpan: 0.86, steerRatio: 0,
    unsprungMass: 520, stiffness: 12200, bumpDamping: 16500, reboundDamping: 1200, damping: 6800,
    tireStiffness: 650000, tireDamping: 24000, maxTireDeflection: 0.04,
  },
  {
    id: 'MR1', kind: 'bogie', side: 1, localX: 2.06, localZ: 2.10, mountY: -0.35,
    restLength: 2.60, freeLength: 4.10, minLength: 1.42, maxLength: 4.98, contactRadius: 0.50,
    trackHalfSpan: 0.86, steerRatio: 0,
    unsprungMass: 520, stiffness: 12200, bumpDamping: 16500, reboundDamping: 1200, damping: 6800,
    tireStiffness: 650000, tireDamping: 24000, maxTireDeflection: 0.04,
  },
  {
    id: 'ML2', kind: 'bogie', side: -1, localX: -2.06, localZ: -2.10, mountY: -0.35,
    restLength: 2.60, freeLength: 4.10, minLength: 1.42, maxLength: 4.98, contactRadius: 0.50,
    trackHalfSpan: 0.86, steerRatio: 0,
    unsprungMass: 520, stiffness: 12200, bumpDamping: 16500, reboundDamping: 1200, damping: 6800,
    tireStiffness: 650000, tireDamping: 24000, maxTireDeflection: 0.04,
  },
  {
    id: 'MR2', kind: 'bogie', side: 1, localX: 2.06, localZ: -2.10, mountY: -0.35,
    restLength: 2.60, freeLength: 4.10, minLength: 1.42, maxLength: 4.98, contactRadius: 0.50,
    trackHalfSpan: 0.86, steerRatio: 0,
    unsprungMass: 520, stiffness: 12200, bumpDamping: 16500, reboundDamping: 1200, damping: 6800,
    tireStiffness: 650000, tireDamping: 24000, maxTireDeflection: 0.04,
  },
  {
    id: 'RL', kind: 'wheel', side: -1, localX: -3.44, localZ: -6.10, mountY: -0.15,
    restLength: 1.71, freeLength: 3.16, minLength: 1.48, maxLength: 3.05, contactRadius: 1.56,
    trackHalfSpan: 0, steerRatio: -0.32,
    unsprungMass: 960, stiffness: 32000, bumpDamping: 8500, reboundDamping: 8500, damping: 8500,
    tireStiffness: 350000, tireDamping: 20000, maxTireDeflection: 0.165,
  },
  {
    id: 'RR', kind: 'wheel', side: 1, localX: 3.44, localZ: -6.10, mountY: -0.15,
    restLength: 1.71, freeLength: 3.16, minLength: 1.48, maxLength: 3.05, contactRadius: 1.56,
    trackHalfSpan: 0, steerRatio: -0.32,
    unsprungMass: 960, stiffness: 32000, bumpDamping: 8500, reboundDamping: 8500, damping: 8500,
    tireStiffness: 350000, tireDamping: 20000, maxTireDeflection: 0.165,
  },
];

export interface SuspensionUnitState {
  readonly spec: SuspensionSpec;
  /** Current strut extension below hull mount (meters, read directly from Rapier3D!) */
  length: number;
  lengthVel: number;
  wheelVelUp: number;
  /** Exact simulated hull-local 3D hub coordinates directly from Rapier3D rigid body */
  localPosX: number;
  localPosY: number;
  localPosZ: number;
  /** Exact simulated swing-axle camber tilt around local Z (radians, from Rapier3D revolute joint!) */
  camberAngle: number;
  /** Real pneumatic rubber deflection driven by Rapier contact force (meters) */
  tireDeflection: number;
  /** Real normal load supported by this wheel/bogie (Newtons) */
  normalForce: number;
  /** Normalized compression 0 (full droop) .. 1 (full bump) for HUD travel bars */
  compression: number;
  /** Whether the unit is touching terrain/boulders in Rapier3D */
  grounded: boolean;
  /** Independent pitch angle (radians) of tracked bogie directly from Rapier3D hinge */
  bogiePitch: number;
  bogiePitchVel: number;
  /** Steering yaw angle (radians) for corner wheels directly from Rapier3D steering joint */
  steerAngle: number;
  /** Cumulative rolling angle / tread offset integrated from Rapier3D angular velocity */
  spinPhase: number;
  /** World-space contact patch position from Rapier3D contact manifold */
  contactX: number;
  contactY: number;
  contactZ: number;
  /** World-space contact surface normal from Rapier3D contact manifold */
  contactNx: number;
  contactNy: number;
  contactNz: number;
  /** Downward impact impulse on touch for camera shake & dust bursts */
  impact: number;
}

export function wheelLiftLimit(speed: number) {
  return clamp((4 - speed) / 2, 0, 1);
}

export interface ControlInput {
  throttle: number; // -1..1
  steer: number; // -1 (left)..1 (right)
  brake: boolean;
  guided: boolean;
  boost?: boolean;
  tracksDown?: boolean;
  sharedDrive?: boolean;
  manualTravel?: number;
  wheelLift?: number;
  sampleBrake?: boolean;
  parkBrake?: boolean;
  fullLift?: boolean;
  leftJack?: boolean;
  rightJack?: boolean;
  kneel?: number;
}

export interface AntennaState {
  reach:number;
  pitch: SpringAxis;
  roll: SpringAxis;
}

export interface CrawlerState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** Exact 3D orientation quaternion directly from Rapier3D hull rigid body */
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  /** Derived YXZ heading yaw/pitch/roll in radians (yaw=0 faces +Z, yaw=PI faces -Z) */
  yaw: number;
  yawRate: number;
  pitch: number;
  pitchRate: number;
  roll: number;
  rollRate: number;
  forwardSpeed: number;
  steerAngle: number;
  gear: 'D' | 'R' | 'N';
  manualAim: boolean;
  turretYaw: number;
  turretPitch: number;
  units: SuspensionUnitState[];
  antennas: AntennaState[];
  cameraImpulse: number;
  boostFuel: number;
  boosting: boolean;
  trackAssist: number;
  wheelLift: number;
  trackTravel: number;
  trackDrive: boolean;
  sharedDrive: boolean;
  readonly playerHydraulics: boolean;
  driveThrottle: number;
  braking: boolean;
  turretRecoil: number;
  /** Live Rapier3D WASM multi-body physics rig driving this vehicle */
  readonly rapierRig: RapierCrawlerRig;
}

export const BOOST_READY = .25;

export const CRAWLER_CONFIG = {
  hullMass: RAPIER_RIG_SPEC.hullMass,
  pitchInertia: RAPIER_RIG_SPEC.hullInertia.x,
  rollInertia: RAPIER_RIG_SPEC.hullInertia.z,
  yawInertia: RAPIER_RIG_SPEC.hullInertia.y,
  gravity: -RAPIER_RIG_SPEC.gravityY,
  maxForwardSpeed: RAPIER_RIG_SPEC.maxDriveSpeed,
  maxBoostSpeed: RAPIER_RIG_SPEC.maxBoostSpeed,
  maxReverseSpeed: RAPIER_RIG_SPEC.maxReverseSpeed,
  maxSteer: 0.44,
  hullClearance: 2.30,
} as const;

function syncStateFromRapier(state: CrawlerState, dt: number): void {
  const rig = state.rapierRig;
  const ht = rig.hullBody.translation();
  const hq = rig.hullBody.rotation();
  const hlv = rig.hullBody.linvel();
  const hav = rig.hullBody.angvel();

  state.x = ht.x;
  state.y = ht.y;
  state.z = ht.z;
  state.vx = hlv.x;
  state.vy = hlv.y;
  state.vz = hlv.z;
  state.qx = hq.x;
  state.qy = hq.y;
  state.qz = hq.z;
  state.qw = hq.w;

  const euler = quatToEulerYXZ(hq);
  state.yaw = euler.yaw;
  state.pitch = euler.pitch;
  state.roll = euler.roll;

  const b = crawlerBasis(state.yaw, state.pitch, state.roll);
  state.forwardSpeed = hlv.x * b.fx + hlv.y * b.fy + hlv.z * b.fz;
  state.yawRate = hav.x * b.ux + hav.y * b.uy + hav.z * b.uz;
  state.pitchRate = hav.x * b.rx + hav.y * b.ry + hav.z * b.rz;
  state.rollRate = hav.x * b.fx + hav.y * b.fy + hav.z * b.fz;

  for (let i = 0; i < state.units.length; i++) {
    const u = state.units[i]!;
    const s = u.spec;
    const tel = rig.telemetry[i]!;
    const prevLen = u.length;
    const prevPitch = u.bogiePitch;

    u.grounded = tel.grounded;
    u.length = clamp(tel.length, s.minLength, s.maxLength);
    u.lengthVel = dt > 1e-5 ? (u.length - prevLen) / dt : 0;
    u.localPosX = tel.localPosX;
    u.localPosY = tel.localPosY;
    u.localPosZ = tel.localPosZ;
    u.camberAngle = tel.camberAngle;
    u.steerAngle = tel.steerAngle;
    u.bogiePitch = tel.bogiePitch;
    u.bogiePitchVel = dt > 1e-5 ? (u.bogiePitch - prevPitch) / dt : 0;
    u.spinPhase = tel.spinPhase;
    u.normalForce = tel.normalForce;
    u.tireDeflection = tel.tireDeflection;
    u.contactX = tel.contactX;
    u.contactY = tel.contactY;
    u.contactZ = tel.contactZ;
    u.contactNx = tel.contactNx;
    u.contactNy = tel.contactNy;
    u.contactNz = tel.contactNz;
    u.impact = tel.impact;
    u.compression = clamp(1 - (u.length - s.minLength) / (s.maxLength - s.minLength), 0, 1);
  }
}

/** Sample the highest terrain/boulder point under all 8 wheels/bogies so teleports NEVER spawn underground! */
function safeSpawnHullY(tx: number, tz: number, yaw: number): number {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  let maxGroundY = terrainMeshHeightAt(tx, tz);
  for (const s of SUSPENSION_SPECS) {
    const wx = tx + cy * s.localX + sy * s.localZ;
    const wz = tz - sy * s.localX + cy * s.localZ;
    const gh = Math.max(terrainMeshHeightAt(wx, wz), collisionHeightAt(wx, wz));
    if (gh > maxGroundY) maxGroundY = gh;
  }
  return maxGroundY + 3.85;
}

export function createCrawlerState(startZ = 152, playerHydraulics = false): CrawlerState {
  const startX = spineX(startZ);
  const startYaw = Math.PI + Math.atan2(-spineSlopeX(startZ), 1);
  const startY = safeSpawnHullY(startX, startZ, startYaw);

  const specs = playerHydraulics ? SUSPENSION_SPECS : SUSPENSION_SPECS.map(s =>
    s.kind === "bogie" ? {...s, maxLength:4.08} : s);
  const rapierRig = new RapierCrawlerRig(specs, startX, startY, startZ, startYaw);
  rapierRig.teleportTo(startX, startY, startZ, startYaw, playerHydraulics ? 0 : undefined);

  const units: SuspensionUnitState[] = specs.map((spec) => ({
    spec,
    length: spec.restLength,
    lengthVel: 0,
    wheelVelUp: 0,
    localPosX: spec.localX,
    localPosY: spec.mountY - spec.restLength,
    localPosZ: spec.localZ,
    camberAngle: 0,
    tireDeflection: spec.kind === 'wheel' ? 0.105 : 0.02,
    normalForce: 0,
    compression: 0.5,
    grounded: true,
    bogiePitch: 0,
    bogiePitchVel: 0,
    steerAngle: 0,
    spinPhase: 0,
    contactX: startX,
    contactY: startY - spec.restLength - spec.contactRadius,
    contactZ: startZ,
    contactNx: 0,
    contactNy: 1,
    contactNz: 0,
    impact: 0,
  }));

  const antennas: AntennaState[] = whips.map(w=>({
    reach:w[3],
    pitch: { x: 0, v: 0 },
    roll: { x: 0, v: 0 },
  }));

  const state: CrawlerState = {
    x: startX,
    y: startY,
    z: startZ,
    vx: 0,
    vy: 0,
    vz: 0,
    qx: 0,
    qy: Math.sin(startYaw * 0.5),
    qz: 0,
    qw: Math.cos(startYaw * 0.5),
    yaw: startYaw,
    yawRate: 0,
    pitch: 0,
    pitchRate: 0,
    roll: 0,
    rollRate: 0,
    forwardSpeed: 0,
    steerAngle: 0,
    gear: 'D',
    manualAim: false,
    turretYaw: 0,
    turretPitch: 0.04,
    units,
    antennas,
    cameraImpulse: 0,
    boostFuel: 1.0,
    boosting: false,
    trackAssist: 0,
    wheelLift: 0, trackTravel: 0, trackDrive: false, sharedDrive: false,
    playerHydraulics,
    driveThrottle: 0,
    braking: false,
    turretRecoil: 0,
    rapierRig,
  };

  syncStateFromRapier(state, 1 / 120);
  state.cameraImpulse = 0;
  return state;
}

export function teleportCrawlerToZ(state: CrawlerState, targetZ: number): void {
  const tx = spineX(targetZ);
  const slope = spineSlopeX(targetZ);
  const yaw = Math.PI + Math.atan2(-slope, 1);
  const ty = safeSpawnHullY(tx, targetZ, yaw);
  state.trackAssist = 0;
  state.driveThrottle = 0;
  state.braking = false;
  state.boosting = false;
  state.turretYaw=state.turretRecoil=0;state.turretPitch=.04;
  state.wheelLift = 0;
  state.rapierRig.teleportTo(tx, ty, targetZ, yaw, state.playerHydraulics ? state.trackTravel : undefined);
  syncStateFromRapier(state, 1 / 120);
  state.steerAngle = 0;
  state.cameraImpulse = 0;
}

export function recoverCrawler(state: CrawlerState): void {
  const clampedZ = clamp(state.z, -190, 618);
  teleportCrawlerToZ(state, clampedZ);
}

export function slewTurret(s: CrawlerState, yaw: number, pitch: number, dt: number): void {
  const turn = dt * Math.PI * .6; // 108 degrees/s
  const tilt = dt * Math.PI * .3;
  s.rapierRig.shell.aim(s,s.turretYaw+clamp(wrapAngle(yaw-s.turretYaw),-turn,turn),
    s.turretPitch+clamp(clamp(pitch,-.68,.35)-s.turretPitch,-tilt,tilt),s.turretRecoil);
}

export function triggerTurretRecoil(state: CrawlerState, axis: {x:number; y:number; z:number}): void {
  const hull = state.rapierRig.hullBody;
  const kick = -hull.mass() * REMIX.pulse.recoil;
  const com = hull.worldCom();
  hull.applyImpulseAtPoint({x: axis.x * kick, y: axis.y * kick, z: axis.z * kick},
    {x: com.x, y: com.y + 1.45, z: com.z}, true);
  state.rapierRig.shell.aim(state,state.turretYaw,state.turretPitch,1);
  state.cameraImpulse = Math.max(state.cameraImpulse, 0.55);
}

export interface CrawlerBasis {
  readonly rx: number;
  readonly ry: number;
  readonly rz: number;
  readonly ux: number;
  readonly uy: number;
  readonly uz: number;
  readonly fx: number;
  readonly fy: number;
  readonly fz: number;
}

/**
 * Compute world transform basis vectors (right, up, forward) from yaw/pitch/roll (YXZ order).
 */
export function crawlerBasis(yaw: number, pitch: number, roll: number): CrawlerBasis {
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const cr = Math.cos(roll), sr = Math.sin(roll);

  const fx = sy * cp;
  const fy = -sp;
  const fz = cy * cp;

  const rx = cy * cr + sy * sp * sr;
  const ry = cp * sr;
  const rz = -sy * cr + cy * sp * sr;

  const ux = -cy * sr + sy * sp * cr;
  const uy = cp * cr;
  const uz = sy * sr + cy * sp * cr;

  return { rx, ry, rz, ux, uy, uz, fx, fy, fz };
}

export interface GroundClearanceAudit {
  readonly maxWheelPenetration: number;
  readonly maxBogiePenetration: number;
  readonly maxHullPenetration: number;
  readonly maxGroundedGap: number;
  readonly worstUnitId: string;
}

const HULL_BELLY_POINTS: readonly (readonly [number, number, number])[] = [
  [-1.75, 0.18, -6.5],
  [1.75, 0.18, -6.5],
  [-1.75, 0.18, 0.0],
  [1.75, 0.18, 0.0],
  [-1.75, 0.18, 6.5],
  [1.75, 0.18, 6.5],
];

/**
 * Real Rapier3D Ground Clearance Auditor: verifies actual simulated rigid-body wheel hubs,
 * bogie pods, and hull belly directly against exact rendered terrain triangles!
 */
export function auditCrawlerGroundClearance(state: CrawlerState): GroundClearanceAudit {
  const rig = state.rapierRig;
  const b = crawlerBasis(state.yaw, state.pitch, state.roll);
  let maxWheelPen = 0;
  let maxBogiePen = 0;
  let maxHullPen = 0;
  let maxGroundedGap = 0;
  let worstUnitId = 'none';

  for (const w of rig.wheels) {
    const u = state.units[w.unitIndex]!;
    const bp = w.wheelBody.translation();
    const cq = w.wheelCollider.rotation();
    // Exact 3D cylinder axis (+Y of collider rotated by world collider quaternion cq)
    const ax = 2 * (cq.x * cq.y - cq.w * cq.z);
    const ay = 1 - 2 * (cq.x * cq.x + cq.z * cq.z);
    const az = 2 * (cq.y * cq.z + cq.w * cq.x);
    // Unit radial perpendicular to cylinder axis pointing maximally downward (-Y)
    let rx = ay * ax;
    let ry = -1 + ay * ay;
    let rz = ay * az;
    const rLen = Math.hypot(rx, ry, rz) || 1;
    rx /= rLen;
    ry /= rLen;
    rz /= rLen;

    const coreHalfW = RAPIER_RIG_SPEC.wheelHalfWidth - RAPIER_RIG_SPEC.wheelBorderRadius;
    const coreRad = RAPIER_RIG_SPEC.wheelColliderRadius - RAPIER_RIG_SPEC.wheelBorderRadius;
    const borderR = RAPIER_RIG_SPEC.wheelBorderRadius;

    // Sample 5 points across the actual tilted 3D rounded tire footprint against exact terrain triangles!
    for (let si = -2; si <= 2; si++) {
      const s = (si / 2) * coreHalfW;
      const px = bp.x + ax * s + rx * coreRad;
      const py = bp.y + ay * s + ry * coreRad - borderR;
      const pz = bp.z + az * s + rz * coreRad;
      const gh = terrainMeshHeightAt(px, pz);
      const pen = Math.max(0, gh - py);
      if (pen > maxWheelPen) {
        maxWheelPen = pen;
        worstUnitId = w.id;
      }
    }
    if (u.grounded) {
      const gap = rig.telemetry[w.unitIndex]!.contactGap;
      if (gap > maxGroundedGap) maxGroundedGap = gap;
    }
  }

  for (const bg of rig.bogies) {
    const u = state.units[bg.unitIndex]!;
    const bp = bg.bogieBody.translation();
    const bq = bg.bogieBody.rotation();
    // Exact 3D bogie forward (+Z) and down (-Y) vectors in world space
    const fx = 2 * (bq.x * bq.z + bq.w * bq.y);
    const fy = 2 * (bq.y * bq.z - bq.w * bq.x);
    const fz = 1 - 2 * (bq.x * bq.x + bq.y * bq.y);
    const ux = 2 * (bq.x * bq.y - bq.w * bq.z);
    const uy = 1 - 2 * (bq.x * bq.x + bq.z * bq.z);
    const uz = 2 * (bq.y * bq.z + bq.w * bq.x);

    for (const s of [-0.86, 0, 0.86]) {
      const px = bp.x + fx * s - ux * 0.50;
      const py = bp.y + fy * s - uy * 0.50;
      const pz = bp.z + fz * s - uz * 0.50;
      const gh = terrainMeshHeightAt(px, pz);
      const pen = Math.max(0, gh - py);
      if (pen > maxBogiePen) {
        maxBogiePen = pen;
        if (pen > maxWheelPen) worstUnitId = bg.id;
      }
    }
    if (u.grounded) {
      const gap = rig.telemetry[bg.unitIndex]!.contactGap;
      if (gap > maxGroundedGap) maxGroundedGap = gap;
    }
  }

  for (const bp of HULL_BELLY_POINTS) {
    const px = state.x + b.rx * bp[0] + b.ux * bp[1] + b.fx * bp[2];
    const py = state.y + b.ry * bp[0] + b.uy * bp[1] + b.fy * bp[2];
    const pz = state.z + b.rz * bp[0] + b.uz * bp[1] + b.fz * bp[2];
    const pen = Math.max(0, terrainMeshHeightAt(px, pz) - py);
    if (pen > maxHullPen) maxHullPen = pen;
  }

  return {
    maxWheelPenetration: maxWheelPen,
    maxBogiePenetration: maxBogiePen,
    maxHullPenetration: maxHullPen,
    maxGroundedGap,
    worstUnitId,
  };
}

export function stepCrawler(state: CrawlerState, input: ControlInput, dt: number): void {
  let throttle = input.throttle;
  let steerInput = input.steer;
  const brake = input.brake || !!input.parkBrake || (input.guided && state.z <= -174);

  // Guided pure-pursuit autopilot along the canyon spine (lines up smoothly for Spillway Gallery portal!)
  if (input.guided && state.z > -174) {
    const lookAheadZ = clamp(state.z - 25, -188, 618);
    const portalLead = clamp(1 - Math.abs(state.z - 8) / 52, 0, 1);
    const goalX = lerp(spineX(lookAheadZ), -4.0, portalLead * 0.90);
    const toX = goalX - state.x;
    const toZ = lookAheadZ - state.z;
    const desiredYaw = Math.atan2(toX, toZ);
    const err = wrapAngle(desiredYaw - state.yaw);
    steerInput = clamp(-err * 2.1 + state.yawRate * 0.35, -1, 1);

    const inGallery = Math.abs(state.z + 23) < 34;
    const targetSpeed = inGallery ? 14.8 : REMIX.drive.cruiseSpeed - Math.abs(err) * 4.0;
    throttle = clamp((targetSpeed - state.forwardSpeed) * 0.42 + 0.46, -0.3, 1.0);
  } else if (input.guided) {
    throttle = 0;
    steerInput = 0;
  }

  // Overdrive Turbo Boost management (Shift)
  const wantsBoost = Boolean(input.boost) && !brake && !input.guided && throttle >= 0;
  // A spent pack must bank a useful burst before re-engaging. A single
  // threshold used to strobe the jets, FOV and torque on alternate ticks.
  if (wantsBoost && (state.boosting ? state.boostFuel > 0 : state.boostFuel >= BOOST_READY)) {
    state.boosting = true;
    state.boostFuel = Math.max(0, state.boostFuel - dt * REMIX.drive.boostDrain);
  } else {
    state.boosting = false;
    state.boostFuel = Math.min(1, state.boostFuel + dt * REMIX.drive.boostRefill);
  }

  // Full leverage to 2 m/s, fading to ordinary drive by 5 m/s. Needs track contact.
  const trackContact = state.units.some((u) => u.grounded && u.spec.kind === 'bogie');
  state.trackDrive = !!input.tracksDown;
  state.sharedDrive = !!input.sharedDrive && state.trackDrive;
  const speed = Math.hypot(state.vx, state.vz);
  const slow = speed < 3;
  // Fade out extra preload between 2 and 4 m/s. Hold the setting while coring.
  const lift = input.kneel || input.boost ? 0 : clamp(input.wheelLift ?? 0, 0, 1) * wheelLiftLimit(speed);
  if (!input.sampleBrake) state.wheelLift += clamp(lift - state.wheelLift, -dt * .75, dt * .5);
  const pivot = throttle === 0 && !brake ? .24 * Math.abs(steerInput) : 0;
  const preset = input.tracksDown ? .45 + pivot : 0;
  // Override the ram command independently of which drivetrain receives power.
  const target = input.fullLift && input.tracksDown && slow ? 1
    : input.manualTravel === undefined ? preset : clamp(input.manualTravel, 0, slow ? 1 : .45);
  if (!input.sampleBrake) state.trackTravel += clamp(target - state.trackTravel, -dt, dt);
  state.trackAssist = input.tracksDown && trackContact && !input.guided && !brake && !input.boost
    ? clamp((5 - Math.hypot(state.vx, state.vy, state.vz)) / 3, 0, 1) : 0;
  state.driveThrottle = brake ? 0 : throttle;
  state.braking = brake;
  const prevForwardSpeed = state.forwardSpeed;

  // Execute real Rapier3D WASM multi-body physics step!
  const stepRes = state.rapierRig.step(
    { throttle, steer: steerInput, brake, sampleBrake:input.sampleBrake || input.parkBrake, boost: state.boosting, trackAssist: state.trackAssist, trackDrive: input.tracksDown, sharedDrive: input.sharedDrive,
      crawl: state.wheelLift > 0 && !input.boost,
      wheelLift: state.wheelLift, leftJack:input.leftJack, rightJack:input.rightJack,
      travel: state.playerHydraulics || input.tracksDown !== undefined ? state.trackTravel : undefined, kneel: input.kneel },
    dt,
  );
  state.steerAngle = stepRes.steerAngle;
  syncStateFromRapier(state, dt);

  if (state.forwardSpeed < -0.5) state.gear = 'R';
  else state.gear = 'D';

  const longAccel = (state.forwardSpeed - prevForwardSpeed) / Math.max(dt, 1e-4);
  const latAccel = state.forwardSpeed * state.yawRate;

  // Secondary motion: roof whip antennas swaying with real Rapier3D acceleration & pitch/roll velocity!
  for (let i = 0; i < state.antennas.length; i++) {
    const ant = state.antennas[i]!;
    const freq = 9.5 + i * 1.4;
    const damp = 0.24 + i * 0.03;
    const targetP = clamp(-longAccel * 0.022 - state.pitchRate * 0.32, -0.45, 0.45);
    const targetR = clamp(-latAccel * 0.025 + state.rollRate * 0.32, -0.45, 0.45);
    stepSpring(ant.pitch, targetP, freq, damp, dt);
    stepSpring(ant.roll, targetR, freq * 1.05, damp, dt);
    ant.reach=whipReach(state.rapierRig.world,state.rapierRig.hullBody,i,ant.pitch.x,ant.roll.x);
  }

  // Return to the forward rest position when the pointer leaves.
  state.rapierRig.shell.aim(state,
    state.manualAim ? state.turretYaw : state.turretYaw + clamp(-state.turretYaw,-1.2*dt,1.2*dt),
    state.manualAim ? state.turretPitch : lerp(state.turretPitch,clamp(-state.pitch*.65+.05,-.15,.25),Math.min(1,dt*4)),
    Math.max(0,state.turretRecoil*Math.exp(-9.5*dt)-dt*.15));
  state.cameraImpulse = Math.max(state.cameraImpulse * Math.exp(-6.5 * dt), stepRes.maxImpact);
}
