import * as T from 'three';
import { ContactShade, shadeHeader, applyShade } from './contactShade.ts';
import type { CalderaBounceSidecar } from '../gi/calderaBounce.ts';
import { fbm2 } from '../sim/math.ts';
import {
  buildTerrainTrimeshData, spineSlopeX, spineX, TERRAIN_MESH_SPEC, WORLD_BOUNDS,
} from '../sim/worldLayout.ts';
import cad from '../vehicle/cadManifest.json' with { type: 'json' };

// Share the exact positions and diagonals with the physics grid. Read curvature
// from adjacent cells instead of evaluating the terrain again for every normal.
export function terrainGeometry() {
  const { vertices, indices } = buildTerrainTrimeshData();
  const mesh = new T.BufferGeometry();
  const pos = new T.BufferAttribute(vertices, 3);
  mesh.setAttribute('position', pos);
  mesh.setIndex(new T.BufferAttribute(indices, 1));
  mesh.computeVertexNormals();

  const { segX, segZ } = TERRAIN_MESH_SPEC;
  const stride = segX + 1;
  const bed = new T.BufferAttribute(new Float32Array(vertices.length), 3);
  mesh.setAttribute('bed', bed);
  for (let row = 0; row <= segZ; row++) {
    const z = pos.getZ(row * stride);
    const center = spineX(z);
    const lateral = 1 / Math.hypot(1, spineSlopeX(z));
    for (let col = 0; col <= segX; col++) {
      const i = row * stride + col;
      const x = pos.getX(i);
      const across = col === 0 || col === segX ? 0 : pos.getY(i-1) + pos.getY(i+1) - 2 * pos.getY(i);
      const along = row === 0 || row === segZ ? 0 : pos.getY(i-stride) + pos.getY(i+stride) - 2 * pos.getY(i);
      // Signed distance to the worn trail, wind field shared with terrainSurfaceAt,
      // and local concavity (positive where stones and dust tend to collect).
      bed.setXYZ(i, (x - center) * lateral, fbm2(x * .055 + 11.2, z * .055 - 6.7, 3), .25 * (across + along));
    }
  }
  return mesh;
}

// Each strip reuses the first 110 rows of indices. The view of each
// attribute overlaps its neighbour by one row of identical seam normals.
export function terrainStrips(source: T.BufferGeometry) {
  const { segX, segZ } = TERRAIN_MESH_SPEC;
  const stride = segX + 1;
  const height = Math.min(110, Math.floor(65535 / stride) - 1);
  if (height < 1) throw new Error('Terrain rows exceed the 16-bit strip limit');
  const indices = new T.Uint16BufferAttribute(source.index!.array.subarray(0, height * segX * 6), 1);
  const parts: T.BufferGeometry[] = [];
  for (let row = 0; row < segZ; row += height) {
    const strip = new T.BufferGeometry();
    const rows = Math.min(height, segZ - row);
    for (const [name, attr] of Object.entries(source.attributes)) {
      const floats = stride * attr.itemSize;
      const view = attr.array.subarray(row * floats, (row + rows + 1) * floats);
      strip.setAttribute(name, new T.BufferAttribute(view, attr.itemSize, attr.normalized));
    }
    strip.setIndex(indices);
    strip.setDrawRange(0, rows * segX * 6);
    strip.computeBoundingSphere();
    parts.push(strip);
  }
  return parts;
}

// One lossless, two-layer texture for all geology detail. Array slices have
// independent mip chains and wrapping, including along projection seams.
export async function loadGeology(url: string) {
  const response = await fetch(url);
  if (!response.ok || !response.body) throw Error('Could not load terrain detail');
  const stream = response.body.pipeThrough(new DecompressionStream('gzip'));
  const data = new Uint8Array(await new Response(stream).arrayBuffer());
  if (data.length !== 2 * 1024 * 1024 * 4) throw Error('Incomplete terrain detail');
  const layers = new T.DataArrayTexture(data, 1024, 1024, 2);
  layers.generateMipmaps = true;
  layers.minFilter = T.LinearMipmapLinearFilter;
  layers.magFilter = T.LinearFilter;
  return layers;
}

