import * as THREE from 'three';
import type { CrawlerState } from '../sim/crawlerSim.ts';
import { collisionHeightAt, WORLD_BOUNDS } from '../sim/worldLayout.ts';
import { RAPIER_RIG_SPEC } from '../sim/rapierEngine.ts';

const CAPACITY = 112;

// Visual chips, separate from the rigid bodies supporting the crawler.
// Reuse a single instanced draw and sample the same ground as the tracks.
export class Gravel {
  readonly mesh = new THREE.InstancedMesh(
    new THREE.DodecahedronGeometry(1),
    new THREE.MeshStandardMaterial({ roughness: .94, flatShading: true }), CAPACITY);
  private readonly transform = new THREE.Object3D();
  private readonly chips = Array.from({ length: CAPACITY }, () => ({
    p: new THREE.Vector3(), v: new THREE.Vector3(), age: 2, radius: 0, spin: 0, angle: 0,
  }));
  private cursor = 0;
  private carry = 0;
  private station = 0;

  constructor() {
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    for (let i = 0; i < CAPACITY; i++) {
      this.mesh.setColorAt(i, new THREE.Color([0x443931, 0x78604b, 0x564c42][i % 3]!));
    }
    this.reset();
  }

  reset(): void {
    this.mesh.count = this.cursor = this.carry = this.station = 0;
    for (const chip of this.chips) chip.age = 2;
  }

  drillChip(origin: THREE.Vector3, direction: THREE.Vector3) {
    const chip = this.chips[this.cursor++ % CAPACITY]!;
    chip.age = 0;
    chip.radius = .003 + .008*Math.random()**2;
    chip.angle = Math.random()*Math.PI;
    chip.spin = 15 + Math.random()*35;
    chip.p.copy(origin);
    chip.v.copy(direction).multiplyScalar(.45 + 1.35*Math.random());
    chip.v.y += .65 + 1.25*Math.random();
  }

  update(s: CrawlerState, dt: number): void {
    const speed = Math.abs(s.forwardSpeed);
    const c = Math.cos(s.yaw), sn = Math.sin(s.yaw);
    if (speed > 1 && Math.abs(s.z + 23) > 30) {
      this.carry += Math.min(56, speed * 12) * dt;
      while (this.carry >= 1) {
        this.carry--;
        // Distribute ejections across the gear actually carrying the crawler.
        // Full track drive can take all four wheels clear of the ground.
        let station = 0;
        while (station < s.units.length && !s.units[this.station % s.units.length]!.grounded) {
          this.station++;
          station++;
        }
        if (station === s.units.length) continue;
        const u = s.units[this.station++ % s.units.length]!;
        if (u.contactY <= WORLD_BOUNDS.waterY + .25 && u.contactZ < -112 && u.contactZ > -174) continue;
        const chip = this.chips[this.cursor++ % CAPACITY]!;
        const side = u.spec.side;
        const load = Math.min(1, u.normalForce / 78000);
        const lift = Math.min(1, speed / 7) * (.45 + .55 * load);
        chip.radius = .026 + Math.random() * (.035 + lift * .064);
        chip.age = chip.angle = 0;
        chip.spin = 5 + Math.random() * 12;
        const kick = side * (.5 + lift * (.6 + Math.random() * 2));
        const edge = side * (u.spec.kind === 'wheel' ? .54 : .4);
        chip.p.set(u.contactX + c*edge, u.contactY + chip.radius, u.contactZ - sn*edge);
        chip.v.set(c*kick - s.vx*.25, .65 + lift * (1.1 + Math.random()*2.55), -sn*kick - s.vz*.25);
      }
    }

    let count = 0;
    const obj = this.transform;
    for (const chip of this.chips) {
      if (chip.age >= 1.6) continue;
      chip.age += dt;
      const { p, v, radius } = chip;
      v.y += RAPIER_RIG_SPEC.gravityY * dt;
      p.addScaledVector(v, dt);
      const ground = collisionHeightAt(p.x, p.z);
      const floor = ground + radius * .55;
      if (p.y < floor) {
        p.y = floor;
        v.y = Math.abs(v.y) * .32;
        // Roll down the local gradient and lose energy on each impact.
        v.x = v.x * .76 + (ground - collisionHeightAt(p.x+.14, p.z)) * 2;
        v.z = v.z * .76 + (ground - collisionHeightAt(p.x, p.z+.14)) * 2;
        chip.spin *= .72;
      }
      obj.position.copy(p);
      chip.angle += chip.spin * dt;
      obj.rotation.set(chip.angle, chip.radius*80, chip.angle*.57);
      const r = radius * THREE.MathUtils.clamp((1.6-chip.age)*3, 0, 1);
      obj.scale.set(r, .69*r, 1.35*r);
      obj.updateMatrix();
      this.mesh.setMatrixAt(count++, obj.matrix);
    }
    this.mesh.count = count;
    if (count) this.mesh.instanceMatrix.needsUpdate = true;
  }
}
