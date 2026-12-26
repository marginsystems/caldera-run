import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { survey } from './coreLab.ts';
import { CRAWLER_ENVELOPE, createCrawlerState, initRapierPhysics, stepCrawler, teleportCrawlerToZ, type ControlInput, type CrawlerState } from './crawlerSim.ts';
import { CinematicCamera } from '../camera/cinematicCamera.ts';
import { Approach } from './approach.ts';
import { GALLERY, nextRock, wayTo } from './nextRock.ts';
import { spineX } from './worldLayout.ts';
import { parked } from './parking.ts';
import { coreScore, inRack, rackText } from './rack.ts';

const DT = 1 / 120;
before(() => initRapierPhysics());

function drive(s: CrawlerState, input: ControlInput): void {
  input.parkBrake = parked(input, Math.hypot(s.vx, s.vz));
  stepCrawler(s, input, DT);
}

test('a held boost recharges between full bursts without flickering at depletion', () => {
  const s = createCrawlerState(152, true);
  try {
    let edges = 0;
    let active = false;
    for (let i = 0; i < 5 / DT; i++) {
      drive(s, { throttle: .6, steer: 0, brake: false, guided: false, boost: true });
      if (s.boosting !== active) { edges++; active = s.boosting; }
    }
    assert.equal(edges, 4);
    assert.ok(s.boostFuel >= 0 && s.boostFuel <= 1);
  } finally { s.rapierRig.world.free(); }
});

test('an untouched crawler stays where the player finds it', () => {
  for (const z of [152, 130, 62, -12, -78, -132, -176, 540]) {
    const s = createCrawlerState(152, true);
    if (z !== 152) teleportCrawlerToZ(s, z);
    const x0 = s.x, z0 = s.z;
    for (let i = 0; i < 10 / DT; i++) drive(s, { throttle: 0, steer: 0, brake: false, guided: false });
    const moved = Math.hypot(s.x - x0, s.z - z0);
    assert.ok(moved < 1.5, `rolled ${moved.toFixed(1)} m from z ${z}`);
  }
});

test('the parking brake holds through wheel trim and releases for driving and recovery', () => {
  const idle: ControlInput = { throttle: 0, steer: 0, brake: false, guided: false };
  assert.equal(parked(idle, 0), true);
  assert.equal(parked(idle, 4), false);
  for (const mode of [{}, { tracksDown: true }, { tracksDown: true, sharedDrive: true }]) {
    assert.ok(parked({ ...idle, ...mode }, 0));
    assert.ok(parked({ ...idle, ...mode, wheelLift: 1 }, 0));
    assert.ok(!parked({ ...idle, ...mode, steer: 1 }, 0));
  }
  for (const on of [{ throttle: 1 }, { throttle: -.2 }, { steer: .5 }, { boost: true }, { guided: true }, { kneel: .3 }, { leftJack: true }]) {
    assert.equal(parked({ ...idle, ...on }, 0), false, JSON.stringify(on));
  }
});

test('approach disengages when blocked, overturned or facing away', () => {
  const s = { x: 0, z: 142, yaw: Math.PI, roll: 0, yawRate: 0, forwardSpeed: 0, vx: 0, vz: 0 };
  const input = { throttle: 0, steer: 0, brake: false, guided: false };
  const goal = { point: new Vector3(0, 0, 100), id: 0 };
  const a = new Approach(goal);
  assert.equal(a.step(s, input, DT), 'driving');
  assert.ok(input.throttle > 0);
  for (let i = 0; i < 365; ++i) a.step(s, input, DT);
  assert.equal(a.step(s, input, DT), 'blocked');
  assert.equal(input.throttle, 0);
  assert.ok(input.brake);
  for (const pose of [{ yaw: 0 }, { roll: Math.PI }]) {
    assert.equal(new Approach(goal).step({ ...s, ...pose }, input, DT), 'blocked');
  }
});

// Five from the start fill the first rack. The fifth lies past the gallery.
for (const [from, count] of [[152, 5], [62, 3], [-78, 2]] as const) {
  test(`from z ${from}, the marked rock can be driven to, scanned and drilled, ${count} times in a row`, () => {
    const s = createCrawlerState(152, true), used = new Set<number>();
    if (from !== 152) teleportCrawlerToZ(s, from);
    for (let n = 1; n <= count; n++) {
      const goal = nextRock(s, used);
      assert.ok(goal, `no rock ${n}`);
      const approach = new Approach(goal);
      const input = { throttle: 0, steer: 0, brake: false, guided: false };
      let t = 0;
      while (approach.step(s, input, DT) === 'driving') {
        drive(s, input);
        t += DT;
      }
      assert.equal(approach.step(s, input, DT), 'arrived');
      const hit = survey(new Vector3(s.x, s.y, s.z), new Quaternion(s.qx, s.qy, s.qz, s.qw), used);
      const line = `rock ${n} from z ${from}: ${t.toFixed(0)} s, stopped ${Math.hypot(goal.point.x - s.x, goal.point.z - s.z).toFixed(1)} m short at z ${s.z.toFixed(0)}, scan ${hit ? (hit.id === goal.id ? 'finds it' : 'finds another') : 'finds nothing'}`;
      console.log(line);
      assert.ok(t < 45 && hit?.reachable, line);
      used.add(goal.id);
    }
  });
}

