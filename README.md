# Caldera Run

[Play in your browser](https://playcalderarun.com) · [Open Web Arcade listing](https://openwebarcade.com/games/caldera-run) · [Development clip on X](https://x.com/marginsystems/status/2133787568873541669)

Drive CR-07, a planetary research crawler with four steering wheels and four tracked bogies, across six volcanic checkpoints. Caldera Run is an open-source **Three.js and Rapier vehicle simulation** written in TypeScript. The repository includes the parametric CAD scripts, Blender baking tools and ready-to-load models.

[![CR-07 driving over a basalt ridge with its suspension extended](./cover.jpg)](https://playcalderarun.com)

**Press J for the 30-second expedition.** Watch the hydraulics lift the hull, follow the bogies through loose gravel, then pull back above the ridge. The sequence runs in a separate physics world. Your drive resumes when it finishes or when you press J or Esc.

**Stuck on a rock?** Press **Q** or click the drive selector. ATD lowers and powers the tracks and disengages the wheels. Use W/S to pull and A/D to pivot. Switch back to AWD to lift the tracks and drive on tires.

## Can you beat 25 seconds?

[Play Caldera Run](https://playcalderarun.com/) in a desktop browser. CR-07 starts in guided cruise with sound muted. Press **W** or **↑** to take the wheel, steer with **A/D** or **←/→**, and hold **Shift** to boost. Watch the checkpoint arrow as you cross the island from Basalt Saddle to Spire Outpost.

| Medal | Finish all six checkpoints in |
| --- | --- |
| Gold | 25.000 seconds or less |
| Silver | 35.000 seconds or less |
| Bronze | 50.000 seconds or less |

The finish card shows your time to the millisecond and the gap to the next medal. A run of 25.475 seconds earns silver. Shave off 0.475 seconds for gold.

Press **R** after finishing to start a fresh manual run, or choose **Free Roam** to explore. During a run, **R** recovers the crawler. Jumping to a zone with **1–6** turns that run into practice and skips medals, personal bests and leaderboard submissions. Finish and start a new run to compete again.

## Rim Rally

Press **7** or click **Rim Rally** to start in the highlands. Race through six flag pairs to Rim Pass before the blue pace rover disappears at 29 seconds. The rover follows a fixed route and you can pass through it. The highlands connect directly to the canyon. Keep driving after the finish to explore, or press **7** again to restart the original course. Rim times stay on this device and never enter the original leaderboard.

Move the mouse to turn the survey turret. The range marker follows the barrel, which turns at up to 108° per second. Click or press **F** to fire in its current direction. Twin tracers light the hull, the chassis pushes back and a terrain strike throws up sparks and dust. The pulse is a survey tool and does no damage.

## Run locally

Use Node.js 22.18+ or 24 LTS and npm. The tests run TypeScript directly in Node. The [GLB models](./public/models) ship with the project, so you can start without Python or Blender.

```sh
git clone https://github.com/marginsystems/caldera-run.git
cd caldera-run
npm ci
npm run dev
```

Open [localhost on port 5195](http://127.0.0.1:5195) in a WebGL 2 browser. Guided cruise starts automatically with audio muted. Press a driving key to take over.

| Command | What it does |
| --- | --- |
| `npm test` | Exercises suspension, lighting, camera paths and expedition playback |
| `npm run typecheck` | Checks TypeScript without bundling |
| `npm run build` | Type-checks and builds the static site in `dist/` |
| `npm run preview` | Serves the production build locally |

## How we built the crawler

**1. Start with the joints.** We modelled the hull, wheel hubs and linkages in Python with build123d and Open CASCADE. The [assembly audit](./cad/audit_cad_assembly.py) checks moving parts for intersections at different steering and suspension positions. Blender Cycles bakes ambient occlusion into the exported parts. The [field-service kit](./cad/build_service_kit.py) takes a shorter path from CAD solids to one vertex-coloured GLB.

**2. Drive the model from physics.** [Rapier](./src/sim/rapierEngine.ts) steps at 120 Hz. The [vehicle view](./src/vehicle/crawlerView.ts) uses the simulated poses to animate wheels, track assemblies and telescoping struts. Switch to the low camera with C and press T to watch a bogie pitch as the front tire clears a rock.

The terrain uses 256-sample Cycles irradiance and contact occlusion. The 2048 × 3584 bake follows the 240 × 440 m course, with roughly 12 cm between samples in each direction. Three.js r187 decodes the sRGB lighting before filtering and leaves occlusion in linear alpha. Rebuild both with `node cad/export_world_for_cycles.mjs`, run Blender in background mode with `--python blender/bake_map_cycles_gi.py`, then run `node blender/pack_terrain.mjs`.

The public build includes an original flight suit. The hosted game uses a separately supplied cockpit torso. For a custom production build, `CALDERA_CABIN_GLB` accepts a Y-up, forward +Z seated torso with its origin at the hips and no arms. The steering rig supplies arms and gloves.

**3. Split the lighting work.** The [Cycles bake](./blender/bake_spillway_mars_cycles.py) captures indirect light on the fixed Spillway Gallery. A [Web Worker](./src/gi/calderaBounce.ts) computes a light volume the moving crawler samples. Jump to the gallery with 3 and press B to switch both layers off and on. Press L to blend sunlight, shadows, sky reflections, water and baked lighting over 3.2 seconds. Press again mid-transition to change course from the current mix. If a map is still downloading, its fade starts when it is ready. Mars Dusk loads at startup. Cobalt Dusk and Basalt Steppe use separate Cycles terrain maps that download one at a time after play starts (on demand in data saver mode). They share the default map’s occlusion. The default lighting remains available while a map loads or if a download fails.

**4. Keep small edges steady.** The [renderer](./src/render/stage.ts) combines multisampling where supported with SMAA and texel-snapped shadows. The 4096 × 3584 sun map uses r187’s corrected rectangular PCF filtering over a 64 × 56 m area around the crawler. By default, it limits extra sampling on large displays. For high-resolution captures, [request native resolution locally](http://127.0.0.1:5195/?quality=native) at up to 2× device pixel ratio.

## Startup and asset delivery

The [Vite plugin](./build/startup.mjs) packs the 26 self-contained GLBs into one gzip archive. It converts embedded shading maps and the gallery lightmap to lossless WebP only when the file shrinks and the decoded pixels match. Development uses the original files under `public/`. Add new runtime resources to the plugin when expanding the game.

The production HTML includes the small [loader](./src/startup.ts) so it can start without another network request. It downloads that archive and four terrain and lighting maps alongside the runtime. The meter counts bytes read for those five files, excluding JavaScript and audio. Scene assembly and first-frame rendering have separate status messages. Retry reloads the page after a failure or 25 seconds without an update.

## Listen to the suspension

Press **M** to enable sound, then **J** to hear the crawler lift before it moves. The same [mix](./src/audio/driveMix.ts) runs during play. Try coasting, braking and climbing in reverse. Engine pitch follows speed and throttle, the pump follows strut velocity, and only grounded bogies contribute track clatter. Pause silences the drive. A showcase started from pause plays independently and returns to silence.

The seven [local samples](./public/audio) come from the ElevenLabs effects generated for the expedition film. The five loops have crossfaded seams. The brake and latch play on braking and hard landings. The browser loads the samples on first unmute and mixes them with Web Audio synthesis. No API key or external audio service is needed.

## Try a first change

- **Direct a shot.** Change the eye or focus offsets in [expeditionCamera.ts](./src/camera/expeditionCamera.ts) and press J. The [expedition test](./src/sim/expedition.test.ts) checks terrain clearance and tire framing at two playback rates.
- **Change the route.** Start with the checkpoints and terrain in [worldLayout.ts](./src/sim/worldLayout.ts). Use the number keys to jump between zones.
- **Change the drive.** Edit the throttle and suspension preload curves in [expedition.ts](./src/sim/expedition.ts) to experiment without changing manual controls.

## Controls

| Action | Keys |
| --- | --- |
| AWD / ATD | Q or drive selector |
| Survey pulse | Aim with pointer, click or press F to mark the surface. No damage. |
| Drive, steer, brake, boost | WASD or arrows, Space, Shift |
| Guided cruise, slow motion, seismic pulse | G, T, F |
| Camera, orbit, zoom, hide HUD | C, drag, scroll, V |
| Start or leave the expedition | J · Esc also exits |
| Toggle bounce lighting, cycle sun presets | B, L |
| Jump to a checkpoint, recover | 1–6, R |
| Pause, toggle sound, help | P, M, H |

Press **C** four times from Hero Chase for the Flight Deck windshield view.

For a longer tracking shot, press C three times from Hero Chase to enter Director mode. Press V to hide the instruments.

## Optional CAD and Blender rebuild

Run these from the repository root. They write generated files, including models under `public/models/`. The commands below use the macOS Blender 4.4 executable and Metal baking setup. The service kit was tested with build123d 0.13.0, bd-warehouse 0.4.0 and trimesh 5.2.5.

```bash
# 1. Regenerate OpenCASCADE B-Rep STEP/STL assemblies and run the intersection and coplanar-face audit
python cad/build_research_hull.py
# Separate field-service kit, exported directly to one vertex-colored GLB.
python cad/build_service_kit.py
python cad/build_research_machinery.py
python cad/build_wheel_and_portal.py
python cad/build_bogie_and_linkage.py
python cad/audit_cad_assembly.py

# 2. Bake Metal GPU Cycles AO and export game-ready GLBs
/Applications/Blender.app/Contents/MacOS/Blender --background --python blender/import_cad_to_glb.py
/Applications/Blender.app/Contents/MacOS/Blender --background --python blender/import_research_pod_to_glb.py
/Applications/Blender.app/Contents/MacOS/Blender --background --python blender/bake_spillway_mars_cycles.py
```

## License

[MIT](./LICENSE) · Margin Systems
