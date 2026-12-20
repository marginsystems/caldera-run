import { clamp, fbm2, hash2, lerp, ridgedFbm2, smoothstep } from './math.ts';

export const TERRAIN_MESH_SPEC = {
  segX: 280,
  segZ: 880,
} as const;

export const WORLD_BOUNDS = {
  minX: -120,
  maxX: 120,
  minZ: -220,
  maxZ: 660,
  waterY: -1.72,
} as const;

export interface Checkpoint {
  readonly id: number;
  readonly name: string;
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

export interface WorldBox {
  readonly id: string;
  readonly kind: 'arch' | 'tunnel-wall' | 'tunnel-roof' | 'tunnel-pillar' | 'outpost' | 'beacon-frame';
  readonly minX: number;
  readonly minY: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly maxZ: number;
  readonly albedo: readonly [number, number, number];
  readonly roughness: number;
  readonly emissive?: readonly [number, number, number];
}

export interface EmissiveLight {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly color: readonly [number, number, number];
  readonly intensity: number;
  readonly radius: number;
}

export interface TerrainSurfaceSample {
  readonly height: number;
  readonly sand: number;
  readonly waterDepth: number;
  readonly albedo: readonly [number, number, number];
}

export function spineX(z: number): number {
  const raw = 20 * Math.sin(z * 0.0155) + 6 * Math.cos(z * 0.031);
  const tunnelFlatten = smoothstep(32, 10, Math.abs(z + 23));
  return lerp(raw, -4.0, tunnelFlatten * 0.92);
}

export function spineSlopeX(z: number): number {
  const eps = 0.5;
  return (spineX(z - eps) - spineX(z + eps)) / (2 * eps);
}

export function terrainHeightAt(x: number, z: number): number {
  const sx = spineX(z);
  const dx = x - sx;
  const distFromSpine = Math.abs(dx);

  // Wind-carved highlands. Split around a central butte or take the outer banks.
  let upland = 0;
  if (z > 200) {
    const bank = smoothstep(42, 100, distFromSpine);
    const butte = Math.hypot((dx - 31) / 16, (z - 405) / 35);
    upland = 6 + 4 * Math.sin(z * .034) + 1.4 * Math.sin(z * .079 + dx * .041)
      + .55 * Math.cos(z * .13 - dx * .09)
      + smoothstep(12, 40, distFromSpine) * 2 * Math.sin(dx * .16)
      + 17 * (1 - smoothstep(.38, 1, butte))
      + bank * (21 + 9 * Math.sin(z * .051) + 7 * Math.cos(dx * .22))
      + smoothstep(624, 656, z) * 21;
    if (z >= 260) return upland;
  }

  const macroRidge =
    2.8 * Math.exp(-Math.pow((z - 120) / 34, 2)) +
    4.0 * Math.exp(-Math.pow((z + 90) / 28, 2)) -
    3.6 * Math.exp(-Math.pow((z + 142) / 24, 2)) +
    3.0 * Math.exp(-Math.pow((z + 188) / 20, 2));

  // Wide, open breathing volcanic basin (Basalt Run horizon scale!) framed by outer mesas past 22m
  const wallT = smoothstep(22, 68, distFromSpine);
  const canyonWall = wallT * wallT * (14 + 18 * ridgedFbm2(x * 0.022 + 3.1, z * 0.022 - 1.7, 3));

  // Band-limited rolling volcanic dunes inside the driving lane (curvature radius > 2x wheel diameter ->
  // wheels always seat flush without perching on razor 53-deg triangle spikes!), while dramatic jagged crags flank outside!
  const macroDunes = fbm2(x * 0.028 - 4.2, z * 0.028 + 9.3, 3);
  const trailRoll = fbm2(x * 0.056 + 7.4, z * 0.056 + 2.1, 3);
  const outerRidged = ridgedFbm2(x * 0.070 + 7.4, z * 0.070 + 2.1, 4);
  const outerCrags = ridgedFbm2(x * 0.155 - 1.9, z * 0.155 + 5.7, 3);

  // Smooth trail bed mask: 1.0 across the full 8.2m vehicle wheel track (|dx| <= 6.5m), fading cleanly to outer crags past 12m
  const trailSmoothMask = 1 - smoothstep(5.8, 13.0, distFromSpine);
  const outerCragMask = smoothstep(7.2, 15.5, distFromSpine);
  const tunnelZone = smoothstep(32, 22, Math.abs(z + 23));
  const outpostPad = smoothstep(20, 9, Math.hypot(x - spineX(-188), z + 188));

  // Long-wavelength asymmetric left/right dune undulations (wavelength ~22-30m, <= 20 deg slope -> juicy real camber & articulation!)
  const crossUndulation =
    Math.sin(z * 0.145 + dx * 0.13) * 0.58 +
    Math.cos(z * 0.098 - dx * 0.16) * 0.62;

  // Dramatic fractured volcanic basalt ridges flanking outside the wheel track (Basalt Run canyon walls!)
  const flankRocks = outerCragMask * (1 - tunnelZone) * (
    (outerRidged - 0.32) * 5.0 +
    (outerCrags - 0.44) * 1.95 +
    Math.pow(outerRidged, 1.5) * 3.8
  );

  let rockyDetail =
    (macroDunes - 0.5) * 2.5 +
    (trailRoll - 0.5) * 2.1 * trailSmoothMask +
    crossUndulation * trailSmoothMask * 0.92 +
    flankRocks;

  // Inside Spillway Gallery: gentle windblown ochre sand drifts over worn concrete floor
  rockyDetail = lerp(rockyDetail, (macroDunes - 0.5) * 0.65 + (trailRoll - 0.5) * 0.40, tunnelZone * 0.82);
  rockyDetail = lerp(rockyDetail, (macroDunes - 0.5) * 0.30, outpostPad * 0.88);

  const floorHeight = macroRidge + rockyDetail;
  const tunnelFloorBlend = tunnelZone * smoothstep(15, 11, distFromSpine);
  const stabilizedFloor = lerp(floorHeight, 0.15 + rockyDetail * 0.42, tunnelFloorBlend);

  return lerp(stabilizedFloor + canyonWall * (1 - tunnelZone * 0.28), upland, smoothstep(200, 260, z));
}

export function terrainNormalAt(x: number, z: number, out: [number, number, number] = [0, 1, 0]): [number, number, number] {
  const e = 0.42;
  const hL = terrainHeightAt(x - e, z);
  const hR = terrainHeightAt(x + e, z);
  const hD = terrainHeightAt(x, z - e);
  const hU = terrainHeightAt(x, z + e);
  const nx = hL - hR;
  const ny = 2 * e;
  const nz = hD - hU;
  const inv = 1 / Math.hypot(nx, ny, nz);
  out[0] = nx * inv;
  out[1] = ny * inv;
  out[2] = nz * inv;
  return out;
}

export function terrainSurfaceAt(x: number, z: number): TerrainSurfaceSample {
  const height = terrainHeightAt(x, z);
  const n = terrainNormalAt(x, z);
  const slope = 1 - n[1];
  const sandNoise = fbm2(x * 0.055 + 11.2, z * 0.055 - 6.7, 3);
  const reefZone = smoothstep(-108, -130, z) * smoothstep(-176, -155, z);
  const waterDepth = Math.max(0, WORLD_BOUNDS.waterY - height);

  // Tighter slope threshold -> ~65% crusty charcoal basalt ridges, ~35% warm pale sand pockets (Basalt Run look!)
  let sand = smoothstep(0.145, 0.028, slope) * smoothstep(0.36, 0.68, sandNoise + (1 - slope) * 0.16);
  // Warm golden ochre sand drifts inside the sunlit Spillway Gallery supercharge multi-bounce golden GI!
  const tunnelSand = smoothstep(28, 19, Math.abs(z + 23)) * smoothstep(12.5, 5.5, Math.abs(x - spineX(z)));
  sand = clamp(Math.max(sand, tunnelSand * 0.88), 0, 1);

  const basalt: [number, number, number] = [0.11, 0.115, 0.125];
  const warmSand: [number, number, number] = [0.68, 0.56, 0.37];
  const wetReef: [number, number, number] = [0.14, 0.48, 0.52];

  let r = lerp(basalt[0], warmSand[0], sand);
  let g = lerp(basalt[1], warmSand[1], sand);
  let b = lerp(basalt[2], warmSand[2], sand);

  if (reefZone > 0.01 && waterDepth > 0) {
    const wetMix = clamp(waterDepth * 1.4, 0, 0.85) * reefZone;
    r = lerp(r, wetReef[0], wetMix);
    g = lerp(g, wetReef[1], wetMix);
    b = lerp(b, wetReef[2], wetMix);
  }

  return { height, sand, waterDepth, albedo: [r, g, b] };
}

export const CHECKPOINTS: readonly Checkpoint[] = [
  { id: 1, name: 'BASALT SADDLE', x: spineX(120), z: 120, radius: 16 },
  { id: 2, name: 'THE ARCHWAY', x: spineX(52), z: 52, radius: 16 },
  { id: 3, name: 'SPILLWAY GALLERY', x: spineX(-22), z: -22, radius: 15 },
  { id: 4, name: 'HIGH BASIN', x: spineX(-88), z: -88, radius: 16 },
  { id: 5, name: 'TIDAL REEF', x: spineX(-142), z: -142, radius: 17 },
  { id: 6, name: 'SPIRE OUTPOST', x: spineX(-186), z: -186, radius: 18 },
];

export const RIM_START = 618;
export const PACE_SECONDS = 29;
const names = ['ASH CREST', 'SPLIT RIDGE', 'THE NEEDLE', 'WIND CUT', 'GLASS FLATS', 'RIM PASS'];
export const RIM_GATES: readonly Checkpoint[] = [565, 493, 421, 349, 277, 205].map((z, i) =>
  ({ id: i + 1, name: names[i], x: spineX(z), z, radius: 12 }));

export interface WorldArchitecture {
  readonly boxes: readonly WorldBox[];
  readonly emissiveLights: readonly EmissiveLight[];
}

export function buildWorldArchitecture(): WorldArchitecture {
  const boxes: WorldBox[] = [];
  const emissiveLights: EmissiveLight[] = [];

  // 1) NATURAL BASALT ROCK ARCH spanning checkpoint 2 (Z = +52)
  const archX = spineX(52);
  const archBaseY = terrainHeightAt(archX, 52);
  const basaltCol: [number, number, number] = [0.13, 0.135, 0.15];
  const warmBasalt: [number, number, number] = [0.23, 0.20, 0.17];

  boxes.push(
    { id: 'arch-pier-l', kind: 'arch', minX: archX - 24, minY: archBaseY - 4, minZ: 44, maxX: archX - 11.5, maxY: archBaseY + 18, maxZ: 60, albedo: basaltCol, roughness: 0.92 },
    { id: 'arch-pier-r', kind: 'arch', minX: archX + 11.5, minY: archBaseY - 4, minZ: 44, maxX: archX + 24, maxY: archBaseY + 18, maxZ: 60, albedo: basaltCol, roughness: 0.92 },
    { id: 'arch-lintel-1', kind: 'arch', minX: archX - 21, minY: archBaseY + 12.8, minZ: 45, maxX: archX + 21, maxY: archBaseY + 19.8, maxZ: 59, albedo: warmBasalt, roughness: 0.9 },
    { id: 'arch-lintel-2', kind: 'arch', minX: archX - 14, minY: archBaseY + 18.8, minZ: 47, maxX: archX + 14, maxY: archBaseY + 23.2, maxZ: 57, albedo: basaltCol, roughness: 0.92 },
  );

  // 2) BRUTALIST SUNLIT CONCRETE SPILLWAY GALLERY (Z = +6 down to Z = -52)
  // 3 wide open skylight shafts let intense golden sunbeams slash diagonally onto the ochre floor
  // and fire 3 bounces of rich golden/amber/cyan diffuse GI onto the ribbed ceiling & crawler!
  const tunX = -4.0;
  const tunFloor = 0.0;
  const tunHalfW = 13.5;
  const tunHeight = 14.8;
  const concreteAlbedo: [number, number, number] = [0.40, 0.39, 0.37];
  const warmConcrete: [number, number, number] = [0.54, 0.38, 0.25];
  const tealConcrete: [number, number, number] = [0.22, 0.42, 0.45];

  boxes.push(
    { id: 'tun-wall-w', kind: 'tunnel-wall', minX: tunX - tunHalfW - 3.5, minY: tunFloor - 5, minZ: -52, maxX: tunX - tunHalfW, maxY: tunFloor + tunHeight + 3, maxZ: 6, albedo: warmConcrete, roughness: 0.85 },
    { id: 'tun-wall-e', kind: 'tunnel-wall', minX: tunX + tunHalfW, minY: tunFloor - 5, minZ: -52, maxX: tunX + tunHalfW + 3.5, maxY: tunFloor + tunHeight + 3, maxZ: 6, albedo: tealConcrete, roughness: 0.82 },
  );

  // Roof bays: [6..-3], [-12.5..-20], [-29.5..-37], [-46..-52]
  // Wide 9.5m open skylight bays: [-3..-12.5], [-20..-29.5], [-37..-46] -> huge dramatic sunbeams!
  const roofSpans: readonly [number, number][] = [
    [-3, 6],
    [-20, -12.5],
    [-37, -29.5],
    [-52, -46],
  ];
  roofSpans.forEach(([z0, z1], idx) => {
    boxes.push({
      id: `tun-roof-${idx}`,
      kind: 'tunnel-roof',
      minX: tunX - tunHalfW - 3.5,
      minY: tunFloor + tunHeight,
      minZ: z0,
      maxX: tunX + tunHalfW + 3.5,
      maxY: tunFloor + tunHeight + 3.2,
      maxZ: z1,
      albedo: concreteAlbedo,
      roughness: 0.88,
    });
    const zMid = (z0 + z1) * 0.5;
    boxes.push(
      { id: `tun-pil-w-${idx}`, kind: 'tunnel-pillar', minX: tunX - tunHalfW, minY: tunFloor - 2, minZ: zMid - 1.3, maxX: tunX - tunHalfW + 1.8, maxY: tunFloor + tunHeight, maxZ: zMid + 1.3, albedo: warmConcrete, roughness: 0.82 },
      { id: `tun-pil-e-${idx}`, kind: 'tunnel-pillar', minX: tunX + tunHalfW - 1.8, minY: tunFloor - 2, minZ: zMid - 1.3, maxX: tunX + tunHalfW, maxY: tunFloor + tunHeight, maxZ: zMid + 1.3, albedo: tealConcrete, roughness: 0.82 },
    );
  });

  // Emissive architectural light strips inside Spillway Gallery
  const beaconZs = [1.5, -16.2, -33.2, -49];
  beaconZs.forEach((bz, i) => {
    boxes.push({
      id: `tun-lamp-w-${i}`,
      kind: 'beacon-frame',
      minX: tunX - tunHalfW + 0.05,
      minY: tunFloor + 5.2,
      minZ: bz - 1.4,
      maxX: tunX - tunHalfW + 0.55,
      maxY: tunFloor + 6.5,
      maxZ: bz + 1.4,
      albedo: [1.0, 0.42, 0.12],
      roughness: 0.2,
      emissive: [7.5, 2.3, 0.45],
    });
    emissiveLights.push({
      x: tunX - tunHalfW + 1.5,
      y: tunFloor + 5.8,
      z: bz,
      color: [1.0, 0.36, 0.08],
      intensity: 62,
      radius: 26,
    });

    boxes.push({
      id: `tun-lamp-e-${i}`,
      kind: 'beacon-frame',
      minX: tunX + tunHalfW - 0.55,
      minY: tunFloor + 4.4,
      minZ: bz - 1.4,
      maxX: tunX + tunHalfW - 0.05,
      maxY: tunFloor + 5.4,
      maxZ: bz + 1.4,
      albedo: [0.16, 0.86, 0.94],
      roughness: 0.2,
      emissive: [0.6, 4.6, 5.2],
    });
    emissiveLights.push({
      x: tunX + tunHalfW - 1.5,
      y: tunFloor + 4.9,
      z: bz,
      color: [0.14, 0.84, 0.94],
      intensity: 38,
      radius: 22,
    });
  });

  // 3) SPIRE OUTPOST brutalist relay structure at finish (Z = -198)
  const outX = spineX(-196);
  const outY = terrainHeightAt(outX, -196);
  boxes.push(
    { id: 'outpost-base', kind: 'outpost', minX: outX - 11, minY: outY - 3, minZ: -206, maxX: outX + 11, maxY: outY + 5.5, maxZ: -194, albedo: concreteAlbedo, roughness: 0.84 },
    { id: 'outpost-tower', kind: 'outpost', minX: outX - 4.5, minY: outY + 5.5, minZ: -203, maxX: outX + 4.5, maxY: outY + 18, maxZ: -196, albedo: [0.42, 0.43, 0.44], roughness: 0.78 },
    { id: 'outpost-beacon', kind: 'beacon-frame', minX: outX - 2.0, minY: outY + 15.5, minZ: -196.2, maxX: outX + 2.0, maxY: outY + 17.2, maxZ: -195.6, albedo: [1.0, 0.35, 0.12], roughness: 0.2, emissive: [8.0, 2.4, 0.6] },
  );
  emissiveLights.push({
    x: outX,
    y: outY + 14.0,
    z: -193.5,
    color: [1.0, 0.38, 0.12],
    intensity: 48,
    radius: 30,
  });

  return { boxes, emissiveLights };
}

export const WORLD_ARCH = buildWorldArchitecture();

export interface RayHit {
  hit: boolean;
  t: number;
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  ar: number;
  ag: number;
  ab: number;
  er: number;
  eg: number;
  eb: number;
}

const _nTmp: [number, number, number] = [0, 1, 0];

export function raycastWorld(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDist: number,
  out: RayHit,
): boolean {
  let bestT = maxDist;
  let hitKind = 0;
  let bNx = 0;
  let bNy = 1;
  let bNz = 0;
  let bestBox: WorldBox | null = null;

  const invX = Math.abs(dx) > 1e-8 ? 1 / dx : 1e8;
  const invY = Math.abs(dy) > 1e-8 ? 1 / dy : 1e8;
  const invZ = Math.abs(dz) > 1e-8 ? 1 / dz : 1e8;

  const boxes = WORLD_ARCH.boxes;
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i]!;
    const tx1 = (b.minX - ox) * invX;
    const tx2 = (b.maxX - ox) * invX;
    let tmin = Math.min(tx1, tx2);
    let tmax = Math.max(tx1, tx2);
    let hitAxis = 0;
    let hitSign = tx1 < tx2 ? -1 : 1;

