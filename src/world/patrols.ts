import RAPIER from '@dimforge/rapier3d-compat';
import * as T from 'three';
import { TurretPulseFx, type Trace } from '../fx/turretFx.ts';
import type { CrawlerState } from '../sim/crawlerSim.ts';
import { spineX } from '../sim/worldLayout.ts';
import { ScoutSuspension } from '../sim/scoutSuspension.ts';
import { scout } from './scoutModel.ts';

class Patrol {
  readonly model: ReturnType<typeof scout>;
  readonly body: RAPIER.RigidBody;
  readonly fx = new TurretPulseFx();
  private phase = 1;
  readonly suspension = new ScoutSuspension();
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

  constructor(player:CrawlerState, center:number, radius:number, paint:number, sound:()=>void, asset:T.Group) {
    this.player=player;
    this.center=center;
    this.radius=radius;
    this.sound=sound;
    this.model=scout(asset,paint);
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

  private place(dt=0) {
    const {chassis}=this.model;
    const z=this.center+this.radius*Math.cos(this.phase);
    const x=spineX(z)+8.0*Math.sin(this.phase);
    const dz=-this.radius*Math.sin(this.phase);
    const dx=8.0*Math.cos(this.phase)+dz*(spineX(z+.5)-spineX(z-.5));
    const yaw=Math.atan2(dx,dz);
    const world=this.player.rapierRig.world;
    if(dt) this.suspension.step(world,chassis,x,z,yaw,dt);
    else this.suspension.settle(world,chassis,x,z,yaw);
  }

  sync() {
    const {articulate,lamp}=this.model;
    if(this.offline) lamp.color.setRGB(.04,.04,.04);
    else if(this.alert) lamp.color.setRGB(5,.035,.01);
    else lamp.color.setRGB(.55,1.7,1.4);
    articulate(this.suspension);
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
    }
    this.place(dt);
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
  constructor(player:CrawlerState, sound:()=>void, asset:T.Group) {
    this.player=player;
    this.units=[new Patrol(player,103,34,0xd37932,sound,asset),new Patrol(player,455,95,0x7498a3,sound,asset)];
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
