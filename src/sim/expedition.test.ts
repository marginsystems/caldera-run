import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { frameExpedition } from '../camera/expeditionCamera.ts';
import { Gravel } from '../fx/gravel.ts';
import { initRapierPhysics } from './crawlerSim.ts';
import { Expedition, TAKE_SECONDS } from './expedition.ts';
import { collisionHeightAt } from './worldLayout.ts';

test('expedition lifts on the brakes, drives over the ridge and repeats across frame rates', async () => {
  await initRapierPhysics();
  const camera = new THREE.PerspectiveCamera(40, 16 / 9, .35, 900);
  const debris = new Gravel();
  const ends = [];
  for (const fps of [30, 60]) {
    const take = new Expedition();
    const s = take.state;
    const parked = { z: s.z, y: s.y };
    let maxChips = 0;
    try {
      for (let i = 1; i <= TAKE_SECONDS * fps; i++) {
        take.advance(1 / fps);
        frameExpedition(camera, s, take.time);
        const { x, y, z } = camera.position;
        assert.ok(y > collisionHeightAt(x, z));
        assert.ok(camera.quaternion.toArray().every(Number.isFinite));
        // Leave a margin below the tires in both full-vehicle shots at 16:9.
        if ((take.time >= 4 && take.time < 8) || take.time >= 15) {
          camera.updateMatrixWorld();
          for (const unit of s.units) {
            if (!unit.grounded) continue;
            const patch = new THREE.Vector3(unit.contactX, unit.contactY, unit.contactZ).project(camera);
            assert.ok(Math.abs(patch.x) < .95 && Math.abs(patch.y) < .95 && Math.abs(patch.z) < 1,
              `contact outside frame at ${take.time}s: ${patch.toArray()}`);
          }
        }
        debris.update(s, 1 / fps);
        maxChips = Math.max(maxChips, debris.mesh.count);
        if (i === 7 * fps) {
          assert.ok(s.y > parked.y + .35);
          assert.ok(Math.abs(s.z - parked.z) < .25);
          assert.equal(maxChips, 0);
          assert.ok(s.units.every(u => u.grounded));
        }
        if (i === 26 * fps) assert.ok(s.z > 130 && s.z < 141 && s.y > 6);
      }
      assert.ok(maxChips > 10 && maxChips <= debris.mesh.instanceMatrix.count);
      assert.ok(s.z < 130 && s.z > 110);
      ends.push([s.x, s.y, s.z]);
      take.advance(.25);
      assert.equal(take.time, TAKE_SECONDS);
    } finally {
      debris.reset();
      take.dispose();
    }
  }
  assert.deepEqual(ends[0], ends[1]);
});
