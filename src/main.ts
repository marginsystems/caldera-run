import { REMIX } from './remix.config.ts';
import {loadStone} from './world/stone.ts';
import {loadSteel} from "./vehicle/steel.ts";
import {CoreStation} from './vehicle/coreStation.ts';
import {bindSkyProbes} from "./gi/skyProbes.ts";
import {installFieldKit} from './vehicle/fieldKit.ts';
import { SurveyAim } from './vehicle/surveyAim.ts';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { LoadingManager, TextureLoader, RepeatWrapping } from 'three';
import './ui/hud.css';
import './ui/approach.css';
import { Approach } from './sim/approach.ts';
import { Expedition, TAKE_SECONDS } from './sim/expedition.ts';
import { frameExpedition } from './camera/expeditionCamera.ts';
import { Gravel } from './fx/gravel.ts';
import { CrawlerAudio } from './audio/crawlerAudio.ts';
import { CrawlerFrame } from './camera/crawlerFrame.ts';
import { CinematicCamera, type CameraMode } from './camera/cinematicCamera.ts';
import { AmbientMotesSystem } from './fx/ambientMotes.ts';
import { ContactDustSystem } from './fx/dustParticles.ts';
import { TireTrackSystem } from './fx/tireTracks.ts';
import { TurretPulseFx } from './fx/turretFx.ts';
import { SUN_PRESETS } from './gi/bounceGI.ts';
import { CalderaBounceSidecar } from './gi/calderaBounce.ts';
import { ReefMirror } from './render/reefMirror.ts';
import { RenderStage } from './render/stage.ts';
import {
  createCrawlerState,
  initRapierPhysics,
  recoverCrawler,
  stepCrawler,
  teleportCrawlerToZ,
  triggerTurretRecoil,
  type ControlInput,
} from './sim/crawlerSim.ts';
import { smoothstep } from './sim/math.ts';
import { Patrols } from './world/patrols.ts';
import { HudController } from './ui/hud.ts';
import { DriveTouch } from './ui/driveTouch.ts';
import { Guide } from './ui/guide.ts';
import { coreScore } from './sim/rack.ts';
import { suspensionPanel } from './ui/suspension.ts';
import { parked } from './sim/parking.ts';
import { CrawlerView, loadCrawlerAssets } from './vehicle/crawlerView.ts';
import { DEFAULT_SKY, FADE_SECONDS, SkyBlend } from './gi/skyBlend.ts';
import { terrainLighting, type PickMap } from './gi/terrainLighting.ts';
import { buildEnvironment } from './world/environmentView.ts';
import { useHalfSizeMaps } from './vehicle/pbrTextures.ts';
import { AppLifecycle } from './lifecycle.ts';

interface OwaRuntime {
  ready?: () => void;
  score?: (value: number, opts: { unit: string; board: string; checkpoint?: boolean }) => unknown;
}

function getOwa(): OwaRuntime | undefined {
  return (window as unknown as { OWA?: OwaRuntime }).OWA;
}

