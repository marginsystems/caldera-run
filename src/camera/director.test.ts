import assert from 'node:assert/strict';
import test from 'node:test';
import { directorPose, SWEEP_SECONDS } from './director.ts';

test('director sweeps through broadside and loops without a camera jump', () => {
  const start = directorPose(0, 2, 0);
  const front = directorPose(SWEEP_SECONDS / 2, 2, 0);
  assert.ok(start.yaw < Math.PI / 2 && front.yaw > Math.PI / 2);
  let previous = start;
  for (let frame = 1; frame <= SWEEP_SECONDS * 60; frame++) {
    const pose = directorPose((frame / 60) % SWEEP_SECONDS, 2, 0);
    assert.ok(Math.abs(previous.yaw - pose.yaw) < 0.004);
    assert.ok(Math.abs(previous.pitch - pose.pitch) < 0.001);
    assert.ok(Math.abs(previous.distance - pose.distance) < 0.01);
    previous = pose;
  }
});

test('director widens in the gallery and backs up on narrow screens', () => {
  const outside = directorPose(10, 2, 0);
  const inside = directorPose(10, 2, 1);
  assert.ok(inside.yaw < outside.yaw && inside.fov > outside.fov);
  assert.ok(directorPose(10, 1, 0).distance > outside.distance);
});
