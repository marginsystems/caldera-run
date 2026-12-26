import { fieldFinish } from './fieldFinish.ts';
import type { CalderaBounceSidecar } from '../gi/calderaBounce.ts';
import * as THREE from 'three';

// The axle turns inside its bearing. The hydraulic legs stay on the slide axis.
export class TrackRams {
  private readonly stages: THREE.InstancedMesh[];
  private readonly saddles: THREE.InstancedMesh;
  private readonly seats: THREE.InstancedMesh;
  private readonly springs: THREE.Mesh[];
  private readonly matrix = new THREE.Matrix4();

  constructor(template: THREE.Group, parent: THREE.Group, bounce?: CalderaBounceSidecar) {
    const steel = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: .39, roughness: .35 });
    fieldFinish(steel, 'metal');
    bounce?.patch(steel);
    const part = (name: string) => {
      const geometry = (template.getObjectByName(name) as THREE.Mesh).geometry;
      if (!geometry.hasAttribute('normal')) geometry.computeVertexNormals();
      return geometry;
    };
    const pool = (name: string, count: number) => {
      const mesh = new THREE.InstancedMesh(part(name), steel, count);
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    };
    this.stages = Array.from({length: 8}, (_, i) => pool('Sleeve' + i, 8));
    this.saddles = pool('Saddle', 8);
    this.seats = pool('Seat', 16);

    // Translate wire sections by turn number so the wire gauge stays constant.
    const geometry = part('Coil');
    const pos = geometry.getAttribute('position');
    const delta = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; ++i) {
      const phase = Math.atan2(-pos.getZ(i), pos.getX(i)) / (2 * Math.PI);
      const turns = phase + Math.round(pos.getY(i) / 0.15 - phase);
      delta[3*i+1] = THREE.MathUtils.clamp(turns / 12, 0, 1);
    }
    geometry.morphTargetsRelative = true;
    geometry.morphAttributes.position = [new THREE.BufferAttribute(delta, 3)];
    this.springs = Array.from({length: 8}, () => {
      const spring = new THREE.Mesh(geometry, steel);
      spring.frustumCulled = false;
      spring.receiveShadow = true;
      parent.add(spring);
      return spring;
    });
  }

  update(slot: number, side: number, y: number, z: number) {
    const bottom = y + 0.249;
    for (let j = 0; j < 2; ++j) {
      const index = slot * 2 + j;
      const x = side * (j ? 1.38 : 2.68);
      const top = j ? -0.4 : -0.59;
      this.saddles.setMatrixAt(index, this.matrix.makeTranslation(side*(j ? 1.42 : 2.70), y, z));
      this.saddles.instanceMatrix.needsUpdate = true;
      const span = top - bottom - 0.1;
      this.seats.setMatrixAt(2*index, this.matrix.makeTranslation(x, bottom, z));
      this.seats.setMatrixAt(2*index+1, this.matrix.makeRotationX(Math.PI).setPosition(x, top, z));
      this.seats.instanceMatrix.needsUpdate = true;
      for (let k = 0; k < this.stages.length; ++k) {
        const stage = this.stages[k];
        const offset = k * (span - 0.72) / (this.stages.length - 1);
        stage.setMatrixAt(index, this.matrix.makeTranslation(x, bottom + 0.05 + offset, z));
        stage.instanceMatrix.needsUpdate = true;
      }
      const spring = this.springs[index];
      spring.position.set(x, bottom + 0.065, z);
      spring.morphTargetInfluences![0] = span - 0.03 - 1.8;
    }
  }
}
