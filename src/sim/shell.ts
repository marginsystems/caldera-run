import R from '@dimforge/rapier3d-compat';
import {Quaternion,Vector3} from 'three';
import manifest from '../vehicle/cadManifest.json' with {type:'json'};
import {park,shoulder,toolHeight} from './coreLab.ts';
import {wrapAngle} from './math.ts';

// Group 4 sees the common world and full-size basalt, excluding tyre proxies.
export const shellGroups=0x0004_0009;
const up=new Vector3(0,1,0);
const pod=manifest.research_pod;
export const turretMount=new Vector3(pod.scanner_x,pod.scanner_y,pod.scanner_z);
const pivot=new Vector3(0,.58,.52); // TurretBarrels node, metres
const pitchAxis=new Vector3(1,0,0);
type Pose={p:Vector3,q:Quaternion,shape:R.Shape};
export function mount(w:R.World,b:R.RigidBody,desc:R.ColliderDesc){
  return w.createCollider(desc.setDensity(0).setFriction(.38).setRestitution(0).setCollisionGroups(shellGroups),b);
}
export function segment(a:Vector3,b:Vector3,r:number){
  const delta=b.clone().sub(a);
  return {p:a.clone().lerp(b,.5),q:new Quaternion().setFromUnitVectors(up,delta.clone().normalize()),
    shape:new R.Capsule(delta.length()/2,r)};
}
export function attach(w:R.World,b:R.RigidBody,s:Pose){
  return mount(w,b,new R.ColliderDesc(s.shape).setTranslation(s.p.x,s.p.y,s.p.z).setRotation(s.q));
}
export function move(c:R.Collider,s:Pose){
  if(s.shape instanceof R.Capsule && Math.abs(c.halfHeight()-s.shape.halfHeight)>1e-6)
    c.setHalfHeight(s.shape.halfHeight);
  c.setTranslationWrtParent(s.p);
  c.setRotationWrtParent(s.q);
}

// Reject only *increasing* penetration, so a loaded actuator can reverse.
export function obstruction(w:R.World,b:R.RigidBody,from:Pose,to:Pose){
  const q=new Quaternion().copy(b.rotation()),t=b.translation();
  const p=to.p.clone().applyQuaternion(q).add(t),rot=q.clone().multiply(to.q);
  let hit:R.ShapeContact|undefined;
  w.intersectionsWithShape(p,rot,to.shape,c=>{
    const next=c.contactShape(to.shape,p,rot,0);
    if(!next)return true;
    const prev=c.contactShape(from.shape,from.p.clone().applyQuaternion(q).add(t),q.clone().multiply(from.q),0);
    if(next.distance<(prev?.distance??0)-1e-6 && (!hit||next.distance<hit.distance))hit=next;
    return true;
  },R.QueryFilterFlags.ONLY_FIXED,shellGroups);
  return hit;
}

function gun(yaw:number,pitch:number,recoil:number){
  const q=new Quaternion().setFromAxisAngle(up,yaw);
  const origin=pivot.clone();
  origin.z-=.44*recoil;
  origin.applyQuaternion(q).add(turretMount);
  const barrels=q.clone().multiply(new Quaternion().setFromAxisAngle(pitchAxis,pitch));
  return [
    {p:new Vector3(0,.69,-.29).applyQuaternion(q).add(turretMount),q,shape:new R.RoundCuboid(1.04,.54,1.23,.15)},
    ...[-.18,.18].map(x=>({p:new Vector3(x,.017,1.223).applyQuaternion(barrels).add(origin),
      q:barrels,shape:new R.RoundCuboid(.09,.11,1.18,.09)}))
  ];
}
function drill(tip:Vector3){
  const wrist=tip.clone().addScaledVector(up,toolHeight);
  // Leave the cutting crown free to enter its intended bore.
  return [segment(shoulder,wrist,.205),segment(wrist,tip.clone().addScaledVector(up,.46),.225)];
}

