import { REMIX } from '../remix.config.ts';
import {BasaltContacts} from './basaltContacts.ts';
import {Vector3} from 'three';
import {Shell,shellGroups,attach,segment,mount,Struts} from './shell.ts';
import {arch,hoops,Jack} from './recovery.ts';
import RAPIER from '@dimforge/rapier3d-compat';
import { clamp, wrapAngle } from './math.ts';
import { buildTerrainHeightfieldData, getWorldBoulders, spineX, WORLD_ARCH } from './worldLayout.ts';

let _rapierReady = false;
let _rapierInitPromise: Promise<void> | null = null;

/**
 * Initialize the Rapier3D WebAssembly physics kernel once (works identically in browser & Node.js tests).
 */
export async function initRapierPhysics(): Promise<void> {
  if (_rapierReady) return;
  if (!_rapierInitPromise) {
    _rapierInitPromise = Promise.resolve(RAPIER.init()).then(() => {
      _rapierReady = true;
    });
  }
  await _rapierInitPromise;
}

export function isRapierReady(): boolean {
  return _rapierReady;
}

// Collision group bitmasks: (membership << 16) | filter
// World = group 0 (0x0001), interacts with all (0xFFFF)
// Tyres and track belts (2) see the softened wheel surfaces (1).
// Shell (4) sees terrain and architecture (1), plus full basalt (8).
const GROUP_WORLD = 0x0001_ffff;
const GROUP_VEHICLE = 0x0002_0001;

// Exact 20 unit vertices of a regular dodecahedron (circumradius = 1.0, matching THREE.DodecahedronGeometry!)
const PHI = (1 + Math.sqrt(5)) * 0.5;
const INV_PHI = 1 / PHI;
const INV_SQRT3 = 1 / Math.sqrt(3);
const DODEC_UNIT_VERTS: readonly (readonly [number, number, number])[] = [
  [1, 1, 1], [1, 1, -1], [1, -1, 1], [1, -1, -1],
  [-1, 1, 1], [-1, 1, -1], [-1, -1, 1], [-1, -1, -1],
  [0, INV_PHI, PHI], [0, INV_PHI, -PHI], [0, -INV_PHI, PHI], [0, -INV_PHI, -PHI],
  [INV_PHI, PHI, 0], [INV_PHI, -PHI, 0], [-INV_PHI, PHI, 0], [-INV_PHI, -PHI, 0],
  [PHI, 0, INV_PHI], [PHI, 0, -INV_PHI], [-PHI, 0, INV_PHI], [-PHI, 0, -INV_PHI],
].map(([x, y, z]) => [x! * INV_SQRT3, y! * INV_SQRT3, z! * INV_SQRT3] as const);

export interface QuatXYZW {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface Vec3XYZ {
  x: number;
  y: number;
  z: number;
}

function quatFromYaw(yaw: number): QuatXYZW {
  const half = yaw * 0.5;
  return { x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) };
}

function quatConj(q: QuatXYZW): QuatXYZW {
  return { x: -q.x, y: -q.y, z: -q.z, w: q.w };
}

function quatMul(a: QuatXYZW, b: QuatXYZW): QuatXYZW {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

function rotateVecByQuat(v: Vec3XYZ, q: QuatXYZW): Vec3XYZ {
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + (q.y * tz - q.z * ty),
    y: v.y + q.w * ty + (q.z * tx - q.x * tz),
    z: v.z + q.w * tz + (q.x * ty - q.y * tx),
  };
}

/**
 * Convert quaternion to Three.js 'YXZ' Euler angles (yaw, pitch, roll) matching `crawlerBasis()`.
 */
export function quatToEulerYXZ(q: QuatXYZW): { yaw: number; pitch: number; roll: number } {
  // Rotation matrix columns for YXZ:
  // m12 = 2(yz - wx) = -sin(pitch)
  // m02 = 2(xz + wy) = sin(yaw)*cos(pitch)
  // m22 = 1 - 2(x^2 + y^2) = cos(yaw)*cos(pitch)
  // m10 = 2(xy + wz) = cos(pitch)*sin(roll)
  // m11 = 1 - 2(x^2 + z^2) = cos(pitch)*cos(roll)
  const m12 = 2 * (q.y * q.z - q.w * q.x);
  const pitch = Math.asin(clamp(-m12, -1, 1));
  const m02 = 2 * (q.x * q.z + q.w * q.y);
  const m22 = 1 - 2 * (q.x * q.x + q.y * q.y);
  const yaw = Math.atan2(m02, m22);
  const m10 = 2 * (q.x * q.y + q.w * q.z);
  const m11 = 1 - 2 * (q.x * q.x + q.z * q.z);
  const roll = Math.atan2(m10, m11);
  return { yaw, pitch, roll };
}

/** Mechanical constants for the Rapier3D articulated swing-axle & hydraulic bogie rig */
// Short-range field lab. See the README for the estimating assumptions.
export const payloadKg = {
  pressureShell:4400, crewSystems:900, geology:600, samples:300, crewAndStores:300,
  chassis:2800, powerAndCooling:3600, guardsAndJacks:1100,
};
export const RAPIER_RIG_SPEC = {
  gravityY: -REMIX.drive.gravity,
  substepDt: 1 / 120,
  hullMass: Object.values(payloadKg).reduce((a,b)=>a+b,0),
  hullComY: -0.12,
  hullInertia: { x: 295000, y: 275000, z: 165000 }, // low COM + heavy roll inertia keeps pod rock-solid even on big drops!
  // Swing-axle geometry matching central ribbed differential & wide splayed low-slung muscular stance (3.44 m):
  diffPivotAbsX: 0.68,
  diffPivotY: -1.96,
  wheelRestAbsX: 3.44,
  wheelRestY: -1.86, // restLength = 1.71 m below mountY=-0.15 -> fierce low muscular crouch right over giant wheels!
  wheelArmDx: 2.76,
  wheelArmDy: 0.10,
  wheelSwingMass: 360,
  wheelSteerMass: 240,
  wheelBodyMass: 960,
  wheelRadius: 1.56,
  /** Physical Rapier collider radius = 1.43m (13cm inset = 10.5cm aired-down squash + 2.5cm soft-sand tread bite!) */
  wheelColliderRadius: 1.43,
  /** Generous 24cm balloon-tire shoulder bevel so wide tires roll cleanly onto dunes instead of perching on a square edge! */
  wheelBorderRadius: 0.24,
  wheelHalfWidth: 0.52,
  wheelSwingStiffness: 278000,
  wheelSwingDamping: 88000,
  wheelPreloadAngle: 0.395, // 72% hull weight at low squatted stance -> massive real tire grip & zero pogo bounce!
  wheelLiftAngle: .215, // Additional swing in radians inside the CAD droop stops.
  wheelMinSwingRad: -0.34, // deep droop down into dune troughs
  wheelMaxSwingRad: 0.135, // bump up cleanly inside wheel arches (respects minLength=1.48m!)
  // Mid-belly hydraulic prismatic + walking-beam hinge bogies (low muscular ride height + asymmetric valving!):
  bogieSliderMass: 180,
  bogieBodyMass: 520,
  bogieRestLength: 2.60, // bottom = -0.35 - 2.60 - 0.50 = -3.45 m (matches low wheel stance 1:1!)
  bogieFreeLength: 4.10, // keeps low squatted stance while hugging troughs!
  bogieStiffness: 12200,
  bogieDamping: 6800, // base damping (dynamically valved: 14500 bump / 2800 droop in stepSubstep!)
  bogiePitchStiffness: 2600,
  bogiePitchDamping: 1900,
  // Drive & steering targets (snappy, exhilarating 60-75 km/h nominal, 95-110 km/h Shift overdrive boost!):
  maxDriveSpeed: REMIX.drive.topSpeed,
  maxBoostSpeed: REMIX.drive.boostSpeed,
  maxReverseSpeed: REMIX.drive.reverseSpeed,
  wheelDriveMaxTorque: REMIX.drive.torque, // N*m per corner wheel -> crisp 0->65 km/h acceleration & effortless hill climbs!
  wheelBoostMaxTorque: REMIX.drive.boostTorque, // N*m per corner wheel on Shift boost -> launches cleanly off crests!
  wheelBrakeMaxTorque: 165000,
  bogieDriveThrust: 45000, // N tangential caterpillar thrust per grounded bogie
  bogieBoostThrust: 80000,
  boostJetThrust: REMIX.drive.boostThrust, // N rear overdrive thruster push matching visual exhaust plumes!
} as const;

