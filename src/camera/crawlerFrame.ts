import { Quaternion } from 'three';
import type { CrawlerState, SuspensionUnitState } from '../sim/crawlerSim.ts';
import { clamp, lerp, wrapAngle } from '../sim/math.ts';

const hubFields = ['length', 'localPosX', 'localPosY', 'localPosZ', 'camberAngle',
  'tireDeflection', 'bogiePitch', 'steerAngle', 'spinPhase'] as const;

function copyUnits(s: CrawlerState) {
  return s.units.map(unit => ({ ...unit }));
}

/** Present one interpolated pose to both the camera and the CAD parts. The
 * authoritative poses, contacts and control state never leave the fixed tick. */
export class CrawlerFrame {
  private readonly previous: CrawlerState;
  private readonly before: SuspensionUnitState[];
  private readonly shown: CrawlerState;
  private readonly hubs: SuspensionUnitState[];
  private readonly from = new Quaternion();
  private readonly to = new Quaternion();

  constructor(state: CrawlerState) {
    this.before = copyUnits(state);
    this.previous = { ...state, units: this.before };
    this.hubs = copyUnits(state);
    this.shown = { ...state, units: this.hubs };
  }

  capture(state: CrawlerState) {
    const p = this.previous;
    p.x = state.x; p.y = state.y; p.z = state.z;
    p.qx = state.qx; p.qy = state.qy; p.qz = state.qz; p.qw = state.qw;
    p.yaw = state.yaw;
    p.steerAngle = state.steerAngle;
    for (let i = 0; i < this.before.length; i++) {
      const u = state.units[i], previous = this.before[i];
      for (const field of hubFields) previous[field] = u[field];
    }
  }

  sample(state: CrawlerState, fraction: number) {
    const t = clamp(fraction, 0, 1);
    const p = this.previous;
    const view = Object.assign(this.shown, state);
    view.units = this.hubs;
    view.x = lerp(p.x, state.x, t);
    view.y = lerp(p.y, state.y, t);
    view.z = lerp(p.z, state.z, t);
    view.yaw = wrapAngle(p.yaw + t * wrapAngle(state.yaw - p.yaw));
    view.steerAngle = lerp(p.steerAngle, state.steerAngle, t);
    const q = this.from.set(p.qx, p.qy, p.qz, p.qw)
      .slerp(this.to.set(state.qx, state.qy, state.qz, state.qw), t);
    view.qx = q.x; view.qy = q.y; view.qz = q.z; view.qw = q.w;
    for (let i = 0; i < this.hubs.length; i++) {
      const a = this.before[i], b = state.units[i];
      const unit = Object.assign(this.hubs[i], b);
      for (const field of hubFields) unit[field] = lerp(a[field], b[field], t);
    }
    return view;
  }
}
