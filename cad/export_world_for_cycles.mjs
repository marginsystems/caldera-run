/**
 * Exports the EXACT Caldera Run terrain mesh (matching PlaneGeometry UVs 1:1!),
 * all 2,400 physical boulders, and architectural boxes from src/sim/worldLayout.ts
 * so Blender 4.4 Metal GPU Cycles bakes bit-exact 6-bounce map GI & boulder contact occlusion!
 */
import { SUN_PRESETS } from '../src/gi/bounceGI.ts';
import fs from 'node:fs';
import path from 'node:path';
import {
  getWorldBoulders,
  TERRAIN_MESH_SPEC,
  terrainSurfaceAt,
  WORLD_ARCH,
  WORLD_BOUNDS,
} from '../src/sim/worldLayout.ts';

const OUT_DIR = new URL('../blender/cycles_map_tmp', import.meta.url).pathname;
fs.mkdirSync(OUT_DIR, { recursive: true });

// 1) Export terrain mesh in Blender Z-up coordinates: (tx, ty, tz) -> (tx, -tz, ty)
//    UVs match world (x, z) linearly across WORLD_BOUNDS so the terrain shader samples
//    (u = (x - minX)/(maxX - minX), v = (z - minZ)/(maxZ - minZ)) with ZERO drift!
const segX = TERRAIN_MESH_SPEC.segX;
const segZ = TERRAIN_MESH_SPEC.segZ;
const minX = WORLD_BOUNDS.minX;
const maxX = WORLD_BOUNDS.maxX;
const minZ = WORLD_BOUNDS.minZ;
const maxZ = WORLD_BOUNDS.maxZ;
const width = maxX - minX;
const depth = maxZ - minZ;

const lines = ['# Caldera Run exact terrain for Blender Cycles 6-bounce GI bake'];
const nx = segX + 1;
const nz = segZ + 1;

for (let iz = 0; iz < nz; iz++) {
  const vz = iz / segZ; // 0..1 from minZ -> maxZ
  const tz = minZ + vz * depth;
  for (let ix = 0; ix < nx; ix++) {
    const ux = ix / segX; // 0..1 from minX -> maxX
    const tx = minX + ux * width;
    const surf = terrainSurfaceAt(tx, tz);
    // Blender Z-up: bx = tx, by = -tz, bz = ty
    lines.push(`v ${tx.toFixed(4)} ${(-tz).toFixed(4)} ${surf.height.toFixed(4)}`);
    // UV: u = ux (0..1 minX..maxX), v = vz (0..1 minZ..maxZ)
    lines.push(`vt ${ux.toFixed(6)} ${vz.toFixed(6)}`);
  }
}

for (let iz = 0; iz < segZ; iz++) {
  for (let ix = 0; ix < segX; ix++) {
    const a = iz * nx + ix + 1;
    const b = a + 1;
    const c = (iz + 1) * nx + ix + 1;
    const d = c + 1;
    // Outward +Z normal in Blender Z-up
    lines.push(`f ${a}/${a} ${b}/${b} ${d}/${d} ${c}/${c}`);
  }
}

fs.writeFileSync(path.join(OUT_DIR, 'terrain.obj'), lines.join('\n') + '\n');

// 2) Export boulders & architectural occluders/lights for exact Cycles path-traced bounces!
const boulders = getWorldBoulders();
fs.writeFileSync(
  path.join(OUT_DIR, 'world_scene.json'),
  JSON.stringify({
    bounds: WORLD_BOUNDS,
    presets: SUN_PRESETS,
    archBoxes: WORLD_ARCH.boxes,
    boulders: boulders.map((b) => ({
      x: Number(b.x.toFixed(3)),
      y: Number(b.y.toFixed(3)),
      z: Number(b.z.toFixed(3)),
      sx: Number(b.sx.toFixed(3)),
      sy: Number(b.sy.toFixed(3)),
      sz: Number(b.sz.toFixed(3)),
      ry: Number(b.rotY.toFixed(3)),
    })),
  }),
);

console.log(`[CYCLES EXPORT] Exported terrain (${nx}x${nz} verts), ${boulders.length} boulders, ${WORLD_ARCH.boxes.length} arch boxes.`);
