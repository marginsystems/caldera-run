import {DataTexture, MeshStandardMaterial, RepeatWrapping, Texture, TextureLoader} from 'three';
import type {PickMap} from '../gi/terrainLighting.ts';

const flat = new DataTexture(new Uint8Array([128,128,255,255]),1,1);
flat.needsUpdate = true;
const steel = {value:flat as Texture};
const relief = {value:0};

export async function loadSteel(pick:PickMap) {
  const texture = await new TextureLoader().loadAsync(String(pick('steel-normal.webp',new URL('./steel-normal.webp',import.meta.url))));
  texture.flipY = false; // row zero is tangent v=0 in the generator
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.anisotropy = 16;
  steel.value = texture;
  const start = performance.now();
  function fade() {
    relief.value = Math.min(1,(performance.now()-start)/600);
    if (relief.value < 1) requestAnimationFrame(fade);
  }
  fade();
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
        vec3 n = normalize(vArmorLocalNorm);
        vec3 w = pow(abs(n),vec3(4.));
        w /= dot(w,vec3(1.));
        vec3 p = vArmorLocalPos;
        vec2 x = steelSlope(vec2(p.z,-p.y));
        vec2 y = steelSlope(p.xz);
        vec2 z = steelSlope(vec2(p.x,-p.y));
        vec3 slope = w.x*vec3(0.,-x.y,x.x)+w.y*vec3(y.x,0.,y.y)+w.z*vec3(z.x,-z.y,0.);
        normal = normalize(vSteelToView*(n+uRelief*(slope-n*dot(n,slope))));
      }`);
  };
}
