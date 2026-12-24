import { REMIX } from '../remix.config.ts';
import { SUN_PRESETS, type SunPreset } from './bounceGI.ts';

// Keep the baked terrain and probe channel order intact.
export const DEFAULT_SKY: number = REMIX.sky.start;
export const FADE_SECONDS = 3.2;
export type Weights = [number, number, number];
export function ease(t: number) {
  return t * t * (3 - 2 * t);
}

// Retarget from the visible mix, even halfway through a previous fade.
export class SkyBlend {
  readonly weights: Weights = [0, 0, 0];
  private from: Weights = [1, 0, 0];
  private elapsed = FADE_SECONDS;
  private target: number;

  constructor(initial = 0) {
    this.target = initial;
    this.weights[initial] = 1;
  }

  start(target: number) {
    this.from = [...this.weights];
    this.target = target;
    this.elapsed = 0;
  }

  advance(dt: number) {
    if (this.elapsed >= FADE_SECONDS) return false;
    this.elapsed = Math.min(FADE_SECONDS, this.elapsed + dt);
    const t = ease(this.elapsed / FADE_SECONDS);
    for (let i = 0; i < 3; i++) {
      this.weights[i] = this.from[i]! * (1 - t) + (this.target === i ? t : 0);
    }
    return true;
  }

  sample(): SunPreset {
    const [a,b,c] = this.weights;
    const x = SUN_PRESETS[0]!, y = SUN_PRESETS[1]!, z = SUN_PRESETS[2]!;
    const scalar = (key: 'airStrength' | 'airSunset' | 'sunIntensity') =>
      a*x[key] + b*y[key] + c*z[key];
    const vector = (key: 'dir' | 'sunColor' | 'skyZenith' | 'skyHorizon' | 'fogColor'): Weights => {
      const v = (i: number) => a*x[key][i]! + b*y[key][i]! + c*z[key][i]!;
      return [v(0), v(1), v(2)];
    };
    const dir = vector('dir');
    const length = Math.hypot(...dir);
    return {
      ...SUN_PRESETS[this.target]!,
      dir: [dir[0]/length, dir[1]/length, dir[2]/length],
      sunColor: vector('sunColor'), skyZenith: vector('skyZenith'),
      skyHorizon: vector('skyHorizon'), fogColor: vector('fogColor'),
      sunIntensity: scalar('sunIntensity'), airStrength: scalar('airStrength'),
      airSunset: scalar('airSunset'),
    };
  }
}
