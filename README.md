# Caldera Run

[Play in your browser](https://playcalderarun.com) · [Open Web Arcade listing](https://openwebarcade.com/games/caldera-run) · [Development clip on X](https://x.com/marginsystems/status/2133787568873541669)

Drive CR-07, a planetary research crawler with four steering wheels and four tracked bogies, through an open volcanic valley. Caldera Run is an open-source **Three.js and Rapier vehicle simulation** written in TypeScript. The repository includes the parametric CAD scripts, Blender baking tools and ready-to-load models.

[![CR-07 driving over a basalt ridge with its suspension extended](./cover.jpg)](https://playcalderarun.com)

Open Web Arcade features Caldera Run in its list of [open-source racing games like Need for Speed](https://openwebarcade.com/collections/open-source-racing-games).

**Watch the 30-second expedition** with **J** or open **?** on a phone and choose the expedition. Watch the hydraulics lift the hull, follow the bogies through loose gravel, then pull back above the ridge. The sequence runs in a separate physics world. Your drive resumes when it finishes or when you press J or Esc.

**Belly on a rock?** Tap **Y** or click **Lift** in **Rig** for full lift. Tap again to return to normal. At low speed the parking brake holds through lift adjustments and drive changes. Drive, steer or deploy the jacks to release it. Hold **Y + ↓** to push all four wheels down or **Y + ↑** to retract them. With lift selected, W/S targets a 6 km/h crawl in either direction. The percentage shows suspension trim. Actual clearance depends on wheel contact. The extra preload fades between 2 and 4 m/s and backs off for boost or kneeling. Slow down to restore the setting. Return to normal before crossing a slope. **Q** still controls the tracks separately.

**Need track traction?** Press **Q** or click the drive selector. ATD lowers and powers the tracks and disengages the wheels. Use W/S to pull and A/D to pivot. Tap again for ALL (half the engine budget per bank) and once more for AWD. With no manual trim, AWD stows the tracks. The simulated drive bus allows 6 MW or 9 MW on boost, capped per motor at its current speed.

**Rig controls** Drag either slider right to extend or left to retract. The white handle sets the requested trim, and the fill and percentage show current trim. Grounded counts wheels and track units touching the terrain. With the tracks clear of the ground, switch from ATD to ALL to power the wheels too. Adjusting tracks turns off **Auto**. Tap **Auto** to follow drive presets again. A stationary scan holds both settings until you drive or close the scanner. Drilling locks both sliders.

**Track height** Hold **Q + ↑** to raise or **Q + ↓** to lower in any drive mode. Release to hold that setting. Tap **Q** for the next drive mode without losing trim. The stop is now 4.98 m from the bogie mount, up 90 cm. Travel above 45% requires speeds below 3 m/s. Hold **E** in ATD or ALL below 3 m/s for full jack travel, then release to restore the selected setting. Hold **K** in AWD to lower the chassis. Full extension sacrifices lateral stability.

**Rolled over?** Tap **Z** for the left jack or **X** for the right. Tap again to fold. Use the lower side on a flank. On the roof, start with either jack, retract as you roll onto the other side, then deploy the new lower jack. At −99° use **Z**. At +99° use **X**. Watch the swing, extension in metres and hydraulic load in kN. A pad needs solid ground and room to swing. **R** is still an emergency reset.

## CR-07 field specification

One operator maps volcanic deposits, screens rock chips and returns sealed cores to base. A second seat accommodates a field scientist. The stereo heads above the windshield survey the route. The nose arrays illuminate it. This is a short sortie vehicle with a proposed equipment manifest. The simulation does not model consumables or pressure loads.

### Collect a core

Tap the orange diamond or press **N** to let the crawler drive up and scan. To do it yourself, drive toward an exposed rock, brake and select **Scan** or press **I**. Both roof cameras need a clear view of the same point. Move closer if the arm cannot reach. Once the cameras lock, choose **Drill core** or press **O**. The parking brake holds while the arm lowers, cuts, lifts the sample and delivers it to the nose port. Keep the rover steady through the 13-second cycle.

Press **U** or click **Lab** to pause and inspect your saved collection. Search by serial, rock type or region and filter by discovery. Drag the core or use the arrow keys to turn it, then pinch, scroll or use + and − to zoom. The map marks the drill site in orange and the direction to the rover in turquoise. Coordinates are world metres with north toward negative Z. The grains illustrate fictional tray finds.

Completed analyses save automatically to localStorage. On Open Web Arcade the host provides that storage. Guest saves stay in that browser. The hidden find is seeded by site coordinates so two tabs agree on the same reward. Each drill site scores once per save. A clean core earns 10 points (65%), olivine 20 (20%), chromite 40 (10%) and rare platinum 100 (5%). These fictional finds are independent of the chemistry. The first scan loads [Rock Face 03](https://polyhaven.com/a/rock_face_03) by Dario Barresi and Rico Cilliers, CC0. The sample and chipped bore use the centre 1.35 m of the 2.7 m scan at 1024² with sRGB diffuse, OpenGL normal and packed roughness.

The lab reports core length and simulated silica and iron oxide estimates based on the rock’s appearance. Scanning again skips saved rocks across reloads. The arm follows a calculated path. The crown cuts a 160 mm bore into the selected mesh as it feeds. The barrel carries a band every 50 mm. The live depth reading and the cut use the same feed distance. Dust and chips scatter from the rim, and the camera pauses over the hole on withdrawal. Completed sampling sites restore their bores after startup. Interrupted cuts last until reload. Vehicle collision still uses the coarse rock shape. The scanner uses the valley’s individual basalt rocks, excluding continuous terrain and cliffs.

Regenerate [the corer assembly](./public/models/corer.glb) with `python cad/build_corer.py` in the CAD environment.

| Loaded subsystem | kg | Design assumption |
| --- | ---: | --- |
| Cabin and lab shell | 4,400 | Panels, ribs, hatches, insulation and windows |
| Crew systems | 900 | Seats, air loop, workstations, restraints and avionics |
| Geology payload | 600 | 240 kg corer and tools, 180 kg sealed preparation bench, 100 kg instrumentation, 80 kg survey and communications kit |
| Samples | 300 | Sealed core storage at capacity |
| People and stores | 300 | Two suited occupants plus water and supplies |
| Chassis | 2,800 | Underfloor frame and drive distribution |
| Power and thermal systems | 3,600 | Low-mounted energy modules, converters and cooling |
| Cage and hydraulic recovery | 1,100 | Hoops, mounts, jacks and pump |
| Four wheel stations | 6,240 | Each has a 960 kg wheel, 360 kg arm and 240 kg knuckle |
| Four track stations | 2,800 | Each has a 520 kg bogie and 180 kg slider |
| **Loaded total** | **23,040** | **14,000 kg sprung assembly plus 9,040 kg articulated gear** |

The CAD envelope is roughly 15.2 × 3.84 × 2 m before fittings. That is about 117 m³ outside and 193 m² of surface if treated as a box. A 5 mm equivalent aluminium skin at 2,700 kg/m³ gives 2.6 t, leaving 1.8 t for structure and fittings. The usable pressurized volume would be smaller. The shell estimate assumes lightweight construction and requires structural validation. At 13.6 m/s² local gravity each of four equally loaded wheels carries about 78 kN at rest. Actual tire ratings, pressure and soil bearing capacity remain open engineering questions.

The 960 kg wheel budget assumes purpose-built lightweight wheels. A [Michelin XDT 33.00R51](https://business.michelinman.com/tires/michelin-xdt-mining) is 3.04 m across and weighs 2,166 kg for the tire alone. Substituting four such tires for the entire wheel allowance would bring the estimate to 27.86 t before adding rims.

For scale, [Hapag-Lloyd's 40-foot container specification](https://static-cf.hapag-lloyd.com/content/dam/website/downloads/press_and_media/publications/15211_Container_Specification_engl_Gesamt_web.pdf#page=10) includes a 3.75 t empty steel box. [NASA's pressurized rover concept](https://www.nasa.gov/wp-content/uploads/2026/03/2-building-the-moon-base.pdf#page=22) lists a 15 t rover. A [handheld XRF analyzer](https://assets.thermofisher.com/TFS-Assets/CAD/Application-Notes/xl5-in-stiu-geochemical-analysis.pdf#page=6) can weigh just 1.3 kg. Much of the payload allowance is for sample handling and containment.

The [parametric recovery kit](./cad/build_recovery.py) exports to public/models/recovery.glb. The load-bearing [collision shapes](./src/sim/shell.ts) cover the curved hoops, rails, braces, hardpoints, cabin, roof instruments, recovery hardware, suspension and drill. The hull and actuators use full-size convex envelopes of the rendered basalt. Tyres and belts retain their compliant contact surfaces. Each jack sweeps before extending and transmits up to 480 kN at contact. A loaded jack keeps its minimum 1.58 m length. Turret rotation, elevation, recoil and automatic return check the barrel path in increments of at most 28 mm. Flexible antennae retract against obstructions. The drill crown can enter the sample, while the motor and slide stop at obstructions. These are compound collision shapes with mass accounted for in the vehicle assembly. The [bench tests](./src/sim/sim.test.ts) cover both sides, roof recovery, angled drops beside a rock and barrel stops.

## Explore the valley

Tap the orange marker or press **N** to approach a rock. The crawler steers, brakes and scans. Choose **Drill core** or press **O** when both cameras lock. Five cores fill the rack. **Lab** opens the collection. A new marker leads you on, including through the Spillway Gallery.

**On a phone**, press a direction on the stick or slide your left thumb to drive. Hold **Boost** or **Brake** with the other thumb. Drag the scene to look around, pinch to zoom or tap a point to aim and fire. Open **Rig** for suspension and lighting. The field guide has landmark jumps and a 30-second expedition.

**On a keyboard**, drive with **WASD**, boost with **Shift** and brake with **Space**. Press **I** to scan manually. Move the stick, steer or brake to take over an approach, or tap the marker again to stop. Below 1.2 m/s the brakes hold automatically when you let go. **R** recovers the crawler and **G** starts guided cruise. Keys **1–6** jump to canyon landmarks and **7** takes you into the highlands.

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

The [field finish](./src/vehicle/fieldFinish.ts) projects 1024² sRGB paint, linear roughness and tangent normals onto the CAD parts in three local frames. The finish and [sidewall markings](src/vehicle/sidewall.ts) stay with the wheels, struts and hull through motion. Run `node cad/steel-normal.mjs` then `node cad/field-finish.mjs` to regenerate the paired tiles.

The sky uses Poly Haven’s [Kloofendal Overcast (Pure Sky)](https://polyhaven.com/a/kloofendal_overcast_puresky) under CC0. Download the 4096 × 2048 HDR listed in [sky.json](src/render/sky.json), then run `node blender/pack_sky.mjs path/to/source.hdr`. The WebP stores square-root encoded radiance at original resolution. Blender, reflections and the visible sky apply the same linear decode and preset grade. The rotation takes each sun direction to the photographed bright patch at longitude 29.4° and elevation 23.2° in texture space.

After exporting the world, run `blender -b -t 1 --python-exit-code 1 -P blender/bake_probes.py`. For each preset Cycles captures six diffuse hemispheres at 64 samples per pixel with six bounces. Each 2 × 2 tile represents a 2 mm receiver. The 31 × 4 × 111 lattice spans x −120…120 and z −220…660 m in 8 m increments at .55, 3.55, 6.55 and 9.55 m above terrain. Solid cells inherit their nearest clear sample. Heights outside the grid clamp to its edge. The little-endian RGBA16F 3D texture packs x fastest, then 25 rows per z slice. Row zero stores terrain height. Each preset adds four rows of direction and strength followed by four rows of signed directional RGB and ambient. The shader blends these fields per fragment with the current sky weights.

Two [Poly Haven scans](src/world/geology/CREDITS.md) add broken basalt and gravel. The renderer reads the same grid as Rapier. Eight 110 m strips share a single 16-bit index buffer and keep the normals from the full grid at each seam. Distance to the trail, local slope and concavity determine where the worn wheel paths, dust and scree meet the rock faces.

The terrain uses 256-sample Cycles irradiance and contact occlusion. The 2048 × 3584 bake follows the 240 × 880 m valley, with roughly 12 × 25 cm between samples. Three.js r187 decodes the sRGB lighting before filtering and leaves occlusion in linear alpha. Rebuild both with `node cad/export_world_for_cycles.mjs`, run Blender in background mode with `--python blender/bake_map_cycles_gi.py`, then run `node blender/pack_terrain.mjs`.

The public build includes an original flight suit. The hosted game uses a separately supplied cockpit torso. For a custom production build, `CALDERA_CABIN_GLB` accepts a Y-up, forward +Z seated torso with its origin at the hips and no arms. The steering rig supplies arms and gloves.

**3. Split the lighting work.** The [Cycles bake](./blender/bake_spillway_mars_cycles.py) captures indirect light on the fixed Spillway Gallery. A [Web Worker](./src/gi/calderaBounce.ts) computes a light volume the moving crawler samples. Jump to the gallery with 3 and press B to switch both layers off and on. Press L to blend sunlight, shadows, sky reflections, water and baked lighting over 3.2 seconds. Press again mid-transition to change course from the current mix. If a map is still downloading, its fade starts when it is ready. Mars Dusk loads at startup. Cobalt Dusk and Basalt Steppe use separate Cycles terrain maps that download one at a time after play starts (on demand in data saver mode). They share the default map’s occlusion. The default lighting remains available while a map loads or if a download fails.

**4. Keep small edges steady.** The [renderer](./src/render/stage.ts) combines multisampling where supported with SMAA and texel-snapped shadows. The 4096 × 3584 sun map uses r187’s corrected rectangular PCF filtering over a 64 × 56 m area around the crawler. By default, it limits extra sampling on large displays. For high-resolution captures, [request native resolution locally](http://127.0.0.1:5195/?quality=native) at up to 2× device pixel ratio.

## Startup and asset delivery

The [Vite plugin](./build/startup.mjs) packs the self-contained GLBs into one gzip archive. It converts embedded shading maps and the gallery lightmap to lossless WebP only when the file shrinks and the decoded pixels match. Development uses the original files under `public/`. Add new runtime resources to the plugin when expanding the game.

Phones and tablets load separate copies of the broad terrain maps, lightmaps and vehicle occlusion to limit graphics memory use. The plugin writes them next to the originals with the recipe in [phone.mjs](./build/phone.mjs), which averages colour in linear light so they stay as bright as the originals. The loader [picks one set](./src/device.ts) by `(pointer: coarse)` before the first download. Add `?phone=1` or `?phone=0` to the address to force either. On phones the [stage](./src/render/stage.ts) budgets 1.1 million pixels for supersampling, always covering the full CSS viewport. Both devices use the same 4K sky and 1K material details. The reef reflection and main scene share the full-size HDR render target. It uses 4× MSAA when both colour and depth formats support it. Only the resolved reflection texture persists between updates. Hardware rendering adds SMAA after tone mapping.

The production HTML includes the small [loader](./src/startup.ts) so it can start without another network request. The progress meter includes the model archive, three terrain maps, the shared two-layer geology texture and the photographic sky. The gallery atlas, steel finish, normals and probe volume load after the first playable frame. Scene assembly and first-frame rendering have separate status messages. Retry reloads the page after a failure or 25 seconds without an update.

## Listen to the suspension

Press **M** to enable sound, then **J** to hear the crawler lift before it moves. The same [mix](./src/audio/driveMix.ts) runs during play. Try coasting, braking and climbing in reverse. Engine pitch follows speed and throttle, the pump follows strut velocity, and only grounded bogies contribute track clatter. Pause silences the drive. A showcase started from pause plays independently and returns to silence.

The seven [local samples](./public/audio) come from the ElevenLabs effects generated for the expedition film. The five loops have crossfaded seams. The brake and latch play on braking and hard landings. The browser loads the samples on first unmute and mixes them with Web Audio synthesis. No API key or external audio service is needed.

## Remix it

Tell your agent "remix this game, but make the patrol rovers cats". [REMIX.md](./REMIX.md) shows how the game is built, how to swap things and what each value in [remix.config.ts](./src/remix.config.ts) does. Remixes get their own page on the arcade: [remix Caldera Run](https://openwebarcade.com/games/caldera-run/remix).

## Try a first change

- **Direct a shot.** Change the eye or focus offsets in [expeditionCamera.ts](./src/camera/expeditionCamera.ts) and press J. The [expedition test](./src/sim/expedition.test.ts) checks terrain clearance and tire framing at two playback rates.
- **Change the route.** Start with the terrain in [worldLayout.ts](./src/sim/worldLayout.ts). Use the number keys to jump between zones.
- **Change the drive.** Edit the throttle and suspension preload curves in [expedition.ts](./src/sim/expedition.ts) to experiment without changing manual controls.

## Controls

| Action | Keys |
| --- | --- |
| AWD / ATD / ALL | Q or drive selector |
| Approach and scan, or stop the approach | Orange marker or N |
| Scan a rock, drill a core, open the lab | I, O, U |
| Lift, arm, lighting and readout panel | Rig button, or any of its keys |
| Phone | Left thumb drives and steers, buttons on the right, drag the scene to look, pinch to zoom, tap to aim and fire |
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
