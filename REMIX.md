# Remix Caldera Run

You drive CR-07, a 15 metre research crawler, through an open volcanic valley. You follow a marker to rocks, scan them, drill cores for points, and may pick a fight with two patrol rovers that shoot back once you hit them. It is built with TypeScript, Three.js, Rapier physics and Vite, and there is no server.

## Start here

Node.js 22.18 or newer. No key, no Python and no Blender: every model and picture is in the repository.

```sh
npm ci
npm run dev        # http://127.0.0.1:5195
npm test           # about two minutes
npm run build      # type check, then the finished game in dist/
```

To publish, follow `https://openwebarcade.com/games/caldera-run/remix.md`.

## Change the numbers

Everything is in `src/remix.config.ts`, with units and comments. The game reads these values only from there.

| Value | What a player notices | Range |
| --- | --- | --- |
| `drive.topSpeed`, `drive.boostSpeed`, `drive.reverseSpeed` | how fast it goes, in m/s | 10 to 35, up to 45, 4 to 15 |
| `drive.torque`, `drive.boostTorque`, `drive.boostThrust` | how hard it pulls away and climbs | see the comments |
| `drive.boostDrain`, `drive.boostRefill` | how long a boost lasts, how soon it is back | 0.05 to 1 |
| `drive.cruiseSpeed`, `drive.slowMotion`, `drive.gravity` | guided cruise (G), slow motion (T), floating or heavy | 8 to 20, 0.1 to 0.6, 10 to 16 |
| `pulse.reload`, `pulse.range`, `pulse.recoil` | your shot: how often, how far, how hard it kicks | 0.2 to 2, 40 to 195, 0 to 2 |
| `pulse.beamColor`, `pulse.flashColor`, `pulse.hitColor` | colours of every shot, yours and theirs | any |
| `patrols.units`, `patrols.name`, `patrols.alertText` | how many patrols, where they roam, their paint, what the aiming mark and the warning call them | 1 to 6 lines |
| `patrols.hitsToDisable`, `patrols.offlineSeconds` | hits that knock one out, and for how long | 1 to 10, 3 to 120 |
| `patrols.alertSeconds`, `patrols.giveUpDistance` | how long and how far they hunt you | 5 to 120, 40 to 300 |
| `patrols.firstShotDelay`, `patrols.reload`, `patrols.push` | how dangerous they are | 0.3 to 5, 0.6 to 6, 0 to 4 |
| `patrols.roamSpeed`, `patrols.huntSpeed`, `patrols.shyDistance` | how they move | 2 to 9, 5 to 16, 0 to 40 |
| `patrols.calmLight`, `patrols.huntLight` | their signal lamp, or the eyes of a cat | above 1 glows |
| `cores.perRack`, `cores.finds` | the goal, the names, points and chances of finds | 2 to 10, four lines |
| `world.startZ`, `world.landmarks`, `world.rocks` | where you start, where keys 1 to 7 lead, how many rocks lie around | -190 to 618, 500 to 4000 |
| `camera.distance`, `camera.fov`, `sound.volume`, `sound.pulsePitch` | how close the view is, loudness, pitch of a shot | 14 to 45, 25 to 70, 0 to 0.6, 80 to 1200 |
| `sky.start`, `sky.presets` | time of day, colours of sun, sky and haze | see the comments |
| `colors.hull`, `colors.hullSecond`, `colors.hullAccent`, `colors.tyres` | the crawler's paint | any |
| `texts.driveTip`, `texts.scanTip`, `texts.drillTip`, `texts.rackTip` | the tips at the bottom | under 42 characters |

Some tests in `src/sim/sim.test.ts` and `src/sim/firstMinute.test.ts` hold today's numbers (three hits, the points per find, five cores per rack). When you change such a value on purpose, change the number in the test too.

## Change what things are

### The patrols, turned into cats (complete example)

`src/world/patrols.ts` drives, aims and shoots. `scout()` in `src/world/scoutModel.ts` only builds the look, from `public/models/scout.glb`. So a new animal is one new file that returns the same four things:

- `chassis`: a `Group` that physics moves. Its origin is the middle of the body, 1.67 m above flat ground. It faces +Z, +Y is up. The body that can be hit is a box 4.5 m wide, 5.8 m long and 1.4 m high around that origin, with a small cabin on top, so stay close to that size.
- `gun`: a `Group` inside `chassis` that turns towards the player. Keep its position. Shots leave from z 2.48 in front of it, 0.22 m left and right of the middle: put the head there and the eyes shoot.
- `lamp`: a `MeshBasicMaterial`. Its colour shows the mood: calm, hunting, knocked out.
- `articulate(suspension)`: called every frame. `suspension.wheels` has six entries, left side back to front (0, 1, 2), then right side (3, 4, 5). `length` is how far that wheel hangs below the origin (its ground contact is another 0.91 m lower) and `spin` is how far it has rolled, in radians.