export interface RapierWheelRig {
  readonly struts:Struts;
  readonly unitIndex: number;
  readonly id: string;
  readonly side: -1 | 1;
  readonly localZ: number;
  readonly mountY: number;
  readonly steerRatio: number;
  readonly swingBody: RAPIER.RigidBody;
  readonly steerBody: RAPIER.RigidBody;
  readonly wheelBody: RAPIER.RigidBody;
  readonly wheelCollider: RAPIER.Collider;
  readonly swingJoint: RAPIER.RevoluteImpulseJoint;
  readonly steerJoint: RAPIER.RevoluteImpulseJoint;
  readonly spinJoint: RAPIER.RevoluteImpulseJoint;
  // Live telemetry read directly from Rapier after each step:
  spinPhase: number;
  prevSteerAngle: number;
  prevSwingAngle: number;
  smoothedNormalForce: number;
  smoothedTireDeflection: number;
  smoothedContactNx: number;
  smoothedContactNy: number;
  smoothedContactNz: number;
}

export interface RapierBogieRig {
  readonly struts:Struts;
  readonly unitIndex: number;
  readonly id: string;
  readonly side: -1 | 1;
  readonly localX: number;
  readonly localZ: number;
  readonly mountY: number;
  readonly sliderBody: RAPIER.RigidBody;
  readonly bogieBody: RAPIER.RigidBody;
  readonly colliders: readonly RAPIER.Collider[];
  readonly prisJoint: RAPIER.PrismaticImpulseJoint;
  readonly pitchJoint: RAPIER.RevoluteImpulseJoint;
  spinPhase: number;
  smoothedNormalForce: number;
}

export interface RapierUnitTelemetry {
  readonly grounded: boolean;
  readonly length: number;
  readonly localPosX: number;
  readonly localPosY: number;
  readonly localPosZ: number;
  readonly camberAngle: number;
  readonly steerAngle: number;
  readonly bogiePitch: number;
  readonly spinPhase: number;
  readonly normalForce: number;
  readonly tireDeflection: number;
  readonly contactX: number;
  readonly contactY: number;
  readonly contactZ: number;
  readonly contactNx: number;
  readonly contactNy: number;
  readonly contactNz: number;
  readonly contactGap: number;
  readonly impact: number;
}

export interface RapierStepInput {
  readonly throttle: number; // -1..1
  readonly steer: number;    // -1 (left)..1 (right)
  readonly brake: boolean;
  readonly kneel?: number;
  readonly boost: boolean;
  readonly trackAssist?: number;
  readonly leftJack?: boolean;
  readonly rightJack?: boolean;
  readonly trackDrive?: boolean;
  readonly sharedDrive?: boolean;
  readonly sampleBrake?: boolean;
  readonly wheelLift?: number;
  readonly crawl?: boolean;
  readonly travel?: number;
}

/**
 * Full Rapier3D WASM Articulated Multi-Body Vehicle & Static Trimesh World!
 * - Exact rendered terrain trimesh + 1,200 climbable basalt boulder convex hulls + architecture cuboids
 * - 14t Hull + 4 Swing-Axle Cambered Motorized Round-Cylinder Wheels + 4 Hydraulic Prismatic Tracked Bogies
 * - Zero fake heightmap snapping, zero gPass teleports, zero horizontal camber glitches!
 */
export class RapierCrawlerRig {
  // Other dynamic vehicles must also stay supported during teleport settling.
  beforeWorldStep?: (dt:number) => void;
  readonly world: RAPIER.World;
  readonly hullBody: RAPIER.RigidBody;
  readonly hullCollider: RAPIER.Collider;
  readonly wheels: RapierWheelRig[] = [];
  readonly bogies: RapierBogieRig[] = [];
  readonly unitCount = 8;

  // Facing +Z with +Y up, the driver sees +X on the left.
  readonly shell:Shell;
  private basalt!:BasaltContacts;
  readonly jacks=[new Jack(1),new Jack(-1)];
  private liftBias = 0;
  private liftServo = 0;
  private steerSmooth = 0;
  private readonly prevGrounded: boolean[] = Array(8).fill(true);
  private readonly unitImpacts: number[] = Array(8).fill(0);
  readonly telemetry: RapierUnitTelemetry[] = [];

