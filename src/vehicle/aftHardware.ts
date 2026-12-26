import { fieldFinish } from './fieldFinish.ts';
import type { CalderaBounceSidecar } from '../gi/calderaBounce.ts';
import * as T from 'three';

// Small repeating parts share a single draw per geometry across both engines.
export class AftHardware {
  private readonly glow:T.SpriteMaterial;
  private readonly nozzle:T.MeshStandardMaterial;
  private readonly diffuser:T.MeshStandardMaterial;
  constructor(parent:T.Group, bounce:CalderaBounceSidecar) {
    const nickel = new T.MeshStandardMaterial({color:0xb1c3c9,metalness:.67,roughness:.34});
    const shield = new T.MeshStandardMaterial({color:0x3c4f5f,metalness:.5,roughness:.38});
    const ceramic = new T.MeshStandardMaterial({color:0x201d1c,roughness:.7});
    const copper = new T.MeshStandardMaterial({color:0xa45730,metalness:.38});
    const oxide = this.diffuser = new T.MeshStandardMaterial({color:0x6c738c, metalness:.76, roughness:.37});
    const lip = this.nozzle = new T.MeshStandardMaterial({color:0x9ca7bb, metalness:.81, roughness:.28});
    oxide.emissive.setRGB(.004,.039,.16);
    lip.emissive.setRGB(.042,.27,.67);
    oxide.emissiveIntensity = lip.emissiveIntensity = 0;
    // Keep the metal finishes distinct in deep shade under the rear deck.
    for (const material of [nickel,shield,copper,ceramic,oxide,lip]) {
      fieldFinish(material, 'metal');
      bounce.patch(material);
    }
    function repeat(geo:T.BufferGeometry,mat:T.Material,n:number,r:number,y:number,tilt=0) {
      const mesh = new T.InstancedMesh(geo,mat,n*2);
      const part = new T.Object3D();
      for(let i=0;i<n*2;i++) {
        const a = i*2*Math.PI/n;
        part.position.set((i<n?-.68:.68)+Math.sin(a)*r,y,-7.22+Math.cos(a)*r);
        part.rotation.set(tilt,a,0,'YXZ');
        part.updateMatrix();
        mesh.setMatrixAt(i,part.matrix);
      }
      mesh.receiveShadow=true;
      parent.add(mesh);
    }
    repeat(new T.CylinderGeometry(.194,.182,.77,40,1,true),ceramic,1,0,1.92);
    repeat(new T.BoxGeometry(.058,.432,.019),shield,16,.197,1.773,.015);
    repeat(new T.BoxGeometry(.028,.35,.013),nickel,16,.211,1.769,.015);
    repeat(new T.CylinderGeometry(.023,.023,.039,6).rotateX(Math.PI/2),nickel,8,.204,1.604);
    repeat(new T.TorusGeometry(.20,.015,8,48).rotateX(Math.PI/2),copper,1,0,1.995);
    repeat(new T.BoxGeometry(.018,.245,.038),nickel,20,.195,2.145,.025);
    repeat(new T.BoxGeometry(.066,.213,.026),oxide,16,.188,2.335,-.197);
    repeat(new T.BoxGeometry(.047,.042,.029),lip,16,.175,2.421,-.197);
    repeat(new T.CylinderGeometry(.154,.181,.15,32,1,true),ceramic,1,0,2.369);
    repeat(new T.CylinderGeometry(.151,.151,.014,32),ceramic,1,0,2.302);
    repeat(new T.CylinderGeometry(.011,.011,.018,6).rotateX(Math.PI/2),copper,16,.206,2.328);
    const pixels = new Uint8Array(64*64*4);
    for(let i=0;i<4096;i++) {
      const r2=((i%64-31.5)**2+(Math.floor(i/64)-31.5)**2)/1024;
      pixels.set([255,255,255,255*Math.exp(-6*r2)],i*4);
    }
    const map = new T.DataTexture(pixels,64,64);
    map.needsUpdate=true;
    this.glow=new T.SpriteMaterial({map,color:0xff230a,blending:T.AdditiveBlending,depthWrite:false,transparent:true});
    for(const side of [-1,1]) {
      const halo = new T.Sprite(this.glow);
      halo.position.set(side*1.24,1.12,-7.80);
      halo.scale.set(1.05,.49,1);
      parent.add(halo);
    }
  }
  update(tailDrive:number, jetPower:number) {
    // Normalized lamp drive gives a .325 running halo and .78 under braking.
    this.glow.opacity=.78 * T.MathUtils.clamp(tailDrive,0,1);
    // The lip sees the jet core. The cooler recessed fins catch less light.
    // Only these two surfaces respond. Never leave an idle blue rim.
    this.nozzle.emissiveIntensity = this.diffuser.emissiveIntensity = jetPower;
  }
}
