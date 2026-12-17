import * as THREE from 'three';
import type { CrawlerState } from '../sim/crawlerSim.ts';
import { clamp, fbm2, smoothstep } from '../sim/math.ts';
import { collisionHeightAt, terrainNormalAt, WORLD_BOUNDS } from '../sim/worldLayout.ts';

const SEGS_PER_UNIT = 140;
const UNITS_PER_MESH = 4;
const SEG_STEP = 0.34; // 140 * 0.34m = ~48 meters of finely sculpted, crest-hugging continuous trail!

/**
 * Deterministic wetness estimator matching terrain shader puddles & Tidal Reef wet shoreline
 * so tire & bogie tracks automatically darken into glossy damp mud through wet zones!
 */
export function sampleSurfaceWetness(x: number, y: number, z: number, ny: number): number {
  const slope = 1 - clamp(ny, 0, 1);
  const flat = smoothstep(0.10, 0.015, slope);
  const inGallery = smoothstep(32, 20, Math.abs(z + 23)) * smoothstep(13.5, 8.5, Math.abs(x + 4));
  const inReef = smoothstep(-104, -124, z) * smoothstep(-178, -156, z);
  const reefWet = inReef * smoothstep(-0.35, -1.65, y);
  const n = fbm2(x * 0.075 + 4.1, z * 0.075 - 2.7, 3);
  const canyonPuddle = flat * smoothstep(0.50, 0.66, n);
  const galleryPuddle = inGallery * flat * smoothstep(0.42, 0.62, fbm2(x * 0.14 - 1.3, z * 0.14 + 5.2, 2));
  return clamp(Math.max(reefWet, canyonPuddle * 0.9, galleryPuddle), 0, 1);
}