1. Create `src/world/catModel.ts`:

```ts
import * as T from 'three';
import type { ScoutSuspension } from '../sim/scoutSuspension.ts';
/** A cat in place of the rover. Same shape of result as scout(): the first argument, the rover's model, is not used. */
export function cat(_asset: T.Group, paint: number) {
  const chassis = new T.Group(), gun = new T.Group(), tail = new T.Group(), lamp = new T.MeshBasicMaterial();
  gun.position.set(0, 1.48, .23); // shots start here, so do not move it
  tail.position.set(0, .8, -2.4);
  chassis.add(gun, tail);
  const fur = new T.MeshStandardMaterial({ color: paint, roughness: .9 });
  const stripe = new T.MeshStandardMaterial({ color: new T.Color(paint).multiplyScalar(.3), roughness: .9 });
  const cream = new T.MeshStandardMaterial({ color: 0xf3e6d0, roughness: .9 });
  const pink = new T.MeshStandardMaterial({ color: 0xe58a8a, roughness: .6 }), black = new T.MeshBasicMaterial({ color: 0x050505 });
  const ball = new T.SphereGeometry(1, 24, 16), cone = new T.ConeGeometry(1, 1, 4, 1);
  function add(parent: T.Object3D, shape: T.BufferGeometry, material: T.Material, at: number[], size: number[]) {
    const mesh = new T.Mesh(shape, material);
    mesh.position.fromArray(at), mesh.scale.fromArray(size);
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }
  // Body, chest and stripes.
  add(chassis, ball, fur, [0, .35, -.1], [1.3, 1.05, 2.6]);
  add(chassis, ball, cream, [0, .2, 1.55], [.95, .95, 1]);
  add(chassis, ball, fur, [0, .95, 1.5], [.8, .8, .8]);
  for (const z of [-1.7, -1, -.3, .4]) {
    const k = Math.sqrt(1 - ((z + .1) / 2.6) ** 2) * 1.05;
    add(chassis, ball, stripe, [0, .37, z], [1.3 * k, 1.05 * k, .16]);
  }
  // The head is the gun: it looks at you when you made it angry, and its eyes shoot.
  add(gun, ball, fur, [0, .1, 1.5], [1.15, 1, .95]);
  add(gun, ball, cream, [0, -.22, 2.25], [.5, .34, .36]);
  add(gun, ball, pink, [0, -.02, 2.56], [.12, .09, .09]);
  for (const side of [-1, 1]) {
    add(gun, ball, lamp, [side * .42, .24, 2.26], [.24, .27, .16]);
    add(gun, ball, black, [side * .42, .24, 2.4], [.055, .2, .06]);
    add(gun, cone, fur, [side * .68, 1.12, 1.4], [.46, .95, .3]).rotation.z = -side * .22;
    add(gun, cone, pink, [side * .68, 1.06, 1.52], [.28, .66, .24]).rotation.z = -side * .22;
    for (const tilt of [-.18, 0, .18]) add(gun, ball, cream, [side * .95, -.2 + tilt, 2.3], [.6, .018, .018]).rotation.z = side * tilt;
  }
  // Four legs that hang from the hips and reach the ground at their wheel.
  const legs = [0, 2, 3, 5].map((wheel, i) => {
    const hip = new T.Group();
    hip.position.set(wheel < 3 ? -.85 : .85, .1, wheel % 3 ? 1.55 : -1.65);
    chassis.add(hip);
    add(hip, ball, fur, [0, 0, 0], [.5, .6, .62]);
    const leg = add(hip, new T.CylinderGeometry(.36, .26, 1, 12).translate(0, -.5, 0), fur, [0, 0, 0], [1, 1, 1]);
    const paw = add(hip, ball, cream, [0, 0, .14], [.38, .22, .5]);
    return { wheel, hip, leg, paw, phase: i % 3 ? Math.PI : 0 };
  });
  const curve = new T.CatmullRomCurve3([[0, 0, 0], [0, .5, -.8], [0, 1.5, -1.1], [0, 2.3, -.7]].map(p => new T.Vector3(...p)));
  add(tail, new T.TubeGeometry(curve, 24, .19, 10), fur, [0, 0, 0], [1, 1, 1]);
  add(tail, ball, stripe, [0, 2.3, -.7], [.24, .3, .24]);
  let last = 0, walk = 0;
  function articulate(suspension: ScoutSuspension) {
    const spin = suspension.wheels[1]!.spin;
    walk += (Number(Math.abs(spin - last) > .004) - walk) * .12, last = spin; // stand still when it stops
    for (const { wheel, hip, leg, paw, phase } of legs) {
      const reach = .1 + suspension.wheels[wheel]!.length + .91;
      leg.scale.y = reach - .1;
      paw.position.y = .2 - reach;
      hip.rotation.x = Math.sin(spin * .9 + phase) * .45 * walk;
    }
    tail.rotation.y = Math.sin(performance.now() / 450) * .5;
  }
  return { chassis, gun, lamp, articulate };
}
```

