import {DataTexture,LinearFilter,Mesh,MeshStandardMaterial, type Object3D,Vector3} from 'three';
import uri from './sky-probes.bin?url&inline';

// Six stacked layers, one radiance/direction pair per preset. Sample in
// world space so wheels, the pilot and scouts all see the local sky aperture.
export function bindSkyProbes(...roots:Object3D[]){
  const pixels=Uint8Array.from(atob(uri.split(',')[1]),c=>c.charCodeAt(0));
  const atlas=new DataTexture(pixels,31,111*6);
  atlas.minFilter=atlas.magFilter=LinearFilter;
  atlas.needsUpdate=true;
  const weights=new Vector3(1,0,0);
  const seen=new Set<MeshStandardMaterial>();
  for(const root of roots)root.traverse(node=>{
    if(!(node instanceof Mesh))return;
    for(const m of Array.isArray(node.material)?node.material:[node.material]){
      if(!(m instanceof MeshStandardMaterial)||seen.has(m))continue;
      seen.add(m);
      const prior=m.onBeforeCompile.bind(m);
      const key=m.customProgramCacheKey();
      m.customProgramCacheKey=()=>key+'-local-sky';
      m.onBeforeCompile=(shader,renderer)=>{
        prior(shader,renderer);
        shader.uniforms.apertureMap={value:atlas};
        shader.uniforms.apertureWeights={value:weights};
        shader.fragmentShader='uniform sampler2D apertureMap;\nuniform vec3 apertureWeights;\n'+
          shader.fragmentShader.replace('#include <lights_fragment_begin>',`
          #include <lights_fragment_begin>
          #if defined(RE_IndirectDiffuse)
            vec3 probePos = cameraPosition - vViewPosition * mat3(viewMatrix);
            vec2 grid = clamp((probePos.xz + vec2(120.,220.)) / 8.,vec2(0.),vec2(30.,110.));
            vec3 probeN = normal * mat3(viewMatrix);
            for(int layer=0;layer<3;layer++){
              vec2 uv = (grid + vec2(.5,.5+222.*float(layer)))/vec2(31.,666.);
              vec3 skyRGB = texture2D(apertureMap,uv).rgb;
              vec3 dir = texture2D(apertureMap,uv+vec2(0.,1./6.)).rgb*2.-1.;
              irradiance += skyRGB * apertureWeights[layer] * max(0.,dot(probeN,dir));
            }
          #endif`);
      };
    }
  });
  return weights;
}
