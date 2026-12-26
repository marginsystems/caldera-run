import { CAMERA_MODE_LABELS, type CameraMode } from '../camera/cinematicCamera.ts';
import { REMIX } from '../remix.config.ts';
import { sector } from '../sim/archive.ts';
import './touch.css';
import type { GiDebugMode, GiStats } from '../gi/bounceGI.ts';
import { BOOST_READY, type CrawlerState } from '../sim/crawlerSim.ts';

const GI_VIEW_LABELS: Record<GiDebugMode, string> = {
  0: 'Beauty',
  1: 'GI Bounce Only',
  2: 'Direct Only',
  3: 'SH Probes',
};

export interface HudCallbacks {
  onToggleGi: () => void;
  onCycleSun: () => void;
  onToggleMute: () => void;
  onTogglePause: () => void;
  onCycleCamera: () => void;
  onToggleGuided: () => void;
  onToggleSlowmo: () => void;
  onTravel: (index: number) => void;
  onHelpChange: (open: boolean) => void;
}

export class HudController {
  private readonly hudRoot = document.getElementById('hud')!;
  private readonly trackMode = document.getElementById('track-mode')!;
  private readonly speedNum = document.getElementById('speed-num')!;
  private readonly gearBadge = document.getElementById('gear-badge')!;
  private readonly travelBars = document.getElementById('travel-bars')!;
  private readonly giDot = document.getElementById('gi-dot')!;
  private readonly giLabel = document.getElementById('gi-label')!;
  private readonly giStats = document.getElementById('gi-stats')!;
  private readonly sunLabel = document.getElementById('sun-label')!;
  private readonly muteLabel = document.getElementById('mute-label')!;
  private readonly pauseLabel = document.getElementById('pause-label')!;
  private readonly camLabel = document.getElementById('cam-label')!;
  private readonly hintGuided = document.getElementById('hint-guided')!;
  private readonly hintSlowmo = document.getElementById('hint-slowmo')!;
  private readonly hintGiView = document.getElementById('hint-giview')!;
  private readonly rigButton = document.getElementById('btn-rig')!;
  private readonly helpModal = document.getElementById('help-modal')!;
  private readonly helpButton = document.getElementById('btn-help')!;
  private readonly guidedButton = document.querySelector<HTMLButtonElement>('#touch-guided')!;
  private readonly slowButton = document.querySelector<HTMLButtonElement>('#touch-slow')!;
  private readonly takeButton = document.querySelector<HTMLButtonElement>('#help-take')!;
  private readonly destinations: HTMLButtonElement[] = [];
  private readonly onHelpChange: HudCallbacks['onHelpChange'];
  private readonly bootOverlay = document.getElementById('boot-overlay')!;
  private readonly boostFillEl = document.getElementById('boost-fill')!;
  private readonly fillEls: HTMLDivElement[] = [];
  private cinemaMode = false;
  // Dirty-check caches avoid redundant DOM layout/recalc-style overhead at 120 Hz!
  private lastKmhText = '';
  private lastGear = '';
  private lastBoostPct = -1;
  private lastBoosting = false;
  private readonly lastBarPct = new Int32Array(8).fill(-1);
  private readonly lastBarCol: string[] = Array.from({ length: 8 }, () => '');

