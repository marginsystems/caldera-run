// CR-07 original coating response. Use the scores in the steel normal tile as
// a mask so each pit changes the colour and breadth of its moving highlight.
// RGB is sRGB reflectance, alpha is linear roughness. Row zero is tangent v=0.
import sharp from 'sharp';

const { data, info } = await sharp('src/vehicle/steel-normal.webp').raw().toBuffer({ resolveWithObject: true });
const size = 1024;
if (info.width !== size || info.height !== size || info.channels !== 3) throw new Error('Unexpected normal tile');
let seed = 1707;
const random = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296;
const clamp = v => Math.max(0, Math.min(1, v));
const ease = x => x * x * (3 - 2 * x);
const mix = (a, b, t) => a + (b - a) * t;

// Tileable noise with separate periods for rain streaks and oxide blooms.
function grain(w, h = w) {
  const values = Float32Array.from({length: w*h}, () => random()-.5);
  return (x, y) => {
    const u = x*w/size, v = y*h/size;
    const i = Math.floor(u), j = Math.floor(v);
    const u1 = (i+1)%w, v1 = (j+1)%h, a = ease(u-i);
    return mix(mix(values[j*w+i], values[j*w+u1], a), mix(values[v1*w+i], values[v1*w+u1], a), ease(v-j));
  };
}
const bloom = grain(6), rain = grain(115, 5), drizzle = grain(413, 10);
const oxide = grain(25), scuff = grain(90), pitting = grain(296);
const tile = Buffer.alloc(size*size*4);
for (let y = 0; y < size; ++y) {
  for (let x = 0; x < size; ++x) {
    const i = y*size+x;
    const cut = clamp((249-data[3*i+2])/11);
    const dirt = .58*bloom(x,y) + .33*oxide(x,y) + .24*scuff(x,y) + .23*pitting(x,y);
    const runoff = clamp((rain(x,y) + .61*drizzle(x,y) - .2)*2);
    const dust = clamp(.17 + 1.32*dirt + .46*runoff);
    const chip = clamp((pitting(x,y) + .48*scuff(x,y) + .28*(random()-.5) - .514)*9);
    const wear = Math.max(cut, chip);
    const tint = 250 - 38*dust - 16*runoff + 8*(random()-.5) - 118*wear;
    tile[4*i] = Math.round(tint);
    tile[4*i+1] = Math.round(tint - 7*dust);
    tile[4*i+2] = Math.round(tint - 15*dust);
    tile[4*i+3] = Math.round(mix(151 + 76*dust + 24*runoff, 65, wear));
  }
}
await sharp(tile, {raw:{width:size, height:size, channels:4}})
  .webp({quality:94, alphaQuality:100, smartSubsample:true}).toFile('src/vehicle/field-finish.webp');
