import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import sharp from 'sharp';
import { lateMaps, payloadMaps } from './phone.mjs';
import { startup, sharedMaps } from './startup.mjs';
import { usesPhoneFiles } from '../src/device.ts';

function model(data) {
  assert.equal(data.readUInt32LE(8), data.length);
  const end = 20 + data.readUInt32LE(12);
  const json = JSON.parse(data.toString('utf8', 20, end));
  const views = json.bufferViews.map(({ byteOffset = 0, byteLength }) =>
    data.subarray(end + 8 + byteOffset, end + 8 + byteOffset + byteLength));
  return { json, views };
}

async function pixelsEqual(a, b) {
  const decode = data => sharp(data).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const [left, right] = await Promise.all([decode(a), decode(b)]);
  assert.equal(left.info.width, right.info.width);
  assert.equal(left.info.height, right.info.height);
  assert.ok(left.data.equals(right.data), 'decoded pixels must match');
}

/** Mean light per channel: colour decoded from sRGB, everything else as stored. */
async function meanLight(data, srgb) {
  const { data: raw, info } = await sharp(data).raw().toBuffer({ resolveWithObject: true });
  const sum = Array(info.channels).fill(0);
  for (let i = 0; i < raw.length; i++) {
    const c = i % info.channels, v = raw[i] / 255;
    sum[c] += srgb && c < 3 ? (v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4) : v;
  }
  return sum.map(v => v * info.channels / raw.length);
}

/** A phone copy holds the same picture at a fraction of the size, as bright as the original in every channel. */
async function checkCopy(name, original, copy, factor, srgb = false) {
  const [a, b] = await Promise.all([original, copy].map(d => sharp(d).metadata()));
  assert.deepEqual([b.width, b.height, b.channels], [a.width / factor, a.height / factor, a.channels], name);
  const [full, small] = await Promise.all([original, copy].map(d => meanLight(d, srgb)));
  full.forEach((v, c) => assert.ok(Math.abs(small[c] - v) < .004, `${name} channel ${c}: ${v} became ${small[c]}`));
}

test('startup manifests account for every byte, keep the computer files exact and match them in the phone copies', async () => {
  const plugin = startup();
  plugin.configResolved({ command: 'build' });
  const files = new Map();
  plugin.emitFile = ({ fileName, source }) => files.set('./' + fileName, source);
  const manifests = JSON.parse((await plugin.load('\0virtual:payload')).slice('export default '.length));
  const models = { computer: [], phone: [] };
  for (const [device, file] of Object.entries(manifests).flatMap(([device, list]) => list.map(file => [device, file]))) {
    const phone = device === 'phone';
    const data = files.get(file.url);
    assert.equal(data.length, file.bytes);
    const shared = sharedMaps[file.path?.split('/').pop()];
    if (shared) {
      assert.ok(data.equals(readFileSync(shared)));
      if (file.path.endsWith('.bin')) assert.equal(gunzipSync(data).length, 2 * 1024 * 1024 * 4);
      continue;
    }
    if (!file.models && phone) {
      const [path, factor, how] = lateMaps[file.path] ?? ['public/' + file.path, ...payloadMaps[file.path.split('/').pop()]];
      await checkCopy(file.path, readFileSync(path), data, factor, how?.srgb);
      continue;
    }
    if (!file.models) {
      const original = readFileSync('public/' + file.path);
      if (!data.equals(original)) await pixelsEqual(original, data);
      continue;
    }
    const pack = gunzipSync(data);
    let offset = 0;
    for (const part of file.models) {
      models[device].push(part.path);
      const before = model(readFileSync('public/' + part.path));
      const after = model(pack.subarray(offset, offset + part.bytes));
      offset += part.bytes;
      assert.deepEqual(after.json.accessors, before.json.accessors);
      assert.deepEqual(after.json.meshes, before.json.meshes);
      assert.equal(after.views.length, before.views.length);
      for (const [i, view] of before.views.entries()) {
        const image = before.json.images?.some(image => image.bufferView === i);
        if (image && phone && (await sharp(view).metadata()).width > 512) await checkCopy(part.path, view, after.views[i], 2);
        else if (image) await pixelsEqual(view, after.views[i]);
        else assert.ok(view.equals(after.views[i]), part.path + ' changed geometry');
      }
    }
    assert.equal(offset, pack.length);
  }
  const all = readdirSync('public/models').filter(n => n.endsWith('.glb')).sort().map(n => 'models/' + n);
  assert.deepEqual(models, { computer: all, phone: all });
  assert.deepEqual(manifests.phone.filter(f => f.late).map(f => f.path), ['textures/spillway_lightmap.png', ...Object.keys(lateMaps)]);
  const size = list => list.reduce((sum, f) => sum + f.bytes, 0);
  const variants = manifests.phone.filter(file => !sharedMaps[file.path?.split('/').pop()]);
  assert.ok(size(variants) < 13e6, `phone variants total ${size(variants)} bytes`);
  for (const name of Object.keys(sharedMaps)) {
    const match = list => list.find(f => f.path === 'textures/' + name);
    assert.ok(match(manifests.phone)?.bytes);
    assert.deepEqual(match(manifests.phone), match(manifests.computer));
  }
});

