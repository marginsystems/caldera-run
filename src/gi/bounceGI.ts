import * as THREE from 'three';
import { clamp, lerp, smoothstep } from '../sim/math.ts';
import {
  raycastWorld,
  spineX,
  sunVisibilityAt,
  terrainHeightAt,
  WORLD_ARCH,
  WORLD_BOUNDS,
  type RayHit,
} from '../sim/worldLayout.ts';

export interface SunPreset {
  readonly id: string;
  readonly label: string;
  /** Unit vector pointing TOWARD the sun */
  readonly dir: readonly [number, number, number];
  /** Linear HDR sun radiance */
  readonly sunColor: readonly [number, number, number];
  readonly sunIntensity: number;
  /** Linear HDR zenith & horizon sky colors */
  readonly skyZenith: readonly [number, number, number];
  readonly skyHorizon: readonly [number, number, number];
  readonly fogColor: readonly [number, number, number];
  readonly airStrength: number;
  readonly airSunset: number;
}

export const SUN_PRESETS: readonly SunPreset[] = [
  {
    id: 'mars-dusk',
    label: 'MARS DUSK',
    // Dark, moody Martian-volcanic dusk: crisp burnt rust-amber sunlight cutting across deep
    // cool indigo-slate basalt shadows with dramatic atmospheric contrast (ZERO bright washout!)
    dir: normalize3(0.46, 0.45, -0.76),
    sunColor: [1.0, 0.72, 0.52],
    sunIntensity: 3.65,
    skyZenith: [0.08, 0.14, 0.25],
    skyHorizon: [0.46, 0.28, 0.22],
    fogColor: [0.35, 0.23, 0.20],
    airStrength: 0.78,
    airSunset: 0.64,
  },
  {
    id: 'cobalt-twilight',
    label: 'COBALT DUSK',
    // Deep cold blue-slate off-world twilight: crisp steel-blue highlights & moody indigo canyon haze
    dir: normalize3(0.58, 0.36, -0.73),
    sunColor: [0.76, 0.86, 1.0],
    sunIntensity: 2.95,
    skyZenith: [0.05, 0.09, 0.18],
    skyHorizon: [0.22, 0.30, 0.40],
    fogColor: [0.18, 0.25, 0.34],
    airStrength: 0.78,
    airSunset: 0.12,
  },
  {
    id: 'overcast-steppe',
    label: 'BASALT STEPPE',
    // Moody dark overcast Basalt Run steppe: cool charcoal shadows & muted desert dust
    dir: normalize3(-0.48, 0.56, -0.67),
    sunColor: [0.96, 0.88, 0.78],
    sunIntensity: 2.90,
    skyZenith: [0.16, 0.21, 0.27],
    skyHorizon: [0.46, 0.45, 0.42],
    fogColor: [0.38, 0.37, 0.35],
    airStrength: 0.52,
    airSunset: 0.16,
  },
];

function normalize3(x: number, y: number, z: number): [number, number, number] {
  const inv = 1 / Math.hypot(x, y, z);
  return [x * inv, y * inv, z * inv];
}

export const GI_GRID = {
  nx: 24,
  ny: 8,
  nz: 52,
  minX: -54,
  maxX: 54,
  minY: -3.5,
  maxY: 22.0,
  minZ: -206,
  maxZ: 174,
  raysPerProbe: 32,
  bounces: 3,
} as const;

export type GiDebugMode = 0 | 1 | 2 | 3;
// 0 = Full Beauty (Direct + Sky + Real 3-Bounce GI)
// 1 = Pure GI Bounce Only (Inspect indirect bounce radiance alone)
// 2 = Direct Only (Zero bounce, zero sky fill — stark comparison)
// 3 = Beauty + Live 3D SH Probe Spheres Overlay

export interface GiStats {
  readonly totalProbes: number;
  readonly activeProbes: number;
  readonly raysPerProbe: number;
  readonly bounces: number;
  readonly bakeMs: number;
  readonly avgBounceEnergy: number;
}

export interface GiUniforms {
  uGiShR: THREE.IUniform<THREE.Data3DTexture>;
  uGiShG: THREE.IUniform<THREE.Data3DTexture>;
  uGiShB: THREE.IUniform<THREE.Data3DTexture>;
  uGiSky: THREE.IUniform<THREE.Data3DTexture>;
  uGiMin: THREE.IUniform<THREE.Vector3>;
  uGiInvSize: THREE.IUniform<THREE.Vector3>;
  uGiStrength: THREE.IUniform<number>;
  uGiEnabled: THREE.IUniform<number>;
  uGiMode: THREE.IUniform<number>;
}

/** Precomputed static geometry ray hit per (activeProbe, rayDir) for ultra-fast multi-bounce & sun rebakes */
interface CachedProbeRays {
  readonly probeIdx: number;
  readonly px: number;
  readonly py: number;
  readonly pz: number;
  readonly hitMask: Uint8Array;
  readonly hitX: Float32Array;
  readonly hitY: Float32Array;
  readonly hitZ: Float32Array;
  readonly hitNx: Float32Array;
  readonly hitNy: Float32Array;
  readonly hitNz: Float32Array;
  readonly hitAr: Float32Array;
  readonly hitAg: Float32Array;
  readonly hitAb: Float32Array;
  readonly hitEr: Float32Array;
  readonly hitEg: Float32Array;
  readonly hitEb: Float32Array;
  readonly skyVis: number;
}

