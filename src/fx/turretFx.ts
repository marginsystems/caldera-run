import * as THREE from 'three';
import { raycastWorld, type RayHit } from '../sim/worldLayout.ts';

function softSpot() {
  const pixels = new Uint8Array(64*64*4).fill(255);
  for (let i=0; i<4096; i++) {
    const r = Math.hypot(i%64-31.5, Math.floor(i/64)-31.5)/32;
    pixels[i*4+3] = 255 * Math.max(0, 1-r*r)**4;
  }
  const texture = new THREE.DataTexture(pixels,64,64);
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

const travel = .095;
const up = new THREE.Vector3(0,1,0);
const additive = { transparent:true, depthWrite:false, blending:THREE.AdditiveBlending };

function makeShot(group: THREE.Group, map: THREE.Texture) {
  const tracer = new THREE.CylinderGeometry(1,1,1,10);
  const core = new THREE.MeshBasicMaterial({...additive, color:new THREE.Color(3,6,7)});
  const sheath = new THREE.MeshBasicMaterial({...additive, color:0x39bfff});
  const beams = [-.22,.22].map(side => {
    const mesh = new THREE.Mesh(tracer,core);
    const halo = new THREE.Mesh(tracer,sheath);
    halo.scale.set(3,1,3);
    mesh.add(halo);
    group.add(mesh);
    return {mesh, side, start:new THREE.Vector3()};
  });
  const flash = new THREE.Sprite(new THREE.SpriteMaterial({...additive,map,color:new THREE.Color(4,2,.7)}));
  group.add(flash);
  const debris = Array.from({length:21}, (_,i) => {
    const dust = i<7;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map, depthWrite:false, transparent:true,
      color:dust ? 0xb58b69 : new THREE.Color(4,1.7,.5),
      blending:dust ? THREE.NormalBlending : THREE.AdditiveBlending,
    }));
    group.add(sprite);
    return {sprite,dust,velocity:new THREE.Vector3(),life:0};
  });
  return {group, beams, core, sheath, flash, debris, age:0, hit:false,
    end:new THREE.Vector3(), surface:new THREE.Vector3()};
}

// Cooldown is 380 ms. Two slots let dust from the previous strike settle.
export class TurretPulseFx {
  readonly group = new THREE.Group();
  private readonly light = new THREE.PointLight(0x82dbff,0,16,2);
  private readonly map = softSpot();
  private readonly shots = [new THREE.Group(), new THREE.Group()].map(g => {
    g.visible = false;
    this.group.add(g);
    return makeShot(g,this.map);
  });
  private next = 0;
  private readonly hitScratch: RayHit = {
    hit:false,t:0,x:0,y:0,z:0,nx:0,ny:1,nz:0,ar:0,ag:0,ab:0,er:0,eg:0,eb:0,
  };

  constructor() { this.group.add(this.light); }

  fireFromTurret(pivot: THREE.Object3D) {
    pivot.updateWorldMatrix(true,false);
    const matrix = pivot.matrixWorld;
    const direction = new THREE.Vector3(0,0,1).transformDirection(matrix);
    const o = new THREE.Vector3(0,.02,2.48).applyMatrix4(matrix);
    const shot = this.shots[this.next++ % this.shots.length];
    const h = this.hitScratch;
    shot.hit = raycastWorld(o.x,o.y,o.z,direction.x,direction.y,direction.z,195,h);
    shot.end.copy(o).addScaledVector(direction,shot.hit ? h.t : 195);
    shot.age = 0;
    shot.group.visible = true;
    for (const {mesh,side,start} of shot.beams) {
      start.set(side,.02,2.48).applyMatrix4(matrix);
      mesh.quaternion.setFromUnitVectors(up,shot.end.clone().sub(start).normalize());
    }
    this.light.position.copy(o);
    this.light.color.setHex(0x82dbff);
    this.light.intensity = 75;
    if (shot.hit) {
      const n = new THREE.Vector3(h.nx,h.ny,h.nz).normalize();
      const rotation = new THREE.Quaternion().setFromUnitVectors(up,n);
      shot.surface.copy(shot.end).addScaledVector(n,.35);
      for (const p of shot.debris) {
        const angle = Math.random()*Math.PI*2;
        const speed = (p.dust ? 3 : 10)*(.3+Math.random());
        p.velocity.set(Math.sin(angle)*speed, speed*(.45+Math.random()), Math.cos(angle)*speed)
          .applyQuaternion(rotation);
        p.life = (p.dust ? .6 : .34)*(.6+.4*Math.random());
      }
    }
    this.draw(shot);
    return {hit:shot.hit,hitPoint:shot.end.clone(),direction};
  }

  update(dt:number) {
    this.light.intensity = 0;
    for (const shot of this.shots) {
      if (!shot.group.visible) continue;
      shot.age += dt;
      this.draw(shot);
    }
  }

  private draw(s:ReturnType<typeof makeShot>) {
    const t = s.age - travel;
    if (t >= (s.hit ? .6 : .05)) { s.group.visible=false; return; }
    const head = Math.min(1,(s.age+.004)/(travel+.004));
    const tail = THREE.MathUtils.clamp((s.age-.036)/(travel+.014),0,1);
    s.core.opacity = Math.min(1, (1-tail)*3);
    s.sheath.opacity = .22*s.core.opacity;
    for (const {mesh,start} of s.beams) {
      mesh.visible = tail < 1;
      mesh.position.lerpVectors(start,s.end,(head+tail)/2);
      mesh.scale.set(.034, Math.max(.001,start.distanceTo(s.end)*(head-tail)),.034);
    }
    if (t<0) this.light.intensity = 75*(t/travel)**2;
    const impact = s.hit && t>=0;
    if (impact && t<.19) {
      this.light.color.setHex(0xffbc76);
      this.light.position.copy(s.surface);
      this.light.intensity = 235*(1-t/.19)**3;
    }
    s.flash.visible = impact && t<.15;
    if (s.flash.visible) {
      s.flash.position.copy(s.surface);
      s.flash.scale.setScalar(2+18*t);
      s.flash.material.opacity = (1-t/.15)**2;
    }
    for (const {sprite,life,dust,velocity} of s.debris) {
      sprite.visible = impact && t<life;
      if (!sprite.visible) continue;
      const f = t/life;
      sprite.position.copy(s.surface).addScaledVector(velocity,t*(1-.4*f));
      sprite.position.y -= (dust ? 1 : 12)*t*t;
      sprite.scale.setScalar(dust ? .7+2.7*f : .23-.14*f);
      sprite.material.opacity = (dust ? .48 : 1)*(1-f)**2;
    }
  }
}
