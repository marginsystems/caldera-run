import type { ControlInput, CrawlerState } from './crawlerSim.ts';
import { clamp, wrapAngle } from './math.ts';
import { STOP_SHORT, wayTo, type RockGoal } from './nextRock.ts';

type Pose = Pick<CrawlerState, 'x' | 'z' | 'yaw' | 'yawRate' | 'roll' | 'forwardSpeed' | 'vx' | 'vz'>;
type Result = 'driving' | 'arrived' | 'blocked';

/** An optional short approach to one survey site. Uses the same steering, torque
 * and brakes as the player. Never moves the body or operates the drill directly. */
export class Approach {
  readonly goal: RockGoal;
  remaining = Infinity;
  private age = 0;
  private best = Infinity;
  private stalled = 0;

  constructor(goal: RockGoal) {
    this.goal = goal;
  }

  step(s: Pose, input: ControlInput, dt: number): Result {
    const rock = this.goal.point;
    const d = Math.hypot(rock.x - s.x, rock.z - s.z);
    const way = wayTo(s, rock);
    const error = wrapAngle(Math.atan2(way.x - s.x, way.z - s.z) - s.yaw);
    const speed = Math.hypot(s.vx, s.vz);
    this.age += dt;
    this.stalled += dt;
    if (d < this.best - .35) {
      this.stalled = 0;
      this.best = d;
    }

    this.remaining = Math.max(0, d - STOP_SHORT);
    const stop = this.remaining < .6;
    const unsafe = Math.abs(s.roll) > .8 || Math.abs(error) > Math.PI * .55;
    const blocked = unsafe || this.stalled > 3 || this.age > 45;
    input.brake = blocked || stop;
    input.throttle = input.brake ? 0 : clamp((Math.min(9, (d - STOP_SHORT) * .5 + 1) - s.forwardSpeed) * .5, -.3, 1);
    input.steer = input.brake ? 0 : clamp(-error * 2.1 + s.yawRate * .35, -1, 1);
    if (blocked) return 'blocked';
    return stop && speed < .2 ? 'arrived' : 'driving';
  }
}
