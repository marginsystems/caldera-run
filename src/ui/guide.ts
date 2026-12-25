import { REMIX } from '../remix.config.ts';
import { Quaternion, Vector3, type PerspectiveCamera } from 'three';
import type { CrawlerState } from '../sim/crawlerSim.ts';
import { terrainMeshHeightAt } from '../sim/worldLayout.ts';
import { survey } from '../sim/coreLab.ts';
import { nextRock, STOP_SHORT, wayTo, type RockGoal } from '../sim/nextRock.ts';
import { inRack, RACK, rackText } from '../sim/rack.ts';

type Step = 'drive' | 'scan' | 'closer' | 'back' | 'drill' | 'tipped' | 'stuck' | 'lift' | 'crawl';
const SIDE = 54;          // px the marker keeps from the sides, room for its label
const ABOVE = 34;         // px the label needs above the diamond

type Tip = { key: string; touch: string; text: string };

const TIPS: Record<Step, Tip> = {
  drive: { key: 'W A S D', touch: 'Left thumb', text: REMIX.texts.driveTip },
  scan: { key: 'I', touch: 'Scan', text: REMIX.texts.scanTip },
  closer: { key: 'W', touch: 'Left thumb', text: 'Aim at the rock and roll closer' },
  drill: { key: 'O', touch: 'Drill core', text: REMIX.texts.drillTip },
  back: { key: 'S', touch: 'Left thumb', text: 'Back up a little' },
  tipped: { key: 'R', touch: 'Recover', text: 'Tipped over. Get back on your wheels' },
  lift: { key: 'Y', touch: 'Lift', text: 'Raise the lab over the rock' },
  crawl: { key: 'W / S', touch: 'Left thumb', text: 'Crawl forward or back' },
  stuck: { key: 'R', touch: 'Recover', text: 'Stuck? Get back on the road' },
};
const DONE_SECONDS = 8;
const TIPPED_SECONDS = 1.2; // lying down this long is a rollover, not a bounce
const STUCK_SECONDS = 3;  // driving this long without moving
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
  private scored = false;
  private done = 0;
  private down = 0;         // seconds spent lying on a side or the roof
  private still = 0;        // seconds of driving without moving
  private shown = '';

  constructor(private readonly used: Set<number>, private readonly points: () => number) { this.cores = used.size; this.learning = used.size === 0; }

  update(s: CrawlerState, camera: PerspectiveCamera, dt: number, lab: { on: boolean; busy: boolean; ready: boolean; far: boolean }, show: boolean, touch: boolean, push: boolean): void {
    this.choose(s, dt);
    const d = this.goal ? Math.hypot(this.goal.point.x - s.x, this.goal.point.z - s.z) : Infinity;
    if ((this.look -= dt) <= 0) {
      this.look = .2;
      this.reach = d < CLOSE && !!survey(new Vector3(s.x, s.y, s.z), new Quaternion(s.qx, s.qy, s.qz, s.qw), this.used)?.reachable;
    }
    const speed = Math.hypot(s.vx, s.vz);
    if (show) {
      this.down = 1 - 2 * (s.qx * s.qx + s.qz * s.qz) < .6 ? this.down + dt : 0;
      // Letting go clears a short push, but not the advice once it is up.
      this.still = speed > 1 || !push && this.still < STUCK_SECONDS ? 0 : push && speed < .6 ? this.still + dt : this.still;
    }
    const tipped = this.down > TIPPED_SECONDS;
    this.point(s, camera, d, dt, show && !lab.on && !this.stranded);
    if (this.scored) { this.scored = false; this.learning = false; this.done = DONE_SECONDS; }
    if (show && this.done > 0) this.done -= dt;
    // Give an upright wheel-driven crawler a chance to get free without teleporting.
    const canLift = !lab.on && !s.trackDrive && this.still < 9 && Math.abs(s.roll) < .35
      && s.units.some(u => u.spec.kind === 'wheel' && u.grounded);
    const recovery: Step = tipped ? 'tipped' : !canLift ? 'stuck' : s.wheelLift > 0 ? 'crawl' : 'lift';
    const step: Step | null = this.stranded ? recovery
      : lab.on ? (lab.ready ? (this.learning ? 'drill' : null) : lab.far ? 'closer' : this.reach || d > 40 ? null : d > STOP_SHORT ? 'closer' : 'back')
      : !this.learning ? null : this.reach ? 'scan' : d < STOP_SHORT - 1 ? 'back' : this.goal ? 'drive' : null;
    const rack = `${inRack(this.cores)} of ${RACK}`;
    this.say(!show || lab.busy ? null : step ? TIPS[step] : this.done > 0 ? { key: rack, touch: rack, text: rackText(this.cores, this.points()) } : null, touch);
  }

  /** Tipped over or going nowhere: Recover is the way out. */
  get stranded(): boolean { return this.down > TIPPED_SECONDS || this.still > STUCK_SECONDS; }

  /** The crawler was just set back on its wheels. */
  recovered(): void { this.down = this.still = 0; }

  private choose(s: CrawlerState, dt: number): void {
    if (this.cores !== this.used.size) { this.cores = this.used.size; this.scored = true; this.goal = null; this.wait = 0; }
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
  private point(s: CrawlerState, camera: PerspectiveCamera, d: number, dt: number, show: boolean): void {
    const on = show && !!this.goal;
    this.mark.classList.toggle('on', on);
    if (!on) { this.pin.live = false; return; }
    const way = wayTo(s, this.goal!.point);
    this.at.set(way.x, way === this.goal!.point ? this.goal!.point.y + .7 : terrainMeshHeightAt(way.x, way.z) + 2.4, way.z);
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
    const text = this.reach ? 'Stop here' : d < STOP_SHORT - 1 ? 'Back up a little' : d < CLOSE && s.forwardSpeed > 4 ? 'Slow down' : `${Math.max(1, Math.round(d - STOP_SHORT))} m`;
    if (this.far.textContent !== text) this.far.textContent = text;
  }

  private say(tip: Tip | null, touch: boolean): void {
    this.tip.classList.toggle('on', !!tip);
    if (!tip) return;
    const key = touch ? tip.touch : tip.key, next = key + tip.text;
    if (next === this.shown) return;
    this.shown = next;
    this.tipKey.textContent = key;
    this.tipText.textContent = tip.text;
    // Restart the entrance so one tip never turns into the next in a single frame.
    this.tip.animate([{ opacity: 0, transform: 'translate(-50%, 10px)' }, { opacity: 1, transform: 'translate(-50%, 0)' }], { duration: 420, easing: 'cubic-bezier(.25,1.1,.35,1)' });
  }
}
