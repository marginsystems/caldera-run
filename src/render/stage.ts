import {bright, photoShader} from './sky.ts';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { CopyShader } from 'three/examples/jsm/shaders/CopyShader.js';
import type { SunPreset } from '../gi/bounceGI.ts';

/**
 * Coastline-derived filmic color grading (toe density, shoulder highlight roll-off,
 * warm white balance, and chroma-preserving gamut compression) injected right after AgX.
 */
const COAST_GRADE_GLSL = /* glsl */ `
vec3 coastGrade(vec3 rgb) {
  const vec3 weights = vec3(0.2126, 0.7152, 0.0722);
  float y = dot(rgb, weights);
  // Dark cinematic Mars-Volcanic / Cool-Slate AgX filmic curve: deep moody shadows & rich compressed highlights!
  float toe = 1.0 - smoothstep(0.010, 0.36, y);
  float high = smoothstep(0.44, 0.95, y);
  float density = smoothstep(0.001, 0.055, y);
  float gain = mix(0.04, -0.16 * density, toe) - 0.18 * high;
  float level = clamp(y + gain * y * (1.0 - y), 0.0, 1.0);
  // Subtle split-tone cinematic color grade: deep cool blue-slate shadows vs dusty Martian-rust sunlit ridges!
  vec3 shadowTint = vec3(0.90, 0.96, 1.06);
  vec3 warmMidTint = vec3(1.055, 0.98, 0.92);
  vec3 tint = mix(shadowTint, warmMidTint, smoothstep(0.14, 0.64, y));
  vec3 adapted = rgb * mix(tint, vec3(1.0), high * 0.75);
  vec3 chroma = (adapted - dot(adapted, weights)) * (level / max(dot(adapted, weights), 0.00001));
  float limitHi = (1.0 - level) / max(max(chroma.r, chroma.g), max(chroma.b, 0.00001));
  float limitLo = -level / min(min(chroma.r, chroma.g), min(chroma.b, -0.00001));
  float saturation = mix(1.04, 0.88, high);
  float reach = min(limitHi, limitLo);
  float knee = reach * 0.78;
  float excess = max(saturation - knee, 0.0);
  float width = reach * 0.20;
  float amount = min(saturation, knee) + width * excess / max(width + excess, 0.00001);
  return vec3(level) + chroma * amount;
}
`;

function createCoastGradedOutput(): OutputPass {
  const output = new OutputPass();
  const anchor = 'AgXToneMapping( gl_FragColor.rgb )';
  if (output.material.fragmentShader.includes(anchor)) {
    output.material.fragmentShader = output.material.fragmentShader
      .replace('void main()', `${COAST_GRADE_GLSL}\nvoid main()`)
      .replace(anchor, `coastGrade(${anchor})`);
  }
  return output;
}

/** Guarded HDR high-pass prevents NaN bloom fireflies while preserving lush highlight roll-off */
function guardBloomHighPass(bloom: UnrealBloomPass): void {
  const frag = bloom.materialHighPassFilter.fragmentShader;
  const anchor = 'vec4 texel = texture2D( tDiffuse, vUv );';
  if (frag.includes(anchor)) {
    bloom.materialHighPassFilter.fragmentShader = frag.replace(
      anchor,
      `${anchor}\n  texel.rgb = clamp(max(texel.rgb, vec3(0.0)), vec3(0.0), vec3(18.0));`,
    );
    bloom.materialHighPassFilter.needsUpdate = true;
  }
}

