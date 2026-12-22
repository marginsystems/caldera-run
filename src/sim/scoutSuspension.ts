import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import { clamp } from './math.ts';
const stiffness = 68000; // N/m per wheel, 200 mm static sag
const rest = .96;
const bump = .25;
const radius = .91;
const wheelShape = new RAPIER.RoundCylinder(.285, .84, .07);
const axle = new Quaternion().setFromAxisAngle(new Vector3(0,0,1),Math.PI/2);

export class ScoutSuspension {
  readonly wheels = [-1,1].flatMap(side => [-2.07,0,2.07].map(z=>({
    side, x:side*2.02, z, length:rest, speed:0, spin:0, grounded:false,
    rock:false, load:0, gap:0,
  })));
  private readonly origin=new Vector3();
  private readonly down=new Vector3();
  private readonly rotation=new Quaternion();

  private readonly forward=new Vector3();
  private readonly right=new Vector3();
  private readonly normal=new Vector3();
  private readonly point=new Vector3();
  private readonly impulse=new Vector3();
  private readonly orientation=new Quaternion();

  step(world:RAPIER.World, body:RAPIER.RigidBody, speed:number, turn:number, dt:number) {
    const pos=body.translation();
    const q=this.orientation.copy(body.rotation());
    this.rotation.copy(q).multiply(axle);
    this.down.set(0,-1,0).applyQuaternion(q);
    for(const w of this.wheels) {
      // Sweep the entire tread along the guide. Fixed geometry includes the
      // beveled convex rock colliders as well as the Rapier terrain heightfield.
      this.origin.set(w.x,.8,w.z).applyQuaternion(q).add(pos);
      const hit=world.castShape(this.origin,this.rotation,this.down,wheelShape,0,3,true,
        RAPIER.QueryFilterFlags.ONLY_FIXED,0x0002_0001);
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
      if(!hit || !w.grounded) {
        w.load=0;
        continue;
      }
      // Resolve tire slip at the contact patch. Differential wheel speeds
      // steer the six fixed axles. Airborne tires cannot turn the body.
      // Rapier 0.21 World.castShape returns the fixed collider's world-space
      // normal first. normal2 is in the rotating cylinder's local frame.
      this.normal.copy(hit.normal1);
      this.right.set(1,0,0).applyQuaternion(q);
      this.forward.crossVectors(this.right,this.normal).normalize();
      this.right.crossVectors(this.normal,this.forward);
      this.point.copy(this.origin).addScaledVector(this.down,.8+w.length)
        .addScaledVector(this.normal,-radius);
      const v=body.velocityAtPoint(this.point);
      const rolling=this.forward.dot(v);
      w.spin+=rolling*dt/radius;
      const damper=w.speed*(w.speed<0 ? 7400 : 10500);
      const stop=Math.max(0,bump-ground)*240000;
      w.load=clamp((rest-w.length)*stiffness-damper+stop,0,120000);
      const drive=clamp((speed-turn*w.x-rolling)*5200,-12500,12500);
      const side=-this.right.dot(v)*(w.z===0 ? 7000 : 2200);
      const grip=Math.min(1,1.1*w.load/Math.max(1,Math.hypot(drive,side)));
      this.impulse.copy(this.normal).multiplyScalar(w.load*dt)
        .addScaledVector(this.forward,drive*grip*dt)
        .addScaledVector(this.right,side*grip*dt);
      body.applyImpulseAtPoint(this.impulse,this.point,true);
    }
  }
}
