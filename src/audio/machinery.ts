import type { CrawlerState } from '../sim/crawlerSim.ts';
import type { driveMix } from './driveMix.ts';

const loops = ['idle', 'drive', 'chain', 'rock', 'ram'] as const;
type Loop = typeof loops[number];
type Hit = 'latch' | 'brake';
type Voice = { gain: AudioParam; rate: AudioParam };

// The five loop points are crossfaded in the PCM assets. Keep the voices
// running between changes of speed so throttle taps never restart a loop.
export class Machinery {
  private voices: Partial<Record<Loop, Voice>> = {};
  private hits: Partial<Record<Hit, AudioBuffer>> = {};
  private previous?: CrawlerState;
  private braking = false;
  private impact = 0;
  private nextLatch = 0;
  private nextBrake = 0;
  private disposed = false;
  private readonly abort = new AbortController();
  private readonly sources = new Set<AudioScheduledSourceNode>();
  private readonly nodes = new Set<AudioNode>();

  private readonly ctx: AudioContext;
  private readonly bus: GainNode;

  constructor(ctx: AudioContext, bus: GainNode) {
    this.ctx = ctx;
    this.bus = bus;
    for (const name of [...loops, 'brake', 'latch'] as const) {
      void this.load(name).catch(() => {
        if (!this.disposed) console.warn('Using synthetic audio without', name);
      });
    }
  }

  private async load(name: Loop | Hit): Promise<void> {
    if (this.disposed) return;
    const response = await fetch(`./audio/${name}.wav`, { signal: this.abort.signal });
    if (this.disposed) return;
    if (!response.ok) throw new Error(response.statusText);
    const buffer = await this.ctx.decodeAudioData(await response.arrayBuffer());
    if (this.disposed) return;
    if (name === 'brake' || name === 'latch') {
      this.hits[name] = buffer;
      return;
    }
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const level = this.ctx.createGain();
    level.gain.value = 0;
    const pan = this.ctx.createStereoPanner();
    pan.pan.value = name === 'chain' ? -.32 : name === 'rock' ? .32 : 0;
    source.connect(level).connect(pan).connect(this.bus);
    this.sources.add(source);
    this.nodes.add(source);
    this.nodes.add(level);
    this.nodes.add(pan);
    this.voices[name] = { gain: level.gain, rate: source.playbackRate };
    source.start();
  }

  private loop(name: Loop, level: number, rate: number): void {
    const voice = this.voices[name];
    if (!voice) return;
    const now = this.ctx.currentTime;
    voice.gain.setTargetAtTime(level, now, name === 'ram' ? .04 : .08);
    voice.rate.setTargetAtTime(rate, now, .09);
  }

  private hit(name: Hit, level: number, rate: number): void {
    if (this.disposed) return;
    const sample = this.hits[name];
    if (!sample) return;
    const source = this.ctx.createBufferSource();
    source.buffer = sample;
    source.playbackRate.value = rate;
    const gain = this.ctx.createGain();
    gain.gain.value = level;
    source.connect(gain).connect(this.bus);
    this.sources.add(source);
    this.nodes.add(source);
    this.nodes.add(gain);
    source.onended = () => {
      this.sources.delete(source);
      this.nodes.delete(source);
      this.nodes.delete(gain);
      try { source.disconnect(); } catch { /* ignore */ }
      try { gain.disconnect(); } catch { /* ignore */ }
    };
    source.start();
  }

  reset(): void {
    this.previous = undefined;
    this.nextLatch = 0;
    this.nextBrake = 0;
  }

  update(state: CrawlerState, mix: ReturnType<typeof driveMix>): void {
    if (this.disposed) return;
    const { pace, load, tracks, gravel, pump, impact } = mix;
    this.loop('idle', .73 - .43 * pace, .87 + .22 * load + .18 * pace);
    this.loop('drive', .74 * load + .23 * pace, .66 + .38 * pace + .24 * load);
    this.loop('chain', tracks * (.6 + .34 * pace), .48 + 1.15 * pace);
    this.loop('rock', gravel * (.55 + .3 * pace), .69 + .68 * pace);
    this.loop('ram', .62 * pump, .75 + .34 * pump);

    // A new world or unmute must not replay a held brake or old landing.
    const now = this.ctx.currentTime;
    if (state !== this.previous) {
      this.reset();
    } else {
      if (now >= this.nextLatch && impact > .13 && impact > this.impact + .04) {
        this.hit('latch', .55 + .45 * impact, .95 - .25 * impact);
        this.nextLatch = now + .22;
      }
      if (now >= this.nextBrake && state.braking && !this.braking && pace > .16) {
        this.hit('brake', .5 + .28 * pace, .52);
        this.nextBrake = now + .28;
      }
    }
    this.previous = state;
    this.braking = state.braking;
    this.impact = impact;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.abort.abort();
    for (const source of this.sources) {
      try { source.stop(); } catch { /* Source may already have ended. */ }
    }
    this.sources.clear();
    for (const node of this.nodes) {
      try { node.disconnect(); } catch { /* Node may already be disconnected. */ }
    }
    this.nodes.clear();
    this.voices = {};
    this.hits = {};
    this.reset();
  }
}