  constructor(
    specs: readonly {
      readonly id: string;
      readonly kind: 'wheel' | 'bogie';
      readonly side: -1 | 1;
      readonly localX: number;
      readonly localZ: number;
      readonly mountY: number;
      readonly minLength: number;
      readonly maxLength: number;
      readonly restLength: number;
      readonly contactRadius: number;
      readonly steerRatio: number;
    }[],
    startX: number,
    startY: number,
    startZ: number,
    startYaw: number,
  ) {
    if (!_rapierReady) {
      throw new Error('Rapier3D WASM not initialized. Call `await initRapierPhysics()` before creating crawler state.');
    }

    const cfg = RAPIER_RIG_SPEC;
    this.world = new RAPIER.World({ x: 0, y: cfg.gravityY, z: 0 });
    this.world.timestep = cfg.substepDt;
    this.world.numSolverIterations = 16;
    this.world.numInternalPgsIterations = 3;

    // 1) Static World Colliders: Exact Terrain Trimesh + Architecture + Climbable Boulders
    this.buildStaticWorld();

    // 2) Dynamic 14t Armored Research Pod Hull Rigid Body
    const q0 = quatFromYaw(startYaw);
    const hullDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(startX, startY, startZ)
      .setRotation(q0)
      .setCcdEnabled(true)
      .setLinearDamping(0.06)
      .setAngularDamping(0.32)
      .setAdditionalMassProperties(
        cfg.hullMass,
        { x: 0, y: cfg.hullComY, z: 0 },
        cfg.hullInertia,
        { x: 0, y: 0, z: 0, w: 1 },
      );
    this.hullBody = this.world.createRigidBody(hullDesc);

    const hullColDesc = RAPIER.ColliderDesc.roundCuboid(1.805, .745, 6.66, .31)
      .setTranslation(0, 1.135, 0)
      .setDensity(0)
      .setFriction(0.22)
      .setRestitution(0.05)
      .setCollisionGroups(shellGroups);
    this.hullCollider = this.world.createCollider(hullColDesc, this.hullBody);

    for(const z of hoops) for(let i=1;i<arch.length;i++){
      const [x,y]=arch[i-1], [u,v]=arch[i];
      const angle=Math.atan2(x-u,v-y)/2;
      this.world.createCollider(RAPIER.ColliderDesc.capsule(Math.hypot(x-u,y-v)/2,.095)
        .setTranslation((x+u)/2,(y+v)/2,z)
        .setRotation({x:0,y:0,z:Math.sin(angle),w:Math.cos(angle)})
        .setDensity(0).setFriction(.46).setCollisionGroups(shellGroups),this.hullBody);
    }
    this.shell=new Shell(this.world,this.hullBody);
    this.jacks.forEach(j=>j.install(this.world,this.hullBody));
    // 3) Build All 4 Swing-Axle Wheels & 4 Hydraulic Tracked Bogies with Real Rapier Joints!
    const cylRotZ90: QuatXYZW = { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 };

    for (let i = 0; i < specs.length; i++) {
      const s = specs[i]!;
      this.telemetry.push({
        grounded: true,
        length: s.restLength,
        localPosX: s.localX,
        localPosY: s.mountY - s.restLength,
        localPosZ: s.localZ,
        camberAngle: s.kind === 'wheel' ? s.side * 0.05 : 0,
        steerAngle: 0,
        bogiePitch: 0,
        spinPhase: 0,
        normalForce: 0,
        tireDeflection: s.kind === 'wheel' ? 0.11 : 0.01,
        contactX: startX,
        contactY: startY - s.restLength - s.contactRadius,
        contactZ: startZ,
        contactNx: 0,
        contactNy: 1,
        contactNz: 0,
        contactGap: 0,
        impact: 0,
      });

      if (s.kind === 'wheel') {
        const localHub: Vec3XYZ = { x: s.side * cfg.wheelRestAbsX, y: cfg.wheelRestY, z: s.localZ };
        const wOff = rotateVecByQuat(localHub, q0);
        const wx = startX + wOff.x;
        const wy = startY + wOff.y;
        const wz = startZ + wOff.z;

        // 3a) Swing-Axle Carrier Body (pivoted at ribbed central differential!)
        const swingBody = this.world.createRigidBody(
          RAPIER.RigidBodyDesc.dynamic()
            .setTranslation(wx, wy, wz)
            .setRotation(q0)
            .setAdditionalMassProperties(
              cfg.wheelSwingMass,
              { x: 0, y: 0, z: 0 },
              { x: 140, y: 140, z: 140 },
              { x: 0, y: 0, z: 0, w: 1 },
            ),
        );
        attach(this.world,swingBody,segment(new Vector3(-s.side*cfg.wheelArmDx,-cfg.wheelArmDy,0),new Vector3(),.19));
        if(s.side>0){
          mount(this.world,this.hullBody,RAPIER.ColliderDesc.roundCuboid(.63,.35,.37,.095)
            .setTranslation(0,cfg.diffPivotY,s.localZ));
          mount(this.world,this.hullBody,RAPIER.ColliderDesc.capsule(.75,.23).setTranslation(0,-.91,s.localZ));
        }
        const swingData = RAPIER.JointData.revolute(
          { x: s.side * cfg.diffPivotAbsX, y: cfg.diffPivotY, z: s.localZ },
          { x: -s.side * cfg.wheelArmDx, y: -cfg.wheelArmDy, z: 0 },
          { x: 0, y: 0, z: 1 },
        );
        const swingJoint = this.world.createImpulseJoint(swingData, this.hullBody, swingBody, true) as RAPIER.RevoluteImpulseJoint;
        swingJoint.setContactsEnabled(false);
        if (s.side > 0) {
          swingJoint.setLimits(cfg.wheelMinSwingRad, cfg.wheelMaxSwingRad);
        } else {
          swingJoint.setLimits(-cfg.wheelMaxSwingRad, -cfg.wheelMinSwingRad);
        }
        swingJoint.configureMotorModel(RAPIER.MotorModel.ForceBased);
        swingJoint.configureMotorPosition(-s.side * cfg.wheelPreloadAngle, cfg.wheelSwingStiffness, cfg.wheelSwingDamping);

        // 3b) Steering Knuckle Body (pivoted around local Y at wheel hub!)
        const steerBody = this.world.createRigidBody(
          RAPIER.RigidBodyDesc.dynamic()
            .setTranslation(wx, wy, wz)
            .setRotation(q0)
            .setAdditionalMassProperties(
              cfg.wheelSteerMass,
              { x: 0, y: 0, z: 0 },
              { x: 90, y: 90, z: 90 },
              { x: 0, y: 0, z: 0, w: 1 },
            ),
        );
        const steerData = RAPIER.JointData.revolute({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
        const steerJoint = this.world.createImpulseJoint(steerData, swingBody, steerBody, true) as RAPIER.RevoluteImpulseJoint;
        steerJoint.setContactsEnabled(false);
        steerJoint.setLimits(-0.48, 0.48);
        steerJoint.configureMotorModel(RAPIER.MotorModel.ForceBased);
        steerJoint.configureMotorPosition(0, 420000, 32000);

        // 3c) Motorized Giant Planetary Wheel Body (RoundCylinder collider matching hero_wheel.glb 1:1!)
        const wheelBody = this.world.createRigidBody(
          RAPIER.RigidBodyDesc.dynamic()
            .setTranslation(wx, wy, wz)
            .setRotation(q0)
            .setCcdEnabled(true)
            .setAngularDamping(0.08)
            .setAdditionalMassProperties(
              cfg.wheelBodyMass,
              { x: 0, y: 0, z: 0 },
              { x: 680, y: 420, z: 420 },
              { x: 0, y: 0, z: 0, w: 1 },
            ),
        );
        const wheelColDesc = RAPIER.ColliderDesc.roundCylinder(
          cfg.wheelHalfWidth - cfg.wheelBorderRadius,
          cfg.wheelColliderRadius - cfg.wheelBorderRadius,
          cfg.wheelBorderRadius,
        )
          .setRotation(cylRotZ90)
          .setDensity(0)
          .setFriction(1.38)
          .setRestitution(0.03)
          .setCollisionGroups(GROUP_VEHICLE);
        const wheelCollider = this.world.createCollider(wheelColDesc, wheelBody);

        const spinData = RAPIER.JointData.revolute({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 });
        const spinJoint = this.world.createImpulseJoint(spinData, steerBody, wheelBody, true) as RAPIER.RevoluteImpulseJoint;
        spinJoint.setContactsEnabled(false);
        spinJoint.configureMotorModel(RAPIER.MotorModel.ForceBased);
        spinJoint.configureMotorVelocity(0, 22000);
        spinJoint.setMotorMaxForce(cfg.wheelDriveMaxTorque);

        this.wheels.push({
          struts:new Struts(this.world,this.hullBody,s.side,s.localZ,true),
          unitIndex: i,
          id: s.id,
          side: s.side,
          localZ: s.localZ,
          mountY: s.mountY,
          steerRatio: s.steerRatio,
          swingBody,
          steerBody,
          wheelBody,
          wheelCollider,
          swingJoint,
          steerJoint,
          spinJoint,
          spinPhase: 0,
          prevSteerAngle: 0,
          prevSwingAngle: 0,
          smoothedNormalForce: 34000,
          smoothedTireDeflection: 0.104,
          smoothedContactNx: 0,
          smoothedContactNy: 1,
          smoothedContactNz: 0,
        });
      } else {
        // 3d) Mid-Belly Tracked Bogie: Hydraulic Prismatic Slider + Walking-Beam Pitch Hinge!
        const localBogie: Vec3XYZ = { x: s.localX, y: s.mountY - cfg.bogieRestLength, z: s.localZ };
        const bOff = rotateVecByQuat(localBogie, q0);
        const bx = startX + bOff.x;
        const by = startY + bOff.y;
        const bz = startZ + bOff.z;

        const sliderBody = this.world.createRigidBody(
          RAPIER.RigidBodyDesc.dynamic()
            .setTranslation(bx, by, bz)
            .setRotation(q0)
            .setAdditionalMassProperties(
              cfg.bogieSliderMass,
              { x: 0, y: 0, z: 0 },
              { x: 90, y: 90, z: 90 },
              { x: 0, y: 0, z: 0, w: 1 },
            ),
        );
        const prisData = RAPIER.JointData.prismatic(
          { x: s.localX, y: s.mountY, z: s.localZ },
          { x: 0, y: 0, z: 0 },
          { x: 0, y: -1, z: 0 },
        );
        const prisJoint = this.world.createImpulseJoint(prisData, this.hullBody, sliderBody, true) as RAPIER.PrismaticImpulseJoint;
        prisJoint.setContactsEnabled(false);
        prisJoint.setLimits(s.minLength, s.maxLength);
        prisJoint.configureMotorModel(RAPIER.MotorModel.ForceBased);
        prisJoint.configureMotorPosition(cfg.bogieFreeLength, cfg.bogieStiffness, cfg.bogieDamping);

        const bogieBody = this.world.createRigidBody(
          RAPIER.RigidBodyDesc.dynamic()
            .setTranslation(bx, by, bz)
            .setRotation(q0)
            .setAdditionalMassProperties(
              cfg.bogieBodyMass,
              { x: 0, y: 0, z: 0 },
              { x: 340, y: 260, z: 180 },
              { x: 0, y: 0, z: 0, w: 1 },
            ),
        );
        const pitchData = RAPIER.JointData.revolute({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 });
        const pitchJoint = this.world.createImpulseJoint(pitchData, sliderBody, bogieBody, true) as RAPIER.RevoluteImpulseJoint;
        pitchJoint.setContactsEnabled(false);
        pitchJoint.setLimits(-0.44, 0.44);
        pitchJoint.configureMotorModel(RAPIER.MotorModel.ForceBased);
        pitchJoint.configureMotorPosition(0, cfg.bogiePitchStiffness, cfg.bogiePitchDamping);

        // Compound 3-part stadium caterpillar collider matching 30-shoe track belt (width 0.92m, R=0.50m + 14mm grouser, span 1.72m)!
        const colCenter = this.world.createCollider(
          RAPIER.ColliderDesc.roundCuboid(0.32, 0.374, 0.86, 0.14)
            .setDensity(0)
            .setFriction(0.06)
            .setRestitution(0.0)
            .setCollisionGroups(GROUP_VEHICLE),
          bogieBody,
        );
        const colFore = this.world.createCollider(
          RAPIER.ColliderDesc.roundCylinder(0.32, 0.374, 0.14)
            .setTranslation(0, 0, 0.86)
            .setRotation(cylRotZ90)
            .setDensity(0)
            .setFriction(0.06)
            .setRestitution(0.0)
            .setCollisionGroups(GROUP_VEHICLE),
          bogieBody,
        );
        const colAft = this.world.createCollider(
          RAPIER.ColliderDesc.roundCylinder(0.32, 0.374, 0.14)
            .setTranslation(0, 0, -0.86)
            .setRotation(cylRotZ90)
            .setDensity(0)
            .setFriction(0.06)
            .setRestitution(0.0)
            .setCollisionGroups(GROUP_VEHICLE),
          bogieBody,
        );

        this.bogies.push({
          struts:new Struts(this.world,this.hullBody,s.side,s.localZ,false),
          unitIndex: i,
          id: s.id,
          side: s.side,
          localX: s.localX,
          localZ: s.localZ,
          mountY: s.mountY,
          sliderBody,
          bogieBody,
          colliders: [colCenter, colFore, colAft],
          prisJoint,
          pitchJoint,
          spinPhase: 0,
          smoothedNormalForce: 20000,
        });
      }
    }
  }

  private buildStaticWorld(): void {
    // 1) Exact 1:1 Solid Volumetric Heightfield matching Rendered PlaneGeometry to < 0.02 mm!
    //    Solid underneath -> zero zero-thickness triangle misses, zero internal-edge snags, 3x faster!
    const hf = buildTerrainHeightfieldData();
    const terrainDesc = RAPIER.ColliderDesc.heightfield(
      hf.nrows,
      hf.ncols,
      hf.heights,
      { x: hf.scaleX, y: 1.0, z: hf.scaleZ },
    )
      .setTranslation(hf.centerX, 0, hf.centerZ)
      .setFriction(1.12)
      .setRestitution(0.02)
      .setCollisionGroups(GROUP_WORLD);
    this.basalt=new BasaltContacts(this.world,this.world.createCollider(terrainDesc));

    // 2) Exact Solid Architecture Boxes (Basalt Arch piers, Spillway Gallery walls & pillars, Spire Outpost)
    for (const box of WORLD_ARCH.boxes) {

      const hx = (box.maxX - box.minX) * 0.5;
      const hy = (box.maxY - box.minY) * 0.5;
      const hz = (box.maxZ - box.minZ) * 0.5;
      const cx = (box.minX + box.maxX) * 0.5;
      const cy = (box.minY + box.maxY) * 0.5;
      const cz = (box.minZ + box.maxZ) * 0.5;
      this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(hx, hy, hz)
          .setTranslation(cx, cy, cz)
          .setFriction(0.30)
          .setRestitution(0.08)
          .setCollisionGroups(GROUP_WORLD),
      );
    }

    for (const x of [-122, 122]) {
      this.world.createCollider(RAPIER.ColliderDesc.cuboid(2, 60, 440)
        .setTranslation(x, 20, 220).setCollisionGroups(GROUP_WORLD));
    }
    // Map end safety boundary walls (z = -205 and z = +650)
    this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(120, 40, 2).setTranslation(0, 10, -206).setCollisionGroups(GROUP_WORLD),
    );
    this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(120, 40, 2).setTranslation(0, 10, 650).setCollisionGroups(GROUP_WORLD),
    );