/** Multisampled HalfFloat HDR scene pass with resolved hardware DepthTexture */
export class HdrScenePass {
  readonly depth = new THREE.DepthTexture(2, 2, THREE.UnsignedIntType);
  readonly target: THREE.WebGLRenderTarget;
  lastSceneCalls = 0;
  samples = 0;
  private disposed = false;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.Camera;
  constructor(scene: THREE.Scene, camera: THREE.Camera, samples: number) {
    this.scene = scene;
    this.camera = camera;
    this.target = new THREE.WebGLRenderTarget(2, 2, {
      depthTexture: this.depth,
      resolveDepthBuffer: true,
      resolveStencilBuffer: false,
      type: THREE.HalfFloatType,
      samples,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
  }

  shadowDirty = true;

  render(renderer: THREE.WebGLRenderer, verify: boolean): void {
    if (this.disposed) return;
    const previous = renderer.getRenderTarget();
    const prevAuto = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(this.target);
    renderer.clear(true, true, false);
    renderer.shadowMap.needsUpdate = this.shadowDirty;
    this.shadowDirty = false;
    if (verify) {
      const gl = renderer.getContext();
      this.samples = gl.getParameter(gl.SAMPLES);
    }
    const calls = renderer.info.render.calls;
    renderer.render(this.scene, this.camera);
    this.lastSceneCalls = renderer.info.render.calls - calls;

    renderer.setRenderTarget(previous);
    renderer.autoClear = prevAuto;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.target.dispose();
    this.depth.dispose();
  }
}

/** Fast, crisp screen-space GTAO + Poisson Denoise (complements our zero-cost Cycles-baked AO maps!) */
class DepthAoPass extends GTAOPass {
  private readonly scale: number;
  private readonly normals = new THREE.WebGLRenderTarget(2, 2, {
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    depthBuffer: false,
  });
  private readonly sceneColor: THREE.Texture;
  private readonly reconMat: THREE.ShaderMaterial;
  private readonly compMat: THREE.ShaderMaterial;
  private readonly quad: FullScreenQuad;
  private readonly savedColor = new THREE.Color();

  constructor(scene: THREE.Scene, camera: THREE.Camera, depth: THREE.DepthTexture, sceneColor: THREE.Texture, scale = 0.42) {
    super(scene, camera, 2, 2);
    this.sceneColor = sceneColor;
    this.scale = scale;
    this.gtaoRenderTarget.dispose();
    this.pdRenderTarget.dispose();
    this.gtaoRenderTarget = new THREE.WebGLRenderTarget(2, 2, { type: THREE.UnsignedByteType, depthBuffer: false });
    this.pdRenderTarget = new THREE.WebGLRenderTarget(2, 2, { type: THREE.UnsignedByteType, depthBuffer: false });
    if (this.pdMaterial.uniforms.tDiffuse) this.pdMaterial.uniforms.tDiffuse.value = this.gtaoRenderTarget.texture;

    this.reconMat = new THREE.ShaderMaterial({
      uniforms: { cameraDepth: { value: depth }, inverseProjection: { value: camera.projectionMatrixInverse } },
      vertexShader: CopyShader.vertexShader,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform highp sampler2D cameraDepth;
        uniform mat4 inverseProjection;
        float readD(ivec2 p, ivec2 dim) { return texelFetch(cameraDepth, clamp(p, ivec2(0), dim - 1), 0).r; }
        vec3 posAt(ivec2 p, float d, vec2 invDim) {
          vec2 ndc = (vec2(p) + 0.5) * invDim - 1.0;
          vec4 v = inverseProjection * vec4(ndc, d * 2.0 - 1.0, 1.0);
          return v.xyz / v.w;
        }
        vec3 tanAt(ivec2 p, ivec2 st, vec3 c, float d, ivec2 dim, vec2 invDim) {
          float l = readD(p - st, dim), r = readD(p + st, dim);
          return abs(2.0 * l - readD(p - 2 * st, dim) - d) < abs(2.0 * r - readD(p + 2 * st, dim) - d)
            ? c - posAt(p - st, l, invDim)
            : posAt(p + st, r, invDim) - c;
        }
        void main() {
          ivec2 dim = textureSize(cameraDepth, 0);
          ivec2 p = ivec2(vUv * vec2(dim));
          float d = readD(p, dim);
          if (d >= 0.9999) { gl_FragColor = vec4(0.5, 0.5, 1.0, 1.0); return; }
          vec2 invDim = 2.0 / vec2(dim);
          vec3 c = posAt(p, d, invDim);
          vec3 n = cross(tanAt(p, ivec2(1, 0), c, d, dim, invDim), tanAt(p, ivec2(0, 1), c, d, dim, invDim));
          vec3 nm = dot(n, n) > 1e-20 ? normalize(n) : vec3(0.0, 0.0, 1.0);
          gl_FragColor = vec4(nm * 0.5 + 0.5, 1.0);
        }
      `,
      depthTest: false,
      depthWrite: false,
    });

    this.compMat = new THREE.ShaderMaterial({
      uniforms: { tScene: { value: null }, tAo: { value: this.pdRenderTarget.texture }, intensity: { value: 0.65 } },
      vertexShader: CopyShader.vertexShader,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform sampler2D tScene;
        uniform sampler2D tAo;
        uniform float intensity;
        void main() {
          vec4 sc = texture2D(tScene, vUv);
          vec4 ao = texture2D(tAo, vUv);
          gl_FragColor = vec4(sc.rgb * mix(vec3(1.0), ao.rgb, intensity), sc.a);
        }
      `,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });

    this.quad = new FullScreenQuad(this.reconMat);
    this.setGBuffer(depth, this.normals.texture);
    this.updateGtaoMaterial({ radius: 0.92, distanceExponent: 1.5, thickness: 0.65, scale: 1.32, samples: 6, screenSpaceRadius: false });
    this.updatePdMaterial({ lumaPhi: 10, depthPhi: 0.35, normalPhi: 4, radius: 3, radiusExponent: 1.5, rings: 2, samples: 4 });
  }

  private runQuad(renderer: THREE.WebGLRenderer, mat: THREE.Material, target: THREE.WebGLRenderTarget | null, clearWhite: boolean): void {
    renderer.getClearColor(this.savedColor);
    const a = renderer.getClearAlpha();
    const ac = renderer.autoClear;
    renderer.setRenderTarget(target);
    renderer.autoClear = false;
    if (clearWhite) {
      renderer.setClearColor(0xffffff, 1);
      renderer.clear();
    }
    this.quad.material = mat;
    this.quad.render(renderer);
    renderer.autoClear = ac;
    renderer.setClearColor(this.savedColor, a);
  }

  override render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget): void {
    this.runQuad(renderer, this.reconMat, this.normals, false);
    const cam = this.camera as THREE.PerspectiveCamera;
    if (this.gtaoMaterial.uniforms.cameraNear) this.gtaoMaterial.uniforms.cameraNear.value = cam.near;
    if (this.gtaoMaterial.uniforms.cameraFar) this.gtaoMaterial.uniforms.cameraFar.value = cam.far;
    (this.gtaoMaterial.uniforms.cameraProjectionMatrix?.value as THREE.Matrix4 | undefined)?.copy(cam.projectionMatrix);
    (this.gtaoMaterial.uniforms.cameraProjectionMatrixInverse?.value as THREE.Matrix4 | undefined)?.copy(cam.projectionMatrixInverse);
    (this.gtaoMaterial.uniforms.cameraWorldMatrix?.value as THREE.Matrix4 | undefined)?.copy(cam.matrixWorld);
    this.runQuad(renderer, this.gtaoMaterial, this.gtaoRenderTarget, true);
    (this.pdMaterial.uniforms.cameraProjectionMatrixInverse?.value as THREE.Matrix4 | undefined)?.copy(cam.projectionMatrixInverse);
    this.runQuad(renderer, this.pdMaterial, this.pdRenderTarget, true);

    this.compMat.uniforms['tScene']!.value = this.sceneColor;
    this.runQuad(renderer, this.compMat, writeBuffer, false);
  }

  override setSize(w: number, h: number): void {
    const sw = Math.max(2, Math.round(w * this.scale));
    const sh = Math.max(2, Math.round(h * this.scale));
    this.normals.setSize(sw, sh);
    super.setSize(sw, sh);
  }

  override dispose(): void {
    super.dispose();
    this.gtaoMaterial.dispose();
    this.blendMaterial.dispose();
    this.quad.dispose();
    this.reconMat.dispose();
    this.compMat.dispose();
    this.normals.dispose();
  }
}

/** Shadow-Map Raymarched Volumetric Light Shafts + Canyon Aerial Perspective + Vignette */
function createVolumetricAirPass(depthTexture: THREE.DepthTexture): ShaderPass {
  const dummyShadow = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
  dummyShadow.compareFunction = THREE.LessEqualCompare;
  dummyShadow.needsUpdate = true;

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      tDiffuse: { value: null },
      tDepth: { value: depthTexture },
      uAirShadow: { value: dummyShadow },
      uAirEnabled: { value: 1.0 },
      uAirStrength: { value: 1.05 },
      uAirColor: { value: new THREE.Vector3(1.0, 0.80, 0.56) },
      uFogColor: { value: new THREE.Vector3(0.68, 0.65, 0.58) },
      uSkyHaze: { value: new THREE.Vector3(0.46, 0.52, 0.58) },
      uAirOrigin: { value: new THREE.Vector3() },
      uAirLightOrigin: { value: new THREE.Vector3() },
      uAirSun: { value: new THREE.Vector3(0.46, 0.56, -0.69) },
      uAirWorld: { value: new THREE.Matrix4() },
      uAirLight: { value: new THREE.Matrix4() },
      uVignette: { value: 0.36 },
      uTime: { value: 0 },
      // Real Screen-Space Futuristic RTG Engine Heat-Wave Refraction Distortion!
      // xy = screen UV of aft thermal vent, z = NDC depth [0..1], w = plume screen radius
      uHeatVent0: { value: new THREE.Vector4(-10, -10, 1, 0) },
      uHeatVent1: { value: new THREE.Vector4(-10, -10, 1, 0) },
      uHeatVent2: { value: new THREE.Vector4(-10, -10, 1, 0) },
      uHeatWind: { value: new THREE.Vector2(0, 1) },
      uHeatStrength: { value: 0.55 },
    },
    vertexShader: CopyShader.vertexShader,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform sampler2D tDiffuse;
      uniform highp sampler2D tDepth;
      uniform highp sampler2DShadow uAirShadow;
      uniform float uAirEnabled;
      uniform float uAirStrength;
      uniform vec3 uAirColor;
      uniform vec3 uFogColor;
      uniform vec3 uSkyHaze;
      uniform vec3 uAirOrigin;
      uniform vec3 uAirLightOrigin;
      uniform vec3 uAirSun;
      uniform mat4 uAirWorld;
      uniform mat4 uAirLight;
      uniform float uVignette;
      uniform float uTime;
      uniform vec4 uHeatVent0;
      uniform vec4 uHeatVent1;
      uniform vec4 uHeatVent2;
      uniform vec2 uHeatWind;
      uniform float uHeatStrength;