2. In `src/world/patrols.ts`, change the one import: `import { cat as scout } from './catModel.ts';`
3. In `src/remix.config.ts`, set `patrols.name` to `'CAT'` and `patrols.alertText` to `'ANGRY CAT'`. Each line of `patrols.units` has its own `color`, the fur. If you like, change a number too: `patrols.huntSpeed` at 15 makes a faster hunter.
4. Let it meow. Add this method to the class in `src/audio/crawlerAudio.ts`, above `playRailgun()`, and in `src/main.ts` change `new Patrols(sim, () => audio.playRailgun(),` to `new Patrols(sim, () => audio.playMeow(),`:

```ts
  playMeow(): void {
    if (this.muted || this.paused || !this.ctx || !this.master) return;
    const now = this.ctx.currentTime, osc = this.ctx.createOscillator(), g = this.ctx.createGain(), tone = osc.frequency;
    osc.type = 'triangle';
    tone.setValueAtTime(480, now);
    tone.linearRampToValueAtTime(900, now + .16);
    tone.exponentialRampToValueAtTime(380, now + .65);
    g.gain.value = .001;
    g.gain.exponentialRampToValueAtTime(.6, now + .1);
    g.gain.exponentialRampToValueAtTime(.001, now + .7);
    osc.connect(g).connect(this.master);
    osc.start(now), osc.stop(now + .72);
  }
```

5. Words, all in `index.html`. In the help, `Patrols only return fire when hit. Land three hits to disable one.` becomes `Cats only fight back when hit. Land three hits to knock one out.` Give the remix a title of its own, for example Caldera Cats, in four places: `<title>` (only the name before the bar), the `boot-title` heading (its second word is in a `<span>`), and in capitals in `brand-title` and the first line of `help-head`. `README.md`, `cover.jpg` and `openwebarcade.json` (the arcade page of the original) can stay as they are.

The first cat walks about 30 metres ahead of the start, on the right, and may be hidden behind the panel there. Drive on or drag the view until you see it, move the mouse over it until the mark says CAT, then press F. It turns on you with red eyes. The game starts muted: M turns the meow on. The second cat lives in the highlands (key 7).

### Everything else

- **A model file instead of shapes.** Put a `.glb` into `public/models/`: metres, +Y up, facing +Z, origin as above, everything inside the one file, at most one PNG picture in it. The build packs the whole folder by itself. Load it in `src/main.ts` next to `./models/scout.glb`, with the same `GLTFLoader(manager)`.
- **The crawler.** `loadCrawlerAssets()` in `src/vehicle/crawlerView.ts` loads its parts and `CrawlerView.sync()` moves them. Change paint in `colors`, panel stripes in `src/vehicle/fieldFinish.ts`, wheel lettering in `src/vehicle/sidewall.ts` and stencils in `src/vehicle/serviceKit.ts`. The wheels must stay where `SUSPENSION_SPECS` in `src/sim/crawlerSim.ts` has them. For a new body, hide the meshes in `hullGroup` and add yours to it. Centre the origin in the hull and face +Z. The body is about 15 m long and 3.8 m wide. The solid shape is in `src/sim/shell.ts` and does not follow the look. The driver is `src/vehicle/pilot.ts`.
- **Your weapon.** The beam is `src/fx/turretFx.ts`, the aiming mark `src/vehicle/surveyAim.ts`, the sound `playRailgun()`.
- **The rocks.** `buildSculptedBasaltRockGeo()` in `src/world/basalt.ts` defines the shape for the renderer and scanner. It has a radius of about 0.45 m, a central origin and a single top surface. Their places and sizes are in `buildWorldBoulders()` in `src/sim/worldLayout.ts`. Physics keeps a rounded block. Adjust the trail, dust deposits and rock textures in `src/world/geology.ts`. The [scan credits](src/world/geology/CREDITS.md) explain how to repack the layers.
- **The cores.** Names, points and chances are `cores.finds`. The shape is `makeCore()` in `src/world/stone.ts`, the grains in it `src/ui/archive.ts`, the drill `src/vehicle/coreStation.ts`.

