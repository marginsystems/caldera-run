const REACH = 54;   // px of drag for full throttle or full lock
const DEAD = 0.16;  // share of the reach a resting thumb may drift

type Pedal = 'boost' | 'brake';

/**
 * Driving by thumb. The left thumb gets a stick wherever it lands (up drives, down reverses, sideways steers); the
 * right thumb has Boost, Brake and Fire. The canvas keeps the rest: drag to orbit, tap to aim and fire.
 */
export class DriveTouch {
  /** Fingers drive this visit: set from the start on phones, or by the first touch on a laptop with a touchscreen. */
  on = false;
  throttle = 0;
  steer = 0;
  readonly pedals: Record<Pedal, boolean> = { boost: false, brake: false };
  private id = -1;
  private x = 0;
  private y = 0;

  constructor(onDrive: () => void, fire: () => void) {
    const zone = document.getElementById('drive-zone')!, stick = document.getElementById('drive-stick')!;
    const knob = stick.firstElementChild as HTMLElement;
    const enable = () => { this.on = true; document.body.classList.add('touch'); };
    if (matchMedia('(hover: none) and (pointer: coarse)').matches) enable();
    window.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch' && !this.on) enable(); }, true);

    zone.addEventListener('pointerdown', (e) => {
      if (this.id >= 0) return;
      this.id = e.pointerId;
      this.x = e.clientX;
      this.y = e.clientY;
      zone.setPointerCapture(e.pointerId);
      stick.style.left = `${e.clientX}px`;
      stick.style.top = `${e.clientY}px`;
      stick.classList.add('on');
      onDrive();
    });
    zone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.id) return;
      const dx = e.clientX - this.x, dy = e.clientY - this.y, len = Math.hypot(dx, dy), k = Math.min(1, len / REACH);
      const axis = (v: number) => Math.abs(v) < DEAD ? 0 : (v - Math.sign(v) * DEAD) / (1 - DEAD);
      this.throttle = len ? axis(-dy / len * k) : 0;
      this.steer = len ? axis(dx / len * k) : 0;
      knob.style.transform = `translate(${dx / (len || 1) * k * REACH * .6}px, ${dy / (len || 1) * k * REACH * .6}px)`;
    });
    const lift = (e: PointerEvent) => {
      if (e.pointerId !== this.id) return;
      this.id = -1;
      this.throttle = this.steer = 0;
      stick.classList.remove('on');
      knob.style.transform = '';
    };
    zone.addEventListener('pointerup', lift);
    zone.addEventListener('pointercancel', lift);

    for (const pedal of ['boost', 'brake'] as const) {
      const el = document.getElementById(`drive-${pedal}`)!;
      const set = (down: boolean) => { this.pedals[pedal] = down; el.classList.toggle('down', down); };
      el.addEventListener('pointerdown', (e) => { el.setPointerCapture(e.pointerId); set(true); onDrive(); });
      el.addEventListener('pointerup', () => set(false));
      el.addEventListener('pointercancel', () => set(false));
      el.addEventListener('contextmenu', (e) => e.preventDefault());
    }
    document.getElementById('drive-fire')!.addEventListener('pointerdown', fire);
  }
}
