import { REMIX } from '../remix.config.ts';
import {shellGroups} from '../sim/shell.ts';
import RAPIER from '@dimforge/rapier3d-compat';
import * as T from 'three';
import { TurretPulseFx, type Trace } from '../fx/turretFx.ts';
import type { CrawlerState } from '../sim/crawlerSim.ts';
import { clamp, wrapAngle } from '../sim/math.ts';
import { spineX, terrainMeshHeightAt } from '../sim/worldLayout.ts';
import { ScoutSuspension } from '../sim/scoutSuspension.ts';
import { scout } from './scoutModel.ts';

class Patrol {
  readonly model: ReturnType<typeof scout>;
  readonly body: RAPIER.RigidBody;
  readonly fx = new TurretPulseFx();
  private decisionTime=0;
  private speed=0;
  private turn=0;
  private goalX=0;
  private goalZ=0;
  private rethink=0;
  private stuck=0;
  private reverse=0;
  private escape=1;
  private seed:number;
  private readonly heading=new T.Vector3();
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

  constructor(player:CrawlerState, center:number, radius:number, paint:number, sound:()=>void, asset:T.Group, seed=0) {
    this.player=player;
    this.center=center;
    this.radius=radius;
    this.sound=sound;
    this.model=scout(asset,paint);
    this.seed=paint^seed;
    const z=center+radius*.54, x=spineX(z)+6.7;
    this.model.chassis.position.set(x,terrainMeshHeightAt(x,z)+1.85,z);
    this.model.chassis.rotation.y=Math.PI;
    const {position:p,quaternion:q}=this.model.chassis;
    const world=player.rapierRig.world;
    this.body=world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setCanSleep(false)
      .setAdditionalMassProperties(6000,{x:0,y:-.45,z:0},{x:19000,y:26000,z:14500},new T.Quaternion())
      .setAngularDamping(.48).setLinearDamping(.05)
      .setTranslation(p.x,p.y,p.z).setRotation(q));
    for (const [w,h,d,y] of [[2.2,.66,2.85,-.12],[1.42,.48,1.55,.67],[.85,.4,.94,1.46]]) {
      world.createCollider(RAPIER.ColliderDesc.roundCuboid(w,h,d,.06)
        .setTranslation(0,y,0).setDensity(0).setCollisionGroups(0x0001_ffff),this.body);
    }
    this.sync();
  }

  get status() { return this.offline>0 ? 'offline' : this.alert>0 ? 'hostile' : 'neutral'; }

  strike() {
    if(this.offline>0) return;
    this.decisionTime=0;
    if (++this.hits >= REMIX.patrols.hitsToDisable) {
      this.offline=REMIX.patrols.offlineSeconds;
      this.alert=this.hits=0;
      return;
    }
    if(!this.alert) this.cooldown=REMIX.patrols.firstShotDelay;
    this.alert=REMIX.patrols.alertSeconds;
    this.reverse=this.stuck=0;
  }

  private random() {
    this.seed=(Math.imul(this.seed,1664525)+1013904223)>>>0;
    return this.seed/4294967296;
  }

  private readBody() {
    this.model.chassis.position.copy(this.body.translation());
    this.model.chassis.quaternion.copy(this.body.rotation());
  }

  physics(dt:number) {
    this.suspension.step(this.player.rapierRig.world,this.body,this.speed,this.turn,dt);
  }

  private drive(dt:number,distance:number) {
    const {position:p,quaternion:q}=this.model.chassis;
    const h=this.heading.set(0,0,1).applyQuaternion(q);
    const yaw=Math.atan2(h.x,h.z);
    this.rethink-=dt;
    if(this.offline) {
      this.speed=this.turn=0;
      return;
    }
    if(!this.alert && distance<REMIX.patrols.shyDistance) {
      this.goalX=2*p.x-this.player.x;
      this.goalZ=2*p.z-this.player.z;
      this.rethink=0;
    } else if(this.alert) {
      this.goalX=this.player.x;
      this.goalZ=this.player.z;
      this.rethink=0;
    } else if(this.rethink<=0 || Math.hypot(this.goalX-p.x,this.goalZ-p.z)<6) {
      // Sample new destinations inside the basin, biased toward open ground.
      let best=-Infinity;
      for(let i=0;i<10;i++) {
        const z=this.center+(this.random()*2-1)*this.radius;
        const x=spineX(z)+(this.random()*2-1)*9;
        const dx=x-p.x,dz=z-p.z;
        const score=Math.min(38,Math.hypot(dx,dz)) + .16*(h.x*dx+h.z*dz)
          + this.random()*18 - Math.max(0,18-Math.hypot(x-this.player.x,z-this.player.z));
        if(score>best) {best=score; this.goalX=x; this.goalZ=z;}
      }
      this.rethink=8+this.random()*6;
    }
    let error=wrapAngle(Math.atan2(this.goalX-p.x,this.goalZ-p.z)-yaw);
    // Avoid tall obstacles and steep drops while keeping small rocks climbable.
    if(Math.abs(error)<1.2 && distance>12) {
      let best=Infinity, offset=0;
      for(const a of [error,0,.6,-.6,1.15,-1.15]) {
        const x=p.x+Math.sin(yaw+a)*9,z=p.z+Math.cos(yaw+a)*9;
        const grade=Math.abs(terrainMeshHeightAt(x,z)-(p.y-1.67));
        this.axis.set(Math.sin(yaw+a),0,Math.cos(yaw+a));
        const obstacle=this.player.rapierRig.world.castRay(
          new RAPIER.Ray(p,this.axis),9,true,undefined,undefined,undefined,this.body);
        const cost=(obstacle ? 10-obstacle.timeOfImpact : 0)+Math.abs(error-a)+.45*Math.abs(a)+Math.max(0,grade-2)*2;
        if(cost<best){best=cost;offset=a;}
      }
      error=offset;
    }
    const v=this.body.linvel();
    this.turn=clamp(error*2.4,-1.65,1.65);
    this.speed=(this.alert ? REMIX.patrols.huntSpeed : REMIX.patrols.roamSpeed)*Math.max(0,Math.cos(error))*
      (this.alert ? clamp((distance-11)/9,0,1) : 1);
    if(this.speed>2 && Math.hypot(v.x,v.z)<.8) this.stuck+=dt;
    else this.stuck=0;
    if(this.stuck>1.4) {
      this.reverse=1.6;
      this.escape=this.random()<.5 ? -1 : 1;
      this.rethink=this.stuck=0;
    }
    if(this.reverse>0) {
      this.reverse-=dt;
      this.speed=-3;
      this.turn=this.escape;
    }
  }

  sync() {
    this.readBody();
    const {articulate,lamp}=this.model;
    if(this.offline) lamp.color.setRGB(.04,.04,.04);
    else if(this.alert) lamp.color.setRGB(...REMIX.patrols.huntLight);
    else lamp.color.setRGB(...REMIX.patrols.calmLight);
    articulate(this.suspension);
  }

  step(dt:number) {
    this.fx.update(dt);
    this.readBody();
    const {chassis,gun}=this.model;
    const p=this.player;
    const distance=Math.hypot(p.x-chassis.position.x,p.z-chassis.position.z);
    this.offline=Math.max(0,this.offline-dt);
    this.alert=distance>REMIX.patrols.giveUpDistance ? 0 : Math.max(0,this.alert-dt);
    if(!this.alert) this.hits=0;
    // Navigation at 15 Hz, suspension and traction every physics substep.
    this.decisionTime-=dt;
    if(this.decisionTime<=0) {
      this.decisionTime=1/15;
      this.drive(this.decisionTime,distance);
    }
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
    if(!hit || !(hit.collider.collisionGroups() & 0x0006_0000)) return;
    this.cooldown=REMIX.patrols.reload;
    this.fx.fireFromTurret(gun,()=>({
      distance:Math.max(.05,hit.timeOfImpact-2.48),normal:new T.Vector3().copy(hit.normal),
    }));
    this.sound();
    const hull=p.rapierRig.hullBody;
    hull.applyImpulse(this.axis.multiplyScalar(REMIX.patrols.push*hull.mass()),true);
    p.cameraImpulse=Math.max(p.cameraImpulse,.8);
  }
}

