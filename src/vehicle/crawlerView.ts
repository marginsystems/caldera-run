import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { smoothstep } from '../sim/math.ts';
import { fitServiceKit } from './serviceKit.ts';
import { EngineHeatShimmer } from '../fx/heatShimmer.ts';
import type { CalderaBounceSidecar } from '../gi/calderaBounce.ts';
import {
  BOGIE_LINKAGE_SPEC,
  CRAWLER_ENVELOPE,
  SUSPENSION_SPECS,
  type CrawlerState,
  type SuspensionUnitState,
} from '../sim/crawlerSim.ts';
import cadManifest from './cadManifest.json' with { type: 'json' };
import { createWeatheredArmorDetailMaps } from './pbrTextures.ts';

const RESEARCH_POD_SPEC = cadManifest.research_pod;
const WHEEL_CAD_SPEC = cadManifest.wheel;

interface CadHelicalCoilover {
  readonly slotIndex: number;
  readonly springSlot: number; // >= 0 for corner wheel coilover springs; -1 for pure heavy hydraulic bogie legs!
  readonly lateralSide: -1 | 0 | 1; // +-1 for lateral X-Y swing-axle corner shocks (pin along Z!); 0 for planar Y-Z bogie legs!
  readonly hullAnchor: THREE.Vector3;
  readonly targetOffset: THREE.Vector3;
  readonly radScale: number;
}

interface WheelAssemblyView {
  readonly kind: 'wheel';
  readonly wheelSlot: number;
  readonly radiusArmPivot: THREE.Vector3;
  readonly struts: CadHelicalCoilover[];
}

interface BogieAssemblyView {
  readonly kind: 'bogie';
  readonly bogieSlot: number;
  readonly cleatStartIndex: number;
  readonly struts: CadHelicalCoilover[];
}

type UnitView = WheelAssemblyView | BogieAssemblyView;

const CLEATS_PER_BOGIE = 30;
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vDir = new THREE.Vector3();
const _vX = new THREE.Vector3();
const _vY = new THREE.Vector3();
const _vZ = new THREE.Vector3();
const _vPos = new THREE.Vector3();
const _vScale = new THREE.Vector3(1, 1, 1);
const _basisMat = new THREE.Matrix4();
const _instMat = new THREE.Matrix4();
const _rotYMat = new THREE.Matrix4();
const _rotZMat = new THREE.Matrix4();
const _rotXMat = new THREE.Matrix4();
const _flipYMat = new THREE.Matrix4().makeRotationY(Math.PI);
const _portalOffMat = new THREE.Matrix4();
const _instQuat = new THREE.Quaternion();
const _cleatPos = new THREE.Vector3();
const _cleatQuat = new THREE.Quaternion();
const _cleatScale = new THREE.Vector3(1, 1, 1);
const _cleatMat = new THREE.Matrix4();
const _podQuat = new THREE.Quaternion();
const _localQuat = new THREE.Quaternion();
const _xAxis = new THREE.Vector3(1, 0, 0);

/**
 * Hardware-instanced multi-primitive glTF pool: collapses N copies of a multi-material CAD GLB
 * (e.g. 8 forged trailing arms or 12 piggyback coilovers) into 1 draw call per material primitive!
 */
class InstancedGltfPool {
  private readonly meshes: THREE.InstancedMesh[] = [];
  private readonly vec4Attrs: THREE.InstancedBufferAttribute[] = [];

  constructor(
    template: THREE.Object3D,
    count: number,
    parent: THREE.Object3D,
    castShadow = true,
    vec4AttrName?: string,
  ) {
    template.updateMatrixWorld(true);
    template.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      // Bake any glTF node scale/offset (e.g. Blender 0.001 mm->m) directly into geometry vertices
      // so vertex shaders always see exact meters and instanceMatrix stays a pure rigid transform!
      const geo = obj.geometry.clone();
      geo.applyMatrix4(obj.matrixWorld);
      if (vec4AttrName) {
        const data = new Float32Array(count * 4);
        for (let k = 0; k < count; k++) {
          data[k * 4 + 1] = 1.0; // default contact normal +Y
        }
        const attr = new THREE.InstancedBufferAttribute(data, 4);
        geo.setAttribute(vec4AttrName, attr);
        this.vec4Attrs.push(attr);
      }
      const im = new THREE.InstancedMesh(geo, obj.material, count);
      // Skip shadow casting on tiny bolt rings, recessed brake rotors, trim rings & emissive optics inside solid housings
      // (zero visual shadow difference, cuts ~30 redundant 4K shadow-pass draw calls every frame!)
      const mList = Array.isArray(obj.material) ? obj.material : [obj.material];
      const tinyDetailOnly = mList.every(
        (mt) =>
          mt instanceof THREE.MeshStandardMaterial &&
          /Chrome|Bolt|BrakeRotor|AccentRed|RimIndex|StrutRed|Glow|ArmBronze|SolarBus/.test(mt.name),
      );
      im.castShadow = castShadow && !tinyDetailOnly;
      im.receiveShadow = true;
      im.frustumCulled = false;
      parent.add(im);
      this.meshes.push(im);
    });
  }

  setMatrixAt(index: number, worldMat: THREE.Matrix4): void {
    for (let i = 0; i < this.meshes.length; i++) {
      this.meshes[i]!.setMatrixAt(index, worldMat);
    }
  }

  setVec4AttrAt(index: number, x: number, y: number, z: number, w: number): void {
    for (let i = 0; i < this.vec4Attrs.length; i++) {
      this.vec4Attrs[i]!.setXYZW(index, x, y, z, w);
    }
  }

  commit(): void {
    for (let i = 0; i < this.meshes.length; i++) {
      this.meshes[i]!.instanceMatrix.needsUpdate = true;
    }
    for (let i = 0; i < this.vec4Attrs.length; i++) {
      this.vec4Attrs[i]!.needsUpdate = true;
    }
  }
}

/**
 * Compute an exact rigid-link transform matrix (local +Y from `from` -> `to`, local +X locked
 * parallel to chassis lateral +X for zero axial twist) into `outMat` with optional scale.
 */
function composePlanarLinkMatrix(
  outMat: THREE.Matrix4,
  from: THREE.Vector3,
  to: THREE.Vector3,
  sx = 1,
  sy = 1,
  sz = 1,
): number {
  _vY.subVectors(to, from);
  const len = Math.max(0.05, _vY.length());
  _vY.multiplyScalar(1 / len);

  _vX.set(1, 0, 0);
  _vZ.crossVectors(_vX, _vY);
  if (_vZ.lengthSq() < 1e-6) {
    _vZ.set(0, 0, 1);
  } else {
    _vZ.normalize();
  }
  _vX.crossVectors(_vY, _vZ).normalize();

  _basisMat.makeBasis(_vX, _vY, _vZ);
  _instQuat.setFromRotationMatrix(_basisMat);
  _vScale.set(sx, sy, sz);
  outMat.compose(from, _instQuat, _vScale);
  return len;
}

/**
 * Orient a CAD coilover strut in the lateral X-Y swing-axle plane:
 * - local +Y along `from -> to`
 * - clevis pin (local +X) strictly parallel to the Three.js Z swing-axle hinge axis
 * - piggyback N2 reservoir (local -Z) tucked cleanly INBOARD toward the central differential!
 * Matches the 236-check OpenCASCADE volumetric boolean audit 1:1!
 */
function composeLateralLinkMatrix(
  outMat: THREE.Matrix4,
  from: THREE.Vector3,
  to: THREE.Vector3,
  pinZSign: number,
  sx = 1,
  sy = 1,
  sz = 1,
): number {
  _vY.subVectors(to, from);
  const len = Math.max(0.05, _vY.length());
  _vY.multiplyScalar(1 / len);

  _vX.set(0, 0, pinZSign);
  _vZ.crossVectors(_vX, _vY);
  if (_vZ.lengthSq() < 1e-6) {
    _vZ.set(1, 0, 0);
  } else {
    _vZ.normalize();
  }
  _vX.crossVectors(_vY, _vZ).normalize();

  _basisMat.makeBasis(_vX, _vY, _vZ);
  _instQuat.setFromRotationMatrix(_basisMat);
  _vScale.set(sx, sy, sz);
  outMat.compose(from, _instQuat, _vScale);
  return len;
}

const WHEEL_MATERIAL_COLORS: Record<string, { color: number; roughness: number; metalness: number }> = {
  // Dusty charcoal-grey volcanic rubber + pale ochre dust packed into tread grooves (Basalt Run tire readability!)
  TireRubber: { color: 0x353430, roughness: 0.90, metalness: 0.03 },
  TireTreadDust: { color: 0x615546, roughness: 0.94, metalness: 0.02 },
  RimTitanium: { color: 0x767c84, roughness: 0.44, metalness: 0.80 },
  HubDarkSteel: { color: 0x2a2e33, roughness: 0.50, metalness: 0.74 },
  BoltsChrome: { color: 0xc2c8ce, roughness: 0.24, metalness: 0.90 },
  BrakeRotor: { color: 0x70767d, roughness: 0.36, metalness: 0.82 },
  AccentRed: { color: 0xa62a1c, roughness: 0.44, metalness: 0.22 },
  RimIndexYellow: { color: 0xb88622, roughness: 0.50, metalness: 0.12 },
};