      float heatHash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }
      float heatNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(heatHash(i), heatHash(i + vec2(1.0, 0.0)), f.x),
          mix(heatHash(i + vec2(0.0, 1.0)), heatHash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }
      float heatPlumeMask(vec2 uv, float sceneDepth, vec4 vent, vec2 windDir) {
        if (vent.w <= 0.001) return 0.0;
        // STRICT background-only depth test (+0.0005 behind vent nozzle!) so ZERO rear-hull armor pixels EVER shimmer!
        float depthOk = smoothstep(vent.z + 0.0004, vent.z + 0.00065, sceneDepth);
        vec2 d = uv - vent.xy;
        vec2 upN = normalize(windDir);
        vec2 rightN = vec2(upN.y, -upN.x);
        float along = dot(d, upN);
        float across = abs(dot(d, rightN));
        float h = clamp(along / (vent.w * 2.60), 0.0, 1.0);
        // Start strictly ABOVE the nozzle lip (+0.10 * vent.w) so distortion rises cleanly into open air!
        float riseMask = smoothstep(0.08 * vent.w, 0.34 * vent.w, along) * (1.0 - smoothstep(0.55, 1.0, h));
        float width = vent.w * (0.42 + h * 1.05);
        float latMask = 1.0 - smoothstep(width * 0.22, width, across);
        return riseMask * latMask * depthOk;
      }

      void main() {
        float depth = texture2D(tDepth, vUv).r;

        // Futuristic RTG / Fusion-Electric Engine Heat Shimmer Refraction!
        float hMask = 0.0;
        if (uHeatStrength > 0.01) {
          hMask = max(
            heatPlumeMask(vUv, depth, uHeatVent1, uHeatWind),
            heatPlumeMask(vUv, depth, uHeatVent2, uHeatWind)
          );
        }
        vec2 sampleUv = vUv;
        if (hMask > 0.005) {
          vec2 flow = vUv * vec2(36.0, 26.0) - normalize(uHeatWind) * (uTime * 4.8);
          float n1 = heatNoise(flow) * 2.0 - 1.0;
          float n2 = heatNoise(flow * 2.0 + vec2(7.3, -4.1) - normalize(uHeatWind) * (uTime * 2.8)) * 2.0 - 1.0;
          vec2 distort = vec2(n1 * 0.65 + n2 * 0.35, n2 * 0.55 - n1 * 0.25) * (0.0058 * hMask * uHeatStrength);
          vec2 candUv = clamp(vUv + distort, vec2(0.001), vec2(0.999));
          // Never pull foreground rear-hull pixels into the background distortion!
          float candDepth = texture2D(tDepth, candUv).r;
          sampleUv = candDepth >= depth - 0.0015 ? candUv : vUv;
        }

        vec4 base = texture2D(tDiffuse, sampleUv);
        vec3 col = clamp(base.rgb, vec3(0.0), vec3(24.0));
        if (hMask > 0.005) {
          col += vec3(0.32, 0.67, 1.0) * (hMask * hMask * 0.018 * uHeatStrength);
        }

        if (depth < 0.9999 && uAirEnabled > 0.5) {
          vec4 hit = uAirWorld * vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
          vec3 delta = hit.xyz / max(hit.w, 1e-5) - uAirOrigin;
          float dist = length(delta);
          vec3 ray = delta / max(dist, 1e-4);

          // 1) Multi-layered exponential height + distance atmospheric fog with golden forward Mie scattering
          float endY = uAirOrigin.y + ray.y * min(dist, 260.0);
          float valleyDensity = exp(-max(0.0, endY - 1.5) * 0.026);
          float fogAmt = 1.0 - exp(-max(0.0, dist - 18.0) * (0.0052 + 0.0034 * valleyDensity));
          float sunAlign = max(dot(ray, uAirSun), 0.0);
          float sunMie = pow(sunAlign, 4.0) * 0.36 + pow(sunAlign, 16.0) * 0.28;
          vec3 baseFog = mix(uSkyHaze, uFogColor, clamp(0.38 + 0.62 * valleyDensity, 0.0, 1.0));
          vec3 hazeCol = baseFog + uAirColor * sunMie;
          col = mix(col, hazeCol, clamp(fogAmt, 0.0, 0.94));

          // 2) Fast 10-step shadow-map volumetric shafts with interleaved gradient noise jitter
          const int STEPS = 10;
          float maxMarch = min(dist, 68.0);
          float stride = maxMarch / float(STEPS);
          float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          vec3 stepLight = (uAirLight * vec4(ray * stride, 0.0)).xyz;
          vec3 curP = uAirOrigin;

          float g = 0.62;
          float cosT = dot(ray, uAirSun);
          float hg = (1.0 - g * g) / (4.0 * 3.14159 * pow(max(0.12, 1.0 + g * g - 2.0 * g * cosT), 1.5));
          float phase = 0.20 + clamp(hg * 0.92, 0.0, 2.4);

          float shaftAccum = 0.0;
          for (int i = 0; i < STEPS; i++) {
            float fi = float(i) + jitter;
            vec3 lp = uAirLightOrigin + stepLight * fi;
            vec3 wp = curP + ray * (stride * fi);
            vec3 border = min(lp, 1.0 - lp);
            float inside = smoothstep(0.0, 0.045, min(min(border.x, border.y), border.z));
            float lit = texture(uAirShadow, lp);

            float inGallery = (1.0 - smoothstep(22.0, 32.0, abs(wp.z + 23.0))) * (1.0 - smoothstep(11.5, 17.0, abs(wp.x + 4.0)));
            float inArch = 1.0 - smoothstep(8.0, 18.0, abs(wp.z - 52.0));
            float dustDensity = 0.0014 + inGallery * 0.0135 + inArch * 0.0046;

            shaftAccum += stride * inside * lit * dustDensity;
          }

          col += uAirColor * shaftAccum * phase * uAirStrength;
        }

        vec2 c = vUv - 0.5;
        float vig = 1.0 - dot(c, c) * uVignette * 2.0;
        float grain = (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.002;
        col = max(vec3(0.0), col * vig + grain);

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const pass = new ShaderPass(mat);
  pass.uniforms['uAirShadow']!.value = dummyShadow;
  const disposePass = pass.dispose.bind(pass);
  pass.dispose = () => {
    dummyShadow.dispose();
    disposePass();
  };
  return pass;
}

function collectTextures(value: unknown, out: Set<THREE.Texture>, skip?: ReadonlySet<THREE.Texture>): void {
  if (!value) return;
  if (value instanceof THREE.Texture) {
    if (!skip?.has(value)) out.add(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      if (item instanceof THREE.Texture && !skip?.has(item)) out.add(item);
    }
  }
}

/** Deduplicated disposal of geometries, materials, textures, shader uniform textures, environment, background, and lights. */
export function disposeSceneResources(
  scene: THREE.Scene,
  extraTextures: Iterable<THREE.Texture | null | undefined> = [],
  skipTextures?: ReadonlySet<THREE.Texture>,
): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  const lights = new Set<THREE.Light>();
  const instanced = new Set<THREE.InstancedMesh>();

  collectTextures(scene.environment, textures, skipTextures);
  scene.environment = null;
  collectTextures(scene.background, textures, skipTextures);
  scene.background = null;

  for (const extra of extraTextures) {
    collectTextures(extra, textures, skipTextures);
  }

  scene.traverse(obj => {
    if ('geometry' in obj && obj.geometry instanceof THREE.BufferGeometry) {
      geometries.add(obj.geometry);
    }
    if ('material' in obj && obj.material) {
      const list = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of list) {
        if (mat instanceof THREE.Material) materials.add(mat);
      }
    }
    if (obj.customDepthMaterial instanceof THREE.Material) {
      materials.add(obj.customDepthMaterial);
    }
    if (obj.customDistanceMaterial instanceof THREE.Material) {
      materials.add(obj.customDistanceMaterial);
    }
    if (obj instanceof THREE.Light) {
      lights.add(obj);
    }
    if (obj instanceof THREE.InstancedMesh) {
      instanced.add(obj);
    }
  });

  for (const mat of materials) {
    for (const value of Object.values(mat as unknown as Record<string, unknown>)) {
      collectTextures(value, textures, skipTextures);
    }
    if ('uniforms' in mat && mat.uniforms && typeof mat.uniforms === 'object') {
      for (const uniform of Object.values(mat.uniforms as Record<string, THREE.IUniform | undefined>)) {
        collectTextures(uniform?.value, textures, skipTextures);
      }
    }
  }

  for (const geo of geometries) geo.dispose();
  for (const tex of textures) tex.dispose();
  for (const mat of materials) mat.dispose();
  for (const mesh of instanced) mesh.dispose();
  for (const light of lights) light.dispose();
  scene.clear();
}