function generateFibonacciSphere(n: number): Float32Array {
  const dirs = new Float32Array(n * 3);
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - ((i + 0.5) / n) * 2;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = golden * i;
    dirs[i * 3] = Math.cos(theta) * r;
    dirs[i * 3 + 1] = y;
    dirs[i * 3 + 2] = Math.sin(theta) * r;
  }
  return dirs;
}

function makeHalf3DTexture(nx: number, ny: number, nz: number): THREE.Data3DTexture {
  const data = new Uint16Array(nx * ny * nz * 4);
  const tex = new THREE.Data3DTexture(data, nx, ny, nz);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.HalfFloatType;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.wrapR = THREE.ClampToEdgeWrapping;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}

export class MultiBounceGI {
  readonly shRTex: THREE.Data3DTexture;
  readonly shGTex: THREE.Data3DTexture;
  readonly shBTex: THREE.Data3DTexture;
  readonly skyTex: THREE.Data3DTexture;
  readonly uniforms: GiUniforms;

  // CPU float buffers for iterative radiative transfer (Bounce 1 -> Bounce 2 -> Bounce 3)
  private readonly count = GI_GRID.nx * GI_GRID.ny * GI_GRID.nz;
  private readonly shR: Float32Array;
  private readonly shG: Float32Array;
  private readonly shB: Float32Array;
  private readonly skyBuf: Float32Array;
  private readonly prevShR: Float32Array;
  private readonly prevShG: Float32Array;
  private readonly prevShB: Float32Array;
  private readonly validMask: Uint8Array;

  private readonly rayDirs: Float32Array;
  private readonly cachedProbes: CachedProbeRays[] = [];
  private rayCacheBuilt = false;

  stats: GiStats = {
    totalProbes: this.count,
    activeProbes: 0,
    raysPerProbe: GI_GRID.raysPerProbe,
    bounces: GI_GRID.bounces,
    bakeMs: 0,
    avgBounceEnergy: 0,
  };

  constructor() {
    this.shRTex = makeHalf3DTexture(GI_GRID.nx, GI_GRID.ny, GI_GRID.nz);
    this.shGTex = makeHalf3DTexture(GI_GRID.nx, GI_GRID.ny, GI_GRID.nz);
    this.shBTex = makeHalf3DTexture(GI_GRID.nx, GI_GRID.ny, GI_GRID.nz);
    this.skyTex = makeHalf3DTexture(GI_GRID.nx, GI_GRID.ny, GI_GRID.nz);

    this.shR = new Float32Array(this.count * 4);
    this.shG = new Float32Array(this.count * 4);
    this.shB = new Float32Array(this.count * 4);
    this.skyBuf = new Float32Array(this.count * 4);
    this.prevShR = new Float32Array(this.count * 4);
    this.prevShG = new Float32Array(this.count * 4);
    this.prevShB = new Float32Array(this.count * 4);
    this.validMask = new Uint8Array(this.count);
    this.rayDirs = generateFibonacciSphere(GI_GRID.raysPerProbe);

    this.uniforms = {
      uGiShR: { value: this.shRTex },
      uGiShG: { value: this.shGTex },
      uGiShB: { value: this.shBTex },
      uGiSky: { value: this.skyTex },
      uGiMin: { value: new THREE.Vector3(GI_GRID.minX, GI_GRID.minY, GI_GRID.minZ) },
      uGiInvSize: {
        value: new THREE.Vector3(
          1 / (GI_GRID.maxX - GI_GRID.minX),
          1 / (GI_GRID.maxY - GI_GRID.minY),
          1 / (GI_GRID.maxZ - GI_GRID.minZ),
        ),
      },
      uGiStrength: { value: 1.65 },
      uGiEnabled: { value: 1.0 },
      uGiMode: { value: 0 },
    };
  }

  private idx(ix: number, iy: number, iz: number): number {
    return ix + GI_GRID.nx * (iy + GI_GRID.ny * iz);
  }

  private probeWorldPos(ix: number, iy: number, iz: number): [number, number, number] {
    const u = ix / (GI_GRID.nx - 1);
    const v = iy / (GI_GRID.ny - 1);
    const w = iz / (GI_GRID.nz - 1);
    return [
      lerp(GI_GRID.minX, GI_GRID.maxX, u),
      lerp(GI_GRID.minY, GI_GRID.maxY, v),
      lerp(GI_GRID.minZ, GI_GRID.maxZ, w),
    ];
  }