// All projections use the same signed UV axes as their tangent-space offsets.
// Project the combined offset onto the geometric tangent plane once. The
// unperturbed normal already includes Three's inverse scale for instanced slabs.
const relief = /* glsl */ `
uniform sampler2D uRockTex, uSandTex;
uniform highp sampler2DArray uGeology;
uniform sampler2D uTerrainGi;
uniform vec2 uWorldMin, uWorldSize;
uniform float uCyclesGiEnabled;

struct Grain {
  vec3 tilt;
  float tone;
  float roughness;
};

vec3 axisWeight(vec3 n) {
  vec3 w = n * n;
  w *= w;
  return w / max(w.x + w.y + w.z, .0001);
}
vec2 tangentTilt(vec2 rg) {
  vec2 xy = rg * 2.0 - 1.0;
  return xy * inversesqrt(max(1.0 - dot(xy, xy), .24));
}
Grain fracture(vec3 p, vec3 w) {
  vec4 x = texture(uGeology, vec3(p.zy, 0.));
  vec4 y = texture(uGeology, vec3(p.xz, 0.));
  vec4 z = texture(uGeology, vec3(p.xy, 0.));
  vec2 tx = tangentTilt(x.rg) * w.x;
  vec2 ty = tangentTilt(y.rg) * w.y;
  vec2 tz = tangentTilt(z.rg) * w.z;
  vec2 surface = x.ba * w.x + y.ba * w.y + z.ba * w.z;
  return Grain(vec3(ty.x + tz.x, tx.y + tz.y, tx.x + ty.y), surface.x, surface.y);
}
vec3 rockMass(vec3 p, vec3 w) {
  return texture2D(uRockTex,p.zy).rgb * w.x
       + texture2D(uRockTex,p.xz).rgb * w.y
       + texture2D(uRockTex,p.xy).rgb * w.z;
}
vec3 applyTilt(vec3 n, vec3 tilt) {
  return normalize(n + (tilt - n * dot(n, tilt)));
}
vec2 lightUV(vec3 p) {
  return clamp((p.xz - uWorldMin) / uWorldSize, vec2(.001), vec2(.999));
}
float fieldHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
// Value and analytical slope for metre-scale fractures. This keeps their
// normal response independent of camera distance and display resolution.
vec3 fieldSlope(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 df = 6.0*f*(1.0-f);
  f = f*f*(3.0 - 2.0*f);
  float a = fieldHash(i), b = fieldHash(i+vec2(1,0));
  float c = fieldHash(i+vec2(0,1)), d = fieldHash(i+vec2(1,1));
  vec2 edge = mix(vec2(a,c),vec2(b,d),f.x);
  return vec3(mix(edge.x,edge.y,f.y), df * vec2(mix(b-a,d-c,f.y),edge.y-edge.x));
}
float field(vec2 p) {
  return fieldSlope(p).x;
}
`;

const groundHeader = /* glsl */ `
varying vec3 vBed;
uniform sampler2D uAlternateLight, uSteppeLight;
uniform vec3 uLightWeights;
uniform float uTime;
uniform float uWheelOffset;
`;