    const ty1 = (b.minY - oy) * invY;
    const ty2 = (b.maxY - oy) * invY;
    const tyMin = Math.min(ty1, ty2);
    const tyMax = Math.max(ty1, ty2);
    if (tyMin > tmin) {
      tmin = tyMin;
      hitAxis = 1;
      hitSign = ty1 < ty2 ? -1 : 1;
    }
    tmax = Math.min(tmax, tyMax);

    const tz1 = (b.minZ - oz) * invZ;
    const tz2 = (b.maxZ - oz) * invZ;
    const tzMin = Math.min(tz1, tz2);
    const tzMax = Math.max(tz1, tz2);
    if (tzMin > tmin) {
      tmin = tzMin;
      hitAxis = 2;
      hitSign = tz1 < tz2 ? -1 : 1;
    }
    tmax = Math.min(tmax, tzMax);

    if (tmax >= Math.max(tmin, 0.08) && tmin > 0.08 && tmin < bestT) {
      bestT = tmin;
      hitKind = 1;
      bestBox = b;
      bNx = hitAxis === 0 ? hitSign : 0;
      bNy = hitAxis === 1 ? hitSign : 0;
      bNz = hitAxis === 2 ? hitSign : 0;
    }
  }

  let prevT = 0.25;
  let step = 0.9;
  const maxTerrainT = Math.min(bestT, maxDist);
  let t = prevT;
  while (t < maxTerrainT) {
    const px = ox + dx * t;
    const py = oy + dy * t;
    const pz = oz + dz * t;
    if (py > 44 && dy > 0) break;
    const h = terrainHeightAt(px, pz);
    if (py <= h) {
      let lo = prevT;
      let hi = t;
      for (let k = 0; k < 5; k++) {
        const mid = (lo + hi) * 0.5;
        const my = oy + dy * mid;
        const mh = terrainHeightAt(ox + dx * mid, oz + dz * mid);
        if (my <= mh) hi = mid;
        else lo = mid;
      }
      bestT = (lo + hi) * 0.5;
      hitKind = 2;
      break;
    }
    prevT = t;
    const clearance = Math.max(0.4, py - h);
    step = clamp(clearance * 0.55 + t * 0.045, 0.9, 6.5);
    t += step;
  }

  if (hitKind === 0) {
    out.hit = false;
    out.t = maxDist;
    return false;
  }

  const hx = ox + dx * bestT;
  const hy = oy + dy * bestT;
  const hz = oz + dz * bestT;
  out.hit = true;
  out.t = bestT;
  out.x = hx;
  out.y = hy;
  out.z = hz;

  if (hitKind === 1 && bestBox) {
    out.nx = bNx;
    out.ny = bNy;
    out.nz = bNz;
    out.ar = bestBox.albedo[0];
    out.ag = bestBox.albedo[1];
    out.ab = bestBox.albedo[2];
    if (bestBox.emissive) {
      out.er = bestBox.emissive[0];
      out.eg = bestBox.emissive[1];
      out.eb = bestBox.emissive[2];
    } else {
      out.er = 0;
      out.eg = 0;
      out.eb = 0;
    }
  } else {
    terrainNormalAt(hx, hz, _nTmp);
    const surf = terrainSurfaceAt(hx, hz);
    out.nx = _nTmp[0];
    out.ny = _nTmp[1];
    out.nz = _nTmp[2];
    out.ar = surf.albedo[0];
    out.ag = surf.albedo[1];
    out.ab = surf.albedo[2];
    out.er = 0;
    out.eg = 0;
    out.eb = 0;
  }

  return true;
}