  private isInsideSolidBox(x: number, y: number, z: number): boolean {
    const boxes = WORLD_ARCH.boxes;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i]!;
      if (x > b.minX + 0.1 && x < b.maxX - 0.1 && y > b.minY + 0.1 && y < b.maxY - 0.1 && z > b.minZ + 0.1 && z < b.maxZ - 0.1) {
        return true;
      }
    }
    return false;
  }

  /**
   * Trace static geometry rays ONCE per active corridor probe and cache surface hits.
   * Subsequent lighting changes & multi-bounce passes run purely over this compact surfel cache!
   */
  private buildRayCache(): void {
    if (this.rayCacheBuilt) return;
    this.rayCacheBuilt = true;

    const hit: RayHit = {
      hit: false, t: 0, x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0,
      ar: 0, ag: 0, ab: 0, er: 0, eg: 0, eb: 0,
    };
    const N = GI_GRID.raysPerProbe;
    const dirs = this.rayDirs;

    for (let iz = 0; iz < GI_GRID.nz; iz++) {
      for (let iy = 0; iy < GI_GRID.ny; iy++) {
        for (let ix = 0; ix < GI_GRID.nx; ix++) {
          const [px, py, pz] = this.probeWorldPos(ix, iy, iz);
          const groundH = terrainHeightAt(px, pz);
          // Skip deep underground probes or solid-wall interior probes (extrapolated later to prevent dark seams!)
          if (py < groundH - 0.35) continue;
          if (this.isInsideSolidBox(px, py, pz)) continue;
          // Focus ray budget tightly on the playable canyon corridor + Spillway Gallery + arches (~3x faster boot!)
          const distCorridor = Math.abs(px - spineX(pz));
          if (distCorridor > 36) continue;

          // Slightly lift probes resting just millimeters above terrain so downward rays hit cleanly
          const sampleY = Math.max(py, groundH + 0.55);
          const pIdx = this.idx(ix, iy, iz);
          this.validMask[pIdx] = 1;

          const hitMask = new Uint8Array(N);
          const hitX = new Float32Array(N);
          const hitY = new Float32Array(N);
          const hitZ = new Float32Array(N);
          const hitNx = new Float32Array(N);
          const hitNy = new Float32Array(N);
          const hitNz = new Float32Array(N);
          const hitAr = new Float32Array(N);
          const hitAg = new Float32Array(N);
          const hitAb = new Float32Array(N);
          const hitEr = new Float32Array(N);
          const hitEg = new Float32Array(N);
          const hitEb = new Float32Array(N);

          let skyHits = 0;
          let upperRays = 0;

          for (let r = 0; r < N; r++) {
            const dx = dirs[r * 3]!;
            const dy = dirs[r * 3 + 1]!;
            const dz = dirs[r * 3 + 2]!;
            if (dy > 0) upperRays++;

            const didHit = raycastWorld(px, sampleY, pz, dx, dy, dz, 72, hit);
            if (didHit) {
              hitMask[r] = 1;
              hitX[r] = hit.x;
              hitY[r] = hit.y;
              hitZ[r] = hit.z;
              hitNx[r] = hit.nx;
              hitNy[r] = hit.ny;
              hitNz[r] = hit.nz;
              hitAr[r] = hit.ar;
              hitAg[r] = hit.ag;
              hitAb[r] = hit.ab;
              hitEr[r] = hit.er;
              hitEg[r] = hit.eg;
              hitEb[r] = hit.eb;
            } else {
              hitMask[r] = 0;
              if (dy > 0) skyHits++;
            }
          }

          const skyVis = upperRays > 0 ? skyHits / upperRays : 1;
          this.cachedProbes.push({
            probeIdx: pIdx,
            px,
            py: sampleY,
            pz,
            hitMask,
            hitX,
            hitY,
            hitZ,
            hitNx,
            hitNy,
            hitNz,
            hitAr,
            hitAg,
            hitAb,
            hitEr,
            hitEg,
            hitEb,
            skyVis,
          });
        }
      }
    }
  }

  /** Trilinearly sample previous-bounce L1 SH irradiance at world position (x,y,z) for normal (nx,ny,nz) */
  private samplePrevIrradiance(
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    out: [number, number, number],
  ): void {
    const fx = clamp((x - GI_GRID.minX) / (GI_GRID.maxX - GI_GRID.minX), 0, 0.9999) * (GI_GRID.nx - 1);
    const fy = clamp((y - GI_GRID.minY) / (GI_GRID.maxY - GI_GRID.minY), 0, 0.9999) * (GI_GRID.ny - 1);
    const fz = clamp((z - GI_GRID.minZ) / (GI_GRID.maxZ - GI_GRID.minZ), 0, 0.9999) * (GI_GRID.nz - 1);

    const x0 = Math.floor(fx), x1 = Math.min(x0 + 1, GI_GRID.nx - 1);
    const y0 = Math.floor(fy), y1 = Math.min(y0 + 1, GI_GRID.ny - 1);
    const z0 = Math.floor(fz), z1 = Math.min(z0 + 1, GI_GRID.nz - 1);
    const tx = fx - x0, ty = fy - y0, tz = fz - z0;

    let r0 = 0, rx = 0, ry = 0, rz = 0;
    let g0 = 0, gx = 0, gy = 0, gz = 0;
    let b0 = 0, bx = 0, by = 0, bz = 0;

    const pR = this.prevShR;
    const pG = this.prevShG;
    const pB = this.prevShB;

    for (let dz = 0; dz <= 1; dz++) {
      const wz = dz === 0 ? 1 - tz : tz;
      const iz = dz === 0 ? z0 : z1;
      for (let dy = 0; dy <= 1; dy++) {
        const wy = wz * (dy === 0 ? 1 - ty : ty);
        const iy = dy === 0 ? y0 : y1;
        for (let dx = 0; dx <= 1; dx++) {
          const w = wy * (dx === 0 ? 1 - tx : tx);
          const ix = dx === 0 ? x0 : x1;
          const o = this.idx(ix, iy, iz) * 4;
          r0 += pR[o]! * w; rx += pR[o + 1]! * w; ry += pR[o + 2]! * w; rz += pR[o + 3]! * w;
          g0 += pG[o]! * w; gx += pG[o + 1]! * w; gy += pG[o + 2]! * w; gz += pG[o + 3]! * w;
          b0 += pB[o]! * w; bx += pB[o + 1]! * w; by += pB[o + 2]! * w; bz += pB[o + 3]! * w;
        }
      }
    }

    // Evaluate L1 irradiance smoothly along surface normal (strictly non-negative)
    out[0] = Math.max(0, r0 + (rx * nx + ry * ny + rz * nz) * 1.45);
    out[1] = Math.max(0, g0 + (gx * nx + gy * ny + gz * nz) * 1.45);
    out[2] = Math.max(0, b0 + (bx * nx + by * ny + bz * nz) * 1.45);
  }

  /** Extrapolate valid corridor probe values into invalid underground/wall/outer cells so trilinear sampling has zero dark seams */
  private fillInvalidProbes(): void {
    const nx = GI_GRID.nx, ny = GI_GRID.ny, nz = GI_GRID.nz;
    const filled = new Uint8Array(this.validMask);
    const nextFilled = new Uint8Array(this.validMask);

    // 4 dilation sweeps cleanly fill underground & wall-interior cells from nearest air neighbor
    for (let pass = 0; pass < 4; pass++) {
      nextFilled.set(filled);
      for (let iz = 0; iz < nz; iz++) {
        for (let iy = 0; iy < ny; iy++) {
          for (let ix = 0; ix < nx; ix++) {
            const p = this.idx(ix, iy, iz);
            if (filled[p]) continue;
            let count = 0;
            let r0 = 0, r1 = 0, r2 = 0, r3 = 0;
            let g0 = 0, g1 = 0, g2 = 0, g3 = 0;
            let b0 = 0, b1 = 0, b2 = 0, b3 = 0;
            let s0 = 0, s1 = 0, s2 = 0, s3 = 0;

            // Prioritize upward neighbor (+Y) strongly so underground cells inherit above-ground radiance
            const neighbors: readonly [number, number, number, number][] = [
              [0, 1, 0, 3.0],
              [-1, 0, 0, 1.0],
              [1, 0, 0, 1.0],
              [0, 0, -1, 1.0],
              [0, 0, 1, 1.0],
              [0, -1, 0, 0.5],
            ];
            for (const [ox, oy, oz, wt] of neighbors) {
              const jx = ix + ox, jy = iy + oy, jz = iz + oz;
              if (jx < 0 || jx >= nx || jy < 0 || jy >= ny || jz < 0 || jz >= nz) continue;
              const np = this.idx(jx, jy, jz);
              if (!filled[np]) continue;
              const o = np * 4;
              r0 += this.shR[o]! * wt; r1 += this.shR[o + 1]! * wt; r2 += this.shR[o + 2]! * wt; r3 += this.shR[o + 3]! * wt;
              g0 += this.shG[o]! * wt; g1 += this.shG[o + 1]! * wt; g2 += this.shG[o + 2]! * wt; g3 += this.shG[o + 3]! * wt;
              b0 += this.shB[o]! * wt; b1 += this.shB[o + 1]! * wt; b2 += this.shB[o + 2]! * wt; b3 += this.shB[o + 3]! * wt;
              s0 += this.skyBuf[o]! * wt; s1 += this.skyBuf[o + 1]! * wt; s2 += this.skyBuf[o + 2]! * wt; s3 += this.skyBuf[o + 3]! * wt;
              count += wt;
            }
            if (count > 0) {
              const inv = 1 / count;
              const o = p * 4;
              this.shR[o] = r0 * inv; this.shR[o + 1] = r1 * inv; this.shR[o + 2] = r2 * inv; this.shR[o + 3] = r3 * inv;
              this.shG[o] = g0 * inv; this.shG[o + 1] = g1 * inv; this.shG[o + 2] = g2 * inv; this.shG[o + 3] = g3 * inv;
              this.shB[o] = b0 * inv; this.shB[o + 1] = b1 * inv; this.shB[o + 2] = b2 * inv; this.shB[o + 3] = b3 * inv;
              this.skyBuf[o] = s0 * inv; this.skyBuf[o + 1] = s1 * inv; this.skyBuf[o + 2] = s2 * inv; this.skyBuf[o + 3] = s3 * inv;
              nextFilled[p] = 1;
            }
          }
        }
      }
      filled.set(nextFilled);
    }
  }

  /**
   * Solve TRUE 3-bounce diffuse Global Illumination for the active SunPreset:
   * - Bounce 1: Direct sunlight (shadow-tested per surfel) + tunnel/outpost emissive lights -> diffuse albedo reflection into L1 SH
   * - Bounce 2: Every surfel samples Bounce-1 3D SH field -> scatters warm/cool indirect light again (e.g. sunlit sand -> concrete ceiling -> opposite pillar)
   * - Bounce 3: Third iterative radiative transfer pass filling deep arch & spillway crevices with soft indirect light
   */
  bake(preset: SunPreset): GiStats {
    const t0 = performance.now();
    this.buildRayCache();

    const N = GI_GRID.raysPerProbe;
    const dirs = this.rayDirs;
    const [sx, sy, sz] = preset.dir;
    const sunR = preset.sunColor[0] * preset.sunIntensity;
    const sunG = preset.sunColor[1] * preset.sunIntensity;
    const sunB = preset.sunColor[2] * preset.sunIntensity;
    const [zenR, zenG, zenB] = preset.skyZenith;
    const [horR, horG, horB] = preset.skyHorizon;
    const emLights = WORLD_ARCH.emissiveLights;

    this.shR.fill(0);
    this.shG.fill(0);
    this.shB.fill(0);
    this.skyBuf.fill(0);

    const scratch: RayHit = {
      hit: false, t: 0, x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0,
      ar: 0, ag: 0, ab: 0, er: 0, eg: 0, eb: 0,
    };

    // Precompute Bounce-1 direct outgoing radiance at each cached surfel hit so Bounces 2 & 3 reuse it cleanly!
    const numActive = this.cachedProbes.length;
    const directOutR = new Float32Array(numActive * N);
    const directOutG = new Float32Array(numActive * N);
    const directOutB = new Float32Array(numActive * N);

    const scale = Math.PI / N;

    // ------------------------------------------------------------------
    // PASS 1 (BOUNCE 1): Direct Sun + Emissive Beacons + Sky Occlusion
    // ------------------------------------------------------------------
    for (let pi = 0; pi < numActive; pi++) {
      const pr = this.cachedProbes[pi]!;
      const o = pr.probeIdx * 4;
      let r0 = 0, rx = 0, ry = 0, rz = 0;
      let g0 = 0, gx = 0, gy = 0, gz = 0;
      let b0 = 0, bx = 0, by = 0, bz = 0;
      let skyAccR = 0, skyAccG = 0, skyAccB = 0;

      for (let r = 0; r < N; r++) {
        const dx = dirs[r * 3]!;
        const dy = dirs[r * 3 + 1]!;
        const dz = dirs[r * 3 + 2]!;
        const slot = pi * N + r;

        if (pr.hitMask[r] === 0) {
          // Ray escaped to sky: accumulate sky radiance separately so we have true sky occlusion!
          const tSky = clamp(dy, 0, 1);
          const sR = lerp(horR, zenR, Math.pow(tSky, 0.55));
          const sG = lerp(horG, zenG, Math.pow(tSky, 0.55));
          const sB = lerp(horB, zenB, Math.pow(tSky, 0.55));
          skyAccR += sR;
          skyAccG += sG;
          skyAccB += sB;
          continue;
        }

        const hx = pr.hitX[r]!;
        const hy = pr.hitY[r]!;
        const hz = pr.hitZ[r]!;
        const hnx = pr.hitNx[r]!;
        const hny = pr.hitNy[r]!;
        const hnz = pr.hitNz[r]!;
        const ar = pr.hitAr[r]!;
        const ag = pr.hitAg[r]!;
        const ab = pr.hitAb[r]!;

        // 1a) Direct sunlight on the hit surface (with real shadow ray!)
        let irrR = 0, irrG = 0, irrB = 0;
        const ndl = hnx * sx + hny * sy + hnz * sz;
        if (ndl > 0.001) {
          const vis = sunVisibilityAt(hx, hy, hz, sx, sy, sz, scratch);
          if (vis > 0) {
            irrR += sunR * ndl * vis;
            irrG += sunG * ndl * vis;
            irrB += sunB * ndl * vis;
          }
        }

        // 1b) Sky light bouncing off sunlit open terrain (subtle upward sky reflection)
        const skyN = clamp(hny * 0.5 + 0.5, 0, 1) * pr.skyVis * 0.55;
        irrR += horR * skyN;
        irrG += horG * skyN;
        irrB += horB * skyN;

        // 1c) Local emissive architectural beacons (warm amber & cool cyan tunnel lights!)
        for (let li = 0; li < emLights.length; li++) {
          const L = emLights[li]!;
          const lx = L.x - hx;
          const ly = L.y - hy;
          const lz = L.z - hz;
          const d2 = lx * lx + ly * ly + lz * lz;
          if (d2 > L.radius * L.radius) continue;
          const d = Math.sqrt(d2) + 0.35;
          const invD = 1 / d;
          const lnd = Math.max(0, (hnx * lx + hny * ly + hnz * lz) * invD);
          if (lnd <= 0.001) continue;
          const att = smoothstep(L.radius, 0, d) * (L.intensity / (1.8 + d2 * 0.12));
          irrR += L.color[0] * att * lnd;
          irrG += L.color[1] * att * lnd;
          irrB += L.color[2] * att * lnd;
        }

        // 1d) Turquoise caustic water bounce in the Tidal Reef basin!
        if (hy <= WORLD_BOUNDS.waterY + 0.45 && hz < -112 && hz > -172) {
          const causticBoost = 0.85 * Math.max(0.15, sy);
          irrR += 0.14 * causticBoost;
          irrG += 0.88 * causticBoost;
          irrB += 0.96 * causticBoost;
        }

        // Lambertian outgoing radiance L_out = (albedo / PI) * irradiance + emissive
        // (Notice: multiplying by scale = PI / N cancels 1/PI cleanly; we keep physical albedo scaling!)
        const invPi = 1 / Math.PI;
        const outR = irrR * ar * invPi + pr.hitEr[r]! * 0.45;
        const outG = irrG * ag * invPi + pr.hitEg[r]! * 0.45;
        const outB = irrB * ab * invPi + pr.hitEb[r]! * 0.45;

        directOutR[slot] = outR;
        directOutG[slot] = outG;
        directOutB[slot] = outB;

        r0 += outR; rx += outR * dx; ry += outR * dy; rz += outR * dz;
        g0 += outG; gx += outG * dx; gy += outG * dy; gz += outG * dz;
        b0 += outB; bx += outB * dx; by += outB * dy; bz += outB * dz;
      }

      this.shR[o] = r0 * scale; this.shR[o + 1] = rx * scale; this.shR[o + 2] = ry * scale; this.shR[o + 3] = rz * scale;
      this.shG[o] = g0 * scale; this.shG[o + 1] = gx * scale; this.shG[o + 2] = gy * scale; this.shG[o + 3] = gz * scale;
      this.shB[o] = b0 * scale; this.shB[o + 1] = bx * scale; this.shB[o + 2] = by * scale; this.shB[o + 3] = bz * scale;

      const invN = 1 / N;
      this.skyBuf[o] = skyAccR * invN * 2.1;
      this.skyBuf[o + 1] = skyAccG * invN * 2.1;
      this.skyBuf[o + 2] = skyAccB * invN * 2.1;
      this.skyBuf[o + 3] = pr.skyVis;
    }

    this.fillInvalidProbes();

    // ------------------------------------------------------------------
    // PASSES 2 & 3 (BOUNCE 2 & BOUNCE 3): Real Multi-Bounce Radiative Transfer!
    // Each surfel samples the previous bounce's 3D L1 SH volume and re-scatters
    // indirect diffuse light off its albedo back into the probe field!
    // ------------------------------------------------------------------
    const indTmp: [number, number, number] = [0, 0, 0];
    const invPi = 1 / Math.PI;

    for (let bounce = 2; bounce <= GI_GRID.bounces; bounce++) {
      this.prevShR.set(this.shR);
      this.prevShG.set(this.shG);
      this.prevShB.set(this.shB);

      // Multi-bounce energy conservation weight (prevents runaway feedback while keeping rich deep bounce)
      const bounceGain = bounce === 2 ? 0.92 : 0.85;

      for (let pi = 0; pi < numActive; pi++) {
        const pr = this.cachedProbes[pi]!;
        const o = pr.probeIdx * 4;
        let r0 = 0, rx = 0, ry = 0, rz = 0;
        let g0 = 0, gx = 0, gy = 0, gz = 0;
        let b0 = 0, bx = 0, by = 0, bz = 0;

        for (let r = 0; r < N; r++) {
          if (pr.hitMask[r] === 0) continue;
          const dx = dirs[r * 3]!;
          const dy = dirs[r * 3 + 1]!;
          const dz = dirs[r * 3 + 2]!;
          const slot = pi * N + r;

          const hx = pr.hitX[r]!;
          const hy = pr.hitY[r]!;
          const hz = pr.hitZ[r]!;
          const hnx = pr.hitNx[r]!;
          const hny = pr.hitNy[r]!;
          const hnz = pr.hitNz[r]!;

          // Sample incoming indirect irradiance from previous bounce at surface point + normal offset
          this.samplePrevIrradiance(
            hx + hnx * 1.15,
            hy + hny * 1.15,
            hz + hnz * 1.15,
            hnx,
            hny,
            hnz,
            indTmp,
          );

          // Total outgoing radiance = Direct Bounce-1 radiance + Albedo-modulated secondary bounce!
          const outR = directOutR[slot]! + indTmp[0] * pr.hitAr[r]! * invPi * bounceGain;
          const outG = directOutG[slot]! + indTmp[1] * pr.hitAg[r]! * invPi * bounceGain;
          const outB = directOutB[slot]! + indTmp[2] * pr.hitAb[r]! * invPi * bounceGain;

          r0 += outR; rx += outR * dx; ry += outR * dy; rz += outR * dz;
          g0 += outG; gx += outG * dx; gy += outG * dy; gz += outG * dz;
          b0 += outB; bx += outB * dx; by += outB * dy; bz += outB * dz;
        }

        this.shR[o] = r0 * scale; this.shR[o + 1] = rx * scale; this.shR[o + 2] = ry * scale; this.shR[o + 3] = rz * scale;
        this.shG[o] = g0 * scale; this.shG[o + 1] = gx * scale; this.shG[o + 2] = gy * scale; this.shG[o + 3] = gz * scale;
        this.shB[o] = b0 * scale; this.shB[o + 1] = bx * scale; this.shB[o + 2] = by * scale; this.shB[o + 3] = bz * scale;
      }

      this.fillInvalidProbes();
    }

    // Upload all 4 HalfFloat 3D textures to the GPU!
    this.uploadHalfTexture(this.shR, this.shRTex);
    this.uploadHalfTexture(this.shG, this.shGTex);
    this.uploadHalfTexture(this.shB, this.shBTex);
    this.uploadHalfTexture(this.skyBuf, this.skyTex);

    // Compute average bounce energy metric for telemetry
    let energySum = 0;
    for (let pi = 0; pi < numActive; pi++) {
      const o = this.cachedProbes[pi]!.probeIdx * 4;
      energySum += (this.shR[o]! + this.shG[o]! + this.shB[o]!) / 3;
    }

    this.stats = {
      totalProbes: this.count,
      activeProbes: numActive,
      raysPerProbe: N,
      bounces: GI_GRID.bounces,
      bakeMs: Math.round(performance.now() - t0),
      avgBounceEnergy: numActive > 0 ? energySum / numActive : 0,
    };
    return this.stats;
  }

  private uploadHalfTexture(src: Float32Array, tex: THREE.Data3DTexture): void {
    const dst = tex.image.data as Uint16Array;
    const toHalf = THREE.DataUtils.toHalfFloat;
    for (let i = 0; i < src.length; i++) {
      dst[i] = toHalf(clamp(src[i]!, -16, 16));
    }
    tex.needsUpdate = true;
  }

  /** Build an InstancedMesh of sleek tone-mapped SH probe spheres for live GI inspection (`N` -> Probe Grid mode) */
  createProbeVisualizer(): THREE.InstancedMesh {
    const geom = new THREE.SphereGeometry(0.28, 14, 10);
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uGiShR: this.uniforms.uGiShR,
        uGiShG: this.uniforms.uGiShG,
        uGiShB: this.uniforms.uGiShB,
        uGiMin: this.uniforms.uGiMin,
        uGiInvSize: this.uniforms.uGiInvSize,
      },
      vertexShader: `
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        void main() {
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vWorldNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        precision highp sampler3D;
        uniform sampler3D uGiShR;
        uniform sampler3D uGiShG;
        uniform sampler3D uGiShB;
        uniform vec3 uGiMin;
        uniform vec3 uGiInvSize;
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;

        float evalGeomericsL1(vec4 sh, vec3 n) {
          float r0 = max(sh.x, 0.0);
          if (r0 < 1e-5) return 0.0;
          vec3 r1 = sh.yzw;
          float len = min(length(r1), r0 * 0.94);
          vec3 dir = len > 1e-5 ? r1 / max(length(r1), 1e-5) : vec3(0.0, 1.0, 0.0);
          float q = 0.5 * (1.0 + dot(dir, n));
          float ratio = len / r0;
          float p = 1.0 + 2.0 * ratio;
          float a = (1.0 - ratio) / (1.0 + ratio);
          return r0 * (a + (1.0 - a) * (p + 1.0) * pow(clamp(q, 0.0, 1.0), p));
        }

        void main() {
          // Avoid blocking the camera lens when orbiting inside the 3D probe lattice
          if (distance(cameraPosition, vWorldPos) < 4.8) discard;
          vec3 uvw = clamp((vWorldPos - uGiMin) * uGiInvSize, vec3(0.0), vec3(1.0));
          vec3 n = normalize(vWorldNormal);
          vec3 irr = vec3(
            evalGeomericsL1(texture(uGiShR, uvw), n),
            evalGeomericsL1(texture(uGiShG, uvw), n),
            evalGeomericsL1(texture(uGiShB, uvw), n)
          );
          // Balanced exposure so warm-orange / cool-cyan / golden-bounce gradients read crisply on every sphere!
          gl_FragColor = vec4(irr * 0.62, 1.0);
        }
      `,
    });

    const positions: [number, number, number][] = [];
    for (let pi = 0; pi < this.cachedProbes.length; pi++) {
      const pr = this.cachedProbes[pi]!;
      const inShowcase = Math.abs(pr.pz + 23) < 40 || Math.abs(pr.pz - 52) < 16 || Math.abs(pr.pz + 142) < 18;
      if (!inShowcase && (pi % 3 !== 0)) continue;
      if (Math.abs(pr.px - spineX(pr.pz)) > 22) continue;
      if (pr.py > 16.5) continue;
      positions.push([pr.px, pr.py, pr.pz]);
    }

    const mesh = new THREE.InstancedMesh(geom, mat, Math.max(1, positions.length));
    const dummy = new THREE.Object3D();
    positions.forEach(([x, y, z], i) => {
      dummy.position.set(x, y, z);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.visible = false;
    mesh.frustumCulled = false;
    return mesh;
  }
}

