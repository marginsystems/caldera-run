import test from 'node:test';
import assert from 'node:assert/strict';
import { finishResult } from './medals.ts';

test('uses leaderboard milliseconds at inclusive medal boundaries', () => {
  for (const [seconds, expected] of [[25, 'Gold'], [25.001, 'Silver'], [35, 'Silver'], [35.001, 'Bronze'], [50, 'Bronze'], [50.001, '']] as const) {
    assert.equal(finishResult(seconds, true).medal, expected);
  }
  assert.match(finishResult(28.742, true).goal, /Gold at 25s · Cut 3.742s/);
  assert.equal(finishResult(20, false).medal, '');
});
