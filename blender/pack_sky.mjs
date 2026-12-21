// Encode the verified Poly Haven source at native resolution. Square-root
// transfer preserves detail in shadow. Decode to linear before sky grading.
import sharp from 'sharp';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { FloatType } from 'three';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const file=readFileSync(process.argv[2]);
const meta=JSON.parse(readFileSync('src/render/sky.json'));
if(createHash('sha256').update(file).digest('hex')!==meta.sha256)throw Error('Wrong sky');
const {width,height,data}=new HDRLoader().setDataType(FloatType).parse(file.buffer.slice(file.byteOffset,file.byteOffset+file.length));
let brightMean=0, peak=0, iPeak=0, sum=0;
for(let i=0;i<data.length;i+=4){
  const l=(data[i]+data[i+1]+data[i+2])/3;
  const m=Math.max(data[i],data[i+1],data[i+2],data[i+3]);
  peak=Math.max(peak,m);
  if(l>brightMean){brightMean=l;iPeak=i/4}
  if(i<data.length/2)sum+=l;
}
const mean=sum/(width*height/2);
console.log({width,height,channelScale:peak,mean,brightMean,brightU:(iPeak%width+.5)/width,brightV:(Math.floor(iPeak/width)+.5)/height});
sharp.concurrency(1);
const pixels=Buffer.alloc(width*height*3);
for(let i=0;i<width*height;i++)for(let c=0;c<3;c++)
  pixels[i*3+c]=Math.round(255*Math.sqrt(data[i*4+c]/peak));
await sharp(pixels,{raw:{width,height,channels:3}}).webp({quality:98,effort:6}).toFile('src/render/kloofendal.webp');
