import RAPIER from '@dimforge/rapier3d-compat';
import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TurretPulseFx, type Trace } from '../fx/turretFx.ts';
import type { CrawlerState } from '../sim/crawlerSim.ts';
import { spineX, terrainMeshHeightAt } from '../sim/worldLayout.ts';


const height = terrainMeshHeightAt;

// Bake the fixed trim into one vertex-coloured draw per assembly.
function assembly(parent: T.Group) {
  const parts: T.BufferGeometry[] = [];
  return {
    plate(color:number, x:number,y:number,z:number,w:number,h:number,d:number, tilt=0) {
      const g = new RoundedBoxGeometry(w,h,d,1,Math.min(.11,h*.25,d*.25));
      g.rotateX(tilt).translate(x,y,z);
      const tint = new T.Color(color);
      const colors = new Float32Array(g.attributes.position.count*3);
      for (let i=0;i<colors.length;i+=3) tint.toArray(colors,i);
      g.setAttribute('color',new T.BufferAttribute(colors,3));
      parts.push(g);
    },
    build() {
      const mesh = new T.Mesh(mergeGeometries(parts),new T.MeshStandardMaterial({
        vertexColors:true,metalness:.42,roughness:.52,
      }));
      mesh.castShadow=mesh.receiveShadow=true;
      parent.add(mesh);
    },
  };
}

function scout(paint:number) {
  const chassis=new T.Group(), gun=new T.Group();
  const steel=0x34383a, glass=0x12222b, trim=0xcac3a6;
  const body=assembly(chassis);
  body.plate(steel,0,-.36,0,3.2,.85,5.8);
  body.plate(paint,0,.1,0,3.55,.76,5.45);
  body.plate(glass,0,.65,.5,2.72,.62,2.82);
  body.plate(paint,0,1,.5,2.9,.19,3);
  body.plate(steel,0,.47,-1.86,2.64,.18,1.45);
  for(let i=0;i<7;i++) body.plate(trim,0,.59,-2.42+.18*i,2.1,.06,.07);
  for(const side of [-1,1]) {
    body.plate(trim,side*1.08,.5,2.27,.27,.08,.8);
    body.plate(steel,side*1.28,.67,1.85,.15,.65,.19);
    body.plate(steel,side*1.4,1.06,-2,.055,1.55,.055);
    for(const z of [-2,0,2]) body.plate(paint,side*1.89,.18,z,.91,.24,1.85);
  }
  body.build();
  const wheels = new T.InstancedMesh(new T.CylinderGeometry(.91,.91,.76,20).rotateZ(Math.PI/2),
    new T.MeshStandardMaterial({color:0x202024,roughness:.92}),6);
  const hubs = new T.InstancedMesh(new T.CylinderGeometry(.51,.51,.82,10).rotateZ(Math.PI/2),
    new T.MeshStandardMaterial({color:trim,metalness:.55}),6);
  wheels.castShadow=true;
  chassis.add(wheels,hubs,gun);
  gun.position.set(0,1.48,.23);
  const head=assembly(gun);
  head.plate(steel,0,-.09,0,1.62,.65,1.85);
  head.plate(paint,0,.24,0,1.68,.2,1.9);
  for(const side of [-1,1]) {
    head.plate(steel,side*.22,.02,1.67,.24,.24,1.56);
    head.plate(trim,side*.22,.02,2.22,.34,.34,.42);
  }
  head.build();
  const lamp=new T.MeshBasicMaterial();
  for(const z of [-1,1]) {
    const bar=new T.Mesh(new T.BoxGeometry(1.38,.15,.08),lamp);
    bar.position.set(0,.16,.96*z);
    gun.add(bar);
  }
  return {chassis,gun,lamp,wheels,hubs};
}

class Patrol {
  readonly model: ReturnType<typeof scout>;
  readonly body: RAPIER.RigidBody;
  readonly fx = new TurretPulseFx();
  private phase = 1;
  private readonly wheel = new T.Object3D();
  private cooldown = 0;
  private alert = 0;
  private hits = 0;
  private offline = 0;
  private readonly aim = new T.Object3D();
  private readonly local = new T.Vector3();
  private readonly axis = new T.Vector3();
  private readonly inverse = new T.Quaternion();
  private readonly pivot = new T.Vector3();

  private readonly player: CrawlerState;
  private readonly center: number;
  private readonly radius: number;
  private readonly sound: ()=>void;

