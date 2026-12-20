import RAPIER from '@dimforge/rapier3d-compat';
import { Object3D, Quaternion, Vector3 } from 'three';
import { clamp, wrapAngle } from './math.ts';
import { RAPIER_RIG_SPEC } from './rapierEngine.ts';
import { terrainMeshHeightAt } from './worldLayout.ts';

const mass = 6000;
const gravity = -RAPIER_RIG_SPEC.gravityY;
const stiffness = 68000; // N/m per wheel, 200 mm static sag
const rest = .96;
const bump = .25;
const radius = .91;
const wheelShape = new RAPIER.RoundCylinder(.285, .84, .07);
const axle = new Quaternion().setFromAxisAngle(new Vector3(0,0,1),Math.PI/2);

// The patrol controller prescribes the ground track. Vertical, pitch and roll
// dynamics come from six spring loads, integrated at the crawler physics rate.
export class ScoutSuspension {
  readonly wheels = [-1,1].flatMap(side => [-2.07,0,2.07].map(z=>({
    side, x:side*2.02, z, length:rest, speed:0, spin:0, grounded:false,
    rock:false, load:0, gap:0,
  })));
  private vy=0;
  private pitchRate=0;
  private rollRate=0;
  private readonly origin=new Vector3();
  private readonly down=new Vector3();
  private readonly rotation=new Quaternion();

  settle(world:RAPIER.World, hull:Object3D, x:number,z:number,yaw:number) {
    hull.position.set(x,terrainMeshHeightAt(x,z)+1.72,z);
    hull.rotation.set(0,yaw,0,'YXZ');
    for(let i=0;i<100;i++) this.step(world,hull,x,z,yaw,1/120);
  }

  step(world:RAPIER.World, hull:Object3D, x:number,z:number,yaw:number,dt:number) {
    const pos=hull.position, r=hull.rotation;
    const distance=(x-pos.x)*Math.sin(yaw)+(z-pos.z)*Math.cos(yaw);
    const turn=wrapAngle(yaw-r.y);
    pos.x=x;
    pos.z=z;
    r.y=yaw;
    this.rotation.copy(hull.quaternion).multiply(axle);
    this.down.set(0,-1,0).applyQuaternion(hull.quaternion);
    let force=-mass*gravity, pitchTorque=0, rollTorque=0;
    for(const w of this.wheels) {
      // Sweep the entire tread along the guide. Fixed geometry includes the
      // beveled convex rock colliders as well as the Rapier terrain heightfield.
      this.origin.set(w.x,.8,w.z).applyQuaternion(hull.quaternion).add(pos);
      const hit=world.castShape(this.origin,this.rotation,this.down,wheelShape,0,3,true,
        RAPIER.QueryFilterFlags.ONLY_FIXED);
      const ground=hit ? hit.time_of_impact-.8 : Infinity;
      const previous=w.length;
      // Free extension follows a damped unsprung mass, rather than snapping
      // the tyre to the floor on the far side of a ledge.
      w.speed+=((rest-w.length)*stiffness-2900*w.speed)*dt/135;
      const free=Math.min(rest,w.length+w.speed*dt);
      w.length=clamp(Math.min(free,ground),bump,rest);
      w.grounded=ground<=free+.001;
      w.rock=!!hit && w.grounded && hit.collider.shapeType()===RAPIER.ShapeType.RoundConvexPolyhedron;
      w.gap=ground-w.length;
      w.speed=clamp((w.length-previous)/dt,-4,4);
      if(w.grounded) w.spin+=(distance-turn*w.x)/radius;
      const compression=rest-w.length;
      const damper=w.speed*(w.speed<0 ? 7400 : 10500);
      const stop=Math.max(0,bump-ground)*240000;
      w.load=w.grounded ? clamp(compression*stiffness-damper+stop,0,120000) : 0;
      force+=w.load*(-this.down.y);
      pitchTorque-=w.load*w.z;
      rollTorque+=w.load*w.x;
    }
    this.vy+=force*dt/mass;
    this.pitchRate+=(pitchTorque-6500*this.pitchRate)*dt/19000;
    this.rollRate+=(rollTorque-7000*this.rollRate)*dt/14500;
    pos.y+=this.vy*dt;
    r.x+=this.pitchRate*dt;
    r.z+=this.rollRate*dt;
  }
}