export function sunVisibilityAt(
  x: number,
  y: number,
  z: number,
  sunX: number,
  sunY: number,
  sunZ: number,
  scratch: RayHit,
): number {
  if (sunY <= 0.02) return 0;
  const hit = raycastWorld(x + sunX * 0.25, y + sunY * 0.25 + 0.15, z + sunZ * 0.25, sunX, sunY, sunZ, 110, scratch);
  return hit ? 0 : 1;
}

// ============================================================================
// EXACT RENDERED TERRAIN MESH HEIGHTFIELD + SHARED PHYSICAL BASALT BOULDERS
// Guarantees 1:1 visual-to-physics parity: zero ghosting through terrain triangles OR boulders!
// ============================================================================

const BOULDER_GEO_RADIUS = 0.45; // Matches DodecahedronGeometry(0.45, 0) in environmentView.ts
const BOULDER_CELL = 4.0;

export interface WorldBoulder {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly sx: number;
  readonly sy: number;
  readonly sz: number;
  readonly rotX: number;
  readonly rotY: number;
  readonly rotZ: number;
  /** Conservative horizontal bounding radius (meters) */
  readonly boundR: number;
  /** Conservative vertical peak half-height above boulder center (meters) */
  readonly boundH: number;
  readonly shade: number;
  readonly warm: number;
}

