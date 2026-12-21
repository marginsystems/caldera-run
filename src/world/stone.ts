import * as T from 'three';

// Central 1024 px of a 2048 px, 2.7 m scan. See stone/scan.json.
export const tileMetres = 1.35;
export async function loadStone(...materials:T.MeshStandardMaterial[]) {
  const loader = new T.TextureLoader();
  const [map,normalMap,roughnessMap] = await Promise.all([
    loader.loadAsync(new URL('./stone/Diffuse.png',import.meta.url).href),
    loader.loadAsync(new URL('./stone/nor_gl.png',import.meta.url).href),
    loader.loadAsync(new URL('./stone/arm.png',import.meta.url).href),
  ]);
  map.colorSpace = T.SRGBColorSpace;
  for (const t of [map,normalMap,roughnessMap]) t.anisotropy = 16;
  for (const m of materials) {
    Object.assign(m,{map,normalMap,roughnessMap,roughness:1,needsUpdate:true});
    m.normalScale.setScalar(.68);
  }
}

export function makeCore() {
  const g=new T.CylinderGeometry(.054,.054,1,64,24);
  const {position:p,uv}=g.attributes;
  for(let i=0;i<p.count;i++){
    const x=p.getX(i), y=p.getY(i), z=p.getZ(i);
    const a=Math.atan2(z,x);
    const fracture=Math.sin(a*9+2)*Math.cos(a*14)+.5*Math.sin(a*29);
    const r=1-.012*(1+Math.sin(65*y+a*5))-(y===-.5?.037*(1.5+fracture):0);
    p.setXYZ(i,x*r,y+(y===-.5?.036*(1.5+fracture):0),z*r);
  }
  g.computeVertexNormals();
  // Match the scan density on the skin and both fracture faces.
  const original=uv.clone();
  const mesh=new T.Mesh(g,new T.MeshStandardMaterial({color:0xb59478,roughness:.92}));
  function mapLength(metres:number){
    for(let i=0;i<p.count;i++){
      if(i<65*25) uv.setXY(i,.4+original.getX(i)*.108*Math.PI/tileMetres,.5+p.getY(i)*metres/tileMetres);
      else uv.setXY(i,.5+p.getX(i)/tileMetres,.5+p.getZ(i)/tileMetres);
    }
    uv.needsUpdate=true;
  }
  return {mesh,mapLength};
}
