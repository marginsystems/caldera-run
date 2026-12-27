import { REMIX } from '../remix.config.ts';
import type { CrawlerState } from '../sim/crawlerSim.ts';
import { clamp } from '../sim/math.ts';
import { driveMix } from './driveMix.ts';
import { Machinery } from './machinery.ts';

/**
 * Sampled machinery layered with a procedural Web Audio soundscape.
 * - Heavy low-RPM diesel/electric turbine hum + overdrive jet turbine spool on Shift boost
 * - Filtered volcanic gravel & Tidal Reef splash scaled by speed
 * - Pneumatic hydraulic piston hiss on rapid suspension travel
 * - Punchy seismic railgun thump (F)
 * Starts muted cleanly so browser autoplay & automated tests stay silent!
 */
export class CrawlerAudio {
  muted = true;
  private paused = false;
  private disposed = false;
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
  private readonly sources = new Set<AudioScheduledSourceNode>();
  private readonly nodes = new Set<AudioNode>();

  setPaused(paused: boolean): void {
    if (this.disposed || paused === this.paused) return;
    this.paused = paused;
    this.syncVolume();
  }

  private syncVolume(): void {
    if (this.disposed) return;
    this.machinery?.reset();
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted || this.paused ? 0 : REMIX.sound.volume, this.ctx.currentTime, .025);
    }
  }

  toggleMute(): boolean {
    if (this.disposed) return this.muted;
    this.muted = !this.muted;
    if (!this.muted) {
      this.ensureInit();
      if (this.ctx?.state === 'suspended') {
        void Promise.resolve(this.ctx.resume()).catch(() => {});
      }
    }
    this.syncVolume();
    return this.muted;
  }

  private ensureInit(): void {
    if (this.disposed || this.ctx) return;
    const scope = (typeof window !== 'undefined' ? window : globalThis) as typeof globalThis & {
      webkitAudioContext?: typeof AudioContext;
    };
    const AudioCtx = scope.AudioContext || scope.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    this.ctx = ctx;

    const master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);
    this.master = master;
    this.nodes.add(master);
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

    for (const source of [osc, sub, turboOsc, gravelSrc, hydroSrc]) {
      this.sources.add(source);
    }
    for (const node of [
      engFilter, engGain, osc, sub,
      turboOsc, turboFilter, turboGain,
      gravelSrc, gFilter, gGain,
      hydroSrc, hFilter, hGain,
    ]) {
      this.nodes.add(node);
    }
  }

  playRailgun(): void {
    if (this.disposed || this.muted || this.paused || !this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(REMIX.sound.pulsePitch, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.28);
    g.gain.setValueAtTime(0.45, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.30);
    osc.connect(g);
    g.connect(this.master);
    this.sources.add(osc);
    this.nodes.add(osc);
    this.nodes.add(g);
    osc.onended = () => {
      this.sources.delete(osc);
      this.nodes.delete(osc);
      this.nodes.delete(g);
      try { osc.disconnect(); } catch { /* ignore */ }
      try { g.disconnect(); } catch { /* ignore */ }
    };
    osc.start(now);
    osc.stop(now + 0.32);
  }

  update(state: CrawlerState): void {
    if (
      this.disposed ||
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

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.paused = true;
    this.muted = true;
    this.machinery?.dispose();
    this.machinery = undefined;
    for (const source of this.sources) {
      try { source.stop(); } catch { /* Source may already have stopped. */ }
    }
    this.sources.clear();
    for (const node of this.nodes) {
      try { node.disconnect(); } catch { /* Node may already be disconnected. */ }
    }
    this.nodes.clear();
    this.engineOsc = null;
    this.subOsc = null;
    this.turboOsc = null;
    this.turboGain = null;
    this.gravelGain = null;
    this.gravelFilter = null;
    this.hydroGain = null;
    this.master = null;
    const ctx = this.ctx;
    this.ctx = null;
    if (ctx && ctx.state !== 'closed') {
      try {
        void Promise.resolve(ctx.close()).catch(() => {});
      } catch {
        // Ignore synchronous close failures during teardown.
      }
    }
  }
}
