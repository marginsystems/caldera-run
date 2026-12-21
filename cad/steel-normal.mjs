// Original periodic height field, one texel per mm. Brush marks, tool scores and impact pits.
import sharp from 'sharp';
sharp.concurrency(1);
const n = 1024, h = new Float32Array(n*n);
let seed = 702;
const random = () => (seed = Math.imul(seed,1664525)+1013904223 >>> 0)/4294967296;
const at = (x,y) => (y & 1023)*n + (x & 1023);
for (let y=0; y<n; y++) {
  const line = (random()-.5)*.09;
  for (let x=0; x<n; x++) h[at(x,y)] = line + (random()-.5)*.045;
}
for (let i=0; i<6500; i++) {
  const x=random()*n, y=random()*n, angle=(random()-.5)*1.6;
  const length=i<950 ? random()*74+4 : 0;
  const r=1+random()*2, depth=.08+random()*.46;
  const c=Math.cos(angle), s=Math.sin(angle);
  for(let v=-4; v<=4; v++) for(let u=-4; u<=length+4; u++) {
    const d=Math.hypot(v, Math.max(-u,u-length,0))/r;
    if(d<1) h[at(Math.round(x+c*u-s*v),Math.round(y+s*u+c*v))]-=depth*(1-d*d)**2;
  }
}
const rgb = Buffer.alloc(n*n*3);
for(let y=0; y<n; y++) for(let x=0; x<n; x++){
  const dx=(h[at(x-1,y)]-h[at(x+1,y)])/2, dy=(h[at(x,y-1)]-h[at(x,y+1)])/2;
  const k=127.5/Math.hypot(dx,dy,1);
  const p=at(x,y)*3;
  rgb[p]=Math.round(127.5+dx*k);
  rgb[p+1]=Math.round(127.5+dy*k);
  rgb[p+2]=Math.round(127.5+k);
}
await sharp(rgb,{raw:{width:n,height:n,channels:3}}).webp({lossless:true}).toFile('src/vehicle/steel-normal.webp');
