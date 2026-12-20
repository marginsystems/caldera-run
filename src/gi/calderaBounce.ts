import { FADE_SECONDS, ease } from './skyBlend.ts';
import type { MeshStandardMaterial } from 'three';
import { createBounceArrival, type BounceArrival } from '../three-kit/bounce-light/arrival.ts';
import {
  clearBounceVolume,
  createBounceUniforms,
  installBounceVolume,
  patchStandardMaterial,
  setBounceStrength,
  setBounceWetness,
  type BounceGpuVolume,
  type BounceUniforms,
} from '../three-kit/bounce-light/three-adapter.ts';
import type {
  BounceBox,
  BounceGroundGrid,
  BounceLightSource,
  BouncePatch,
  BounceScene,
  BounceStats,
} from '../three-kit/bounce-light/types.ts';
import { bakeBounceLightAsync } from '../three-kit/bounce-light/worker-client.ts';
import { spineX, terrainHeightAt, WORLD_ARCH, WORLD_BOUNDS } from '../sim/worldLayout.ts';
import type { SunPreset } from './bounceGI.ts';

export const CALDERA_BOUNCE_TUNING = {
  arrivalSeconds: 0.55,
  diffuseGain: 2.65,
  ambientFloor: 0.08,
  specularGain: 0.86,
  wetSpecularBoost: 1.65,
  wetRoadSheen: 0.72,
  clearcoatGain: 0.70,
} as const;

/**
 * Builds the @marginsystems/bounce-light scene descriptor for Caldera Run:
 * - Spillway Gallery warm sodium-amber & cool cyan RectBounceLight area strips
 * - 3 sunlit golden ochre skylight floor pools inside the Spillway Gallery
 * - Warm sunlit ochre sand floor bounce along the open volcanic canyon
 * - Shimmering turquoise caustic bounce lights across the Tidal Reef basin
 * - Exact architectural BounceBox blockers + sampled terrain BounceGroundGrid
 * - Auto-generated 1-bounce floor & wall bounce patches computed asynchronously in a Web Worker!
 */