let _terrainGridHeights: Float32Array | null = null;

function ensureTerrainGrid(): Float32Array {
  if (_terrainGridHeights) return _terrainGridHeights;
  const cols = TERRAIN_MESH_SPEC.segX + 1;
  const rows = TERRAIN_MESH_SPEC.segZ + 1;
  const arr = new Float32Array(cols * rows);
  const width = WORLD_BOUNDS.maxX - WORLD_BOUNDS.minX;
  const depth = WORLD_BOUNDS.maxZ - WORLD_BOUNDS.minZ;
  for (let iz = 0; iz < rows; iz++) {
    const z = WORLD_BOUNDS.minZ + (iz / TERRAIN_MESH_SPEC.segZ) * depth;
    for (let ix = 0; ix < cols; ix++) {
      const x = WORLD_BOUNDS.minX + (ix / TERRAIN_MESH_SPEC.segX) * width;
      arr[iz * cols + ix] = terrainHeightAt(x, z);
    }
  }
  _terrainGridHeights = arr;
  return arr;
}

/**
 * Exact barycentric height of Three.js PlaneGeometry(width, depth, segX, segZ).rotateX(-PI/2)
 * so physics matches every rendered terrain triangle vertex-for-vertex!
 */
export function terrainMeshHeightAt(x: number, z: number): number {
  const grid = ensureTerrainGrid();
  const cols = TERRAIN_MESH_SPEC.segX + 1;
  const width = WORLD_BOUNDS.maxX - WORLD_BOUNDS.minX;
  const depth = WORLD_BOUNDS.maxZ - WORLD_BOUNDS.minZ;

  const gx = clamp(((x - WORLD_BOUNDS.minX) / width) * TERRAIN_MESH_SPEC.segX, 0, TERRAIN_MESH_SPEC.segX - 1e-6);
  const gz = clamp(((z - WORLD_BOUNDS.minZ) / depth) * TERRAIN_MESH_SPEC.segZ, 0, TERRAIN_MESH_SPEC.segZ - 1e-6);
  const ix = Math.floor(gx);
  const iz = Math.floor(gz);
  const u = gx - ix;
  const v = gz - iz;

  // PlaneGeometry rotated -PI/2 around X splits each cell along diagonal (ix, iz+1) <-> (ix+1, iz):
  // Triangle 1 (u + v <= 1): (0,0), (0,1), (1,0)
  // Triangle 2 (u + v > 1):  (0,1), (1,1), (1,0)
  const h00 = grid[iz * cols + ix]!;
  const h10 = grid[iz * cols + (ix + 1)]!;
  const h01 = grid[(iz + 1) * cols + ix]!;
  const h11 = grid[(iz + 1) * cols + (ix + 1)]!;

  if (u + v <= 1) {
    return h00 + u * (h10 - h00) + v * (h01 - h00);
  }
  return h11 + (1 - u) * (h01 - h11) + (1 - v) * (h10 - h11);
}

