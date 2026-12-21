import R from '@dimforge/rapier3d-compat';
import {Quaternion,Vector3} from 'three';
import {clamp} from './math.ts';

// Hoop centreline in hull metres, repeated fore and aft of the payload.
export const hoops=[-4.75,4.75];
export const arch=[[-2.14,1],[-2.14,2.45],[-1.68,3.48],[-.82,4.04],[0,4.21],
  [.82,4.04],[1.68,3.48],[2.14,2.45],[2.14,1]];
const shoe=new R.Ball(.24);
const identity=new Quaternion();
export class Jack {
  readonly base:Vector3;
  readonly axis=new Vector3(0,0,-1);
  length=1.58;
  load=0;
  private sweep=0;
  private elevation=0;
  private stroke=0;
  readonly side:number;
  constructor(side:number){this.side=side;this.base=new Vector3(side*2.48,1.76,.81)}
  reset(){
    this.load=this.sweep=this.stroke=0;
    this.axis.set(0,0,-1);
    this.length=1.58;
  }
  step(world:R.World,body:R.RigidBody,on:boolean,dt:number){
    if(!on && !this.sweep)return;
    const q=new Quaternion().copy(body.rotation());
    if(!this.sweep)this.elevation=new Vector3(0,1,0).applyQuaternion(q).y<-.68?1.13:-.24;
    // Swing clear before extending. Retract completely before folding.
    if(on || !this.stroke)this.sweep=clamp(this.sweep+(on?2:-2)*dt,0,1);
    if(this.sweep===1 || !on)this.stroke=clamp(this.stroke+(on?1.75:-2.6)*dt,0,4.55);
    const a=this.sweep*Math.PI/2;
    this.axis.set(this.side*Math.cos(this.elevation)*Math.sin(a),Math.sin(this.elevation)*Math.sin(a),-Math.cos(a));
    const origin=this.base.clone().applyQuaternion(q).add(body.translation());
    const dir=this.axis.clone().applyQuaternion(q);
    const reach=1.58+this.stroke;
    const hit=world.castShape(origin,identity,dir,shoe,0,reach,true,R.QueryFilterFlags.ONLY_FIXED);
    this.load=0;
    this.length=hit?hit.time_of_impact:reach;
    if(!hit || !on)return;
    const n=new Vector3().copy(hit.normal1);
    const alignment=-dir.dot(n);
    if(alignment<.08)return;
    const point=origin.addScaledVector(dir,this.length).addScaledVector(n,-shoe.radius);
    const speed=n.dot(body.velocityAtPoint(point));
    // Pressure relief and flow limit. Only the compressed pad transmits force.
    this.stroke=Math.min(this.stroke,Math.max(0,this.length-1.58+.32));
    this.load=clamp((reach-this.length)*alignment*1650000-speed*125000,0,480000);
    body.applyImpulseAtPoint(n.multiplyScalar(this.load*dt),point,true);
  }
}
