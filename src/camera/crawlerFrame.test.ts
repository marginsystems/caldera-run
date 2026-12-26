import assert from 'node:assert/strict';
import test from 'node:test';
import type { CrawlerState } from '../sim/crawlerSim.ts';
import { CrawlerFrame } from './crawlerFrame.ts';
import { bindGestures } from './gestures.ts';
import { chaseComposition, chaseWidthRatio, fitView, drivingOrbit, startOrbit } from './framing.ts';

test('the parked chase shot reserves room for the crawler across orientation changes', () => {
  for (const aspect of [320 / 700, 390 / 844, .75, 1, 4/3, 16/9, 2.2]) {
    const framing = chaseComposition(aspect, startOrbit.pitch);
    assert.ok(framing.distanceScale >= 1 && framing.distanceScale < 1.2);
    if (aspect > 1.3) assert.ok(framing.lookY < 0 && framing.distanceScale > 1.1);
    const { distance, fov } = fitView(aspect, 37, 24, chaseWidthRatio(Math.sin(startOrbit.yaw)));
    const width = 2 * Math.tan(fov * Math.PI / 360) * distance * aspect;
    assert.ok(width > 18 && fov <= 84);
    if (aspect >= 4/3) assert.ok(Math.abs(distance - 24) < 1e-6 && Math.abs(fov - 37) < 1e-6);
    assert.equal(drivingOrbit(0, 0, aspect).follow, 0);
    assert.ok(drivingOrbit(10, 0, aspect).yaw < .15);
  }
});

test('display interpolation handles zero-tick draws, heading wrap, wheels and teleports without touching live state', () => {
  const angle = 179 * Math.PI / 180;
  const unit = { localPosX: -3, steerAngle: 0, spinPhase: 400 };
  const s = { x: 0, y: 0, z: 1, yaw: angle, qx: 0, qy: Math.sin(angle/2), qz: 0, qw: Math.cos(angle/2), units: [unit] } as CrawlerState;
  const view = new CrawlerFrame(s);
  view.capture(s);
  s.x = 1;
  s.yaw = -angle;
  s.qy *= -1;
  unit.spinPhase = 400.2;
  unit.localPosX = -3.2;
  const half = view.sample(s, .5);
  assert.ok(Math.abs(Math.abs(half.yaw) - Math.PI) < 1e-5);
  assert.ok(Math.abs(half.qw) < 1e-6);
  assert.equal(half.x, .5);
  assert.equal(half.units[0].localPosX, -3.1);
  assert.ok(Math.abs(half.units[0].spinPhase - 400.1) < 1e-5);
  assert.equal(view.sample(s, .75).x, .75);
  assert.equal(s.x, 1);
  assert.equal(unit.localPosX, -3.2);
  s.x = 82;
  view.capture(s);
  assert.equal(view.sample(s, .03).x, 82);
});

test('orbit and pinch suppress taps through lift, cancellation and interruption', () => {
  const canvas = Object.assign(new EventTarget(), { setPointerCapture() {} });
  const events: Array<string | number> = [];
  const point = (type: string, pointerId: number, clientX: number) =>
    canvas.dispatchEvent(Object.assign(new Event(type), {pointerId, clientX, clientY: 60, button: 0, pointerType: 'touch'}));
  try {
    Object.assign(globalThis, { window: new EventTarget(), document: new EventTarget() });
    bindGestures(canvas as unknown as HTMLCanvasElement, dx => events.push(dx),
      factor => events.push(factor), () => events.push('tap'));
    point('pointerdown', 1, 10);
    point('pointerup', 1, 13);
    point('lostpointercapture', 1, 13);
    point('pointerdown', 1, 10);
    point('pointerdown', 2, 40);
    point('pointermove', 2, 70);
    point('pointerup', 2, 70);
    point('pointermove', 1, 18);
    point('pointerup', 1, 18);
    point('pointerdown', 3, 30);
    point('pointercancel', 3, 30);
    point('pointerdown', 4, 50);
    point('pointermove', 4, 70);
    point('pointerup', 4, 50);
    point('pointerdown', 5, 70);
    window.dispatchEvent(new Event('blur'));
    point('pointerup', 5, 70);
    assert.deepEqual(events, ['tap', .5, 8, 20]);
  } finally {
    Reflect.deleteProperty(globalThis, 'document');
    Reflect.deleteProperty(globalThis, 'window');
  }
});
