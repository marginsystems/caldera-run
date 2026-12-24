import sharp from 'sharp';

const linear = Float64Array.from({ length: 256 }, (_, i) => {
  const v = i / 255;
  return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
});
const encoded = v => Math.round(255 * (v <= .0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - .055));

/**
 * A phone copy of a picture: the mip level the graphics card would have made itself. Channels are averaged one by one,
 * colour in linear light, because alpha can hold occlusion here and must not weigh (or wipe) the light stored beside it.
 */
export async function shrink(source, factor, { srgb = false, lossless = false } = {}) {
  const { data, info } = await sharp(source).raw().toBuffer({ resolveWithObject: true });
  const { width: w, channels: n } = info, W = w / factor, H = info.height / factor;
  if (!Number.isInteger(W) || !Number.isInteger(H)) throw new Error(`${w}x${info.height} does not divide by ${factor}`);
  const out = Buffer.alloc(W * H * n);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < n; c++) {
    const light = srgb && c < 3;
    let sum = 0;
    for (let j = 0; j < factor; j++) for (let i = 0; i < factor; i++) {
      const v = data[((y * factor + j) * w + x * factor + i) * n + c];
      sum += light ? linear[v] : v;
    }
    const mean = sum / factor ** 2;
    // WebP drops the colour under alpha 0, so the darkest occlusion stops one step short of it.
    out[(y * W + x) * n + c] = light ? encoded(mean) : Math.max(c === 3 ? 1 : 0, Math.round(mean));
  }
  return sharp(out, { raw: { width: W, height: H, channels: n } })
    .webp(lossless ? { lossless, effort: 4 } : { quality: 90, alphaQuality: 100, smartSubsample: true, effort: 4 }).toBuffer();
}

/** Pictures the game fetches after startup, by the name the runtime asks for. */
export const lateMaps = {
  'cobalt-twilight.webp': ['src/gi/cobalt-twilight.webp', 2, { srgb: true }],
  'overcast-steppe.webp': ['src/gi/overcast-steppe.webp', 2, { srgb: true }],
  'kloofendal.webp': ['src/render/kloofendal.webp', 2],
  'steel-normal.webp': ['src/vehicle/steel-normal.webp', 2, { lossless: true }],
  'stone-Diffuse.webp': ['src/world/stone/Diffuse.png', 2, { srgb: true }],
  'stone-nor_gl.webp': ['src/world/stone/nor_gl.png', 2, { lossless: true }],
  'stone-arm.webp': ['src/world/stone/arm.png', 2],
};

/** Pictures the startup payload and the gallery use. */
export const payloadMaps = {
  'spillway_lightmap.png': [2, { srgb: true }],
  'terrain_rock_4k.webp': [4],
  'terrain_sand_4k.webp': [4],
  'terrain_cycles_gi.webp': [2, { srgb: true }],
};