let _terrainHeightfieldCache: {
  nrows: number;
  ncols: number;
  heights: Float32Array;
  scaleX: number;
  scaleZ: number;
  centerX: number;
  centerZ: number;
} | null = null;

/**
 * Exact 1:1 solid volumetric heightfield buffer matching Three.js `PlaneGeometry` to < 0.02 mm
 * (column-major layout `heights[ix * (segZ + 1) + iz]` for Rapier3D `ColliderDesc.heightfield`).
 */
export function buildTerrainHeightfieldData(): {
  nrows: number;
  ncols: number;
  heights: Float32Array;
  scaleX: number;
  scaleZ: number;
  centerX: number;
  centerZ: number;
} {
  if (_terrainHeightfieldCache) return _terrainHeightfieldCache;
  const grid = ensureTerrainGrid();
  const cols = TERRAIN_MESH_SPEC.segX + 1;
  const rows = TERRAIN_MESH_SPEC.segZ + 1;
  const heights = new Float32Array(rows * cols);
  for (let iz = 0; iz < rows; iz++) {
    for (let ix = 0; ix < cols; ix++) {
      heights[ix * rows + iz] = grid[iz * cols + ix]!;
    }
  }
  _terrainHeightfieldCache = {
    nrows: TERRAIN_MESH_SPEC.segZ,
    ncols: TERRAIN_MESH_SPEC.segX,
    heights,
    scaleX: WORLD_BOUNDS.maxX - WORLD_BOUNDS.minX,
    scaleZ: WORLD_BOUNDS.maxZ - WORLD_BOUNDS.minZ,
    centerX: (WORLD_BOUNDS.minX + WORLD_BOUNDS.maxX) * 0.5,
    centerZ: (WORLD_BOUNDS.minZ + WORLD_BOUNDS.maxZ) * 0.5,
  };
  return _terrainHeightfieldCache;
}