export class Shell {
  private w:R.World;
  private body:R.RigidBody;
  private stops:R.Collider[]=[];
  private gunParts:R.Collider[];
  private drillParts:R.Collider[];
  readonly tip=park.clone();
  constructor(w:R.World,b:R.RigidBody){
    this.w=w;this.body=b;
    const box=(x:number,y:number,z:number,hx:number,hy:number,hz:number,r=.05)=>
      mount(w,b,R.ColliderDesc.roundCuboid(hx-r,hy-r,hz-r,r).setTranslation(x,y,z));
    const tube=(a:Vector3,end:Vector3,r:number)=>attach(w,b,segment(a,end,r));
    // CAD recovery.glb, measured in the same Y-up hull frame as the hoop stations.
    for(const s of [-1,1]){
      this.stops.push(box(s*1.68,3.48,0,.091,.105,4.75));
      for(const k of [-1,1]){
        tube(new Vector3(s*2.14,2.24,k*4.75),new Vector3(s*1.68,3.48,k*3.5),.055);
        box(s*2.01,1.12,k*4.75,.25,.24,.185);
        box(s*2.68,-.26,k*2.1,.225,.33,.33,.1);
        box(s*2.16,-.09,k*2.1,.53,.26,.26,.08);
        box(s*1.58,-.12,k*5.45,.39,.39,.84,.12);
        box(s*1.98,.68,k*3.65,.16,.47,.48,.12);
        box(s*1.12,.95,k*7.77,.41,.19,.24);
      }
      box(s*2.28,1.7,.81,.46,.27,.29,.12);
      box(s*2.24,1.62,-.48,.37,.08,.12);
      box(s*1.04,2.7,-4.65,.72,.34,.57,.12);
      box(s*.97,2.24,6.82,.34,.17,.25);
    }
    box(0,1,7.29,1.9,.77,.63,.19);
    box(0,.93,-7.34,1.88,.81,.7,.2);
    box(0,.68,8.18,.83,.34,.58,.15);
    box(0,1.35,5.96,1.94,.87,1.12,.13);
    this.stops.push(mount(w,b,R.ColliderDesc.ball(.59).setTranslation(pod.dish_x,pod.dish_y+pod.dish_pivot_dy,pod.dish_z)));
    tube(new Vector3(.82,2,4.55),new Vector3(1.06,3.2,4.55),.23);
    this.gunParts=gun(0,.04,0).map(p=>attach(w,b,p));
    this.drillParts=drill(park).map(p=>attach(w,b,p));
  }
  reset(){
    gun(0,.04,0).forEach((p,i)=>move(this.gunParts[i],p));
    drill(park).forEach((p,i)=>move(this.drillParts[i],p));
    this.tip.copy(park);
  }
  tool(tip=park){
    if(this.tip.equals(tip))return true;
    const poses=drill(tip),prev=drill(this.tip);
    if(poses.some((p,i)=>obstruction(this.w,this.body,prev[i],p)))return false;
    poses.forEach((p,i)=>move(this.drillParts[i],p));
    this.tip.copy(tip);
    return true;
  }
  aim(s:{turretYaw:number,turretPitch:number,turretRecoil:number},yaw:number,pitch:number,recoil:number){
    // Sample the entire arc at < 3 cm muzzle travel. Use the same stops
    // for pointer aim, automatic centring and the return from recoil.
    const dy=wrapAngle(yaw-s.turretYaw),dp=pitch-s.turretPitch,dr=recoil-s.turretRecoil;
    const steps=Math.ceil((3.4*Math.abs(dy)+2.6*Math.abs(dp)+.44*Math.abs(dr))/.028);
    if(!steps || (Math.abs(dp)<1e-6 && !dy && !dr))return;
    let poses=gun(s.turretYaw,s.turretPitch,s.turretRecoil);
    for(let n=0;n<steps;n++){
      const y=wrapAngle(s.turretYaw+dy/steps),p=s.turretPitch+dp/steps,r=s.turretRecoil+dr/steps;
      const next=gun(y,p,r);
      if(next.some((part,i)=>obstruction(this.w,this.body,poses[i],part)))break;
      // Check the barrel against the roof and the rover's own rail/dish in local space.
      if(next.slice(1).some(part=>{
        const end=part.p.clone().add(new Vector3(0,0,1.18).applyQuaternion(part.q));
        if(end.y<pod.roof_y+.2 && Math.abs(end.x)<2)return true;
        return this.stops.some(stop=>part.shape.intersectsShape(part.p,part.q,stop.shape,
          stop.translationWrtParent()!,stop.rotationWrtParent()!));
      }))break;
      s.turretYaw=y;s.turretPitch=p;s.turretRecoil=r;
      poses=next;
    }
    poses.forEach((p,i)=>move(this.gunParts[i],p));
  }
}