  constructor(player:CrawlerState, center:number, radius:number, paint:number, sound:()=>void) {
    this.player=player;
    this.center=center;
    this.radius=radius;
    this.sound=sound;
    this.model=scout(paint);
    this.place();
    const {position:p,quaternion:q}=this.model.chassis;
    const world=player.rapierRig.world;
    this.body=world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased()
      .setTranslation(p.x,p.y,p.z).setRotation(q));
    for (const [w,h,d,y] of [[2.2,1.04,2.85,-.32],[1.42,.48,1.55,.67],[.85,.4,.94,1.46]]) {
      world.createCollider(RAPIER.ColliderDesc.roundCuboid(w,h,d,.06)
        .setTranslation(0,y,0).setCollisionGroups(0x0001_0002),this.body);
    }
    this.sync();
  }

  get status() { return this.offline>0 ? 'offline' : this.alert>0 ? 'hostile' : 'neutral'; }

  strike() {
    if(this.offline>0) return;
    if (++this.hits >= 3) {
      this.offline=15;
      this.alert=this.hits=0;
      return;
    }
    if(!this.alert) this.cooldown=1.25;
    this.alert=10;
  }

  private place() {
    const {chassis}=this.model;
    const z=this.center+this.radius*Math.cos(this.phase);
    const x=spineX(z)+7.7*Math.sin(this.phase);
    const dz=-this.radius*Math.sin(this.phase);
    const dx=7.7*Math.cos(this.phase)+dz*(spineX(z+.5)-spineX(z-.5));
    const yaw=Math.atan2(dx,dz);
    const s=Math.sin(yaw), c=Math.cos(yaw);
    const pitch=Math.atan2(height(x-2*s,z-2*c)-height(x+2*s,z+2*c),4);
    const roll=Math.atan2(height(x+2*c,z-2*s)-height(x-2*c,z+2*s),4);
    chassis.position.set(x,height(x,z)+1.64,z);
    chassis.rotation.set(pitch,yaw,roll,'YXZ');
  }

  sync() {
    const {chassis,wheels,hubs,lamp}=this.model;
    if(this.offline) lamp.color.setRGB(.04,.04,.04);
    else if(this.alert) lamp.color.setRGB(5,.035,.01);
    else lamp.color.setRGB(.55,1.7,1.4);
    let i=0;
    for(const side of [-1,1]) for(const z of [-2,0,2]) {
      const p=this.wheel.position.set(side*1.94,0,z);
      p.applyQuaternion(chassis.quaternion).add(chassis.position);
      p.y=height(p.x,p.z)+.91;
      p.sub(chassis.position).applyQuaternion(this.inverse.copy(chassis.quaternion).invert());
      this.wheel.rotation.x=this.phase*this.radius/.91;
      this.wheel.updateMatrix();
      wheels.setMatrixAt(i,this.wheel.matrix);
      hubs.setMatrixAt(i++,this.wheel.matrix);
    }
    wheels.instanceMatrix.needsUpdate=hubs.instanceMatrix.needsUpdate=true;
  }

  step(dt:number) {
    this.fx.update(dt);
    const {chassis,gun}=this.model;
    const p=this.player;
    const distance=Math.hypot(p.x-chassis.position.x,p.z-chassis.position.z);
    this.offline=Math.max(0,this.offline-dt);
    this.alert=distance>140 ? 0 : Math.max(0,this.alert-dt);
    if(!this.alert) this.hits=0;
    if(!this.offline && distance>12) {
      // Slow on the tight bends, stop short of the player.
      this.phase+=dt*(this.alert ? 2 : 5)/Math.hypot(16,this.radius*Math.sin(this.phase));
      this.place();
    }
    this.body.setNextKinematicTranslation(chassis.position);
    this.body.setNextKinematicRotation(chassis.quaternion);
    this.aim.quaternion.identity();
    if(this.alert) {
      this.pivot.copy(gun.position).applyQuaternion(chassis.quaternion).add(chassis.position);
      this.local.set(p.x,p.y+1.15,p.z).sub(this.pivot)
        .applyQuaternion(this.inverse.copy(chassis.quaternion).invert());
      this.aim.lookAt(this.local);
    }
    gun.quaternion.rotateTowards(this.aim.quaternion,dt*2.3);
    this.cooldown-=dt;
    if(!this.alert || this.cooldown>0 || gun.quaternion.angleTo(this.aim.quaternion)>.025) return;
    this.cooldown=.15;
    const world=p.rapierRig.world;
    this.axis.set(0,0,1).applyQuaternion(gun.quaternion).applyQuaternion(chassis.quaternion);
    const hit=world.castRayAndGetNormal(new RAPIER.Ray(this.pivot,this.axis),145,true,
      undefined,undefined,undefined,this.body);
    // A ridge, rock or structure between the gun and the crawler blocks fire.
    if(!hit || !(hit.collider.collisionGroups() & 0x0002_0000)) return;
    this.cooldown=2.4;
    this.fx.fireFromTurret(gun,()=>({
      distance:Math.max(.05,hit.timeOfImpact-2.48),normal:new T.Vector3().copy(hit.normal),
    }));
    this.sound();
    const hull=p.rapierRig.hullBody;
    hull.applyImpulse(this.axis.multiplyScalar(.62*hull.mass()),true);
    p.cameraImpulse=Math.max(p.cameraImpulse,.8);
  }
}

export class Patrols {
  readonly group = new T.Group();
  readonly units: Patrol[];
  private readonly player: CrawlerState;
  constructor(player:CrawlerState, sound:()=>void) {
    this.player=player;
    this.units=[new Patrol(player,103,34,0xd37932,sound),new Patrol(player,455,95,0x7498a3,sound)];
    for(const unit of this.units) this.group.add(unit.model.chassis,unit.fx.group);
  }

  // Same first solid surface for pointer, barrel sight and shot. Ignore CR-07 itself.
  readonly trace:Trace = (origin,direction) => {
    const hit=this.player.rapierRig.world.castRayAndGetNormal(
      new RAPIER.Ray(origin,direction),195,true,undefined,0x0002_0001);
    if(!hit) return null;
    const index=this.units.findIndex(u=>u.body.handle===hit.collider.parent()?.handle);
    return {distance:hit.timeOfImpact,normal:new T.Vector3().copy(hit.normal),
      target:index<0 ? undefined : index};
  };

  strike(index?:number) { if(index!==undefined) this.units[index].strike(); }
  step(dt:number) { for(const unit of this.units) unit.step(dt); }
  sync() { for(const unit of this.units) unit.sync(); }
}
