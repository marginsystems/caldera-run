import assert from 'node:assert/strict';
import test from 'node:test';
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
