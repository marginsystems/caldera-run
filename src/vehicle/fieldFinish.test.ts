import { tireDepth, tireVertex } from './tireContact.ts';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import sharp from 'sharp';
import {
  Group, Mesh, MeshStandardMaterial, ShaderLib, Sprite, SRGBColorSpace, Texture, TextureLoader,
  type WebGLProgramParametersWithUniforms, type WebGLRenderer,
} from 'three';
import { CalderaBounceSidecar } from '../gi/calderaBounce.ts';
import { AftHardware } from './aftHardware.ts';
import { BlueExhaust } from '../fx/blueExhaust.ts';
import { fieldFinish } from './fieldFinish.ts';
import { coating, loadSteel } from './steel.ts';

test('the 1K coating has spatial colour and roughness aligned to the steel pits', async () => {
  const tile = (name:string) => sharp(fileURLToPath(new URL(name, import.meta.url)))
    .raw().toBuffer({resolveWithObject:true});
  const [coat, normals] = await Promise.all([tile('field-finish.webp'), tile('steel-normal.webp')]);
  for (const {info} of [coat, normals]) assert.deepEqual([info.width,info.height], [1024,1024]);
  assert.equal(coat.info.channels,4);
  assert.equal(normals.info.channels,3);
  let cuts = 0, cutsAlpha = 0, chips = 0, intact = 0;
  for (let i=0; i<1024*1024; ++i) {
    const red = coat.data[i*4], roughness = coat.data[i*4+3];
    if (normals.data[i*3+2] < 238) {
      cuts++;
      cutsAlpha += roughness;
    }
    if (red < 175 && roughness < 110) chips++;
    if (red > 225 && roughness > 140) intact++;
  }
  assert.ok(cuts > 100 && cutsAlpha/cuts < 100, 'scores should expose smoother steel');
  assert.ok(chips > 1000 && intact > 100000, 'expected chipped and intact paint');
});

test('the tail lamp and coating coexist with other Three material hooks', () => {
  const shell = new MeshStandardMaterial({name:'HullGunmetal'});
  const previous = { value: 1 };
  const prior = (program:WebGLProgramParametersWithUniforms) => { program.uniforms.previous = previous; };
  shell.onBeforeCompile = prior;
  const lamp = { value: 0 };
  fieldFinish(shell, 'metal', lamp);
  const key = shell.customProgramCacheKey();
  fieldFinish(shell, 'metal', lamp);
  assert.equal(shell.customProgramCacheKey(),key);
  const shader = { ...ShaderLib.standard, uniforms: { ...ShaderLib.standard.uniforms } } as WebGLProgramParametersWithUniforms;
  shell.onBeforeCompile(shader, {} as WebGLRenderer);
  assert.equal(shader.uniforms.previous,previous);
  assert.equal(shader.uniforms.uTail,lamp);
  assert.ok(shader.uniforms.uCoatStrength);
  assert.notEqual(shader.uniforms.uCoatStrength,shader.uniforms.uRelief);
  assert.equal(shader.fragmentShader.match(/uniform sampler2D uCoat;/g)?.length,1);
  assert.match(shader.fragmentShader,/uTail \* spill/);
  assert.match(shader.fragmentShader,/normal = normalize\(perturbed\)/);
  const cold = new MeshStandardMaterial({name:'HullGunmetal'});
  cold.onBeforeCompile = prior;
  fieldFinish(cold,'metal');
  assert.notEqual(cold.customProgramCacheKey(),key);
});