interface TrackTexturePair {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

function createContinuousTrackTextures(kind: 'wheel' | 'bogie'): TrackTexturePair {
  const w = 256;
  const h = 256;
  const cCol = document.createElement('canvas');
  const cBmp = document.createElement('canvas');
  cCol.width = cBmp.width = w;
  cCol.height = cBmp.height = h;

  const ctx = cCol.getContext('2d')!;
  const btx = cBmp.getContext('2d')!;

  ctx.clearRect(0, 0, w, h);
  btx.fillStyle = '#808080';
  btx.fillRect(0, 0, w, h);

  // 1) Soft recessed sand trough across ribbon width with feathered edges (zero boxy hard borders!)
  const trough = ctx.createLinearGradient(0, 0, w, 0);
  trough.addColorStop(0.0, 'rgba(182, 160, 126, 0.0)');
  trough.addColorStop(0.08, 'rgba(186, 164, 128, 0.13)'); // subtle pushed-up sand berm (stays natural in shadow)
  trough.addColorStop(0.17, 'rgba(62, 49, 35, 0.28)');
  trough.addColorStop(0.50, 'rgba(54, 42, 30, 0.32)');
  trough.addColorStop(0.83, 'rgba(62, 49, 35, 0.28)');
  trough.addColorStop(0.92, 'rgba(186, 164, 128, 0.13)');
  trough.addColorStop(1.0, 'rgba(182, 160, 126, 0.0)');
  ctx.fillStyle = trough;
  ctx.fillRect(0, 0, w, h);

  // Height map: raised outer sand berms (bright) + depressed interior track channel (dark)
  const bmpTrough = btx.createLinearGradient(0, 0, w, 0);
  bmpTrough.addColorStop(0.0, '#808080');
  bmpTrough.addColorStop(0.08, '#d4d4d4');
  bmpTrough.addColorStop(0.17, '#585858');
  bmpTrough.addColorStop(0.50, '#505050');
  bmpTrough.addColorStop(0.83, '#585858');
  bmpTrough.addColorStop(0.92, '#d4d4d4');
  bmpTrough.addColorStop(1.0, '#808080');
  btx.fillStyle = bmpTrough;
  btx.fillRect(0, 0, w, h);

  if (kind === 'wheel') {
    // Seamless alternating staggered heavy chevron tire tread blocks (tiles cleanly top-to-bottom!)
    const rows = 4;
    const step = h / rows;
    for (let r = -1; r <= rows; r++) {
      const yL = r * step;
      const yR = (r + 0.5) * step;

      // Left chevron lug impression (deep shadowed pit + sunlit trailing ridge)
      ctx.fillStyle = 'rgba(46, 36, 26, 0.42)';
      ctx.beginPath();
      ctx.moveTo(34, yL + 16);
      ctx.lineTo(118, yL + 2);
      ctx.lineTo(118, yL + 22);
      ctx.lineTo(34, yL + 36);
      ctx.closePath();
      ctx.fill();

      btx.fillStyle = '#242424';
      btx.beginPath();
      btx.moveTo(34, yL + 16);
      btx.lineTo(118, yL + 2);
      btx.lineTo(118, yL + 22);
      btx.lineTo(34, yL + 36);
      btx.closePath();
      btx.fill();

      // Right staggered chevron lug impression
      ctx.fillStyle = 'rgba(46, 36, 26, 0.42)';
      ctx.beginPath();
      ctx.moveTo(w - 34, yR + 16);
      ctx.lineTo(w - 118, yR + 2);
      ctx.lineTo(w - 118, yR + 22);
      ctx.lineTo(w - 34, yR + 36);
      ctx.closePath();
      ctx.fill();

      btx.fillStyle = '#242424';
      btx.beginPath();
      btx.moveTo(w - 34, yR + 16);
      btx.lineTo(w - 118, yR + 2);
      btx.lineTo(w - 118, yR + 22);
      btx.lineTo(w - 34, yR + 36);
      btx.closePath();
      btx.fill();
    }
  } else {
    // Seamless dual-grouser armored caterpillar track imprints + center guide-horn groove
    const rows = 6;
    const step = h / rows;
    for (let r = 0; r < rows; r++) {
      const y = r * step + 4;
      // Twin recessed grouser cleat bars
      for (const dy of [4, 20]) {
        ctx.fillStyle = 'rgba(44, 35, 25, 0.40)';
        ctx.fillRect(34, y + dy, w - 68, 8);
        btx.fillStyle = '#222222';
        btx.fillRect(34, y + dy, w - 68, 8);
      }
      // Sunlit compacted sand crest between twin grousers
      ctx.fillStyle = 'rgba(214, 190, 152, 0.14)';
      ctx.fillRect(38, y + 12, w - 76, 7);
      btx.fillStyle = '#a4a4a4';
      btx.fillRect(38, y + 12, w - 76, 7);
    }
    // Subtle center sprocket guide-horn slot line
    ctx.fillStyle = 'rgba(56, 44, 32, 0.16)';
    ctx.fillRect(w * 0.5 - 10, 0, 20, h);
  }

  const map = new THREE.CanvasTexture(cCol);
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 16;
  map.needsUpdate = true;

  const bumpMap = new THREE.CanvasTexture(cBmp);
  bumpMap.wrapS = THREE.ClampToEdgeWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.colorSpace = THREE.NoColorSpace;
  bumpMap.anisotropy = 16;
  bumpMap.needsUpdate = true;

  return { map, bumpMap };
}

interface RibbonLayer {
  readonly mesh: THREE.Mesh;
  readonly posAttr: THREE.BufferAttribute;
  readonly normAttr: THREE.BufferAttribute;
  readonly uvAttr: THREE.BufferAttribute;
  readonly colAttr: THREE.BufferAttribute;
  readonly cursors: Int32Array;
  readonly segCounts: Int32Array;
  readonly hasPrev: Uint8Array;
  readonly prevLX: Float32Array;
  readonly prevLY: Float32Array;
  readonly prevLZ: Float32Array;
  readonly prevRX: Float32Array;
  readonly prevRY: Float32Array;
  readonly prevRZ: Float32Array;
  readonly prevCX: Float32Array;
  readonly prevCZ: Float32Array;
  readonly prevNX: Float32Array;
  readonly prevNY: Float32Array;
  readonly prevNZ: Float32Array;
  readonly prevV: Float32Array;
  readonly prevR: Float32Array;
  readonly prevG: Float32Array;
  readonly prevB: Float32Array;
  readonly prevA: Float32Array;
}

function createRibbonLayer(kind: 'wheel' | 'bogie'): RibbonLayer {
  const totalQuads = UNITS_PER_MESH * SEGS_PER_UNIT;
  const totalVerts = totalQuads * 4;
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const colors = new Float32Array(totalVerts * 4);
  const indices = new Uint32Array(totalQuads * 6);

  for (let q = 0; q < totalQuads; q++) {
    const v0 = q * 4;
    const i0 = q * 6;
    indices[i0] = v0;
    indices[i0 + 1] = v0 + 2;
    indices[i0 + 2] = v0 + 1;
    indices[i0 + 3] = v0 + 1;
    indices[i0 + 4] = v0 + 2;
    indices[i0 + 5] = v0 + 3;
    // Default normal +Y
    for (let k = 0; k < 4; k++) {
      normals[(v0 + k) * 3 + 1] = 1;
    }
  }

  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3);
  const normAttr = new THREE.BufferAttribute(normals, 3);
  const uvAttr = new THREE.BufferAttribute(uvs, 2);
  const colAttr = new THREE.BufferAttribute(colors, 4);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  normAttr.setUsage(THREE.DynamicDrawUsage);
  uvAttr.setUsage(THREE.DynamicDrawUsage);
  colAttr.setUsage(THREE.DynamicDrawUsage);