export function buildCalderaBounceScene(preset: SunPreset): BounceScene {
  const lights: BounceLightSource[] = [];
  const patches: BouncePatch[] = [];
  const blockers: BounceBox[] = [];

  const [sr, sg, sb] = preset.sunColor;
  const sunScale = preset.sunIntensity / 5.4;

  // 1) Architectural blockers matching Spillway walls, piers, roof bays, Basalt Arch & Outpost
  for (const b of WORLD_ARCH.boxes) {
    if (b.kind === 'beacon-frame') continue;
    blockers.push({
      minX: b.minX,
      maxX: b.maxX,
      minY: b.minY,
      maxY: b.maxY,
      minZ: b.minZ,
      maxZ: b.maxZ,
    });
  }

  // 2) Spillway Gallery glowing sodium-amber (West) and cyan marine (East) RectBounceLights
  //    + overhead ceiling coffer downward-bounce patches -> rich volumetric 3D tunnel light-field on moving crawler!
  const tunX = -4.0;
  const tunHalfW = 13.5;
  const beaconZs = [1.5, -16.2, -33.2, -49.0];
  for (const bz of beaconZs) {
    // West warm sodium-amber area strip facing +X into the hall
    lights.push({
      kind: 'rect',
      center: [tunX - tunHalfW + 2.25, 5.8, bz],
      axisU: [0, 0, 1.5],
      axisV: [0, 0.72, 0],
      color: [1.0, 0.36, 0.08],
      power: 62,
      reach: 30,
      samplesU: 2,
      samplesV: 2,
      facing: { normal: [1, -0.08, 0], frontBias: 0.92, backCutoff: -0.15 },
    });

    // East cool cyan-teal marine strip facing -X into the hall
    lights.push({
      kind: 'rect',
      center: [tunX + tunHalfW - 2.25, 4.9, bz],
      axisU: [0, 0, 1.5],
      axisV: [0, 0.62, 0],
      color: [0.14, 0.86, 0.96],
      power: 46,
      reach: 26,
      samplesU: 2,
      samplesV: 2,
      facing: { normal: [-1, -0.08, 0], frontBias: 0.92, backCutoff: -0.15 },
    });

    // Overhead concrete ceiling bay secondary downward radiosity bounce onto the crawler roof & solar deck!
    patches.push({
      kind: 'wall',
      position: [tunX, 13.8, bz],
      normal: [0, -1, 0],
      color: [0.76, 0.56, 0.42],
      incident: 2.2 * Math.max(0.75, sunScale),
      area: 44,
      albedo: 0.52,
      reach: 22,
    });
  }

  // 3) 3 Intense Sunlit Ochre Sand Skylight Pools inside Spillway Gallery -> bounce golden radiance UP onto roof & crawler belly!
  const skylightZs = [-7.8, -24.8, -41.5];
  for (const sz of skylightZs) {
    const fy = terrainHeightAt(tunX, sz);
    patches.push({
      kind: 'floor',
      position: [tunX - 2.6, fy + 0.25, sz],
      normal: [0, 1, 0],
      color: [sr * 0.90, sg * 0.72, sb * 0.44],
      incident: 5.8 * Math.max(0.75, sunScale),
      area: 54,
      albedo: 0.68,
      reach: 26,
    });
  }

  // 4) Open Basalt Canyon smooth continuous sunlit ochre floor bounce strip (wide seamless upward GI onto crawler
  // undercarriage, hydraulics & cliffs — ZERO polka-dot bright circles on the open valley sand!)
  for (let z = 164; z >= -112; z -= 12) {
    // Skip inside solid Spillway Gallery roof (handled by skylight pools above)
    if (z < 6 && z > -52) continue;
    const sx = spineX(z);
    const fy = terrainHeightAt(sx, z);
    patches.push({
      kind: 'floor',
      position: [sx, fy + 0.15, z],
      normal: [0, 1, 0],
      color: [sr * 0.86, sg * 0.68, sb * 0.42],
      incident: 1.55 * sunScale,
      area: 78,
      albedo: 0.54,
      reach: 30,
    });
    // Glowing trail marker beacon bounce lights at major canyon posts (subtle warm amber side-kick on armor!)
    if (Math.abs(z) % 36 === 0) {
      for (const side of [-1, 1] as const) {
        const bx = sx + side * 14.5;
        const by = terrainHeightAt(bx, z) + 3.2;
        lights.push({
          kind: 'point',
          position: [bx, by, z],
          color: [1.0, 0.36, 0.08],
          power: 9,
          reach: 16,
        });
      }
    }
  }

  // 5) Tidal Reef Basin shimmering turquoise caustic water bounce lights (bounces cool aqua light UP onto crawler belly & wet rocks!)
  for (let z = -120; z >= -168; z -= 12) {
    const sx = spineX(z);
    patches.push({
      kind: 'floor',
      position: [sx, WORLD_BOUNDS.waterY + 0.25, z],
      normal: [0, 1, 0],
      color: [0.16, 0.84, 0.92],
      incident: 2.75 * Math.max(0.75, sunScale),
      area: 34,
      albedo: 0.56,
      reach: 20,
    });
  }

  // 6) Spire Outpost glowing amber relay tower beacon
  const outX = spineX(-196);
  const outY = terrainHeightAt(outX, -196);
  lights.push({
    kind: 'point',
    position: [outX, outY + 13.5, -193.5],
    color: [1.0, 0.38, 0.12],
    power: 44,
    reach: 34,
  });

  // 7) Sampled terrain ground height grid so paged 2.5D probe layers conform tightly to the canyon floor!
  const minX = -56;
  const maxX = 56;
  const minZ = -212;
  const maxZ = 180;
  const cols = 56;
  const rows = 144;
  const heights = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    const z = minZ + (r / (rows - 1)) * (maxZ - minZ);
    for (let c = 0; c < cols; c++) {
      const x = minX + (c / (cols - 1)) * (maxX - minX);
      heights[r * cols + c] = terrainHeightAt(x, z);
    }
  }
  const ground: BounceGroundGrid = {
    minX,
    minZ,
    spanX: maxX - minX,
    spanZ: maxZ - minZ,
    cols,
    rows,
    heights,
  };

  return {
    lights,
    blockers,
    patches,
    settings: {
      bounds: { minX, maxX, minZ, maxZ },
      ground,
      // Keep even dim pages so all three skies share atlas coordinates.
      pageThreshold: 0,
      pageMetres: 20,
      innerCells: 10,
      dirInnerCells: 5,
      heights: [0.6, 2.4, 5.2, 10.5],
      topFade: [10.0, 16.5],
      maxIrradiance: 10.0,
      includeAutoBounce: true,
      autoBounce: {
        floorAlbedo: 0.62,
        wallAlbedo: 0.44,
        bounceReach: 22,
      },
    },
  };
}

