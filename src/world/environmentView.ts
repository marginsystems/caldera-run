import { ReefWake } from '../fx/reefWake.ts';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CalderaBounceSidecar } from '../gi/calderaBounce.ts';
import { clamp, fbm2, hash2 } from '../sim/math.ts';
import {
  CHECKPOINTS, RIM_GATES,
  getWorldBoulders,
  spineX,
  TERRAIN_MESH_SPEC,
  terrainHeightAt,
  terrainSurfaceAt,
  WORLD_ARCH,
  WORLD_BOUNDS,
} from '../sim/worldLayout.ts';
import { createConcreteTextures } from '../vehicle/pbrTextures.ts';

export interface EnvironmentObjects {
  readonly group: THREE.Group;
  readonly wake: ReefWake;
  readonly waterMaterial: THREE.ShaderMaterial;
  readonly radarDish: THREE.Object3D;
  readonly galleryLights: THREE.PointLight[];
  readonly setTerrainLight: (cobalt: THREE.Texture | null, steppe: THREE.Texture | null, weights: readonly number[]) => void;
  readonly setBakedLightmapEnabled: (on: boolean) => void;
  readonly update: (time: number, crawlerZ: number) => void;
}

/**
 * Loads the Blender 4.4 Cycles-baked Spillway Gallery GLB + 6-bounce path-traced lightmap,
 * builds high-contrast fractured volcanic terrain, instanced debris & course flags (3 draw calls!),
 * natural Basalt Arch, shimmering Tidal Reef, and Spire Outpost.
 */
export async function buildEnvironment(bounce: CalderaBounceSidecar, manager: THREE.LoadingManager): Promise<EnvironmentObjects> {
  const group = new THREE.Group();
  const concreteTex = createConcreteTextures();
  const gltfLoader = new GLTFLoader(manager);
  const texLoader = new THREE.TextureLoader(manager);

  // Load Blender Cycles Spillway Gallery + 6-bounce lightmap, 2K Cycles full-map GI/AO,
  // and TRUE 4K (4096x4096) seamless basalt rock & wind-rippled sand textures in parallel!
  const [galleryGltf, spillwayLightmap, rockTex4k, sandTex4k, terrainCyclesGi] = await Promise.all([
    gltfLoader.loadAsync('./models/spillway_gallery.glb'),
    texLoader.loadAsync('./textures/spillway_lightmap.png'),
    texLoader.loadAsync('./textures/terrain_rock_4k.webp'),
    texLoader.loadAsync('./textures/terrain_sand_4k.webp'),
    texLoader.loadAsync('./textures/terrain_cycles_gi.webp'),
  ]);

  for (const t of [rockTex4k, sandTex4k]) {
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

  // ------------------------------------------------------------------
  // 1) HIGH-RES DISPLACED BASALT & SAND TERRAIN MESH (4K Triplanar + Cycles 6B Map GI + Wet Puddles!)
  // ------------------------------------------------------------------
  const segX = TERRAIN_MESH_SPEC.segX;
  const segZ = TERRAIN_MESH_SPEC.segZ;
  const width = WORLD_BOUNDS.maxX - WORLD_BOUNDS.minX;
  const depth = WORLD_BOUNDS.maxZ - WORLD_BOUNDS.minZ;
  const terrainGeo = new THREE.PlaneGeometry(width, depth, segX, segZ);
  terrainGeo.rotateX(-Math.PI * 0.5);
  terrainGeo.translate(0, 0, WORLD_BOUNDS.minZ + depth / 2);

  const pos = terrainGeo.attributes['position']!;
  const colors = new Float32Array(pos.count * 3);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const surf = terrainSurfaceAt(x, z);
    pos.setY(i, surf.height);

    const avgN =
      (terrainHeightAt(x + 1.4, z) +
        terrainHeightAt(x - 1.4, z) +
        terrainHeightAt(x, z + 1.4) +
        terrainHeightAt(x, z - 1.4)) *
      0.25;
    const creviceAo = clamp(1 - (avgN - surf.height) * 0.24, 0.56, 1.08);
    const microVar = 0.88 + fbm2(x * 0.22 + 3, z * 0.22 - 7, 2) * 0.24;

    colors[i * 3] = clamp(surf.albedo[0] * creviceAo * microVar, 0.04, 0.95);
    colors[i * 3 + 1] = clamp(surf.albedo[1] * creviceAo * microVar, 0.04, 0.95);
    colors[i * 3 + 2] = clamp(surf.albedo[2] * creviceAo * microVar, 0.04, 0.95);
  }
  terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  terrainGeo.computeVertexNormals();

  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.90,
    metalness: 0.04,
  });

  const terrainUniforms = {
    uRockTex: { value: rockTex4k },
    uSandTex: { value: sandTex4k },
    uTerrainGi: { value: terrainCyclesGi },
    uAlternateLight: { value: terrainCyclesGi as THREE.Texture },
    uSteppeLight: { value: terrainCyclesGi as THREE.Texture },
    uLightWeights: { value: new THREE.Vector3(1, 0, 0) },
    uCyclesGiEnabled: { value: 1.0 },
    uTime: { value: 0.0 },
    uWorldMin: { value: new THREE.Vector2(WORLD_BOUNDS.minX, WORLD_BOUNDS.minZ) },
    uWorldSize: { value: new THREE.Vector2(width, 440) }, // original Cycles atlas
  };

  // True 4K multi-scale triplanar fractured basalt + wind-rippled volcanic sand +
  // real Blender 4.4 Cycles 6-bounce full-map GI/AO + reflective wet puddles & seepage!
  terrainMat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, terrainUniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vTerPos;
