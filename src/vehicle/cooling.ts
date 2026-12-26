// Normalized cooling demand. A loaded motor still draws current at stall.
// Keep waste heat between throttle pulses and let the fans coast down.
export function coolingDemand(previous: number, throttle: number, loaded: boolean,
                              boosting: boolean, dt: number): number {
  const effort = Math.min(1, Math.abs(throttle));
  const target = boosting ? 1 : effort * effort * (loaded ? .78 : .16);
  const timeConstant = target > previous ? .65 : 3.2;
  return previous + (target - previous) * -Math.expm1(-dt / timeConstant);
}
