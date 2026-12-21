import {steelRelief} from './steel.ts';
import {applyWeatheredArmorShader} from './crawlerView.ts';
import type {CalderaBounceSidecar} from '../gi/calderaBounce.ts';
import * as T from 'three';
import type {CrawlerState} from '../sim/crawlerSim.ts';

const up=new T.Vector3(0,1,0);
export function installFieldKit(parent:T.Group,asset:T.Group,bounce:CalderaBounceSidecar){
  const part=(name:string)=>{
    const m=asset.getObjectByName(name) as T.Mesh;
    // The CAD exporter omits normals. Standard lighting and triplanar
    // weathering both need them after replacing GLTFLoader's material.
    if (!m.geometry.hasAttribute('normal')) m.geometry.computeVertexNormals();
    const beam=name==='Beam',lit=beam||name==='Instruments';
    m.material=lit?new T.MeshBasicMaterial({vertexColors:true,color:new T.Color().setScalar(beam?5:1.6)})
      :new T.MeshStandardMaterial({vertexColors:true,metalness:.36,roughness:.44});
    if (name === 'Cage' || name.startsWith('Ram') || name === 'Shoe') {
      const metal = new T.MeshStandardMaterial({vertexColors:true,metalness:.53,roughness:.32});
      applyWeatheredArmorShader(metal, 'metal');
      steelRelief(metal);
      bounce.patch(metal);
      m.material = metal;
    }
    m.castShadow=!lit;
    m.receiveShadow=!lit;
    return m;
  };
  const fixed=['Cage','Guard','Optics','Bridge','Instruments','Beam'].map(part);
  parent.add(...fixed);
  const arms=[0,1].map(()=>{
    const group=new T.Group();
    parent.add(group);
    const stages=['Ram0','Ram1','Ram2','Ram3','Ram4','Shoe'].map(name=>part(name).clone());
    group.add(...stages);
    return {group,stages};
  });
  const light=new T.PointLight(0xffdcad,.58,1.7);
  light.position.set(.32,1.74,6.56);
  parent.add(light);
  const canvas=document.createElement('canvas');
  canvas.width=768;canvas.height=192;
  const ctx=canvas.getContext('2d')!;
  const texture=new T.CanvasTexture(canvas);
  texture.colorSpace=T.SRGBColorSpace;
  const panel=new T.Mesh(new T.PlaneGeometry(.59,.145),new T.MeshBasicMaterial({map:texture}));
  panel.position.set(.60,1.518,6.615);
  panel.rotation.x=-.36;
  parent.add(panel);
  const frame=new T.Mesh(new T.ExtrudeGeometry(new T.Shape([
    new T.Vector2(-.32,-.09),new T.Vector2(.32,-.09),new T.Vector2(.32,.056),
    new T.Vector2(.287,.09),new T.Vector2(-.287,.09),new T.Vector2(-.32,.056)
  ]),{depth:.06,bevelSize:.007,bevelThickness:.006}),new T.MeshStandardMaterial({color:0x263238}));
  frame.position.copy(panel.position);frame.rotation.copy(panel.rotation);frame.translateZ(-.071);
  parent.add(frame);
  let previous='';
  return (s:CrawlerState)=>{
    const jacks=s.rapierRig.jacks;
    arms.forEach(({group,stages},i)=>{
      const jack=jacks[i];
      group.position.copy(jack.base);
      group.quaternion.setFromUnitVectors(up,jack.axis);
      stages.forEach((stage,k)=>stage.position.y=k===5?jack.length:k*Math.max(0,jack.length-1.58)/4);
    });
    const roll=Math.round(s.roll*180/Math.PI);
    const speed=Math.round(Math.abs(s.forwardSpeed)*3.6);
    const mode=s.trackTravel>.71?'LIFT':s.trackDrive?'ATD':'AWD';
    const key=[speed,roll,mode,...jacks.map(j=>Math.round(j.load/10000))].join('/');
    if(key===previous)return;
    previous=key;
    ctx.fillStyle='#09171b';ctx.fillRect(0,0,768,192);
    ctx.fillStyle='#96fff1';ctx.font='bold 32px monospace';
    ctx.fillText('CR–07   /   LITHOLOGY      '+mode,20,43);
    ctx.save();ctx.translate(617,109);
    ctx.rotate(roll*Math.PI/180);
    ctx.fillStyle='#ffa044';ctx.fillRect(-103,-4,206,8);
    ctx.restore();
    ctx.font='bold 58px monospace';ctx.fillText(speed+' km/h   '+roll+'°',20,116);
    jacks.forEach((j,i)=>{
      ctx.fillStyle='#26434a';ctx.fillRect(20+i*236,143,214,21);
      ctx.fillStyle='#ffa044';ctx.fillRect(20+i*236,143,214*j.load/480000,21);
    });
    texture.needsUpdate=true;
  };
}
