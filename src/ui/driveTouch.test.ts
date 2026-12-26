import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ThumbDrive } from './driveTouch.ts';

const ring = { width: 120, left: 20, top: 240 };

test('pressing the arrow drives immediately, with fine steering and full throttle together', () => {
  const drive = new ThumbDrive();
  assert.ok(drive.start(-7, 80, 250, ring));
  assert.equal(drive.throttle, 1);
  drive.move(-7, 86, 240);
  assert.equal(drive.steer, 0);
  drive.move(-7, 100, 240);
  assert.ok(drive.steer > 0 && drive.steer < .35);
  drive.move(-7, 140, 240);
  assert.equal(drive.steer, 1);
  assert.equal(drive.throttle, 1);
  drive.move(-7, 20, 360);
  assert.equal(drive.steer, -1);
  assert.equal(drive.throttle, -1);
  drive.lift(-7);
  assert.equal(drive.throttle, 0);
  assert.equal(drive.steer, 0);
});

test('grabbing the knob off centre or touching beyond the ring starts at neutral', () => {
  const drive = new ThumbDrive();
  for (const x of [96, 186]) {
    drive.start(0, x, 300, ring);
    assert.equal(drive.steer, 0);
    drive.move(0, x, 305);
    assert.equal(drive.throttle, 0);
    drive.move(0, x, 255);
    assert.equal(drive.steer, 0);
    assert.equal(drive.throttle, 1);
    drive.lift(0);
  }
});

test('two thumbs stay independent through duplicate lifts and cancellation', () => {
  const drive = new ThumbDrive();
  drive.start(1, 80, 250, ring);
  assert.ok(!drive.start(2, 80, 350, ring));
  assert.ok(!drive.move(2, 140, 350));
  drive.press(3, 'boost');
  drive.press(4, 'boost');
  drive.lift(3);
  drive.lift(3); // lostpointercapture after pointerup
  assert.equal(drive.pedals.boost, true);
  assert.equal(drive.throttle, 1);
  drive.lift(1);
  assert.equal(drive.pedals.boost, true);
  assert.equal(drive.throttle, 0);
  drive.start(5, 80, 350, ring);
  drive.press(6, 'brake');
  drive.clear(); // pause, blur or rotation
  assert.deepEqual(drive.pedals, { boost: false, brake: false });
  assert.ok(!drive.move(5, 80, 360));
  assert.equal(drive.throttle, 0);
  assert.ok(drive.start(7, 80, 300, ring));
});