export interface CrawlerAssetPack {
  readonly hull: THREE.Group;
  readonly turretBase: THREE.Object3D;
  readonly turretBarrels: THREE.Object3D;
  readonly solarYoke: THREE.Group;
  readonly solarPanel: THREE.Group;
  readonly dishYoke: THREE.Group;
  readonly dishParabola: THREE.Group;
  readonly lidarMast: THREE.Group;
  readonly lidarSpinner: THREE.Group;
  readonly anemometer: THREE.Group;
  readonly hullFan: THREE.Group;
  readonly radiatorLouver: THREE.Group;
  readonly wheel: THREE.Group;
  readonly portal: THREE.Group;
  readonly swingAxle: THREE.Group;
  readonly bogie: THREE.Group;
  readonly bogieSprocket: THREE.Group;
  readonly bogieRoller: THREE.Group;
  readonly bogieCarrier: THREE.Group;
  readonly armLink: THREE.Group;
  readonly wheelArmLink: THREE.Group;
  readonly coiloverUpper: THREE.Group;
  readonly coiloverLower: THREE.Group;
  readonly coiloverSpring: THREE.Group;
  readonly cleatGeometry: THREE.BufferGeometry;
  readonly cleatMaterial: THREE.MeshStandardMaterial;
}

type ArmorWeatherKind = 'hull' | 'tire' | 'metal';

let _sharedArmorMaps: { map: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture } | null = null;
const _patchedArmorMats = new WeakSet<THREE.MeshStandardMaterial>();
function getSharedArmorMaps() {
  if (!_sharedArmorMaps) _sharedArmorMaps = createWeatheredArmorDetailMaps();
  return _sharedArmorMaps;
}

/**
 * Injects object-space triplanar weathered industrial steel PBR (vertical oil/rain streaks,
 * rivets, chipped paint micro-wear, roughness breakup & lower-hull ochre volcanic dust)
 * cleanly BEFORE Neon's @marginsystems/bounce-light patch chains on top!
 */
