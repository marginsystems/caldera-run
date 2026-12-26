import * as T from 'three';
import type { CalderaBounceSidecar } from '../gi/calderaBounce.ts';
import { fieldFinish } from './fieldFinish.ts';

const up = new T.Vector3(0,1,0);
const suit = new T.MeshStandardMaterial({color:0x333e45,roughness:.65});
const trim = new T.MeshStandardMaterial({color:0xff7625,roughness:.47});
const steel = new T.MeshStandardMaterial({color:0x9ca5ad,metalness:.53});
const glove = new T.MeshStandardMaterial({color:0x191e23,roughness:.68});
const sphere = new T.SphereGeometry(1,16,12);

// Add the fine warp and weft in the suit's own UVs. The optional seated
// torso supplies only the broad colour blocking. Keep its source untouched.
function flightSuit(source?: T.Texture | null): T.Texture {
  const canvas = document.createElement('canvas');
  const image = source?.image as HTMLImageElement | ImageBitmap | undefined;
  canvas.width = Math.max(1024, image?.width ?? 0);
  canvas.height = Math.max(1024, image?.height ?? 0);
  const c = canvas.getContext('2d')!;
  if (image) {
    c.imageSmoothingQuality = 'high';
    c.drawImage(image, 0, 0, canvas.width, canvas.height);
  } else {
    c.fillStyle = '#fff';
    c.fillRect(0,0,canvas.width,canvas.height);
  }
  const yarn = document.createElement('canvas');
  yarn.width = yarn.height = 16;
  const y = yarn.getContext('2d')!;
  // A four-thread satin repeat, staggered at each crossing.
  for (let row = -1; row < 4; ++row) {
    for (let col = 0; col < 4; ++col) {
      y.fillStyle = 'rgba(9,18,24,.10)';
      y.fillRect(4*col,4*row,3,1);
      y.fillStyle = 'rgba(222,230,220,.08)';
      y.fillRect(4*col,4*row+2,2,(col+row+4)%4 ? 1 : 4);
    }
  }
  c.globalCompositeOperation = 'source-atop';
  c.fillStyle = c.createPattern(yarn,'repeat')!;
  c.fillRect(0,0,canvas.width,canvas.height);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.flipY = source?.flipY ?? true;
  map.anisotropy = 16;
  return map;
}

function oval(parent:T.Object3D, mat:T.Material,x:number,y:number,z:number,w:number,h:number,d:number) {
  const mesh = new T.Mesh(sphere,mat);
  mesh.position.set(x,y,z);
  mesh.scale.set(w,h,d);
  parent.add(mesh);
  return mesh;
}

export class Pilot {
  private readonly wheel = new T.Group();
  private readonly arms: {side:number, upper:T.Mesh, fore:T.Mesh, elbow:T.Mesh, wrist:T.Object3D}[]=[];
  private readonly target = new T.Vector3();
  private readonly shoulder = new T.Vector3();
  private readonly axis = new T.Vector3();
  private readonly bend = new T.Vector3();