const GI_PARS_FRAGMENT = /* glsl */ `
precision highp sampler3D;
uniform sampler3D uGiShR;
uniform sampler3D uGiShG;
uniform sampler3D uGiShB;
uniform sampler3D uGiSky;
uniform vec3 uGiMin;
uniform vec3 uGiInvSize;
uniform float uGiStrength;
uniform float uGiEnabled;
uniform float uGiMode;
varying vec3 vGiWorldPos;
varying vec3 vGiWorldNormal;

float evalGeomericsL1(vec4 sh, vec3 n) {
  float r0 = max(sh.x, 0.0);
  if (r0 < 1e-5) return 0.0;
  vec3 r1 = sh.yzw;
  float r1Len = length(r1);
  float len = min(r1Len, r0 * 0.94);
  vec3 dir = r1Len > 1e-5 ? r1 / r1Len : vec3(0.0, 1.0, 0.0);
  float q = 0.5 * (1.0 + dot(dir, n));
  float ratio = len / r0;
  float p = 1.0 + 2.0 * ratio;
  float a = (1.0 - ratio) / (1.0 + ratio);
  return r0 * (a + (1.0 - a) * (p + 1.0) * pow(clamp(q, 0.0, 1.0), p));
}
`;

/**
 * Inject real 3-bounce L1 Spherical Harmonics diffuse GI + raytraced sky occlusion
 * into ANY MeshStandardMaterial / MeshPhysicalMaterial cleanly via onBeforeCompile.
 */
