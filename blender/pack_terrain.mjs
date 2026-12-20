// Combine the two Cycles passes into the shader's RGB irradiance + alpha occlusion map.
import sharp from 'sharp';
const prefix = 'blender/cycles_map_tmp/terrain_cycles_';
const { data, info } = await sharp(prefix+'ao.png').extractChannel(0).raw().toBuffer({resolveWithObject:true});
await sharp(prefix+'gi.png').joinChannel(data,{raw:{width:info.width,height:info.height,channels:1}})
  .webp({quality:93,alphaQuality:100}).toFile('public/textures/terrain_cycles_gi.webp');