test('a touch screen picks the phone files, and the address can force either', () => {
  for (const [search, coarse, phone] of [['', true, true], ['', false, false], ['?phone=1', false, true], ['?phone=0', true, false], ['?quality=native', true, true]]) {
    assert.equal(usesPhoneFiles(search, coarse), phone, `${search} ${coarse}`);
  }
});

test('bootstrap stays inline and resolves runtime and CSS from a nested arcade path', async () => {
  const { build } = await import('vite');
  const { output } = await build({ logLevel: 'silent', build: { write: false } });
  const html = output.find(item => item.fileName === 'index.html').source;
  assert.doesNotMatch(html, /<script[^>]+src=/);
  const code = html.match(/<script type="module">([\s\S]+?)<\/script>/)?.[1];
  assert.ok(code);
  // Alternate sun maps ship as separate assets, never as startup dependencies.
  for (const preset of ['cobalt-twilight', 'overcast-steppe']) {
    const map = output.find(item => item.fileName.startsWith('assets/' + preset + '-') && item.fileName.endsWith('.webp'));
    assert.ok(map);
    assert.ok(!html.includes(map.fileName));
  }
  assert.ok(readFileSync('public/textures/terrain_cycles_gi.webp').length <= 4553002,
    'Mars Dusk must stay within the previous boot map budget');
  for (const [prefix,bytes] of [['cycles-volume',31*25*111*8],['steel-normal',readFileSync('src/vehicle/steel-normal.webp').length]]) {
    const item = output.find(item=>item.fileName.startsWith('assets/'+prefix+'-'));
    assert.equal(item.source.length,bytes);
    assert.ok(!html.includes(item.fileName));
  }
  // Phone builds must use the original photographic sky and hero materials.
  assert.ok(!output.some(item => /phone-(kloofendal|steel-normal|stone-)/.test(item.fileName)));
  const panorama = output.find(item => item.fileName.endsWith('-kloofendal.webp'));
  const sky = await sharp(panorama.source).metadata();
  assert.deepEqual([sky.width, sky.height], [4096, 2048]);
  const root = 'https://example.org/b/release/';
  for (const ext of ['.css', '.js']) {
    const chunk = output.find(item => item.fileName.startsWith('assets/main-') && item.fileName.endsWith(ext));
    const relative = './' + chunk.fileName;
    assert.ok(code.includes(ext === '.js' ? `import("${relative}")` : relative));
    assert.equal(new URL(relative, root).href, root + chunk.fileName);
  }
});

test('late terrain light cannot overwrite the selected sky and a failed warmup retries', async t => {
  const { terrainLighting } = await import('../src/gi/terrainLighting.ts');
  const previous = globalThis.Image;
  t.after(() => {
    if (previous === undefined) delete globalThis.Image;
    else globalThis.Image = previous;
  });
  globalThis.Image = class { async decode() {} };
  let resolveCobalt;
  let attempts = 0;
  const cobalt = new Promise(resolve => { resolveCobalt = resolve; });
  const requests = t.mock.method(globalThis, 'fetch', async url => {
    if (url.pathname.includes('cobalt')) return cobalt;
    if (++attempts === 1) return new Response(null, { status: 503 });
    return new Response('steppe');
  });
  const applied = [];
  const lights = terrainLighting((a, b, weights) => applied.push([a, b, ...weights]));
  assert.equal(requests.mock.callCount(), 0);
  const warm = lights.warm();
  const first = lights.select('cobalt-twilight');
  assert.equal(requests.mock.callCount(), 1);
  await lights.select('mars-dusk');
  resolveCobalt(new Response('cobalt'));
  await Promise.all([warm, first]);
  lights.update(4);
  assert.deepEqual(applied, [[null, null, 1, 0, 0]]);
  await lights.select('overcast-steppe');
  lights.update(1.6);
  assert.ok(applied.at(-1)[1].isTexture);
  assert.deepEqual(applied.at(-1).slice(2), [0.5, 0, 0.5]);
  assert.equal(attempts, 2);
  await lights.select('cobalt-twilight');
  assert.equal(requests.mock.callCount(), 3);
  lights.update(1.6);
  assert.deepEqual(applied.at(-1).slice(2), [0.25, 0.5, 0.25]);
  lights.update(2);
  assert.ok(applied.at(-1)[0].isTexture);
  assert.equal(applied.at(-1)[1], null);
});

