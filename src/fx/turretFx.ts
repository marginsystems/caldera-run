import * as THREE from 'three';
import { raycastWorld, type RayHit } from '../sim/worldLayout.ts';

interface PulseBolt {
  mesh: THREE.Mesh;
  age: number;
  life: number;
  start: THREE.Vector3;
  end: THREE.Vector3;
  active: boolean;
}

interface ImpactBurst {
  ring: THREE.Mesh;
  age: number;
  life: number;
  active: boolean;
}

/**
 * Twin Railgun Seismic Pulse VFX:
 * - Fires twin blazing HDR cyan-amber plasma tracers from the articulating turret barrels
 * - Real world-space raycastWorld impact detection with expanding glowing shockwave rings
 * - Brief dynamic muzzle flash PointLight that illuminates the weathered turret & hull armor!
 */
export class TurretPulseFx {
  readonly group = new THREE.Group();
  private readonly bolts: PulseBolt[] = [];
  private readonly bursts: ImpactBurst[] = [];
  private readonly muzzleLight: THREE.PointLight;
  private muzzleFlashAge = 1;
  private readonly hitScratch: RayHit = {
    hit: false, t: 0, x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0,
    ar: 0, ag: 0, ab: 0, er: 0, eg: 0, eb: 0,
  };
  private readonly tmpOrigin = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpEnd = new THREE.Vector3();
  private readonly tmpMid = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3(0, 1, 0);
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpNorm = new THREE.Vector3();
  private readonly tmpSide = new THREE.Vector3();

  constructor() {
    const boltGeo = new THREE.CylinderGeometry(0.055, 0.055, 1.0, 6);
    for (let i = 0; i < 6; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(2.4, 5.2, 6.2), // HDR cyan-white core -> crisp selective bloom!
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(boltGeo, mat);
      mesh.visible = false;
      this.group.add(mesh);
      this.bolts.push({
        mesh,
        age: 1,
        life: 0.22,
        start: new THREE.Vector3(),
        end: new THREE.Vector3(),
        active: false,
      });
    }

    const ringGeo = new THREE.RingGeometry(0.32, 0.68, 24);
    ringGeo.rotateX(-Math.PI * 0.5);
    for (let i = 0; i < 4; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(6.0, 2.8, 0.65), // HDR fiery amber seismic shockwave ring
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(ringGeo, mat);
      ring.visible = false;
      this.group.add(ring);
      this.bursts.push({ ring, age: 1, life: 0.45, active: false });
    }

    this.muzzleLight = new THREE.PointLight(0x88eeff, 0, 26, 1.6);
    this.group.add(this.muzzleLight);
  }

  fireFromTurret(barrelPivot: THREE.Object3D): { hit: boolean; hitPoint: THREE.Vector3 } {
    barrelPivot.updateWorldMatrix(true, false);

    // Barrel forward direction in world space (+Z of barrelPivot)
    this.tmpDir.set(0, 0, 1).transformDirection(barrelPivot.matrixWorld).normalize();
    this.tmpSide.set(1, 0, 0).transformDirection(barrelPivot.matrixWorld).normalize();
    // Twin OpenCASCADE seismic-pulse emitter muzzles sit 2.48m ahead of barrel pivot at +-0.22m lateral offset
    this.tmpOrigin.set(0, 0.02, 2.48).applyMatrix4(barrelPivot.matrixWorld);

    const didHit = raycastWorld(
      this.tmpOrigin.x,
      this.tmpOrigin.y,
      this.tmpOrigin.z,
      this.tmpDir.x,
      this.tmpDir.y,
      this.tmpDir.z,
      195,
      this.hitScratch,
    );

    if (didHit) {
      this.tmpEnd.set(this.hitScratch.x, this.hitScratch.y, this.hitScratch.z);
    } else {
      this.tmpEnd.copy(this.tmpOrigin).addScaledVector(this.tmpDir, 180);
    }

    // Spawn twin parallel plasma bolts from left and right muzzles!
    let spawned = 0;
    for (const lat of [-0.26, 0.26] as const) {
      const slot = this.bolts.find((b) => !b.active) ?? this.bolts[spawned]!;
      slot.active = true;
      slot.age = 0;
      slot.life = 0.24;
      slot.start.copy(this.tmpOrigin).addScaledVector(this.tmpSide, lat);
      slot.end.copy(this.tmpEnd).addScaledVector(this.tmpSide, lat * 0.25);
      slot.mesh.visible = true;
      spawned++;
    }

    // Muzzle flash illuminating turret & upper armor!
    this.muzzleLight.position.copy(this.tmpOrigin);
    this.muzzleLight.intensity = 42;
    this.muzzleFlashAge = 0;

    if (didHit) {
      const bSlot = this.bursts.find((b) => !b.active) ?? this.bursts[0]!;
      bSlot.active = true;
      bSlot.age = 0;
      bSlot.life = 0.48;
      this.tmpNorm.set(this.hitScratch.nx, this.hitScratch.ny, this.hitScratch.nz).normalize();
      bSlot.ring.position.copy(this.tmpEnd).addScaledVector(this.tmpNorm, 0.14);
      bSlot.ring.quaternion.setFromUnitVectors(this.tmpUp, this.tmpNorm);
      bSlot.ring.scale.setScalar(0.5);
      bSlot.ring.visible = true;
    }

    return { hit: didHit, hitPoint: this.tmpEnd.clone() };
  }

  update(dt: number): void {
    if (this.muzzleFlashAge < 0.14) {
      this.muzzleFlashAge += dt;
      const t = Math.min(1, this.muzzleFlashAge / 0.14);
      this.muzzleLight.intensity = 42 * (1 - t) * (1 - t);
    } else {
      this.muzzleLight.intensity = 0;
    }

    for (const b of this.bolts) {
      if (!b.active) continue;
      b.age += dt;
      if (b.age >= b.life) {
        b.active = false;
        b.mesh.visible = false;
        continue;
      }
      const t = b.age / b.life;
      const head = Math.min(1, t * 2.6);
      const tail = Math.max(0, t * 2.2 - 0.55);
      const p0 = this.tmpOrigin.lerpVectors(b.start, b.end, tail);
      const p1 = this.tmpEnd.lerpVectors(b.start, b.end, head);
      this.tmpMid.addVectors(p0, p1).multiplyScalar(0.5);
      const len = Math.max(0.2, p0.distanceTo(p1));
      this.tmpDir.subVectors(p1, p0).normalize();
      this.tmpQuat.setFromUnitVectors(this.tmpUp, this.tmpDir);

      b.mesh.position.copy(this.tmpMid);
      b.mesh.quaternion.copy(this.tmpQuat);
      b.mesh.scale.set(1.0 + (1 - t) * 0.6, len, 1.0 + (1 - t) * 0.6);
      (b.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.95;
    }

    for (const r of this.bursts) {
      if (!r.active) continue;
      r.age += dt;
      if (r.age >= r.life) {
        r.active = false;
        r.ring.visible = false;
        continue;
      }
      const t = r.age / r.life;
      const sc = 0.6 + Math.sqrt(t) * 6.5;
      r.ring.scale.setScalar(sc);
      (r.ring.material as THREE.MeshBasicMaterial).opacity = (1 - t) * (1 - t) * 0.95;
    }
  }
}
