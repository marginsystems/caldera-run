import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { AppLifecycle, type LifecycleDocument, type LifecycleEventTarget } from './lifecycle.ts';
import { CrawlerAudio } from './audio/crawlerAudio.ts';
import { terrainLighting } from './gi/terrainLighting.ts';
import { disposeSceneResources, HdrScenePass, RenderStage } from './render/stage.ts';
import { ReefMirror } from './render/reefMirror.ts';

class FakeEventTarget implements LifecycleEventTarget {
  readonly listeners = new Map<string, Set<(event: any) => void>>();

  addEventListener(type: string, listener: (event: any) => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: (event: any) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  dispatch(type: string, event?: unknown): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) {
      listener(event);
    }
  }

  count(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }

  totalListeners(): number {
    let sum = 0;
    for (const set of this.listeners.values()) sum += set.size;
    return sum;
  }
}

class FakeDocument extends FakeEventTarget implements LifecycleDocument {
  hidden: boolean;
  constructor(hidden = false) {
    super();
    this.hidden = hidden;
  }
}

function createHarness(initialHidden = false) {
  const doc = new FakeDocument(initialHidden);
  const win = new FakeEventTarget();
  const canvas = new FakeEventTarget();

  let nextRafId = 1;
  const pendingRafs = new Map<number, (now: number) => void>();
  const cancelledRafs: number[] = [];

  let nextTimerId = 1;
  const pendingTimers = new Map<number, () => void>();
  const cancelledTimers: number[] = [];

  let clock = 100;
  const events: string[] = [];
  const frames: number[] = [];
  const clockResets: number[] = [];
  let clearInputs = 0;
  let flushArchives = 0;
  let pauseAudios = 0;
  let contextLostCalls = 0;
  let contextRestoredCalls = 0;
  let disposeCalls = 0;

  const lifecycle = new AppLifecycle({
    document: doc,
    window: win,
    canvas,
    requestAnimationFrame: (cb) => {
      const id = nextRafId++;
      pendingRafs.set(id, cb);
      return id;
    },
    cancelAnimationFrame: (id) => {
      cancelledRafs.push(id);
      pendingRafs.delete(id);
    },
    setTimeout: (cb) => {
      const id = nextTimerId++;
      pendingTimers.set(id, cb);
      return id as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimeout: (id) => {
      const num = id as unknown as number;
      cancelledTimers.push(num);
      pendingTimers.delete(num);
    },
    now: () => clock,
    onFrame: (ts) => {
      frames.push(ts);
      events.push(`frame:${ts}`);
    },
    onClearInput: () => {
      clearInputs++;
      events.push('clearInput');
    },
    onFlushArchive: () => {
      flushArchives++;
      events.push('flushArchive');
    },
    onPauseAudio: () => {
      pauseAudios++;
      events.push('pauseAudio');
    },
    onResetClock: (ts) => {
      clockResets.push(ts);
      events.push(`resetClock:${ts}`);
    },
    onContextLost: () => {
      contextLostCalls++;
      events.push('contextLost');
    },
    onContextRestored: () => {
      contextRestoredCalls++;
      events.push('contextRestored');
    },
    onDispose: () => {
      disposeCalls++;
      events.push('dispose');
    },
  });

  function stepRaf(ts: number): void {
    clock = ts;
    const batch = [...pendingRafs.entries()];
    pendingRafs.clear();
    for (const [, cb] of batch) cb(ts);
  }

  function flushTimers(): void {
    const batch = [...pendingTimers.entries()];
    pendingTimers.clear();
    for (const [, cb] of batch) cb();
  }

  return {
    doc,
    win,
    canvas,
    lifecycle,
    pendingRafs,
    cancelledRafs,
    pendingTimers,
    cancelledTimers,
    events,
    frames,
    clockResets,
    setClock: (v: number) => { clock = v; },
    get clearInputs() { return clearInputs; },
    get flushArchives() { return flushArchives; },
    get pauseAudios() { return pauseAudios; },
    get contextLostCalls() { return contextLostCalls; },
    get contextRestoredCalls() { return contextRestoredCalls; },
    get disposeCalls() { return disposeCalls; },
    stepRaf,
    flushTimers,
  };
}

test('single-RAF visibilitychange hide/show cycles never stack duplicate RAF chains', () => {
  const h = createHarness(false);
  h.lifecycle.start();

  // Never attaches unconditional beforeunload listener.
  assert.equal(h.win.count('beforeunload'), 0);
  assert.equal(h.pendingRafs.size, 1);
  assert.equal(h.lifecycle.isRunning, true);
  assert.deepEqual(h.clockResets, [100]);

  h.stepRaf(116);
  assert.deepEqual(h.frames, [116]);
  assert.equal(h.pendingRafs.size, 1);

  // Hide: clears input, flushes archive, pauses audio, cancels pending RAF.
  h.doc.hidden = true;
  h.doc.dispatch('visibilitychange');
  assert.equal(h.lifecycle.currentRafId, null);
  assert.equal(h.pendingRafs.size, 0);
  assert.equal(h.clearInputs, 1);
  assert.equal(h.flushArchives, 1);
  assert.equal(h.pauseAudios, 1);

  // Repeated hide/show bursts before any frame fires still leave at most one RAF.
  for (let i = 0; i < 4; i++) {
    h.setClock(200 + i * 50);
    h.doc.hidden = false;
    h.doc.dispatch('visibilitychange');
    assert.equal(h.pendingRafs.size, 1);
    // Duplicate visible notification must not schedule a second RAF.
    h.doc.dispatch('visibilitychange');
    assert.equal(h.pendingRafs.size, 1);
    h.doc.hidden = true;
    h.doc.dispatch('visibilitychange');
    assert.equal(h.pendingRafs.size, 0);
  }

  // Final resume resets clock and executes exactly one frame per RAF tick.
  h.setClock(500);
  h.doc.hidden = false;
  h.doc.dispatch('visibilitychange');
  assert.equal(h.clockResets.at(-1), 500);
  assert.equal(h.pendingRafs.size, 1);

  h.stepRaf(516);
  h.stepRaf(532);
  assert.deepEqual(h.frames, [116, 516, 532]);
  assert.equal(h.pendingRafs.size, 1);
});

test('hidden start schedules no RAF until visibilitychange reveals the page', () => {
  const h = createHarness(true);
  h.lifecycle.start();

  assert.equal(h.pendingRafs.size, 0);
  assert.equal(h.lifecycle.currentRafId, null);
  assert.equal(h.pauseAudios, 1);
  assert.deepEqual(h.clockResets, []);

  h.setClock(350);
  h.doc.hidden = false;
  h.doc.dispatch('visibilitychange');

  assert.deepEqual(h.clockResets, [350]);
  assert.equal(h.pendingRafs.size, 1);
  h.stepRaf(366);
  assert.deepEqual(h.frames, [366]);
});

test('webglcontextlost prevents default, pauses RAF, and webglcontextrestored resumes cleanly', () => {
  const h = createHarness(false);
  h.lifecycle.start();
  assert.equal(h.pendingRafs.size, 1);

  let prevented = false;
  h.canvas.dispatch('webglcontextlost', {
    preventDefault() { prevented = true; },
  });
  assert.equal(prevented, true);
  assert.equal(h.lifecycle.isContextLost, true);
  assert.equal(h.lifecycle.currentRafId, null);
  assert.equal(h.pendingRafs.size, 0);
  assert.equal(h.contextLostCalls, 1);

  // Becoming visible while context is lost must NOT resume RAF.
  h.doc.hidden = false;
  h.doc.dispatch('visibilitychange');
  assert.equal(h.pendingRafs.size, 0);

  // Restoring while hidden clears contextLost and flags restore callback, but waits for visibility.
  h.doc.hidden = true;
  h.canvas.dispatch('webglcontextrestored');
  assert.equal(h.lifecycle.isContextLost, false);
  assert.equal(h.contextRestoredCalls, 1);
  assert.equal(h.pendingRafs.size, 0);

  // Becoming visible now resumes a single RAF.
  h.setClock(700);
  h.doc.hidden = false;
  h.doc.dispatch('visibilitychange');
  assert.equal(h.pendingRafs.size, 1);
  assert.equal(h.clockResets.at(-1), 700);

  // Lose and restore while visible directly resets clock and resumes a single RAF.
  h.canvas.dispatch('webglcontextlost', { preventDefault() {} });
  assert.equal(h.pendingRafs.size, 0);
  h.setClock(820);
  h.canvas.dispatch('webglcontextrestored');
  assert.equal(h.lifecycle.isContextLost, false);
  assert.equal(h.contextRestoredCalls, 2);
  assert.equal(h.clockResets.at(-1), 820);
  assert.equal(h.pendingRafs.size, 1);
  h.stepRaf(836);
  assert.deepEqual(h.frames, [836]);
});

test('pagehide(persisted: true) flushes archive and pauses RAF without disposing, resuming on pageshow', () => {
  const h = createHarness(false);
  h.lifecycle.start();

  // Initial pageshow while already running must not stack a duplicate RAF.
  h.win.dispatch('pageshow', { persisted: false });
  assert.equal(h.pendingRafs.size, 1);

  h.win.dispatch('pagehide', { persisted: true });
  assert.equal(h.flushArchives, 1);
  assert.equal(h.disposeCalls, 0);
  assert.equal(h.lifecycle.isDisposed, false);
  assert.equal(h.lifecycle.isPageHidden, true);
  assert.equal(h.pendingRafs.size, 0);
  assert.ok(h.win.count('pageshow') === 1);

  // Returning via pageshow while hidden waits until visible.
  h.doc.hidden = true;
  h.win.dispatch('pageshow', { persisted: true });
  assert.equal(h.lifecycle.isPageHidden, false);
  assert.equal(h.pendingRafs.size, 0);

  // Returning via pageshow while visible resumes cleanly with one RAF.
  h.doc.hidden = false;
  h.win.dispatch('pagehide', { persisted: true });
  assert.equal(h.flushArchives, 2);
  h.setClock(900);
  h.win.dispatch('pageshow', { persisted: true });
  assert.equal(h.clockResets.at(-1), 900);
  assert.equal(h.pendingRafs.size, 1);
  h.stepRaf(916);
  assert.deepEqual(h.frames, [916]);
  assert.equal(h.disposeCalls, 0);
});

test('pagehide(persisted: false) flushes archive, cancels RAF/timers, removes listeners, and disposes idempotently', () => {
  const h = createHarness(false);
  let timerFired = false;
  let auxRafFired = false;

  h.lifecycle.start();
  h.lifecycle.scheduleTimeout(() => { timerFired = true; }, 1500);
  h.lifecycle.scheduleAfterFrame(() => { auxRafFired = true; });
  assert.equal(h.pendingRafs.size, 2); // main loop + aux RAF
  assert.equal(h.pendingTimers.size, 1);

  h.win.dispatch('pagehide', { persisted: false });

  assert.equal(h.flushArchives, 1);
  assert.equal(h.disposeCalls, 1);
  assert.equal(h.lifecycle.isDisposed, true);
  assert.equal(h.lifecycle.currentRafId, null);
  assert.equal(h.pendingRafs.size, 0);
  assert.equal(h.pendingTimers.size, 0);
  assert.equal(h.doc.totalListeners(), 0);
  assert.equal(h.win.totalListeners(), 0);
  assert.equal(h.canvas.totalListeners(), 0);

  // Subsequent events or duplicate dispose() calls are complete no-ops.
  h.flushTimers();
  h.stepRaf(999);
  assert.equal(timerFired, false);
  assert.equal(auxRafFired, false);

  h.lifecycle.dispose();
  h.win.dispatch('pagehide', { persisted: false });
  h.win.dispatch('pageshow', { persisted: true });
  h.doc.dispatch('visibilitychange');
  assert.equal(h.disposeCalls, 1);
  assert.equal(h.flushArchives, 1);
  assert.equal(h.lifecycle.scheduleTimeout(() => { timerFired = true; }, 10), null);
  assert.equal(h.lifecycle.scheduleAfterFrame(() => { auxRafFired = true; }), null);
});

test('TerrainLighting.dispose() disposes held textures idempotently and blocks post-dispose warm/update/select', async (t) => {
  const previousImage = globalThis.Image;
  t.after(() => {
    if (previousImage === undefined) delete (globalThis as Record<string, unknown>).Image;
    else globalThis.Image = previousImage;
  });
  globalThis.Image = class { async decode() {} } as unknown as typeof Image;

  const fetchMock = t.mock.method(globalThis, 'fetch', async () => new Response('fake-webp'));
  const applied: Array<[THREE.Texture | null, THREE.Texture | null, readonly number[]]> = [];
  const lighting = terrainLighting((cobalt, steppe, weights) => {
    applied.push([cobalt, steppe, [...weights]]);
  });

  await lighting.select('cobalt-twilight');
  lighting.update(4);
  const cobaltTex = applied.at(-1)?.[0];
  assert.ok(cobaltTex instanceof THREE.Texture);

  await lighting.select('overcast-steppe');
  lighting.update(1.6); // mid-blend: both cobalt & steppe textures are active in `textures`
  const steppeTex = applied.at(-1)?.[1];
  assert.ok(steppeTex instanceof THREE.Texture);

  let cobaltDisposed = 0;
  let steppeDisposed = 0;
  cobaltTex.addEventListener('dispose', () => { cobaltDisposed++; });
  steppeTex.addEventListener('dispose', () => { steppeDisposed++; });

  const callsBeforeDispose = fetchMock.mock.callCount();
  const appliedBeforeDispose = applied.length;

  lighting.dispose();
  assert.equal(cobaltDisposed, 1);
  assert.equal(steppeDisposed, 1);

  // Second dispose is idempotent and does not re-dispose cleared textures.
  lighting.dispose();
  assert.equal(cobaltDisposed, 1);
  assert.equal(steppeDisposed, 1);

  // warm(), update(), and select() do nothing after dispose.
  await lighting.warm();
  await lighting.select('cobalt-twilight');
  lighting.update(4);
  assert.equal(fetchMock.mock.callCount(), callsBeforeDispose);
  assert.equal(applied.length, appliedBeforeDispose);
});

test('TerrainLighting.dispose() aborts in-flight select() without leaking a decoded Texture', async (t) => {
  const previousImage = globalThis.Image;
  t.after(() => {
    if (previousImage === undefined) delete (globalThis as Record<string, unknown>).Image;
    else globalThis.Image = previousImage;
  });
  globalThis.Image = class { async decode() {} } as unknown as typeof Image;

  let resolveFetch!: (res: Response) => void;
  let capturedSignal: AbortSignal | undefined;
  t.mock.method(globalThis, 'fetch', (_url: unknown, init?: RequestInit) => {
    capturedSignal = init?.signal ?? undefined;
    return new Promise<Response>(resolve => { resolveFetch = resolve; });
  });

  const applied: unknown[] = [];
  const lighting = terrainLighting((...args) => applied.push(args));
  const pending = lighting.select('cobalt-twilight');
  lighting.dispose();
  assert.equal(capturedSignal?.aborted, true);
  resolveFetch(new Response('late-cobalt'));
  await pending;
  lighting.update(4);
  assert.equal(applied.length, 0);
});

test('CrawlerAudio.dispose() stops oscillators/sources, disconnects nodes, closes AudioContext safely, and is idempotent', async (t) => {
  const createdSources: Array<{ started: number; stopped: number; disconnected: number }> = [];
  const createdNodes: Array<{ disconnected: number }> = [];
  let closeCalls = 0;
  let resumeCalls = 0;
  let ctxCount = 0;

  class FakeParam {
    value = 0;
    setValueAtTime(v: number) { this.value = v; }
    setTargetAtTime(v: number) { this.value = v; }
    exponentialRampToValueAtTime(v: number) { this.value = v; }
  }

  class FakeNode {
    disconnected = 0;
    constructor() { createdNodes.push(this); }
    connect(target: unknown) { return target; }
    disconnect() { this.disconnected++; }
  }

  class FakeSource extends FakeNode {
    started = 0;
    stopped = 0;
    loop = false;
    buffer: unknown = null;
    type = 'sawtooth';
    frequency = new FakeParam();
    playbackRate = new FakeParam();
    onended: (() => void) | null = null;
    constructor() {
      super();
      createdSources.push(this);
    }
    start() { this.started++; }
    stop() { this.stopped++; }
  }

  class FakeGain extends FakeNode {
    gain = new FakeParam();
  }

  class FakeFilter extends FakeNode {
    type = 'lowpass';
    frequency = new FakeParam();
    Q = new FakeParam();
  }

  class FakePanner extends FakeNode {
    pan = new FakeParam();
  }

  class FakeAudioContext {
    state = 'suspended';
    currentTime = 1;
    sampleRate = 100;
    destination = {};
    constructor() { ctxCount++; }
    createGain() { return new FakeGain(); }
    createBiquadFilter() { return new FakeFilter(); }
    createOscillator() { return new FakeSource(); }
    createBufferSource() { return new FakeSource(); }
    createStereoPanner() { return new FakePanner(); }
    createBuffer(_ch: number, len: number) {
      const data = new Float32Array(len);
      return { getChannelData: () => data };
    }
    async decodeAudioData() { return {}; }
    async resume() { resumeCalls++; this.state = 'running'; }
    close() {
      closeCalls++;
      this.state = 'closed';
      return Promise.reject(new Error('already closing'));
    }
  }

  const prevAudioCtx = (globalThis as Record<string, unknown>).AudioContext;
  t.after(() => {
    if (prevAudioCtx === undefined) delete (globalThis as Record<string, unknown>).AudioContext;
    else (globalThis as Record<string, unknown>).AudioContext = prevAudioCtx;
  });
  (globalThis as Record<string, unknown>).AudioContext = FakeAudioContext;
  t.mock.method(globalThis, 'fetch', async () => new Response(new ArrayBuffer(8), { status: 200 }));

  const audio = new CrawlerAudio();
  assert.equal(audio.toggleMute(), false);
  assert.equal(ctxCount, 1);
  assert.equal(resumeCalls, 1);

  // Let Machinery async fetch/decode settle so loop sources are also created.
  await new Promise(resolve => setTimeout(resolve, 10));

  // Trigger a transient railgun oscillator as well.
  audio.playRailgun();
  assert.ok(createdSources.length >= 6); // 5 procedural + railgun + machinery loops

  audio.dispose();
  assert.equal(closeCalls, 1);
  assert.equal(audio.muted, true);
  for (const src of createdSources) {
    assert.ok(src.stopped >= 1, 'every active oscillator/source must be stopped');
  }
  for (const node of createdNodes) {
    assert.ok(node.disconnected >= 1, 'every audio node must be disconnected');
  }

  // Idempotent second dispose and guarded post-dispose calls must not re-open AudioContext.
  const stopsAfterFirst = createdSources.map(s => s.stopped);
  audio.dispose();
  assert.equal(closeCalls, 1);
  assert.deepEqual(createdSources.map(s => s.stopped), stopsAfterFirst);
  assert.equal(audio.toggleMute(), true);
  assert.equal(ctxCount, 1);
  audio.playRailgun();
  // Ensure rejected close() promise was swallowed without unhandledRejection.
  await new Promise(resolve => setTimeout(resolve, 5));
});

test('HdrScenePass.dispose() and disposeSceneResources() deduplicate and free all GPU resources', () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();

  // HdrScenePass idempotent disposal of target + depth texture.
  const hdrPass = new HdrScenePass(scene, camera, 4);
  let targetDisposed = 0;
  let depthDisposed = 0;
  hdrPass.target.addEventListener('dispose', () => { targetDisposed++; });
  hdrPass.depth.addEventListener('dispose', () => { depthDisposed++; });
  hdrPass.dispose();
  hdrPass.dispose();
  assert.equal(targetDisposed, 1);
  assert.equal(depthDisposed, 1);

  // Deduplicated scene disposal: shared geometry, shared material, textures, ShaderMaterial uniform textures,
  // environment, background, and lights.
  const sharedGeo = new THREE.BoxGeometry(1, 1, 1);
  const sharedTex = new THREE.Texture();
  const uniformTexA = new THREE.Texture();
  const uniformTexB = new THREE.Texture();
  const envTex = new THREE.Texture();
  const bgTex = new THREE.Texture();
  const sharedMat = new THREE.MeshStandardMaterial({ map: sharedTex, roughnessMap: sharedTex });
  const shaderMat = new THREE.ShaderMaterial({
    uniforms: {
      uPrimary: { value: uniformTexA },
      uList: { value: [uniformTexB, sharedTex] },
    },
  });

  const meshA = new THREE.Mesh(sharedGeo, sharedMat);
  const meshB = new THREE.Mesh(sharedGeo, [sharedMat, shaderMat]);
  const sun = new THREE.DirectionalLight(0xffffff, 1);
  const shadowMap = new THREE.WebGLRenderTarget(4, 4);
  sun.shadow.map = shadowMap;
  const hemi = new THREE.HemisphereLight(0x88aacc, 0x332211, 0.5);

  scene.environment = envTex;
  scene.background = bgTex;
  scene.add(meshA, meshB, sun, hemi);

  const counts = {
    geo: 0, sharedMat: 0, shaderMat: 0, sharedTex: 0,
    uniformTexA: 0, uniformTexB: 0, envTex: 0, bgTex: 0, shadowMap: 0, hemi: 0,
  };
  sharedGeo.addEventListener('dispose', () => { counts.geo++; });
  sharedMat.addEventListener('dispose', () => { counts.sharedMat++; });
  shaderMat.addEventListener('dispose', () => { counts.shaderMat++; });
  sharedTex.addEventListener('dispose', () => { counts.sharedTex++; });
  uniformTexA.addEventListener('dispose', () => { counts.uniformTexA++; });
  uniformTexB.addEventListener('dispose', () => { counts.uniformTexB++; });
  envTex.addEventListener('dispose', () => { counts.envTex++; });
  bgTex.addEventListener('dispose', () => { counts.bgTex++; });
  shadowMap.addEventListener('dispose', () => { counts.shadowMap++; });
  hemi.addEventListener('dispose', () => { counts.hemi++; });

  disposeSceneResources(scene);

  assert.deepEqual(counts, {
    geo: 1, sharedMat: 1, shaderMat: 1, sharedTex: 1,
    uniformTexA: 1, uniformTexB: 1, envTex: 1, bgTex: 1, shadowMap: 1, hemi: 1,
  });
  assert.equal(scene.environment, null);
  assert.equal(scene.background, null);
  assert.equal(scene.children.length, 0);
});