  constructor(cb: HudCallbacks) {
    this.onHelpChange = cb.onHelpChange;
    // Build 8 live suspension travel vertical bar indicators
    for (let i = 0; i < 8; i++) {
      const slot = document.createElement('div');
      slot.className = 't-slot';
      const fill = document.createElement('div');
      fill.className = 't-fill';
      slot.appendChild(fill);
      this.travelBars.appendChild(slot);
      this.fillEls.push(fill);
    }

    document.getElementById('btn-gi')!.addEventListener('click', cb.onToggleGi);
    document.getElementById('btn-sun')!.addEventListener('click', cb.onCycleSun);
    document.getElementById('btn-mute')!.addEventListener('click', cb.onToggleMute);
    document.getElementById('btn-pause')!.addEventListener('click', cb.onTogglePause);
    document.getElementById('btn-cam')!.addEventListener('click', cb.onCycleCamera);
    this.rigButton.addEventListener('click', () => { this.toggleRig(); this.rigButton.blur(); });
    this.helpButton.addEventListener('click', () => this.toggleHelp());
    document.getElementById('help-close')!.addEventListener('click', () => this.toggleHelp(false));
    this.helpModal.addEventListener('click', e => { if (e.target === this.helpModal) this.toggleHelp(false); });
    document.getElementById('touch-resume')!.addEventListener('click', cb.onTogglePause);
    const leaveGuide = (activate: () => void) => () => {
      this.toggleHelp(false);
      activate();
    };
    this.guidedButton.onclick = leaveGuide(cb.onToggleGuided);
    this.slowButton.onclick = leaveGuide(cb.onToggleSlowmo);
    const routes = document.getElementById('touch-landmarks')!;
    REMIX.world.landmarks.forEach((z, i) => {
      const button = document.createElement('button');
      button.textContent = sector(z);
      button.onclick = leaveGuide(() => cb.onTravel(i));
      routes.append(button);
      this.destinations.push(button);
    });
    const fullscreen = document.getElementById('btn-fs')!;
    fullscreen.hidden = !document.fullscreenEnabled;
    fullscreen.addEventListener('click', async () => {
      try {
        if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
        else await document.exitFullscreen();
      } catch {
        // Embedded browsers can deny fullscreen even after advertising support.
        fullscreen.hidden = !document.fullscreenElement;
      }
    });
  }

  hideBoot(): void {
    this.bootOverlay.classList.add('done');
    // One frame late: a click made on the credit while the first frame compiled arrives only now, and must open the link instead of firing.
    requestAnimationFrame(() => { this.bootOverlay.inert = true; });
  }

  get helpOpen() { return !this.helpModal.classList.contains('hidden'); }

  toggleHelp(on = !this.helpOpen): void {
    if (on === this.helpOpen) return;
    if (on) {
      // Capture the manual pause before the guide applies its own temporary pause.
      const paused = this.hudRoot.classList.contains('paused');
      for (const button of this.destinations) button.disabled = paused || this.takeButton.disabled;
      const note = document.getElementById('travel-note')!;
      note.hidden = !paused && !this.takeButton.disabled;
      note.textContent = this.takeButton.disabled ? 'Finish drilling before changing sites.' : 'Resume your drive before changing sites.';
      this.helpModal.querySelector('.help-card')!.scrollTop = 0;
    }
    this.helpModal.classList.toggle('hidden', !on);
    this.helpButton.setAttribute('aria-expanded', String(on));
    this.hudRoot.inert = on || this.cinemaMode;
    this.helpModal.inert = !on;
    if (on) document.getElementById('help-close')!.focus({ preventScroll: true });
    else this.helpButton.focus({ preventScroll: true });
    this.onHelpChange(on);
  }

  /** The full instrument panel: drive modes, wheel lift, arms, lighting and readouts. */
  toggleRig(on = !this.hudRoot.classList.contains('rig')): void {
    this.hudRoot.classList.toggle('rig', on);
    this.rigButton.setAttribute('aria-pressed', String(on));
  }

  get inCinema(): boolean { return this.cinemaMode; }

  setCinemaMode(on: boolean): void {
    this.cinemaMode = on;
    this.hudRoot.classList.toggle('cinema-hidden', on);
    this.hudRoot.inert = on || this.helpOpen;
  }

  toggleCinemaMode(): boolean {
    this.setCinemaMode(!this.cinemaMode);
    return this.cinemaMode;
  }

  setBounceState(enabled: boolean, sunPresetLabel: string): void {
    this.giDot.classList.toggle('on', enabled);
    this.giLabel.textContent = enabled ? 'BOUNCE ON' : 'BOUNCE OFF';
    this.sunLabel.textContent = sunPresetLabel;
    this.hintGiView.parentElement?.style.setProperty('display', 'none');
  }

  setGiState(enabled: boolean, mode: GiDebugMode, stats: GiStats, sunPresetLabel: string): void {
    this.giDot.classList.toggle('on', enabled);
    this.giLabel.textContent = enabled ? 'GI ON' : 'GI OFF';
    this.sunLabel.textContent = sunPresetLabel;
    this.hintGiView.textContent = GI_VIEW_LABELS[mode];
    const modeTag = mode === 0 ? (enabled ? 'CYCLES 6B + L1-SH 3B' : 'GI DISABLED (A/B)') : GI_VIEW_LABELS[mode].toUpperCase();
    this.giStats.textContent = `${modeTag} · ${stats.activeProbes} PROBES (${stats.bakeMs} MS)`;
  }