const groundSurface = /* glsl */ `
vec3 p = vBounceWorld;
vec3 n = normalize(normal * mat3(viewMatrix));
vec3 w = axisWeight(n);
vec3 block = rockMass(p / 13.7, w);
Grain stone = fracture(p / 2.7, w);

// The loose surface follows the prevailing wind. Blend a second, oblique
// patch into the shoulders so distinctive stones don't repeat in a grid.
mat2 wind = mat2(.8, -.6, .6, .8);
vec2 windUV = wind * p.xz;
float oxide = field(p.xz * .038 + vec2(3.6, -.42));
float broken = field(p.xz * .29 + p.y * .21);
vec4 grit = texture(uGeology, vec3(p.xz / 3.0, 1.));
vec4 talus = texture(uGeology, vec3(windUV / 4.3 + vec2(.16,.32), 1.));
vec2 eddy = vec2(1.6 * oxide, 1.2 * vBed.y + .68 * broken);
vec3 ripple = texture2D(uSandTex, (windUV + eddy) / 14.0).rgb;
float gritMix = smoothstep(.28, .73, vBed.y + (block.r - .5) * .48);
vec2 grains = mix(tangentTilt(grit.rg), tangentTilt(talus.rg) * wind, gritMix);
vec2 dust = mix(grit.ba, talus.ba, gritMix);

// Wind deposits ochre fines in shallow hollows. Exposed slopes retain
// darker plates, with rust weathering following the bedding planes.
float slope = 1.0 - clamp(n.y, 0.0, 1.0);
float shelf = 1.0 - smoothstep(.022, .195, slope);
float wash = clamp(vBed.z * 2.7, -.45, .45);
float bedLine = p.y * .51 + oxide * 2.1 + block.g * .66;
float seam = smoothstep(.70, .96, .5 + .5 * sin(bedLine * 3.6 + broken * 1.1));
float plate = clamp(block.r * .64 + stone.tone * .62 - .13, 0.0, 1.0);
vec3 lava = mix(vec3(.046,.050,.068), vec3(.246,.191,.163), smoothstep(.04, .93, plate));
lava *= mix(vec3(.81,.90,1.05), vec3(1.49,1.05,.77), .72 * oxide + .28 * seam);

// Two broad, faded wheelways at CR-07's actual track width mark the route.
// Vary both edges with wind drift, and let rock and water interrupt the ruts.
float shoulder = abs(vBed.x + .64 * (oxide - .5) + .35 * (broken - .5));
float lane = 1.0 - smoothstep(4.9, 9.3, shoulder + (ripple.b - .5) * .56);
float path = abs(shoulder - uWheelOffset);
float rut = (1.0 - smoothstep(.38, 1.04, path + (dust.x - .5) * .38))
  * shelf * smoothstep(.17, .59, vBed.y + broken * .25);
float gallery = (1.0 - smoothstep(20.,32.,abs(p.z+23.))) * (1.0 - smoothstep(8.5,13.8,abs(p.x+4.)));
float reef = (1.0 - smoothstep(-124.,-104.,p.z)) * smoothstep(-178.,-156.,p.z);
float shore = reef * (1.0 - smoothstep(-1.65,-.35,p.y));
float soft = vBed.y + wash + (broken - .5) * .42 + (ripple.r - .5) * .15;
float deposit = soft + .31 * lane + .18 * rut + .26 * (.5 - plate) + .29 * (dust.x - .5);
float loose = max(gallery * .8, shelf * smoothstep(.39, .68, deposit));
float drift = smoothstep(.28, .86, .61 * oxide + .34 * soft + .05 * ripple.g);
vec3 sand = mix(vec3(.264,.123,.075), vec3(.51,.33,.20), drift);
sand *= mix(.58, 1.46, dust.x) * (.97 + .064 * ripple.r);
sand *= (1.0 + lane * .14 - rut * .30);
vec3 albedo = mix(lava, sand, loose);
albedo *= 1.0 - max(wash, 0.0) * .36;

// Keep the gallery's porous margins and the reef's waterline continuous.
roughnessFactor = clamp(mix(stone.roughness, dust.y, loose) + rut * .03, .48, .98);
vec3 gritTilt = vec3(grains.x, 0., grains.y) * (.85 - rut * .30);
vec3 groundN = applyTilt(n, mix(stone.tilt * .78, gritTilt, loose));
if (gallery > 0. || reef > 0.) {
  float flatBed = 1.0 - smoothstep(.015,.085,slope);
  float seep = .62 * field(p.xz * .14 + vec2(-1.3,5.2)) + .24 * broken + .14 * ripple.g;
  float puddle = max(gallery * flatBed * smoothstep(.50,.65,seep),
                     reef * flatBed * (1.0 - smoothstep(-1.78,-1.10,p.y)));
  float damp = max(gallery * flatBed * smoothstep(.36,.55,seep), shore);
  albedo *= mix(vec3(1.), vec3(.64,.63,.62), damp);
  albedo *= mix(vec3(1.), vec3(.5,.55,.57), puddle);
  albedo *= mix(vec3(1.), vec3(.63,.72,.76), shore);
  roughnessFactor = mix(mix(roughnessFactor,.34,damp*.8), .145, puddle);
  vec2 rip = vec2(sin(p.x * 5.2 + p.z * 3.1 + uTime * 2.4),
                  cos(p.z * 4.8 - p.x * 2.7 + uTime * 2.1)) * .014;
  groundN = normalize(mix(groundN, vec3(rip.x, 1., rip.y), puddle));
}
normal = normalize(mat3(viewMatrix) * groundN);

vec2 uvGI = lightUV(p);
vec4 indirect = texture2D(uTerrainGi, uvGI);
indirect.rgb *= uLightWeights.x;
if (uLightWeights.y > 0.) indirect.rgb += uLightWeights.y * texture2D(uAlternateLight, uvGI).rgb;
if (uLightWeights.z > 0.) indirect.rgb += uLightWeights.z * texture2D(uSteppeLight, uvGI).rgb;
float occlusion = mix(1., clamp(.51 + indirect.a * .51, .51, 1.0), uCyclesGiEnabled);
diffuseColor.rgb = albedo * occlusion;
totalEmissiveRadiance += diffuseColor.rgb * indirect.rgb * uCyclesGiEnabled * .62;
`;

