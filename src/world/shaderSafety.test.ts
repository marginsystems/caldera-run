import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const SRC = new URL('../', import.meta.url);
const UNCLAMPED = /\bpow\(\s*1(?:\.0?)?\s*-(?!\s*clamp\()[^,;]*\bdot\(/g;

const unclamped = (code: string) => [...code.matchAll(UNCLAMPED)].map(m => code.slice(0, m.index).split('\n').length);

test('the check tells an unclamped fresnel base from a clamped one', () => {
  assert.deepEqual(unclamped('pow(1.0 - max(dot(n, v), 0.0), 3.0)'), [1]);
  assert.deepEqual(unclamped('\npow(1.-abs(dot(n,v)),3.)'), [2]);
  assert.deepEqual(unclamped('pow(max(1.0 - max(dot(n, v), 0.0), 0.0), 3.0)'), []);
  assert.deepEqual(unclamped('pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 3.0)'), []);
  assert.deepEqual(unclamped('pow(1.0 - r, 1.6) * dot(n, v)'), []);
});

test('no shader raises an unclamped 1.0 - dot() to a power', () => {
  const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.ts') && !f.endsWith('.test.ts'));
  assert.ok(files.includes('world/environmentView.ts'));
  assert.deepEqual(files.flatMap(f => unclamped(readFileSync(new URL(f, SRC), 'utf8')).map(line => `${f}:${line}`)), []);
});

test('the rendered grid follows the collision surface through the highlands', async () => {
  const { terrainGeometry } = await import('./geology.ts');
  const { TERRAIN_MESH_SPEC, terrainMeshHeightAt, spineX } = await import('../sim/worldLayout.ts');
  const mesh = terrainGeometry();
  const pos = mesh.getAttribute('position');
  const bed = mesh.getAttribute('bed');
  const normals = mesh.getAttribute('normal');
  const { segX, segZ } = TERRAIN_MESH_SPEC;
  assert.equal(mesh.index!.count, 6 * segX * segZ);
  assert.equal(pos.count, (segX + 1) * (segZ + 1));
  for (let row = 1; row < segZ; row += 17) {
    const rowStart = row * (segX + 1);
    const z = pos.getZ(rowStart);
    for (let col = 1; col < segX; col += 11) {
      const i = rowStart + col, x = pos.getX(i);
      assert.ok(Math.abs(pos.getY(i) - terrainMeshHeightAt(x, z)) < .00005);
      assert.equal(Math.sign(bed.getX(i)), Math.sign(x - spineX(z)));
      assert.ok(normals.getY(i) > 0 && Number.isFinite(bed.getZ(i)));
    }
  }
  mesh.dispose();
});

test('culled strips reuse one index buffer without dropping triangles or cutting seams', async () => {
  const { terrainGeometry, terrainStrips } = await import('./geology.ts');
  const source = terrainGeometry();
  const parts = terrainStrips(source);
  assert.ok(parts.length > 1);
  assert.ok(parts[0].index!.array instanceof Uint16Array);
  let offset = 0;
  for (const part of parts) {
    assert.equal(part.index, parts[0].index);
    const vertices = part.getAttribute('position').array;
    const first = vertices.byteOffset / (3 * vertices.BYTES_PER_ELEMENT);
    for (const [name, original] of Object.entries(source.attributes)) {
      const buffer = part.getAttribute(name).array;
      assert.equal(buffer.buffer, original.array.buffer);
      assert.equal(buffer.byteOffset, first * original.itemSize * buffer.BYTES_PER_ELEMENT);
    }
    for (let i = 0; i < part.drawRange.count; ++i) {
      const index = part.index!.array[i];
      assert.ok(index * 3 < vertices.length);
      assert.equal(first + index, source.index!.array[offset++]);
    }
  }
  assert.equal(offset, source.index!.count);
});

test('the Cycles occlusion atlas lines up with both gallery walls and the road', async () => {
  const { Texture } = await import('three');
  const { geology } = await import('./geology.ts');
  const { CalderaBounceSidecar } = await import('../gi/calderaBounce.ts');
  const { default: sharp } = await import('sharp');
  const tex = new Texture();
  const { uniforms } = geology(new CalderaBounceSidecar(), tex, tex, tex, tex);
  const { data, info } = await sharp(readFileSync(new URL('../public/textures/terrain_cycles_gi.webp', SRC)))
    .extractChannel(3).raw().toBuffer({ resolveWithObject: true });
  const min = uniforms.uWorldMin.value, size = uniforms.uWorldSize.value;
  function ao(x: number, z: number) {
    const u = Math.floor((x - min.x) / size.x * info.width);
    const v = Math.floor((1 - (z - min.y) / size.y) * info.height);
    return data[v * info.width + u]!;
  }
  for (const z of [-43, -23, -7]) {
    assert.ok(ao(-4, z) > ao(-19, z) + 25);
    assert.ok(ao(-4, z) > ao(11, z) + 25);
  }
});

test('both geology scans occupy one linear sampler with independent mip chains', async () => {
  const { createHash } = await import('node:crypto');
  const { LinearMipmapLinearFilter, NoColorSpace } = await import('three');
  const { loadGeology } = await import('./geology.ts');
  const manifest = JSON.parse(readFileSync(new URL('./geology/scan.json', import.meta.url), 'utf8'));
  const archive = readFileSync(new URL('./geology/geology.bin', import.meta.url));
  const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
  assert.equal(hash(archive), manifest.sha256);
  const url = URL.createObjectURL(new Blob([archive]));
  try {
    const atlas = await loadGeology(url);
    assert.ok(atlas.isDataArrayTexture && atlas.generateMipmaps);
    assert.equal(atlas.minFilter, LinearMipmapLinearFilter);
    assert.equal(atlas.colorSpace, NoColorSpace);
    const { data, width, height, depth } = atlas.image;
    assert.ok(data instanceof Uint8Array);
    assert.deepEqual([width, height, depth], [1024, 1024, 2]);
    const size = width * height * 4;
    for (let layer = 0; layer < depth; layer++) {
      const scan: Uint8Array = data.subarray(layer * size, (layer + 1) * size);
      assert.equal(hash(scan), manifest.scans[layer].sha256);
      // RG normals, B luminance, A roughness must all retain spatial detail.
      for (let channel = 0; channel < 4; channel++) {
        let min = 255, max = 0;
        for (let i = channel; i < scan.length; i += 4 * 97) {
          min = Math.min(min, scan[i]);
          max = Math.max(max, scan[i]);
        }
        assert.ok(max - min > 16, `flat channel ${channel} in layer ${layer}`);
      }
    }
    atlas.dispose();
  } finally {
    URL.revokeObjectURL(url);
  }
});

test('contact shading follows the displayed suspension during yaw, compression and lift', async () => {
  const { ContactShade } = await import('./contactShade.ts');
  const shade = new ContactShade();
  const hub = { localPosX: 3, localPosY: -2.2, localPosZ: 6, tireDeflection: .1,
    spec: { contactRadius: 1.4, trackHalfSpan: 0 } };
  const s = { x: 7, y: 4, z: 20, yaw: Math.PI/2, qx: 0, qy: Math.SQRT1_2, qz: 0,
    qw: Math.SQRT1_2, units: [hub] } as import('../sim/crawlerSim.ts').CrawlerState;
  const pad = shade.uniforms.uClearance.value[0];
  shade.update(s);
  assert.ok(Math.abs(pad.x-13)<1e-6 && Math.abs(pad.z-17)<1e-6);
  assert.ok(Math.abs(pad.y-.5)<1e-6 && pad.w===1);
  hub.localPosY += 1.2;
  hub.spec.trackHalfSpan = .86;
  shade.update(s);
  assert.ok(Math.abs(pad.y-1.7)<1e-6 && pad.w<.6);
});
