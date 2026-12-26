import type { CrawlerState } from '../sim/crawlerSim.ts';
import { geology, loadGeology, terrainGeometry, terrainStrips } from './geology.ts';
import {photoShader} from '../render/sky.ts';
import {BoreField} from './coreCut.ts';
import {buildSculptedBasaltRockGeo} from './basalt.ts';
import { ReefWake } from '../fx/reefWake.ts';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CalderaBounceSidecar } from '../gi/calderaBounce.ts';
import { fbm2, hash2 } from '../sim/math.ts';
import {
  getWorldBoulders,
  spineX,
  terrainHeightAt,
  WORLD_ARCH,
  WORLD_BOUNDS,
} from '../sim/worldLayout.ts';
import { createConcreteTextures } from '../vehicle/pbrTextures.ts';

export interface EnvironmentObjects {
  readonly group: THREE.Group;
  loadGallery(url:string):Promise<void>;
  readonly bores: BoreField;
  readonly wake: ReefWake;
  readonly waterMaterial: THREE.ShaderMaterial;
  readonly radarDish: THREE.Object3D;
  readonly galleryLights: THREE.PointLight[];
  readonly setTerrainLight: (cobalt: THREE.Texture | null, steppe: THREE.Texture | null, weights: readonly number[]) => void;
  readonly setBakedLightmapEnabled: (on: boolean) => void;
  readonly update: (time: number, crawler: CrawlerState) => void;
}

/**
 * Loads the Blender 4.4 Cycles-baked Spillway Gallery GLB + 6-bounce path-traced lightmap,
 * builds high-contrast fractured volcanic terrain, instanced debris,
 * natural Basalt Arch, shimmering Tidal Reef, and Spire Outpost.
 */