export class Patrols {
  readonly group = new T.Group();
  readonly units: Patrol[];
  private readonly player: CrawlerState;
  constructor(player:CrawlerState, sound:()=>void, asset:T.Group, seed=0) {
    this.player=player;
    this.units=REMIX.patrols.units.map(u=>new Patrol(player,u.z,u.radius,u.color,sound,asset,seed));
    player.rapierRig.beforeWorldStep=dt=>{ for(const unit of this.units) unit.physics(dt); };
    for(const unit of this.units) this.group.add(unit.model.chassis,unit.fx.group);
  }

  // Same first solid surface for pointer, barrel sight and shot. Ignore CR-07 itself.
  readonly trace:Trace = (origin,direction) => {
    const hit=this.player.rapierRig.world.castRayAndGetNormal(
      new RAPIER.Ray(origin,direction),REMIX.pulse.range,true,undefined,shellGroups);
    if(!hit) return null;
    const index=this.units.findIndex(u=>u.body.handle===hit.collider.parent()?.handle);
    return {distance:hit.timeOfImpact,normal:new T.Vector3().copy(hit.normal),
      target:index<0 ? undefined : index};
  };

  strike(index?:number) { if(index!==undefined) this.units[index].strike(); }
  step(dt:number) { for(const unit of this.units) unit.step(dt); }
  sync() { for(const unit of this.units) unit.sync(); }
}