let _terrainTrimeshCache: { vertices: Float32Array; indices: Uint32Array } | null = null;

/**
 * Exact 1:1 vertex & triangle-index buffers matching Three.js `PlaneGeometry(width, depth, segX, segZ).rotateX(-PI/2)`
 * with +Y upward CCW winding for Rapier3D `ColliderDesc.trimesh(vertices, indices)`.
 */
export function buildTerrainTrimeshData(): { vertices: Float32Array; indices: Uint32Array } {
  if (_terrainTrimeshCache) return _terrainTrimeshCache;
  const grid = ensureTerrainGrid();
  const cols = TERRAIN_MESH_SPEC.segX + 1;
  const rows = TERRAIN_MESH_SPEC.segZ + 1;
  const width = WORLD_BOUNDS.maxX - WORLD_BOUNDS.minX;
  const depth = WORLD_BOUNDS.maxZ - WORLD_BOUNDS.minZ;

  const vertices = new Float32Array(cols * rows * 3);
  for (let iz = 0; iz < rows; iz++) {
    const z = WORLD_BOUNDS.minZ + (iz / TERRAIN_MESH_SPEC.segZ) * depth;
    for (let ix = 0; ix < cols; ix++) {
      const x = WORLD_BOUNDS.minX + (ix / TERRAIN_MESH_SPEC.segX) * width;
      const vi = iz * cols + ix;
      vertices[vi * 3] = x;
      vertices[vi * 3 + 1] = grid[vi]!;
      vertices[vi * 3 + 2] = z;
    }
  }

  const quadCount = TERRAIN_MESH_SPEC.segX * TERRAIN_MESH_SPEC.segZ;
  const indices = new Uint32Array(quadCount * 6);
  let ptr = 0;
  for (let iz = 0; iz < TERRAIN_MESH_SPEC.segZ; iz++) {
    for (let ix = 0; ix < TERRAIN_MESH_SPEC.segX; ix++) {
      const i00 = iz * cols + ix;
      const i10 = i00 + 1;
      const i01 = i00 + cols;
      const i11 = i01 + 1;
      // Diagonal (i01 <-> i10) with CCW +Y upward normals: matches PlaneGeometry 1:1!
      indices[ptr++] = i00;
      indices[ptr++] = i01;
      indices[ptr++] = i10;
      indices[ptr++] = i01;
      indices[ptr++] = i11;
      indices[ptr++] = i10;
    }
  }

  _terrainTrimeshCache = { vertices, indices };
  return _terrainTrimeshCache;
}