  geo.setAttribute('position', posAttr);
  geo.setAttribute('normal', normAttr);
  geo.setAttribute('uv', uvAttr);
  geo.setAttribute('color', colAttr);
  geo.setIndex(new THREE.BufferAttribute(indices, 1));

  const tex = createContinuousTrackTextures(kind);
  const mat = new THREE.MeshStandardMaterial({
    map: tex.map,
    bumpMap: tex.bumpMap,
    bumpScale: kind === 'wheel' ? 0.22 : 0.18,
    vertexColors: true,
    transparent: true,
    opacity: 0.92,
    roughness: 0.88,
    metalness: 0.0,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -3,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;

  return {
    mesh,
    posAttr,
    normAttr,
    uvAttr,
    colAttr,
    cursors: new Int32Array(UNITS_PER_MESH),
    segCounts: new Int32Array(UNITS_PER_MESH),
    hasPrev: new Uint8Array(UNITS_PER_MESH),
    prevLX: new Float32Array(UNITS_PER_MESH),
    prevLY: new Float32Array(UNITS_PER_MESH),
    prevLZ: new Float32Array(UNITS_PER_MESH),
    prevRX: new Float32Array(UNITS_PER_MESH),
    prevRY: new Float32Array(UNITS_PER_MESH),
    prevRZ: new Float32Array(UNITS_PER_MESH),
    prevCX: new Float32Array(UNITS_PER_MESH),
    prevCZ: new Float32Array(UNITS_PER_MESH),
    prevNX: new Float32Array(UNITS_PER_MESH),
    prevNY: new Float32Array(UNITS_PER_MESH),
    prevNZ: new Float32Array(UNITS_PER_MESH),
    prevV: new Float32Array(UNITS_PER_MESH),
    prevR: new Float32Array(UNITS_PER_MESH),
    prevG: new Float32Array(UNITS_PER_MESH),
    prevB: new Float32Array(UNITS_PER_MESH),
    prevA: new Float32Array(UNITS_PER_MESH),
  };
}

/**
 * Continuous 2-draw-call terrain-conforming sand & wet-mud track ribbon system:
 * - Separate realistic alternating chevron tire ruts (4 giant wheels) and dual-grouser tracks (4 bogies)
 * - Independently clamps LEFT and RIGHT ribbon edges to collisionHeightAt() (zero floating corners!)
 * - Fades cleanly over bare steep basalt stone, darkens into glossy wet mud through puddles & Tidal Reef!
 */
export class TireTrackSystem {
  readonly mesh = new THREE.Group();
  private readonly wheelLayer: RibbonLayer;
  private readonly bogieLayer: RibbonLayer;
  private readonly nArr: [number, number, number] = [0, 1, 0];

  constructor() {
    this.wheelLayer = createRibbonLayer('wheel');
    this.bogieLayer = createRibbonLayer('bogie');
    this.mesh.add(this.wheelLayer.mesh, this.bogieLayer.mesh);
  }

  reset(): void {
    for (const layer of [this.wheelLayer, this.bogieLayer]) {
      layer.cursors.fill(0);
      layer.segCounts.fill(0);
      layer.hasPrev.fill(0);
      (layer.posAttr.array as Float32Array).fill(0);
      (layer.colAttr.array as Float32Array).fill(0);
      layer.posAttr.needsUpdate = true;
      layer.colAttr.needsUpdate = true;
    }
  }

  update(state: CrawlerState): void {
    if (Math.abs(state.forwardSpeed) < 0.20) return;

    let wheelSlot = 0;
    let bogieSlot = 0;
    let wheelDirty = false;
    let bogieDirty = false;

    for (let i = 0; i < state.units.length; i++) {
      const u = state.units[i]!;
      const isWheel = u.spec.kind === 'wheel';
      const layer = isWheel ? this.wheelLayer : this.bogieLayer;
      const slot = isWheel ? wheelSlot++ : bogieSlot++;

      if (!u.grounded) {
        layer.hasPrev[slot] = 0;
        continue;
      }

      const cx = u.contactX;
      const cy = u.contactY;
      const cz = u.contactZ;

      // Skip deep submerged Tidal Reef water (leaves wet shore marks cleanly along waterline!)
      if (cy < WORLD_BOUNDS.waterY - 0.14 && cz < -112 && cz > -174) {
        layer.hasPrev[slot] = 0;
        continue;
      }

      terrainNormalAt(cx, cz, this.nArr);
      const nx = this.nArr[0], ny = this.nArr[1], nz = this.nArr[2];
      const slope = 1 - clamp(ny, 0, 1);

      // Compute perpendicular lateral vector in XZ plane aligned with tire/bogie heading
      const yaw = state.yaw + u.steerAngle;
      const fx = Math.sin(yaw);
      const fz = Math.cos(yaw);
      const rx = fz;
      const rz = -fx;

      const halfW = isWheel ? 0.68 : 0.49;
      const lx = cx - rx * halfW;
      const lz = cz - rz * halfW;
      const rpx = cx + rx * halfW;
      const rpz = cz + rz * halfW;

      // Clamp LEFT and RIGHT ribbon edges independently onto exact terrain + boulders (ZERO crest poke-through!)
      const midY = collisionHeightAt(cx, cz) + 0.036;
      const ly = Math.max(collisionHeightAt(lx, lz) + 0.036, midY - 0.035);
      const ry = Math.max(collisionHeightAt(rpx, rpz) + 0.036, midY - 0.035);

      // Surface material response: fade out on hard steep basalt rock, darken in wet puddles & Tidal Reef!
      const sandSoftness = smoothstep(0.24, 0.04, slope);
      const wetness = sampleSurfaceWetness(cx, cy, cz, ny);
      const alpha = clamp(sandSoftness * (0.68 + wetness * 0.30), 0, 0.96);
      const tr = 1.0 - wetness * 0.46;
      const tg = 0.96 - wetness * 0.48;
      const tb = 0.90 - wetness * 0.50;

      if (!layer.hasPrev[slot]) {
        layer.prevLX[slot] = lx;
        layer.prevLY[slot] = ly;
        layer.prevLZ[slot] = lz;
        layer.prevRX[slot] = rpx;
        layer.prevRY[slot] = ry;
        layer.prevRZ[slot] = rpz;
        layer.prevCX[slot] = cx;
        layer.prevCZ[slot] = cz;
        layer.prevNX[slot] = nx;
        layer.prevNY[slot] = ny;
        layer.prevNZ[slot] = nz;
        layer.prevV[slot] = 0;
        layer.prevR[slot] = tr;
        layer.prevG[slot] = tg;
        layer.prevB[slot] = tb;
        layer.prevA[slot] = 0; // Soft touchdown feather!
        layer.hasPrev[slot] = 1;
        continue;
      }

      const dist = Math.hypot(cx - layer.prevCX[slot]!, cz - layer.prevCZ[slot]!);
      if (dist < SEG_STEP) continue;
      if (dist > 5.0) {
        layer.hasPrev[slot] = 0;
        continue;
      }

      const tileLen = isWheel ? 1.85 : 1.38;
      const v0 = layer.prevV[slot]!;
      const v1 = v0 + dist / tileLen;

      const qIdx = slot * SEGS_PER_UNIT + layer.cursors[slot]!;
      const baseV = qIdx * 4;
      const pArr = layer.posAttr.array as Float32Array;
      const nArr = layer.normAttr.array as Float32Array;
      const uArr = layer.uvAttr.array as Float32Array;
      const cArr = layer.colAttr.array as Float32Array;

      // Vert 0: prevLeft, Vert 1: prevRight, Vert 2: currLeft, Vert 3: currRight
      const pLX = layer.prevLX[slot]!, pLY = layer.prevLY[slot]!, pLZ = layer.prevLZ[slot]!;
      const pRX = layer.prevRX[slot]!, pRY = layer.prevRY[slot]!, pRZ = layer.prevRZ[slot]!;
      const pNX = layer.prevNX[slot]!, pNY = layer.prevNY[slot]!, pNZ = layer.prevNZ[slot]!;
      const pR = layer.prevR[slot]!, pG = layer.prevG[slot]!, pB = layer.prevB[slot]!, pA = layer.prevA[slot]!;

      pArr[baseV * 3] = pLX; pArr[baseV * 3 + 1] = pLY; pArr[baseV * 3 + 2] = pLZ;
      pArr[(baseV + 1) * 3] = pRX; pArr[(baseV + 1) * 3 + 1] = pRY; pArr[(baseV + 1) * 3 + 2] = pRZ;
      pArr[(baseV + 2) * 3] = lx; pArr[(baseV + 2) * 3 + 1] = ly; pArr[(baseV + 2) * 3 + 2] = lz;
      pArr[(baseV + 3) * 3] = rpx; pArr[(baseV + 3) * 3 + 1] = ry; pArr[(baseV + 3) * 3 + 2] = rpz;

      nArr[baseV * 3] = pNX; nArr[baseV * 3 + 1] = pNY; nArr[baseV * 3 + 2] = pNZ;
      nArr[(baseV + 1) * 3] = pNX; nArr[(baseV + 1) * 3 + 1] = pNY; nArr[(baseV + 1) * 3 + 2] = pNZ;
      nArr[(baseV + 2) * 3] = nx; nArr[(baseV + 2) * 3 + 1] = ny; nArr[(baseV + 2) * 3 + 2] = nz;
      nArr[(baseV + 3) * 3] = nx; nArr[(baseV + 3) * 3 + 1] = ny; nArr[(baseV + 3) * 3 + 2] = nz;

      uArr[baseV * 2] = 0; uArr[baseV * 2 + 1] = v0;
      uArr[(baseV + 1) * 2] = 1; uArr[(baseV + 1) * 2 + 1] = v0;
      uArr[(baseV + 2) * 2] = 0; uArr[(baseV + 2) * 2 + 1] = v1;
      uArr[(baseV + 3) * 2] = 1; uArr[(baseV + 3) * 2 + 1] = v1;

      cArr[baseV * 4] = pR; cArr[baseV * 4 + 1] = pG; cArr[baseV * 4 + 2] = pB; cArr[baseV * 4 + 3] = pA;
      cArr[(baseV + 1) * 4] = pR; cArr[(baseV + 1) * 4 + 1] = pG; cArr[(baseV + 1) * 4 + 2] = pB; cArr[(baseV + 1) * 4 + 3] = pA;
      cArr[(baseV + 2) * 4] = tr; cArr[(baseV + 2) * 4 + 1] = tg; cArr[(baseV + 2) * 4 + 2] = tb; cArr[(baseV + 2) * 4 + 3] = alpha;
      cArr[(baseV + 3) * 4] = tr; cArr[(baseV + 3) * 4 + 1] = tg; cArr[(baseV + 3) * 4 + 2] = tb; cArr[(baseV + 3) * 4 + 3] = alpha;

      // Softly fade the oldest 8 segments in the ring buffer so tracks vanish gently behind the horizon!
      layer.cursors[slot] = (layer.cursors[slot]! + 1) % SEGS_PER_UNIT;
      layer.segCounts[slot] = Math.min(SEGS_PER_UNIT, layer.segCounts[slot]! + 1);
      if (layer.segCounts[slot]! >= SEGS_PER_UNIT) {
        for (let fade = 0; fade < 8; fade++) {
          const oldQ = slot * SEGS_PER_UNIT + ((layer.cursors[slot]! + fade) % SEGS_PER_UNIT);
          const ov = oldQ * 4;
          const mult = fade / 8;
          cArr[ov * 4 + 3]! *= mult;
          cArr[(ov + 1) * 4 + 3]! *= mult;
          cArr[(ov + 2) * 4 + 3]! *= (fade + 1) / 8;
          cArr[(ov + 3) * 4 + 3]! *= (fade + 1) / 8;
        }
      }

      layer.prevLX[slot] = lx; layer.prevLY[slot] = ly; layer.prevLZ[slot] = lz;
      layer.prevRX[slot] = rpx; layer.prevRY[slot] = ry; layer.prevRZ[slot] = rpz;
      layer.prevCX[slot] = cx; layer.prevCZ[slot] = cz;
      layer.prevNX[slot] = nx; layer.prevNY[slot] = ny; layer.prevNZ[slot] = nz;
      layer.prevV[slot] = v1;
      layer.prevR[slot] = tr; layer.prevG[slot] = tg; layer.prevB[slot] = tb; layer.prevA[slot] = alpha;

      if (isWheel) wheelDirty = true;
      else bogieDirty = true;
    }

    if (wheelDirty) {
      this.wheelLayer.posAttr.needsUpdate = true;
      this.wheelLayer.normAttr.needsUpdate = true;
      this.wheelLayer.uvAttr.needsUpdate = true;
      this.wheelLayer.colAttr.needsUpdate = true;
    }
    if (bogieDirty) {
      this.bogieLayer.posAttr.needsUpdate = true;
      this.bogieLayer.normAttr.needsUpdate = true;
      this.bogieLayer.uvAttr.needsUpdate = true;
      this.bogieLayer.colAttr.needsUpdate = true;
    }
  }
}