export async function buildEnvironment(bounce: CalderaBounceSidecar, manager: THREE.LoadingManager): Promise<EnvironmentObjects> {
  const group = new THREE.Group();
  const concreteTex = createConcreteTextures();
  const gltfLoader = new GLTFLoader(manager);
  const texLoader = new THREE.TextureLoader(manager);

  // Two linear, tileable surface scans add metre-scale relief over the broad
  // landforms. Vite fingerprints them alongside the sky for nested releases.
  const [galleryGltf, rockTex4k, sandTex4k, terrainCyclesGi, layers] = await Promise.all([
    gltfLoader.loadAsync('./models/spillway_gallery.glb'),
    texLoader.loadAsync('./textures/terrain_rock_4k.webp'),
    texLoader.loadAsync('./textures/terrain_sand_4k.webp'),
    texLoader.loadAsync('./textures/terrain_cycles_gi.webp'),
    loadGeology(manager.resolveURL('./textures/geology.bin')),
  ]);

  for (const t of [rockTex4k, sandTex4k, layers]) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.NoColorSpace;
    t.anisotropy = 16;
    t.needsUpdate = true;
  }
  terrainCyclesGi.wrapS = THREE.ClampToEdgeWrapping;
  terrainCyclesGi.wrapT = THREE.ClampToEdgeWrapping;
  terrainCyclesGi.flipY = true; // Matches Blender UV v=0 (bottom) -> minZ, v=1 (top) -> maxZ 1:1!
  terrainCyclesGi.colorSpace = THREE.SRGBColorSpace; // Decode RGB before filtering. Alpha stores linear occlusion.
  terrainCyclesGi.anisotropy = 8;
  terrainCyclesGi.needsUpdate = true;

  const { uniforms: terrainUniforms, contactShade, terrain: terrainMat, wall: cliffMat, rock: chipMat } =
    geology(bounce, rockTex4k, sandTex4k, terrainCyclesGi, layers);

  for (const strip of terrainStrips(terrainGeometry())) {
    const mesh = new THREE.Mesh(strip, terrainMat);
    // Let the crawler and nearby boulders mask the expensive terrain pass.
    mesh.renderOrder = 1;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  // ------------------------------------------------------------------
  // 2) BLENDER 4.4 CYCLES 6-BOUNCE PATH-TRACED SPILLWAY GALLERY GLB!
  // ------------------------------------------------------------------

  // Blender exports UVLightMap on uv1 (channel 1) with glTF flipY=false!
  // Includes ALL concrete walls, coffered beams, gantry I-beams, skylight louvers, coolant pipes & rub-rails
  // baked in ONE 2048x2048 2-pass Metal Cycles 6-bounce GI + AO atlas (7 draws total instead of ~95)!
  // Keep USE_LIGHTMAP stable when the deferred gallery atlas arrives.
  const spillwayLightmap = new THREE.DataTexture(new Uint8Array([0,0,0,255]),1,1);
  spillwayLightmap.needsUpdate = true;
  spillwayLightmap.flipY = false;
  spillwayLightmap.colorSpace = THREE.SRGBColorSpace;
  spillwayLightmap.channel = 1;
  spillwayLightmap.anisotropy = 8;

  const galleryMaterials: THREE.MeshStandardMaterial[] = [];
  galleryGltf.scene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const wallHuggingTrim = mats.every(
      (mt) => mt instanceof THREE.MeshStandardMaterial && (mt.name.includes('Pipe') || mt.name.includes('Hazard')),
    );
    obj.castShadow = !wallHuggingTrim;
    obj.receiveShadow = true;
    for (const m of mats) {
      if (!(m instanceof THREE.MeshStandardMaterial)) continue;
      const isConcrete = !m.name.includes('Steel') && !m.name.includes('Pipe') && !m.name.includes('Hazard');
      if (isConcrete) {
        m.bumpMap = concreteTex.bumpMap;
        m.bumpScale = 0.14;
      }
      if (m.aoMap) {
        m.aoMap.channel = 1;
        m.aoMapIntensity = 0.96;
      }
      m.lightMap = spillwayLightmap;
      m.lightMapIntensity = 2.15;
      bounce.patch(m);
      galleryMaterials.push(m);
    }
  });
  group.add(galleryGltf.scene);

  // ------------------------------------------------------------------
  // 3) BASALT ARCH, EMISSIVE GALLERY STRIPS & SPIRE OUTPOST (MERGED BY MATERIAL -> 4 DRAWS TOTAL!)
  // ------------------------------------------------------------------
  const matConcreteWall = new THREE.MeshStandardMaterial({
    color: 0xbcb6ad,
    map: concreteTex.map,
    roughnessMap: concreteTex.roughnessMap,
    bumpMap: concreteTex.bumpMap,
    bumpScale: 0.14,
    roughness: 0.88,
    metalness: 0.08,
  });
  const matSteelTrim = new THREE.MeshStandardMaterial({
    color: 0x2d3236,
    roughness: 0.55,
    metalness: 0.65,
  });
  // Crisp balanced HDR emissive strips inside Spillway Gallery (rich bounce without blinding white glare!)
  const matWarmBeacon = new THREE.MeshStandardMaterial({
    color: 0xffb36b,
    emissive: new THREE.Color(0xff6b1c),
    emissiveIntensity: 4.8,
    roughness: 0.14,
  });
  const matCyanBeacon = new THREE.MeshStandardMaterial({
    color: 0x76f6ff,
    emissive: new THREE.Color(0x1ed9ea),
    emissiveIntensity: 4.2,
    roughness: 0.14,
  });

  for (const m of [matConcreteWall, matSteelTrim]) {
    bounce.patch(m);
  }

  const archGeos: THREE.BufferGeometry[] = [];
  const concreteGeos: THREE.BufferGeometry[] = [];
  const warmBeaconGeos: THREE.BufferGeometry[] = [];
  const cyanBeaconGeos: THREE.BufferGeometry[] = [];

  for (const box of WORLD_ARCH.boxes) {
    // Spillway concrete walls, roof & pillars are baked inside our 2048x2048 Blender Cycles GLB!
    if (box.kind === 'tunnel-wall' || box.kind === 'tunnel-roof' || box.kind === 'tunnel-pillar') continue;

    const sx = box.maxX - box.minX;
    const sy = box.maxY - box.minY;
    const sz = box.maxZ - box.minZ;
    const cx = (box.minX + box.maxX) * 0.5;
    const cy = (box.minY + box.maxY) * 0.5;
    const cz = (box.minZ + box.maxZ) * 0.5;

    if (box.kind === 'arch') {
      const bGeo = new THREE.BoxGeometry(sx, sy, sz, 6, 4, 4);
      const bp = bGeo.attributes['position']!;
      for (let i = 0; i < bp.count; i++) {
        const vx = bp.getX(i), vy = bp.getY(i), vz = bp.getZ(i);
        const n = fbm2((cx + vx) * 0.14, (cz + vz) * 0.14 + vy * 0.1, 3) - 0.5;
        bp.setXYZ(i, vx + n * 1.4, vy + n * 1.1, vz + n * 1.3);
      }
      bGeo.translate(cx, cy, cz);
      bGeo.computeVertexNormals();
      archGeos.push(bGeo);
    } else if (box.kind === 'beacon-frame') {
      const bGeo = new THREE.BoxGeometry(sx, sy, sz);
      bGeo.translate(cx, cy, cz);
      if (box.emissive && box.emissive[0] > box.emissive[2]) warmBeaconGeos.push(bGeo);
      else cyanBeaconGeos.push(bGeo);
    } else {
      const bGeo = new THREE.BoxGeometry(sx, sy, sz);
      bGeo.translate(cx, cy, cz);
      concreteGeos.push(bGeo);
    }
  }

  const addMergedStatic = (geos: THREE.BufferGeometry[], mat: THREE.Material, castShadow: boolean) => {
    if (geos.length === 0) return;
    const merged = mergeGeometries(geos, false);
    for (const g of geos) g.dispose();
    if (!merged) return;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    group.add(mesh);
  };
  addMergedStatic(archGeos, cliffMat, true);
  addMergedStatic(concreteGeos, matConcreteWall, true);
  addMergedStatic(warmBeaconGeos, matWarmBeacon, false);
  addMergedStatic(cyanBeaconGeos, matCyanBeacon, false);

  // Zero dynamic PointLights inside Spillway Gallery: our 2-pass 2048x2048 Blender Cycles 6B area-light bake
  // + @marginsystems/bounce-light volumetric sidecar deliver richer, softer GI with zero white wet-floor
  // hotspot glare AND eliminate 8 per-pixel dynamic point lights from every fragment shader in the scene!
  const galleryLights: THREE.PointLight[] = [];

  // Outpost rotating radar dish & mast
  const outX = spineX(-196);
  const outY = terrainHeightAt(outX, -196);
  const radarDish = new THREE.Group();
  radarDish.position.set(outX, outY + 18.8, -199.5);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.42, 2.2, 8), matSteelTrim);
  radarDish.add(mast);
  const dishBar = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.85, 0.28), matSteelTrim);
  dishBar.position.y = 1.25;
  radarDish.add(dishBar);
  const dishTip = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.48, 0.48), matWarmBeacon);
  dishTip.position.set(3.4, 1.25, 0);
  radarDish.add(dishTip);
  group.add(radarDish);

  // ------------------------------------------------------------------
  // 4) SCULPTED HIGH-DETAIL STRATIFIED BASALT CLIFF MESAS (ZERO Giant Low-Poly Triangles!)
  //    Multi-tiered smooth-indexed 22-seg x 16-ring basalt buttes + flared talus aprons + 4K triplanar strata!
  // ------------------------------------------------------------------
  const buildLayeredMesaGeo = (): THREE.BufferGeometry => {
    const geoms: THREE.BufferGeometry[] = [];
    // Compose 5 interlocking flared-base flat-topped stratified basalt cliff buttresses (high segment count -> zero huge triangles!)
    const tiers: readonly [number, number, number, number, number, number][] = [
      // (ox, oz, radTop, radBot, height, segs)
      [ 0.00,  0.00, 0.44, 1.06, 1.00, 24],
      [-0.44,  0.22, 0.34, 0.84, 0.78, 20],
      [ 0.46,  0.18, 0.32, 0.80, 0.74, 20],
      [-0.22, -0.42, 0.36, 0.86, 0.84, 20],
      [ 0.36, -0.34, 0.30, 0.76, 0.66, 18],
    ];
    for (let t = 0; t < tiers.length; t++) {
      const [ox, oz, rt, rb, h, segs] = tiers[t]!;
      const col = new THREE.CylinderGeometry(rt, rb, h, segs, 14, false);
      const posA = col.attributes['position']!;
      for (let i = 0; i < posA.count; i++) {
        let vx = posA.getX(i);
        let vy = posA.getY(i);
        let vz = posA.getZ(i);
        const yNorm = Math.max(0, Math.min(1, (vy + h * 0.5) / h));
        const ang = Math.atan2(vz, vx);
        // Subtle geological horizontal rock strata benches + gentle columnar vertical fluting (NO overhanging spikes!)
        const strataBench = Math.sin(yNorm * Math.PI * 7.0 + t * 1.4) * 0.042;
        const flute = Math.cos(ang * 7.0 + t * 2.1) * 0.055 + Math.sin(ang * 11.0 - t * 1.7) * 0.032;
        const organic = (fbm2(Math.cos(ang) * 1.6 + t * 3.1, yNorm * 2.8 + Math.sin(ang) * 1.6, 2) - 0.5) * 0.14;
        // Flared talus skirt widening smoothly at the foot so cliffs grow organically out of canyon terrain
        const talusFlare = (1.0 - yNorm) * (1.0 - yNorm) * 0.24;
        const rScale = 1.0 + strataBench + flute + organic + talusFlare;
        vx = vx * rScale + ox;
        vz = vz * rScale + oz;
        if (yNorm > 0.96) {
          vy += (fbm2(vx * 2.2 + t, vz * 2.2 - t, 2) - 0.5) * 0.045;
        }
        posA.setXYZ(i, vx, vy + h * 0.5 - 0.30, vz);
      }
      // Keep smooth indexed normals on fine 24x14 mesh (4K triplanar normal map adds razor-sharp basalt cleavage!)
      col.computeVertexNormals();
      geoms.push(col);
    }
    // Retain each tier's shared vertices, normals and exact surface.
    const merged = mergeGeometries(geoms);
    for (const g of geoms) g.dispose();
    return merged;
  };

  const cliffBaseGeo = buildLayeredMesaGeo();
  const dummy = new THREE.Object3D();
  // Keep the banks separate. A sphere spanning both banks always overlaps
  // the road even when neither wall is in frame.
  const cliffBuckets = new Map<number, THREE.Matrix4[]>();
  const pushCliff = () => {
    const {x, z} = dummy.position;
    const band = 2 * Math.floor((z - WORLD_BOUNDS.minZ) / 110) + Number(x >= 0);
    const items = cliffBuckets.get(band) ?? [];
    items.push(dummy.matrix.clone());
    cliffBuckets.set(band, items);
  };

  for (let iz = -215; iz <= 635; iz += 26) {
    const sx = spineX(iz);
    for (const side of [-1, 1] as const) {
      if (hash2(iz * 5 + side * 37, 81) < 0.28) continue;
      for (let tier = 0; tier < 2; tier++) {
        const h1 = hash2(iz * 3 + side * 71, tier * 19 + 5);
        const h2 = hash2(iz * 7 - side * 43, tier * 31 + 11);
        const offset = (tier === 0 ? 64 : 102) + h1 * 24;
        const cx = sx + side * offset;
        const cz = iz + (h2 - 0.5) * 14;
        const gy = terrainHeightAt(cx, cz);
        const sxScale = 16 + h1 * 14 + tier * 12;
        const syScale = 18 + h2 * 22 + tier * 14;
        const szScale = 16 + hash2(iz + 9, tier * 41) * 14;
        dummy.position.set(cx, gy - 10.5, cz);
        dummy.rotation.set(0, h2 * Math.PI * 2, 0);
        dummy.scale.set(sxScale, syScale, szScale);
        dummy.updateMatrix();
        pushCliff();
      }
    }
  }
  for (let ix = -115; ix <= 115; ix += 26) {
    const h = hash2(ix * 5, 991);
    const cz = -236 - h * 26;
    const sxS = 22 + h * 12, syS = 26 + h * 20, szS = 18 + h * 10;
    dummy.position.set(ix, -2.5, cz);
    dummy.rotation.set(0, h * Math.PI, 0);
    dummy.scale.set(sxS, syS, szS);
    dummy.updateMatrix();
    pushCliff();
  }

  for (const bucket of cliffBuckets.values()) {
    const im = new THREE.InstancedMesh(cliffBaseGeo, cliffMat, bucket.length);
    bucket.forEach((mat, i) => im.setMatrixAt(i, mat));
    im.computeBoundingBox();
    im.boundingSphere = im.boundingBox!.getBoundingSphere(new THREE.Sphere());
    im.castShadow = false;
    im.receiveShadow = true;
    im.renderOrder = 2;
    group.add(im);
  }

  // Smooth Distant Horizon Mesa Rim hugging outer valley boundary cleanly (ZERO exposed terrain edge cut-off!)
  const rimSegs = 128;
  const rimGeo = new THREE.CylinderGeometry(235, 255, 86, rimSegs, 6, true);
  const rp = rimGeo.attributes['position']!;
  for (let i = 0; i < rp.count; i++) {
    const vx = rp.getX(i);
    const vy = rp.getY(i);
    const vz = rp.getZ(i);
    const ang = Math.atan2(vz, vx);
    if (vy > 0) {
      const mesa =
        Math.sin(ang * 4.0 + 0.5) * 14 +
        Math.cos(ang * 9.0 - 1.1) * 8 +
        Math.sin(ang * 17.0 + 2.3) * 4;
      // Gently terrace peaks into broad flat mesa silhouettes
      const terraced = Math.round(mesa / 5.5) * 4.8 + (mesa % 5.5) * 0.35;
      rp.setY(i, vy * 0.42 + terraced + 10);
    } else {
      rp.setY(i, -26);
    }
  }
  rimGeo.computeVertexNormals();
  const rimMat = new THREE.MeshStandardMaterial({
    color: 0x3f3c3a,
    roughness: 0.96,
    metalness: 0.0,
    side: THREE.BackSide,
  });
  const rimMesh = new THREE.Mesh(rimGeo, rimMat);
  rimMesh.renderOrder = 3;
  rimMesh.scale.z = 2.1;
  rimMesh.position.set(0, 12, 220);
  group.add(rimMesh);

  // ------------------------------------------------------------------
  // Drillable rock and talus use the same local projection as the canyon.
  const bores = new BoreField();
  group.add(bores.root);
  const chipGeo = buildSculptedBasaltRockGeo();

  // Cull by the entire playable range, without clamping outliers into the last band.
  // Large rocks cast moving shadows. Small cobbles retain the baked AO.
  const worldBoulders = getWorldBoulders();
  const { minZ: zMinB, maxZ: zMaxB } = WORLD_BOUNDS;
  const zSpanB = zMaxB - zMinB;
  const Z_CHUNKS = Math.ceil(zSpanB / 55);
  type RockBucket = { indices: number[] };
  const heroBuckets: RockBucket[] = Array.from({ length: Z_CHUNKS }, () => ({ indices: [] }));
  const cobbleBuckets: RockBucket[] = Array.from({ length: Z_CHUNKS }, () => ({ indices: [] }));

  for (let i = 0; i < worldBoulders.length; i++) {
    const b = worldBoulders[i]!;
    const bi = Math.max(0, Math.min(Z_CHUNKS - 1, Math.floor(((b.z - zMinB) / zSpanB) * Z_CHUNKS)));
    const isHero = Math.max(b.sx, b.sy, b.sz) >= 1.15;
    (isHero ? heroBuckets[bi]! : cobbleBuckets[bi]!).indices.push(i);
  }

  const cColor = new THREE.Color();
  const buildRockChunk = (indices: number[], castShadow: boolean): void => {
    if (indices.length === 0) return;
    const im = new THREE.InstancedMesh(chipGeo, chipMat, indices.length);
    for (let k = 0; k < indices.length; k++) {
      bores.register(indices[k]!, im, k);
      const b = worldBoulders[indices[k]!]!;
      dummy.position.set(b.x, b.y, b.z);
      dummy.rotation.set(b.rotX, b.rotY, b.rotZ);
      dummy.scale.set(b.sx, b.sy, b.sz);
      dummy.updateMatrix();
      im.setMatrixAt(k, dummy.matrix);
      const vShade = b.shade;
      cColor.setRGB(vShade + b.warm * 0.6, vShade + b.warm * 0.3, vShade);
      im.setColorAt(k, cColor);
    }
    im.computeBoundingBox();
    im.boundingSphere = im.boundingBox!.getBoundingSphere(new THREE.Sphere());
    im.castShadow = castShadow;
    im.receiveShadow = true;
    group.add(im);
  };
  for (let c = 0; c < Z_CHUNKS; c++) {
    buildRockChunk(heroBuckets[c]!.indices, true);
    buildRockChunk(cobbleBuckets[c]!.indices, false);
  }

  // ------------------------------------------------------------------
  // 7) SHIMMERING TURQUOISE TIDAL REEF WATER BASIN WITH SHORELINE FOAM
  // ------------------------------------------------------------------
  const waterGeo = new THREE.PlaneGeometry(92, 68, 184, 136);
  waterGeo.rotateX(-Math.PI * 0.5);
  const waterCenterX = spineX(-142);
  const wPos = waterGeo.attributes['position']!;
  const wDepth = new Float32Array(wPos.count);
  for (let i = 0; i < wPos.count; i++) {
    const wx = wPos.getX(i) + waterCenterX;
    const wz = wPos.getZ(i) - 142;
    wDepth[i] = WORLD_BOUNDS.waterY - terrainHeightAt(wx, wz);
  }
  waterGeo.setAttribute('aDepth', new THREE.BufferAttribute(wDepth, 1));

  const waterMaterial = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.46, 0.56, -0.69) },
    },
    vertexShader: `
      attribute vec2 aSlope;
      attribute vec2 aWake;
      attribute float aDepth;
      uniform float uTime;
      varying vec3 vWorldPos;
      varying vec2 vUv;
      varying vec2 vSlope;
      varying float vFoam;
      varying float vDepth;
      void main() {
        vUv = uv;
        vFoam = aWake.y;
        vec3 p = position;
        vec2 a = vec2(.46,.62), b = vec2(.89,-.52), c = vec2(1.48,1.25);
        vec3 phase = vec3(dot(p.xz,a), dot(p.xz,b), dot(p.xz,c)) + uTime*vec3(1.86,-2.17,3.1);
        float shore = smoothstep(-.04,.64,aDepth);
        vec3 wave = vec3(.12,.074,.038)*shore;
        vec3 slope = cos(phase)*wave;
        vSlope = aSlope - a*slope.x - b*slope.y - c*slope.z;
        p.y += aWake.x + dot(sin(phase),wave);
        vDepth = aDepth+p.y;
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uSunDir;
      ${photoShader}
      uniform bool mirrorActive;
      uniform mat4 mirrorVP;
      uniform vec3 mirrorOffset;
      uniform sampler2D mirrorImage;
      varying vec3 vWorldPos;
      varying vec2 vUv;
      varying vec2 vSlope;
      varying float vFoam;
      varying float vDepth;

      float causticPattern(vec2 p, float t) {
        vec2 a = p * 0.48 + vec2(t * 0.35, -t * 0.22);
        vec2 b = p * 0.64 + vec2(-t * 0.28, t * 0.31);
        float c1 = sin(a.x * 3.1 + sin(a.y * 2.7)) * cos(a.y * 2.9 + cos(a.x * 2.3));
        float c2 = sin(b.x * 3.7 - cos(b.y * 3.1)) * cos(b.y * 2.4 + sin(b.x * 2.9));
        return pow(clamp(0.5 + 0.5 * (c1 * c2), 0.0, 1.0), 3.0);
      }

      void main() {
        vec2 p = vWorldPos.xz;
        float caust = causticPattern(p, uTime);
        vec3 surface = normalize(vec3(vSlope.x,1.,vSlope.y));
        vec3 n = normalize(vec3(
          sin(p.x * 0.8 + uTime * 2.2) * 0.08 + cos(p.y * 1.1 - uTime * 1.7) * 0.05,
          1.0,
          cos(p.y * 0.9 + uTime * 1.8) * 0.08
        ));
        n = normalize(n + surface * 1.6);
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float fres = pow(max(1.0 - max(dot(viewDir, n), 0.0), 0.0), 3.2);
        vec3 halfVec = normalize(uSunDir + viewDir);
        float spec = pow(max(dot(n, halfVec), 0.0), 84.0) * 3.8;

        // Animated shoreline & shallow rock foam bands
        float shoreBand = (1.-smoothstep(0.02, 0.52, vDepth)) * smoothstep(-0.22, 0.02, vDepth);
        float rippleWave = 0.5 + 0.5 * sin(vDepth * 26.0 - uTime * 3.4 + sin(p.x * 1.3 + p.y * 1.1) * 1.8);
        float foam = shoreBand * (0.35 + 0.65 * smoothstep(0.55, 0.92, rippleWave + caust * 0.4));

        float froth = causticPattern(p*3.8,uTime*1.65);
        foam = max(foam,smoothstep(.06,.69,vFoam*(.66+froth*2.4)));
        vec3 shallowTurq = vec3(0.10, 0.50, 0.54);
        vec3 deepTeal = vec3(0.04, 0.20, 0.27);
        vec3 col = mix(deepTeal, shallowTurq, clamp(0.68 - vDepth * 0.22 + caust * 0.35, 0.0, 1.0));
        col += vec3(0.28, 0.92, 0.96) * caust * 0.55;
        col = mix(col, samplePhoto(reflect(-viewDir,n)) * 0.95, fres * 0.65);
        if(mirrorActive){
          // Displace in world space so waves stay attached through camera orbits.
          vec2 warp=n.xz*(1.2+min(vFoam,1.)*(1.+froth));
          vec4 clip=mirrorVP*vec4(vWorldPos+mirrorOffset+vec3(warp.x,0.,warp.y),1.);
          if(clip.w>0.){
            vec2 uv=.5+.5*clip.xy/clip.w;
            vec2 edgeFade=smoothstep(vec2(0.),vec2(.025),min(uv,1.-uv));
            vec4 pod=texture2D(mirrorImage,uv);
            // Coverage is premultiplied at MSAA edges.
            col+=(pod.rgb*.87-col*pod.a)*(.47+.48*fres)*edgeFade.x*edgeFade.y;
          }
        }
        col = mix(col, vec3(0.88, 0.96, 0.98), clamp(foam * 0.78, 0.0, 0.85));
        col += vec3(1.0, 0.92, 0.78) * spec;

        float edge = smoothstep(0.0, 0.14, vUv.x) * (1.-smoothstep(.86, 1., vUv.x))
                   * smoothstep(0.0, 0.14, vUv.y) * (1.-smoothstep(.86, 1., vUv.y));
        float alpha = edge * clamp(0.68 + foam * 0.26 + fres * 0.15, 0.0, 0.92);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  const waterMesh = new THREE.Mesh(waterGeo, waterMaterial);
  waterMesh.position.set(waterCenterX, WORLD_BOUNDS.waterY, -142);
  waterMesh.renderOrder = 2;
  group.add(waterMesh);

  return {
    group,
    bores,
    wake: new ReefWake(waterMesh),
    waterMaterial,
    radarDish,
    galleryLights,
    async loadGallery(url) {
      const atlas = await new THREE.TextureLoader().loadAsync(url);
      atlas.flipY = false;
      atlas.channel = 1;
      atlas.anisotropy = 8;
      atlas.colorSpace = THREE.SRGBColorSpace;
      for (const material of galleryMaterials) material.lightMap = atlas;
      spillwayLightmap.dispose();
    },
    setTerrainLight(cobalt, steppe, weights) {
      terrainUniforms.uAlternateLight.value = cobalt ?? terrainCyclesGi;
      terrainUniforms.uSteppeLight.value = steppe ?? terrainCyclesGi;
      terrainUniforms.uLightWeights.value.fromArray(weights);
    },
    setBakedLightmapEnabled(on: boolean) {
      terrainUniforms.uCyclesGiEnabled.value = on ? 1.0 : 0.0;
      for (const m of galleryMaterials) {
        m.lightMapIntensity = on ? 2.15 : 0.0;
      }
    },
    update(time: number, crawler: CrawlerState) {
      contactShade.update(crawler);
      terrainUniforms.uTime.value = time;
      waterMaterial.uniforms['uTime']!.value = time;
      radarDish.rotation.y = time * 0.65;
    },
  };
}
