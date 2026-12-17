# CALDERA RUN // Exo-Research Pod CR-07

Play live on Open Web Arcade:
- Direct play: https://caldera-run.openwebarcade.com
- Listing: https://openwebarcade.com/games/caldera-run

**CALDERA RUN** is a Three.js + Rapier3D planetary heavy-crawler driving showcase built with an OpenCASCADE B-Rep mechanical CAD pipeline, Blender 4.4 Metal GPU Cycles AO and 6-bounce GI lightmaps, and a live `@marginsystems/bounce-light` Web Worker sidecar.

## Key Engineering Highlights (`v4.3.0`)

1. **Multi-Body Rapier3D Suspension & Full-CAD Corner Articulation (`src/sim/rapierEngine.ts`, `src/sim/crawlerSim.ts`)**:
   - 120 Hz Rapier3D WASM multi-body physics driving 4 steerable 3.12 m planetary wheels (with rear counter-steer and viscoelastic tire deflection) plus 4 independently pitching mid-belly caterpillar track bogies on straight telescoping hydraulic struts.
   - Single unified OpenCASCADE central differential and forged A-frame drop-subframe cradle (`hero_hull.glb`), forged I-beam swing-axle beams (`hero_swing_axle.glb`) with integrated twin-coilover clevis bridges, inboard trailing radius links, and machined portal drop-gearboxes (`hero_portal.glb`).
2. **OpenCASCADE B-Rep Mechanical CAD & Automated Audits (`cad/`)**:
   - Parametric Build123d / OCCT CAD scripts (`cad/build_research_hull.py`, `cad/build_research_machinery.py`, `cad/build_wheel_and_portal.py`, `cad/build_bogie_and_linkage.py`) authoring chamfered stealth hull modules, separated recessed EVA airlock and gooseneck roof-access service ladder, faceted chamfered scanner turret, sun-tracking solar wings, revolved deep-space radio dish, and spinning LiDAR/anemometer mast.
   - `cad/audit_cad_assembly.py` verifies **236/236** multi-pose OpenCASCADE boolean intersection checks (`0.0000 mm^3` overlap across full droop/bump and `+-25.2 deg` steering lock) plus a triangle-plane coplanar z-fighting gate (`0` issues across all assemblies).
3. **Hybrid Real Bounced Light + Blender Cycles 6-Bounce Spillway Gallery (`src/gi/`, `blender/`)**:
   - Live `@marginsystems/bounce-light` Web Worker sidecar computing directional diffuse and wet-specular bounce across the moving crawler, terrain, and Tidal Reef.
   - 2-pass 2048x2048 Blender 4.4 Metal Cycles 6-bounce lightmap and AO for the Spillway Gallery (`public/models/spillway_gallery.glb`), plus Cycles AO baked onto every vehicle GLB.
4. **HDR Filmic Pipeline & AAA Spring-Gimbal Cameras (`src/render/stage.ts`, `src/camera/cinematicCamera.ts`)**:
   - Multisampled HalfFloat HDR, texel-snapped 4K shadows, GTAO, raymarched volumetric air shafts, screen-space RTG heat shimmer, domain-warped FBM wispy desert dust, guarded half-res bloom, and AgX Mars Dusk / Cobalt Dusk / Basalt Steppe grading.
   - `Hero Chase`, `Low Bogie`, `Tactical 3/4`, and `AAA Director` cameras, plus HUD-free **Clean Cinema Mode** (`V`).

## Run Locally

```bash
npm install
npm run dev
```

Open `http://127.0.0.1:5195`.

## Checks & Tests

```bash
npm run typecheck
npm run build
npm test
```

## Rebuild CAD & Blender Cycles Assets

```bash
# 1. Regenerate OpenCASCADE B-Rep STEP/STL assemblies and run the 236-check + z-fight audit
python cad/build_research_hull.py
# Separate field-service kit, exported directly to one vertex-colored GLB.
# Tested with build123d 0.13.0, bd-warehouse 0.4.0 and trimesh 5.2.5.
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

## Controls

- `W A S D` / Arrows: Drive & steer
- `Shift`: Overdrive boost
- `F`: Fire twin seismic pulse
- `Space`: Brake
- `G`: Toggle Guided Cruise autopilot
- `T`: Toggle Slow Motion (`0.28x`)
- `C`: Cycle camera mode (`Hero Chase` / `Low Bogie` / `Tactical 3/4` / `AAA Director`)
  - For a continuous 40-second sweep, press `C` three times from Hero Chase, then `V` to hide the HUD. The first pass shows the roof, the return follows the suspension.
- `J` starts a 30-second HUD-free expedition take. Choose lighting with `L` first. Press `J` or `Esc` to exit early. Your run resumes automatically with its previous timer, tracks and pause state. Use a screen recorder to save the take.
- `V`: Toggle Clean Cinema Mode (hides HUD)
- Mouse Drag / Scroll: Free orbit and zoom
- `B`: Toggle Bounce-Light Sidecar + Cycles 6B Lightmap (live A/B comparison)
- `L`: Cycle lighting preset (`MARS DUSK` / `COBALT DUSK` / `BASALT STEPPE`)
- `1`-`6`: Jump to course zones (`1` Basalt Saddle .. `6` Spire Outpost)
- `R`: Reset crawler
- `M`: Toggle Web Audio (starts muted)
- `P`: Pause simulation

## License

MIT ([LICENSE](./LICENSE))

For high-resolution captures, append `?quality=native` to the play URL to render at device pixel ratio up to 2. By default, supersampling is limited to about 4.1 million pixels, with a floor of one sample per CSS pixel on high-DPI displays. Both modes retain hardware MSAA and SMAA where available.
