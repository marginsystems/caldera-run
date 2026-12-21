import {Data3DTexture, HalfFloatType, LinearFilter, Mesh, MeshStandardMaterial, type Object3D, Vector3} from 'three';

function texture(data:Uint16Array, x:number, y:number, z:number) {
  const map = new Data3DTexture(data,x,y,z);
  map.type = HalfFloatType;
  map.minFilter = map.magFilter = LinearFilter;
  map.needsUpdate = true;
  return map;
}

export function bindSkyProbes(...roots:Object3D[]) {
  const volume = {value:texture(new Uint16Array(4),1,1,1)};
  const weights = new Vector3();
  let loaded = false;
  let fade = 0;
  const seen = new Set<MeshStandardMaterial>();
  for (const root of roots) root.traverse(node=>{
    if (!(node instanceof Mesh)) return;
    for (const m of Array.isArray(node.material)?node.material:[node.material]) {
      if (!(m instanceof MeshStandardMaterial)||seen.has(m)) continue;
      seen.add(m);
      const prior = m.onBeforeCompile.bind(m);
      const key = m.customProgramCacheKey();
      m.customProgramCacheKey = ()=>key+'-cycles-volume';
      m.onBeforeCompile = (shader,renderer)=>{
        prior(shader,renderer);
        shader.uniforms.cyclesVolume = volume;
        shader.uniforms.cyclesWeights = {value:weights};
        shader.fragmentShader = 'uniform highp sampler3D cyclesVolume;\nuniform vec3 cyclesWeights;\n'+
          shader.fragmentShader.replace('#include <lights_fragment_begin>',`
          #include <lights_fragment_begin>
          #if defined(RE_IndirectDiffuse)
          if (dot(cyclesWeights,vec3(1.)) > 0.) {
            vec3 pos = cameraPosition - vViewPosition * mat3(viewMatrix);
            vec2 grid = clamp((pos.xz + vec2(120.,220.))/8.,vec2(0.),vec2(30.,110.));
            vec3 uv = vec3(grid.x+.5,.5,grid.y+.5)/vec3(31.,25.,111.);
            float ground = texture(cyclesVolume,uv).r;
            float level = clamp((pos.y-ground-.55)/3.,0.,3.);
            vec3 N = normal * mat3(viewMatrix);
            vec3 fill = vec3(0.);
            for(int layer=0;layer<3;layer++) {
              if(cyclesWeights[layer] <= 0.) continue;
              uv.y = (1.5+level+8.*float(layer))/25.;
              vec4 a = texture(cyclesVolume,uv);
              vec4 b = texture(cyclesVolume,uv+vec3(0.,4./25.,0.));
              vec3 tint = max(b.rgb,vec3(0.))/max(dot(b.rgb,vec3(.2126,.7152,.0722)),.015);
              float facing = max(0.,dot(N,a.xyz)/max(length(a.xyz),.001));
              fill += cyclesWeights[layer]*(vec3(b.a)+tint*a.a*facing);
            }
            // Replace a share of hemisphere fill. Live shadowed sun and
            // local worker bounce remain separate from this broad field.
            irradiance = irradiance*(1.-.32*dot(cyclesWeights,vec3(1.)))+.32*fill;
          }
          #endif`);
      };
    }
  });
  return {
    async load() {
      const response = await fetch(new URL('./cycles-volume.bin',import.meta.url),{priority:'low'});
      if (!response.ok) throw new Error('Probe download failed');
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength !== 31*25*111*8) throw new Error('Incomplete Cycles volume');
      volume.value = texture(new Uint16Array(bytes),31,25,111);
      loaded = true;
    },
    update(dt:number, sky:readonly number[], enabled:boolean) {
      if (loaded) fade = Math.min(1,fade+dt);
      weights.fromArray(sky).multiplyScalar(enabled?fade:0);
    },
  };
}
