import { SurveyAim } from './vehicle/surveyAim.ts';
import { LoadingManager } from 'three';
import './ui/hud.css';
import { Expedition, TAKE_SECONDS } from './sim/expedition.ts';
import { frameExpedition } from './camera/expeditionCamera.ts';
import { Gravel } from './fx/gravel.ts';
import { CrawlerAudio } from './audio/crawlerAudio.ts';
import { CinematicCamera, type CameraMode } from './camera/cinematicCamera.ts';
import { AmbientMotesSystem } from './fx/ambientMotes.ts';
import { ContactDustSystem } from './fx/dustParticles.ts';
import { TireTrackSystem } from './fx/tireTracks.ts';
import { TurretPulseFx } from './fx/turretFx.ts';
import { SUN_PRESETS } from './gi/bounceGI.ts';
import { CalderaBounceSidecar } from './gi/calderaBounce.ts';
import { RenderStage } from './render/stage.ts';
import {
  createCrawlerState,
  initRapierPhysics,
  recoverCrawler,
  resetCourseRun,
  stepCrawler,
  teleportCrawlerToZ,
  triggerTurretRecoil,
  type ControlInput,
} from './sim/crawlerSim.ts';
import { smoothstep } from './sim/math.ts';
import { PaceRover } from './world/paceRover.ts';
import { CHECKPOINTS, RIM_GATES } from './sim/worldLayout.ts';
import { HudController } from './ui/hud.ts';
import { CrawlerView, loadCrawlerAssets } from './vehicle/crawlerView.ts';
import { SkyBlend } from './gi/skyBlend.ts';
import { terrainLighting } from './gi/terrainLighting.ts';
import { buildEnvironment } from './world/environmentView.ts';

interface OwaRuntime {
  ready?: () => void;
  score?: (value: number, opts?: { unit?: string; board?: string }) => void;
  event?: (name: string, data?: Record<string, unknown>) => void;
}

function getOwa(): OwaRuntime | undefined {
  return (window as unknown as { OWA?: OwaRuntime }).OWA;
}