    // 3) Real 3D Smooth-Beveled Convex-Hull Basalt Boulders inside the driveable corridor
    //    (skip small <22cm surface cobbles that 3.12m aired-down tires swallow cleanly; bevel edges so bogies never snag!)
    const boulders = getWorldBoulders();
    const pts = new Float32Array(DODEC_UNIT_VERTS.length * 3);
    for (let i = 0; i < boulders.length; i++) {
      const b = boulders[i]!;
      if (b.boundH < 0.22) continue;
      if (Math.abs(b.x - spineX(b.z)) > 26) continue;

      const cx = Math.cos(b.rotX), sx = Math.sin(b.rotX);
      const cy = Math.cos(b.rotY), sy = Math.sin(b.rotY);
      const cz = Math.cos(b.rotZ), sz = Math.sin(b.rotZ);
      const scaleR = 0.45 * 0.80;
      for (let v = 0; v < DODEC_UNIT_VERTS.length; v++) {
        const uv = DODEC_UNIT_VERTS[v]!;
        const lx = uv[0] * b.sx * scaleR;
        const ly = uv[1] * b.sy * scaleR;
        const lz = uv[2] * b.sz * scaleR;
        const y1 = ly * cx - lz * sx;
        const z1 = ly * sx + lz * cx;
        const x2 = lx * cy + z1 * sy;
        const z2 = -lx * sy + z1 * cy;
        pts[v * 3] = x2 * cz - y1 * sz;
        pts[v * 3 + 1] = x2 * sz + y1 * cz;
        pts[v * 3 + 2] = z2;
      }

      // Rounded convex hull (6cm bevel) eliminates razor-edge undercut snagging while preserving real faceted rock climbing!
      const hullDesc = RAPIER.ColliderDesc.roundConvexHull(pts, 0.06) ?? RAPIER.ColliderDesc.convexHull(pts);
      if (hullDesc) {
        hullDesc
          .setTranslation(b.x, b.y - 0.03, b.z)
          .setFriction(0.95)
          .setRestitution(0.01)
          .setCollisionGroups(0x0001_fffb); // Exclude group 4, which uses the full rock.
        this.world.createCollider(hullDesc);
      }
    }
  }

  /** Cleanly teleport ALL 21 articulated rigid bodies to neutral equilibrium at (x, y, z, yaw). */
  teleportTo(x: number, y: number, z: number, yaw: number, travel?: number): void {
    const cfg = RAPIER_RIG_SPEC;
    const q0 = quatFromYaw(yaw);
    const zero = { x: 0, y: 0, z: 0 };

    this.hullBody.setTranslation({ x, y, z }, true);
    this.hullBody.setRotation(q0, true);
    this.hullBody.setLinvel(zero, true);
    this.hullBody.setAngvel(zero, true);
    this.liftServo = 0;
    this.shell.reset();
    this.jacks.forEach(j=>j.reset());
    this.steerSmooth = 0;

    for (const w of this.wheels) {
      const wOff = rotateVecByQuat({ x: w.side * cfg.wheelRestAbsX, y: cfg.wheelRestY, z: w.localZ }, q0);
      const pos = { x: x + wOff.x, y: y + wOff.y, z: z + wOff.z };
      for (const body of [w.swingBody, w.steerBody, w.wheelBody]) {
        body.setTranslation(pos, true);
        body.setRotation(q0, true);
        body.setLinvel(zero, true);
        body.setAngvel(zero, true);
      }
      w.steerJoint.configureMotorPosition(0, 420000, 32000);
      w.spinJoint.configureMotorVelocity(0, 22000);
      w.prevSteerAngle = 0;
      w.prevSwingAngle = 0;
      w.smoothedNormalForce = 34000;
      w.smoothedTireDeflection = 0.104;
      w.smoothedContactNx = 0;
      w.smoothedContactNy = 1;
      w.smoothedContactNz = 0;
    }

    for (const bg of this.bogies) {
      const bOff = rotateVecByQuat({ x: bg.localX, y: bg.mountY - cfg.bogieRestLength, z: bg.localZ }, q0);
      const pos = { x: x + bOff.x, y: y + bOff.y, z: z + bOff.z };
      for (const body of [bg.sliderBody, bg.bogieBody]) {
        body.setTranslation(pos, true);
        body.setRotation(q0, true);
        body.setLinvel(zero, true);
        body.setAngvel(zero, true);
      }
      bg.smoothedNormalForce = 20000;
    }

    for (let i = 0; i < 8; i++) {
      this.prevGrounded[i] = true;
      this.unitImpacts[i] = 0;
    }

    // Settle softly onto the exact Rapier trimesh surface
    for (let k = 0; k < 110; k++) {
      this.stepSubstep({ throttle: 0, steer: 0, brake: true, boost: false, travel }, cfg.substepDt);
    }
    this.hullBody.setLinvel(zero, true);
    this.hullBody.setAngvel(zero, true);
    for (const w of this.wheels) {
      w.wheelBody.setAngvel(zero, true);
    }
    this.readTelemetry(cfg.substepDt);
  }

  /** Step the real Rapier3D physics simulation by `dt` (substepped cleanly at 120 Hz). */
  step(input: RapierStepInput, dt: number): { maxImpact: number; steerAngle: number } {
    const cfg = RAPIER_RIG_SPEC;
    const substeps = Math.max(1, Math.min(8, Math.round(dt / cfg.substepDt)));
    const subDt = dt / substeps;
    this.world.timestep = subDt;

    let maxImpact = 0;
    for (let s = 0; s < substeps; s++) {
      const imp = this.stepSubstep(input, subDt);
      if (imp > maxImpact) maxImpact = imp;
    }
    return { maxImpact, steerAngle: this.steerSmooth };
  }

  private stepSubstep(input: RapierStepInput, dt: number): number {
    const cfg = RAPIER_RIG_SPEC;
    this.basalt.visit(this.world,this.hullBody.translation());
    // Expedition uses the passive suspension. Player rams have one second of travel.
    const travel = input.travel;
    const extension = travel === undefined ? 0 : travel * travel * (3 - 2 * travel);
    const kneel = clamp(input.kneel ?? 0, -0.5, 1);
    const assist = input.brake || input.boost ? 0 : clamp(input.trackAssist ?? 0, 0, 1);
    // Transfer weight from the corner tyres to the tracks for skid steering.
    const pivot = (input.throttle === 0 ? Math.abs(input.steer) : 0) * assist;
    const velocity=this.hullBody.linvel();
    const targetSteer = -input.steer * 0.44 / (1 + .003*(velocity.x**2+velocity.z**2));
    this.steerSmooth += (targetSteer - this.steerSmooth) * Math.min(1, dt * 6.5);

    const hq = this.hullBody.rotation();
    const hlv = this.hullBody.linvel();
    const hav = this.hullBody.angvel();
    const hullFwd = rotateVecByQuat({ x: 0, y: 0, z: 1 }, hq);
    const hullRight = rotateVecByQuat({ x: 1, y: 0, z: 0 }, hq);
    const hullUp = rotateVecByQuat({ x: 0, y: 1, z: 0 }, hq);
    const vFwd = hlv.x * hullFwd.x + hlv.y * hullFwd.y + hlv.z * hullFwd.z;

    const effThrottle = input.boost ? Math.max(input.throttle, 1.0) : input.throttle;
    // Low range targets tread speed, retaining torque and allowing gravity and slip.
    const topSpeed = input.crawl ? 1.7 : input.boost ? cfg.maxBoostSpeed : cfg.maxDriveSpeed;
    const reverseSpeed = input.crawl ? topSpeed : cfg.maxReverseSpeed;
    const targetSpeed = effThrottle >= 0 ? effThrottle * topSpeed : effThrottle * reverseSpeed;
    const targetOmega = targetSpeed / cfg.wheelColliderRadius;
    const split = input.trackDrive && input.sharedDrive ? .5 : 1;
    // One bus, four motors per bank. Torque limits still govern at stall.
    const watts = (input.boost ? 9000000 : 6000000) * split / 4;
    const maxTorque = input.boost ? cfg.wheelBoostMaxTorque : cfg.wheelDriveMaxTorque;

    // 1) Drive & Steer All 4 Motorized Swing-Axle Wheels + Gentle Grounded Anti-Roll Coupling!
    // Read current swing angles for real anti-roll stabilization between FL/FR (0,1) and RL/RR (2,3)
    const lift = clamp(input.wheelLift ?? 0, 0, 1);
    // Ramp hydraulic authority in and out. Control mean axle droop so a
    // single tyre can still compress against a rock or drop into a rut.
    const authority = Math.min(1, lift * 5);
    this.liftServo += clamp(authority - this.liftServo, -2 * dt, 2 * dt);
    const swingAngles: number[] = [];
    for (let wi = 0; wi < this.wheels.length; wi++) {
      const w = this.wheels[wi]!;
      const relQ = quatMul(quatConj(hq), w.swingBody.rotation());
      const angZ = 2 * Math.atan2(relQ.z, relQ.w);
      w.struts.update(angZ);
      swingAngles.push(angZ);
    }
    const meanDroop = swingAngles.reduce((sum,a,i)=>sum-this.wheels[i]!.side*wrapAngle(a),0)/4;
    const extra = cfg.wheelLiftAngle * lift;
    const error = .04 + extra - meanDroop;
    this.liftBias = extra + this.liftServo * clamp(18 * error, -.65, .95);

    for (let wi = 0; wi < this.wheels.length; wi++) {
      const w = this.wheels[wi]!;
      const pairIdx = wi ^ 1; // 0<->1 (front), 2<->3 (rear)
      const pairW = this.wheels[pairIdx]!;
      const bothGrounded = this.prevGrounded[w.unitIndex] && this.prevGrounded[pairW.unitIndex];
      // Anti-roll bar shifts suspension preload angle firmly when both wheels on an axle are grounded
      let arbTargetShift = 0;
      if (bothGrounded) {
        const rollDiff = swingAngles[wi]! + swingAngles[pairIdx]!;
        arbTargetShift = clamp(-rollDiff * 0.64 + hullRight.y*.27, -0.16, 0.16);
      }
      w.swingJoint.configureMotorPosition(
        -w.side * (cfg.wheelPreloadAngle + this.liftBias - 0.48 * kneel - Math.max(0.48 * pivot, 0.25 * extension * (1 - this.liftServo))) + arbTargetShift,
        cfg.wheelSwingStiffness,
        cfg.wheelSwingDamping,
      );

      // Hydraulic steering rack (stiff ForceBased torque lock so steering never flexes under heavy rock hits!)
      w.steerJoint.configureMotorPosition(this.steerSmooth * w.steerRatio, 420000, 32000);

      // Motorized wheel spin / hydraulic disc brakes / gentle coasting!
      if (input.brake) {
        w.spinJoint.setMotorMaxForce(cfg.wheelBrakeMaxTorque);
        w.spinJoint.configureMotorVelocity(0, input.sampleBrake ? 3000000 : 95000);
      } else if (input.trackDrive && !input.sharedDrive) {
        // Disengage the axle clutch completely, including motor drag.
        w.spinJoint.setMotorMaxForce(0);
        w.spinJoint.configureMotorVelocity(0, 0);
      } else if (Math.abs(effThrottle) > 0.03) {
        const axis = rotateVecByQuat({x:1,y:0,z:0}, w.wheelBody.rotation());
        const av = w.wheelBody.angvel(), hub = w.steerBody.angvel();
        const rpmRad = Math.abs((av.x-hub.x)*axis.x+(av.y-hub.y)*axis.y+(av.z-hub.z)*axis.z);
        w.spinJoint.setMotorMaxForce(travel === undefined ? maxTorque :
          Math.min(maxTorque * split, watts / Math.max(.01,rpmRad)));
        w.spinJoint.configureMotorVelocity(targetOmega, 130000);
      } else {
        // Free-rolling momentum with light drivetrain drag
        w.spinJoint.setMotorMaxForce(14000);
        w.spinJoint.configureMotorVelocity(0, 1100);
      }
    }

    // 2) Real Asymmetric Hydraulic Valving + Caterpillar Track Drive on Mid-Belly Bogies!
    const center=this.hullBody.translation();
    for (let bi = 0; bi < this.bogies.length; bi++) {
      const bg = this.bogies[bi]!;
      const pin=bg.sliderBody.translation();
      bg.struts.update((pin.x-center.x)*hullUp.x+(pin.y-center.y)*hullUp.y+(pin.z-center.z)*hullUp.z);
      const blv = bg.bogieBody.linvel();
      // Asymmetric off-road hydraulic valving: high bump damping kills upward hop on crests,
      // low droop damping + pressurized hydraulic follow-through presses ungrounded tracks swiftly into every dune trough!
      const relUpVel = (blv.x - hlv.x) * hullUp.x + (blv.y - hlv.y) * hullUp.y + (blv.z - hlv.z) * hullUp.z;
      const isBumpingUp = relUpVel > 0.05;
      const damp = isBumpingUp ? 16500 : 1200;
      if (travel === undefined) {
        bg.prisJoint.configureMotorPosition(cfg.bogieFreeLength - 1.3 * kneel, cfg.bogieStiffness * (1 + 2.6 * pivot), damp);
      } else {
        // Preload beyond the 4.98 m hard stop balances sag under chassis weight.
        bg.prisJoint.configureMotorPosition(1.55 + 3.12 * extension + .9 * clamp((extension - .75) * 4, 0, 1) - 1.3 * kneel,
          145000 - 45000 * extension, 17000);
      }

      if (!this.prevGrounded[bg.unitIndex]) {
        if (travel !== undefined) continue;
        // Active hydraulic droop cylinder presses unloaded track swiftly down into valley until contact!
        const droopImp = 36000 * dt;
        bg.bogieBody.applyImpulse(
          { x: -hullUp.x * droopImp, y: -hullUp.y * droopImp, z: -hullUp.z * droopImp },
          true,
        );
        continue;
      }
      if (travel === undefined && bg.smoothedNormalForce < 12000) {
        // Steady light track-holding pressure keeps bogie treads seated continuously over ripples (zero on/off chatter!)
        const holdImp = 16500 * dt;
        bg.bogieBody.applyImpulse(
          { x: -hullUp.x * holdImp, y: -hullUp.y * holdImp, z: -hullUp.z * holdImp },
          true,
        );
      }
      if (travel !== undefined && !input.trackDrive && !input.brake) continue;
      const bq = bg.bogieBody.rotation();
      const bFwd = rotateVecByQuat({ x: 0, y: 0, z: 1 }, bq);
      const bRight = rotateVecByQuat({ x: 1, y: 0, z: 0 }, bq);
      const vLong = blv.x * bFwd.x + blv.y * bFwd.y + blv.z * bFwd.z;
      const vLat = blv.x * bRight.x + blv.y * bRight.y + blv.z * bRight.z;

      let fLong = 0;
      if (input.brake) {
        fLong = clamp(-vLong * 18000, -28000, 28000);
      } else if (Math.abs(effThrottle) > 0.03) {
        const headroom = effThrottle >= 0
          ? clamp(1 - Math.max(0, vLong) / topSpeed, 0, 1)
          : clamp(1 - Math.max(0, -vLong) / reverseSpeed, 0, 1);
        const thrust = (input.boost ? cfg.bogieBoostThrust : cfg.bogieDriveThrust) * effThrottle * (0.45 + 0.55 * headroom);
        fLong = input.trackDrive ? thrust * Math.min(1, headroom * 5) : thrust;
      } else {
        fLong = -vLong * 650;
      }
      // Differential drive retains steering when the tyres are off the ground.
      if (!input.brake) fLong += bg.side * input.steer * extension * 32000;
      // A +X pod pushing forward produces negative yaw (right turn).
      // Only grounded bogies reach here. Limit tread speed during a pivot.
      const command = clamp(effThrottle + bg.side * input.steer, -1, 1);
      if (assist > 0 && command !== 0) {
        const pull = pivot ? clamp(command * 200000 - vLong * 60000, -220000, 220000)
          : command * 180000 - vLong * 9500;
        fLong += (pull - fLong) * assist;
      }
      if (input.trackDrive && !input.brake) {
        if (input.crawl && command !== 0) {
          const limit = clamp((command * topSpeed - vLong) * 120000, -180000, 180000);
          fLong = command > 0 ? Math.min(fLong, limit) : Math.max(fLong, limit);
        }
        const cap = watts / Math.max(.01, Math.abs(vLong));
        fLong = clamp(fLong * split, -cap, cap);
      }
      // Track grousers resist sideways sliding cleanly without snagging forward motion
      const fLat = clamp(-vLat * 14000, -24000, 24000);
      bg.bogieBody.applyImpulse(
        {
          x: (bFwd.x * fLong + bRight.x * fLat) * dt,
          y: (bFwd.y * fLong + bRight.y * fLat) * dt,
          z: (bFwd.z * fLong + bRight.z * fLat) * dt,
        },
        true,
      );
    }

    // 3) Subtle aerodynamic drag + grounded hydraulic roll/pitch stabilization torque on hull
    let groundedCount = 0;
    for (let i = 0; i < 8; i++) if (this.prevGrounded[i]) groundedCount++;
    const groundedFrac = groundedCount / 8;

    const speed = Math.hypot(hlv.x, hlv.y, hlv.z);
    if (speed > 0.2) {
      const drag = 16 * speed * dt;
      this.hullBody.applyImpulse({ x: -hlv.x * drag, y: -hlv.y * drag * 0.2, z: -hlv.z * drag }, true);
    }

    // Rear Overdrive Thruster Impulse when Shift boost is active (works through brief crest hops!)
    if (input.boost && vFwd < cfg.maxBoostSpeed) {
      const boostHeadroom = clamp(1 - Math.max(0, vFwd) / cfg.maxBoostSpeed, 0.15, 1.0);
      const jet = cfg.boostJetThrust * boostHeadroom * (groundedFrac > 0.1 ? 1.0 : 0.45) * dt;
      this.hullBody.applyImpulse(
        { x: hullFwd.x * jet, y: Math.min(0, hullFwd.y * jet * 0.25), z: hullFwd.z * jet },
        true,
      );
    }

    // Grounded damping only. Static roll correction comes from suspension preload.
    const rollVel = hav.x * hullFwd.x + hav.y * hullFwd.y + hav.z * hullFwd.z;
    const pitchVel = hav.x * hullRight.x + hav.y * hullRight.y + hav.z * hullRight.z;
    const stabAuthority = groundedFrac;
    const rollDamp = -rollVel * 215000 * stabAuthority * dt;
    const pitchDamp = -pitchVel * 92000 * groundedFrac * dt;
    // Gentle speed-proportional yaw assist so heavy tracked steering feels crisp & responsive
    const yawBoost = input.steer !== 0 && groundedFrac > 0.25
      ? -input.steer * clamp(Math.abs(vFwd) * 0.12 + 0.35, 0.35, 1.1) * 42000 * dt
      : 0;
    this.hullBody.applyTorqueImpulse(
      {
        x: hullFwd.x * rollDamp + hullRight.x * pitchDamp + hullUp.x * yawBoost,
        y: hullFwd.y * rollDamp + hullRight.y * pitchDamp + hullUp.y * yawBoost,
        z: hullFwd.z * rollDamp + hullRight.z * pitchDamp + hullUp.z * yawBoost,
      },
      true,
    );

    // 4) Step the Real Rapier3D TGS Constraint & Contact Solver!
    this.jacks[0].step(this.world,this.hullBody,!!input.leftJack,dt);
    this.jacks[1].step(this.world,this.hullBody,!!input.rightJack,dt);
    this.beforeWorldStep?.(dt);
    this.world.step();

    // 5) Read Real Contacts, Impulses, Positions & Orientations Directly from Rapier3D!
    return this.readTelemetry(dt, input, assist);
  }

  private readTelemetry(dt: number, input?: RapierStepInput, assist = 0): number {
    const ht = this.hullBody.translation();
    const hq = this.hullBody.rotation();
    const invHq = quatConj(hq);
    let maxImpact = 0;

    // Helper: query exact world contact manifold for one or more colliders (handles trimesh + convex boulders!)
    const queryContact = (
      colliders: readonly RAPIER.Collider[],
      bodyPos: Vec3XYZ,
      _bodyQuat: QuatXYZW,
      fallbackRadius: number,
    ): { grounded: boolean; normalForce: number; cx: number; cy: number; cz: number; nx: number; ny: number; nz: number; minGap: number } => {
      let totalImp = 0;
      let sumX = 0, sumY = 0, sumZ = 0;
      let sumNx = 0, sumNy = 0, sumNz = 0;
      let hitCount = 0;
      let minDist = Infinity;

      for (let ci = 0; ci < colliders.length; ci++) {
        const col = colliders[ci]!;
        const colPos = col.translation();
        const colQuat = col.rotation();
        this.world.contactPairsWith(col, (other) => {
          this.world.contactPair(col, other, (manifold, flipped) => {
            const nContacts = manifold.numContacts();
            if (nContacts <= 0) return;
            const n = manifold.normal();
            // In Rapier, normal points from collider1 -> collider2; when flipped=true our vehicle collider IS collider2!
            const sign = flipped ? 1 : -1;
            const nx = n.x * sign;
            const ny = n.y * sign;
            const nz = n.z * sign;
            for (let k = 0; k < nContacts; k++) {
              const dist = manifold.contactDist(k);
              if (dist > 0.022) continue;
              if (dist < minDist) minDist = dist;
              const imp = Math.max(0, manifold.contactImpulse(k));
              // Local point is in COLLIDER local space (including cylRotZ90!), so transform by colQuat + colPos!
              const lpt = flipped ? manifold.localContactPoint2(k) : manifold.localContactPoint1(k);
              const wOff = lpt ? rotateVecByQuat(lpt, colQuat) : { x: 0, y: -fallbackRadius, z: 0 };
              const px = colPos.x + wOff.x;
              const py = colPos.y + wOff.y;
              const pz = colPos.z + wOff.z;
              const w = Math.max(10, imp);
              totalImp += imp;
              sumX += px * w;
              sumY += py * w;
              sumZ += pz * w;
              sumNx += nx * w;
              sumNy += ny * w;
              sumNz += nz * w;
              hitCount += w;
            }
          });
        });
      }

      if (hitCount > 0) {
        const invW = 1 / hitCount;
        const nLen = Math.hypot(sumNx, sumNy, sumNz) || 1;
        return {
          grounded: true,
          normalForce: totalImp / Math.max(dt, 1e-4),
          cx: sumX * invW,
          cy: sumY * invW,
          cz: sumZ * invW,
          nx: sumNx / nLen,
          ny: Math.max(0.25, sumNy / nLen),
          nz: sumNz / nLen,
          minGap: Math.max(0, minDist),
        };
      }
      return {
        grounded: false,
        normalForce: 0,
        cx: bodyPos.x,
        cy: bodyPos.y - fallbackRadius,
        cz: bodyPos.z,
        nx: 0,
        ny: 1,
        nz: 0,
        minGap: 0,
      };
    };

    // Read all 4 Giant Swing-Axle Wheels
    for (const w of this.wheels) {
      const wt = w.wheelBody.translation();
      const wq = w.wheelBody.rotation();
      const wv = w.wheelBody.linvel();
      const wav = w.wheelBody.angvel();

      const localPos = rotateVecByQuat({ x: wt.x - ht.x, y: wt.y - ht.y, z: wt.z - ht.z }, invHq);
      const relSwingQ = quatMul(invHq, w.swingBody.rotation());
      const camberAngle = 2 * Math.atan2(relSwingQ.z, relSwingQ.w);
      const relSteerQ = quatMul(quatConj(w.swingBody.rotation()), w.steerBody.rotation());
      const steerAngle = 2 * Math.atan2(relSteerQ.y, relSteerQ.w);

      // Integrate exact physical spin phase from wheelBody's real angular velocity around its own axle!
      const wheelAxisWorld = rotateVecByQuat({ x: 1, y: 0, z: 0 }, wq);
      const omegaAxle = wav.x * wheelAxisWorld.x + wav.y * wheelAxisWorld.y + wav.z * wheelAxisWorld.z;
      w.spinPhase += omegaAxle * dt;

      const c = queryContact([w.wheelCollider], wt, wq, RAPIER_RIG_SPEC.wheelRadius);
      const wasG = this.prevGrounded[w.unitIndex]!;
      this.prevGrounded[w.unitIndex] = c.grounded;

      // Estimate wheel load from real Rapier contact impulse OR spring compression fallback when solver reports 0 on sleep
      const estSpringLoad = Math.max(12000, (RAPIER_RIG_SPEC.wheelPreloadAngle + this.liftBias + w.side * camberAngle) * RAPIER_RIG_SPEC.wheelSwingStiffness / RAPIER_RIG_SPEC.wheelArmDx);
      const measuredLoad = c.normalForce > 1000 ? c.normalForce : estSpringLoad;
      const fTarget = c.grounded ? measuredLoad : 0;
      const fRate = fTarget > w.smoothedNormalForce ? 0.45 : 0.18;
      w.smoothedNormalForce += (fTarget - w.smoothedNormalForce) * fRate;

      const nRate = c.grounded ? Math.min(1, dt * 16) : Math.min(1, dt * 6);
      w.smoothedContactNx += (c.nx - w.smoothedContactNx) * nRate;
      w.smoothedContactNy += (c.ny - w.smoothedContactNy) * nRate;
      w.smoothedContactNz += (c.nz - w.smoothedContactNz) * nRate;
      const snLen = Math.hypot(w.smoothedContactNx, w.smoothedContactNy, w.smoothedContactNz) || 1;
      w.smoothedContactNx /= snLen;
      w.smoothedContactNy /= snLen;
      w.smoothedContactNz /= snLen;

      if (c.grounded && !wasG) {
        const imp = clamp(-wv.y * 0.08, 0, 1);
        this.unitImpacts[w.unitIndex] = Math.max(this.unitImpacts[w.unitIndex]!, imp);
        maxImpact = Math.max(maxImpact, imp);
      }
      this.unitImpacts[w.unitIndex] = Math.max(0, this.unitImpacts[w.unitIndex]! - dt * 3.5);

      // Continuous viscoelastic pneumatic tire deformation (smooth touchdown compression & airborne rebound -> ZERO sudden snap!):
      // Strictly capped <= 0.122m (always <= 13cm collider inset -> ZERO visual shrink gap!)
      const targetDef = c.grounded
        ? clamp(0.096 + (w.smoothedNormalForce - 30000) / 560000, 0.084, 0.122)
        : 0.0;
      const defTau = targetDef > w.smoothedTireDeflection ? 9.2 : 6.0;
      w.smoothedTireDeflection += (targetDef - w.smoothedTireDeflection) * (1 - Math.exp(-dt * defTau));
      const tireDeflection = w.smoothedTireDeflection;

      this.telemetry[w.unitIndex] = {
        grounded: c.grounded,
        length: w.mountY - localPos.y,
        localPosX: localPos.x,
        localPosY: localPos.y,
        localPosZ: localPos.z,
        camberAngle,
        steerAngle,
        bogiePitch: 0,
        spinPhase: w.spinPhase,
        normalForce: w.smoothedNormalForce,
        tireDeflection,
        contactX: c.cx,
        contactY: c.cy,
        contactZ: c.cz,
        contactNx: w.smoothedContactNx,
        contactNy: w.smoothedContactNy,
        contactNz: w.smoothedContactNz,
        contactGap: c.minGap,
        impact: this.unitImpacts[w.unitIndex]!,
      };
    }

    // Read all 4 Hydraulic Tracked Bogies
    for (const bg of this.bogies) {
      const bt = bg.bogieBody.translation();
      const bq = bg.bogieBody.rotation();
      const bv = bg.bogieBody.linvel();

      const localPos = rotateVecByQuat({ x: bt.x - ht.x, y: bt.y - ht.y, z: bt.z - ht.z }, invHq);
      const relBogieQ = quatMul(invHq, bq);
      const bogiePitch = clamp(2 * Math.atan2(relBogieQ.x, relBogieQ.w), -0.46, 0.46);

      // Recovery allows limited visible tread slip when a rock blocks motion.
      const bFwd = rotateVecByQuat({ x: 0, y: 0, z: 1 }, bq);
      const vTrack = bv.x * bFwd.x + bv.y * bFwd.y + bv.z * bFwd.z;
      const command = input ? clamp(input.throttle + bg.side * input.steer, -1, 1) : 0;
      const slip = input && assist && command !== 0 && this.prevGrounded[bg.unitIndex]
        ? clamp(command * 4 - vTrack, -1.5, 1.5) * assist : 0;
      if (this.prevGrounded[bg.unitIndex]) bg.spinPhase += ((vTrack + slip) / 0.50) * dt;

      const c = queryContact(bg.colliders, bt, bq, 0.50);
      const wasG = this.prevGrounded[bg.unitIndex]!;
      this.prevGrounded[bg.unitIndex] = c.grounded;

      const fTarget = c.grounded ? Math.max(4000, c.normalForce) : 0;
      bg.smoothedNormalForce += (fTarget - bg.smoothedNormalForce) * 0.35;

      if (c.grounded && !wasG) {
        const imp = clamp(-bv.y * 0.06, 0, 1);
        this.unitImpacts[bg.unitIndex] = Math.max(this.unitImpacts[bg.unitIndex]!, imp);
        maxImpact = Math.max(maxImpact, imp);
      }
      this.unitImpacts[bg.unitIndex] = Math.max(0, this.unitImpacts[bg.unitIndex]! - dt * 3.5);

      this.telemetry[bg.unitIndex] = {
        grounded: c.grounded,
        length: bg.mountY - localPos.y,
        localPosX: localPos.x,
        localPosY: localPos.y,
        localPosZ: localPos.z,
        camberAngle: 0,
        steerAngle: 0,
        bogiePitch,
        spinPhase: bg.spinPhase,
        normalForce: bg.smoothedNormalForce,
        tireDeflection: c.grounded ? 0.02 : 0,
        contactX: c.cx,
        contactY: c.cy,
        contactZ: c.cz,
        contactNx: c.nx,
        contactNy: c.ny,
        contactNz: c.nz,
        contactGap: c.minGap,
        impact: this.unitImpacts[bg.unitIndex]!,
      };
    }

    return maxImpact;
  }

  dispose(): void {
    this.world.free();
  }
}