export class CalderaBounceSidecar {
  readonly uniforms: BounceUniforms;
  private gpuVolume: BounceGpuVolume | null = null;
  private readonly arrival: BounceArrival;
  private fade: { elapsed: number; channels: { from: Uint8Array; to: Uint8Array; out: Uint8Array }[] } | null = null;
  private abort: AbortController | null = null;
  private enabled = true;
  private snapped = false;
  private statsValue: BounceStats | null = null;

  constructor() {
    this.uniforms = createBounceUniforms(CALDERA_BOUNCE_TUNING);
    this.arrival = createBounceArrival({ seconds: CALDERA_BOUNCE_TUNING.arrivalSeconds });
  }

  /** Splice @marginsystems/bounce-light diffuse + wet-specular + clearcoat bounce lookup into any MeshStandardMaterial */
  patch(material: MeshStandardMaterial): MeshStandardMaterial {
    return patchStandardMaterial(material, this.uniforms);
  }

  /** Precalculate paged 2.5D bounce-light probe volume asynchronously inside Neon's Web Worker sidecar! */
  async bake(preset: SunPreset, onDone?: (stats: BounceStats) => void): Promise<BounceStats | null> {
    this.abort?.abort();
    this.abort = new AbortController();
    this.snapped = false;
    this.fade = null;
    const token = this.arrival.begin();
    const scene = buildCalderaBounceScene(preset);

    const volume = await bakeBounceLightAsync(scene, {
      signal: this.abort.signal,
      useWorker: true,
    });
    if (!volume || !this.arrival.isCurrent(token)) return null;

    const current = this.gpuVolume?.volume;
    if (current && current.pageData.length === volume.pageData.length &&
        current.pageData.every((v, i) => v === volume.pageData[i])) {
      // Reuse the installed textures. Snapshot their visible values on retarget.
      this.fade = { elapsed: 0, channels: [
        { from: current.irradianceData.slice(), to: volume.irradianceData, out: current.irradianceData },
        { from: current.directionData.slice(), to: volume.directionData, out: current.directionData },
      ] };
      this.snapped = true;
    } else {
      this.gpuVolume = installBounceVolume(this.uniforms, volume, this.gpuVolume);
    }
    this.statsValue = volume.stats;
    this.arrival.markReady(token);
    if (this.enabled) {
      setBounceStrength(this.uniforms, 1.0);
    }
    onDone?.(volume.stats);
    return volume.stats;
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) setBounceStrength(this.uniforms, 0);
    else if (this.arrival.isReady()) setBounceStrength(this.uniforms, 1.0);
  }

  snapReady(): void {
    if (this.arrival.isReady()) {
      this.snapped = true;
      if (this.enabled) setBounceStrength(this.uniforms, 1.0);
    }
  }

  setWetness(wet: number): void {
    setBounceWetness(this.uniforms, wet);
  }

  update(wallSeconds: number, dt: number): void {
    if (this.fade && this.gpuVolume) {
      this.fade.elapsed = Math.min(FADE_SECONDS, this.fade.elapsed + dt);
      const t = ease(this.fade.elapsed / FADE_SECONDS);
      for (const { from, to, out } of this.fade.channels) {
        for (let i = 0; i < out.length; i++) out[i] = Math.round(from[i]! + (to[i]! - from[i]!) * t);
      }
      this.gpuVolume.irradiance.needsUpdate = true;
      this.gpuVolume.direction.needsUpdate = true;
      if (t === 1) this.fade = null;
    }
    if (!this.enabled) {
      setBounceStrength(this.uniforms, 0);
      return;
    }
    if (this.arrival.isReady()) {
      const s = this.snapped ? 1.0 : this.arrival.update(1, wallSeconds);
      setBounceStrength(this.uniforms, s);
    }
  }

  getStats(): BounceStats | null {
    return this.statsValue;
  }

  dispose(): void {
    this.abort?.abort();
    clearBounceVolume(this.uniforms, this.gpuVolume);
    this.gpuVolume = null;
  }
}
