type Pedal = 'boost' | 'brake';
const pedals = ['boost', 'brake'] as const;

// Separate axes preserve full throttle around a bend. The gentle centre leaves
// room for small corrections when lining up the drill.
function axis(value: number) {
  const dead = .17;
  if (Math.abs(value) <= dead) return 0;
  const travel = Math.min(1, (Math.abs(value) - dead) / (1 - dead));
  return Math.sign(value) * travel * (.58 + .42 * travel);
}

/** Lifting a pedal must never drop the stick, or vice versa. */
export class ThumbDrive {
  throttle = 0;
  steer = 0;
  readonly pedals: Record<Pedal, boolean> = { boost: false, brake: false };
  private readonly held = { boost: new Set<number>(), brake: new Set<number>() };
  grip: { id: number; x: number; y: number; reach: number } | null = null;

  start(id: number, x: number, y: number, ring: Pick<DOMRect, 'left' | 'top' | 'width'>): boolean {
    if (this.grip || !ring.width) return false;
    const radius = ring.width / 2;
    const cx = ring.left + radius, cy = ring.top + radius;
    const distance = Math.hypot(x - cx, y - cy);
    // Press an arrow to drive immediately. A thumb on the knob or elsewhere
    // in the drive zone gets a neutral stick with its origin under that thumb.
    const rim = distance > radius * .4 && distance <= radius;
    this.grip = { id, x: rim ? cx : x, y: rim ? cy : y, reach: radius * .74 };
    this.move(id, x, y);
    return true;
  }

  move(id: number, x: number, y: number): boolean {
    if (this.grip?.id !== id) return false;
    this.steer = axis((x - this.grip.x) / this.grip.reach);
    this.throttle = axis((this.grip.y - y) / this.grip.reach);
    return true;
  }

  press(id: number, pedal: Pedal) {
    this.held[pedal].add(id);
    this.pedals[pedal] = true;
  }

  lift(id: number) {
    if (this.grip?.id === id) {
      this.grip = null;
      this.throttle = this.steer = 0;
    }
    for (const pedal of pedals) {
      this.held[pedal].delete(id);
      this.pedals[pedal] = this.held[pedal].size > 0;
    }
  }

  clear() {
    this.grip = null;
    this.throttle = this.steer = 0;
    for (const pedal of pedals) {
      this.held[pedal].clear();
      this.pedals[pedal] = false;
    }
  }
}

export class DriveTouch extends ThumbDrive {
  on = false;
  readonly release: () => void;

  constructor(onDrive: () => void, fire: () => void) {
    super();
    const zone = document.getElementById('drive-zone')!;
    const stick = document.getElementById('drive-stick')!;
    const knob = stick.querySelector('i')!;
    const buttons = { boost: document.getElementById('drive-boost')!, brake: document.getElementById('drive-brake')! };
    const trigger = document.getElementById('drive-fire')!;

    const enable = () => {
      this.on = true;
      document.body.classList.add('touch');
      // Keep one set of lighting controls. They live inside Rig on small screens.
      document.querySelector('.hydraulics')!.append(document.getElementById('rig-lights')!);
    };
    if (matchMedia('(pointer: coarse)').matches || new URLSearchParams(location.search).get('phone') === '1') enable();
    window.addEventListener('pointerdown', e => { if (e.pointerType === 'touch' && !this.on) enable(); }, true);

    const showPosition = () => {
      if (!this.grip) {
        stick.classList.remove('on');
        stick.style.removeProperty('left');
        stick.style.removeProperty('top');
        knob.style.transform = '';
        return;
      }
      const radius = this.grip.reach * .8 / Math.max(1, Math.hypot(this.steer, this.throttle));
      knob.style.transform = `translate(${this.steer * radius}px, ${-this.throttle * radius}px)`;
    };
    const showPedals = () => {
      for (const pedal of pedals) buttons[pedal].classList.toggle('down', this.pedals[pedal]);
    };
    const lift = (e: PointerEvent) => {
      this.lift(e.pointerId);
      showPosition();
      showPedals();
    };
    for (const el of [zone, buttons.boost, buttons.brake]) {
      el.addEventListener('contextmenu', e => e.preventDefault());
      el.addEventListener('pointerup', lift);
      el.addEventListener('pointercancel', lift);
      el.addEventListener('lostpointercapture', lift);
    }
    zone.addEventListener('pointerdown', e => {
      if (e.button !== 0 || !this.start(e.pointerId, e.clientX, e.clientY, stick.getBoundingClientRect())) return;
      zone.setPointerCapture(e.pointerId);
      stick.style.left = this.grip!.x + 'px';
      stick.style.top = this.grip!.y + 'px';
      stick.classList.add('on');
      showPosition();
      onDrive();
    });
    zone.addEventListener('pointermove', e => {
      if (this.move(e.pointerId, e.clientX, e.clientY)) showPosition();
    });
    for (const pedal of pedals) {
      const el = buttons[pedal];
      el.addEventListener('pointerdown', e => {
        if (e.button !== 0) return;
        el.setPointerCapture(e.pointerId);
        this.press(e.pointerId, pedal);
        showPedals();
        onDrive();
      });
    }
    trigger.addEventListener('contextmenu', e => e.preventDefault());
    trigger.addEventListener('pointerdown', e => { if (e.button === 0) fire(); });
    trigger.addEventListener('click', e => { if (!e.detail) fire(); }); // Assistive switch.
    this.release = () => {
      this.clear();
      showPosition();
      showPedals();
    };
    window.addEventListener('blur', this.release);
    window.addEventListener('pagehide', this.release);
    document.addEventListener('visibilitychange', this.release);
    matchMedia('(orientation: portrait)').addEventListener('change', this.release);
    // Rig replaces the controls in a short embedded frame. Do not leave a
    // captured pedal driving behind the panel if the finger is still down.
    new ResizeObserver(([area]) => {
      if (!area.contentRect.width && (this.grip || this.pedals.brake || this.pedals.boost)) this.release();
    }).observe(zone);
  }
}