function orientSky(uniforms:Record<string, THREE.IUniform>, preset:SunPreset) {
  uniforms.uRotation.value.setFromUnitVectors(new THREE.Vector3(...preset.dir).normalize(), bright);
  uniforms.uGrade.value.set(...preset.skyHorizon).add(new THREE.Vector3(...preset.skyZenith)).multiplyScalar(5.362/2);
}

const SKY_RADIUS = 520;

function createSkyDome(photo:THREE.Texture): { mesh: THREE.Mesh; uniforms: Record<string, THREE.IUniform> } {
  const uniforms: Record<string, THREE.IUniform> = {
    uPhoto: {value:photo},
    uRotation: {value:new THREE.Quaternion()},
    uGrade: {value:new THREE.Vector3()},
  };
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms,
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      ${photoShader}
      varying vec3 vDir;
      void main() {
        vec3 col = samplePhoto(normalize(vDir));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(SKY_RADIUS, 28, 16), mat);
  // Let the opaque canyon reject covered sky fragments before sampling the HDR.
  mesh.renderOrder = 1000;
  mesh.frustumCulled = false;
  return { mesh, uniforms };
}

// r187 applies PCF offsets independently per axis. Match the light's
// projection aspect to the texture so one snap step is valid on both axes.
const SHADOW_FRUSTUM_HALF = 32;
const SHADOW_HEIGHT_RATIO = 7 / 8;
const SHADOW_MAP_SIZE = 4096;
// Bound the phone backbuffer, including the multisample attachments, independently of the CSS layout.
const PHONE = { pixels: 1.1e6, shadow: 1536 } as const;

