import type { CrawlerState } from '../sim/crawlerSim.ts';
import { clamp } from '../sim/math.ts';
import { driveMix } from './driveMix.ts';
import { Machinery } from './machinery.ts';

/**
 * Sampled machinery layered with a procedural Web Audio soundscape.
 * - Heavy low-RPM diesel/electric turbine hum + overdrive jet turbine spool on Shift boost
 * - Filtered volcanic gravel & Tidal Reef splash scaled by speed
 * - Pneumatic hydraulic piston hiss on rapid suspension travel
 * - Punchy seismic railgun thump (F) and crisp checkpoint telemetry chime
 * Starts muted cleanly so browser autoplay & automated tests stay silent!
 */
export class CrawlerAudio {
  muted = true;
  private paused = false;
  private machinery?: Machinery;
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private engineOsc: OscillatorNode | null = null;
  private subOsc: OscillatorNode | null = null;
  private turboOsc: OscillatorNode | null = null;
  private turboGain: GainNode | null = null;
  private gravelGain: GainNode | null = null;
  private gravelFilter: BiquadFilterNode | null = null;
  private hydroGain: GainNode | null = null;

  setPaused(paused: boolean): void {
    if (paused === this.paused) return;
    this.paused = paused;
    this.syncVolume();
  }

  private syncVolume(): void {
    this.machinery?.reset();
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted || this.paused ? 0 : .28, this.ctx.currentTime, .025);
    }
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (!this.muted) {
      this.ensureInit();
      if (this.ctx?.state === 'suspended') {
        void this.ctx.resume();
      }
    }
    this.syncVolume();
    return this.muted;
  }

  private ensureInit(): void {
    if (this.ctx) return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    this.ctx = ctx;

    const master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);
    this.master = master;
    this.machinery = new Machinery(ctx, master);

    // Deep industrial crawler engine hum
    const engFilter = ctx.createBiquadFilter();
    engFilter.type = 'lowpass';
    engFilter.frequency.value = 185;
    engFilter.connect(master);

    const engGain = ctx.createGain();
    engGain.gain.value = 0.28;
    engGain.connect(engFilter);

    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = 42;
    osc.connect(engGain);
    osc.start();
    this.engineOsc = osc;

    const sub = ctx.createOscillator();
    sub.type = 'triangle';
    sub.frequency.value = 21;
    sub.connect(engGain);
    sub.start();
    this.subOsc = sub;

    // Overdrive turbo turbine whine (Shift boost)
    const turboOsc = ctx.createOscillator();
    turboOsc.type = 'sawtooth';
    turboOsc.frequency.value = 120;
    const turboFilter = ctx.createBiquadFilter();
    turboFilter.type = 'bandpass';
    turboFilter.frequency.value = 380;
    turboFilter.Q.value = 2.4;
    const turboGain = ctx.createGain();
    turboGain.gain.value = 0;
    turboOsc.connect(turboFilter);
    turboFilter.connect(turboGain);
    turboGain.connect(master);
    turboOsc.start();
    this.turboOsc = turboOsc;
    this.turboGain = turboGain;

    // Filtered noise for basalt gravel crunch, water splash & hydraulic piston hiss
    const bufLen = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, bufLen, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < bufLen; i++) data[i] = Math.random() * 2 - 1;

    const gravelSrc = ctx.createBufferSource();
    gravelSrc.buffer = buf;
    gravelSrc.loop = true;
    const gFilter = ctx.createBiquadFilter();
    gFilter.type = 'bandpass';
    gFilter.frequency.value = 420;
    gFilter.Q.value = 1.4;
    const gGain = ctx.createGain();
    gGain.gain.value = 0;
    gravelSrc.connect(gFilter);
    gFilter.connect(gGain);
    gGain.connect(master);
    gravelSrc.start();
    this.gravelFilter = gFilter;
    this.gravelGain = gGain;

    const hydroSrc = ctx.createBufferSource();
    hydroSrc.buffer = buf;
    hydroSrc.loop = true;
    const hFilter = ctx.createBiquadFilter();
    hFilter.type = 'highpass';
    hFilter.frequency.value = 1800;
    const hGain = ctx.createGain();
    hGain.gain.value = 0;
    hydroSrc.connect(hFilter);
    hFilter.connect(hGain);
    hGain.connect(master);
    hydroSrc.start();
    this.hydroGain = hGain;
  }

  playRailgun(): void {
    if (this.muted || this.paused || !this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.28);
    g.gain.setValueAtTime(0.45, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.30);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.32);
  }

  playCheckpoint(isFinish = false): void {
    if (this.muted || this.paused || !this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    const notes = isFinish ? [523.25, 659.25, 783.99, 1046.5] : [587.33, 880.0];
    notes.forEach((hz, idx) => {
      if (!this.ctx || !this.master) return;
      const t0 = now + idx * 0.085;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(hz, t0);
      g.gain.setValueAtTime(0.18, t0);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.24);
      osc.connect(g);
      g.connect(this.master);
      osc.start(t0);
      osc.stop(t0 + 0.26);
    });
  }

  update(state: CrawlerState): void {
    if (
      this.muted || this.paused ||
      !this.ctx ||
      !this.engineOsc ||
      !this.subOsc ||
      !this.turboOsc ||
      !this.turboGain ||
      !this.gravelGain ||
      !this.gravelFilter ||
      !this.hydroGain
    ) {
      return;
    }
    const now = this.ctx.currentTime;
    const speedNorm = clamp(Math.abs(state.forwardSpeed) / 26, 0, 1.25);
    const mix = driveMix(state);
    this.machinery?.update(state, mix);
    const freq = 38 + 12 * mix.load + speedNorm * 48 + (state.boosting ? 22 : 0);
    this.engineOsc.frequency.setTargetAtTime(freq, now, 0.05);
    this.subOsc.frequency.setTargetAtTime(freq * 0.5, now, 0.05);

    this.turboOsc.frequency.setTargetAtTime(state.boosting ? 210 + speedNorm * 160 : 100, now, 0.08);
    this.turboGain.gain.setTargetAtTime(state.boosting ? 0.16 : 0, now, 0.06);

    const noise = (.035 + .08 * speedNorm) * mix.gravel + (.09 + .12 * speedNorm) * mix.splash;
    this.gravelFilter.frequency.setTargetAtTime(280 + speedNorm * 650 + mix.splash * 900, now, .06);
    this.gravelGain.gain.setTargetAtTime(noise, now, .06);
    this.hydroGain.gain.setTargetAtTime(.065 * mix.pump, now, .04);
  }
}
