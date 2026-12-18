import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { createCrawlerState, initRapierPhysics, stepCrawler } from '../sim/crawlerSim.ts';
import { Expedition } from '../sim/expedition.ts';
import { WORLD_BOUNDS } from '../sim/worldLayout.ts';
import { driveMix } from './driveMix.ts';
import { CrawlerAudio } from './crawlerAudio.ts';

before(async () => { await initRapierPhysics(); });

test('muted startup, throttle under load, boost and braking', t => {
  const state = createCrawlerState(152);
  t.after(() => state.rapierRig.world.free());
  const audio = new CrawlerAudio();
  assert.equal(audio.muted, true);
  audio.update(state); // No browser audio context required.
  const input = { throttle: -.6, steer: 0, guided: false, brake: false };
  stepCrawler(state, input, 1 / 120);
  assert.equal(driveMix(state).load, .6);
  stepCrawler(state, { ...input, throttle: 0, boost: true }, 1 / 120);
  assert.equal(driveMix(state).load, 1);
  stepCrawler(state, { ...input, brake: true }, 1 / 120);
  assert.equal(driveMix(state).load, 0);
  assert.equal(state.braking, true);
});

test('ground contacts separate tracks, dry gravel and splash in reverse', t => {
  const state = createCrawlerState(152);
  t.after(() => state.rapierRig.world.free());
  state.forwardSpeed = -4;
  for (const u of state.units) {
    u.grounded = u.spec.kind === 'wheel';
    u.contactY = 2;
  }
  assert.equal(driveMix(state).tracks, 0);
  assert.equal(driveMix(state).gravel, .5);
  for (const u of state.units) {
    if (u.spec.kind === 'wheel') continue;
    u.grounded = true;
    u.contactZ = -142;
    u.contactY = WORLD_BOUNDS.waterY + .25;
  }
  const mix = driveMix(state);
  assert.equal(mix.tracks, 1);
  assert.equal(mix.gravel, .5);
  assert.equal(mix.splash, .5);
  for (const u of state.units) u.grounded = false;
  const air = driveMix(state);
  assert.equal(air.tracks + air.gravel + air.splash, 0);
});

test('real expedition pumps on the brakes before the tracks roll', t => {
  const take = new Expedition();
  t.after(() => take.dispose());
  let lift = 0;
  for (let i = 0; i < 7 * 60; i++) {
    take.advance(1 / 60);
    const mix = driveMix(take.state);
    assert.equal(mix.tracks, 0);
    if (take.time > 4) lift = Math.max(lift, mix.pump);
  }
  assert.ok(lift > .7);
  for (let i = 0; i < 240; i++) take.advance(1 / 60);
  assert.ok(driveMix(take.state).tracks > .5);
});