export class RenderStage {
  mirror?:import('./reefMirror.ts').ReefMirror;
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly sunLight: THREE.DirectionalLight;
  readonly hemiLight: THREE.HemisphereLight;
  readonly skyDome: THREE.Mesh;

  private readonly composer: EffectComposer;
  private readonly scenePass: HdrScenePass;
  private readonly aoPass: DepthAoPass;
  private readonly airPass: ShaderPass;
  private readonly bloomPass: UnrealBloomPass;
  private readonly smaaPass: SMAAPass;
  readonly skyUniforms: Record<string, THREE.IUniform>;
  private readonly pmrem: THREE.PMREMGenerator;
  private readonly skies: THREE.WebGLRenderTarget[] = [];
  private readonly skyMix = {
    skyB: { value: null as THREE.Texture | null },
    skyC: { value: null as THREE.Texture | null },
    skyWeights: { value: new THREE.Vector3(1, 0, 0) },
  };
  private currentPreset!: SunPreset;
  private readonly isSoftwareGl: boolean;
  private readonly shadowMapSize: number;
  private frameCalls = 0;
  private frameTriangles = 0;
  private verifyTarget = true;
  private disposed = false;
  private pmremDisposed = false;
  private readonly onResize = (): void => { this.resize(); };

  // Orthonormal light-space basis for exact integer texel snapping (ZERO shadow flicker!)
  private readonly sunVec = new THREE.Vector3();
  private readonly lightRight = new THREE.Vector3();
  private readonly lightUp = new THREE.Vector3();
  private readonly tmpWorldUp = new THREE.Vector3(0, 1, 0);
  private readonly tmpFocus = new THREE.Vector3();
  private readonly tmpWorldMat = new THREE.Matrix4();
  private readonly tmpOrigin = new THREE.Vector3();
  private readonly tmpLightOrigin = new THREE.Vector3();
  private readonly photo: THREE.Texture;
  private readonly onPhone: boolean;

  constructor(canvas: HTMLCanvasElement, photo: THREE.Texture, onPhone = false) {
    this.photo = photo;
    this.onPhone = onPhone;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, depth: false, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.AgXToneMapping;
    this.renderer.toneMappingExposure = 0.79;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.35, 900);
    this.scene.add(this.camera);