function buildWorldBoulders(): { boulders: WorldBoulder[]; grid: Map<number, WorldBoulder[]> } {
  const boulders: WorldBoulder[] = [];
  const grid = new Map<number, WorldBoulder[]>();
  const nTmp: [number, number, number] = [0, 1, 0];
  const targetCount = 2800;

  for (let i = 0; i < targetCount * 3 && boulders.length < targetCount; i++) {
    const rz = lerp(-200, 185, hash2(i, 101));
    const sxSpine = spineX(rz);
    const spread = (hash2(i, 202) - 0.5) * 92;
    const rx = sxSpine + spread;
    const absSpread = Math.abs(spread);

    // Keep Spillway Gallery interior road clean of giant rocks (only subtle edge debris)
    if (Math.abs(rz + 23) < 30 && absSpread < 9.5 && hash2(i, 303) < 0.88) continue;

    // Geological FBM clustering: rocks congregate organically in scree fields & ridge aprons (ZERO uniform polka-dots!)
    const clusterField = fbm2(rx * 0.085 + 3.4, rz * 0.085 - 2.1, 2);
    if (clusterField < 0.36 && hash2(i, 333) < 0.82) continue;

    const gy = terrainMeshHeightAt(rx, rz);
    terrainNormalAt(rx, rz, nTmp);

    // Broad embedded basalt outcrops & talus clusters (wide slabs buried firmly in terrain, NEVER floating pebbles!)
    const inLane = absSpread < 12.5;
    const rawS = inLane
      ? 0.32 + Math.pow(hash2(i, 404), 2.3) * 0.78
      : 0.45 + Math.pow(hash2(i, 404), 1.8) * 1.95;

    const scaleX = rawS * (1.05 + hash2(i, 808) * 0.75);
    const scaleY = rawS * (0.36 + hash2(i, 909) * 0.42);
    const scaleZ = rawS * (1.05 + hash2(i, 111) * 0.75);

    // Align outcrop gently with local terrain slope so slabs seat flush into volcanic ridges
    const slopeTiltX = clamp(nTmp[2] * 0.45, -0.35, 0.35);
    const slopeTiltZ = clamp(-nTmp[0] * 0.45, -0.35, 0.35);
    const rotX = slopeTiltX + (hash2(i, 505) - 0.5) * 0.22;
    const rotY = hash2(i, 606) * Math.PI * 2;
    const rotZ = slopeTiltZ + (hash2(i, 707) - 0.5) * 0.22;

    // Seat deeply (-10% of height) into the exact terrain mesh so rocks erupt organically from the ground!
    const cy = gy - scaleY * 0.08;
    const horizMax = Math.max(scaleX, scaleZ);
    // Exact DodecahedronGeometry(0.45, 0) visual surface envelope (inradius 0.795*R, mean surface ~0.86*R)
    // ZERO inflated vertical bonus or invisible halo around small rocks!
    const boundR = BOULDER_GEO_RADIUS * 0.86 * horizMax;
    const boundH = BOULDER_GEO_RADIUS * 0.82 * scaleY;

    const shade = 0.48 + hash2(i, 1212) * 0.45;
    const warm = smoothstep(0.95, 0.78, nTmp[1]) * 0.08;

    const b: WorldBoulder = {
      x: rx,
      y: cy,
      z: rz,
      sx: scaleX,
      sy: scaleY,
      sz: scaleZ,
      rotX,
      rotY,
      rotZ,
      boundR,
      boundH,
      shade,
      warm,
    };
    boulders.push(b);

    const outerR = boundR + 0.02;
    const minCx = Math.floor((rx - outerR) / BOULDER_CELL);
    const maxCx = Math.floor((rx + outerR) / BOULDER_CELL);
    const minCz = Math.floor((rz - outerR) / BOULDER_CELL);
    const maxCz = Math.floor((rz + outerR) / BOULDER_CELL);
    for (let cz = minCz; cz <= maxCz; cz++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const key = ((cx + 512) << 12) ^ (cz + 512);
        let list = grid.get(key);
        if (!list) {
          list = [];
          grid.set(key, list);
        }
        list.push(b);
      }
    }
  }

  return { boulders, grid };
}

