import {DataTexture, MeshStandardMaterial, RepeatWrapping, SRGBColorSpace, Texture, TextureLoader} from 'three';
import type {PickMap} from '../gi/terrainLighting.ts';

const flat = new DataTexture(new Uint8Array([128,128,255,255]),1,1);
flat.needsUpdate = true;
const steel = {value:flat as Texture};
const relief = {value:0};

const primer = new DataTexture(new Uint8Array([215,210,204,175]),1,1);
primer.needsUpdate = true;
export const coating = {value:primer as Texture};
export const coatStrength = {value:0};

// Both maps use the same physical scale, origin and local tangent frames.
async function tile(url:URL|string) {
  const texture = await new TextureLoader().loadAsync(String(url));
  texture.flipY = false; // row zero is tangent v=0 in the generator
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.anisotropy = 16;
  return texture;
}

function fadeIn(strength:{value:number}) {
  const start = performance.now();
  function fade() {
    strength.value = Math.min(1,(performance.now()-start)/600);
    if (strength.value < 1) requestAnimationFrame(fade);
  }
  fade();
}

export async function loadSteel(pick:PickMap) {
  // Each layer starts its own fade on arrival, even if the other is offline.
  const normal = tile(pick('steel-normal.webp',new URL('./steel-normal.webp',import.meta.url)))
    .then(map => { steel.value = map; fadeIn(relief); });
  const finish = tile(new URL('./field-finish.webp',import.meta.url))
    .then(map => { map.colorSpace = SRGBColorSpace; coating.value = map; fadeIn(coatStrength); });
  await Promise.all([
    normal.catch(error => console.warn('Using flat steel normals',error)),
    finish.catch(error => console.warn('Using primer paint',error)),
  ]);
}

// No UVs on the CAD meshes. Project the +Y tangent map in the same three
// local frames as the paint and blend slopes in the surface tangent plane.
const patched = new WeakSet<MeshStandardMaterial>();
export function steelRelief(material:MeshStandardMaterial) {
  if (patched.has(material)) return;
  patched.add(material);
  const prev = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => key+'-relief';
  material.onBeforeCompile = (shader,renderer) => {
    prev(shader,renderer);
    shader.uniforms.uSteel = steel;
    shader.uniforms.uRelief = relief;
    shader.vertexShader = 'varying mat3 vSteelToView;\n'+shader.vertexShader.replace(
      '#include <begin_vertex>', `#include <begin_vertex>
      vSteelToView = normalMatrix;
      #ifdef USE_INSTANCING
        // Match Three's inverse-transpose for rotated, non-sheared instances.
        mat3 basis = mat3(instanceMatrix);
        basis[0] /= max(dot(basis[0],basis[0]),1e-10);
        basis[1] /= max(dot(basis[1],basis[1]),1e-10);
        basis[2] /= max(dot(basis[2],basis[2]),1e-10);
        vSteelToView *= basis;
      #endif
      `);
    shader.fragmentShader = `
      varying mat3 vSteelToView;
      uniform sampler2D uSteel;
      uniform float uRelief;
      vec2 steelSlope(vec2 uv) {
        vec3 t = texture2D(uSteel,uv).rgb*2.-1.;
        return t.xy/max(t.z,.2);
      }
    ` + shader.fragmentShader.replace('#include <normal_fragment_maps>',`
      #include <normal_fragment_maps>
      if(uRelief > 0.) {
        vec3 n = coatNormal;
        vec3 w = coatWeights;
        vec3 p = vArmorLocalPos;
        vec2 x = steelSlope(vec2(p.z,-p.y));
        vec2 y = steelSlope(p.xz);
        vec2 z = steelSlope(vec2(p.x,-p.y));
        vec3 slope = w.x*vec3(0.,-x.y,x.x)+w.y*vec3(y.x,0.,y.y)+w.z*vec3(z.x,-z.y,0.);
        vec3 perturbed = vSteelToView*(n+uRelief*coatRelief*(slope-n*dot(n,slope)));
        // Keep back-facing panels consistent with Three's original normal.
        normal = normalize(perturbed) * (dot(normal,vSteelToView*n) < 0. ? -1. : 1.);
      }`);
  };
}