    const sky = createSkyDome(this.photo);
    this.skyDome = sky.mesh;
    this.skyUniforms = sky.uniforms;
    this.scene.add(this.skyDome);
    this.pmrem = new THREE.PMREMGenerator(this.renderer);

    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const glRenderer = String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER) ?? '');
    this.isSoftwareGl = /swiftshader|llvmpipe|software|mesa|subzero/i.test(glRenderer);
    this.shadowMapSize = Math.min(this.renderer.capabilities.maxTextureSize,
      this.isSoftwareGl ? 1024 : onPhone ? PHONE.shadow : SHADOW_MAP_SIZE);

    // Texel-snapped directional shadow map with zero edge crawl
    this.sunLight = new THREE.DirectionalLight(0xffe0b8, 5.4);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(this.shadowMapSize, this.shadowMapSize * SHADOW_HEIGHT_RATIO);
    this.sunLight.shadow.camera.left = -SHADOW_FRUSTUM_HALF;
    this.sunLight.shadow.camera.right = SHADOW_FRUSTUM_HALF;
    this.sunLight.shadow.camera.top = SHADOW_FRUSTUM_HALF * SHADOW_HEIGHT_RATIO;
    this.sunLight.shadow.camera.bottom = -SHADOW_FRUSTUM_HALF * SHADOW_HEIGHT_RATIO;
    this.sunLight.shadow.camera.near = 6;
    this.sunLight.shadow.camera.far = 185;
    this.sunLight.shadow.bias = -0.00024;
    this.sunLight.shadow.normalBias = 0.045;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.hemiLight = new THREE.HemisphereLight(0x9fb2c4, 0x3b352c, 0.72);
    this.scene.add(this.hemiLight);

    // MAX_SAMPLES includes formats the HDR pass never uses. Check the color and
    // depth pair together. Both the main target and the planar mirror use this pair.
    const counts = [gl.RGBA16F, gl.DEPTH_COMPONENT24].map(format =>
      gl.getInternalformatParameter(gl.RENDERBUFFER, format, gl.SAMPLES) as Int32Array | null);
    const maxSamples = [4, 2].find(n => counts.every(values => values?.includes(n))) ?? 0;

    this.composer = new EffectComposer(this.renderer, new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, depthBuffer: false }));
    this.scenePass = new HdrScenePass(this.scene, this.camera, maxSamples);


    this.aoPass = new DepthAoPass(this.scene, this.camera, this.scenePass.depth, this.scenePass.target.texture, 0.42);
    this.aoPass.enabled = !this.isSoftwareGl;
    this.composer.addPass(this.aoPass);

    this.airPass = createVolumetricAirPass(this.scenePass.depth);
    this.composer.addPass(this.airPass);

    // Ultra-selective HDR Bloom: ONLY true emissive beacons, taillights & overdrive vents glow (ZERO glare on sand or hull!)
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(2, 2), 0.13, 0.26, 2.85);
    guardBloomHighPass(this.bloomPass);
    this.composer.addPass(this.bloomPass);

    this.composer.addPass(createCoastGradedOutput());

    // Final Subpixel Morphological Anti-Aliasing (SMAA) eliminates jagged specular/metallic/silhouette edges post-AgX!
    this.smaaPass = new SMAAPass();
    this.smaaPass.enabled = !this.isSoftwareGl || maxSamples < 4;
    if (onPhone) {
      // Edges and blend weights run from 0 to 1, so 8 bits hold them.
      const { _edgesRT, _weightsRT } = this.smaaPass as unknown as Record<string, THREE.WebGLRenderTarget>;
      for (const target of [_edgesRT, _weightsRT]) if (target) target.texture.type = THREE.UnsignedByteType;
    }
    this.composer.addPass(this.smaaPass);

    this.resize();
    window.addEventListener('resize', this.onResize);
  }

  applySunPreset(preset: SunPreset, weights: readonly number[]): void {
    this.skyMix.skyWeights.value.fromArray(weights);
    this.scenePass.shadowDirty = true;
    this.currentPreset = preset;
    this.sunVec.set(preset.dir[0], preset.dir[1], preset.dir[2]).normalize();
    // Build orthonormal basis for light-space texel snapping
    this.lightRight.crossVectors(this.tmpWorldUp, this.sunVec).normalize();
    this.lightUp.crossVectors(this.sunVec, this.lightRight).normalize();

    this.sunLight.color.setRGB(preset.sunColor[0], preset.sunColor[1], preset.sunColor[2]);
    this.sunLight.intensity = preset.sunIntensity;

    // Cooler slate-blue ambient sky fill creates rich warm-sun / cool-shadow contrast & makes directional bounce pop!
    this.hemiLight.color.setRGB(
      preset.skyZenith[0] * 0.68 + preset.skyHorizon[0] * 0.32,
      preset.skyZenith[1] * 0.68 + preset.skyHorizon[1] * 0.32,
      preset.skyZenith[2] * 0.68 + preset.skyHorizon[2] * 0.32,
    );
    this.hemiLight.groundColor.setRGB(preset.fogColor[0] * 0.15, preset.fogColor[1] * 0.13, preset.fogColor[2] * 0.12);
    this.hemiLight.intensity = 0.28;

    orientSky(this.skyUniforms,preset);

    this.airPass.uniforms['uAirStrength']!.value = preset.airStrength * 1.15;
    this.airPass.uniforms['uAirColor']!.value.set(
      1.0,
      0.84 - preset.airSunset * 0.26,
      0.62 - preset.airSunset * 0.34,
    );
    this.airPass.uniforms['uFogColor']!.value.set(preset.fogColor[0], preset.fogColor[1], preset.fogColor[2]);
    this.airPass.uniforms['uSkyHaze']!.value.set(
      preset.skyZenith[0] * 0.55 + preset.skyHorizon[0] * 0.45,
      preset.skyZenith[1] * 0.55 + preset.skyHorizon[1] * 0.45,
      preset.skyZenith[2] * 0.55 + preset.skyHorizon[2] * 0.45,
    );

  }

  // Capture one filtered cubemap per visited endpoint, never one per frame.
  prepareSky(index: number, preset: SunPreset): void {
    if (this.disposed || this.skies[index]) return;
    const envScene = new THREE.Scene();
    const envSky = createSkyDome(this.photo);
    orientSky(envSky.uniforms,preset);
    envScene.add(envSky.mesh);
    // The default 100 m far plane clips the entire dome out of all six faces.
    const target = this.pmrem.fromScene(envScene, 0.035, .1, SKY_RADIUS * 2);
    this.skies[index] = target;
    if (this.skies[0] && this.skies[1] && this.skies[2] && !this.pmremDisposed) {
      this.pmrem.dispose();
      this.pmremDisposed = true;
    }
    // Unvisited channels have zero weight. Bind a valid texture even when
    // the first capture belongs to another channel.
    const base = this.skies[0]?.texture ?? this.scene.environment ?? target.texture;
    this.scene.environment = base;
    this.skyMix.skyB.value = this.skies[1]?.texture ?? base;
    this.skyMix.skyC.value = this.skies[2]?.texture ?? base;
    this.scene.environmentIntensity = 0.34;
    this.scenePass.shadowDirty = true;
    envSky.mesh.geometry.dispose();
    (envSky.mesh.material as THREE.Material).dispose();
  }

  // Retain the standard material's roughness-dependent r187 PMREM sampling.
  bindSkyReflections(): void {
    const seen = new Set<THREE.Material>();
    const uniforms = this.skyMix;
    // r187 rotates the PCF kernel per screen pixel, causing crawling on fine edges.
    // Use a fixed spiral orientation so subpixel camera motion preserves the samples.
    const shadows=THREE.ShaderChunk.shadowmap_pars_fragment.replaceAll(
      'interleavedGradientNoise( gl_FragCoord.xy ) * PI2','0.73');
    const ibl = THREE.ShaderChunk.envmap_physical_pars_fragment.replaceAll(
      'textureLod( envMap,', 'sampleSky(');
    this.scene.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return;
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
        if (!(material instanceof THREE.MeshStandardMaterial) || material.envMap || seen.has(material)) continue;
        seen.add(material);
        const prior = material.onBeforeCompile.bind(material);
        const key = material.customProgramCacheKey();
        material.customProgramCacheKey = () => key + '-sky-mix';
        material.onBeforeCompile = (shader, renderer) => {
          prior(shader, renderer);
          shader.fragmentShader=shader.fragmentShader.replace('#include <shadowmap_pars_fragment>',shadows);
          Object.assign(shader.uniforms, uniforms);
          shader.fragmentShader = shader.fragmentShader.replace('#include <envmap_physical_pars_fragment>', `
            #ifdef ENVMAP_TYPE_PMREM
            uniform samplerCube skyB, skyC;
            uniform vec3 skyWeights;
            vec4 sampleSky(vec3 dir, float level) {
              vec4 radiance = vec4(0.);
              if (skyWeights.x > 0.) radiance += skyWeights.x * textureLod(envMap, dir, level);
              if (skyWeights.y > 0.) radiance += skyWeights.y * textureLod(skyB, dir, level);
              if (skyWeights.z > 0.) radiance += skyWeights.z * textureLod(skyC, dir, level);
              return radiance;
            }
            #endif
          ` + ibl);
        };
      }
    });
  }

  setAirEnabled(on: boolean): void {
    this.airPass.uniforms['uAirEnabled']!.value = on ? 1.0 : 0.0;
  }

  setAoEnabled(on: boolean): void {
    this.aoPass.enabled = on;
  }

  resize(): void {
    if (this.disposed) return;
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    // Budget supersampling on large displays without undersampling CSS pixels.
    const native = new URLSearchParams(location.search).get('quality') === 'native';
    const budget = native ? 2 : Math.max(1, Math.sqrt((this.onPhone ? PHONE.pixels : 2560 * 1600) / (w * h)));
    const pr = this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, budget, 2);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    // Composer stays at ratio 1. Use actual drawing-buffer dimensions so that
    // fractional DPR never misaligns depth reconstruction or SMAA texel offsets.
    const { width, height } = this.renderer.domElement;
    this.scenePass.target.setSize(width, height);
    this.verifyTarget = true;
    this.composer.setSize(width, height);
    this.bloomPass.setSize(Math.max(2, Math.round(width / 2)), Math.max(2, Math.round(height / 2)));
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /**
   * True Light-Space Texel-Snapped Directional Shadow Tracking:
   * Snaps focus strictly in the sun's orthonormal (right, up) plane in integer multiples of
   * shadow texel width so shadow edges NEVER crawl or flicker while driving!
   */
  updateSunTracking(focusX: number, focusY: number, focusZ: number): void {
    const texelSize = (SHADOW_FRUSTUM_HALF * 2) / this.shadowMapSize;
    this.tmpFocus.set(focusX, focusY, focusZ);
    const u = Math.round(this.tmpFocus.dot(this.lightRight) / texelSize) * texelSize;
    const v = Math.round(this.tmpFocus.dot(this.lightUp) / texelSize) * texelSize;
    const d = Math.round(this.tmpFocus.dot(this.sunVec)*4)/4;

    const sx = this.lightRight.x * u + this.lightUp.x * v + this.sunVec.x * d;
    const sy = this.lightRight.y * u + this.lightUp.y * v + this.sunVec.y * d;
    const sz = this.lightRight.z * u + this.lightUp.z * v + this.sunVec.z * d;

    this.sunLight.target.position.set(sx, sy, sz);
    this.sunLight.position.set(
      sx + this.sunVec.x * 84,
      sy + this.sunVec.y * 84,
      sz + this.sunVec.z * 84,
    );
    this.sunLight.target.updateMatrixWorld();
    this.sunLight.updateMatrixWorld();
    this.skyDome.position.copy(this.camera.position);
  }

  markShadowDirty(): void {
    this.scenePass.shadowDirty = true;
  }

  private readonly tmpVentProj = new THREE.Vector3();
  private readonly tmpVentTopProj = new THREE.Vector3();

  /**
   * Project the 3D aft RTG radiator & twin exhaust vent positions into screen UV + depth for
   * true background-refracting futuristic engine heat shimmer in the volumetric air pass!
   */
  setEngineHeatVents(
    vents: readonly THREE.Vector3[],
    heatStrength: number,
    worldTrailDir: THREE.Vector3,
  ): void {
    const u = this.airPass.uniforms;
    u['uHeatStrength']!.value = heatStrength;
    const keys = ['uHeatVent0', 'uHeatVent1', 'uHeatVent2'] as const;
    let windAccumX = 0;
    let windAccumY = 0;
    let validCount = 0;

    for (let i = 0; i < 3; i++) {
      const target = u[keys[i]!]!.value as THREE.Vector4;
      const wp = vents[i];
      if (!wp) {
        target.set(-10, -10, 1, 0);
        continue;
      }
      this.tmpVentProj.copy(wp).project(this.camera);
      const dist = wp.distanceTo(this.camera.position);
      if (this.tmpVentProj.z < -1 || this.tmpVentProj.z > 1 || dist > 65 || dist < 1.2) {
        target.set(-10, -10, 1, 0);
        continue;
      }
      const su = this.tmpVentProj.x * 0.5 + 0.5;
      const sv = this.tmpVentProj.y * 0.5 + 0.5;
      const ndcDepth = this.tmpVentProj.z * 0.5 + 0.5;
      // Scale screen-space shimmer radius cleanly with perspective distance (center RTG well wider than stacks!)
      const worldRad = i === 0 ? 1.15 : 0.62;
      const screenRad = Math.min(0.16, Math.max(0.014, worldRad / Math.max(3.5, dist * 0.72)));
      target.set(su, sv, ndcDepth, screenRad);

      this.tmpVentTopProj.copy(wp).add(worldTrailDir).project(this.camera);
      const dx = (this.tmpVentTopProj.x * 0.5 + 0.5) - su;
      const dy = (this.tmpVentTopProj.y * 0.5 + 0.5) - sv;
      const dLen = Math.hypot(dx, dy);
      if (dLen > 1e-4) {
        windAccumX += dx / dLen;
        windAccumY += dy / dLen;
        validCount++;
      }
    }

    const windU = u['uHeatWind']!.value as THREE.Vector2;
    if (validCount > 0) {
      windU.set(windAccumX / validCount, windAccumY / validCount);
      if (windU.lengthSq() < 1e-4) windU.set(0, 1);
      else windU.normalize();
    } else {
      windU.set(0, 1);
    }
  }

  /**
   * Builds the scene's shaders side by side while the loading screen keeps moving.
   * Left to the first frame, they build one after the other and the page stands still.
   */
  async buildShaders(): Promise<void> {
    const previous = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.scenePass.target);
    const built = this.renderer.compileAsync(this.scene, this.camera);
    this.renderer.setRenderTarget(previous);
    await built;
  }

  render(time: number): void {
    if (this.disposed) return;
    this.camera.updateMatrixWorld();
    this.tmpOrigin.setFromMatrixPosition(this.camera.matrixWorld);
    this.tmpWorldMat.multiplyMatrices(this.camera.matrixWorld, this.camera.projectionMatrixInverse);

    const u = this.airPass.uniforms;
    u['uTime']!.value = time;
    u['uAirOrigin']!.value.copy(this.tmpOrigin);
    u['uAirSun']!.value.copy(this.sunVec);
    u['uAirWorld']!.value.copy(this.tmpWorldMat);

    // Resolve MSAA once. The first enabled effect reads the scene directly.
    // Rendering here also updates the light matrix before we project the shafts.
    const info = this.renderer.info;
    const original = info.autoReset;
    info.autoReset = false;
    info.reset();
    try {
      this.mirror?.update(this.renderer, this.scene, this.camera, this.scenePass.target);
      this.scenePass.render(this.renderer, this.verifyTarget);
      this.airPass.textureID = this.aoPass.enabled ? 'tDiffuse' : '';
      if (!this.aoPass.enabled) u['tDiffuse']!.value = this.scenePass.target.texture;

      const shadowDepth = this.sunLight.shadow.map?.depthTexture;
      if (shadowDepth) {
        u['uAirShadow']!.value = shadowDepth;
        u['uAirLight']!.value.copy(this.sunLight.shadow.matrix);
        this.tmpLightOrigin.copy(this.tmpOrigin).applyMatrix4(this.sunLight.shadow.matrix);
        u['uAirLightOrigin']!.value.copy(this.tmpLightOrigin);
      }

      this.composer.render();
      this.frameCalls = info.render.calls;
      this.frameTriangles = info.render.triangles;
      if (this.verifyTarget) {
        this.verifyTarget = false;
        console.info('[Caldera Run] Render targets', JSON.stringify(this.getRenderStats()));
      }
    } finally {
      info.autoReset = original;
    }
  }

  getRenderStats() {
    const { width, height, samples } = this.scenePass.target;
    const sky = this.photo.image as HTMLImageElement;
    return {
      width, height, samples, actualSamples: this.scenePass.samples, smaa: this.smaaPass.enabled,
      sky: [sky.naturalWidth, sky.naturalHeight],
      shadows: this.sunLight.shadow.mapSize.toArray(), calls: this.frameCalls, triangles: this.frameTriangles,
    };
  }

  getSceneDrawCalls(): number {
    return this.scenePass.lastSceneCalls;
  }

  getPreset(): SunPreset {
    return this.currentPreset;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', this.onResize);
    }
    this.mirror?.dispose();
    this.scenePass.dispose();
    this.bloomPass.materialHighPassFilter?.dispose();
    const disposedPasses = new Set<unknown>();
    for (const pass of [this.aoPass, this.airPass, this.bloomPass, this.smaaPass, ...this.composer.passes]) {
      if (!pass || disposedPasses.has(pass)) continue;
      disposedPasses.add(pass);
      if (typeof pass.dispose === 'function') pass.dispose();
    }
    this.composer.dispose();
    if (!this.pmremDisposed) {
      this.pmremDisposed = true;
      this.pmrem.dispose();
    }
    const skyTextures = new Set<THREE.Texture>();
    for (const target of this.skies) {
      if (!target) continue;
      if (target.texture instanceof THREE.Texture) skyTextures.add(target.texture);
      target.dispose();
    }
    this.skies.length = 0;
    this.skyMix.skyB.value = null;
    this.skyMix.skyC.value = null;
    if (this.scene.environment && skyTextures.has(this.scene.environment)) {
      this.scene.environment = null;
    }
    disposeSceneResources(this.scene, [this.photo], skyTextures);
    this.renderer.dispose();
    try {
      this.renderer.getContext()?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      // Ignore if the WebGL context is already lost or unavailable.
    }
  }
}
