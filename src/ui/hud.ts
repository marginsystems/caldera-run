import { finishResult } from './medals.ts';
import { CAMERA_MODE_LABELS, type CameraMode } from '../camera/cinematicCamera.ts';
import type { GiDebugMode, GiStats } from '../gi/bounceGI.ts';
import type { CrawlerState } from '../sim/crawlerSim.ts';
import { wrapAngle } from '../sim/math.ts';
import { CHECKPOINTS, RIM_GATES, PACE_SECONDS } from '../sim/worldLayout.ts';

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
  onRunAgain: () => void;
}

function formatRunTime(sec: number): string {
  const mins = Math.floor(sec / 60);
  const rem = sec - mins * 60;
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(1).padStart(4, '0')}`;
}

export class HudController {
  private readonly hudRoot = document.getElementById('hud')!;
  private readonly trackMode = document.getElementById('track-mode')!;
  private readonly speedNum = document.getElementById('speed-num')!;
  private readonly gearBadge = document.getElementById('gear-badge')!;
  private readonly wpArrow = document.getElementById('wp-arrow')!;
  private readonly wpLabel = document.getElementById('wp-label')!;
  private readonly wpDist = document.getElementById('wp-dist')!;
  private readonly wpSegments = document.getElementById('wp-segments')!;
  private readonly courseBanner = document.getElementById('course-banner')!;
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
  private readonly helpModal = document.getElementById('help-modal')!;
  private readonly bootOverlay = document.getElementById('boot-overlay')!;
  private readonly runTimerEl = document.getElementById('run-timer')!;
  private readonly runBestEl = document.getElementById('run-best')!;
  private readonly splitToastEl = document.getElementById('split-toast')!;
  private readonly boostFillEl = document.getElementById('boost-fill')!;
  private readonly finishModal = document.getElementById('finish-modal')!;
  private readonly finishTimeEl = document.getElementById('finish-time')!;
  private readonly finishBadgeEl = document.getElementById('finish-badge')!;
  private readonly finishTopSpeedEl = document.getElementById('finish-topspeed')!;
  private readonly finishAirTimeEl = document.getElementById('finish-airtime')!;
  private readonly finishBestEl = document.getElementById('finish-best')!;
  private toastTimer: number | null = null;

  private readonly segEls: HTMLDivElement[] = [];
  private readonly fillEls: HTMLDivElement[] = [];
  private cinemaMode = false;
  // Dirty-check caches avoid redundant DOM layout/recalc-style overhead at 120 Hz!
  private lastKmhText = '';
  private lastGear = '';
  private lastTimerText = '';
  private lastBoostPct = -1;
  private lastBoosting = false;
  private lastWpLabel = '';
  private lastWpDist = '';
  private lastArrowDeg = 9999;
  private lastCpIdx = -1;
  private readonly lastBarPct = new Int32Array(8).fill(-1);
  private readonly lastBarCol: string[] = Array.from({ length: 8 }, () => '');

  constructor(cb: HudCallbacks) {
    // Build 6 checkpoint progress segments
    for (let i = 0; i < CHECKPOINTS.length; i++) {
      const seg = document.createElement('div');
      seg.className = 'wp-seg';
      this.wpSegments.appendChild(seg);
      this.segEls.push(seg);
    }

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
    document.getElementById('btn-help')!.addEventListener('click', () => this.toggleHelp());
    document.getElementById('help-close')!.addEventListener('click', () => this.helpModal.classList.add('hidden'));
    document.getElementById('btn-fs')!.addEventListener('click', () => {
      if (!document.fullscreenElement) void document.documentElement.requestFullscreen?.();
      else void document.exitFullscreen?.();
    });
    document.getElementById('btn-run-again')!.addEventListener('click', () => {
      this.hideFinish();
      cb.onRunAgain();
    });
    document.getElementById('btn-keep-roaming')!.addEventListener('click', () => this.hideFinish());
  }

  setBestTime(bestSec: number | null): void {
    this.runBestEl.textContent = bestSec !== null ? `PB ${formatRunTime(bestSec)}` : '';
  }

  showSplitToast(label: string): void {
    this.splitToastEl.textContent = label;
    this.splitToastEl.classList.add('show');
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.splitToastEl.classList.remove('show');
      this.toastTimer = null;
    }, 2300);
  }

  showFinish(elapsed: number, bestSec: number | null, isNewPb: boolean, topSpeedKmh: number, peakAirTime: number, eligible: boolean, rim: boolean): void {
    const { medal, goal } = finishResult(elapsed, eligible);
    const ms = Math.round(elapsed * 1000);
    this.finishTimeEl.textContent = `${String(Math.floor(ms / 60000)).padStart(2, '0')}:${((ms % 60000) / 1000).toFixed(3).padStart(6, '0')}`;
    this.finishBadgeEl.dataset.medal = medal;
    this.finishBadgeEl.textContent = [medal.toUpperCase(), isNewPb ? 'NEW PERSONAL BEST!' : 'COURSE COMPLETE'].filter(Boolean).join(' · ');
    document.getElementById('finish-goal')!.textContent = goal;
    document.querySelector('.finish-kicker')!.textContent = rim ? 'RIM PASS REACHED // CR-07' : 'SPIRE OUTPOST REACHED // CR-07';
    if (rim && eligible) {
      const margin = elapsed - PACE_SECONDS;
      this.finishBadgeEl.textContent = (margin <= 0 ? 'PACE BEATEN' : 'PACE AHEAD') +
        ' · ' + Math.abs(margin).toFixed(2) + ' S' + (isNewPb ? ' · NEW BEST' : '');
      document.getElementById('finish-goal')!.textContent = 'RIM RALLY  /  PACE ' + PACE_SECONDS + ' S';
    }
    this.finishTopSpeedEl.textContent = `${Math.round(topSpeedKmh)} KM/H`;
    this.finishAirTimeEl.textContent = `${peakAirTime.toFixed(1)} S`;
    this.finishBestEl.textContent = bestSec !== null ? formatRunTime(bestSec) : '—';
    this.finishModal.classList.remove('hidden');
  }

  hideFinish(): void {
    this.finishModal.classList.add('hidden');
  }

  hideBoot(): void {
    this.bootOverlay.classList.add('done');
  }

  toggleHelp(): void {
    this.helpModal.classList.toggle('hidden');
  }

  setCinemaMode(on: boolean): void {
    this.cinemaMode = on;
    this.hudRoot.classList.toggle('cinema-hidden', on);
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
  }

  update(state: CrawlerState): void {
    const hideTracks = state.trackAssist <= 0;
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
    if (state.boosting !== this.lastBoosting) {
      this.lastBoosting = state.boosting;
      this.boostFillEl.classList.toggle('active', state.boosting);
    }
    const timerText = formatRunTime(state.courseElapsed);
    if (timerText !== this.lastTimerText) {
      this.lastTimerText = timerText;
      this.runTimerEl.textContent = timerText;
    }

    // Active waypoint compass & distance
    if (state.courseComplete) {
      const end = '6 / 6 · ' + state.gates[5].name;
      if (this.lastWpLabel !== end) {
        this.lastWpLabel = end;
        this.wpLabel.textContent = this.lastWpLabel;
        this.wpArrow.style.transform = 'rotate(0deg)';
        this.courseBanner.classList.add('show');
      }
      const distText = `${state.courseElapsed.toFixed(1)} S`;
      if (distText !== this.lastWpDist) {
        this.lastWpDist = distText;
        this.wpDist.textContent = distText;
      }
    } else {
      const cp = state.gates[state.checkpointIndex]!;
      const pace = state.gates === RIM_GATES ? ' · PACE ' + Math.max(0, PACE_SECONDS - state.courseElapsed).toFixed(1) + ' S' : '';
      const distText = Math.round(Math.hypot(cp.x - state.x, cp.z - state.z)) + ' M' + pace;
      const worldBearing = Math.atan2(cp.x - state.x, cp.z - state.z);
      const rel = wrapAngle(worldBearing - state.yaw);
      const deg = Math.round((-rel * 180) / Math.PI);
      if (cp.name !== this.lastWpLabel) {
        this.lastWpLabel = cp.name;
        this.wpLabel.textContent = cp.name;
        this.courseBanner.classList.remove('show');
      }
      if (distText !== this.lastWpDist) {
        this.lastWpDist = distText;
        this.wpDist.textContent = distText;
      }
      if (deg !== this.lastArrowDeg) {
        this.lastArrowDeg = deg;
        this.wpArrow.style.transform = `rotate(${deg}deg)`;
      }
    }

    if (state.checkpointIndex !== this.lastCpIdx) {
      this.lastCpIdx = state.checkpointIndex;
      for (let i = 0; i < this.segEls.length; i++) {
        const seg = this.segEls[i]!;
        seg.classList.toggle('done', i < state.checkpointIndex);
        seg.classList.toggle('active', i === state.checkpointIndex);
      }
    }
  }
}