  constructor(parent:T.Group, bounce:CalderaBounceSidecar, torso?:T.Group) {
    const seat = new T.Group();
    seat.position.set(-.60,1.27,6.115);
    parent.add(seat);
    if (!torso) suit.map ??= flightSuit();
    for (const material of [suit,trim,glove,steel]) {
      fieldFinish(material,material === steel ? 'metal' : 'textile');
      bounce.patch(material);
    }
    if (torso) {
      torso.scale.setScalar(.62);
      const seen = new Set<T.MeshStandardMaterial>();
      torso.traverse(obj=>{
        if (!(obj instanceof T.Mesh)) return;
        for (const m of Array.isArray(obj.material) ? obj.material : [obj.material]) {
          if (!(m instanceof T.MeshStandardMaterial) || seen.has(m)) continue;
          seen.add(m);
          m.map = flightSuit(m.map);
          fieldFinish(m,'textile');
          bounce.patch(m);
        }
      });
      seat.add(torso);
    } else {
      // Independent public flight suit for builds without an optional character.
      oval(seat,suit,0,.18,0,.148,.197,.088);
      oval(seat,trim,0,.328,0,.112,.028,.09);
      oval(seat,steel,0,.438,.018,.105,.13,.116);
      const visor=new T.MeshStandardMaterial({color:0x225069,metalness:.48,roughness:.18});
      fieldFinish(visor,'glass');
      oval(seat,bounce.patch(visor),0,.451,.067,.099,.076,.094);
    }
    for (const side of [-1,1]) oval(seat,suit,side*.066,.004,.075,.062,.054,.11);
    const column = new T.Group();
    column.position.set(0,.253,.261);
    column.rotation.x = .22;
    seat.add(column);
    column.add(this.wheel);
    const shaft = new T.Mesh(new T.CylinderGeometry(.024,.036,.16,16),steel);
    shaft.rotation.x = Math.PI/2;
    shaft.position.z=.088;
    column.add(shaft);
    const bellows=new T.LatheGeometry(Array.from({length:20},(_,i)=>
      new T.Vector2((i%2?.038:.032)+i*.0006,i*.005)),32);
    const boot=new T.Mesh(bellows,glove);
    boot.rotation.x=Math.PI/2;
    boot.position.z=.05;
    column.add(boot);
    const pedestal = new T.Mesh(new T.CylinderGeometry(.046,.081,.163,8),glove);
    pedestal.position.set(0,.164,.408);
    seat.add(pedestal);
    const rim = new T.Mesh(new T.TorusGeometry(.119,.010,12,56),glove);
    this.wheel.add(rim);
    for(let i=0;i<6;i++){
      const a=i*Math.PI/3;
      oval(this.wheel,steel,.023*Math.cos(a),.023*Math.sin(a),.016,.003,.003,.004);
    }
    for(const side of [-1,1]){
      const grip=new T.Mesh(new T.TorusGeometry(.119,.014,12,24,.93),suit);
      grip.rotation.z=(side===1?0:Math.PI)-.465;
      this.wheel.add(grip);
      for(let j=-1;j<=1;j++)oval(this.wheel,j?glove:trim,side*.076,.011*j,.013,.006,.004,.004);
    }
    oval(this.wheel,trim,0,0,-.008,.032,.032,.023);
    oval(this.wheel,trim,0,.119,0,.013,.011,.011);
    for (const a of [0,Math.PI,-Math.PI/2]) {
      const outline=new T.Shape();
      outline.moveTo(-.046,-.024);
      outline.quadraticCurveTo(.014,-.006,.058,-.017);
      outline.lineTo(.058,.017);
      outline.quadraticCurveTo(.014,.006,-.046,.024);
      const spoke=new T.Mesh(new T.ExtrudeGeometry(outline,{
        depth:.009,bevelSegments:2,bevelSize:.002,bevelThickness:.002
      }),steel);
      spoke.rotation.z=a;
      spoke.position.set(.059*Math.cos(a),.059*Math.sin(a),0);
      this.wheel.add(spoke);
    }
    for(const side of [-1,1]) {
      const hand = new T.Group();
      hand.position.x=side*.119;
      this.wheel.add(hand);
      oval(hand,glove,side*.009,0,-.014,.027,.038,.023);
      for(let f=-1.5;f<=1.5;f++) {
        oval(hand,suit,side*.014,f*.015,.004,.015,.008,.019);
        oval(hand,glove,0,f*.015,.014,.017,.008,.009);
      }
      oval(hand,trim,-side*.012,.016,-.009,.011,.023,.012);
      const wrist = new T.Object3D();
      wrist.position.set(side*.012,-.006,-.034);
      hand.add(wrist);
      const limb = () => {
        const m = new T.Mesh(new T.CylinderGeometry(.036,.047,1,16),suit);
        seat.add(m);
        return m;
      };
      oval(seat,suit,side*.133,.342,0,.061,.061,.062);
      this.arms.push({side,upper:limb(),fore:limb(),elbow:oval(seat,trim,0,0,0,.046,.043,.044),wrist});
    }
    const fill = new T.PointLight(0xffedd8,.42,.95,2);
    fill.position.set(.06,.45,.45);
    seat.add(fill);
  }

  private link(mesh:T.Mesh,a:T.Vector3,b:T.Vector3) {
    mesh.position.lerpVectors(a,b,.5);
    mesh.scale.y=a.distanceTo(b);
    mesh.quaternion.setFromUnitVectors(up,this.axis.subVectors(b,a).normalize());
  }

  update(steer:number) {
    this.wheel.rotation.z=-steer*1.45;
    for(const {side,upper,fore,elbow,wrist} of this.arms) {
      upper.parent!.worldToLocal(wrist.getWorldPosition(this.target));
      this.shoulder.set(.135*side,.344,0);
      const distance=this.target.distanceTo(this.shoulder);
      this.axis.subVectors(this.target,this.shoulder).normalize();
      this.bend.set(side*.52,-1,0);
      this.bend.addScaledVector(this.axis,-this.axis.dot(this.bend)).normalize();
      elbow.position.lerpVectors(this.shoulder,this.target,.5)
        .addScaledVector(this.bend,Math.sqrt(Math.max(0,.168**2-distance**2/4)));
      this.link(upper,this.shoulder,elbow.position);
      this.link(fore,elbow.position,this.target);
    }
  }
}