test('RenderStage.dispose() is idempotent, frees all passes/skies/scene/renderer, and loses WebGL context safely', (t) => {
  const fakeWin = new FakeEventTarget();
  const prevWin = (globalThis as Record<string, unknown>).window;
  t.after(() => {
    if (prevWin === undefined) delete (globalThis as Record<string, unknown>).window;
    else (globalThis as Record<string, unknown>).window = prevWin;
  });
  (globalThis as Record<string, unknown>).window = fakeWin;

  const log: string[] = [];
  const onResize = () => {};
  fakeWin.addEventListener('resize', onResize);

  const scene = new THREE.Scene();
  const photo = new THREE.Texture();
  photo.addEventListener('dispose', () => log.push('photo'));

  const meshGeo = new THREE.BoxGeometry(1, 1, 1);
  const meshMat = new THREE.MeshStandardMaterial();
  meshGeo.addEventListener('dispose', () => log.push('meshGeo'));
  meshMat.addEventListener('dispose', () => log.push('meshMat'));
  scene.add(new THREE.Mesh(meshGeo, meshMat));

  const sky1 = new THREE.WebGLRenderTarget(4, 4);
  const sky2 = new THREE.WebGLRenderTarget(4, 4);
  sky1.addEventListener('dispose', () => log.push('sky1'));
  sky2.addEventListener('dispose', () => log.push('sky2'));
  scene.environment = sky1.texture;

  const waterMat = new THREE.ShaderMaterial({ uniforms: {} });
  const mirror = new ReefMirror(new THREE.Object3D(), waterMat);
  const mirrorRt = new THREE.WebGLRenderTarget(2, 2);
  mirrorRt.addEventListener('dispose', () => log.push('mirrorRt'));
  (mirror as unknown as { target?: THREE.WebGLRenderTarget }).target = mirrorRt;

  const aoPass = { dispose: () => log.push('aoPass') };
  const airPass = { dispose: () => log.push('airPass') };
  const bloomPass = {
    materialHighPassFilter: { dispose: () => log.push('bloomHighPass') },
    dispose: () => log.push('bloomPass'),
  };
  const outputPass = { dispose: () => log.push('outputPass') };
  const smaaPass = { dispose: () => log.push('smaaPass') };

  let loseContextCalls = 0;
  let throwOnLose = false;
  const fakeStage = {
    disposed: false,
    pmremDisposed: false,
    onResize,
    mirror,
    scene,
    photo,
    scenePass: { dispose: () => log.push('scenePass') },
    aoPass,
    airPass,
    bloomPass,
    smaaPass,
    composer: {
      passes: [aoPass, airPass, bloomPass, outputPass, smaaPass],
      dispose: () => log.push('composer'),
    },
    pmrem: { dispose: () => log.push('pmrem') },
    skies: [undefined, sky1, sky2],
    skyMix: { skyB: { value: sky1.texture }, skyC: { value: sky2.texture }, skyWeights: { value: new THREE.Vector3() } },
    renderer: {
      dispose: () => log.push('renderer'),
      getContext: () => ({
        getExtension: (name: string) => name === 'WEBGL_lose_context' ? {
          loseContext: () => {
            loseContextCalls++;
            log.push('loseContext');
            if (throwOnLose) throw new Error('context already lost');
          },
        } : null,
      }),
    },
  };

  RenderStage.prototype.dispose.call(fakeStage);

  assert.equal(fakeWin.count('resize'), 0);
  assert.equal(loseContextCalls, 1);
  assert.equal(fakeStage.skies.length, 0);
  assert.equal(scene.environment, null);
  assert.deepEqual(log, [
    'mirrorRt',
    'scenePass',
    'bloomHighPass',
    'aoPass',
    'airPass',
    'bloomPass',
    'smaaPass',
    'outputPass',
    'composer',
    'pmrem',
    'sky1',
    'sky2',
    'meshGeo',
    'photo',
    'meshMat',
    'renderer',
    'loseContext',
  ]);

  // Second call is strictly idempotent.
  RenderStage.prototype.dispose.call(fakeStage);
  assert.equal(loseContextCalls, 1);
  assert.equal(log.length, 17);

  // Errors thrown by WEBGL_lose_context.loseContext() are caught cleanly.
  throwOnLose = true;
  const throwingStage = {
    ...fakeStage,
    disposed: false,
    pmremDisposed: true,
    scene: new THREE.Scene(),
    skies: [],
    mirror: undefined,
  };
  assert.doesNotThrow(() => RenderStage.prototype.dispose.call(throwingStage));
  assert.equal(loseContextCalls, 2);
});
