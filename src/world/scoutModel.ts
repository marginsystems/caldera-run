import * as T from 'three';
import {fieldFinish} from '../vehicle/fieldFinish.ts';
import type { ScoutSuspension } from '../sim/scoutSuspension.ts';

export function scout(asset:T.Group, paint:number) {
  const chassis=new T.Group(), gun=new T.Group();
  gun.position.set(0,1.48,.23);
  chassis.add(gun);
  const lamp=new T.MeshBasicMaterial();
  const metal=new T.MeshStandardMaterial({vertexColors:true,metalness:.24,roughness:.55});
  const enamel=new T.MeshStandardMaterial({color:paint,metalness:.08,roughness:.43});
  const wheels=new T.MeshStandardMaterial({vertexColors:true,roughness:.79});
  fieldFinish(metal,'metal');
  fieldFinish(enamel,'paint');
  fieldFinish(wheels,'scoutWheel');
  function geometry(name:string) {
    const part=asset.getObjectByName(name);
    if(!(part instanceof T.Mesh)) throw new Error('Missing scout CAD part '+name);
    const geo=part.geometry as T.BufferGeometry;
    if(!geo.attributes.normal) geo.computeVertexNormals();
    if(geo.attributes.color && !geo.userData.linear) {
      const attr=geo.attributes.color, color=new T.Color();
      for(let i=0;i<attr.count;i++) {
        color.fromBufferAttribute(attr,i).convertSRGBToLinear().multiplyScalar(1.25);
        attr.setXYZ(i,color.r,color.g,color.b);
      }
      geo.userData.linear=true;
    }
    return geo;
  }
  function mount(parent:T.Group,name:string,material:T.Material=metal) {
    const mesh=new T.Mesh(geometry(name),material);
    mesh.castShadow=mesh.receiveShadow=true;
    parent.add(mesh);
  }
  mount(chassis,'Frame');
  mount(chassis,'Trim');
  mount(chassis,'Paint',enamel);
  mount(chassis,'Headlights',new T.MeshBasicMaterial({color:new T.Color(3,2.65,1.85)}));
  mount(chassis,'Tail',new T.MeshBasicMaterial({color:new T.Color(2.6,.06,.01)}));
  mount(gun,'Turret');
  mount(gun,'Signal',lamp);

  function six(name:string,material=metal) {
    const mesh=new T.InstancedMesh(geometry(name),material,6);
    mesh.receiveShadow=true;
    mesh.castShadow=name==='Wheel';
    mesh.boundingSphere=new T.Sphere(new T.Vector3(),5);
    chassis.add(mesh);
    return mesh;
  }
  const tyres=six('Wheel',wheels);
  const sleeves=six('Sleeve'), guides=six('Guide'), carriers=six('Carrier'), springs=six('Spring');
  const part=new T.Object3D();
  function articulate(suspension:ScoutSuspension) {
    suspension.wheels.forEach((w,i)=>{
      part.position.set(w.x,-w.length,w.z);
      part.scale.setScalar(1);
      part.rotation.set(w.spin,0,0);
      part.updateMatrix();
      tyres.setMatrixAt(i,part.matrix);

      // Mirror the axle stub by rotation, leaving the winding intact.
      part.rotation.set(0,w.side<0 ? Math.PI : 0,0);
      part.position.x=w.side*1.39;
      part.updateMatrix();
      carriers.setMatrixAt(i,part.matrix);
      part.position.y=.64;
      part.updateMatrix();
      sleeves.setMatrixAt(i,part.matrix);
      part.position.y=(.64-w.length)/2;
      part.updateMatrix();
      guides.setMatrixAt(i,part.matrix);
      part.position.y=.079-w.length;
      part.scale.y=(.64-.082+w.length-.079)/1.22;
      part.updateMatrix();
      springs.setMatrixAt(i,part.matrix);
    });
    for(const batch of [tyres,sleeves,guides,carriers,springs]) batch.instanceMatrix.needsUpdate=true;
  }
  return {chassis,gun,lamp,articulate};
}