// The strut pins on the swing axle and slider move even with the drive off.
// Refit at 1 cm of travel to avoid rebuilding sleeping contacts for jitter.
export class Struts {
  private parts:R.Collider[]=[];
  private last=Infinity;
  private world:R.World;
  private body:R.RigidBody;
  private side:number;
  private z:number;
  private axle:boolean;
  constructor(world:R.World,body:R.RigidBody,side:number,z:number,axle:boolean){
    this.world=world;this.body=body;this.side=side;this.z=z;this.axle=axle;
  }
  update(value:number){
    if(Math.abs(value-this.last)<(this.axle ? .005 : .01))return;
    this.last=value;
    const s=this.side,z=this.z;
    const fit=(i:number,a:Vector3,b:Vector3,r:number)=>{
      const part=segment(a,b,r);
      if(this.parts[i])move(this.parts[i],part);
      else this.parts[i]=attach(this.world,this.body,part);
    };
    if(this.axle){
      const w=manifest.wheel;
      const pin=(u:number,y:number,dz:number)=>new Vector3(s*u,y,0).applyAxisAngle(new Vector3(0,0,1),value)
        .add(new Vector3(s*w.diff_pivot_x,w.diff_pivot_y,z+dz));
      for(const [i,dz] of [-w.coilover_dz,w.coilover_dz].entries()){
        fit(i,new Vector3(s*w.coilover_hull_x,w.coilover_hull_y,z+dz),pin(w.shock_arm_u,w.shock_arm_dy,dz),.2);
      }
      fit(2,new Vector3(s*w.arm_pivot_x,w.arm_pivot_y,Math.sign(z)*w.arm_pivot_abs_z),
        pin(w.radius_arm_u,.04,-Math.sign(z)*.175),.11);
    }else{
      const b=manifest.bogie;
      for(const [i,x] of [s*b.outer_arm_x,s*b.inner_strut_x].entries()){
        fit(i,new Vector3(x,i?-.4:-.59,z),new Vector3(x,value+.249,z),.19);
      }
    }
  }
}

export const whips=[[-1.12,2.04,-6.48,2.7],[1.12,2.04,-6.48,3.45],
  [-1.14,2.04,1.05,2.7],[1.14,2.04,1.05,3.45]] as const;
const cap=new R.Ball(.055);
export function whipReach(w:R.World,b:R.RigidBody,index:number,pitch:number,roll:number){
  const [x,y,z,length]=whips[index];
  const q=new Quaternion().copy(b.rotation());
  const start=new Vector3(x,y,z).applyQuaternion(q).add(b.translation());
  const dir=new Vector3(-Math.sin(roll),Math.cos(roll)*Math.cos(pitch),Math.cos(roll)*Math.sin(pitch)).applyQuaternion(q);
  const hit=w.castShape(start,q,dir,cap,0,length,true,R.QueryFilterFlags.ONLY_FIXED,shellGroups);
  return hit?Math.max(0,hit.time_of_impact-.01):length;
}
