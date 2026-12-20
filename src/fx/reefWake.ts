import * as THREE from 'three';
import type { CrawlerState } from '../sim/crawlerSim.ts';

const width = 185, rows = 137, cells = width * rows;
const tick = 1 / 60;
const up = new THREE.Vector3(0,1,0);

export class ReefWake {
  private readonly field = new THREE.BufferAttribute(new Float32Array(cells * 2), 2);
  private readonly slope = new THREE.BufferAttribute(new Float32Array(cells * 2), 2);
  private readonly velocity = new Float32Array(cells);
  private readonly wet: THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
  private readonly drops = Array.from({length: 512}, () => ({
    position: new THREE.Vector3(), velocity: new THREE.Vector3(), size: 0,
  }));
  private readonly spray = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1),
    new THREE.MeshBasicMaterial({color: 0xd5f9ff, transparent: true, opacity: 0.76, depthWrite: false}), 512);
  private readonly pose = new THREE.Object3D();
  private readonly direction = new THREE.Vector3();
  private readonly center: THREE.Vector3;
  private cursor = 0;
  private active = 0;
  private elapsed = 0;
  private emitted = 0;

  constructor(water: THREE.Mesh) {
    this.center = water.position;
    this.wet = water.geometry.getAttribute('aDepth');
    water.geometry.setAttribute('aSlope', this.slope.setUsage(THREE.DynamicDrawUsage));
    water.geometry.setAttribute('aWake', this.field.setUsage(THREE.DynamicDrawUsage));
    this.spray.frustumCulled = false;
    this.spray.renderOrder = water.renderOrder + 1;
    this.spray.count = 0;
    water.parent!.add(this.spray);
  }

  private disturb(x: number, z: number, force: number) {
    const cx = Math.round((x-this.center.x)*2)+92;
    const cz = Math.round((z-this.center.z)*2)+68;
    if (cx < 3 || cz < 3 || cx >= width-3 || cz >= rows-3) return;
    for (let y=-2; y<=2; y++) for (let j=-2; j<=2; j++) {
      const i = (cz+y)*width+cx+j;
      if (this.wet.getX(i) <= 0) continue;
      const r = j*j+y*y;
      // Depress the contact patch and push water up at its rim.
      this.velocity[i] += force * (r < 2 ? -0.038 : r <= 5 ? 0.012 : 0);
      this.field.setY(i, Math.min(1, this.field.getY(i)+force*0.22/(1+r*0.55)));
    }
  }

  private step(s: CrawlerState, speed: number) {
    for (const u of s.units) {
      const depth = this.center.y - u.contactY;
      if (!u.grounded || depth <= 0 || speed < 0.25) continue;
      const strength = Math.min(1,speed/12)*Math.min(1,depth*3);
      this.disturb(u.contactX,u.contactZ,strength);
      this.emitted += 1.65*strength;
      while (this.emitted >= 1) {
        this.emitted--;
        const d = this.drops[this.cursor++ % this.drops.length];
        d.size = 0.018+Math.random()*0.052;
        d.position.set(u.contactX+Math.random()-0.5,this.center.y+0.08,u.contactZ+Math.random()-0.5);
        const fan = u.spec.side * (2+Math.random()*6)*strength;
        d.velocity.set(s.vx*0.24+fan*Math.cos(s.yaw),2+Math.random()*7*strength,
          s.vz*0.24-fan*Math.sin(s.yaw));
      }
    }
    for (const d of this.drops) {
      if (!d.size) continue;
      d.velocity.y -= 13.6*tick;
      d.position.addScaledVector(d.velocity,tick);
      if (d.position.y < this.center.y) {
        this.disturb(d.position.x,d.position.z,0.075);
        d.size = 0;
      }
    }

    // Damped wave equation on the half-metre surface grid. Keep the edges fixed.
    const a = this.field.array;
    for (let i=width+1; i<cells-width-1; i++) {
      if (i%width===0 || i%width===width-1 || this.wet.getX(i)<=0) continue;
      const k = 2*i;
      const lap = a[k-2]+a[k+2]+a[k-width*2]+a[k+width*2]-4*a[k];
      this.velocity[i] = 0.955*(this.velocity[i]+0.085*lap-0.004*a[k]);
    }
    for (let i=0; i<cells; i++) {
      a[2*i] = THREE.MathUtils.clamp(a[2*i]+this.velocity[i],-0.46,0.58);
      a[2*i+1] *= 0.978;
    }
  }

  update(s: CrawlerState, dt: number) {
    const speed = Math.hypot(s.vx,s.vz);
    if (Math.abs(s.z-this.center.z)<43 && speed>0.25) this.active = 6;
    if (this.active<=0 || dt<=0) return;
    this.elapsed += Math.min(dt,0.1);
    while (this.elapsed>=tick) {
      this.step(s,speed);
      this.elapsed -= tick;
    }
    this.active -= dt;
    if (this.active<=0) {
      this.field.array.fill(0);
      this.velocity.fill(0);
      for (const d of this.drops) d.size=0;
    }
    // Central differences across two half-metre cells interpolate smoothly on the GPU.
    const h = this.field.array;
    for (let i=width+1; i<cells-width-1; i++) {
      this.slope.setXY(i, h[2*i-2]-h[2*i+2], h[2*i-2*width]-h[2*i+2*width]);
    }
    this.slope.needsUpdate = true;
    this.field.needsUpdate = true;
    this.spray.count = 0;
    for (const d of this.drops) {
      if (!d.size) continue;
      this.pose.position.copy(d.position);
      this.pose.quaternion.setFromUnitVectors(up,this.direction.copy(d.velocity).normalize());
      this.pose.scale.set(d.size,d.size+d.velocity.length()*0.012,d.size);
      this.pose.updateMatrix();
      this.spray.setMatrixAt(this.spray.count++, this.pose.matrix);
    }
    this.spray.instanceMatrix.needsUpdate = true;
  }
}
