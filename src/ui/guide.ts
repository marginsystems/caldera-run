import { Quaternion, Vector3, type PerspectiveCamera } from 'three';
import type { CrawlerState } from '../sim/crawlerSim.ts';
import { survey } from '../sim/coreLab.ts';
import { nextRock, STOP_SHORT, type RockGoal } from '../sim/nextRock.ts';

type Step = 'drive' | 'scan' | 'closer' | 'drill' | 'done';
const SIDE = 54;          // px the marker keeps from the sides, room for its label
const ABOVE = 34;         // px the label needs above the diamond

type Tip = { key: string; touch: string; text: string };

const TIPS: Record<Step, Tip> = {
  drive: { key: 'W A S D', touch: 'Left thumb', text: 'Drive to the marked rock' },
  scan: { key: 'I', touch: 'Scan', text: 'Stop here and scan the rock' },
  closer: { key: 'W', touch: 'Left thumb', text: 'Roll a little closer' },
  drill: { key: 'O', touch: 'Drill core', text: 'Hold still, then drill a core' },
  done: { key: 'First core', touch: 'First core', text: 'Each one scores. Platinum is worth 100' },
};
const DONE_SECONDS = 8;
const LOOK_AGAIN = 2;     // seconds between searches when no rock is near
const CLOSE = STOP_SHORT + 5; // from here on, ask the scanner whether it can work and warn a fast driver

/** Points at the next rock worth coring, and walks a first-time player through drive, scan and drill. */
export class Guide {
  private readonly mark = document.getElementById('goal')!;
  private readonly far = document.getElementById('goal-far')!;
  private readonly tip = document.getElementById('tip')!;
  private readonly tipKey = this.tip.querySelector('b')!;
  private readonly tipText = this.tip.querySelector('span')!;
  private readonly panel = document.getElementById('geo')!;
  private readonly at = new Vector3();
  private readonly pin = { x: 0, y: 0, live: false };
  private top = 0;          // px, the lowest edge of the survey panel
  private measure = 0;
  private goal: RockGoal | null = null;
  private wait = 0;
  private reach = false;    // the scanner would find a rock the drill can use, right here
  private look = 0;
  private cores: number;
  private learning: boolean;
  private done = 0;
  private shown = '';

  constructor(private readonly used: Set<number>) { this.cores = used.size; this.learning = used.size === 0; }

  update(s: CrawlerState, camera: PerspectiveCamera, dt: number, lab: { on: boolean; busy: boolean; ready: boolean }, show: boolean, touch: boolean): void {
    this.choose(s, dt);
    const d = this.goal ? Math.hypot(this.goal.point.x - s.x, this.goal.point.z - s.z) : Infinity;
    if ((this.look -= dt) <= 0) {
      this.look = .2;
      this.reach = d < CLOSE && !!survey(new Vector3(s.x, s.y, s.z), new Quaternion(s.qx, s.qy, s.qz, s.qw), this.used)?.reachable;
    }
    this.point(camera, d, s.forwardSpeed, dt, show && !lab.on);
    if (this.learning && this.used.size > 0) { this.learning = false; this.done = DONE_SECONDS; }
    if (show && this.done > 0) this.done -= dt;
    const step: Step | null = !show || lab.busy ? null
      : this.learning ? (lab.on ? (lab.ready ? 'drill' : !this.reach && d > STOP_SHORT && d < 40 ? 'closer' : null) : this.reach ? 'scan' : this.goal ? 'drive' : null)
      : this.done > 0 ? 'done' : null;
    this.say(step, touch);
  }

  private choose(s: CrawlerState, dt: number): void {
    if (this.cores !== this.used.size) { this.cores = this.used.size; this.goal = null; this.wait = 0; }
    if (this.goal) {
      const dx = this.goal.point.x - s.x, dz = this.goal.point.z - s.z, d = Math.hypot(dx, dz);
      const passed = d > 34 && (dx * Math.sin(s.yaw) + dz * Math.cos(s.yaw)) / d < -.2;
      if (!this.used.has(this.goal.id) && !passed && d < 220) return;
      this.goal = null;
      this.wait = 0;
    }
    if ((this.wait -= dt) > 0) return;
    this.wait = LOOK_AGAIN;
    this.goal = nextRock(s, this.used);
  }

  /** Pin the marker to the rock, or to the edge of the screen on the side to turn to. */
  private point(camera: PerspectiveCamera, d: number, speed: number, dt: number, show: boolean): void {
    const on = show && !!this.goal;
    this.mark.classList.toggle('on', on);
    if (!on) { this.pin.live = false; return; }
    this.at.copy(this.goal!.point);
    this.at.y += .7;
    this.at.project(camera);
    if ((this.measure -= dt) <= 0) {
      this.top = this.panel.getBoundingClientRect().bottom + ABOVE;
      this.measure = .5;
    }
    const behind = this.at.z > 1, w = innerWidth, h = innerHeight;
    const x = Math.max(SIDE, Math.min(w - SIDE, behind ? (this.at.x > 0 ? 0 : w) : (this.at.x + 1) * w / 2));
    // Below the survey panel and above the tip, on every screen.
    const y = Math.max(this.top, Math.min(h * .6, behind ? h * .5 : (1 - this.at.y) * h / 2));
    const k = this.pin.live ? 1 - Math.exp(-dt * 14) : 1;
    this.pin.x += (x - this.pin.x) * k;
    this.pin.y += (y - this.pin.y) * k;
    this.pin.live = true;
    this.mark.style.transform = `translate(${this.pin.x.toFixed(1)}px, ${this.pin.y.toFixed(1)}px)`;
    const text = this.reach ? 'Stop here' : d < STOP_SHORT - 1 ? 'Back up a little' : d < CLOSE && speed > 4 ? 'Slow down' : `${Math.max(1, Math.round(d - STOP_SHORT))} m`;
    if (this.far.textContent !== text) this.far.textContent = text;
  }

  private say(step: Step | null, touch: boolean): void {
    this.tip.classList.toggle('on', !!step);
    const next = step ? step + touch : this.shown;
    if (!step || next === this.shown) return;
    this.shown = next;
    this.tipKey.textContent = touch ? TIPS[step].touch : TIPS[step].key;
    this.tipText.textContent = TIPS[step].text;
    // Restart the entrance so one tip never turns into the next in a single frame.
    this.tip.animate([{ opacity: 0, transform: 'translate(-50%, 10px)' }, { opacity: 1, transform: 'translate(-50%, 0)' }], { duration: 420, easing: 'cubic-bezier(.25,1.1,.35,1)' });
  }
}