import { acquireGraphics } from '../src/graphicsStartup.ts';

test('graphics startup uses the viewport immediately when available', async () => {
  const context = { isContextLost: () => false };
  const canvas = { getContext(type, options) {
    assert.equal(type, 'webgl2');
    assert.equal(options.powerPreference, 'high-performance');
    assert.equal(options.depth, false);
    return context;
  } };
  assert.equal(await acquireGraphics(canvas, assert.fail), context);
});

test('graphics startup recovers from temporary GPU failure and bounds retries', async () => {
  const context = { isContextLost: () => false };
  const attempts = [];
  const canvas = { getContext(_, options) {
    attempts.push(options.powerPreference);
    return attempts.length === 2 ? context : null;
  } };
  assert.equal(await acquireGraphics(canvas, () => {}), context);
  assert.deepEqual(attempts, ['high-performance', 'default']);
  attempts.length = 0;
  canvas.getContext = (_, options) => { attempts.push(options.powerPreference); return null; };
  assert.equal(await acquireGraphics(canvas, () => {}), null);
  assert.deepEqual(attempts, ['high-performance', 'default', 'low-power']);
});

test('lost WebGL context retries on the replacement viewport', async () => {
  const healthy = { isContextLost: () => false };
  const fresh = { getContext: () => healthy };
  let mounted;
  const lost = {
    getContext: () => ({ isContextLost: () => true }),
    cloneNode: () => fresh,
    replaceWith(node) { mounted = node; },
  };
  assert.equal(await acquireGraphics(lost, () => {}), healthy);
  assert.equal(mounted, fresh);
});

test('six-face Cycles data covers every preset and tracks its bake inputs', async () => {
  const {createHash} = await import('node:crypto');
  const {DataUtils} = await import('three');
  const manifest = JSON.parse(readFileSync('src/gi/cycles-volume.json'));
  for (const path of ['blender/bake_map_cycles_gi.py','blender/bake_probes.py','src/render/kloofendal.webp','src/gi/cycles-volume.bin']) {
    assert.equal(createHash('sha256').update(readFileSync(path)).digest('hex'),manifest.sha256[path.split('/').pop()]);
  }
  const volume = readFileSync('src/gi/cycles-volume.bin');
  assert.equal(volume.length,31*25*111*8);
  const values = Array.from({length:volume.length/2},(_,i)=>DataUtils.fromHalfFloat(volume.readUInt16LE(i*2)));
  assert.ok(values.every(Number.isFinite));
  const sample = (x,row,z,c) => values[4*((z*25+row)*31+x)+c];
  for (const start of [1,9,17]) {
    // Compare the gallery at (-8,-12) to the open canyon at (-8,124).
    assert.ok(sample(14,start+1,26,3)<sample(14,start+1,43,3));
    assert.ok(sample(14,start+5,43,3)>0);
    assert.notEqual(sample(14,start,43,3),sample(14,start+3,43,3));
  }
  const sky = await sharp('src/render/kloofendal.webp').metadata();
  assert.deepEqual([sky.width,sky.height],[4096,2048]);
  const {data,info} = await sharp('src/vehicle/steel-normal.webp').raw().toBuffer({resolveWithObject:true});
  assert.deepEqual([info.width,info.height,info.channels],[1024,1024,3]);
  for(let i=0;i<data.length;i+=3*113) {
    const norm = Math.hypot(data[i]-127.5,data[i+1]-127.5,data[i+2]-127.5);
    assert.ok(data[i+2]>127 && Math.abs(norm-127.5)<1);
  }
});

test('the sky orientation maps the sun to the HDR bright patch used for Cycles', async () => {
  const {bright} = await import('../src/render/sky.ts');
  const u = Math.atan2(bright.z,bright.x)/(2*Math.PI)+.5;
  const sourceV = .5-Math.asin(bright.y)/Math.PI;
  assert.ok(Math.abs(u-.5816650390625)<1e-7);
  assert.ok(Math.abs(sourceV-.371337890625)<1e-7);
});