export function injectBounceGI(material: THREE.MeshStandardMaterial, gi: MultiBounceGI, extraBias = 0.55): void {
  const prevCompile = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey?.bind(material);

  material.customProgramCacheKey = () => {
    const base = prevKey ? prevKey() : '';
    return `${base}|bounce-gi-v1-${extraBias.toFixed(2)}`;
  };

  material.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) prevCompile(shader, renderer);

    shader.uniforms['uGiShR'] = gi.uniforms.uGiShR;
    shader.uniforms['uGiShG'] = gi.uniforms.uGiShG;
    shader.uniforms['uGiShB'] = gi.uniforms.uGiShB;
    shader.uniforms['uGiSky'] = gi.uniforms.uGiSky;
    shader.uniforms['uGiMin'] = gi.uniforms.uGiMin;
    shader.uniforms['uGiInvSize'] = gi.uniforms.uGiInvSize;
    shader.uniforms['uGiStrength'] = gi.uniforms.uGiStrength;
    shader.uniforms['uGiEnabled'] = gi.uniforms.uGiEnabled;
    shader.uniforms['uGiMode'] = gi.uniforms.uGiMode;

    // Pass world-space position & world-space normal cleanly (supports InstancedMesh automatically!)
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vGiWorldPos;
varying vec3 vGiWorldNormal;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
{
  vec4 giPos = vec4( transformed, 1.0 );
  #ifdef USE_INSTANCING
    giPos = instanceMatrix * giPos;
  #endif
  giPos = modelMatrix * giPos;
  vGiWorldPos = giPos.xyz;

  vec3 giN = objectNormal;
  #ifdef USE_INSTANCING
    giN = mat3( instanceMatrix ) * giN;
  #endif
  vGiWorldNormal = normalize( mat3( modelMatrix ) * giN );
}`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${GI_PARS_FRAGMENT}`)
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
{
  vec3 giN = normalize( vGiWorldNormal );
  // Normal-offset lookup prevents light leaking through concrete tunnel roofs & basalt arch walls
  vec3 giSamplePos = vGiWorldPos + giN * ${extraBias.toFixed(2)};
  vec3 giUvw = clamp( ( giSamplePos - uGiMin ) * uGiInvSize, vec3( 0.002 ), vec3( 0.998 ) );

  vec4 giSkySample = texture( uGiSky, giUvw );
  float giSkyVis = clamp( giSkySample.a, 0.04, 1.0 );

  // Modulate Three.js ambient/IBL indirect by real raytraced sky visibility so enclosed arches
  // and Spillway Gallery interiors genuinely block outside skylight!
  float skyAtten = mix( 0.14, 1.0, smoothstep( 0.04, 0.88, giSkyVis ) );
  reflectedLight.indirectDiffuse *= skyAtten;
  reflectedLight.indirectSpecular *= mix( 0.24, 1.0, giSkyVis );

  // Evaluate real 3-bounce directional diffuse irradiance from the L1 SH 3D probe volume
  vec3 giBounceIrr = vec3(
    evalGeomericsL1( texture( uGiShR, giUvw ), giN ),
    evalGeomericsL1( texture( uGiShG, giUvw ), giN ),
    evalGeomericsL1( texture( uGiShB, giUvw ), giN )
  );

  // Physically conserve energy with metallic PBR response (metals get subtle specular tint from bounce, dielectrics get full diffuse bounce)
  vec3 giDiffuse = ( diffuseColor.rgb * ( 1.0 - metalnessFactor ) ) * ( giBounceIrr * uGiStrength * 0.31831 );
  vec3 giMetalBounce = diffuseColor.rgb * metalnessFactor * giBounceIrr * uGiStrength * 0.14;

  if ( uGiEnabled > 0.5 ) {
    reflectedLight.indirectDiffuse += giDiffuse;
    reflectedLight.indirectSpecular += giMetalBounce;
  }

  // Debug inspection modes (N key):
  // Mode 1 = Pure 3-Bounce GI Radiance Only
  // Mode 2 = Direct Sun Only (no GI bounce, no sky ambient)
  if ( uGiMode > 0.5 && uGiMode < 1.5 ) {
    reflectedLight.directDiffuse = vec3( 0.0 );
    reflectedLight.directSpecular = vec3( 0.0 );
    reflectedLight.indirectDiffuse = giBounceIrr * uGiStrength * 0.58;
    reflectedLight.indirectSpecular = vec3( 0.0 );
  } else if ( uGiMode > 1.5 && uGiMode < 2.5 ) {
    reflectedLight.indirectDiffuse = vec3( 0.0 );
    reflectedLight.indirectSpecular = vec3( 0.0 );
  }
}`,
      );
  };
  material.needsUpdate = true;
}
