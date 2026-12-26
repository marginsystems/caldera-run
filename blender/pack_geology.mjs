// Run with a directory containing the two 4K fetch_scan.py outputs. See
// src/world/geology/CREDITS.md. Only the packed maps ship with the game.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import sharp from 'sharp';

const source = process.argv[2];
if (!source) throw Error('Usage: node blender/pack_geology.mjs <scans>');
const target = 'src/world/geology';
mkdirSync(target, { recursive: true });
const hash = data => createHash('sha256').update(data).digest('hex');
const linear = Float64Array.from({ length: 256 }, (_, i) => {
  const v = i / 255;
  return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
});
const size = 1024;
const footprint = 4;
const width = size * footprint;
const scans = [];
const layers = [];
for (const id of ['rock_face_03', 'rocks_ground_05']) {
  const dir = join(source, id);
  const scan = JSON.parse(readFileSync(join(dir, 'scan.json'), 'utf8'));
  if (scan.asset !== id || scan.variant !== '4k') throw Error('Expected 4K ' + id);

  async function channel(role) {
    const file = scan.files.find(item => item.role === role);
    const image = readFileSync(join(dir, role + '.jpg'));
    if (hash(image) !== file.sha256) throw Error(id + ' hash mismatch for ' + role);
    const { data, info } = await sharp(image).raw().toBuffer({ resolveWithObject: true });
    if (info.width !== width || info.height !== width || info.channels !== 3)
      throw Error(id + ' invalid dimensions for ' + role);
    return data;
  }
  const [color, normal, arm] = await Promise.all(['Diffuse', 'nor_gl', 'arm'].map(channel));
  const packed = Buffer.alloc(size * size * 4);
  const luma = new Float32Array(size * size);
  let sum = 0;
  // Downfilter in linear light. The runtime supplies the local mineral tint.
  // Preserve normal variance by averaging XY without renormalizing.
  const area = footprint * footprint;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let nx = 0, ny = 0, rough = 0, light = 0;
    for (let dy = 0; dy < footprint; dy++) for (let dx = 0; dx < footprint; dx++) {
      const i = 3 * ((y * footprint + dy) * width + x * footprint + dx);
      nx += normal[i];
      ny += normal[i + 1];
      rough += arm[i + 1];
      light += .2126 * linear[color[i]] + .7152 * linear[color[i + 1]] + .0722 * linear[color[i + 2]];
    }
    // Match TextureLoader's vertical orientation before uploading the array.
    const index = (size - 1 - y) * size + x;
    packed[index * 4] = Math.round(nx / area);
    packed[index * 4 + 1] = Math.round(ny / area);
    packed[index * 4 + 3] = Math.max(1, Math.round(rough / area));
    luma[index] = light / area;
    sum += luma[index];
  }
  const mean = sum / luma.length;
  if (!(mean > 0)) throw Error('No diffuse variation for ' + id);
  for (const [index, value] of luma.entries()) {
    const ratio = value / mean;
    packed[index * 4 + 2] = Math.round(255 * ratio * ratio / (1 + ratio * ratio));
  }

  layers.push(packed);
  scans.push({ ...scan, layer: scans.length, pixels: [size, size], sha256: hash(packed) });
}

const raw = Buffer.concat(layers);
const archive = gzipSync(raw, { level: 9 });
if (!gunzipSync(archive).equals(raw)) throw Error('Terrain archive did not round trip');
const path = 'geology.bin';
writeFileSync(join(target, path), archive);
const manifest = { path, bytes: archive.length, sha256: hash(archive), scans };
writeFileSync(join(target, 'scan.json'), JSON.stringify(manifest, null, 2) + '\n');
