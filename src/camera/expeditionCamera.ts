import * as THREE from 'three';
import type { CrawlerState } from '../sim/crawlerSim.ts';
import { smoothstep } from '../sim/math.ts';
import { collisionHeightAt } from '../sim/worldLayout.ts';

const focus = new THREE.Vector3();

// Shot coordinates are in the crawler's heading frame, independent of body
// pitch and roll. Hold the horizon level while the suspension works underneath.
export function frameExpedition(camera: THREE.PerspectiveCamera, s: CrawlerState, t: number): void {
  const c = Math.cos(s.yaw), sn = Math.sin(s.yaw);
  const place = (v: THREE.Vector3, x: number, y: number, z: number) =>
    v.set(s.x + c*x + sn*z, s.y + y, s.z - sn*x + c*z);
  const eye = camera.position;
  let fov = 36;
  if (t < 4) {
    // Start on the front planetary hub and dolly past the shoulder marker.
    const a = smoothstep(0, 4.5, t);
    const wheel = s.units[0]!;
    place(eye, -7.85 - 3.6*a, -2.0 + 2.1*a, 7.4 + 2.1*a);
    place(focus, wheel.localPosX, wheel.localPosY - .35 + 1.85*a, wheel.localPosZ - a);
    fov = 36 + 5*a;
  } else if (t < 8) {
    // A fixed-height crane makes the hydraulic lift visible against the rocks.
    const a = (t - 4) / 4;
    place(eye, -15 - a*3, 0, 11 - a*5);
    eye.y = 3.2 + a*2;
    place(focus, 0, 0, .8);
    focus.y = 3.45;
    fov = 43;
  } else if (t < 15) {
    // Track the contact patches at axle height as the first gravel kicks out.
    const a = smoothstep(8, 15, t);
    place(eye, -11.6 - a*2, -2.6 + .55*a, 8 - 14*a);
    place(focus, -2.7, -1.85, 4.5 - 8*a);
    fov = 42;
  } else {
    // A single broadside-to-crane move through the crest. Stay on the
    // sunlit side and pull back along the trail rather than into the wall.
    const a = smoothstep(15, 25, t);
    const reveal = smoothstep(22, 30, t);
    place(eye, -24 + 8*reveal, 4.8 - 3*a + 12*reveal, 7 - 18*a - 27*reveal);
    place(focus, 0, .15 + 4*reveal, 1 + 6*reveal);
    fov = 35 + 12*reveal;
  }
  eye.y = Math.max(eye.y, collisionHeightAt(eye.x, eye.z) + .9);
  camera.up.set(0, 1, 0);
  camera.lookAt(focus);
  camera.fov = Math.min(85, 360 / Math.PI * Math.atan(
    Math.tan(fov * Math.PI / 360) * Math.max(1, 1.65 / camera.aspect)));
  camera.updateProjectionMatrix();
}
