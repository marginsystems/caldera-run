# Caldera Run

[Play in your browser](https://playcalderarun.com) · [Open Web Arcade listing](https://openwebarcade.com/games/caldera-run) · [Development clip on X](https://x.com/marginsystems/status/2133787568873541669)

Drive CR-07, a planetary research crawler with four steering wheels and four tracked bogies, through an open volcanic valley. Caldera Run is an open-source **Three.js and Rapier vehicle simulation** written in TypeScript. The repository includes the parametric CAD scripts, Blender baking tools and ready-to-load models.

[![CR-07 driving over a basalt ridge with its suspension extended](./cover.jpg)](https://playcalderarun.com)

**Press J for the 30-second expedition.** Watch the hydraulics lift the hull, follow the bogies through loose gravel, then pull back above the ridge. The sequence runs in a separate physics world. Your drive resumes when it finishes or when you press J or Esc.

**Stuck on a rock?** Press **Q** or click the drive selector. ATD lowers and powers the tracks and disengages the wheels. Use W/S to pull and A/D to pivot. Switch back to AWD to lift the tracks and drive on tires.

## Explore the valley

Start in free roam. Drive with **WASD**, boost with **Shift**, recover with **R**, or switch on guided cruise with **G**. Keys **1–6** jump to canyon landmarks, **7** takes you into the highlands.

Look for a patrol near Basalt Saddle and another in the highlands. They leave you alone unless hit. Aim with the mouse and wait for the range marker to show a rover. Click or press **F** to fire along the barrel. A red light warns that the scout is pursuing you. It closes to firing distance and tracks you for 22 seconds after the latest hit. Break line of sight behind a ridge, drive away, or land three hits to temporarily disable the rover. Incoming pulses knock the crawler around without ending your drive.

## Run locally

Use Node.js 22.18+ or 24 LTS and npm. The tests run TypeScript directly in Node. The [GLB models](./public/models) ship with the project, so you can start without Python or Blender.

```sh
git clone https://github.com/marginsystems/caldera-run.git
cd caldera-run
npm ci
npm run dev
```

Open [localhost on port 5195](http://127.0.0.1:5195) in a WebGL 2 browser. Audio starts muted.

| Command | What it does |
| --- | --- |
| `npm test` | Exercises suspension, lighting, camera paths and expedition playback |
| `npm run typecheck` | Checks TypeScript without bundling |
| `npm run build` | Type-checks and builds the static site in `dist/` |
| `npm run preview` | Serves the production build locally |

## How we built the crawler

**1. Start with the joints.** We modelled the hull, wheel hubs and linkages in Python with build123d and Open CASCADE. The [assembly audit](./cad/audit_cad_assembly.py) checks moving parts for intersections at different steering and suspension positions. Blender Cycles bakes ambient occlusion into the exported parts. The [field-service kit](./cad/build_service_kit.py) takes a shorter path from CAD solids to one vertex-coloured GLB.

**2. Drive the model from physics.** [Rapier](./src/sim/rapierEngine.ts) steps at 120 Hz. The [vehicle view](./src/vehicle/crawlerView.ts) uses the simulated poses to animate wheels, track assemblies and telescoping struts. Switch to the low camera with C and press T to watch a bogie pitch as the front tire clears a rock.

Each patrol shares the [six-wheel scout CAD model](./cad/build_scout.py). Each scout picks destinations around its basin, checks nearby slopes and obstacles, and backs out when blocked. Differential tyre forces steer a dynamic rigid body in the crawler’s physics world. At 120 Hz, six independent tyre sweeps against Rapier terrain and rock hulls drive spring and damper loads, chassis height, pitch and roll. The moving carriers, guide tubes and coils follow the same travel used by the simulation.

The terrain uses 256-sample Cycles irradiance and contact occlusion. The 2048 × 3584 bake follows the original 240 × 440 m canyon, with roughly 12 cm between samples in each direction. Three.js r187 decodes the sRGB lighting before filtering and leaves occlusion in linear alpha. Rebuild both with `node cad/export_world_for_cycles.mjs`, run Blender in background mode with `--python blender/bake_map_cycles_gi.py`, then run `node blender/pack_terrain.mjs`.

The public build includes an original flight suit. The hosted game uses a separately supplied cockpit torso. For a custom production build, `CALDERA_CABIN_GLB` accepts a Y-up, forward +Z seated torso with its origin at the hips and no arms. The steering rig supplies arms and gloves.

**3. Split the lighting work.** The [Cycles bake](./blender/bake_spillway_mars_cycles.py) captures indirect light on the fixed Spillway Gallery. A [Web Worker](./src/gi/calderaBounce.ts) computes a light volume the moving crawler samples. Jump to the gallery with 3 and press B to switch both layers off and on. Press L to blend sunlight, shadows, sky reflections, water and baked lighting over 3.2 seconds. Press again mid-transition to change course from the current mix. If a map is still downloading, its fade starts when it is ready. Mars Dusk loads at startup. Cobalt Dusk and Basalt Steppe use separate Cycles terrain maps that download one at a time after play starts (on demand in data saver mode). They share the default map’s occlusion. The default lighting remains available while a map loads or if a download fails.

**4. Keep small edges steady.** The [renderer](./src/render/stage.ts) combines multisampling where supported with SMAA and texel-snapped shadows. The 4096 × 3584 sun map uses r187’s corrected rectangular PCF filtering over a 64 × 56 m area around the crawler. By default, it limits extra sampling on large displays. For high-resolution captures, [request native resolution locally](http://127.0.0.1:5195/?quality=native) at up to 2× device pixel ratio.

## Startup and asset delivery

The [Vite plugin](./build/startup.mjs) packs the self-contained GLBs into one gzip archive. It converts embedded shading maps and the gallery lightmap to lossless WebP only when the file shrinks and the decoded pixels match. Development uses the original files under `public/`. Add new runtime resources to the plugin when expanding the game.

The production HTML includes the small [loader](./src/startup.ts) so it can start without another network request. It downloads that archive and four terrain and lighting maps alongside the runtime. The meter counts bytes read for those five files, excluding JavaScript and audio. Scene assembly and first-frame rendering have separate status messages. Retry reloads the page after a failure or 25 seconds without an update.

## Listen to the suspension

Press **M** to enable sound, then **J** to hear the crawler lift before it moves. The same [mix](./src/audio/driveMix.ts) runs during play. Try coasting, braking and climbing in reverse. Engine pitch follows speed and throttle, the pump follows strut velocity, and only grounded bogies contribute track clatter. Pause silences the drive. A showcase started from pause plays independently and returns to silence.

The seven [local samples](./public/audio) come from the ElevenLabs effects generated for the expedition film. The five loops have crossfaded seams. The brake and latch play on braking and hard landings. The browser loads the samples on first unmute and mixes them with Web Audio synthesis. No API key or external audio service is needed.

## Try a first change

- **Direct a shot.** Change the eye or focus offsets in [expeditionCamera.ts](./src/camera/expeditionCamera.ts) and press J. The [expedition test](./src/sim/expedition.test.ts) checks terrain clearance and tire framing at two playback rates.
- **Change the route.** Start with the terrain in [worldLayout.ts](./src/sim/worldLayout.ts). Use the number keys to jump between zones.
- **Change the drive.** Edit the throttle and suspension preload curves in [expedition.ts](./src/sim/expedition.ts) to experiment without changing manual controls.

## Controls

| Action | Keys |
| --- | --- |
| AWD / ATD | Q or drive selector |
| Survey pulse | Aim with the pointer, click or press F. A hit alerts the rover. |
| Drive, steer, brake, boost | WASD or arrows, Space, Shift |
| Guided cruise, slow motion, seismic pulse | G, T, F |
| Camera, orbit, zoom, hide HUD | C, drag, scroll, V |
| Start or leave the expedition | J · Esc also exits |
| Toggle bounce lighting, cycle sun presets | B, L |
| Canyon landmarks, highlands, recover | 1–6, 7, R |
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
python cad/build_scout.py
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
