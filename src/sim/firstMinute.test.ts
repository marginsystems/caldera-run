import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { survey } from './coreLab.ts';
import { createCrawlerState, initRapierPhysics, stepCrawler, teleportCrawlerToZ, type ControlInput, type CrawlerState } from './crawlerSim.ts';
import { clamp, wrapAngle } from './math.ts';
import { GALLERY, nextRock, STOP_SHORT, wayTo } from './nextRock.ts';
import { spineX } from './worldLayout.ts';
import { parked } from './parking.ts';
import { coreScore, inRack, rackText } from './rack.ts';

const DT = 1 / 120;
before(() => initRapierPhysics());

function drive(s: CrawlerState, input: ControlInput): void {
  if (parked(input, Math.hypot(s.vx, s.vz))) input.brake = input.sampleBrake = true;
  stepCrawler(s, input, DT);
}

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

test('the parking brake lets go for every control', () => {
  const idle: ControlInput = { throttle: 0, steer: 0, brake: false, guided: false };
  assert.equal(parked(idle, 0), true);
  assert.equal(parked(idle, 4), false);
  for (const on of [{ throttle: 1 }, { throttle: -.2 }, { steer: .5 }, { boost: true }, { guided: true }, { tracksDown: true }, { kneel: .3 }, { wheelLift: 1 }, { leftJack: true }]) {
    assert.equal(parked({ ...idle, ...on }, 0), false, JSON.stringify(on));
  }
});

/** Drives like a careful first-time player: always at the marker, never on guided cruise, then brakes. Returns the seconds it took. */
function driveTo(s: CrawlerState, goal: { x: number; z: number }): number {
  let t = 0;
  for (; t < 45; t += DT) {
    const d = Math.hypot(goal.x - s.x, goal.z - s.z), way = wayTo(s, goal);
    const err = wrapAngle(Math.atan2(way.x - s.x, way.z - s.z) - s.yaw), stop = d < STOP_SHORT + .6;
    if (stop && Math.hypot(s.vx, s.vz) < .2) break;
    drive(s, {
      throttle: stop ? 0 : clamp((Math.min(9, (d - STOP_SHORT) * .5 + 1) - s.forwardSpeed) * .5, -.3, 1),
      steer: stop ? 0 : clamp(-err * 2.1 + s.yawRate * .35, -1, 1), brake: stop, guided: false,
    });
  }
  return t;
}

// Five from the start fill the first rack. The fifth lies past the gallery.
for (const [from, count] of [[152, 5], [62, 3], [-78, 2]] as const) {
  test(`from z ${from}, the marked rock can be driven to, scanned and drilled, ${count} times in a row`, () => {
    const s = createCrawlerState(152, true), used = new Set<number>();
    if (from !== 152) teleportCrawlerToZ(s, from);
    for (let n = 1; n <= count; n++) {
      const goal = nextRock(s, used);
      assert.ok(goal, `no rock ${n}`);
      const t = driveTo(s, goal.point);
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
