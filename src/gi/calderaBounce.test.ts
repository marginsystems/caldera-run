import assert from 'node:assert/strict';
import test from 'node:test';
import { DataUtils } from 'three';
import { createBounceUniforms, installBounceVolume } from '../three-kit/bounce-light/three-adapter.ts';
import { bakeBounceLight } from '../three-kit/bounce-light/bake.ts';
import { sampleBounceVolume } from '../three-kit/bounce-light/sample.ts';
import { SUN_PRESETS } from './bounceGI.ts';
import { buildCalderaBounceScene } from './calderaBounce.ts';

test('@marginsystems/bounce-light sidecar bakes non-empty Spillway, Canyon, and Tidal Reef bounce volumes', () => {
  const scene = buildCalderaBounceScene(SUN_PRESETS[0]!);
  const volume = bakeBounceLight(scene);

  assert.ok(volume.stats.pageCount >= 8, `Expected >= 8 lit pages, got ${volume.stats.pageCount}`);
  assert.ok(volume.stats.patchCount >= 12, `Expected >= 12 bounce patches, got ${volume.stats.patchCount}`);
  assert.ok(volume.stats.textureBytes <= 4 * 1024 * 1024, `Texture budget exceeded: ${volume.stats.textureBytes}`);

  // Sample inside Spillway Gallery near West amber strip (-14, 4.5, -16)
  const westGallery = sampleBounceVolume(volume, -14.0, 4.5, -16.2);
  const westLum = westGallery.irradiance[0] + westGallery.irradiance[1] + westGallery.irradiance[2];
  assert.ok(westLum > 0.35, `Expected strong warm Spillway bounce near West strip, got ${westLum}`);
  assert.ok(
    westGallery.irradiance[0] > westGallery.irradiance[2],
    `Expected warm amber dominance on West Spillway wall (${westGallery.irradiance.join(', ')})`,
  );

  // Sample inside Spillway Gallery near East cyan strip (+6, 4.5, -16)
  const eastGallery = sampleBounceVolume(volume, 6.0, 4.5, -16.2);
  assert.ok(
    eastGallery.irradiance[2] > eastGallery.irradiance[0],
    `Expected cool cyan dominance on East Spillway wall (${eastGallery.irradiance.join(', ')})`,
  );

  // Sample over Tidal Reef turquoise water basin (-8, 1.5, -144)
  const reef = sampleBounceVolume(volume, -8.0, 1.5, -144.0);
  const reefLum = reef.irradiance[0] + reef.irradiance[1] + reef.irradiance[2];
  assert.ok(reefLum > 0.1, `Expected turquoise bounce over Tidal Reef, got ${reefLum}`);
  assert.ok(
    reef.irradiance[2] > reef.irradiance[0],
    `Expected turquoise blue/green dominance over Tidal Reef (${reef.irradiance.join(', ')})`,
  );
});

test('all sun bakes share page coordinates for in-place fades', () => {
  const volumes = SUN_PRESETS.map(p => bakeBounceLight(buildCalderaBounceScene(p)));
  const first = volumes[0]!;
  for (const v of volumes.slice(1)) {
    assert.deepEqual(v.pageData, first.pageData);
    assert.equal(v.minPageX, first.minPageX);
    assert.equal(v.minPageZ, first.minPageZ);
    assert.equal(v.pageCols, first.pageCols);
    assert.equal(v.atlasCols, first.atlasCols);
    assert.equal(v.irradianceData.length, first.irradianceData.length);
    assert.equal(v.directionData.length, first.directionData.length);
  }
});

test('retargeting the sun preserves the visible sky and a unit light direction', async () => {
  const { SkyBlend, FADE_SECONDS } = await import('./skyBlend.ts');
  const sky = new SkyBlend();
  sky.start(1);
  sky.advance(FADE_SECONDS / 2);
  const midway = sky.sample();
  assert.deepEqual(sky.weights, [0.5, 0.5, 0]);
  sky.start(2);
  assert.deepEqual(sky.sample().dir, midway.dir);
  assert.deepEqual(sky.sample().skyHorizon, midway.skyHorizon);
  for (let i = 0; i < 101; i++) {
    sky.advance(FADE_SECONDS / 100);
    assert.ok(Math.abs(Math.hypot(...sky.sample().dir) - 1) < 1e-6);
  }
  assert.deepEqual(sky.weights, [0, 0, 1]);
  assert.equal(sky.advance(1), false);
});

test('Cobalt Dusk starts fully weighted and returns after one light cycle', async () => {
  const { DEFAULT_SKY, SkyBlend, FADE_SECONDS } = await import('./skyBlend.ts');
  const sky = new SkyBlend(DEFAULT_SKY);
  assert.deepEqual(sky.weights, [0, 1, 0]);
  assert.equal(sky.sample().label, 'COBALT DUSK');
  assert.equal(sky.advance(1), false);
  for (const [step, id] of ['overcast-steppe', 'mars-dusk', 'cobalt-twilight'].entries()) {
    sky.start((DEFAULT_SKY + step + 1) % SUN_PRESETS.length);
    sky.advance(FADE_SECONDS);
    assert.equal(sky.sample().id, id);
  }
  assert.deepEqual(sky.weights, [0, 1, 0]);
});

test('one sampler preserves the height field and exact page IDs even with differently sized grids', () => {
  const volume = bakeBounceLight(buildCalderaBounceScene(SUN_PRESETS[1]));
  for (const ground of [volume.ground, null, { cols: 2, rows: 2, heights: new Float32Array([.5, -2, 7, 3]), minX: 0, minZ: 0, spanX: 1, spanZ: 1 }]) {
    const uniforms = createBounceUniforms();
    const gpu = installBounceVolume(uniforms, { ...volume, ground });
    try {
      const { data, width, height } = gpu.ground.image;
      const at = (x: number, y: number, c: number) => DataUtils.fromHalfFloat((data as Uint16Array)[(y * width + x) * 4 + c]);
      for (let y = 0; y < volume.pageRows; y++) for (let x = 0; x < volume.pageCols; x++) {
        for (let c = 0; c < 3; c++) assert.equal(at(x, y, 1 + c), volume.pageData[(y * volume.pageCols + x) * 4 + c]);
      }
      if (ground) {
        for (let y = 0; y < ground.rows; y++) for (let x = 0; x < ground.cols; x++) {
          const expected: number = ground.heights[y * ground.cols + x];
          assert.equal(at(x, y, 0), DataUtils.fromHalfFloat(DataUtils.toHalfFloat(expected)));
        }
        const scale = uniforms.uBounceGroundScale.value;
        assert.deepEqual(scale.toArray(), [(ground.cols - 1) / width, (ground.rows - 1) / height, .5 / width, .5 / height]);
      } else assert.equal(uniforms.uBounceGroundOn.value, 0);
    } finally {
      gpu.dispose();
    }
  }
});
