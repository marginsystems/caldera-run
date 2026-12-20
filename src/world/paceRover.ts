import * as THREE from 'three';
import { PACE_SECONDS, RIM_GATES, RIM_START, spineX, terrainMeshHeightAt } from '../sim/worldLayout.ts';

// A non-contact reference run. The clock starts with the player's first movement.
export class PaceRover {
  readonly group = new THREE.Group();
  private readonly wheels: THREE.Mesh[] = [];

  constructor() {
    this.group.visible = false;
    const glass = new THREE.MeshBasicMaterial({
      color: 0x39beff, transparent: true, opacity: .36, depthWrite: false,
    });
    const stripe = new THREE.MeshBasicMaterial({ color: new THREE.Color(.35, 2, 4) });
    const panel = (w:number, h:number, d:number, y:number, z:number, material = glass) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w,h,d),material);
      mesh.position.set(0,y,z);
      this.group.add(mesh);
    };
    panel(3.7, 1, 6.6, 1.55, 0);
    panel(3, 1.1, 3, 2.45, -.45);
    panel(3.2, .12, 3.25, 3, -.45, stripe);
    panel(3.7, .2, .12, 1.8, 3.34, stripe);
    const tyre = new THREE.CylinderGeometry(1,1,.86,16).rotateZ(Math.PI/2);
    const hub = new THREE.TorusGeometry(.62,.055,6,18).rotateY(Math.PI/2);
    for (const side of [-1,1]) for (const z of [-2.4,0,2.4]) {
      const wheel = new THREE.Mesh(tyre,glass);
      wheel.position.set(side*2.1,1,z);
      const rim = new THREE.Mesh(hub,stripe);
      rim.position.x = side*.44;
      wheel.add(rim);
      this.group.add(wheel);
      this.wheels.push(wheel);
    }
  }

  update(enabled: boolean, elapsed: number): void {
    this.group.visible = enabled && elapsed < PACE_SECONDS;
    if (!this.group.visible) return;
    const end = RIM_GATES[RIM_GATES.length-1];
    const z = THREE.MathUtils.lerp(RIM_START, end.z + end.radius, elapsed / PACE_SECONDS);
    const x = spineX(z) + 6 * Math.max(0,1-elapsed/6);
    const yaw = Math.atan2(spineX(z+1)-spineX(z-1), 2);
    const height = terrainMeshHeightAt(x,z);
    this.group.position.set(x,height,z);
    this.group.rotation.set(Math.atan2(terrainMeshHeightAt(x,z-2)-terrainMeshHeightAt(x,z+2),4), yaw, 0, 'YXZ');
    for (const wheel of this.wheels) {
      const p = wheel.position;
      const wx = x + p.x*Math.cos(yaw) + p.z*Math.sin(yaw);
      const wz = z + p.z*Math.cos(yaw) - p.x*Math.sin(yaw);
      p.y = (terrainMeshHeightAt(wx,wz) + 1 - height + p.z*Math.sin(this.group.rotation.x))
        / Math.cos(this.group.rotation.x);
    }
  }
}
