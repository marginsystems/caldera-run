// Deterministic visible-sky integral, sampled 3 m above the local terrain.
import {writeFileSync} from 'node:fs';
import {raycastWorld,terrainHeightAt} from '../src/sim/worldLayout.ts';
import {SUN_PRESETS} from '../src/gi/bounceGI.ts';
const rays=96, width=31, depth=111;
const data=new Uint8Array(width*depth*4*6);
const hit={};
for(let j=0;j<depth;j++)for(let i=0;i<width;i++){
  const x=i*8-120,z=j*8-220,y=terrainHeightAt(x,z)+3;
  const samples=SUN_PRESETS.map(()=>[0,0,0,0,0,0]);
  for(let k=0;k<rays;k++){
    const h=(k+.5)/rays,a=k*2.39996323,r=Math.sqrt(1-h*h);
    const d=[r*Math.cos(a),h,r*Math.sin(a)];
    // 920 m covers the full WORLD_BOUNDS diagonal (~912 m), so far canyon walls still occlude.
    // Infinity disables the 44 m terrain ceiling so upland probes (terrain 60+ m) are occluded too.
    if(raycastWorld(x,y,z,...d,920,hit,Infinity))continue;
    SUN_PRESETS.forEach((p,m)=>{
      const rgb=p.skyZenith.map((v,c)=>h*v+(1-h)*p.skyHorizon[c]);
      const weight=.2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];
      for(let c=0;c<3;c++){
        samples[m][c]+=rgb[c]/rays;
        samples[m][3+c]+=weight*d[c];
      }
    });
  }
  samples.forEach((s,m)=>{
    const len=Math.hypot(...s.slice(3))||1;
    const base=4*(j*width+i+2*m*depth*width);
    for(let c=0;c<3;c++){
      data[base+c]=Math.round(255*s[c]);
      data[base+4*depth*width+c]=Math.round(127.5*(1+s[c+3]/len));
    }
    data[base+3]=data[base+4*depth*width+3]=255;
  });
}
writeFileSync(new URL('../src/gi/sky-probes.bin',import.meta.url),data);
