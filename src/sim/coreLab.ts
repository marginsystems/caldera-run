import {Mesh, Quaternion, Raycaster, Vector3} from 'three';
import {buildSculptedBasaltRockGeo} from '../world/basalt.ts';
import {getWorldBoulders, raycastWorld, terrainMeshHeightAt, type RayHit} from './worldLayout.ts';
import {clamp} from './math.ts';

export const cameras=[-.90,.90].map(x=>new Vector3(x,2.24,6.945));
export const shoulder=new Vector3(-.6,.87,8.35);
export const dock=new Vector3(.53,1.04,8.51);
export const toolHeight=.81;
export const park=dock.clone().add(new Vector3(0,.24,0));
const rock=new Mesh(buildSculptedBasaltRockGeo());
const ray=new Raycaster();
const scratch={} as RayHit;
const up=new Vector3(0,1,0);
const toHull=(p:Vector3,pos:Vector3,inv:Quaternion)=>p.clone().sub(pos).applyQuaternion(inv);
export interface Target {
  id:number;
  point:Vector3;
  range:number;
  depth:number;
  reachable:boolean;
}

function face(id:number){
  const b=getWorldBoulders()[id];
  rock.position.set(b.x,b.y,b.z);
  rock.rotation.set(b.rotX,b.rotY,b.rotZ);
  rock.scale.set(b.sx,b.sy,b.sz);
  rock.updateMatrixWorld();
  return ray.intersectObject(rock,false)[0];
}

// Treat each visible crest as an image correspondence. A nearer surface in
// either lens invalidates the match, even for cobbles without a physics body.
export function survey(pos:Vector3,q:Quaternion,used:Set<number>):Target|null{
  const inv=q.clone().invert();
  const lenses=cameras.map(c=>c.clone().applyQuaternion(q).add(pos));
  const nearby:number[]=[];
  const rocks=getWorldBoulders();
  for(let i=0;i<rocks.length;i++){
    const b=rocks[i];
    if((b.x-pos.x)**2+(b.z-pos.z)**2<32**2)nearby.push(i);
  }
  let best:Target|null=null,score=Infinity;
  for(const id of nearby){
    const b=rocks[id];
    if(used.has(id)||b.boundH<.055)continue;
    const local=toHull(new Vector3(b.x,b.y,b.z),pos,inv);
    if(local.z<9.6||local.z>26||Math.abs(local.x)>(local.z-7)*.86)continue;
    ray.set(new Vector3(b.x,b.y+4,b.z),up.clone().negate());
    ray.far=8;
    const hit=face(id);
    if(!hit)continue;
    const point=hit.point;
    const exposed=point.y-terrainMeshHeightAt(point.x,point.z);
    if(exposed<.045)continue;
    const tip=toHull(point,pos,inv);
    const offset=tip.clone().sub(shoulder);
    offset.y+=toolHeight;
    const depth=Math.min(.22,exposed*.8,b.boundH*.9);
    const reachable=offset.clone().sub(new Vector3(0,depth,0)).length()<6.35 &&
      Math.hypot(offset.x,offset.z,park.y+toolHeight-shoulder.y)<6.32 &&
      offset.y<-.35 && Math.hypot(offset.x,offset.z)>1.46;
    const cost=(reachable?0:30)+Math.abs(tip.x)+Math.abs(tip.z-12)*.45-b.boundH;
    if(cost>=score)continue;
    const visible=lenses.every(origin=>{
      const dir=point.clone().sub(origin);
      const distance=dir.length();
      dir.normalize();
      ray.set(origin,dir);
      ray.far=distance-.015;
      if(raycastWorld(origin.x,origin.y,origin.z,dir.x,dir.y,dir.z,ray.far,scratch,Infinity))return false;
      return !nearby.some(i=>face(i)!==undefined);
    });
    if(!visible)continue;
    score=cost;
    best={id,point,range:(lenses[0].distanceTo(point)+lenses[1].distanceTo(point))/2,depth,reachable};
  }
  return best;
}

// A fictional lithology estimate from the same attributes as the rock shader.
export function assay(id:number){
  const rock=getWorldBoulders()[id];
  const iron=Math.round(7+12*(.93-rock.shade)+rock.warm*35);
  const silica=Math.round(46+8*(rock.shade-.48));
  return {iron,silica,kind:iron>=12?'Iron-rich basalt':silica>=49?'Siliceous basalt':'Olivine basalt'};
}

export function phase(t:number,start:number,duration:number){
  const u=clamp((t-start)/duration,0,1);
  return u*u*(3-2*u);
}
export const phases=[
  [0,'Deploying'],[2,'Lowering crown'],[3.5,'Cutting core'],[6,'Extracting'],
  [7.6,'Returning core'],[9.6,'Transferring'],[10.8,'Lab analysis'],[13,'Complete']
] as const;

// Articulate in the hull frame, reprojecting the world anchor each step.
export function toolPath(t:number,target:Vector3,depth:number){
  const high=target.clone();
  high.y=park.y;
  const tip=park.clone().lerp(high,phase(t,0,2)-phase(t,7.6,2));
  // Swing out past the front crossmember before traversing sideways.
  const swing=phase(t,0,2)-phase(t,7.6,2);
  tip.z+=Math.sin(Math.PI*swing)*1.18;
  tip.y+=Math.sin(Math.PI*swing)*.56;
  const feed=phase(t,3.5,2.5);
  const lift=phase(t,6,1.6);
  tip.y+=(target.y-park.y)*(phase(t,2,1.5)-lift)-depth*(feed-lift);
  const transfer=phase(t,9.6,1.2);
  return {tip,transfer,coreLength:depth*phase(t,6.4,.55)};
}

// A separate find in the sample tray leaves the lithology estimate intact.
export function discovery(roll:number) {
  if(roll<.05)return {name:'Rare · platinum',points:100};
  if(roll<.15)return {name:'Chromite',points:40};
  if(roll<.35)return {name:'Olivine',points:20};
  return {name:'Clean core',points:10};
}