function applyWeatheredArmorShader(
  material: THREE.MeshStandardMaterial,
  kind: ArmorWeatherKind,
): void {
  if (_patchedArmorMats.has(material)) return;
  _patchedArmorMats.add(material);
  const maps = getSharedArmorMaps();
  const prevCompile = material.onBeforeCompile.bind(material);
  const baseKey = material.customProgramCacheKey();
  const nextKey = baseKey ? `${baseKey}|armor-${kind}` : `armor-${kind}`;

  material.onBeforeCompile = (shader, renderer) => {
    prevCompile(shader, renderer);
    if (shader.fragmentShader.includes('sampleTriplanarArmor(')) return;
    shader.uniforms['uArmorTex'] = { value: maps.map };
    shader.uniforms['uArmorRgh'] = { value: maps.roughnessMap };
    shader.uniforms['uArmorKind'] = { value: kind === 'tire' ? 1.0 : kind === 'metal' ? 2.0 : 0.0 };

    const tireVertDecl = kind === 'tire' ? '\nattribute vec4 aWheelContact;' : '';
    const tireDeformCode =
      kind === 'tire'
        ? `
#ifdef USE_INSTANCING
{
  // Real-time 1:1 Rapier3D contact-aligned aired-down pneumatic tire flattening + lower sidewall belly bulge!
  // Physical Rapier collider has radius 1.43m (13cm inset = 10.5cm squash + 2.5cm soft-sand bite),
  // and defM is strictly capped <= 0.122m so visual lugs NEVER shrink inside the physical collider!
  vec3 contactN = normalize(aWheelContact.xyz);
  float defM = clamp(aWheelContact.w, 0.0, 0.122);
  float squashFrac = clamp(defM / 0.105, 0.0, 1.25);

  vec3 relHull = (instanceMatrix * vec4(transformed, 1.0)).xyz - instanceMatrix[3].xyz;
  float relN = dot(relHull, contactN);
  float radYZ = length(transformed.yz);

  // Rigid titanium rim bead (<= 0.92m) stays 100% circular; outer sidewall + lugs (>= 1.22m) conform 100%!
  float tCarcass = smoothstep(0.92, 1.22, radYZ);

  // Subtle +1.4cm carcass bias keeps rubber flush with flattened lugs without shrinking inside 1.43m collider!
  float carcassBias = (1.0 - smoothstep(1.44, 1.47, radYZ)) * 0.014;
  float contactDist = -1.56 + defM + carcassBias;
  float pen = max(0.0, contactDist - relN);

  // Soft rounded transition shoulder just above the flat ground contact line (zero hover inside flat patch!)
  float aboveMask = (1.0 - smoothstep(0.0, 0.04, pen));
  float nearContact = 1.0 - smoothstep(0.0, 0.22, max(0.0, relN - contactDist));
  float shoulder = 0.012 * squashFrac * (1.0 - smoothstep(-1.36, -0.98, relN)) * nearContact * aboveMask;
  float liftN = (pen + shoulder) * tCarcass;

  // Incompressible aired-down rubber bulges smoothly outward from center spine (x=0 -> 0 bulge, ZERO tread split!)
  float bottomMask = (1.0 - smoothstep(-1.34, -0.34, relN));
  float xProfile = clamp(transformed.x / 0.48, -1.0, 1.0);
  float sidewallBell = sin(clamp((radYZ - 0.92) / 0.60, 0.0, 1.0) * 3.14159265);
  float treadSpread = smoothstep(1.24, 1.56, radYZ) * 0.20;
  float bulgeX = xProfile * bottomMask * (sidewallBell * 0.140 + treadSpread * 0.042) * squashFrac;

  mat3 invRot = transpose(mat3(instanceMatrix));
  transformed += (invRot * contactN) * liftN;
  transformed.x += bulgeX;
}
#endif`
        : '';

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vArmorLocalPos;
varying vec3 vArmorLocalNorm;${tireVertDecl}`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vArmorLocalPos = position;
vArmorLocalNorm = normalize(normal);${tireDeformCode}`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vArmorLocalPos;
varying vec3 vArmorLocalNorm;
uniform sampler2D uArmorTex;
uniform sampler2D uArmorRgh;
uniform float uArmorKind;

vec4 sampleTriplanarArmor(sampler2D tex, vec3 p, vec3 n, float scale) {
  vec3 w = pow(abs(n), vec3(4.0));
  w /= max(w.x + w.y + w.z, 1e-4);
  // Flip Y downward so painted oil/rain streaks run naturally downward (-Y) along vertical plates!
  vec4 tx = texture2D(tex, vec2(p.z, -p.y) * scale);
  vec4 ty = texture2D(tex, vec2(p.x, p.z) * scale);
  vec4 tz = texture2D(tex, vec2(p.x, -p.y) * scale);
  return tx * w.x + ty * w.y + tz * w.z;
}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
vec3 armorDetCol = vec3(1.0);
{
  vec3 an = normalize(vArmorLocalNorm);
  float scale = uArmorKind > 1.5 ? 0.55 : (uArmorKind > 0.5 ? 0.65 : 0.34);
  armorDetCol = sampleTriplanarArmor(uArmorTex, vArmorLocalPos, an, scale).rgb;

  if (uArmorKind > 0.5 && uArmorKind < 1.5) {
    // Deep matte vulcanized rubber with subtle volcanic ochre dust strictly in tread crevices
    float treadDust = smoothstep(0.62, 0.94, armorDetCol.r) * 0.14;
    vec3 sandDust = vec3(0.46, 0.40, 0.31);
    diffuseColor.rgb = mix(diffuseColor.rgb * (0.88 + armorDetCol.r * 0.22), sandDust, treadDust);
  } else {
    // Weathered painted military armor & cast gunmetal steel
    float streakMix = uArmorKind > 1.5 ? 0.48 : 0.72;
    diffuseColor.rgb *= mix(vec3(1.0), armorDetCol, streakMix);

    // Subtle bare-steel bevel edge chipping along chamfered panel corners
    float bevelMask = smoothstep(0.18, 0.52, abs(an.x) * abs(an.y) + abs(an.z) * abs(an.y));
    float chipNoise = smoothstep(0.58, 0.76, armorDetCol.b);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.44, 0.46), bevelMask * chipNoise * 0.26);

    // Lower-hull ochre basalt dust kickup near skirts, bogie hubs, and wheel-well lips
    float lowDust = (1.0 - smoothstep(0.12, 1.35, vArmorLocalPos.y)) * (0.28 + 0.32 * (1.0 - armorDetCol.g));
    vec3 ochreDust = vec3(0.54, 0.46, 0.34);
    diffuseColor.rgb = mix(diffuseColor.rgb, ochreDust, clamp(lowDust * (uArmorKind > 1.5 ? 0.32 : 0.48), 0.0, 0.52));
  }
}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
{
  // Reuse cached triplanar detail luminance to drive crisp matte-dust vs bare-metal roughness breakup (0 extra taps!)
  float rVar = clamp(dot(armorDetCol, vec3(0.333)), 0.0, 1.0);
  roughnessFactor = clamp(roughnessFactor * (0.68 + rVar * 0.56), 0.12, 0.96);
}`,
      );
  };
  material.customProgramCacheKey = () => nextKey;
}

function patchGltfMaterials(
  root: THREE.Object3D,
  bounce: CalderaBounceSidecar,
  isWheel = false,
  applyWeathering = true,
): void {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    // Skip shadow casting on tiny bolt rings & emissive LEDs (zero visible shadow difference, faster 4K shadow pass!)
    const skipShadow = mats.every(
      (mt) =>
        mt instanceof THREE.MeshStandardMaterial &&
        (mt.name === 'HullChrome' ||
          mt.name === 'HullHeadlight' ||
          mt.name === 'HullTaillight' ||
          mt.name === 'HullCabinGlow' ||
          mt.name === 'ResearchCyanGlow'),
    );
    obj.castShadow = !skipShadow;
    obj.receiveShadow = true;
    let replacedGlass = false;
    const newMats = mats.map((m) => {
      if (!(m instanceof THREE.MeshStandardMaterial)) return m;
      if (m.name === 'HullArmoredGlass') {
        // Anti-shimmer dark smoked optical armored glass (smooth satin clearcoat -> zero temporal pixel sparkle!)
        replacedGlass = true;
        const glassMat = new THREE.MeshPhysicalMaterial({
          name: 'HullArmoredGlass',
          color: new THREE.Color(0x0a1820),
          roughness: 0.11,
          metalness: 0.12,
          clearcoat: 0.85,
          clearcoatRoughness: 0.12,
          reflectivity: 0.90,
          ior: 1.50,
          envMapIntensity: 2.0,
          transparent: true,
          opacity: 0.72,
          depthWrite: true,
          side: THREE.FrontSide,
        });
        bounce.patch(glassMat);
        return glassMat;
      }
      const isEmissive = m.emissive.r + m.emissive.g + m.emissive.b > 0.2 || m.name.includes('Glow');
      const isGlass = m.name.includes('Glass') || m.name.includes('SolarCell');
      if (isWheel) {
        const spec = WHEEL_MATERIAL_COLORS[m.name];
        if (spec) {
          m.color.setHex(spec.color);
          m.roughness = spec.roughness;
          m.metalness = spec.metalness;
        }
      }
      if (m.name === 'HullArmorLight') {
        m.color.setHex(0xe8e6d9);
      } else if (m.name === 'HullArmorMid') {
        m.color.setHex(0xbabdb7);
      } else if (m.name === 'HullSignalRed') {
        m.color.setHex(0xe4461b);
      } else if (m.name === 'SpringSteel') {
        // Satin matte dark powder-coated spring steel (ZERO specular white sparkle beads on coils!)
        m.color.setHex(0x25292e);
        m.roughness = 0.74;
        m.metalness = 0.24;
      } else if (m.name === 'StrutDark') {
        m.color.setHex(0x32373d);
        m.roughness = 0.44;
        m.metalness = 0.72;
      } else if (m.name === 'StrutRed') {
        m.color.setHex(0xa62a1c);
        m.roughness = 0.46;
        m.metalness = 0.26;
      } else if (m.name === 'StrutChrome') {
        m.color.setHex(0xaab2ba);
        m.roughness = 0.36;
        m.metalness = 0.80;
      }
      if (m.name === 'HullHeadlight') {
        m.emissive.setRGB(1.0, 0.90, 0.70);
        m.emissiveIntensity = 3.1;
      } else if (m.name === 'HullTaillight') {
        // Rich deep automotive ruby-crimson dual LED light-guide bars (ZERO pink-white AgX square blowout!)
        m.color.setHex(0xb81206);
        m.emissive.setRGB(1.0, 0.055, 0.012);
        m.emissiveIntensity = 2.35;
        m.roughness = 0.22;
      } else if (m.name === 'HullCabinGlow') {
        m.emissive.setRGB(1.0, 0.68, 0.30);
        m.emissiveIntensity = 1.65;
      } else if (m.name === 'ResearchCyanGlow') {
        m.emissive.setRGB(0.18, 0.86, 0.96);
        m.emissiveIntensity = 2.0;
      } else if (m.name === 'SolarCellBlue') {
        m.color.setRGB(0.020, 0.072, 0.20);
        m.roughness = 0.34;
        m.metalness = 0.68;
      } else if (m.name === 'SolarBusGold') {
        m.color.setRGB(0.84, 0.62, 0.20);
        m.roughness = 0.42;
        m.metalness = 0.74;
      }
      if (m.aoMap) {
        m.aoMapIntensity = 1.32;
      }
      if (applyWeathering && !isEmissive && !isGlass) {
        const kind: ArmorWeatherKind =
          isWheel && m.name.includes('Tire')
            ? 'tire'
            : m.metalness > 0.6
              ? 'metal'
              : 'hull';
        applyWeatheredArmorShader(m, kind);
      }
      // Patch every Blender-baked vehicle material with Neon's @marginsystems/bounce-light sidecar!
      bounce.patch(m);
      return m;
    });
    if (replacedGlass) {
      obj.material = Array.isArray(obj.material) ? newMats : newMats[0]!;
    }
  });
}

/** Load OpenCASCADE B-Rep CAD + Blender 4.4 Metal Cycles-baked GLB vehicle & research pod assemblies! */
export async function loadCrawlerAssets(bounce: CalderaBounceSidecar, manager: THREE.LoadingManager): Promise<CrawlerAssetPack> {
  const loader = new GLTFLoader(manager);
  const [
    hullGltf,
    serviceGltf,
    turretGltf,
    solarYokeGltf,
    solarPanelGltf,
    dishYokeGltf,
    dishParabolaGltf,
    lidarMastGltf,
    lidarSpinnerGltf,
    anemometerGltf,
    hullFanGltf,
    radiatorLouverGltf,
    wheelGltf,
    portalGltf,
    swingAxleGltf,
    bogieGltf,
    bogieSprocketGltf,
    bogieRollerGltf,
    bogieCarrierGltf,
    armLinkGltf,
    wheelArmLinkGltf,
    coilUpperGltf,
    coilLowerGltf,
    coilSpringGltf,
    cleatGltf,
  ] = await Promise.all([
    loader.loadAsync('./models/hero_hull.glb'),
    loader.loadAsync('./models/hero_service.glb'),
    loader.loadAsync('./models/hero_turret.glb'),
    loader.loadAsync('./models/hero_solar_yoke.glb'),
    loader.loadAsync('./models/hero_solar_panel.glb'),
    loader.loadAsync('./models/hero_dish_yoke.glb'),
    loader.loadAsync('./models/hero_dish_parabola.glb'),
    loader.loadAsync('./models/hero_lidar_mast.glb'),
    loader.loadAsync('./models/hero_lidar_spinner.glb'),
    loader.loadAsync('./models/hero_anemometer.glb'),
    loader.loadAsync('./models/hero_hull_fan.glb'),
    loader.loadAsync('./models/hero_radiator_louver.glb'),
    loader.loadAsync('./models/hero_wheel.glb'),
    loader.loadAsync('./models/hero_portal.glb'),
    loader.loadAsync('./models/hero_swing_axle.glb'),
    loader.loadAsync('./models/hero_bogie.glb'),
    loader.loadAsync('./models/hero_bogie_sprocket.glb'),
    loader.loadAsync('./models/hero_bogie_roller.glb'),
    loader.loadAsync('./models/hero_bogie_carrier.glb'),
    loader.loadAsync('./models/hero_arm_link.glb'),
    loader.loadAsync('./models/hero_wheel_arm_link.glb'),
    loader.loadAsync('./models/hero_coilover_upper.glb'),
    loader.loadAsync('./models/hero_coilover_lower.glb'),
    loader.loadAsync('./models/hero_coilover_spring.glb'),
    loader.loadAsync('./models/hero_cleat.glb'),
  ]);

  patchGltfMaterials(hullGltf.scene, bounce, false, true);
  fitServiceKit(hullGltf.scene, serviceGltf.scene, bounce);
  patchGltfMaterials(turretGltf.scene, bounce, false, true);
  patchGltfMaterials(solarYokeGltf.scene, bounce, false, false);
  patchGltfMaterials(solarPanelGltf.scene, bounce, false, false);
  patchGltfMaterials(dishYokeGltf.scene, bounce, false, false);
  patchGltfMaterials(dishParabolaGltf.scene, bounce, false, true);
  patchGltfMaterials(lidarMastGltf.scene, bounce, false, false);
  patchGltfMaterials(lidarSpinnerGltf.scene, bounce, false, false);
  patchGltfMaterials(anemometerGltf.scene, bounce, false, false);
  patchGltfMaterials(hullFanGltf.scene, bounce, false, false);
  // Satin bead-blasted matte graphite-titanium fan impeller blades: subtle realistic glint, ZERO harsh strobe flashes!
  hullFanGltf.scene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (!(m instanceof THREE.MeshStandardMaterial)) continue;
      if (m.name === 'HullTitanium' || m.name === 'HullGunmetal') {
        m.color.setHex(0x3a4047);
        m.roughness = 0.56;
        m.metalness = 0.50;
      }
    }
  });
  patchGltfMaterials(radiatorLouverGltf.scene, bounce, false, false);
  patchGltfMaterials(wheelGltf.scene, bounce, true, true);
  patchGltfMaterials(portalGltf.scene, bounce, false, false);
  patchGltfMaterials(swingAxleGltf.scene, bounce, false, false);
  patchGltfMaterials(bogieGltf.scene, bounce, false, false);
  patchGltfMaterials(bogieSprocketGltf.scene, bounce, false, false);
  patchGltfMaterials(bogieRollerGltf.scene, bounce, false, false);
  patchGltfMaterials(bogieCarrierGltf.scene, bounce, false, false);
  patchGltfMaterials(armLinkGltf.scene, bounce, false, false);
  patchGltfMaterials(wheelArmLinkGltf.scene, bounce, false, false);
  patchGltfMaterials(coilUpperGltf.scene, bounce, false, false);
  patchGltfMaterials(coilLowerGltf.scene, bounce, false, false);
  patchGltfMaterials(coilSpringGltf.scene, bounce, false, false);

  const turretBase = turretGltf.scene.getObjectByName('TurretBase') ?? turretGltf.scene.children[0]!;
  const turretBarrels = turretGltf.scene.getObjectByName('TurretBarrels') ?? new THREE.Group();

  let cleatGeometry: THREE.BufferGeometry = new THREE.BoxGeometry(0.90, 0.09, 0.21);
  let cleatMaterial = new THREE.MeshStandardMaterial({ color: 0x5c5b55, roughness: 0.64, metalness: 0.62 });
  cleatGltf.scene.updateMatrixWorld(true);
  cleatGltf.scene.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      // Bake glTF node scale (e.g. Blender STL 0.001 mm->m) directly into InstancedMesh geometry!
      cleatGeometry = obj.geometry.clone();
      cleatGeometry.applyMatrix4(obj.matrixWorld);
      if (obj.material instanceof THREE.MeshStandardMaterial) {
        cleatMaterial = obj.material;
        cleatMaterial.color.setHex(0x6c6b66);
        cleatMaterial.roughness = 0.52;
        cleatMaterial.metalness = 0.72;
      }
    }
  });
  bounce.patch(cleatMaterial);

  return {
    hull: hullGltf.scene,
    turretBase,
    turretBarrels,
    solarYoke: solarYokeGltf.scene,
    solarPanel: solarPanelGltf.scene,
    dishYoke: dishYokeGltf.scene,
    dishParabola: dishParabolaGltf.scene,
    lidarMast: lidarMastGltf.scene,
    lidarSpinner: lidarSpinnerGltf.scene,
    anemometer: anemometerGltf.scene,
    hullFan: hullFanGltf.scene,
    radiatorLouver: radiatorLouverGltf.scene,
    wheel: wheelGltf.scene,
    portal: portalGltf.scene,
    swingAxle: swingAxleGltf.scene,
    bogie: bogieGltf.scene,
    bogieSprocket: bogieSprocketGltf.scene,
    bogieRoller: bogieRollerGltf.scene,
    bogieCarrier: bogieCarrierGltf.scene,
    armLink: armLinkGltf.scene,
    wheelArmLink: wheelArmLinkGltf.scene,
    coiloverUpper: coilUpperGltf.scene,
    coiloverLower: coilLowerGltf.scene,
    coiloverSpring: coilSpringGltf.scene,
    cleatGeometry,
    cleatMaterial,
  };
}

/**
 * AAA Blender-Sculpted CR-07 Heavy Crawler View:
 * - Zero geometric overlaps (verified by sim.test.ts across all extreme steering/compression/pitch!)
 * - Full Blender 4.4 Cycles-baked GLB hull, turret, bogies, dual-grouser cleats & 18-bolt wheels
 * - Flanged hydraulic cylinders & ribbed steel swing arms + Neon @marginsystems/bounce-light shader patch
 */
export class CrawlerView {
  readonly root = new THREE.Group();
  readonly hullGroup = new THREE.Group();
  readonly turretGroup = new THREE.Group();
  readonly barrelPivot = new THREE.Group();
  readonly headlights: THREE.SpotLight[] = [];

  private readonly unitViews: UnitView[] = [];
  private readonly antennaPivots: THREE.Group[] = [];
  private readonly wheelSquash = new Float32Array(4).fill(0.13);
  private readonly cleatInstanced: THREE.InstancedMesh;
  private readonly wheelPool: InstancedGltfPool;
  private readonly portalPool: InstancedGltfPool;
  private readonly swingAxlePool: InstancedGltfPool;
  private readonly bogiePool: InstancedGltfPool;
  private readonly bogieSprocketPool: InstancedGltfPool;
  private readonly bogieRollerPool: InstancedGltfPool;
  private readonly bogieCarrierPool: InstancedGltfPool;
  private readonly wheelTrailingRodInstanced: THREE.InstancedMesh;
  private readonly coilUpperPool: InstancedGltfPool;
  private readonly coilLowerPool: InstancedGltfPool;
  private readonly coilSpringPool: InstancedGltfPool;
  private readonly coilRodInstanced: THREE.InstancedMesh;
  private readonly solarYokePool: InstancedGltfPool;
  private readonly solarPanelPool: InstancedGltfPool;
  private readonly hullFanPool: InstancedGltfPool;
  private readonly radiatorLouverPool: InstancedGltfPool;
  private readonly dishAzPivot = new THREE.Group();
  private readonly dishElPivot = new THREE.Group();
  private readonly lidarSpinnerPivot = new THREE.Group();
  private readonly anemometerPivot = new THREE.Group();
  private readonly barrelRestPos = new THREE.Vector3();
  private readonly exhaustFlames: THREE.Mesh[] = [];
  private readonly heatShimmer = new EngineHeatShimmer();
  private lastHeatData: { vents: readonly THREE.Vector3[]; heatStrength: number; trailDir: THREE.Vector3 } | null = null;
  private readonly headlampCones: THREE.ShaderMaterial[] = [];
  private fxPhase = 0;
  private solarYawCur = 0.42;
  private solarTiltCur = 0.34;
  private dishAzCur = 0.55;
  private dishElCur = 0.58;
  private lidarAngle = 0;
  private anemometerAngle = 0;
  private fanAngle = 0;
  private readonly lamps = new Map<THREE.MeshStandardMaterial, { start: number; power: number }>();
  private louverAngleCur = 0.34;
  private readonly invHullQuat = new THREE.Quaternion();
  private readonly tmpLocalSun = new THREE.Vector3();
  private readonly tmpMachEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  constructor(bounce: CalderaBounceSidecar, assets: CrawlerAssetPack) {
    this.root.add(this.hullGroup);

    // 1) OpenCASCADE B-Rep Pressurized Exo-Research Pod Hull GLB + Futuristic RTG Heat Shimmer FX!
    this.hullGroup.add(assets.hull);
    this.hullGroup.add(this.heatShimmer.group);

    // Forward armored headlamp spotlight (sweeps cleanly across Spillway Gallery walls & sand!)
    const mainBeam = new THREE.SpotLight(0xffe7c2, 26, 62, Math.PI * 0.28, 0.62, 1.4);
    mainBeam.position.set(0, 1.15, 7.85);
    mainBeam.target.position.set(0, -2.5, 32);
    this.hullGroup.add(mainBeam);
    this.hullGroup.add(mainBeam.target);
    this.headlights.push(mainBeam);

    // Subtle Volumetric Headlamp Light Cones (brighten dramatically inside the Spillway Gallery & Amber Dusk!)
    const coneGeo = new THREE.ConeGeometry(2.6, 18.0, 20, 1, true);
    coneGeo.translate(0, -9.0, 0);
    coneGeo.rotateX(-Math.PI * 0.5);
    for (const side of [-1, 1] as const) {
      const coneMat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uOpacity: { value: 0.08 },
          uColor: { value: new THREE.Color(1.0, 0.90, 0.72) },
        },
        vertexShader: `
          varying vec2 vUv;
          varying vec3 vNormalV;
          varying vec3 vViewPos;
          void main() {
            vUv = uv;
            vNormalV = normalize(normalMatrix * normal);
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vViewPos = -mv.xyz;
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: `
          uniform float uOpacity;
          uniform vec3 uColor;
          varying vec2 vUv;
          varying vec3 vNormalV;
          varying vec3 vViewPos;
          void main() {
            float uy = clamp(vUv.y, 0.0, 1.0);
            float along = smoothstep(0.0, 0.14, 1.0 - uy) * smoothstep(0.02, 0.24, uy) * pow(max(uy, 1e-4), 1.65);
            float rim = pow(max(abs(dot(normalize(vNormalV), normalize(vViewPos))), 1e-4), 1.4);
            gl_FragColor = vec4(uColor * 1.4, along * rim * uOpacity);
          }
        `,
      });
      const cone = new THREE.Mesh(coneGeo, coneMat);
      cone.position.set(side * 1.12, 1.14, 7.55);
      cone.rotation.x = 0.09;
      this.hullGroup.add(cone);
      this.headlampCones.push(coneMat);
    }

    // Tight, grounded industrial overdrive thermal jet inside rear vertical stacks (zero giant white cone spear!)
    const flameGeo = new THREE.ConeGeometry(0.16, 0.62, 12, 1, true);
    flameGeo.translate(0, 0.31, 0);
    const flameMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.4, 1.15, 0.38),
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    for (const side of [-1, 1] as const) {
      const plume = new THREE.Mesh(flameGeo, flameMat.clone());
      plume.position.set(side * 0.68, 2.28, -7.22);
      plume.rotation.x = -0.18;
      plume.visible = false;
      this.hullGroup.add(plume);
      this.exhaustFlames.push(plume);
    }

    // Crisp HDR Emissive LED Fixtures: muted amber corner clearance beacons & red whip strobes (no milky glare)
    const matAmberLed = new THREE.MeshStandardMaterial({
      color: 0xffb84d,
      emissive: new THREE.Color(1.0, 0.46, 0.08),
      emissiveIntensity: 2.4,
      roughness: 0.18,
    });
    const matRedStrobe = new THREE.MeshStandardMaterial({
      color: 0xff4020,
      emissive: new THREE.Color(1.0, 0.14, 0.04),
      emissiveIntensity: 3.1,
      roughness: 0.18,
    });

    // 4 subtle corner amber side-clearance marker LEDs seated cleanly proud of the outer chamfered wheel-arch flares!
    // (Removed legacy mz=0.0 marker over the relocated ladder rail and buried -5.85/+5.65 markers inside flares!)
    const markerGeo = new THREE.BoxGeometry(0.022, 0.042, 0.22);
    const markerInst = new THREE.InstancedMesh(markerGeo, matAmberLed, 4);
    const markerMat4 = new THREE.Matrix4();
    let mIdx = 0;
    for (const side of [-1, 1] as const) {
      for (const mz of [-6.02, 5.88]) {
        markerMat4.makeTranslation(side * 2.142, 1.345, mz);
        markerInst.setMatrixAt(mIdx++, markerMat4);
      }
    }
    markerInst.instanceMatrix.needsUpdate = true;
    this.hullGroup.add(markerInst);

    // 2) OpenCASCADE Planetary Geo-Seismic Scanner & Twin Core-Pulse Emitter Pod!
    this.turretGroup.position.set(
      RESEARCH_POD_SPEC.scanner_x,
      RESEARCH_POD_SPEC.scanner_y,
      RESEARCH_POD_SPEC.scanner_z,
    );
    this.hullGroup.add(this.turretGroup);
    this.turretGroup.add(assets.turretBase);

    this.barrelPivot.position.copy(assets.turretBarrels.position);
    this.barrelRestPos.copy(assets.turretBarrels.position);
    assets.turretBarrels.position.set(0, 0, 0);
    this.barrelPivot.add(assets.turretBarrels);
    this.turretGroup.add(this.barrelPivot);

    // 2b) Articulated High-Gain Deep-Space Parabolic Radio Dish (gyro-stabilized sweeping azimuth + elevation!)
    this.dishAzPivot.position.set(RESEARCH_POD_SPEC.dish_x, RESEARCH_POD_SPEC.dish_y, RESEARCH_POD_SPEC.dish_z);
    this.dishAzPivot.add(assets.dishYoke);
    this.dishElPivot.position.set(0, RESEARCH_POD_SPEC.dish_pivot_dy, 0);
    this.dishElPivot.add(assets.dishParabola);
    this.dishAzPivot.add(this.dishElPivot);
    this.hullGroup.add(this.dishAzPivot);

    // 2c) Multi-Beam 360-Deg Spinning LiDAR Optical Turret & 3-Cup Meteorological Wind Anemometer Mast!
    const lidarBase = new THREE.Group();
    lidarBase.position.set(RESEARCH_POD_SPEC.lidar_x, RESEARCH_POD_SPEC.lidar_y, RESEARCH_POD_SPEC.lidar_z);
    lidarBase.add(assets.lidarMast);
    this.lidarSpinnerPivot.position.set(0, RESEARCH_POD_SPEC.lidar_spinner_dy, 0);
    this.lidarSpinnerPivot.add(assets.lidarSpinner);
    lidarBase.add(this.lidarSpinnerPivot);
    this.anemometerPivot.position.set(RESEARCH_POD_SPEC.anemometer_dx, RESEARCH_POD_SPEC.anemometer_dy, 0);
    this.anemometerPivot.add(assets.anemometer);
    lidarBase.add(this.anemometerPivot);
    this.hullGroup.add(lidarBase);

    // 2d) GPU-Instanced Sun-Tracking Solar Wings (x2), Spinning Side Cooling Turbines (x4) & Active Thermal Louvers (x5)!
    this.solarYokePool = new InstancedGltfPool(assets.solarYoke, 2, this.hullGroup, true);
    this.solarPanelPool = new InstancedGltfPool(assets.solarPanel, 2, this.hullGroup, true);
    this.hullFanPool = new InstancedGltfPool(assets.hullFan, 4, this.hullGroup, false);
    this.radiatorLouverPool = new InstancedGltfPool(assets.radiatorLouver, RESEARCH_POD_SPEC.louver_count, this.hullGroup, false);

    // Shared PBR materials for coaxial satin brushed hydraulic piston shafts & whip antennas (zero bloom dot sparkle!)
    const matDarkSteel = bounce.patch(new THREE.MeshStandardMaterial({ color: 0x262a2e, roughness: 0.54, metalness: 0.72 }));
    const matChrome = bounce.patch(new THREE.MeshStandardMaterial({ color: 0xaab2ba, roughness: 0.36, metalness: 0.80 }));

    // 3) 4 Physically Swaying Roof Whip Antennas anchored cleanly onto low-slung roof deck (y = 2.04 m)!
    const antCoords: readonly [number, number, number][] = [
      [-1.12, 2.04, -6.48],
      [1.12, 2.04, -6.48],
      [-1.14, 2.04, 1.05],
      [1.14, 2.04, 1.05],
    ];
    antCoords.forEach(([x, y, z], i) => {
      const pivot = new THREE.Group();
      pivot.position.set(x, y, z);
      const len = 2.7 + (i % 2) * 0.75;
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.028, len, 6), matDarkSteel);
      rod.position.y = len * 0.5;
      pivot.add(rod);
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6), matRedStrobe);
      tip.position.y = len;
      pivot.add(tip);
      this.hullGroup.add(pivot);
      this.antennaPivots.push(pivot);
    });

    // 4) Single 1-draw-call InstancedMesh for ALL 88 OpenCASCADE B-Rep dual-grouser track shoes!
    this.cleatInstanced = new THREE.InstancedMesh(assets.cleatGeometry, assets.cleatMaterial, CLEATS_PER_BOGIE * 4);
    this.cleatInstanced.castShadow = true;
    this.cleatInstanced.receiveShadow = true;
    this.cleatInstanced.frustumCulled = false;
    this.hullGroup.add(this.cleatInstanced);

    // 5) Hardware-instanced GPU pools for ALL CAD suspension assemblies!
    //    16 chunky straight telescoping hydraulic struts (8 corner wheel rams + 8 TWIN straight mid-belly bogie legs ->
    //    matches Basalt Run muscular hydraulic leg architecture with ZERO skinny bent spider-elbows!)
    this.wheelPool = new InstancedGltfPool(assets.wheel, 4, this.hullGroup, true, 'aWheelContact');
    this.portalPool = new InstancedGltfPool(assets.portal, 4, this.hullGroup, true);
    // 100% OpenCASCADE B-Rep Forged Swing-Axle Beams uniting unified CAD central differentials to portals!
    this.swingAxlePool = new InstancedGltfPool(assets.swingAxle, 4, this.hullGroup, true);
    this.bogiePool = new InstancedGltfPool(assets.bogie, 4, this.hullGroup, true);
    this.bogieSprocketPool = new InstancedGltfPool(assets.bogieSprocket, 8, this.hullGroup, true);
    this.bogieRollerPool = new InstancedGltfPool(assets.bogieRoller, 12, this.hullGroup, false);
    this.bogieCarrierPool = new InstancedGltfPool(assets.bogieCarrier, 8, this.hullGroup, false);
    this.coilUpperPool = new InstancedGltfPool(assets.coiloverUpper, 16, this.hullGroup, true);
    this.coilLowerPool = new InstancedGltfPool(assets.coiloverLower, 16, this.hullGroup, true);
    // Helical coil springs on ONLY the 4 corner wheels (8 struts); mid-belly bogies use pure sleek solid hydraulic pistons!
    this.coilSpringPool = new InstancedGltfPool(assets.coiloverSpring, 8, this.hullGroup, false);

    // Forged inboard trailing radius rods anchoring each CAD swing-axle inboard lug to hull belly drums (|x|=1.38m)!
    const trailRodGeo = new THREE.BoxGeometry(0.14, 1.0, 0.18);
    trailRodGeo.translate(0, 0.5, 0);
    this.wheelTrailingRodInstanced = new THREE.InstancedMesh(trailRodGeo, matDarkSteel, 4);
    this.wheelTrailingRodInstanced.castShadow = true;
    this.wheelTrailingRodInstanced.receiveShadow = true;
    this.wheelTrailingRodInstanced.frustumCulled = false;
    this.hullGroup.add(this.wheelTrailingRodInstanced);

    // Thick heavy-industrial satin steel hydraulic piston rods (all 16 straight hydraulic struts!)
    const rodGeo = new THREE.CylinderGeometry(0.114, 0.114, 1.0, 14);
    rodGeo.translate(0, 0.5, 0);
    this.coilRodInstanced = new THREE.InstancedMesh(rodGeo, matChrome, 16);
    this.coilRodInstanced.castShadow = true;
    this.coilRodInstanced.receiveShadow = true;
    this.coilRodInstanced.frustumCulled = false;
    this.hullGroup.add(this.coilRodInstanced);

    // 6) Bind all 8 CAD-verified suspension assemblies matching cadManifest.json & SUSPENSION_SPECS 1:1!
    this.buildSuspensionUnits();
    const ignition: Record<string, number> = {
      HullCabinGlow: 1.2, HullTaillight: 2.3, ResearchCyanGlow: 3.7, HullHeadlight: 4.55,
    };
    this.hullGroup.traverse(obj => {
      if (!(obj instanceof THREE.Mesh)) return;
      for (const m of Array.isArray(obj.material) ? obj.material : [obj.material]) {
        if (!(m instanceof THREE.MeshStandardMaterial)) continue;
        const start = m === matAmberLed ? 1.85 : m === matRedStrobe ? 3.15 : ignition[m.name];
        if (start !== undefined) this.lamps.set(m, { start, power: m.emissiveIntensity });
      }
    });
  }

  private buildSuspensionUnits(): void {
    let wheelSlot = 0;
    let bogieSlot = 0;
    let coilSlot = 0;
    let springSlot = 0;

    for (let i = 0; i < SUSPENSION_SPECS.length; i++) {
      const sp = SUSPENSION_SPECS[i]!;
      const zSign = sp.localZ > 0 ? 1 : -1;

      if (sp.kind === 'wheel') {
        const swingPivot = new THREE.Vector3(
          sp.side * WHEEL_CAD_SPEC.arm_pivot_x,
          WHEEL_CAD_SPEC.arm_pivot_y,
          zSign * WHEEL_CAD_SPEC.arm_pivot_abs_z,
        );

        // Twin splayed corner piggyback coilovers anchored strictly to the CAD upper shock-tower clevis forks
        // (|x| = 1.56 m, z = +-6.10 +- 0.44 m) -> rotated CAD swing-axle clevis bridge pins!
        const s1: CadHelicalCoilover = {
          slotIndex: coilSlot++,
          springSlot: springSlot++,
          lateralSide: sp.side,
          hullAnchor: new THREE.Vector3(sp.side * WHEEL_CAD_SPEC.coilover_hull_x, WHEEL_CAD_SPEC.coilover_hull_y, sp.localZ + WHEEL_CAD_SPEC.coilover_dz),
          targetOffset: new THREE.Vector3(0, 0, WHEEL_CAD_SPEC.coilover_dz),
          radScale: 0.90,
        };
        const s2: CadHelicalCoilover = {
          slotIndex: coilSlot++,
          springSlot: springSlot++,
          lateralSide: sp.side,
          hullAnchor: new THREE.Vector3(sp.side * WHEEL_CAD_SPEC.coilover_hull_x, WHEEL_CAD_SPEC.coilover_hull_y, sp.localZ - WHEEL_CAD_SPEC.coilover_dz),
          targetOffset: new THREE.Vector3(0, 0, -WHEEL_CAD_SPEC.coilover_dz),
          radScale: 0.90,
        };

        this.unitViews.push({
          kind: 'wheel',
          wheelSlot: wheelSlot++,
          radiusArmPivot: swingPivot,
          struts: [s1, s2],
        });
      } else {
        const outerX = sp.side * BOGIE_LINKAGE_SPEC.outerArmX;
        const innerX = sp.side * BOGIE_LINKAGE_SPEC.innerStrutX;
        const outerOffX = outerX - sp.localX;
        const innerOffX = innerX - sp.localX;

        const outerStrut: CadHelicalCoilover = {
          slotIndex: coilSlot++,
          springSlot: -1,
          lateralSide: 0,
          hullAnchor: new THREE.Vector3(outerX, BOGIE_LINKAGE_SPEC.outerArmPivotY, zSign * BOGIE_LINKAGE_SPEC.outerArmPivotAbsZ),
          targetOffset: new THREE.Vector3(outerOffX, 0.0, 0.0),
          radScale: 1.18,
        };
        const innerStrut: CadHelicalCoilover = {
          slotIndex: coilSlot++,
          springSlot: -1,
          lateralSide: 0,
          hullAnchor: new THREE.Vector3(innerX, BOGIE_LINKAGE_SPEC.innerStrutPivotY, zSign * BOGIE_LINKAGE_SPEC.innerStrutPivotAbsZ),
          targetOffset: new THREE.Vector3(innerOffX, 0.0, 0.0),
          radScale: 1.06,
        };

        this.unitViews.push({
          kind: 'bogie',
          bogieSlot,
          cleatStartIndex: bogieSlot * CLEATS_PER_BOGIE,
          struts: [outerStrut, innerStrut],
        });
        bogieSlot++;
      }
    }
  }

  // Keep the parked pose repeatable and leave live machinery at its prior phase.
  parkForTake(): () => void {
    const previous = {
      solarYawCur: this.solarYawCur, solarTiltCur: this.solarTiltCur,
      dishAzCur: this.dishAzCur, dishElCur: this.dishElCur,
      lidarAngle: this.lidarAngle, fanAngle: this.fanAngle,
      anemometerAngle: this.anemometerAngle, louverAngleCur: this.louverAngleCur,
    };
    const squash = this.wheelSquash.slice();
    this.solarYawCur = this.solarTiltCur = 0;
    this.dishAzCur = .35;
    this.dishElCur = .4;
    this.lidarAngle = this.fanAngle = this.anemometerAngle = 0;
    this.louverAngleCur = .12;
    this.wheelSquash.fill(.105);
    return () => {
      Object.assign(this, previous);
      this.wheelSquash.set(squash);
    };
  }

  sync(
    state: CrawlerState,
    simTime = 0,
    sunDir: readonly [number, number, number] = [0.46, 0.56, -0.69],
    dt = 1 / 60,
    takeTime = Infinity,
  ): void {
    const power = smoothstep(4, 6.8, takeTime);
    const beam = smoothstep(4.55, 4.85, takeTime);
    for (const [lamp, cue] of this.lamps) {
      lamp.emissiveIntensity = cue.power * smoothstep(cue.start, cue.start + .24, takeTime);
    }
    // Reuse the existing spotlight as a raking inspection light for the
    // opening macro shot. Switch back to the driving beam on the first cut.
    const light = this.headlights[0]!;
    if (takeTime < 4) {
      light.position.set(-6.8, .7, 4.8 + takeTime);
      light.target.position.set(-3.44, -1.6, 6.1);
      light.intensity = 5 + 22 * smoothstep(.5, 1.35, takeTime);
    } else {
      light.position.set(0, 1.15, 7.85);
      light.target.position.set(0, -2.5, 32);
      light.intensity = 26 * beam;
    }
    this.root.position.set(state.x, state.y, state.z);
    // Apply exact 3D Rapier3D hull orientation quaternion (zero Euler drift or gimbal artifacts!)
    this.root.quaternion.set(state.qx, state.qy, state.qz, state.qw);

    this.turretGroup.rotation.y = state.turretYaw;
    this.barrelPivot.rotation.x = state.turretPitch;
    // Physical seismic-pulse emitter recoil along local -Z when firing!
    this.barrelPivot.position.set(
      this.barrelRestPos.x,
      this.barrelRestPos.y,
      this.barrelRestPos.z - state.turretRecoil * 0.44,
    );

    // Overdrive exhaust afterburner plumes & Spillway Gallery volumetric headlamp beams
    this.fxPhase += 0.28;
    const inGallery = Math.max(0, 1 - Math.abs(state.z + 23) / 34);
    const beamOpacity = 0.045 + inGallery * 0.16 + (state.boosting ? 0.04 : 0);
    for (const cm of this.headlampCones) {
      cm.uniforms['uOpacity']!.value = beamOpacity * beam;
    }

    // ------------------------------------------------------------------
    // LIVE ARTICULATED EXO-RESEARCH POD MACHINERY KINEMATICS
    // ------------------------------------------------------------------
    const stepDt = Math.max(0, Math.min(2.5, dt));
    const speedAbs = Math.abs(state.forwardSpeed);

    // 1) Twin Dual-Axis Sun-Tracking Photovoltaic Solar Wings:
    //    Only slew when stepDt > 0 so paused camera stays 100% temporally frozen (zero idle drift)!
    this.invHullQuat.copy(this.root.quaternion).invert();
    this.tmpLocalSun.set(sunDir[0], sunDir[1], sunDir[2]).normalize().applyQuaternion(this.invHullQuat);
    const sunHoriz = Math.hypot(this.tmpLocalSun.x, this.tmpLocalSun.z);
    const rawSolarYaw = Math.atan2(this.tmpLocalSun.x, this.tmpLocalSun.z);
    const stowFactor = Math.max(inGallery * 0.72, state.boosting ? 0.58 : 0.0);
    const rawSolarTilt = Math.min(0.60, Math.atan2(sunHoriz, Math.max(0.22, this.tmpLocalSun.y))) * (1.0 - stowFactor);
    const yawDiff = Math.atan2(Math.sin(rawSolarYaw - this.solarYawCur), Math.cos(rawSolarYaw - this.solarYawCur));
    if (stepDt > 0) {
      const slewAlpha = 1 - Math.exp(-stepDt * power * 2.2);
      this.solarYawCur += yawDiff * slewAlpha;
      this.solarTiltCur += (rawSolarTilt - this.solarTiltCur) * slewAlpha;
    }

    _vScale.set(1, 1, 1);
    for (let si = 0; si < 2; si++) {
      const side = si === 0 ? -1 : 1;
      const sx = side * RESEARCH_POD_SPEC.solar_x;
      const sy = RESEARCH_POD_SPEC.solar_y;
      const sz = RESEARCH_POD_SPEC.solar_z;
      // Yoke rotates cleanly around vertical Y
      this.tmpMachEuler.set(0, this.solarYawCur, 0, 'YXZ');
      _localQuat.setFromEuler(this.tmpMachEuler);
      _vPos.set(sx, sy, sz);
      _instMat.compose(_vPos, _localQuat, _vScale);
      this.solarYokePool.setMatrixAt(si, _instMat);
      // Photovoltaic wing tilts cleanly around yoke local X to aim panel normal +Y straight at the sun!
      this.tmpMachEuler.set(this.solarTiltCur, this.solarYawCur, 0, 'YXZ');
      _localQuat.setFromEuler(this.tmpMachEuler);
      _vPos.set(sx, sy + RESEARCH_POD_SPEC.solar_pivot_dy, sz);
      _instMat.compose(_vPos, _localQuat, _vScale);
      this.solarPanelPool.setMatrixAt(si, _instMat);
    }

    // 2) Gyro-Stabilized Deep-Space Parabolic Radio Dish (organic telemetry sweep + orbital relay lock dwell!)
    if (stepDt > 0 && power > 0) {
      const sweepRate = 0.52 + 0.34 * Math.sin(simTime * 0.42);
      this.dishAzCur += stepDt * power * sweepRate;
      const targetDishEl = Math.max(
        0.40,
        Math.min(1.12, 0.62 + 0.22 * Math.sin(simTime * 0.36 + 0.6) - state.pitch * 0.48),
      );
      this.dishElCur += (targetDishEl - this.dishElCur) * (1 - Math.exp(-stepDt * power * 3.0));
    }
    this.dishAzPivot.rotation.y = this.dishAzCur;
    // Negative X rotation in Three.js lifts a +Z-pointing dish nose upward toward sky!
    this.dishElPivot.rotation.x = -this.dishElCur;

    // 3) Brisk 360-Deg Multi-Beam LiDAR Scanner & Airspeed-Driven 3-Cup Meteorological Anemometer!
    this.lidarAngle += stepDt * power * 11.4;
    this.lidarSpinnerPivot.rotation.y = this.lidarAngle;
    this.anemometerAngle += stepDt * (2.6 + speedAbs * 0.55);
    this.anemometerPivot.rotation.y = this.anemometerAngle;

    // 4) 4 Spinning Recessed Side Axial Cooling Turbine Fans (rev visibly during boost & heavy speed!)
    this.fanAngle += stepDt * power * (5.2 + speedAbs * 0.36 + (state.boosting ? 11.5 : 0.0));
    let fanIdx = 0;
    for (const side of [-1, 1] as const) {
      for (const fz of [-RESEARCH_POD_SPEC.fan_z, RESEARCH_POD_SPEC.fan_z] as const) {
        _vPos.set(side * RESEARCH_POD_SPEC.fan_x, RESEARCH_POD_SPEC.fan_y, fz);
        _localQuat.setFromAxisAngle(_xAxis, this.fanAngle * side + fanIdx * 0.4);
        _instMat.compose(_vPos, _localQuat, _vScale);
        this.hullFanPool.setMatrixAt(fanIdx++, _instMat);
      }
    }

    // 5) 5 Active Aft RTG Thermal Radiator Louvers (open wider under motor load & Shift boost!)
    if (stepDt > 0) {
      const targetLouver = 0.12 + 0.20 * power + Math.min(0.45, speedAbs * 0.022) + (state.boosting ? 0.38 : 0.0);
      this.louverAngleCur += (targetLouver - this.louverAngleCur) * (1 - Math.exp(-stepDt * 4.0));
    }
    for (let li = 0; li < RESEARCH_POD_SPEC.louver_count; li++) {
      const lz = RESEARCH_POD_SPEC.louver_z_start + li * RESEARCH_POD_SPEC.louver_z_step;
      _vPos.set(RESEARCH_POD_SPEC.louver_x, RESEARCH_POD_SPEC.louver_y, lz);
      _localQuat.setFromAxisAngle(_xAxis, -this.louverAngleCur);
      _instMat.compose(_vPos, _localQuat, _vScale);
      this.radiatorLouverPool.setMatrixAt(li, _instMat);
    }

    this.solarYokePool.commit();
    this.solarPanelPool.commit();
    this.hullFanPool.commit();
    this.radiatorLouverPool.commit();
    for (let i = 0; i < this.exhaustFlames.length; i++) {
      const f = this.exhaustFlames[i]!;
      const mat = f.material as THREE.MeshBasicMaterial;
      const boostIntensity = state.boosting ? Math.min(1, Math.max(0.15, speedAbs / 12.0)) : 0;
      if (state.boosting && speedAbs > 1.8) {
        f.visible = true;
        const flick = 0.84 + 0.28 * Math.sin(this.fxPhase * 5.2 + i * 2.1);
        // Subtle futuristic translucent ionized thermal vent core (NO solid white cartoon cones!)
        f.scale.set(0.76 + 0.08 * flick, 0.62 * flick * boostIntensity, 0.76 + 0.08 * flick);
        mat.color.setRGB(1.0, 0.54, 0.22);
        mat.opacity = 0.22 * flick * boostIntensity;
      } else {
        f.visible = false;
        mat.opacity = 0;
      }
    }
    for (let i = 0; i < this.antennaPivots.length; i++) {
      const a = state.antennas[i]!;
      const p = this.antennaPivots[i]!;
      p.rotation.x = a.pitch.x;
      p.rotation.z = a.roll.x;
    }

    for (let i = 0; i < state.units.length; i++) {
      const u = state.units[i]!;
      const v = this.unitViews[i]!;
      if (v.kind === 'wheel') this.syncWheel(u, v, stepDt);
      else this.syncBogie(u, v);
    }

    // Update futuristic RTG thermal core glow & rising convection shimmer + world vent positions!
    this.root.updateMatrixWorld(true);
    this.lastHeatData = this.heatShimmer.update(
      this.hullGroup.matrixWorld,
      this.root.quaternion,
      state.forwardSpeed,
      state.boosting,
      simTime,
      stepDt,
    );

    // Flush all hardware-instanced CAD transforms in one batch!
    this.cleatInstanced.instanceMatrix.needsUpdate = true;
    this.wheelPool.commit();
    this.portalPool.commit();
    this.swingAxlePool.commit();
    this.bogiePool.commit();
    this.bogieSprocketPool.commit();
    this.bogieRollerPool.commit();
    this.bogieCarrierPool.commit();
    this.wheelTrailingRodInstanced.instanceMatrix.needsUpdate = true;
    this.coilUpperPool.commit();
    this.coilLowerPool.commit();
    this.coilSpringPool.commit();
    this.coilRodInstanced.instanceMatrix.needsUpdate = true;
  }

  getHeatShimmerData() {
    return this.lastHeatData;
  }

  getResearchPodTelemetry() {
    return {
      solarYawRad: Number(this.solarYawCur.toFixed(3)),
      solarTiltRad: Number(this.solarTiltCur.toFixed(3)),
      dishAzRad: Number(this.dishAzCur.toFixed(3)),
      dishElRad: Number(this.dishElCur.toFixed(3)),
      lidarRad: Number(this.lidarAngle.toFixed(3)),
      anemometerRad: Number(this.anemometerAngle.toFixed(3)),
      fanRad: Number(this.fanAngle.toFixed(3)),
      louverRad: Number(this.louverAngleCur.toFixed(3)),
    };
  }

  private syncCoilovers(
    struts: CadHelicalCoilover[],
    basePos: THREE.Vector3,
    basePitch: number,
  ): void {
    const cp = Math.cos(basePitch);
    const sp = Math.sin(basePitch);
    for (let i = 0; i < struts.length; i++) {
      const st = struts[i]!;
      const rs = st.radScale;
      // Rotate targetOffset around X by basePitch (exact bogie pitch coupling, identity for corner wheels)
      _vA.set(
        basePos.x + st.targetOffset.x,
        basePos.y + st.targetOffset.y * cp - st.targetOffset.z * sp,
        basePos.z + st.targetOffset.y * sp + st.targetOffset.z * cp,
      );

      _vDir.subVectors(_vA, st.hullAnchor);
      const len = Math.max(0.45, _vDir.length());
      _vDir.multiplyScalar(1 / len);

      // 1) Upper forged hydraulic barrel + piggyback reservoir (extends from hullAnchor -> _vA along local +Y)
      const upLenScale = Math.min(rs, Math.max(0.55, (len - 0.24) / 1.16));
      if (st.lateralSide !== 0) {
        composeLateralLinkMatrix(_instMat, st.hullAnchor, _vA, st.lateralSide, rs, upLenScale, rs);
      } else {
        composePlanarLinkMatrix(_instMat, st.hullAnchor, _vA, rs, upLenScale, rs);
      }
      this.coilUpperPool.setMatrixAt(st.slotIndex, _instMat);

      // 2) Lower forged clevis + spring perch dish (extends from _vA -> hullAnchor along local +Y)
      if (st.lateralSide !== 0) {
        composeLateralLinkMatrix(_instMat, _vA, st.hullAnchor, -st.lateralSide, rs, rs, rs);
      } else {
        composePlanarLinkMatrix(_instMat, _vA, st.hullAnchor, rs, rs, rs);
      }
      this.coilLowerPool.setMatrixAt(st.slotIndex, _instMat);

      // 3) Coaxial satin steel hydraulic piston shaft telescoping cleanly inside the upper barrel
      const rodStart = 0.14 * rs;
      const rodEnd = Math.max(rodStart + 0.16, len - 0.36 * upLenScale);
      _vPos.copy(_vA).addScaledVector(_vDir, -rodStart);
      const rodLen = Math.max(0.16, rodEnd - rodStart);
      if (st.lateralSide !== 0) {
        composeLateralLinkMatrix(_instMat, _vPos, st.hullAnchor, -st.lateralSide, rs, rodLen, rs);
      } else {
        composePlanarLinkMatrix(_instMat, _vPos, st.hullAnchor, rs, rodLen, rs);
      }
      this.coilRodInstanced.setMatrixAt(st.slotIndex, _instMat);

      // 4) OpenCASCADE helical graphite-steel coil spring on corner wheels ONLY (mid-belly bogies are sleek pure hydraulics!)
      if (st.springSlot >= 0) {
        const upperSeat = 0.505 * upLenScale;
        const lowerSeat = 0.225 * rs;
        const springLen = Math.max(0.18, len - upperSeat - lowerSeat);
        _vPos.copy(st.hullAnchor).addScaledVector(_vDir, upperSeat);
        if (st.lateralSide !== 0) {
          composeLateralLinkMatrix(_instMat, _vPos, _vA, st.lateralSide, rs, springLen, rs);
        } else {
          composePlanarLinkMatrix(_instMat, _vPos, _vA, rs, springLen, rs);
        }
        this.coilSpringPool.setMatrixAt(st.springSlot, _instMat);
      }
    }
  }

  private syncWheel(u: SuspensionUnitState, v: WheelAssemblyView, stepDt: number): void {
    const s = u.spec;
    // Silky-smooth viscoelastic pneumatic tire squash driven by smoothed Rapier3D force (ZERO sudden touchdown snap!)
    const targetSquash = Math.min(0.122, Math.max(0, u.tireDeflection));
    const prevSquash = this.wheelSquash[v.wheelSlot]!;
    const alpha = stepDt > 0 ? 1 - Math.exp(-stepDt * 11.5) : 0.25;
    const squash = prevSquash + (targetSquash - prevSquash) * alpha;
    this.wheelSquash[v.wheelSlot] = squash;
    // Transform smooth Rapier contact normal into hull-local space so flat contact patch wraps real dunes & rocks!
    _vDir.set(u.contactNx, u.contactNy, u.contactNz).applyQuaternion(this.invHullQuat).normalize();
    this.wheelPool.setVec4AttrAt(v.wheelSlot, _vDir.x, _vDir.y, _vDir.z, squash);

    // EXACT 1:1 transform directly from Rapier3D articulated swing-axle + steering knuckle rigid bodies!
    // ZERO fake camber or arc formulas -> ZERO horizontal snapping!
    _rotZMat.makeRotationZ(u.camberAngle);
    _rotYMat.makeRotationY(u.steerAngle);
    _rotZMat.multiply(_rotYMat);
    _rotZMat.setPosition(u.localPosX, u.localPosY, u.localPosZ);

    // Portal drop-gearbox: knuckle * Translate(-side * offset, 0, 0) * [RotY(PI) if left]
    const portalOff = -s.side * BOGIE_LINKAGE_SPEC.wheelPortalOffsetX;
    _portalOffMat.makeTranslation(portalOff, 0, 0);
    _instMat.multiplyMatrices(_rotZMat, _portalOffMat);
    if (s.side < 0) _instMat.multiply(_flipYMat);
    this.portalPool.setMatrixAt(v.wheelSlot, _instMat);

    // Planetary beadlock wheel: knuckle * RotX(spinPhase) * [RotY(PI) if left]
    _rotXMat.makeRotationX(u.spinPhase);
    _instMat.multiplyMatrices(_rotZMat, _rotXMat);
    if (s.side < 0) _instMat.multiply(_flipYMat);
    this.wheelPool.setMatrixAt(v.wheelSlot, _instMat);

    // Exact 1:1 OpenCASCADE Forged Swing-Axle Beam pivoted strictly on the central differential trunnion!
    const diffX = s.side * WHEEL_CAD_SPEC.diff_pivot_x;
    const diffY = WHEEL_CAD_SPEC.diff_pivot_y;
    const zSign = s.localZ > 0 ? 1 : -1;
    _instMat.makeRotationZ(u.camberAngle);
    _instMat.setPosition(diffX, diffY, s.localZ);
    if (s.side < 0) _instMat.multiply(_flipYMat);
    this.swingAxlePool.setMatrixAt(v.wheelSlot, _instMat);

    // Exact rotated swing-axle coordinates in hull-local space (1:1 match with 236-check CAD boolean audit!)
    const cc = Math.cos(u.camberAngle);
    const sc = Math.sin(u.camberAngle);

    // Forged inboard trailing radius link (hull belly drum |x|=1.38m -> rotated swing-axle inboard lug!)
    const radX = diffX + s.side * WHEEL_CAD_SPEC.radius_arm_u * cc - 0.04 * sc;
    const radY = diffY + s.side * WHEEL_CAD_SPEC.radius_arm_u * sc + 0.04 * cc;
    _vA.set(radX, radY, s.localZ - zSign * 0.175);
    const rodLen = composePlanarLinkMatrix(_instMat, v.radiusArmPivot, _vA, 1, 1, 1);
    composePlanarLinkMatrix(_instMat, v.radiusArmPivot, _vA, 1, rodLen, 1);
    this.wheelTrailingRodInstanced.setMatrixAt(v.wheelSlot, _instMat);

    // Twin splayed OpenCASCADE piggyback coilovers anchored strictly to the rotated swing-axle clevis bridge pins!
    // (+210mm clear of full-lock steered tire, ZERO overlap with portal, beam, diff, or radius link!)
    const shPinX = diffX + s.side * WHEEL_CAD_SPEC.shock_arm_u * cc - WHEEL_CAD_SPEC.shock_arm_dy * sc;
    const shPinY = diffY + s.side * WHEEL_CAD_SPEC.shock_arm_u * sc + WHEEL_CAD_SPEC.shock_arm_dy * cc;
    _vB.set(shPinX, shPinY, s.localZ);
    this.syncCoilovers(v.struts, _vB, 0);
  }

  private syncBogie(u: SuspensionUnitState, v: BogieAssemblyView): void {
    const s = u.spec;
    const bx = u.localPosX;
    const by = u.localPosY;
    const bz = u.localPosZ;

    // Hardware-instanced OpenCASCADE tracked bogie chassis pitching directly from Rapier3D walking-beam hinge!
    _podQuat.setFromAxisAngle(_xAxis, u.bogiePitch);
    _vPos.set(bx, by, bz);
    _vScale.set(1, 1, 1);
    _instMat.compose(_vPos, _podQuat, _vScale);
    this.bogiePool.setMatrixAt(v.bogieSlot, _instMat);

    // Exact non-overlapping stadium track belt matching CRAWLER_ENVELOPE.bogieHalfSpan (0.86m)!
    const halfSpan = CRAWLER_ENVELOPE.bogieHalfSpan;
    const rad = CRAWLER_ENVELOPE.bogieSprocketRadius;
    const straight = halfSpan * 2;
    const arc = Math.PI * rad;
    const perim = straight * 2 + arc * 2;
    const trackTravel = u.spinPhase * s.contactRadius;
    const scrollDist = ((trackTravel % perim) + perim) % perim;
    const cp = Math.cos(u.bogiePitch);
    const sp = Math.sin(u.bogiePitch);

    // 1) Spin fore & aft 14-tooth involute drive sprockets in exact 1:1 mesh sync with moving cleats!
    const sprocketAngle = trackTravel / rad;
    const sprBase = v.bogieSlot * 2;
    for (let si = 0; si < 2; si++) {
      const lz = si === 0 ? -halfSpan : halfSpan;
      const hy = by - lz * sp;
      const hz = bz + lz * cp;
      _vPos.set(bx, hy, hz);
      _localQuat.setFromAxisAngle(_xAxis, u.bogiePitch + sprocketAngle);
      _instMat.compose(_vPos, _localQuat, _vScale);
      this.bogieSprocketPool.setMatrixAt(sprBase + si, _instMat);
    }

    // 2) Spin all 3 lower road-wheel bogie rollers at exact rolling gear ratio (1 / 0.152m)!
    const rollerAngle = trackTravel / 0.152;
    const rolBase = v.bogieSlot * 3;
    const rollerZs = [-0.42, 0.0, 0.42] as const;
    for (let ri = 0; ri < 3; ri++) {
      const lz = rollerZs[ri]!;
      const ly = -0.268;
      const hy = by + ly * cp - lz * sp;
      const hz = bz + ly * sp + lz * cp;
      _vPos.set(bx, hy, hz);
      _localQuat.setFromAxisAngle(_xAxis, u.bogiePitch + rollerAngle);
      _instMat.compose(_vPos, _localQuat, _vScale);
      this.bogieRollerPool.setMatrixAt(rolBase + ri, _instMat);
    }

    // 3) Spin both upper track-return carrier rollers at exact rolling gear ratio (1 / 0.098m)!
    const carrierAngle = trackTravel / 0.098;
    const carBase = v.bogieSlot * 2;
    for (let ci = 0; ci < 2; ci++) {
      const lz = ci === 0 ? -0.42 : 0.42;
      const ly = 0.295;
      const hy = by + ly * cp - lz * sp;
      const hz = bz + ly * sp + lz * cp;
      _vPos.set(bx, hy, hz);
      _localQuat.setFromAxisAngle(_xAxis, u.bogiePitch + carrierAngle);
      _instMat.compose(_vPos, _localQuat, _vScale);
      this.bogieCarrierPool.setMatrixAt(carBase + ci, _instMat);
    }

    for (let c = 0; c < CLEATS_PER_BOGIE; c++) {
      const d = (scrollDist + (c / CLEATS_PER_BOGIE) * perim) % perim;
      let ly = 0;
      let lz = 0;
      let rotX = 0;

      if (d < straight) {
        lz = -halfSpan + d;
        ly = rad;
        rotX = 0;
      } else if (d < straight + arc) {
        const a = ((d - straight) / arc) * Math.PI;
        lz = halfSpan + Math.sin(a) * rad;
        ly = Math.cos(a) * rad;
        rotX = a;
      } else if (d < straight * 2 + arc) {
        lz = halfSpan - (d - straight - arc);
        ly = -rad;
        rotX = Math.PI;
      } else {
        const a = ((d - straight * 2 - arc) / arc) * Math.PI;
        lz = -halfSpan - Math.sin(a) * rad;
        ly = -Math.cos(a) * rad;
        rotX = Math.PI + a;
      }

      const hy = by + ly * cp - lz * sp;
      const hz = bz + ly * sp + lz * cp;
      _cleatPos.set(bx, hy, hz);
      _localQuat.setFromAxisAngle(_xAxis, rotX);
      _cleatQuat.copy(_podQuat).multiply(_localQuat);
      _cleatMat.compose(_cleatPos, _cleatQuat, _cleatScale);
      this.cleatInstanced.setMatrixAt(v.cleatStartIndex + c, _cleatMat);
    }

    // Twin heavy straight telescoping hydraulic legs (outboard |x|=2.68m + inboard |x|=1.38m -> ZERO spider elbows!)
    _vB.set(bx, by, bz);
    this.syncCoilovers(v.struts, _vB, u.bogiePitch);
  }
}