  setFlags(guided: boolean, slowmo: boolean, muted: boolean, paused: boolean, camMode: CameraMode): void {
    this.hintGuided.parentElement?.classList.toggle('active', guided);
    this.hintSlowmo.parentElement?.classList.toggle('active', slowmo);
    this.muteLabel.textContent = muted ? 'MUTED' : 'AUDIO';
    this.pauseLabel.textContent = paused ? '▶' : 'II';
    this.camLabel.textContent = CAMERA_MODE_LABELS[camMode];
    this.hudRoot.classList.toggle('paused', paused);
    this.hudRoot.classList.toggle('muted', muted);
    this.hudRoot.classList.toggle('cab', camMode === 'cab');
    this.muteLabel.parentElement!.setAttribute('aria-label', muted ? 'Turn sound on' : 'Mute sound');
    this.pauseLabel.parentElement!.setAttribute('aria-label', paused ? 'Resume game' : 'Pause game');
    this.camLabel.parentElement!.setAttribute('aria-label', 'Change camera · ' + this.camLabel.textContent);
    this.guidedButton.setAttribute('aria-pressed', String(guided));
    this.slowButton.setAttribute('aria-pressed', String(slowmo));
    document.getElementById('cruise-flag')!.hidden = !guided;
    document.getElementById('slow-flag')!.hidden = !slowmo;
  }

  update(state: CrawlerState, stranded = false, drilling = false): void {
    if (this.takeButton.disabled !== drilling) {
      this.takeButton.disabled = this.guidedButton.disabled = drilling;
      this.hudRoot.classList.toggle('drilling', drilling);
    }
    const [left,right]=state.rapierRig.jacks;
    const roll=Math.round(state.roll*180/Math.PI);
    const recovery=Math.abs(roll)>45 || left.deployed || right.deployed || left.load>0 || right.load>0;
    // Tipped over or stuck: bring up Recover and the arms without being asked.
    this.hudRoot.classList.toggle('tipped', recovery || stranded);
    const hideTracks = state.trackAssist <= 0 && !recovery;
    // The buttons beside it name the arms on a phone, and there is no E to hold.
    const touch=document.body.classList.contains('touch');
    const status=recovery ? 'ROLL '+roll+'°'+(touch?'':' · Z LEFT '+left.status+' · X RIGHT '+right.status)
      : touch ? 'TRACK DRIVE' : 'TRACK DRIVE · HOLD E FOR LIFT';
    if(this.trackMode.textContent!==status)this.trackMode.textContent=status;
    if (this.trackMode.hidden !== hideTracks) this.trackMode.hidden = hideTracks;
    if (this.cinemaMode) return;
    const kmhText = String(Math.round(Math.abs(state.forwardSpeed) * 3.6)).padStart(2, '0');
    if (kmhText !== this.lastKmhText) {
      this.lastKmhText = kmhText;
      this.speedNum.textContent = kmhText;
    }
    if (state.gear !== this.lastGear) {
      this.lastGear = state.gear;
      this.gearBadge.textContent = state.gear;
    }

    // Live 8-bar suspension travel telemetry (only touch DOM style when height or state changes!)
    for (let i = 0; i < state.units.length; i++) {
      const u = state.units[i]!;
      const fill = this.fillEls[i]!;
      const pct = Math.round(12 + u.compression * 88);
      if (pct !== this.lastBarPct[i]) {
        this.lastBarPct[i] = pct;
        fill.style.height = `${pct}%`;
      }
      const col = !u.grounded ? '#45b7c2' : u.compression > 0.72 ? '#e84b26' : '#eceae3';
      if (col !== this.lastBarCol[i]) {
        this.lastBarCol[i] = col;
        fill.style.background = col;
      }
    }

    // Boost thermal bar & live stopwatch
    const boostPct = Math.round(state.boostFuel * 100);
    if (boostPct !== this.lastBoostPct) {
      this.lastBoostPct = boostPct;
      this.boostFillEl.style.width = `${boostPct}%`;
    }
    this.boostFillEl.classList.toggle('charging', !state.boosting && state.boostFuel < BOOST_READY);
    if (state.boosting !== this.lastBoosting) {
      this.lastBoosting = state.boosting;
      this.boostFillEl.classList.toggle('active', state.boosting);
    }
  }
}