test('a failed steel layer still lets the other map reach the material', async t => {
  const surface = new MeshStandardMaterial();
  fieldFinish(surface,'metal');
  const shader = { ...ShaderLib.standard, uniforms: { ...ShaderLib.standard.uniforms } } as WebGLProgramParametersWithUniforms;
  surface.onBeforeCompile(shader, {} as WebGLRenderer);
  const normal = new Texture(), finish = new Texture();
  let missing = 'steel-normal';
  const warnings = t.mock.method(console,'warn',() => {});
  t.mock.method(TextureLoader.prototype,'loadAsync',async (url:string) => {
    if (url.includes(missing)) throw new Error('offline');
    return url.includes('steel-normal') ? normal : finish;
  });
  const oldFrame = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame');
  const uniforms = ['uSteel', 'uRelief', 'uCoat', 'uCoatStrength'].map(name => shader.uniforms[name]);
  const saved = uniforms.map(uniform => uniform.value);
  globalThis.requestAnimationFrame = () => 0;
  try {
    await loadSteel((_,url) => url);
    assert.equal(coating.value,finish);
    assert.equal(finish.colorSpace,SRGBColorSpace);
    missing = 'field-finish';
    await loadSteel((_,url) => url);
    assert.equal(shader.uniforms.uSteel.value,normal);
    assert.equal(warnings.mock.callCount(),2);
  } finally {
    uniforms.forEach((uniform,i) => { uniform.value = saved[i]; });
    if (oldFrame) Object.defineProperty(globalThis, 'requestAnimationFrame', oldFrame);
    else Reflect.deleteProperty(globalThis,'requestAnimationFrame');
  }
});

test('the tail halos and jet reflections follow their own light sources to zero', () => {
  const root = new Group();
  const aft = new AftHardware(root,new CalderaBounceSidecar());
  const halos = root.children.filter(part => part instanceof Sprite);
  const reflectors = root.children.flatMap(part =>
    part instanceof Mesh && part.material instanceof MeshStandardMaterial &&
    part.material.emissive.b > 0 ? [part.material] : []);
  assert.equal(halos.length,2);
  assert.equal(reflectors.length,2);
  const jets = new BlueExhaust(root);
  aft.update(1 / 2.4,jets.update(false,0,0,0));
  assert.ok(halos.every(s => Math.abs(s.material.opacity - .325) < 1e-6));
  aft.update(1,0);
  assert.ok(halos.every(s => s.material.opacity === .78));
  assert.ok(reflectors.every(m => m.emissiveIntensity === 0));
  const ignition = jets.update(true,12,.05,.05);
  assert.ok(ignition > 0 && ignition < 1);
  aft.update(0,ignition);
  assert.ok(halos.every(s => s.material.opacity === 0));
  assert.ok(reflectors.every(m => m.emissiveIntensity === ignition));
  const decay = jets.update(false,12,.25,.2);
  assert.ok(decay < ignition && decay > 0);
  aft.update(0,decay);
  assert.ok(reflectors.every(m => m.emissiveIntensity === decay));
  aft.update(0,jets.update(false,0,1,.75));
  assert.ok(reflectors.every(m => m.emissiveIntensity === 0));
});

test('the sun and the lit tire share deformation before projection and lighting', () => {
  const shader = { ...ShaderLib.depth } as WebGLProgramParametersWithUniforms;
  tireDepth.onBeforeCompile(shader, {} as WebGLRenderer);
  const depth = shader.vertexShader;
  const lit = tireVertex(ShaderLib.standard.vertexShader, true);
  for (const source of [depth, lit]) {
    assert.equal(source.match(/attribute vec4 aWheelContact;/g)?.length, 1);
    assert.equal(source.match(/transformed = loadedTire\(/g)?.length, 1);
    assert.ok(source.indexOf('transformed = loadedTire') < source.indexOf('#include <project_vertex>'));
  }
  const shape = (source:string) => source.slice(source.indexOf('vec3 loadedTire'), source.indexOf('#endif', source.indexOf('vec3 loadedTire')));
  assert.ok(shape(lit).includes('aWheelContact.w'));
  assert.equal(shape(depth), shape(lit));
  assert.doesNotMatch(depth, /tireNormal/);
  assert.match(lit, /objectNormal = tireNormal/);
  assert.ok(lit.indexOf('objectNormal = tireNormal') < lit.indexOf('#include <defaultnormal_vertex>'));
});