// The tops of the mesas collect windblown material. Eroded bands run
// through neighbouring rock faces at a common elevation, including the arch.
const wallSurface = /* glsl */ `
vec3 p = vBounceWorld;
vec3 n = normalize(normal * mat3(viewMatrix));
vec3 w = axisWeight(n);
vec3 mass = rockMass(p / 26.0, w);
Grain grain = fracture(p / 2.7, w);
float weather = field(p.xz * .034 + p.y * .017);
float bedLine = p.y * .55 + weather * 2.15 + mass.g * 1.3;
float cleft = smoothstep(.76,.99,.5 + .5 * sin(bedLine * 3.4 + mass.b));
float rust = smoothstep(.24,.8,weather * .6 + (.5 + .5 * sin(bedLine)) * .4);
// Vertical joints cut across the horizontal strata. Fade the grooves below
// pixel scale, leaving the broader weathering on the exposed columns.
vec3 joint = fieldSlope(p.xz * .38 + p.y * vec2(.021,-.032));
float fault = joint.x - .50 + (mass.b - .5) * .08;
float wall = 1.0 - smoothstep(.35,.89,abs(n.y));
float split = wall * (1.0 - smoothstep(.008,.077,abs(fault)))
                   * (1.0 - smoothstep(.045,.20,fwidth(fault)));
vec2 cut = joint.yz * (-.76 * split * clamp(fault * 90., -1., 1.) + .26 * wall);
vec3 face = mix(vec3(.065,.072,.094), vec3(.314,.181,.106), rust);
face *= (.34 + .71 * mass.r + .58 * grain.tone + .18 * joint.x);
face *= (1.0 - cleft * .29) * (1.0 - split * .53);
float dust = smoothstep(.49,.96,n.y) * smoothstep(.21,.65,mass.b);
diffuseColor.rgb = mix(face, vec3(.43,.263,.154), dust * .69);
roughnessFactor = clamp(grain.roughness + dust * .14, .51,.98);
normal = normalize(mat3(viewMatrix) * applyTilt(n,grain.tilt * .82 + vec3(cut.x,0.,cut.y)));
`;

const chipSurface = /* glsl */ `
vec3 p = vBounceWorld;
vec3 n = normalize(normal * mat3(viewMatrix));
Grain grain = fracture(p / 2.7, axisWeight(n));
vec3 stone = mix(vec3(.043,.045,.053),vec3(.265,.225,.184),grain.tone);
stone *= .58 + .77 * diffuseColor.rgb;
float foot = 1.0 - smoothstep(-.13,.18,vRockHeight);
float settled = .21 * smoothstep(.61,.95,n.y) + .53 * foot;
vec3 silt = vec3(.32,.185,.108) * (.72 + .55 * texture(uGeology, vec3(p.xz/3., 1.)).b);
float contact = clamp(.57 + texture2D(uTerrainGi,lightUV(p)).a * .44,.57,1.);
diffuseColor.rgb = mix(stone,silt,settled) * mix(1.,contact,uCyclesGiEnabled);
roughnessFactor = clamp(grain.roughness + settled * .12,.49,.98);
normal = normalize(mat3(viewMatrix) * applyTilt(n,grain.tilt * .89));
`;

export function geology(
  bounce: CalderaBounceSidecar, rock: T.Texture, sand: T.Texture, cycles: T.Texture,
  layers: T.Texture,
) {
  const contactShade = new ContactShade();
  const uniforms = {
    ...contactShade.uniforms,
    uRockTex: { value: rock }, uSandTex: { value: sand },
    uGeology: { value: layers },
    uTerrainGi: { value: cycles }, uAlternateLight: { value: cycles }, uSteppeLight: { value: cycles },
    uLightWeights: { value: new T.Vector3(1,0,0) }, uCyclesGiEnabled: { value: 1 },
    uTime: { value: 0 }, uWheelOffset: { value: cad.wheel.wheel_rest_x },
    uWorldMin: { value: new T.Vector2(WORLD_BOUNDS.minX, WORLD_BOUNDS.minZ) },
    uWorldSize: { value: new T.Vector2(WORLD_BOUNDS.maxX - WORLD_BOUNDS.minX, WORLD_BOUNDS.maxZ - WORLD_BOUNDS.minZ) },
  };
  function material(kind: 'terrain' | 'cliff' | 'outcrop', body: string) {
    const mat = new T.MeshStandardMaterial({ metalness: 0 });
    mat.customProgramCacheKey = () => 'caldera-' + kind;
    mat.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, uniforms);
      let vertex = '', assign = '', fragment = '';
      if (kind === 'terrain') {
        vertex = 'attribute vec3 bed; varying vec3 vBed;';
        assign = 'vBed = bed;';
        fragment = groundHeader;
      } else if (kind === 'outcrop') {
        fragment = vertex = 'varying float vRockHeight;';
        assign = 'vRockHeight = position.y;';
      }
      shader.vertexShader = vertex + '\n' + shader.vertexShader
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + assign);
      shader.fragmentShader = fragment + relief + shader.fragmentShader
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n{\n' + body + '\n}');
      if (kind !== 'cliff') {
        shader.fragmentShader = shadeHeader + shader.fragmentShader
          .replace('#include <aomap_fragment>', '#include <aomap_fragment>\n' + applyShade);
      }
    };
    // The bounce kit provides vBounceWorld on every receiver.
    return bounce.patch(mat);
  }
  return {
    uniforms, contactShade,
    terrain: material('terrain', groundSurface),
    wall: material('cliff', wallSurface),
    rock: material('outcrop', chipSurface),
  };
}
