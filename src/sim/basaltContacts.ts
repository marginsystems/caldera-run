import R from '@dimforge/rapier3d-compat';
import {Euler,Quaternion} from 'three';
import {buildSculptedBasaltRockGeo} from '../world/basalt.ts';
import {getWorldBoulders,type WorldBoulder} from './worldLayout.ts';

// The tyre solver uses softened, inset rocks. Rigid hardware needs the actual
// visible envelope, including off-trail outcrops. Scale one unit convex mesh.
const cell=8;
export class BasaltContacts {
  private cells=new Map<number,WorldBoulder[]>();
  private ix=Infinity;
  private iz=Infinity;
  private terrain:R.Collider;
  private vertices:Float32Array;
  private triangles:Uint32Array;
  constructor(w:R.World,terrain:R.Collider){
    this.terrain=terrain;
    const geo=buildSculptedBasaltRockGeo();
    const template=w.createCollider(R.ColliderDesc.convexHull(new Float32Array(geo.attributes.position.array))!);
    this.vertices=template.vertices();
    this.triangles=template.indices()!;
    w.removeCollider(template,false);
    geo.dispose();
    for(const b of getWorldBoulders()){
      const key=Math.floor(b.x/cell)*1024+Math.floor(b.z/cell);
      const list=this.cells.get(key)??[];
      list.push(b);
      this.cells.set(key,list);
    }
  }
  visit(w:R.World,position:R.Vector){
    const x=Math.floor(position.x/cell),z=Math.floor(position.z/cell);
    if((x===this.ix&&z===this.iz)||!this.terrain.isValid())return;
    this.ix=x;this.iz=z;
    // 24 m margin exceeds full drill reach plus the largest rock.
    for(let i=x-3;i<=x+3;i++)for(let j=z-3;j<=z+3;j++){
      const key=i*1024+j;
      const rocks=this.cells.get(key);
      if(!rocks)continue;
      this.cells.delete(key);
      for(const b of rocks){
        const v=this.vertices.slice();
        for(let k=0;k<v.length;k+=3){
          v[k]*=b.sx;v[k+1]*=b.sy;v[k+2]*=b.sz;
        }
        const q=new Quaternion().setFromEuler(new Euler(b.rotX,b.rotY,b.rotZ));
        w.createCollider(R.ColliderDesc.convexMesh(v,this.triangles)!
          .setRotation(q).setTranslation(b.x,b.y,b.z).setFriction(.95)
          .setCollisionGroups(0x0008_0004));
      }
    }
  }
}
