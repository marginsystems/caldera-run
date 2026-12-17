import assert from 'node:assert/strict';
import test from 'node:test';
import { GI_GRID, MultiBounceGI, SUN_PRESETS } from './bounceGI.ts';

test('3-bounce L1 SH Global Illumination solves finite directional bounce with roof occlusion', () => {
  const gi = new MultiBounceGI();
  const stats = gi.bake(SUN_PRESETS[0]!);

  assert.ok(stats.activeProbes > 2000, `Expected >2000 active probes, got ${stats.activeProbes}`);
  assert.equal(stats.bounces, 3);
  assert.ok(stats.avgBounceEnergy > 0.05 && stats.avgBounceEnergy < 5.0, `Unexpected avgBounceEnergy: ${stats.avgBounceEnergy}`);

  // Verify HalfFloat 3D texture buffers were populated with non-zero finite values
  const rData = gi.shRTex.image.data as Uint16Array;
  const gData = gi.shGTex.image.data as Uint16Array;
  const bData = gi.shBTex.image.data as Uint16Array;
  const skyData = gi.skyTex.image.data as Uint16Array;
  assert.equal(rData.length, GI_GRID.nx * GI_GRID.ny * GI_GRID.nz * 4);

  let nonZero = 0;
  for (let i = 0; i < rData.length; i += 4) {
    if (rData[i]! > 0 || gData[i]! > 0 || bData[i]! > 0) nonZero++;
  }
  assert.ok(nonZero > 2500, `Expected >2500 lit GI probes, got ${nonZero}`);

  // Compare sky visibility inside enclosed Spillway Gallery (z=-17) vs open canyon (z=120)
  const ixMid = Math.floor(((-4 - GI_GRID.minX) / (GI_GRID.maxX - GI_GRID.minX)) * (GI_GRID.nx - 1));
  const iyLow = 2;
  const izGallery = Math.floor(((-17 - GI_GRID.minZ) / (GI_GRID.maxZ - GI_GRID.minZ)) * (GI_GRID.nz - 1));
  const izOpen = Math.floor(((120 - GI_GRID.minZ) / (GI_GRID.maxZ - GI_GRID.minZ)) * (GI_GRID.nz - 1));
  const idxGallery = (ixMid + GI_GRID.nx * (iyLow + GI_GRID.ny * izGallery)) * 4 + 3;
  const idxOpen = (ixMid + GI_GRID.nx * (iyLow + GI_GRID.ny * izOpen)) * 4 + 3;

  // Half-float monotonic order for positive values: gallery sky visibility must be strictly lower than open sky!
  assert.ok(
    skyData[idxGallery]! < skyData[idxOpen]!,
    `Expected enclosed gallery skyVis (${skyData[idxGallery]}) < open canyon skyVis (${skyData[idxOpen]})`,
  );
});