test('while the gallery lies between, the marker leads down its road and never into a wall', () => {
  const beyond = { x: -20, z: -94 }, before = { x: 15, z: 80 };
  for (let z = 50; z > GALLERY.south; z--) {
    const way = wayTo({ x: spineX(z), z }, beyond);
    assert.ok(way.z < z - 20, `ahead at z ${z}`);
    if (way.z < 6 && way.z > -52) assert.ok(way.x - 4.2 > -15.7 && way.x + 4.2 < 7.7, `clear of the pillars at z ${z}: ${way.x}`);
  }
  assert.ok(wayTo({ x: -4, z: -20 }, before).z > 0, 'and back north the same way');
  for (const s of [{ x: -18, z: -61 }, { x: -20, z: -130 }]) assert.equal(wayTo(s, beyond), beyond);
  assert.equal(wayTo({ x: 14, z: 150 }, before), before);
});

test('every core moves the rack on, and a full rack starts the next', () => {
  assert.deepEqual([1, 2, 5, 6, 10, 11].map(inRack), [1, 2, 5, 1, 5, 1]);
  assert.match(rackText(1, 40), /marker/);
  assert.match(rackText(5, 130), /full at 130 points/);
  // One line on the narrowest phone.
  for (let n = 1; n <= 10; n++) assert.ok(rackText(n, 1200).length <= 42, rackText(n, 1200));
});

test('every core sends all points so far to the arcade, and a full rack sends them at once', () => {
  assert.deepEqual(coreScore(1, 10), [10, { unit: 'pts', board: 'cores', checkpoint: true }]);
  assert.deepEqual([4, 5, 6, 10].map(n => coreScore(n, n * 10)[1].checkpoint), [true, false, true, false]);
});

test('lifting the lab on the starting grade holds the brakes without freezing suspension', () => {
  const s = createCrawlerState(152, true);
  try {
    const idle = { throttle: 0, steer: 0, brake: false, guided: false };
    for (let i = 0; i < 4 / DT; i++) drive(s, { ...idle });
    const { x, z } = s;
    for (let i = 0; i < 10 / DT; i++) drive(s, { ...idle, wheelLift: 1 });
    assert.equal(s.wheelLift, 1);
    const drift = Math.hypot(s.x - x, s.z - z);
    assert.ok(drift < .75, 'drift during lift ' + drift);
    assert.ok(s.braking);
    // The centre tracks can be in the air when their clutch engages.
    for (const sharedDrive of [false, true]) {
      for (let i = 0; i < 2 / DT; i++) drive(s, { ...idle, tracksDown: true, sharedDrive, manualTravel: 0, wheelLift: 1 });
      assert.ok(s.braking);
      assert.ok(Math.hypot(s.x - x, s.z - z) < 1);
    }
    for (let i = 0; i < 60; i++) drive(s, { ...idle, sampleBrake: true, wheelLift: 0, manualTravel: 1 });
    assert.equal(s.wheelLift, 1);
    assert.equal(s.trackTravel, 0);
    for (let i = 0; i < 2 / DT; i++) drive(s, { ...idle, wheelLift: 0 });
    assert.equal(s.wheelLift, 0);
    drive(s, { ...idle, throttle: 1 });
    assert.ok(!s.braking);
  } finally { s.rapierRig.world.free(); }
});

test('all four tire silhouettes fit the parked view, even on the first frame after rotation', () => {
  const s = createCrawlerState(152, true);
  try {
    for (let i = 0; i < 2 / DT; i++) drive(s, { throttle: 0, steer: 0, brake: false, guided: false });
    const q = new Quaternion(s.qx,s.qy,s.qz,s.qw);
    const position = new Vector3(s.x,s.y,s.z);
    Object.assign(globalThis, { window: new EventTarget(), document: new EventTarget() });
    const chase = new CinematicCamera(new EventTarget() as HTMLCanvasElement);
    const camera = new PerspectiveCamera(40,1,.35,900);
    for (const [w,h] of [[390,844],[844,390],[320,568],[568,320],[1280,720]]) {
      camera.aspect = w/h;
      camera.updateProjectionMatrix();
      chase.update(s,camera,1/60,0);
      camera.updateMatrixWorld();
      let extent = 0;
      for (const u of s.units) {
        if (u.spec.kind !== 'wheel') continue;
        for (const side of [-1,1]) for (let i=0; i<16; i++) {
          const a = 2*Math.PI*i/16;
          const p = new Vector3(
            u.localPosX + CRAWLER_ENVELOPE.wheelHalfWidth * side,
            u.localPosY + u.spec.contactRadius * Math.cos(a),
            u.localPosZ + u.spec.contactRadius * Math.sin(a),
          ).applyQuaternion(q).add(position).project(camera);
          extent = Math.max(extent, Math.abs(p.x), Math.abs(p.y));
        }
      }
      assert.ok(extent < .98, `tire reaches ${extent} NDC on ${w}x${h}`);
    }
  } finally {
    s.rapierRig.world.free();
    Reflect.deleteProperty(globalThis, 'document');
    Reflect.deleteProperty(globalThis, 'window');
  }
});