export async function main(resolveAsset: (url: string) => string,
  loadArchive:()=>Promise<typeof import('./ui/archive.ts')>,
  late: ReadonlyMap<string, string>, onPhone: boolean): Promise<void> {
  const bootStatus = document.getElementById('boot-status');
  const canvas = document.getElementById('viewport') as HTMLCanvasElement;
  // A phone brings its own copies of the maps that load later. A computer uses the file beside the code.
  const pick: PickMap = (name, full) => late.get(name) ?? full;
  const photo = new TextureLoader().loadAsync(resolveAsset('./textures/kloofendal.webp'));
  const galleryUrl = late.get('textures/spillway_lightmap.png')!;

  if (onPhone) useHalfSizeMaps();

  // Real @marginsystems/bounce-light Web Worker sidecar (zero main-thread freeze!)
  const bounce = new CalderaBounceSidecar();

  let presetIndex = DEFAULT_SKY;
  let giEnabled = true;
  let tracksDown = false;
  let sharedDrive = false;
  let manualTravel: number | undefined;
  let wheelRequest = 0;
  let trimUsed = false;
  const trimKeys = new Set<string>();
  let leftJack=false, rightJack=false;
  let guided = false;
  let slowmo = false;
  let paused = false;
  let pauseBeforeHelp = false;
  let approach: Approach | undefined;
  let stopping = false;
  let disposed = false;
  const listenerAbort = new AbortController();
  const listenerOpts = { signal: listenerAbort.signal };

  const initialPreset = SUN_PRESETS[presetIndex]!;
  const sky = new SkyBlend(presetIndex);
  // Start decoding the existing Cobalt bake alongside the models. Only
  // update() calls the binding, after the environment has been assembled.
  const lighting = terrainLighting((...args) => env.setTerrainLight(...args), pick);
  void lighting.select(initialPreset.id);
  const manager = new LoadingManager().setURLModifier(resolveAsset);

  // Launch Rapier3D WASM + @marginsystems/bounce-light Web Worker IN PARALLEL with loading all CAD GLBs!
  const bouncePromise = bounce.bake(initialPreset);
  const [env, crawlerAssets, scoutAsset, kit, corer, , panorama] = await Promise.all([
    buildEnvironment(bounce, manager),
    loadCrawlerAssets(bounce, manager),
    new GLTFLoader(manager).loadAsync('./models/scout.glb'),
    new GLTFLoader(manager).loadAsync('./models/recovery.glb'),
    new GLTFLoader(manager).loadAsync('./models/corer.glb'),
    initRapierPhysics(),
    photo,
  ]);
  panorama.wrapS = RepeatWrapping;
  panorama.anisotropy = 16;
  const stage = new RenderStage(canvas,panorama,onPhone);
  stage.prepareSky(presetIndex, initialPreset);
  stage.applySunPreset(initialPreset, sky.weights);


  if (bootStatus) bootStatus.textContent = 'Rendering first frame';
  // Paint the status before synchronous scene setup and shader compilation.
  await new Promise<void>(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
  Object.assign(env.waterMaterial.uniforms, stage.skyUniforms);
  stage.scene.add(env.group);

  const crawlerView = new CrawlerView(bounce, crawlerAssets);
  const syncKit=installFieldKit(crawlerView.hullGroup,kit.scene,bounce);

  stage.scene.add(crawlerView.root);
  stage.mirror=new ReefMirror(crawlerView.root,env.waterMaterial);

  const dust = new ContactDustSystem();
  stage.scene.add(dust.points);

  const gravel = new Gravel();
  stage.scene.add(gravel.mesh);
  const lab=new CoreStation(crawlerView.hullGroup,corer.scene,env.bores,dust,gravel,bounce);
  lab.onCore=(cores,points)=>void getOwa()?.score?.(...coreScore(cores,points));

  const tracks = new TireTrackSystem();
  stage.scene.add(tracks.mesh);

  const turretFx = new TurretPulseFx();
  stage.scene.add(turretFx.group);

  const motes = new AmbientMotesSystem(320);
  stage.scene.add(motes.points);

  const sim = createCrawlerState(REMIX.world.startZ, true);
  const pose = new CrawlerFrame(sim);
  const cam = new CinematicCamera(canvas);
  const audio = new CrawlerAudio();

  const alert = document.getElementById('patrol-alert')!;
  alert.textContent = REMIX.patrols.alertText;
  const patrols = new Patrols(sim, () => audio.playRailgun(), scoutAsset.scene, Math.floor(Math.random()*0x100000000));
  stage.scene.add(patrols.group);
  const keys = new Set<string>();
  const giStatsEl = document.getElementById('gi-stats');

  const syncGiLabel = (fpsVal: number) => {
    const bStats = bounce.getStats();
    const calls = stage.getSceneDrawCalls();
    if (giStatsEl) {
      if (!giEnabled) {
        giStatsEl.textContent = `GI DISABLED (A/B) · ${Math.round(fpsVal)} FPS · ${calls} DRAWS`;
      } else if (bStats) {
        giStatsEl.textContent = `BOUNCE-LIGHT WORKER (${bStats.pageCount}P/${Math.round(bStats.bakeMs)}MS) + CYCLES 6B · ${Math.round(fpsVal)} FPS · ${calls} DRAWS`;
      } else {
        giStatsEl.textContent = `BOUNCE-LIGHT WORKER BAKING... · ${Math.round(fpsVal)} FPS · ${calls} DRAWS`;
      }
    }
  };

  const applyGiState = () => {
    bounce.setEnabled(giEnabled);
    env.setBakedLightmapEnabled(giEnabled);
    hud.setBounceState(giEnabled, SUN_PRESETS[presetIndex]!.label);
    syncGiLabel(fpsSmoothed);
  };

  function applySky(preset: typeof initialPreset) {
    stage.applySunPreset(preset, sky.weights);
    env.waterMaterial.uniforms['uSunDir']!.value.set(...preset.dir);
  }
  const probes=bindSkyProbes(crawlerView.root,patrols.group,gravel.mesh);
  stage.bindSkyReflections();
  applySky(initialPreset);
  const cycleSunPreset = () => {
    presetIndex = (presetIndex + 1) % SUN_PRESETS.length;
    const preset = SUN_PRESETS[presetIndex]!;
    stage.prepareSky(presetIndex, preset);
    sky.start(presetIndex);
    void lighting.select(preset.id);
    void bounce.bake(preset, () => syncGiLabel(fpsSmoothed));
    applyGiState();
  };

  const sight = new SurveyAim(canvas, () => fireRailgunPulse(), patrols.trace);
  cam.onTap = e => { if (!paused && !take && !lab.on && cam.mode !== 'cab') sight.tap(e, stage.camera); };
  let lastPulseAt = -10;
  const fireRailgunPulse = () => {
    if (paused || take || lab.on || cam.mode === 'cab' || simTime - lastPulseAt < REMIX.pulse.reload) return;
    lastPulseAt = simTime;
    const shot = turretFx.fireFromTurret(crawlerView.barrelPivot, patrols.trace);
    patrols.strike(shot.target);
    triggerTurretRecoil(sim, shot.direction);
    audio.playRailgun();
  };

  const hud = new HudController({
    onToggleGi: () => {
      giEnabled = !giEnabled;
      applyGiState();
    },
    onCycleSun: cycleSunPreset,
    onToggleMute: () => {
      audio.toggleMute();
      syncHudFlags();
    },
    onTogglePause: () => setPaused(!paused),
    onHelpChange: open => {
      if (open) pauseBeforeHelp = paused;
      setPaused(open || pauseBeforeHelp);
    },
    onToggleGuided: toggleGuided,
    onToggleSlowmo: toggleSlowmo,
    onTravel: travel,
    onCycleCamera: () => {
      cam.cycleMode();
      syncHudFlags();
    },
  });
  const syncHudFlags = () => {
    hud.setFlags(guided, slowmo, audio.muted, paused, cam.mode);
  };

  const touch = new DriveTouch(() => {
    endApproach();
    if (!guided) return;
    guided = false;
    syncHudFlags();
  }, () => fireRailgunPulse());
  const guide = new Guide(lab.used, () => lab.archive.points);
  function endApproach(note = '', brake = false) {
    stopping = brake;
    if (!approach) return;
    approach = undefined;
    guide.approach(false, note);
  }
  function clearInput() {
    keys.clear();
    trimKeys.clear();
    touch.release();
    cam.release();
    sight.clear();
  }
  function setPaused(on: boolean) {
    clearInput();
    // An interrupted approach brakes on the first live tick. Manual input
    // still releases that brake immediately, just as it does for Stop.
    if (on && approach) endApproach('', true);
    paused = on;
    syncHudFlags();
  }
  function toggleGuided() {
    if (lab.busy || take || dipping) return;
    endApproach();
    clearInput();
    lab.close();
    guided = !guided;
    syncHudFlags();
  }
  function toggleSlowmo() {
    slowmo = !slowmo;
    syncHudFlags();
  }
  function travel(index: number) {
    const z = REMIX.world.landmarks[index];
    if (z === undefined || paused || take || lab.busy || dipping) return;
    resetDrive(z);
    tracks.reset();
  }
  function toggleApproach() {
    if (take || dipping || paused || lab.on || archiveDialog.open || !guide.target) return;
    if (approach) return endApproach('', true);
    if (guide.stranded) return;
    if (guide.canScan && Math.hypot(sim.vx, sim.vz) < 1.4) return scan();
    // Do not override a held control or silently retract the player's jacks.
    if (leftJack || rightJack || touch.grip || touch.pedals.brake || touch.pedals.boost) return;
    // A held drive key would end the new approach on the next frame (prepareDrive), so refuse it here.
    if (['KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyE', 'KeyK', 'Space', 'ShiftLeft', 'ShiftRight'].some(k => keys.has(k))
      || ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].some(k => keys.has(k) && !trimKeys.has(k))) return;
    guided = stopping = false;
    lab.close();
    approach = new Approach(guide.target);
    guide.approach(true);
    syncHudFlags();
  }
  document.getElementById('goal')!.addEventListener('click', e => {
    (e.currentTarget as HTMLButtonElement).blur();
    toggleApproach();
  }, listenerOpts);
  const label = (key: string, text: string) => touch.on ? text : key + ' · ' + text;

  const curtain = document.getElementById('curtain')!;
  let dipping = false;
  /** Changes the scene behind black, so the view never jumps from one frame to the next. */
  async function dip(change: () => void): Promise<void> {
    if (dipping || disposed) return;
    dipping = true;
    await curtain.animate({ opacity: [0, 1] }, { duration: 220, easing: 'ease-in', fill: 'forwards' }).finished;
    if (disposed) {
      dipping = false;
      return;
    }
    try {
      change();
      // The first frame of a new scene can take long. Lift the curtain on the one after.
      for (let i = 0; i < 2; i++) {
        if (disposed) return;
        await new Promise(requestAnimationFrame);
      }
    } finally {
      for (const old of curtain.getAnimations()) old.cancel();
      if (!disposed) {
        curtain.animate({ opacity: [1, 0] }, { duration: 460, easing: 'ease-out' });
      }
      dipping = false;
    }
  }

  let take: Expedition | null = null;
  let restoreMachinery: (() => void) | undefined;
  let takeTracks: TireTrackSystem | undefined;
  let savedFill = stage.hemiLight.intensity;
  const savedCamera = stage.camera.clone();
  function toggleTake(): void {
    if (!take && (lab.busy || archiveDialog.open)) return;
    clearInput();
    if (take) {
      take.dispose();
      take = null;
      stage.hemiLight.intensity = savedFill;
      restoreMachinery?.();
      restoreMachinery = undefined;
      const aspect = stage.camera.aspect;
      stage.camera.copy(savedCamera);
      stage.camera.aspect = aspect;
      stage.camera.updateProjectionMatrix();
      canvas.style.removeProperty('opacity');
      stage.markShadowDirty();
      env.update(simTime, sim);
      motes.update(sim.x, sim.y, sim.z, simTime);
      bounce.setWetness(smoothstep(-105, -130, sim.z) * smoothstep(-178, -152, sim.z));
    } else {
      if (!takeTracks) {
        takeTracks = new TireTrackSystem();
        stage.scene.add(takeTracks.mesh);
      }
      savedCamera.copy(stage.camera);
      take = new Expedition();
      // Lift the shaded hubs without changing sun exposure or the driving view.
      savedFill = stage.hemiLight.intensity;
      stage.hemiLight.intensity = 1.05;
      restoreMachinery = crawlerView.parkForTake();
      bounce.setWetness(0);
      lastTime = performance.now();
    }
    document.body.classList.toggle('expedition', !!take);
    turretFx.group.visible = patrols.group.visible = !take;
    keys.clear();
    tracks.mesh.visible = !take;
    if (takeTracks) {
      takeTracks.mesh.visible = !!take;
      takeTracks.reset();
    }
    gravel.reset();
    dust.reset();
  }

  document.getElementById('help-take')!.addEventListener('click', () => {
    if (lab.busy) return;
    hud.toggleHelp(false);
    void dip(toggleTake);
  }, listenerOpts);
  // A finger has no J or Esc: any tap ends the expedition. The tap that started it is over before it begins.
  window.addEventListener('pointerup', (e) => { if (take && e.pointerType === 'touch') void dip(toggleTake); }, listenerOpts);

  const lift = document.querySelector<HTMLButtonElement>('#track-lift')!;
  const wheelButton = document.querySelector<HTMLButtonElement>('#wheel-lift')!;
  const autoButton = document.querySelector<HTMLButtonElement>('#track-auto')!;
  const hydraulics = document.querySelector<HTMLElement>('.hydraulics')!;
  const updateSuspension = suspensionPanel(
    (amount) => { if (!paused && !take && !lab.busy) wheelRequest = amount; },
    (amount) => { if (!paused && !take && !lab.busy) manualTravel = amount; },
  );
  autoButton.addEventListener('click', () => {
    if (paused || take || lab.busy) return;
    manualTravel = manualTravel === undefined ? sim.trackTravel : undefined;
    autoButton.blur();
  }, listenerOpts);
  function toggleWheels() {
    if (take || paused || lab.busy || archiveDialog.open) return;
    wheelRequest = wheelRequest > 0 ? 0 : 1;
    wheelButton.blur();
  }
  wheelButton.addEventListener('click', toggleWheels, listenerOpts);
  function trimHeight(delta: number) {
    if (keys.has('KeyY')) {
      wheelRequest = Math.max(0, Math.min(1, wheelRequest + delta));
      return;
    }
    manualTravel = Math.max(0, Math.min(1, (manualTravel ?? sim.trackTravel) + delta));
  }
  function toggleTracks() {
    if (take || paused || lab.busy) return;
    // Keep operator trim across clutch changes. Untrimmed modes use presets.
    if (sharedDrive) tracksDown = sharedDrive = false;
    else if (tracksDown) sharedDrive = true;
    else tracksDown = true;
    lift.blur();
  }
  lift.addEventListener('click', toggleTracks, listenerOpts);
  const jackButtons = [document.querySelector<HTMLButtonElement>('#jack-left')!,
    document.querySelector<HTMLButtonElement>('#jack-right')!];
  function toggleJack(side: number) {
    if (take || paused || lab.busy) return;
    if (side === 0) leftJack = !leftJack;
    else rightJack = !rightJack;
    jackButtons[side].blur();
  }
  jackButtons.forEach((button, side) => button.addEventListener('click', () => toggleJack(side), listenerOpts));
  let rockMaps:Promise<void>|undefined;
  function stoneMaps(){
    return rockMaps ??= loadStone(pick,lab.sample.material,env.bores.stone).catch(error=>{
      rockMaps=undefined;
      console.warn('Using base rock',error);
    });
  }
  const archiveDialog=document.createElement('dialog');
  archiveDialog.id='archive';
  archiveDialog.setAttribute('aria-label','Core inventory');
  document.body.append(archiveDialog);
  let resume=false, opening=0;
  archiveDialog.onclose=()=>{
    if(archiveDialog.open)return;
    setPaused(!resume);
  };
  async function inventory(){
    if(take||lab.busy||archiveDialog.open)return;
    const request=++opening;
    lab.archive.flush();
    resume=!paused;
    setPaused(true);
    const close=document.createElement('button');
    close.textContent='Close';
    close.onclick=()=>archiveDialog.close();
    archiveDialog.replaceChildren('Opening core inventory… ',close);
    archiveDialog.showModal();
    try{
      const {showArchive}=await loadArchive();
      if(request===opening && archiveDialog.open)showArchive(archiveDialog,lab.archive,sim,lab.sample.material,stoneMaps);
    }catch(error){
      if(request!==opening||!archiveDialog.open)return;
      console.warn('Inventory unavailable',error);
      archiveDialog.replaceChildren('Could not open the inventory. ',close);
    }
  }
  document.getElementById('geo-lab')!.addEventListener('click', inventory, listenerOpts);
  function scan(){
    if(take||paused||lab.busy)return;
    endApproach();
    guided=false;
    syncHudFlags();
    lab.toggle();
    void stoneMaps();
    lab.scan.blur();
  }
  function drill(){
    if(!take&&!paused)lab.start(sim);
    if (lab.busy) clearInput();
    lab.collect.blur();
  }
  lab.scan.addEventListener('click',scan,listenerOpts);
  lab.collect.addEventListener('click',drill,listenerOpts);
  function resetDrive(landmark?: number){
    clearInput();
    endApproach();
    guided = false;
    wheelRequest = 0;
    leftJack=rightJack=false;
    lab.close();
    if (landmark !== undefined) teleportCrawlerToZ(sim, landmark);
    else recoverCrawler(sim);
    guide.recovered();
    pose.capture(sim);
    cam.snapTo(sim, stage.camera);
    syncHudFlags();
  }
  function recover() {
    if (!take && !paused && !lab.busy) resetDrive();
  }
  const recoverButton=document.getElementById('recover')!;
  recoverButton.addEventListener('click',()=>{if(!take&&!paused&&!lab.busy)void dip(recover);recoverButton.blur();},listenerOpts);
  window.addEventListener('keydown', (e) => {
    const code = e.code;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (hud.helpOpen) {
      if (!e.repeat && (code === 'Escape' || code === 'KeyH')) hud.toggleHelp(false);
      return;
    }
    if (dipping) return;
    if(archiveDialog.open){
      if(code==='KeyU'&&!e.repeat && !(e.target instanceof HTMLInputElement))archiveDialog.close();
      return;
    }
    if(code==='KeyU'&&!e.repeat)return void inventory();
    if (code === 'KeyM') {
      if (!e.repeat) {
        audio.toggleMute();
        syncHudFlags();
      }
      return;
    }
    if (!e.repeat && code==='KeyN') return toggleApproach();
    if (!e.repeat && code==='KeyI') return scan();
    if (!e.repeat && code==='KeyO') return drill();
    if(lab.busy && ['KeyG','KeyJ','KeyZ','KeyX'].includes(code))return;
    if (code === 'KeyJ' || take) {
      e.preventDefault();
      if (!e.repeat && (code === 'KeyJ' || code === 'Escape')) void dip(toggleTake);
      return;
    }
    // Keep native slider keys local. A pointer adjustment releases focus on pointerup.
    if (e.target instanceof HTMLInputElement && e.target.type === 'range' && code.startsWith('Arrow')
        && !keys.has('KeyY') && !keys.has('KeyQ')) return;
    if (code === 'Space' || code.startsWith('Arrow')) {
      e.preventDefault();
    }
    if (code === 'KeyQ' || code === 'KeyY') {
      if (e.repeat || keys.has(code === 'KeyQ' ? 'KeyY' : 'KeyQ')) return;
      if (paused || lab.busy) return;
      trimUsed = false;
    }
    keys.add(code);
    if (keys.has('KeyQ') || keys.has('KeyY')) {
      for (const arrow of ['ArrowUp', 'ArrowDown']) {
        if (keys.has(arrow)) {
          if (!trimKeys.has(arrow) && !paused && !lab.busy) {
            trimHeight(arrow === 'ArrowUp' ? -.02 : .02);
          }
          trimUsed = true;
          trimKeys.add(arrow);
        }
      }
    }

    if (!trimKeys.has(code) && (code === 'Space' || code === 'KeyW' || code === 'KeyS' || code === 'KeyA' || code === 'KeyD' || code === 'ShiftLeft' || code === 'ShiftRight' || code.startsWith('Arrow'))) {
      endApproach();
      if (guided) {
        guided = false;
        syncHudFlags();
      }
    }

    if (e.repeat) return;
    // A key that works the rig opens its panel, so its state is on screen.
    if (/^Key[QYZXBL]$/.test(code)) hud.toggleRig(true);
    if (code === 'KeyZ') toggleJack(0);
    if (code === 'KeyX') toggleJack(1);
    if (code === 'KeyF') {
      fireRailgunPulse();
    } else if (code === 'KeyG') {
      toggleGuided();
    } else if (code === 'KeyT') {
      toggleSlowmo();
    } else if (code === 'KeyB') {
      giEnabled = !giEnabled;
      applyGiState();
    } else if (code === 'KeyL') {
      cycleSunPreset();
    } else if (code === 'KeyC') {
      cam.cycleMode();
      syncHudFlags();
    } else if (code === 'KeyR') {
      if (!paused && !lab.busy) void dip(recover);
    } else if (code === 'KeyP' || code === 'Escape') {
      setPaused(!paused);
    } else if (code === 'KeyH') {
      hud.toggleHelp();
    } else if (code === 'KeyV') {
      hud.toggleCinemaMode();
    } else if (/^Digit[1-7]$/.test(code) && !paused) {
      travel(Number(code.slice(5)) - 1);
    }
  }, listenerOpts);

  window.addEventListener('blur', clearInput, listenerOpts);
  window.addEventListener('keyup', (e) => {
    if (e.code === 'KeyY' && keys.has(e.code) && !trimUsed) toggleWheels();
    if (e.code === 'KeyQ' && keys.has(e.code) && !trimUsed) toggleTracks();
    keys.delete(e.code);
    trimKeys.delete(e.code);
  }, listenerOpts);

  const FIXED_DT = 1 / 120;
  let accum = 0;
  let lastTime = performance.now();
  let simTime = 0;
  let fpsSmoothed = 60;

  void bouncePromise.then((stats) => {
    if (stats) {
      console.info(
        `[CALDERA RUN] @marginsystems/bounce-light Worker baked ${stats.pageCount} pages (${Math.round(stats.textureBytes / 1024)} KB, ${stats.lightCount} lights, ${stats.patchCount} bounce patches) in ${stats.bakeMs.toFixed(1)} ms`,
      );
      syncGiLabel(fpsSmoothed);
    }
  });

  function prepareDrive(input: ControlInput) {
    const manual = input.throttle || input.steer || input.brake || input.boost || input.leftJack
      || input.rightJack || input.kneel || input.fullLift;
    if (manual) endApproach();
    const parkForScan = lab.on && !input.throttle && !input.steer && !input.boost && Math.abs(sim.forwardSpeed) < 1.4;
    input.sampleBrake = lab.busy || parkForScan;
    if (input.sampleBrake) {
      input.throttle = input.steer = 0;
      input.brake = true;
      input.boost = input.guided = input.fullLift = false;
      input.kneel = 0;
    }
  }

  // Live input and deterministic replays take the same route through the
  // suspension, survey and approach logic, including the final braking tick.
  function fixedStep(input: ControlInput) {
    patrols.step(FIXED_DT);
    if (approach) {
      const state = approach.step(sim, input, FIXED_DT);
      if (state === 'arrived') scan();
      else if (state === 'blocked') endApproach('Reposition for a clear approach', true);
    }
    const speed = Math.hypot(sim.vx, sim.vz);
    input.parkBrake = parked(input, speed);
    if (stopping) {
      input.brake = true;
      if (input.parkBrake) stopping = false;
    }
    pose.capture(sim);
    stepCrawler(sim, input, FIXED_DT);
    lab.step(sim, FIXED_DT);
  }

  (window as unknown as Record<string, unknown>)['__caldera'] = {
    waitReady: async () => {
      const stats = await bouncePromise;
      bounce.snapReady();
      syncGiLabel(fpsSmoothed);
      stage.render(simTime);
      return stats;
    },
    setReflection: (enabled:boolean)=>{stage.mirror!.enabled=enabled;},
    getStats: () => ({
      mirror:stage.mirror?.stats,
      render: stage.getRenderStats(),
      paused, guided, slowmo, approaching: !!approach, touch: touch.on,
      muted: audio.muted, boost: sim.boosting, pulseTime: lastPulseAt,
      cores: lab.used.size, scan: lab.on, drill: lab.busy, readyToDrill: lab.ready,
      fov: stage.camera.fov,
      bounce: bounce.getStats(),
      bounceStrength: bounce.uniforms.uBounceStrength.value,
      bounceWetness: bounce.uniforms.uBounceWetness.value,
      x: sim.x,
      y: sim.y,
      z: sim.z,
      vy: Number(sim.vy.toFixed(2)),
      pitchDeg: Number((sim.pitch * 57.2958).toFixed(1)),
      recovery:sim.rapierRig.jacks.map(j=>({length:j.length,axis:j.axis.toArray(),load:j.load})),
      turret:[sim.turretYaw,sim.turretPitch],
      rollDeg: Number((sim.roll * 57.2958).toFixed(1)),
      wheelLift: sim.wheelLift,
      groundedUnits: sim.units.filter((u) => u.grounded).length,
      wheelLengths: sim.units.filter((u) => u.spec.kind === 'wheel').map((u) => Number(u.length.toFixed(2))),
      wheelDeflections: sim.units.filter((u) => u.spec.kind === 'wheel').map((u) => Number(u.tireDeflection.toFixed(3))),
      speedKmh: Math.round(Math.abs(sim.forwardSpeed) * 3.6),
      fps: Math.round(fpsSmoothed),
      drawCalls: stage.getSceneDrawCalls(),
      giEnabled,
      sunPreset: SUN_PRESETS[presetIndex]!.id,
      camMode: cam.mode,
      researchPod: crawlerView.getResearchPodTelemetry(),
    }),
    /** Step the physics without waiting for frames; `drive` stands in for the player's hands. */
    stepSim: (seconds: number, boost = false, drive: Partial<ControlInput> = {}) => {
      const steps = Math.max(1, Math.round(seconds / FIXED_DT));
      for (let i = 0; i < steps; i++) {
        const held: ControlInput = { throttle: boost ? 1 : 0, steer: 0, brake: false, guided: boost ? false : guided, boost, tracksDown, sharedDrive, manualTravel, wheelLift:wheelRequest, leftJack,rightJack, ...drive };
        prepareDrive(held);
        fixedStep(held);
        if (i % 4 === 0) {
          env.wake.update(sim, 4 / 120);
          dust.update(sim, 4 / 120);
          tracks.update(sim);
        }
      }
      patrols.sync();
      simTime += seconds;
      turretFx.update(Math.min(0.08, seconds));
      motes.update(sim.x, sim.y, sim.z, simTime);
      const wetness = smoothstep(-105, -130, sim.z) * smoothstep(-178, -152, sim.z);
      bounce.setWetness(wetness);
      bounce.snapReady();
      env.update(simTime, sim);
      crawlerView.sync(sim, simTime, stage.getPreset().dir, seconds);
      pose.capture(sim);
      cam.snapTo(sim, stage.camera);
      const heatStep = crawlerView.getHeatShimmerData();
      if (heatStep) stage.setEngineHeatVents(heatStep.vents, heatStep.heatStrength, heatStep.trailDir);
      stage.updateSunTracking(sim.x, sim.y, sim.z);
      stage.markShadowDirty();
      hud.update(sim);
      stage.render(simTime);
      syncGiLabel(fpsSmoothed);
    },
    firePulse: () => {
      lastPulseAt = -10;
      fireRailgunPulse();
      turretFx.update(0.05);
      crawlerView.sync(sim, simTime, stage.getPreset().dir, 0.05);
      stage.render(simTime);
    },
    setGi: (on: boolean) => {
      giEnabled = on;
      applyGiState();
      if (on) bounce.snapReady();
      stage.render(simTime);
    },
    jumpToZ: (z: number, yawOffset = 0.62, pitchOffset = 0.22, zoom = 1.0, camMode: CameraMode = 'chase') => {
      clearInput();
      endApproach();
      guide.recovered();
      cam.mode = camMode;
      lab.close();
      wheelRequest = 0;
      teleportCrawlerToZ(sim, z);
      cam.setOrbit(yawOffset, pitchOffset, zoom);
      const wetness = smoothstep(-105, -130, sim.z) * smoothstep(-178, -152, sim.z);
      bounce.setWetness(wetness);
      env.update(simTime, sim);
      crawlerView.sync(sim, simTime, stage.getPreset().dir, 0);
      pose.capture(sim);
      cam.snapTo(sim, stage.camera);
      stage.markShadowDirty();
      syncHudFlags();
    },
    setGuided: (on: boolean) => {
      endApproach();
      guided = on;
      syncHudFlags();
    },
    setPaused,
    setCinemaMode: (on: boolean) => {
      hud.setCinemaMode(on);
    },
  };

  applyGiState();
  syncHudFlags();
  env.update(0, sim);
  crawlerView.sync(sim, 0, stage.getPreset().dir, 0);
  pose.capture(sim);
  cam.snapTo(sim, stage.camera);
  stage.updateSunTracking(sim.x, sim.y, sim.z);
  // Use the selected bake immediately if ready, otherwise fade it in when available.
  lighting.update(FADE_SECONDS);
  await stage.buildShaders();
  stage.render(0);
  hud.update(sim);
  hud.hideBoot();
  performance.mark("caldera-playable");
  getOwa()?.ready?.();

  const input: ControlInput = { throttle: 0, steer: 0, brake: false, guided: false };
  let fpsPrintAccum = 0;

  function frame(now: number): void {
    const frameSec = Math.max(0.001, (now - lastTime) / 1000);
    if (archiveDialog.open || hud.helpOpen) {
      audio.setPaused(true);
      lastTime = now;
      return;
    }
    const rawDt = Math.min(0.1, frameSec);
    lastTime = now;
    fpsSmoothed += (Math.min(144, 1 / frameSec) - fpsSmoothed) * 0.08;
    fpsPrintAccum += frameSec;

    let viewDt = 0;
    if (take) {
      const before = take.time;
      take.advance(Math.min(frameSec, .2));
      const t = take.time;
      viewDt = t - before;
      for (const cue of [5.1, 5.5, 5.9]) {
        if (before < cue && t >= cue) dust.shedFromHull(take.state);
      }
      env.wake.update(take.state, viewDt);
      dust.update(take.state, t - before);
      gravel.update(take.state, t - before);
      takeTracks!.update(take.state);
      motes.update(take.state.x, take.state.y, take.state.z, t);
      canvas.style.opacity = String(smoothstep(0, .55, t) * (1 - smoothstep(29, TAKE_SECONDS, t)));
    } else if (!paused) {
      const timeScale = slowmo ? REMIX.drive.slowMotion : 1.0;
      const dt = rawDt * timeScale;
      viewDt = dt;
      simTime += dt;
      accum += dt;

      // Keep consumed arrows out of throttle until released, even if the modifier comes up first.
      const trim = Number(trimKeys.has('ArrowDown')) - Number(trimKeys.has('ArrowUp'));
      if ((keys.has('KeyQ') || keys.has('KeyY')) && trim && !lab.busy) {
        trimHeight(trim * dt * .55);
      }
      input.manualTravel = manualTravel;
      input.wheelLift = wheelRequest;
      const fwd = touch.throttle + Number(keys.has('KeyW') || (keys.has('ArrowUp') && !trimKeys.has('ArrowUp')))
        - Number(keys.has('KeyS') || (keys.has('ArrowDown') && !trimKeys.has('ArrowDown')));
      const str = touch.steer + (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
      input.throttle = Math.max(-1, Math.min(1, fwd));
      input.steer = Math.max(-1, Math.min(1, str));
      input.brake = keys.has('Space') || touch.pedals.brake;
      input.guided = guided;
      input.tracksDown = tracksDown;
      input.sharedDrive = sharedDrive;
      input.leftJack=leftJack;
      input.rightJack=rightJack;
      input.fullLift=keys.has('KeyE');
      input.kneel=keys.has('KeyK') && !tracksDown ? .32 : 0;
      jackButtons.forEach((button, side) => {
        const on = side === 0 ? leftJack : rightJack;
        button.setAttribute('aria-pressed', String(on));
        const text = (side === 0 ? label('Z', 'Left') : label('X', 'Right')) + (on ? ' · Fold' : ' arm');
        if (button.textContent !== text) button.textContent = text;
      });
      input.boost = keys.has('ShiftLeft') || keys.has('ShiftRight') || touch.pedals.boost;
      prepareDrive(input);
      let substeps = 0;
      while (accum >= FIXED_DT && substeps < 14) {
        fixedStep(input);
        accum -= FIXED_DT;
        substeps++;
      }

      // Ramp Neon's bounce-light wet-specular sheen smoothly when splashing through the Tidal Reef!
      const reefWetness = smoothstep(-105, -130, sim.z) * smoothstep(-178, -152, sim.z);
      bounce.setWetness(reefWetness);
      env.wake.update(sim, dt);
      dust.update(sim, dt);
      gravel.update(sim, dt);
      tracks.update(sim);
      patrols.sync();
      const warning = patrols.units.some(u => u.status === 'hostile');
      if (alert.hidden === warning) alert.hidden = !warning;
      turretFx.update(dt);
      motes.update(sim.x, sim.y, sim.z, simTime);
    }

    const lightDt = Math.min(frameSec, 0.1);
    if (sky.advance(lightDt)) applySky(sky.sample());
    lighting.update(lightDt);
    bounce.update(now * 0.001, lightDt);
    const active = take?.state ?? pose.sample(sim, accum / FIXED_DT);
    audio.setPaused(paused && !take);
    audio.update(active);
    const clock = take?.time ?? simTime;
    env.update(clock, active);
    probes.update(lightDt,sky.weights,giEnabled);
    syncKit(active);
    crawlerView.sync(active, clock, stage.getPreset().dir, viewDt, take?.time);
    if (take) frameExpedition(stage.camera, active, clock);
    else cam.update(active, stage.camera, rawDt, simTime);
    lab.sync(active, stage.camera, !take, approach?.remaining);
    // Project the marker and sight through this frame's camera, including
    // any last-minute change of lens when the survey rig takes over.
    stage.camera.updateMatrixWorld();
    guide.update(sim, stage.camera, rawDt, lab, !take && !paused && cam.mode !== 'director', touch.on, Math.abs(input.throttle) > .5 && !input.brake);
    sight.update(crawlerView, stage.camera, take?.state ?? sim, !take && !lab.on && !paused && cam.mode !== 'cab', viewDt);
    const heatLive = crawlerView.getHeatShimmerData();
    if (heatLive) stage.setEngineHeatVents(heatLive.vents, heatLive.heatStrength, heatLive.trailDir);
    if (take || !paused) stage.markShadowDirty();
    stage.updateSunTracking(active.x, active.y, active.z);
    stage.render(clock);
    if (!take) {
      hud.update(sim, guide.stranded, lab.busy);
      if (hydraulics.inert !== (paused || hud.inCinema)) hydraulics.inert = paused || hud.inCinema;
      if (!paused) updateSuspension(sim, input, lab.busy);
    }
    else if (take.time >= TAKE_SECONDS) void dip(toggleTake);

    if (fpsPrintAccum > 0.45) {
      fpsPrintAccum = 0;
      syncGiLabel(fpsSmoothed);
    }
  }

  const lifecycle = new AppLifecycle({
    document,
    window,
    canvas,
    onFrame: frame,
    onClearInput: clearInput,
    onFlushArchive: () => lab.archive.flush(),
    onPauseAudio: () => audio.setPaused(true),
    onResetClock: (now) => {
      lastTime = now;
      accum = 0;
      pose.capture(sim);
    },
    onContextRestored: () => {
      stage.markShadowDirty();
    },
    onDispose: () => {
      disposed = true;
      listenerAbort.abort();
      archiveDialog.onclose = null;
      const safe = (fn: () => void) => {
        try { fn(); } catch { /* Best-effort teardown so remaining resources still dispose. */ }
      };
      if (take) {
        const activeTake = take;
        take = null;
        safe(() => activeTake.dispose());
      }
      safe(() => lighting.dispose());
      safe(() => bounce.dispose());
      safe(() => audio.dispose());
      safe(() => stage.dispose());
    },
  });

  // Give the first playable frame a chance to paint before any optional I/O.
  lifecycle.scheduleTimeoutAfterFrame(() => {
    void env.loadGallery(galleryUrl).catch(error => console.warn("Using live gallery lights", error));
    void probes.load().catch(error => console.warn("Using live lighting", error));
    void loadSteel(pick).catch(error => console.warn("Using base steel", error));
  }, 250);
  // Replay one cut per frame after startup. Survey exclusion is immediate.
  const pending = Array.from(lab.archive.sites);
  function restore() {
    const next = pending.shift();
    if (!next) return;
    const [r, id] = next;
    env.bores.advance(id, r.point, r.axis, r.depth, true, 5);
    if (pending.length) lifecycle.scheduleAfterFrame(restore);
  }
  if (pending.length) lifecycle.scheduleAfterFrame(() => { void stoneMaps(); restore(); });
  lifecycle.scheduleTimeoutAfterFrame(() => void lighting.warm(), 1500);

  lifecycle.start();
}
