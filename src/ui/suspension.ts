import { wheelLiftLimit, type ControlInput, type CrawlerState } from '../sim/crawlerSim.ts';

function write(el: HTMLElement, text: string) {
  if (el.textContent !== text) el.textContent = text;
}

// The handle is the driver's setting. The fill follows the rate-limited actuator.
function trimRow(name: string, set: (value: number) => void) {
  const range = document.getElementById(name + '-trim') as HTMLInputElement;
  const pct = document.getElementById(name + '-pct')!;
  const count = document.getElementById(name + '-contact')!;
  range.oninput = () => set(range.valueAsNumber / 100);
  range.addEventListener('pointerup', () => range.blur());
  return (actual: number, target: number, grounded: number, locked: boolean) => {
    if (range.disabled !== locked) range.disabled = locked;
    const value = Math.round(target * 100);
    if (range.valueAsNumber !== value) range.valueAsNumber = value;
    const fill = Math.round(actual * 100) + '%';
    if (pct.textContent !== fill) {
      pct.textContent = fill;
      range.style.setProperty('--fill', fill);
    }
    write(count, grounded + '/4');
    count.classList.toggle('clear', !grounded);
  };
}

export function suspensionPanel(setWheels: (n: number) => void, setTracks: (n: number) => void) {
  const wheels = trimRow('wheel', setWheels);
  const tracks = trimRow('track', setTracks);
  const drive = document.getElementById('drive-name')!;
  const lift = document.getElementById('lift-action')!;
  const status = document.getElementById('rig-state')!;
  const cycle = document.getElementById('track-lift')!;
  const auto = document.getElementById('track-auto')!;
  const toggle = document.getElementById('wheel-lift')!;
  return (s: CrawlerState, input: ControlInput, busy: boolean) => {
    const request = input.wheelLift ?? 0;
    const speed = Math.hypot(s.vx, s.vz);
    let tyres = 0, belts = 0;
    for (const unit of s.units) {
      if (!unit.grounded) continue;
      if (unit.spec.kind === 'wheel') tyres++;
      else belts++;
    }
    wheels(s.wheelLift, request, tyres, busy);
    tracks(s.trackTravel, input.manualTravel ?? s.trackTravel, belts, busy);
    const mode = input.sharedDrive ? 'ALL' : input.tracksDown ? 'ATD' : 'AWD';
    if (drive.textContent !== mode) {
      write(drive, mode);
      cycle.setAttribute('aria-label', 'Cycle drive · ' + mode);
    }
    write(lift, request > 0 ? 'Lower' : 'Lift');
    if (toggle.ariaPressed !== String(request > 0)) toggle.ariaPressed = String(request > 0);
    if (auto.ariaPressed !== String(input.manualTravel === undefined)) auto.ariaPressed = String(input.manualTravel === undefined);
    const limited = (input.manualTravel ?? 0) > .45 && speed >= 3;
    const message = busy ? 'Drill hold'
      : input.sampleBrake ? 'Scan hold'
      : input.kneel ? 'Kneeling'
      : request && input.boost ? 'Boost · lowering'
      : limited || (request && wheelLiftLimit(speed) < 1) ? 'Slow to extend'
      : mode === 'ATD' && !belts ? 'No grip · try ALL'
      : s.wheelLift > 0 && !request ? 'Lowering'
      : request ? 'Crawl · 6 km/h'
      : mode === 'ALL' ? 'Power · 50/50' : 'Extension';
    write(status, message);
  };
}
