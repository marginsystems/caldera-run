import { createCrawlerState, stepCrawler } from './crawlerSim.ts';
import { clamp, smoothstep, wrapAngle } from './math.ts';
import { RAPIER_RIG_SPEC } from './rapierEngine.ts';
import { spineX } from './worldLayout.ts';

export const TAKE_SECONDS = 30;
const HZ = 120;

// Keep the live crawler and patrols suspended during the showcase.
export class Expedition {
  readonly state = createCrawlerState(182);
  private tick = 0;
  private remainder = 0;
  private disposed = false;

  constructor() {
    // Settle into the parked stance before showing the first frame.
    for (let i = 0; i < HZ; i++) this.step();
  }

  get time(): number { return this.tick / HZ; }

  advance(dt: number): void {
    this.remainder += dt * HZ;
    while (this.remainder >= 1 && this.time < TAKE_SECONDS) {
      this.step();
      this.tick++;
      this.remainder--;
    }
  }

  private step(): void {
    const s = this.state;
    const t = this.time;
    const bearing = Math.atan2(spineX(s.z - 14) - s.x, -14);
    const speed = smoothstep(7, 10, t) * (2.2 + 1.3 * smoothstep(14, 21, t));
    stepCrawler(s, {
      throttle: clamp(speed / RAPIER_RIG_SPEC.maxDriveSpeed + (speed - s.forwardSpeed) * 0.06, 0, 0.35),
      steer: clamp(-wrapAngle(bearing - s.yaw) * 1.8 + s.yawRate * .3, -1, 1),
      brake: t < 7,
      guided: false,
      // Briefly overpressurize before returning to normal preload.
      kneel: 1 - 1.4 * smoothstep(3.7, 6.2, t) + 0.4 * smoothstep(6.3, 9, t),
    }, 1 / HZ);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.state.rapierRig.world.free();
  }
}
