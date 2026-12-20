// Occlusion is independent of sunlight. Store it only in the startup map.
import sharp from 'sharp';
const prefix = 'blender/cycles_map_tmp/terrain_cycles_';
const { data, info } = await sharp(prefix+'ao.png').extractChannel(0).raw().toBuffer({resolveWithObject:true});
await sharp(prefix+'mars-dusk.png').joinChannel(data,{raw:{width:info.width,height:info.height,channels:1}})
  .webp({quality:91,alphaQuality:100,effort:6}).toFile('public/textures/terrain_cycles_gi.webp');
for (const id of ['cobalt-twilight', 'overcast-steppe']) {
  // Vite fingerprints these module-relative URLs outside the boot manifest.
  await sharp(prefix+id+'.png').removeAlpha().webp({quality:93}).toFile('src/gi/'+id+'.webp');
}