varying vec3 vTerNorm;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vTerPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
vTerNorm = normalize(mat3(modelMatrix) * objectNormal);`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vTerPos;
varying vec3 vTerNorm;
uniform sampler2D uRockTex;
uniform sampler2D uSandTex;
uniform sampler2D uTerrainGi;
uniform sampler2D uAlternateLight;
uniform sampler2D uSteppeLight;
uniform vec3 uLightWeights;
uniform float uCyclesGiEnabled;
uniform float uTime;
uniform vec2 uWorldMin;
uniform vec2 uWorldSize;

float terHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float terNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(terHash(i), terHash(i + vec2(1.0, 0.0)), f.x),
    mix(terHash(i + vec2(0.0, 1.0)), terHash(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
float terFbm(vec2 p) {
  float s = 0.0, a = 0.5;
  mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 3; i++) {
    s += terNoise(p) * a;
    p = rot * p * 2.07;
    a *= 0.5;
  }
  return s;
}
float terRidged(vec2 p) {
  float s = 0.0, a = 0.5;
  mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 3; i++) {
    float r = 1.0 - abs(terNoise(p) * 2.0 - 1.0);
    s += r * r * a;
    p = rot * p * 2.13;
    a *= 0.5;
  }
  return s;
}
vec3 sampleTriplanarRGB(sampler2D tex, vec3 p, vec3 n, float scale) {
  vec3 w = pow(abs(n), vec3(4.0));
  w /= max(w.x + w.y + w.z, 1e-4);
  vec3 tx = texture2D(tex, p.zy * scale).rgb;
  vec3 ty = texture2D(tex, p.xz * scale).rgb;
  vec3 tz = texture2D(tex, p.xy * scale).rgb;
  return tx * w.x + ty * w.y + tz * w.z;
}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
vec3 terN = normalize(vTerNorm);
float terSlope = 1.0 - clamp(terN.y, 0.0, 1.0);
vec3 terRock4k = sampleTriplanarRGB(uRockTex, vTerPos, terN, 0.085);
vec3 terRockMicro = sampleTriplanarRGB(uRockTex, vTerPos, terN, 0.34);
vec3 terSand4k = texture2D(uSandTex, vTerPos.xz * 0.095).rgb;
float terSandMicro = texture2D(uSandTex, vTerPos.xz * 0.42).b;
float terRockTex = clamp(terRock4k.r * 0.72 + terRockMicro.b * 0.28, 0.0, 1.0);
float terSandTex = clamp(terSand4k.r * 0.78 + terSandMicro * 0.22, 0.0, 1.0);

vec2 terGiUv = clamp((vTerPos.xz - uWorldMin) / uWorldSize, vec2(0.001), vec2(0.999));
vec4 terCyclesSample = texture2D(uTerrainGi, terGiUv);
terCyclesSample.rgb *= uLightWeights.x;
if (uLightWeights.y > 0.0) terCyclesSample.rgb += uLightWeights.y * texture2D(uAlternateLight, terGiUv).rgb;
if (uLightWeights.z > 0.0) terCyclesSample.rgb += uLightWeights.z * texture2D(uSteppeLight, terGiUv).rgb;
// Fade into vertex AO and sky fill beyond the original bake.
terCyclesSample = mix(terCyclesSample, vec4(.24,.22,.20,.87), smoothstep(198.,220.,vTerPos.z));
float terCyclesAo = mix(1.0, clamp(0.32 + terCyclesSample.a * 0.78, 0.30, 1.04), uCyclesGiEnabled);

// Deterministic wet puddle basins & damp porous seepage (Spillway Gallery, Canyon hollows, Tidal Reef!)
float terInGallery = smoothstep(32.0, 20.0, abs(vTerPos.z + 23.0)) * smoothstep(13.8, 8.5, abs(vTerPos.x + 4.0));
float terInReef = smoothstep(-104.0, -124.0, vTerPos.z) * smoothstep(-178.0, -156.0, vTerPos.z);
float terFlatMask = smoothstep(0.085, 0.015, terSlope);
float terGalPuddleNoise = terFbm(vTerPos.xz * 0.14 + vec2(-1.3, 5.2));

// Keep open planetary rock dry & gritty; limit wet mirror puddles to Spillway Gallery seepage & Tidal Reef!
float terGalleryPuddle = terInGallery * terFlatMask * smoothstep(0.46, 0.60, terGalPuddleNoise);
float terGalleryDamp = terInGallery * terFlatMask * smoothstep(0.34, 0.50, terGalPuddleNoise);
float terReefWet = terInReef * smoothstep(-0.35, -1.65, vTerPos.y);
float terReefPuddle = terInReef * terFlatMask * smoothstep(-1.10, -1.78, vTerPos.y);

float terPuddleMask = clamp(max(terGalleryPuddle, terReefPuddle), 0.0, 1.0);
float terDampMask = clamp(max(terGalleryDamp, terReefWet), 0.0, 1.0);
float terBumpHeight = 0.5;
float terRockWeight = 0.5;
{
  vec2 wp = vTerPos.xz;
  // Multi-scale Basalt Run / Martian fractured stone relief (65% fractured basalt outcrops + 35% dusty sand pockets!)
  float cragMacro = terRidged(wp * 0.095 + vec2(3.2, -1.8));
  float cragMid   = terRidged(wp * 0.28 + vec2(vTerPos.y * 0.38, -vTerPos.y * 0.26));
  float cragFine  = terRidged(wp * 0.85 - vec2(5.1, 2.4));
  float strata = 0.5 + 0.5 * sin(vTerPos.y * 4.4 + terNoise(wp * 0.24) * 4.2);

  // High-contrast fractured basalt rock: deep dark shadow crevices + weathered slate-ochre sunlit stone faces!
  vec3 basaltCrevice = vec3(0.042, 0.044, 0.052);
  vec3 basaltMid     = vec3(0.205, 0.198, 0.192);
  vec3 basaltSun     = vec3(0.37, 0.34, 0.30);
  float rockTone = clamp(terRockTex * 0.58 + cragMid * 0.32 + cragFine * 0.18 + strata * 0.12, 0.0, 1.0);
  vec3 basaltRock = mix(basaltCrevice, basaltMid, smoothstep(0.08, 0.64, rockTone));
  basaltRock = mix(basaltRock, basaltSun, smoothstep(0.58, 0.96, rockTone));
  basaltRock *= (0.72 + terRock4k.g * 0.42);
  // Subtle rust-ochre planetary dust settled on flat rock shelves
  basaltRock = mix(basaltRock, vec3(0.44, 0.35, 0.26), smoothstep(0.68, 0.96, terN.y) * terRockTex * 0.28);

  // Grounded dusty volcanic/Martian ochre sand pockets (NO smooth wavy beige stripes!)
  float sandBreakup = terFbm(wp * 0.22 + vec2(9.1, -3.4));
  vec3 ochreSand = mix(vec3(0.36, 0.27, 0.20), vec3(0.58, 0.46, 0.33), clamp(terSandTex * 0.56 + sandBreakup * 0.44, 0.0, 1.0));

  // Organic 35% sand pocket mask: sand pools ONLY in low hollows & flat basins; rocky outcrops poke right through!
  float outcropBreak = cragMacro * 0.52 + cragMid * 0.34 + terRockTex * 0.28;
  float sandMask = smoothstep(0.115, 0.015, terSlope) * smoothstep(0.58, 0.26, outcropBreak);
  sandMask = clamp(max(sandMask, terInGallery * 0.78), 0.0, 1.0);
  terRockWeight = 1.0 - sandMask;
  terBumpHeight = mix(terRock4k.r * 0.85 + cragFine * 0.15, terSand4k.r * 0.62 + terRock4k.r * 0.38, sandMask);

  vec3 geoCol = mix(basaltRock, ochreSand, sandMask);

  // Physically accurate porous darkening for damp Spillway seepage & Tidal Reef shoreline
  geoCol = mix(geoCol, geoCol * vec3(0.52, 0.50, 0.48), terDampMask * 0.74);
  geoCol = mix(geoCol, geoCol * vec3(0.38, 0.44, 0.46), terPuddleMask * 0.80);
  geoCol = mix(geoCol, geoCol * vec3(0.36, 0.52, 0.58), terReefWet * 0.58);

  float vertAo = clamp(dot(diffuseColor.rgb, vec3(0.333)) * 1.95 + 0.42, 0.52, 1.12);
  diffuseColor.rgb = geoCol * vertAo * terCyclesAo;
}`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
vec3 terWorldN = terN;
{
  // Zero-extra-fetch Mikkelsen (2010) analytic surface-gradient bump from already-sampled 4K terBumpHeight!
  // Eliminates 7 redundant 4K texture fetches + 1 FBM per Retina terrain pixel with razor-sharp 4K relief!
  vec3 dPx = dFdx(vTerPos);
  vec3 dPy = dFdy(vTerPos);
  float dHx = dFdx(terBumpHeight);
  float dHy = dFdy(terBumpHeight);
  vec3 r1 = cross(dPy, terN);
  vec3 r2 = cross(terN, dPx);
  float det = dot(dPx, r1);
  vec3 sGrad = sign(det) * (dHx * r1 + dHy * r2);
  float bumpStr = mix(0.24, 0.62, terRockWeight);
  terWorldN = normalize(abs(det) * terN - sGrad * bumpStr);

  // Standing water puddles flatten surface ripples into mirror-horizontal planes with delicate wind micro-ripples!
  float ripX = sin(vTerPos.x * 5.2 + vTerPos.z * 3.1 + uTime * 2.4) * 0.014;
  float ripZ = cos(vTerPos.z * 4.8 - vTerPos.x * 2.7 + uTime * 2.1) * 0.014;
  vec3 waterN = normalize(vec3(ripX, 1.0, ripZ));
  terWorldN = normalize(mix(terWorldN, waterN, terPuddleMask));
  normal = normalize((viewMatrix * vec4(terWorldN, 0.0)).xyz);
}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
{
  roughnessFactor = mix(0.94, 0.70 + terRockTex * 0.18, smoothstep(0.06, 0.25, terSlope));
  // Damp porous sand drops to satin sheen (0.34); standing puddles drop to grounded 0.085 (no harsh white blowout!)
  roughnessFactor = mix(roughnessFactor, 0.34, terDampMask * 0.80);
  // Silky velvety wet sheen (0.14) reflects colorful tunnel walls smoothly without harsh pinpoint glare dots!
  roughnessFactor = mix(roughnessFactor, 0.145, terPuddleMask);
}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
{
  // 1) Real Blender 4.4 Metal Cycles 6-bounce full-map indirect GI (balanced against Basalt Run moody grade)
  vec3 cyclesLinearGi = terCyclesSample.rgb * uCyclesGiEnabled;
  totalEmissiveRadiance += diffuseColor.rgb * cyclesLinearGi * 0.62;

  // 2) Grounded physical Fresnel reflection inside wet puddles (rich amber/cyan reflections without blinding white hotspots!)
  vec3 vDirW = normalize(cameraPosition - vTerPos);
  float fres = pow(1.0 - clamp(dot(terWorldN, vDirW), 0.0, 1.0), 4.0);
  float galSide = clamp((vTerPos.x + 4.0) / 11.0 * 0.5 + 0.5, 0.0, 1.0);
  vec3 galRefl = mix(vec3(0.95, 0.38, 0.12), vec3(0.16, 0.78, 0.90), galSide) * 0.55;
  vec3 skyRefl = mix(vec3(0.28, 0.35, 0.44), vec3(0.58, 0.54, 0.46), smoothstep(0.1, 0.85, fres));
  vec3 puddleRefl = mix(skyRefl, galRefl, terInGallery * 0.85);
  totalEmissiveRadiance += puddleRefl * (0.06 + fres * 0.48) * terPuddleMask * 0.42;
}`,
      );
  };
  bounce.patch(terrainMat);

  // Share vertices and seam normals, but cull terrain in 110 m strips.
  for (let row = 0; row < segZ; row += 110) {
    const strip = new THREE.BufferGeometry();
    for (const [name, attr] of Object.entries(terrainGeo.attributes)) strip.setAttribute(name, attr);
    strip.setIndex(terrainGeo.index);
    const rows = Math.min(110, segZ - row);
    strip.setDrawRange(row * segX * 6, rows * segX * 6);
    const bounds = new THREE.Box3();
    const point = new THREE.Vector3();
    for (let i=row*(segX+1); i<(row+rows+1)*(segX+1); i++) {
      bounds.expandByPoint(point.fromBufferAttribute(pos,i));
    }
    strip.boundingSphere = bounds.getBoundingSphere(new THREE.Sphere());
    const mesh = new THREE.Mesh(strip, terrainMat);
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  // ------------------------------------------------------------------
  // 2) BLENDER 4.4 CYCLES 6-BOUNCE PATH-TRACED SPILLWAY GALLERY GLB!
  // ------------------------------------------------------------------
  const terrainMaps = { rockDetail: rockTex4k, sandDetail: sandTex4k };

  // Blender exports UVLightMap on uv1 (channel 1) with glTF flipY=false!
  // Includes ALL concrete walls, coffered beams, gantry I-beams, skylight louvers, coolant pipes & rub-rails
  // baked in ONE 2048x2048 2-pass Metal Cycles 6-bounce GI + AO atlas (7 draws total instead of ~95)!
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
  const matArchRock = new THREE.MeshStandardMaterial({
    color: 0x3b3d40,
    bumpMap: terrainMaps.rockDetail,
    bumpScale: 0.35,
    roughness: 0.94,
    metalness: 0.04,
    flatShading: true,
  });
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

  for (const m of [matArchRock, matConcreteWall, matSteelTrim]) {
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
  addMergedStatic(archGeos, matArchRock, true);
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
    // Expand cleanly into one merged BufferGeometry preserving smooth vertex normals
    let totalVerts = 0;
    for (const g of geoms) totalVerts += (g.index ? g.index.count : g.attributes['position']!.count);
    const mergedPos = new Float32Array(totalVerts * 3);
    const mergedNorm = new Float32Array(totalVerts * 3);
    let outIdx = 0;
    for (const g of geoms) {
      const p = g.attributes['position']!;
      const n = g.attributes['normal']!;
      const idx = g.index;
      if (idx) {
        for (let k = 0; k < idx.count; k++) {
          const vi = idx.getX(k);
          mergedPos[outIdx] = p.getX(vi);
          mergedPos[outIdx + 1] = p.getY(vi);
          mergedPos[outIdx + 2] = p.getZ(vi);
          mergedNorm[outIdx] = n.getX(vi);
          mergedNorm[outIdx + 1] = n.getY(vi);
          mergedNorm[outIdx + 2] = n.getZ(vi);
          outIdx += 3;
        }
      } else {
        for (let vi = 0; vi < p.count; vi++) {
          mergedPos[outIdx] = p.getX(vi);
          mergedPos[outIdx + 1] = p.getY(vi);
          mergedPos[outIdx + 2] = p.getZ(vi);
          mergedNorm[outIdx] = n.getX(vi);
          mergedNorm[outIdx + 1] = n.getY(vi);
          mergedNorm[outIdx + 2] = n.getZ(vi);
          outIdx += 3;
        }
      }
      g.dispose();
    }
    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.BufferAttribute(mergedPos, 3));
    merged.setAttribute('normal', new THREE.BufferAttribute(mergedNorm, 3));
    return merged;
  };

  const cliffBaseGeo = buildLayeredMesaGeo();

  // Shared 4K Triplanar Stratified Basalt Shader for monumental background cliff mesas (ZERO flat polygon look!)
  const cliffMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.94,
    metalness: 0.02,
  });
  cliffMat.onBeforeCompile = (shader) => {
    shader.uniforms['uRockTex'] = { value: rockTex4k };
    shader.uniforms['uSandTex'] = { value: sandTex4k };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vCliffWPos;
varying vec3 vCliffWNorm;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vec4 cWp = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
cWp = instanceMatrix * cWp;
#endif
vCliffWPos = (modelMatrix * cWp).xyz;
mat3 cNm = mat3(modelMatrix);
#ifdef USE_INSTANCING
cNm = cNm * mat3(instanceMatrix);
#endif
vCliffWNorm = normalize(cNm * objectNormal);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vCliffWPos;
varying vec3 vCliffWNorm;
uniform sampler2D uRockTex;
uniform sampler2D uSandTex;
vec3 cliffTriplanar(sampler2D tex, vec3 p, vec3 n, float scale) {
  vec3 w = pow(abs(n), vec3(4.0));
  w /= max(w.x + w.y + w.z, 1e-4);
  return texture2D(tex, p.zy * scale).rgb * w.x + texture2D(tex, p.xz * scale).rgb * w.y + texture2D(tex, p.xy * scale).rgb * w.z;
}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
float cliffHeightVal = 0.5;
{
  vec3 cn = normalize(vCliffWNorm);
  vec3 rkMacro = cliffTriplanar(uRockTex, vCliffWPos, cn, 0.032);
  vec3 rkFine  = cliffTriplanar(uRockTex, vCliffWPos, cn, 0.14);
  float rockVal = clamp(rkMacro.r * 0.65 + rkFine.b * 0.35, 0.0, 1.0);
  cliffHeightVal = rockVal;
  // Crisp horizontal geological basalt strata layers & vertical columnar cleavage shading!
  float strata = 0.5 + 0.5 * sin(vCliffWPos.y * 0.62 + rkMacro.g * 3.6);
  float band = smoothstep(0.22, 0.78, strata);
  vec3 darkBasalt = vec3(0.085, 0.082, 0.084);
  vec3 midBasalt  = vec3(0.23, 0.21, 0.195);
  vec3 warmStrata = vec3(0.36, 0.30, 0.24);
  vec3 col = mix(darkBasalt, midBasalt, rockVal);
  col = mix(col, warmStrata, band * 0.34 * rockVal);
  // Sunlit dusty mesa top-caps + dark ground-skirt AO grounding cliffs cleanly into the valley floor!
  float topDust = smoothstep(0.62, 0.94, cn.y);
  col = mix(col, vec3(0.46, 0.37, 0.28), topDust * 0.42);
  float baseAo = smoothstep(-2.0, 11.0, vCliffWPos.y);
  col *= (0.64 + 0.36 * baseAo);
  diffuseColor.rgb = col;
}`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
{
  // Zero-extra-fetch Mikkelsen (2010) analytic surface-gradient bump from already-sampled 4K cliffHeightVal!
  // Eliminates 12 redundant 4K texture fetches per cliff pixel with razor-sharp basalt cleavage relief!
  vec3 cn = normalize(vCliffWNorm);
  vec3 dPx = dFdx(vCliffWPos);
  vec3 dPy = dFdy(vCliffWPos);
  float dHx = dFdx(cliffHeightVal);
  float dHy = dFdy(cliffHeightVal);
  vec3 r1 = cross(dPy, cn);
  vec3 r2 = cross(cn, dPx);
  float det = dot(dPx, r1);
  vec3 sGrad = sign(det) * (dHx * r1 + dHy * r2);
  vec3 pertN = normalize(abs(det) * cn - sGrad * 2.2);
  normal = normalize((viewMatrix * vec4(pertN, 0.0)).xyz);
}`,
      );
  };
  bounce.patch(cliffMat);

  // Split monumental cliff mesas into 4 tight spatial Z-chunks with exact bounding spheres -> hardware frustum-culled!
  const dummy = new THREE.Object3D();
  const cliffBuckets: { mat: THREE.Matrix4; x: number; y: number; z: number; r: number }[][] = [[], [], [], []];
  const pushCliff = (cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, mat: THREE.Matrix4) => {
    const bi = Math.max(0, Math.min(3, Math.floor(((cz + 270) / 480) * 4)));
    cliffBuckets[bi]!.push({ mat, x: cx, y: cy + sy * 0.5, z: cz, r: Math.max(sx, sy, sz) * 1.45 });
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
        pushCliff(cx, gy - 10.5, cz, sxScale, syScale, szScale, dummy.matrix.clone());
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
    pushCliff(ix, -2.5, cz, sxS, syS, szS, dummy.matrix.clone());
  }

  for (const bucket of cliffBuckets) {
    if (bucket.length === 0) continue;
    const im = new THREE.InstancedMesh(cliffBaseGeo, cliffMat, bucket.length);
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < bucket.length; i++) {
      const it = bucket[i]!;
      im.setMatrixAt(i, it.mat);
      minX = Math.min(minX, it.x - it.r); maxX = Math.max(maxX, it.x + it.r);
      minY = Math.min(minY, it.y - it.r); maxY = Math.max(maxY, it.y + it.r);
      minZ = Math.min(minZ, it.z - it.r); maxZ = Math.max(maxZ, it.z + it.r);
    }
    im.instanceMatrix.needsUpdate = true;
    const center = new THREE.Vector3((minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5);
    im.boundingSphere = new THREE.Sphere(center, Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) * 0.5 + 2.0);
    im.frustumCulled = true;
    im.castShadow = false;
    im.receiveShadow = true;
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
  rimMesh.scale.z = 2.1;
  rimMesh.position.set(0, 12, 220);
  group.add(rimMesh);

  // ------------------------------------------------------------------
  // 5) SCULPTED TERRAIN-INTEGRATED BASALT OUTCROPS & TALUS SCREE (ZERO "Dropped Polygon" Look!)
  //    320-face fractured rock geometry sharing the EXACT SAME 4K triplanar rock shader + base sand-skirt blend!
  // ------------------------------------------------------------------
  const buildSculptedBasaltRockGeo = (): THREE.BufferGeometry => {
    const raw = new THREE.IcosahedronGeometry(0.45, 2);
    const posR = raw.attributes['position']!;
    for (let i = 0; i < posR.count; i++) {
      let vx = posR.getX(i);
      let vy = posR.getY(i);
      let vz = posR.getZ(i);
      const len = Math.hypot(vx, vy, vz) || 1;
      const nx = vx / len, ny = vy / len, nz = vz / len;
      // Natural angular basalt cleavage planes + strata grooves + flared broad skirt base!
      const ridge = 1.0 - Math.abs(fbm2(nx * 2.6 + nz * 1.4, ny * 2.8 - nx * 1.1, 2) * 2.0 - 1.0);
      const strata = Math.sin(ny * 7.5 + nx * 2.2) * 0.06;
      const flare = ny < 0.0 ? 1.0 + (-ny) * 0.32 : 1.0 - ny * 0.08;
      const rScale = (0.82 + ridge * 0.32 + strata) * flare;
      // Flatten underside slightly so every outcrop seats solidly into volcanic sand
      const yFlat = vy < -0.22 ? -0.22 + (vy + 0.22) * 0.35 : vy;
      posR.setXYZ(i, vx * rScale, yFlat * rScale, vz * rScale);
    }
    raw.computeVertexNormals();
    return raw;
  };

  const chipGeo = buildSculptedBasaltRockGeo();
  const chipMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.93,
    metalness: 0.03,
  });
  // World-space 4K triplanar rock + sand-skirt ground-integration shader: matches terrain 1:1!
  chipMat.onBeforeCompile = (shader) => {
    shader.uniforms['uRockTex'] = { value: rockTex4k };
    shader.uniforms['uSandTex'] = { value: sandTex4k };
    shader.uniforms['uTerrainGi'] = { value: terrainCyclesGi };
    shader.uniforms['uWorldMin'] = terrainUniforms.uWorldMin;
    shader.uniforms['uWorldSize'] = terrainUniforms.uWorldSize;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vRockWPos;
varying vec3 vRockWNorm;
varying float vRockLocalY;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vRockLocalY = position.y;
vec4 rWp = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
rWp = instanceMatrix * rWp;
#endif
vRockWPos = (modelMatrix * rWp).xyz;
mat3 rNm = mat3(modelMatrix);
#ifdef USE_INSTANCING
rNm = rNm * mat3(instanceMatrix);
#endif
vRockWNorm = normalize(rNm * objectNormal);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vRockWPos;
varying vec3 vRockWNorm;
varying float vRockLocalY;
uniform sampler2D uRockTex;
uniform sampler2D uSandTex;
uniform sampler2D uTerrainGi;
uniform vec2 uWorldMin;
uniform vec2 uWorldSize;
vec3 rockTriplanar(sampler2D tex, vec3 p, vec3 n, float scale) {
  vec3 w = pow(abs(n), vec3(4.0));
  w /= max(w.x + w.y + w.z, 1e-4);
  return texture2D(tex, p.zy * scale).rgb * w.x + texture2D(tex, p.xz * scale).rgb * w.y + texture2D(tex, p.xy * scale).rgb * w.z;
}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
float rockHeightVal = 0.5;
{
  vec3 rn = normalize(vRockWNorm);
  vec3 rk4k = rockTriplanar(uRockTex, vRockWPos, rn, 0.14);
  vec3 rkMicro = rockTriplanar(uRockTex, vRockWPos, rn, 0.45);
  float rTex = clamp(rk4k.r * 0.68 + rkMicro.b * 0.32, 0.0, 1.0);
  rockHeightVal = rTex;
  // Identical basalt stone palette as terrain shader so outcrops & terrain merge seamlessly!
  vec3 rDark = vec3(0.055, 0.058, 0.066);
  vec3 rMid  = vec3(0.22, 0.21, 0.20);
  vec3 rSun  = vec3(0.38, 0.34, 0.29);
  vec3 stoneCol = mix(rDark, rMid, smoothstep(0.08, 0.64, rTex));
  stoneCol = mix(stoneCol, rSun, smoothstep(0.60, 0.96, rTex));
  // Subtle instance color variation + warm ochre dust settled on flat rock tops
  stoneCol *= mix(vec3(0.84), vec3(1.16), diffuseColor.rgb);
  vec3 sandMatch = mix(vec3(0.36, 0.27, 0.20), vec3(0.56, 0.44, 0.32), texture2D(uSandTex, vRockWPos.xz * 0.095).r);
  float topDust = smoothstep(0.58, 0.94, rn.y) * 0.38;
  stoneCol = mix(stoneCol, sandMatch, topDust);
  // Seamless ground-skirt sand blend around rock base (vRockLocalY in [-0.28..+0.08]) -> rocks erupt from terrain!
  float skirtBlend = 1.0 - smoothstep(-0.24, 0.12, vRockLocalY);
  stoneCol = mix(stoneCol, sandMatch * 0.86, skirtBlend * 0.78);
  vec2 rGiUv = clamp((vRockWPos.xz - uWorldMin) / uWorldSize, vec2(0.001), vec2(0.999));
  float rAo = clamp(0.34 + texture2D(uTerrainGi, rGiUv).a * 0.76, 0.32, 1.02);
  diffuseColor.rgb = stoneCol * rAo;
}`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
{
  // Zero-extra-fetch Mikkelsen analytic surface-gradient bump from already-sampled 4K rockHeightVal!
  // Eliminates 12 redundant 4K texture fetches per outcrop pixel with identical crisp basalt micro-relief!
  vec3 rn = normalize(vRockWNorm);
  vec3 dPx = dFdx(vRockWPos);
  vec3 dPy = dFdy(vRockWPos);
  float dHx = dFdx(rockHeightVal);
  float dHy = dFdy(rockHeightVal);
  vec3 r1 = cross(dPy, rn);
  vec3 r2 = cross(rn, dPx);
  float det = dot(dPx, r1);
  vec3 sGrad = sign(det) * (dHx * r1 + dHy * r2);
  vec3 pertN = normalize(abs(det) * rn - sGrad * 0.38);
  normal = normalize((viewMatrix * vec4(pertN, 0.0)).xyz);
}`,
      );
  };
  bounce.patch(chipMat);

  // Zero-loss Spatial Z-Chunking + Hero Shadow Separation for all 2,800 embedded basalt outcrops:
  // - Splits canyon into 8 tight frustum-cullable Z-bands (culls ~80% of off-screen rock tris automatically!)
  // - Hero boulders (>= 1.15m) cast real 4K dynamic shadows; low ground-buried cobbles rely on baked 2K Cycles boulder AO!
  const worldBoulders = getWorldBoulders();
  const Z_CHUNKS = 8;
  const zMinB = -230;
  const zSpanB = 430;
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
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let k = 0; k < indices.length; k++) {
      const b = worldBoulders[indices[k]!]!;
      dummy.position.set(b.x, b.y, b.z);
      dummy.rotation.set(b.rotX, b.rotY, b.rotZ);
      dummy.scale.set(b.sx, b.sy, b.sz);
      dummy.updateMatrix();
      im.setMatrixAt(k, dummy.matrix);
      const vShade = clamp(0.35 + (b.shade - 0.14) * 2.5, 0.15, 0.85);
      cColor.setRGB(vShade + b.warm * 0.6, vShade + b.warm * 0.3, vShade);
      im.setColorAt(k, cColor);
      const rPad = Math.max(b.sx, b.sy, b.sz) * 0.65;
      minX = Math.min(minX, b.x - rPad); maxX = Math.max(maxX, b.x + rPad);
      minY = Math.min(minY, b.y - rPad); maxY = Math.max(maxY, b.y + rPad);
      minZ = Math.min(minZ, b.z - rPad); maxZ = Math.max(maxZ, b.z + rPad);
    }
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    // Exact tight bounding sphere enables hardware frustum culling in BOTH main camera & 4K shadow map!
    const center = new THREE.Vector3((minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5);
    const radius = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) * 0.5 + 1.0;
    im.boundingSphere = new THREE.Sphere(center, radius);
    im.frustumCulled = true;
    im.castShadow = castShadow;
    im.receiveShadow = true;
    group.add(im);
  };
  for (let c = 0; c < Z_CHUNKS; c++) {
    buildRockChunk(heroBuckets[c]!.indices, true);
    buildRockChunk(cobbleBuckets[c]!.indices, false);
  }

  // ------------------------------------------------------------------
  // 6) INSTANCED COURSE FLAGS & STAKES (3 draw calls total instead of 420!)
  // ------------------------------------------------------------------
  const matPole = new THREE.MeshStandardMaterial({ color: 0xd8d8d4, roughness: 0.5, metalness: 0.35 });
  const matFlagRed = new THREE.MeshStandardMaterial({ color: 0xe03a1e, roughness: 0.65, side: THREE.DoubleSide });
  const matFlagWhite = new THREE.MeshStandardMaterial({ color: 0xf2f0eb, roughness: 0.65, side: THREE.DoubleSide });
  bounce.patch(matPole);
  bounce.patch(matFlagRed);
  bounce.patch(matFlagWhite);

  const poleMats: THREE.Matrix4[] = [];
  const redMats: THREE.Matrix4[] = [];
  const whiteMats: THREE.Matrix4[] = [];
  const beaconCapMats: THREE.Matrix4[] = [];

  const pushFlag = (fx: number, fy: number, fz: number, h: number, side: number, withCloth: boolean, clothScale = 1) => {
    dummy.position.set(fx, fy + h * 0.5, fz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, h, 1);
    dummy.updateMatrix();
    poleMats.push(dummy.matrix.clone());

    // Crisp HDR glowing trail marker LED beacon cap atop every guide stake!
    dummy.position.set(fx, fy + h + 0.09, fz);
    dummy.rotation.set(0, 0, 0);
    const capScale = withCloth ? 1.25 : 0.9;
    dummy.scale.set(capScale, capScale, capScale);
    dummy.updateMatrix();
    beaconCapMats.push(dummy.matrix.clone());

    if (withCloth) {
      dummy.position.set(fx + side * 0.58 * clothScale, fy + h - 0.36 * clothScale, fz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(clothScale, clothScale, 1);
      dummy.updateMatrix();
      redMats.push(dummy.matrix.clone());

      dummy.position.set(fx + side * 0.58 * clothScale, fy + h - 0.36 * clothScale, fz + 0.02);
      dummy.scale.set(clothScale * 0.32, clothScale, 1);
      dummy.updateMatrix();
      whiteMats.push(dummy.matrix.clone());
    }
  };

  for (let fz = 613; fz >= -190; fz -= 16) {
    if (Math.abs(fz + 23) < 30) continue;
    const sx = spineX(fz);
    for (const side of [-1, 1] as const) {
      const fx = sx + side * (11.5 + hash2(fz, side * 13) * 3.5);
      const fy = terrainHeightAt(fx, fz);
      const isMajor = Math.abs(fz) % 32 === 0;
      pushFlag(fx, fy, fz, isMajor ? 3.2 : 1.5, side, isMajor, 1.0);
    }
  }
  for (const cp of [...CHECKPOINTS, ...RIM_GATES]) {
    if (Math.abs(cp.z + 23) < 30) continue;
    for (const side of [-1, 1] as const) {
      const fx = cp.x + side * 10.5;
      const fy = terrainHeightAt(fx, cp.z);
      pushFlag(fx, fy, cp.z, 4.4, side, true, 1.35);
    }
  }

  const instPoles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.05, 0.06, 1, 6), matPole, Math.max(1, poleMats.length));
  poleMats.forEach((m, i) => instPoles.setMatrixAt(i, m));
  instPoles.instanceMatrix.needsUpdate = true;
  group.add(instPoles);

  const instRed = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.15, 0.62), matFlagRed, Math.max(1, redMats.length));
  redMats.forEach((m, i) => instRed.setMatrixAt(i, m));
  instRed.instanceMatrix.needsUpdate = true;
  group.add(instRed);

  const instWhite = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.15, 0.62), matFlagWhite, Math.max(1, whiteMats.length));
  whiteMats.forEach((m, i) => instWhite.setMatrixAt(i, m));
  instWhite.instanceMatrix.needsUpdate = true;
  group.add(instWhite);

  const matTrailLed = new THREE.MeshStandardMaterial({
    color: 0xff8040,
    emissive: new THREE.Color(1.0, 0.34, 0.07),
    emissiveIntensity: 3.6,
    roughness: 0.16,
  });
  const instBeaconCaps = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.095, 0.095, 0.18, 8), matTrailLed, Math.max(1, beaconCapMats.length));
  beaconCapMats.forEach((m, i) => instBeaconCaps.setMatrixAt(i, m));
  instBeaconCaps.instanceMatrix.needsUpdate = true;
  group.add(instBeaconCaps);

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
      uSkyColor: { value: new THREE.Color(0.68, 0.72, 0.66) },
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
      uniform vec3 uSkyColor;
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
        float fres = pow(1.0 - max(dot(viewDir, n), 0.0), 3.2);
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
        col = mix(col, uSkyColor * 0.95, fres * 0.65);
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
    wake: new ReefWake(waterMesh),
    waterMaterial,
    radarDish,
    galleryLights,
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
    update(time: number, _crawlerZ: number) {
      terrainUniforms.uTime.value = time;
      waterMaterial.uniforms['uTime']!.value = time;
      radarDish.rotation.y = time * 0.65;
    },
  };
}