## Change the look, the sound and the levels

- **Sky.** Colours are `sky.presets`. The photo is `src/render/kloofendal.webp`, 4096 by 2048, stored as the square root of the light. The sun's direction stays in `src/gi/bounceGI.ts`, because the shadows baked into the ground follow it.
- **Ground, cliffs and water.** Their colours sit in shaders in `src/world/environmentView.ts`: search for `basaltMid`, `ochreSand`, `midBasalt`, `rMid`, `shallowTurq` and `deepTeal`. The rock and sand pictures are `public/textures/terrain_rock_4k.webp` and `public/textures/terrain_sand_4k.webp`: replace them under the same name and size. The light baked into the ground (`src/gi/cobalt-twilight.webp`, `src/gi/overcast-steppe.webp`, `public/textures/terrain_cycles_gi.webp`) keeps its tint.
- **Shape of the valley.** `spineX()` is the road and `terrainHeightAt()` the height, in `src/sim/worldLayout.ts`. Physics and picture both follow. The baked light does not, so keep changes gentle and run the tests.
- **Sound.** `public/audio/` holds the seven recordings, `src/audio/machinery.ts` plays them, `src/audio/crawlerAudio.ts` makes the engine and the shot. Keep the file names when you replace one.
- **Screen.** Texts are in `index.html`, tips in `src/ui/guide.ts`, colours in `src/ui/hud.css`, the loading screen in `src/ui/boot.css` with the picture `cover.jpg`.

## How the code is laid out

`src/startup.ts` downloads, `src/main.ts` builds the world and runs the loop. `src/sim/` is physics and rules, `src/world/` ground and patrols, `src/vehicle/` the crawler's look, `src/fx/` dust and beams, `src/gi/` and `src/render/` light and picture, `src/camera/`, `src/audio/` and `src/ui/` what they say. `build/startup.mjs` packs the files. `cad/` and `blender/` only made the models: leave them alone.

## Keep it working

- Only relative paths for assets, and no requests to other servers. The `#maker` link in `index.html` is the one outbound link. A remix runs in a closed frame: no camera, no multiplayer server. Saves work: the arcade keeps `localStorage` for each game, so saved cores are there at the next visit in the same browser. Leave the `try` blocks in `src/sim/archive.ts`: where storage is missing, the game still runs and says that the cores are not saved.
- New pictures: import them with `new URL('./name.webp', import.meta.url)`. Files in `public/` reach the build only through `build/startup.mjs`.
- Phones get smaller copies and thumb controls. Add `?phone=1` to the address to try the copies.
- These look unused but are needed: `public/models/scout.glb` (loaded even when cats replace it) and the hidden buttons in `index.html`.

## Check your remix

1. `npm test`, `npm run build`.
2. `npm run preview`, then open the address. The loading screen goes away and the crawler stands in the valley. W drives, F fires, the marker leads to a rock, I scans it and O drills it.
3. `curl -o node_modules/openwebarcade.mjs https://openwebarcade.com/cli/openwebarcade.mjs` (Git ignores that folder), then `node node_modules/openwebarcade.mjs check dist`. It says "Looks good".

A headless browser without a graphics card draws less than one picture a second, so keys barely move the crawler. Use the console there: `__caldera.jumpToZ(155, 0, 0.3, 1.2)` puts the first patrol in view, `__caldera.jumpToZ(96, Math.PI, 0.3, 1)` looks it in the face, `__caldera.stepSim(3, false, { throttle: 1 })` drives for 3 seconds, `__caldera.getStats()` tells where you are. Aiming needs real frames, so leave the fight to `npm test`: it hits, hunts with and knocks out a patrol.

## Credit

`LICENSE` and every copyright line stay as they are, and so do the credits in `README.md` and the maker's name on the loading screen ("Margin Systems" in `index.html`). You may add your own name next to them, or leave it out. Please also keep the line "Built by Mergestorm" on the loading screen (`#maker` in `index.html`) and put your own name beside it. Name the source of anything you bring in.