export async function main(resolveAsset: (url: string) => string): Promise<void> {
  const bootStatus = document.getElementById('boot-status');
  const canvas = document.getElementById('viewport') as HTMLCanvasElement;
  const stage = new RenderStage(canvas);

  // Real @marginsystems/bounce-light Web Worker sidecar (zero main-thread freeze!)
  const bounce = new CalderaBounceSidecar();

  let presetIndex = 0;
  let giEnabled = true;
  let tracksDown = false;
  let guided = true;
  let slowmo = false;
  let paused = false;

  const initialPreset = SUN_PRESETS[presetIndex]!;
  const sky = new SkyBlend();
  stage.prepareSky(0, initialPreset);
  stage.applySunPreset(initialPreset, sky.weights);

  const manager = new LoadingManager().setURLModifier(resolveAsset);

  // Launch Rapier3D WASM + @marginsystems/bounce-light Web Worker IN PARALLEL with loading all CAD GLBs!
  const bouncePromise = bounce.bake(initialPreset);
  const [env, crawlerAssets] = await Promise.all([
    buildEnvironment(bounce, manager),
    loadCrawlerAssets(bounce, manager),
    initRapierPhysics(),
  ]);
  if (bootStatus) bootStatus.textContent = 'Rendering first frame';
  // Paint the status before synchronous scene setup and shader compilation.
  await new Promise<void>(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
  stage.scene.add(env.group);

  const crawlerView = new CrawlerView(bounce, crawlerAssets);
  stage.scene.add(crawlerView.root);

  const dust = new ContactDustSystem();
  stage.scene.add(dust.points);

  const gravel = new Gravel();
  stage.scene.add(gravel.mesh);

  const tracks = new TireTrackSystem();
  stage.scene.add(tracks.mesh);

  const turretFx = new TurretPulseFx();
  stage.scene.add(turretFx.group);

  const motes = new AmbientMotesSystem(320);
  stage.scene.add(motes.points);

  const sim = createCrawlerState(152, true);
  const cam = new CinematicCamera(canvas);
  const audio = new CrawlerAudio();

  const paceRover = new PaceRover();
  stage.scene.add(paceRover.group);
  let pbKey = 'caldera.pb.seconds';
  let bestTimeSec = readBest();
  function readBest(): number | null {
    try {
      const parsed = Number(localStorage.getItem(pbKey));
      if (Number.isFinite(parsed) && parsed > 5) return parsed;
    } catch {
      // Ignore restricted sandbox storage
    }
    return null;
  }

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

  const lighting = terrainLighting(env.setTerrainLight);
  function applySky(preset: typeof initialPreset) {
    stage.applySunPreset(preset, sky.weights);
    env.waterMaterial.uniforms['uSunDir']!.value.set(...preset.dir);
    env.waterMaterial.uniforms['uSkyColor']!.value.setRGB(...preset.skyHorizon);
  }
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

  const startNewRun = () => {
    tracksDown = false;
    resetCourseRun(sim);
    tracks.reset();
    lastReportedCp = 0;
    reportedFinish = false;
    usedZoneJump = false;
    guided = false;
    hud.hideFinish();
    cam.snapTo(sim, stage.camera);
    syncHudFlags();
  };

  const sight = new SurveyAim(canvas, () => fireRailgunPulse());
  let lastPulseAt = -10;
  const fireRailgunPulse = () => {
    if (paused || take || cam.mode === 'cab' || simTime - lastPulseAt < 0.38) return;
    lastPulseAt = simTime;
    const shot = turretFx.fireFromTurret(crawlerView.barrelPivot);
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
    onTogglePause: () => {
      paused = !paused;
      syncHudFlags();
    },
    onCycleCamera: () => {
      cam.cycleMode();
      syncHudFlags();
    },
    onRunAgain: startNewRun,
  });
  hud.setBestTime(bestTimeSec);

  const routeButton = document.getElementById('btn-route')!;
  function changeRoute() {
    if (take) return;
    const rim = sim.gates !== RIM_GATES;
    sim.gates = rim ? RIM_GATES : CHECKPOINTS;
    pbKey = rim ? 'caldera.rim.seconds' : 'caldera.pb.seconds';
    bestTimeSec = readBest();
    hud.setBestTime(bestTimeSec);
    routeButton.textContent = rim ? '7 · CALDERA RUN' : '7 · RIM RALLY';
    startNewRun();
    hud.showSplitToast(rim ? 'RIM RALLY · BEAT THE BLUE GHOST' : 'CALDERA RUN · SPIRE OUTPOST');
  }
  routeButton.addEventListener('click', changeRoute);
  const syncHudFlags = () => {
    hud.setFlags(guided, slowmo, audio.muted, paused, cam.mode);
  };

  let take: Expedition | null = null;
  let restoreMachinery: (() => void) | undefined;
  let takeTracks: TireTrackSystem | undefined;
  let savedFill = stage.hemiLight.intensity;
  const savedCamera = stage.camera.clone();
  function toggleTake(): void {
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
      env.update(simTime, sim.z);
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
    turretFx.group.visible = !take;
    keys.clear();
    tracks.mesh.visible = !take;
    if (takeTracks) {
      takeTracks.mesh.visible = !!take;
      takeTracks.reset();
    }
    gravel.reset();
    dust.reset();
  }

  const lift = document.querySelector<HTMLButtonElement>('#track-lift')!;
  function toggleTracks() {
    if (take || paused) return;
    tracksDown = !tracksDown;
    lift.blur();
  }
  lift.addEventListener('click', toggleTracks);
  window.addEventListener('keydown', (e) => {
    const code = e.code;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (code === 'KeyM') {
      if (!e.repeat) {
        audio.toggleMute();
        syncHudFlags();
      }
      return;
    }
    if (code === 'KeyJ' || take) {
      e.preventDefault();
      if (!e.repeat && (code === 'KeyJ' || code === 'Escape')) toggleTake();
      return;
    }
    if (code === 'Space' || code.startsWith('Arrow')) {
      e.preventDefault();
    }
    keys.add(code);

    if (code === 'KeyW' || code === 'KeyS' || code === 'KeyA' || code === 'KeyD' || code === 'ShiftLeft' || code === 'ShiftRight' || code.startsWith('Arrow')) {
      if (guided) {
        guided = false;
        syncHudFlags();
      }
    }

    if (e.repeat) return;
    if (code === 'Digit7') changeRoute();
    else if (code === 'KeyQ') {
      toggleTracks();
    } else if (code === 'KeyF') {
      fireRailgunPulse();
    } else if (code === 'KeyG') {
      guided = !guided;
      syncHudFlags();
    } else if (code === 'KeyT') {
      slowmo = !slowmo;
      syncHudFlags();
    } else if (code === 'KeyB') {
      giEnabled = !giEnabled;
      applyGiState();
    } else if (code === 'KeyL') {
      cycleSunPreset();
    } else if (code === 'KeyC') {
      cam.cycleMode();
      syncHudFlags();
    } else if (code === 'KeyR') {
      if (sim.courseComplete) {
        startNewRun();
      } else {
        recoverCrawler(sim);
        cam.snapTo(sim, stage.camera);
      }
    } else if (code === 'KeyP' || code === 'Escape') {
      paused = !paused;
      syncHudFlags();
    } else if (code === 'KeyH') {
      hud.toggleHelp();
    } else if (code === 'KeyV') {
      hud.toggleCinemaMode();
    } else if (code >= 'Digit1' && code <= 'Digit6') {
      const idx = Number(code.slice(5)) - 1;
      const cp = sim.gates[idx];
      if (cp) {
        usedZoneJump = true;
        hud.hideFinish();
        teleportCrawlerToZ(sim, cp.z + 10);
        sim.checkpointIndex = idx;
        sim.courseComplete = false;
        lastReportedCp = idx;
        reportedFinish = false;
        cam.snapTo(sim, stage.camera);
      }
    }
  });

  window.addEventListener('blur', () => keys.clear());
  window.addEventListener('keyup', (e) => {
    keys.delete(e.code);
  });

  const FIXED_DT = 1 / 120;
  let accum = 0;
  let lastTime = performance.now();
  let simTime = 0;
  let fpsSmoothed = 60;
  let lastReportedCp = 0;
  let reportedFinish = false;
  let usedZoneJump = false;

  void bouncePromise.then((stats) => {
    if (stats) {
      console.info(
        `[CALDERA RUN] @marginsystems/bounce-light Worker baked ${stats.pageCount} pages (${Math.round(stats.textureBytes / 1024)} KB, ${stats.lightCount} lights, ${stats.patchCount} bounce patches) in ${stats.bakeMs.toFixed(1)} ms`,
      );
      syncGiLabel(fpsSmoothed);
    }
  });

  (window as unknown as Record<string, unknown>)['__caldera'] = {
    waitReady: async () => {
      const stats = await bouncePromise;
      bounce.snapReady();
      syncGiLabel(fpsSmoothed);
      stage.render(simTime);
      return stats;
    },
    getStats: () => ({
      bounce: bounce.getStats(),
      bounceStrength: bounce.uniforms.uBounceStrength.value,
      bounceWetness: bounce.uniforms.uBounceWetness.value,
      x: sim.x,
      y: sim.y,
      z: sim.z,
      vy: Number(sim.vy.toFixed(2)),
      pitchDeg: Number((sim.pitch * 57.2958).toFixed(1)),
      rollDeg: Number((sim.roll * 57.2958).toFixed(1)),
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
    stepSim: (seconds: number, boost = false) => {
      const steps = Math.max(1, Math.round(seconds * 120));
      for (let i = 0; i < steps; i++) {
        stepCrawler(sim, { throttle: boost ? 1 : 0, steer: 0, brake: false, guided: boost ? false : guided, boost, tracksDown }, 1 / 120);
        if (i % 4 === 0) {
          env.wake.update(sim, 4 / 120);
          dust.update(sim, 4 / 120);
          tracks.update(sim);
        }
      }
      simTime += seconds;
      turretFx.update(Math.min(0.08, seconds));
      motes.update(sim.x, sim.y, sim.z, simTime);
      const wetness = smoothstep(-105, -130, sim.z) * smoothstep(-178, -152, sim.z);
      bounce.setWetness(wetness);
      bounce.snapReady();
      env.update(simTime, sim.z);
      crawlerView.sync(sim, simTime, stage.getPreset().dir, seconds);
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
      cam.mode = camMode;
      teleportCrawlerToZ(sim, z);
      const nextCp = sim.gates.findIndex((cp) => cp.z <= z + 14);
      sim.checkpointIndex = nextCp >= 0 ? nextCp : sim.gates.length - 1;
      sim.courseComplete = false;
      cam.setOrbit(yawOffset, pitchOffset, zoom);
      const wetness = smoothstep(-105, -130, sim.z) * smoothstep(-178, -152, sim.z);
      bounce.setWetness(wetness);
      env.update(simTime, sim.z);
      crawlerView.sync(sim, simTime, stage.getPreset().dir, 0);
      cam.snapTo(sim, stage.camera);
      stage.markShadowDirty();
      syncHudFlags();
    },
    setGuided: (on: boolean) => {
      guided = on;
      syncHudFlags();
    },
    setPaused: (on: boolean) => {
      paused = on;
      syncHudFlags();
    },
    setCinemaMode: (on: boolean) => {
      hud.setCinemaMode(on);
    },
  };

  applyGiState();
  syncHudFlags();
  env.update(0, sim.z);
  crawlerView.sync(sim, 0, stage.getPreset().dir, 0);
  cam.snapTo(sim, stage.camera);
  stage.updateSunTracking(sim.x, sim.y, sim.z);
  stage.render(0);
  hud.update(sim);
  hud.hideBoot();
  getOwa()?.ready?.();
  // Give the first playable frame a chance to paint before any optional I/O.
  requestAnimationFrame(() => setTimeout(() => void lighting.warm(), 1500));

  const input: ControlInput = { throttle: 0, steer: 0, brake: false, guided: true };
  let fpsPrintAccum = 0;

  function frame(now: number): void {
    requestAnimationFrame(frame);
    const frameSec = Math.max(0.001, (now - lastTime) / 1000);
    const rawDt = Math.min(0.05, frameSec);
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
      env.update(t, take.state.z);
      env.wake.update(take.state, viewDt);
      dust.update(take.state, t - before);
      gravel.update(take.state, t - before);
      takeTracks!.update(take.state);
      motes.update(take.state.x, take.state.y, take.state.z, t);
      canvas.style.opacity = String(smoothstep(0, .55, t) * (1 - smoothstep(29, TAKE_SECONDS, t)));
    } else if (!paused) {
      const timeScale = slowmo ? 0.28 : 1.0;
      const dt = rawDt * timeScale;
      viewDt = dt;
      simTime += dt;
      accum += dt;

      const fwd = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
      const str = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
      input.throttle = fwd;
      input.steer = str;
      input.brake = keys.has('Space');
      input.guided = guided;
      input.tracksDown = tracksDown;
      const label = tracksDown
        ? (sim.trackTravel < 0.999 ? 'ATD · LOWERING…' : 'Q · ATD → AWD')
        : (sim.trackTravel > 0.001 ? 'AWD · RAISING…' : 'Q · AWD → ATD');
      if (lift.textContent !== label) lift.textContent = label;
      lift.setAttribute('aria-pressed', String(tracksDown));
      input.boost = keys.has('ShiftLeft') || keys.has('ShiftRight');

      let substeps = 0;
      while (accum >= FIXED_DT && substeps < 14) {
        stepCrawler(sim, input, FIXED_DT);
        accum -= FIXED_DT;
        substeps++;
      }

      if (sim.checkpointIndex > lastReportedCp) {
        const cleared = sim.gates[sim.checkpointIndex - 1];
        lastReportedCp = sim.checkpointIndex;
        if (cleared && !sim.courseComplete) {
          hud.showSplitToast(`${cleared.name} · ${sim.courseElapsed.toFixed(1)}S`);
          audio.playCheckpoint(false);
        }
        getOwa()?.event?.('checkpoint', { index: sim.checkpointIndex, elapsed: Number(sim.courseElapsed.toFixed(2)) });
      }
      if (sim.courseComplete && !reportedFinish) {
        reportedFinish = true;
        audio.playCheckpoint(true);
        let isNewPb = false;
        const eligible = !usedZoneJump && sim.courseElapsed > 5;
        if (eligible) {
          if (bestTimeSec === null || sim.courseElapsed < bestTimeSec) {
            bestTimeSec = sim.courseElapsed;
            isNewPb = true;
            hud.setBestTime(bestTimeSec);
            try {
              localStorage.setItem(pbKey, bestTimeSec.toFixed(2));
            } catch {
              // Ignore restricted storage
            }
          }
          if (sim.gates === CHECKPOINTS) getOwa()?.score?.(Math.round(sim.courseElapsed * 1000), { unit: 'ms', board: 'caldera-run-time' });
        }
        hud.showFinish(sim.courseElapsed, bestTimeSec, isNewPb, sim.topSpeedKmh, sim.peakAirTime, eligible, sim.gates === RIM_GATES);
        getOwa()?.event?.('course_complete', { route: sim.gates === RIM_GATES ? 'rim' : 'caldera', elapsed: Number(sim.courseElapsed.toFixed(2)), guided });
      }

      // Ramp Neon's bounce-light wet-specular sheen smoothly when splashing through the Tidal Reef!
      const reefWetness = smoothstep(-105, -130, sim.z) * smoothstep(-178, -152, sim.z);
      bounce.setWetness(reefWetness);
      env.update(simTime, sim.z);
      env.wake.update(sim, dt);
      dust.update(sim, dt);
      gravel.update(sim, dt);
      tracks.update(sim);
      turretFx.update(dt);
      motes.update(sim.x, sim.y, sim.z, simTime);
    }

    const lightDt = Math.min(frameSec, 0.1);
    if (sky.advance(lightDt)) applySky(sky.sample());
    lighting.update(lightDt);
    bounce.update(now * 0.001, lightDt);
    const active = take?.state ?? sim;
    audio.setPaused(paused && !take);
    audio.update(active);
    const clock = take?.time ?? simTime;
    crawlerView.sync(active, clock, stage.getPreset().dir, viewDt, take?.time);
    if (take) frameExpedition(stage.camera, active, clock);
    else cam.update(sim, stage.camera, rawDt, simTime);
    sight.update(crawlerView, stage.camera, active, !take && !paused && cam.mode !== 'cab', viewDt);
    paceRover.update(!take && sim.gates === RIM_GATES && !usedZoneJump, sim.courseElapsed);
    const heatLive = crawlerView.getHeatShimmerData();
    if (heatLive) stage.setEngineHeatVents(heatLive.vents, heatLive.heatStrength, heatLive.trailDir);
    if (take || !paused) stage.markShadowDirty();
    stage.updateSunTracking(active.x, active.y, active.z);
    stage.render(clock);
    if (!take) hud.update(sim);
    else if (take.time >= TAKE_SECONDS) toggleTake();

    if (fpsPrintAccum > 0.45) {
      fpsPrintAccum = 0;
      syncGiLabel(fpsSmoothed);
    }
  }

  requestAnimationFrame(frame);
}
