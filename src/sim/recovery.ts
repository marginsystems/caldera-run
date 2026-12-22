import {attach,move,obstruction,segment} from './shell.ts';
import R from '@dimforge/rapier3d-compat';
import {Quaternion,Vector3} from 'three';
import {clamp} from './math.ts';

// Hoop centreline in hull metres, repeated fore and aft of the payload.
export const hoops=[-4.75,4.75];
// Include the outward bow of the swept CAD spline between its control points.
const half=[[2.14,1],[2.174,1.92],[2.14,2.45],[2.03,2.784],
  [1.86,3.186],[1.68,3.48],[1.408,3.749],[1.057,3.946],[.82,4.04],[.482,4.143]];
export const arch=[...half.map(([x,y])=>[-x,y]),[0,4.21],...half.reverse()];

export class Jack {
  readonly base:Vector3;
  readonly axis=new Vector3(0,0,-1);
  length=1.58;
  get deployed(){return this.sweep>0}
  get status(){
    if(this.load>0)return Math.ceil(this.load/1000)+' kN';
    if(!this.sweep)return 'STOW';
    return this.sweep<1?'SWING':this.length.toFixed(1)+' m';
  }
  load=0;
  private sweep=0;
  private elevation=0;
  private parts:R.Collider[]=[];
  readonly side:number;
  constructor(side:number){this.side=side;this.base=new Vector3(side*2.48,1.76,.81)}
  private poses(axis:Vector3,length:number){
    const tip=this.base.clone().addScaledVector(axis,length);
    return [segment(this.base,tip,.17),
      {p:tip.clone().addScaledVector(axis,.15),q:new Quaternion().setFromUnitVectors(new Vector3(0,1,0),axis),
        shape:new R.Cylinder(.09,.25)}];
  }
  install(w:R.World,b:R.RigidBody){
    this.parts=this.poses(this.axis,this.length).map(p=>attach(w,b,p));
  }
  reset(){
    this.load=this.sweep=0;
    this.axis.set(0,0,-1);
    this.length=1.58;
    this.poses(this.axis,this.length).forEach((p,i)=>move(this.parts[i],p));
  }
  step(world:R.World,body:R.RigidBody,on:boolean,dt:number){
    this.load=0;
    if(!on && !this.sweep)return;
    const q=new Quaternion().copy(body.rotation());
    if(!this.sweep)this.elevation=new Vector3(0,1,0).applyQuaternion(q).y<-.68?1.13:-.24;
    const sweep=clamp(this.sweep+(on?1.35:this.length<=1.58?-1.35:0)*dt,0,1);
    const length=clamp(this.length+(on?sweep===1?1.75:0:-2.6)*dt,1.58,6.13);
    if(sweep===this.sweep && length===this.length)return;
    const a=sweep*Math.PI/2;
    const axis=new Vector3(this.side*Math.cos(this.elevation)*Math.sin(a),Math.sin(this.elevation)*Math.sin(a),-Math.cos(a));
    const next=this.poses(axis,length),prev=this.poses(this.axis,this.length);
    for(const i of [1,0]){
      const hit=obstruction(world,body,prev[i],next[i]);
      if(!hit)continue;
      // A stalled hinge can still push. The force acts at the actual
      // loaded contact, including during the first degrees of deployment.
      const normal=new Vector3().copy(hit.normal1);
      const speed=normal.dot(body.velocityAtPoint(hit.point1));
      this.load=clamp((on?380000:95000)-speed*155000,0,480000);
      body.applyImpulseAtPoint(normal.multiplyScalar(this.load*dt),hit.point1,true);
      return;
    }
    this.sweep=sweep;
    this.axis.copy(axis);
    this.length=length;
    next.forEach((p,i)=>move(this.parts[i],p));
  }
}
