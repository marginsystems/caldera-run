import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import sharp from 'sharp';
import { startup } from './startup.mjs';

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

test('startup manifest accounts for every byte and preserves geometry and image pixels', async () => {
  const plugin = startup();
  plugin.configResolved({ command: 'build' });
  const files = new Map();
  plugin.emitFile = ({ fileName, source }) => files.set('./' + fileName, source);
  const manifest = JSON.parse((await plugin.load('\0virtual:payload')).slice('export default '.length));
  const models = [];
  for (const file of manifest) {
    const data = files.get(file.url);
    assert.equal(data.length, file.bytes);
    if (!file.models) {
      const original = readFileSync('public/' + file.path);
      if (!data.equals(original)) await pixelsEqual(original, data);
      continue;
    }
    const pack = gunzipSync(data);
    let offset = 0;
    for (const part of file.models) {
      models.push(part.path);
      const before = model(readFileSync('public/' + part.path));
      const after = model(pack.subarray(offset, offset + part.bytes));
      offset += part.bytes;
      assert.deepEqual(after.json.accessors, before.json.accessors);
      assert.deepEqual(after.json.meshes, before.json.meshes);
      assert.equal(after.views.length, before.views.length);
      for (const [i, view] of before.views.entries()) {
        if (before.json.images?.some(image => image.bufferView === i)) await pixelsEqual(view, after.views[i]);
        else assert.ok(view.equals(after.views[i]), part.path + ' changed geometry');
      }
    }
    assert.equal(offset, pack.length);
  }
  assert.deepEqual(models, readdirSync('public/models').filter(n => n.endsWith('.glb')).sort().map(n => 'models/' + n));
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
