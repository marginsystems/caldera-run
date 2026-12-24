import * as T from 'three';
import type {PickMap} from '../gi/terrainLighting.ts';

// Central 1024 px of a 2048 px, 2.7 m scan. See stone/scan.json.
export const tileMetres = 1.35;
export async function loadStone(pick:PickMap,...materials:T.MeshStandardMaterial[]) {
  const loader = new T.TextureLoader();
  const load = (name:string,full:URL) => loader.loadAsync(String(pick(name,full)));
  const [map,normalMap,roughnessMap] = await Promise.all([
    load('stone-Diffuse.webp',new URL('./stone/Diffuse.png',import.meta.url)),
    load('stone-nor_gl.webp',new URL('./stone/nor_gl.png',import.meta.url)),
    load('stone-arm.webp',new URL('./stone/arm.png',import.meta.url)),
  ]);
  map.colorSpace = T.SRGBColorSpace;
  for (const t of [map,normalMap,roughnessMap]) t.anisotropy = 16;
  for (const m of materials) {
    Object.assign(m,{map,normalMap,roughnessMap,roughness:1,needsUpdate:true});
    m.normalScale.setScalar(.68);
  }
}

// Indexed barrel and two concentric fracture surfaces, all in metres.
// Rings share a perimeter so chips cannot open a gap between wall and end.
export function makeCore() {
  const sides=96, rows=40, rings=16, stride=sides+1;
  const count=(rows+1+2*rings)*stride;
  const pos=new T.BufferAttribute(new Float32Array(count*3),3);
  const uv=new T.BufferAttribute(new Float32Array(count*2),2);
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',pos);
  geometry.setAttribute('uv',uv);
  const indices:number[]=[];
  function join(a:number,b:number){
    for(let i=0;i<sides;i++)indices.push(a+i,a+i+1,b+i,b+i,a+i+1,b+i+1);
  }
  for(let j=0;j<rows;j++)join(j*stride,(j+1)*stride);
  for(let end=0;end<2;end++){
    const first=(rows+1+end*rings)*stride;
    for(let j=0;j<rings;j++){
      const a=first+j*stride,b=j?a-stride:end*rows*stride;
      if(end)join(b,a);else join(a,b);
    }
  }
  geometry.setIndex(indices);
  const mesh=new T.Mesh(geometry,new T.MeshStandardMaterial({color:0xb59478,roughness:.92}));
  function mapLength(length:number,id=0){
    const u=.12+((id*137)%521)/1000,v=.17+((id*193)%641)/1000;
    const relief=Math.min(.003,length*.14);
    for(let i=0;i<=sides;i++){
      const angle=i*2*Math.PI/sides, sx=Math.sin(angle),sz=Math.cos(angle);
      const chip=Math.pow(.5+.5*Math.cos(angle*17+id)*Math.sin(angle*12),3);
      function edge(x:number,z:number,end:number){
        const noise=.38*Math.sin(186*x+id)*Math.cos(199*z)+.2*Math.sin(442*z-357*x+id)+.11*Math.cos(709*x+221*z);
        return (end?1:-1)*(length*.5-relief*(.72+noise)*(end?.34:1));
      }
      for(let j=0;j<=rows;j++){
        const t=j/rows,k=j*stride+i;
        const r=.0536-.00025*Math.sin(2140*length*t+id)-.0019*chip*Math.pow(Math.abs(2*t-1),12);
        const x=sx*r,z=sz*r,y=T.MathUtils.lerp(edge(x,z,0),edge(x,z,1),t);
        pos.setXYZ(k,x,y,z);
        // Fold back a narrow strip on the rear face to meet the first texel.
        uv.setXY(k,u+Math.min(i/sides,1-i/sides)*.108*Math.PI/tileMetres,v+y/tileMetres);
      }
      for(let end=0;end<2;end++){
        const outer=end*rows*stride+i;
        for(let j=0;j<rings;j++){
          const t=1-(j+1)/rings,k=(rows+1+end*rings+j)*stride+i;
          const x=pos.getX(outer)*t,z=pos.getZ(outer)*t;
          pos.setXYZ(k,x,edge(x,z,end),z);
          uv.setXY(k,u+.05+x/tileMetres,v+z/tileMetres);
        }
      }
    }
    pos.needsUpdate=uv.needsUpdate=true;
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
  }
  return {mesh,mapLength};
}