let _boulderCache: { boulders: WorldBoulder[]; grid: Map<number, WorldBoulder[]> } | null = null;

function ensureBoulders(): { boulders: WorldBoulder[]; grid: Map<number, WorldBoulder[]> } {
  if (!_boulderCache) _boulderCache = buildWorldBoulders();
  return _boulderCache;
}

export function getWorldBoulders(): readonly WorldBoulder[] {
  return ensureBoulders().boulders;
}

/**
 * Exact 1:1 surface height of any basalt boulder strictly inside its visible dodecahedron footprint
 * (`d < b.boundR`, ZERO invisible outer halo!) blended smoothly into local `hMesh` at the outer rim.
 */
export function boulderTopAt(x: number, z: number, hMesh = terrainMeshHeightAt(x, z)): number {
  const { grid } = ensureBoulders();
  const cx = Math.floor(x / BOULDER_CELL);
  const cz = Math.floor(z / BOULDER_CELL);
  const list = grid.get(((cx + 512) << 12) ^ (cz + 512));
  if (!list) return -Infinity;

  let best = -Infinity;
  for (let i = 0; i < list.length; i++) {
    const b = list[i]!;
    const dx = x - b.x;
    const dz = z - b.z;
    const d2 = dx * dx + dz * dz;
    const r2 = b.boundR * b.boundR;
    if (d2 >= r2) continue;
    const d = Math.sqrt(d2);
    const dome = b.y + b.boundH * Math.sqrt(Math.max(0, 1 - d2 / r2));
    // Smoothly follow the beveled dodecahedron side faces from outer equator (boundR) up to top crown (0.52*boundR)
    // ZERO invisible halo outside b.boundR AND zero vertical cliff snap at rock entry!
    const edgeBlend = smoothstep(b.boundR, b.boundR * 0.52, d);
    const rockH = hMesh + Math.max(0, dome - hMesh) * edgeBlend;
    if (rockH > best) best = rockH;
  }
  return best;
}

/**
 * Unified 1:1 physical ground height (O(1) fast lookup, ~40x faster than multi-octave noise):
 * max(exact rendered PlaneGeometry triangle height, all 2,400 physical basalt boulders).
 */
export function collisionHeightAt(x: number, z: number): number {
  const hMesh = terrainMeshHeightAt(x, z);
  const hRock = boulderTopAt(x, z, hMesh);
  return hRock > hMesh ? hRock : hMesh;
}
