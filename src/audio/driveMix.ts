import type { CrawlerState } from '../sim/crawlerSim.ts';
import { clamp } from '../sim/math.ts';
import { WORLD_BOUNDS } from '../sim/worldLayout.ts';

const unit = (v: number) => clamp(v, 0, 1);

// Use the rig's contact patches, including during slow crawls and reverse.
// A hull above the reef can have both wet and dry wheels at the same time.
export function driveMix(state: CrawlerState) {
  let travel = 0, bogies = 0, dry = 0, wet = 0, impact = 0;
  for (const u of state.units) {
    travel += Math.abs(u.lengthVel);
    if (!u.grounded) continue;
    if (u.spec.kind === 'bogie') bogies++;
    if (u.contactY <= WORLD_BOUNDS.waterY + .25 && u.contactZ < -112 && u.contactZ > -174) wet++;
    else dry++;
    impact = Math.max(impact, u.impact);
  }
  const speed = Math.abs(state.forwardSpeed);
  // Exclude small fore-aft rocking while the parked suspension lifts.
  const rolling = unit((speed - .12) / 2);
  const pace = Math.sqrt(unit(speed / 30));
  const load = state.boosting ? 1 : Math.abs(state.driveThrottle);
  return {
    pace, load, impact,
    tracks: rolling * bogies / 4,
    gravel: rolling * dry / 8,
    splash: rolling * wet / 8,
    pump: unit((travel / 8 - .025) / .36),
  };
}
