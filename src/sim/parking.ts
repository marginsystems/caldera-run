import type { ControlInput } from './crawlerSim.ts';

/** Below this speed (m/s), letting go of the controls parks the crawler. */
const PARK_SPEED = 1.2;

/**
 * Nobody is driving and the crawler has all but stopped: hold it on the slope. Without this it rolled 24 m backwards
 * from the spawn before a new player had touched a key. Rams, jacks and track drive keep their own free wheels.
 */
export function parked(input: ControlInput, speed: number): boolean {
  return speed < PARK_SPEED && !input.throttle && !input.steer && !input.boost && !input.guided
    && !input.tracksDown && !input.sharedDrive && !input.kneel && !input.fullLift
    && !input.wheelLift && !input.leftJack && !input.rightJack;
}
