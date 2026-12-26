import { REMIX } from '../remix.config.ts';
import { clamp, wrapAngle } from '../sim/math.ts';
import { Raycaster, Vector2, Vector3, type PerspectiveCamera } from 'three';
import type { Trace } from '../fx/turretFx.ts';
import type { CrawlerView } from './crawlerView.ts';
import { slewTurret, type CrawlerState } from '../sim/crawlerSim.ts';

export class SurveyAim {
  private readonly pointer = new Vector2();
  private readonly ray = new Raycaster();
  private readonly point = new Vector3();
  private readonly mark = document.getElementById('survey-mark')!;
  private aiming = false;

  private readonly target = new Vector3();
  private queued = false;
  private remaining = 0;
  private touch = false;

  constructor(private readonly canvas: HTMLCanvasElement, private readonly fire: () => void, private readonly trace: Trace) {
    canvas.addEventListener('pointerdown', this.clear);
    canvas.addEventListener('pointermove', e => {
      if (e.pointerType !== 'touch' && e.buttons === 0) this.aim(e);
    });
    canvas.addEventListener('pointerleave', e => {
      if (e.pointerType !== 'touch') this.clear();
    });
    window.addEventListener('blur', this.clear);
    document.addEventListener('visibilitychange', this.clear);
  }

  readonly clear = () => {
    this.aiming = this.queued = false;
    this.remaining = 0;
  };

  private aim(e: PointerEvent) {
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.set(2 * (e.clientX - rect.left) / rect.width - 1, 1 - 2 * (e.clientY - rect.top) / rect.height);
    this.aiming = true;
    this.touch = e.pointerType === 'touch';
  }

  tap(e: PointerEvent, camera: PerspectiveCamera) {
    this.aim(e);
    if (!this.touch) return this.fire();
    // A finger has no hover. Hold the tapped world point through camera motion,
    // then fire once the actual barrel catches up. A new gesture cancels the shot.
    camera.updateMatrixWorld();
    this.ray.setFromCamera(this.pointer, camera);
    const { origin, direction } = this.ray.ray;
    this.target.copy(origin).addScaledVector(direction, this.trace(origin, direction)?.distance ?? REMIX.pulse.range);
    this.queued = true;
    this.remaining = 2.2;
  }

  update(view:CrawlerView, camera:PerspectiveCamera, s:CrawlerState, enabled:boolean, dt:number) {
    this.mark.hidden=true;
    if (!enabled || (this.touch && (this.remaining -= dt) <= 0)) this.clear();
    s.manualAim = this.aiming && enabled;
    if(!this.aiming || !enabled) return;
    this.ray.setFromCamera(this.pointer,camera);
    const {origin:o,direction:d}=this.ray.ray;
    if (this.touch) this.point.copy(this.target);
    else this.point.copy(o).addScaledVector(d,this.trace(o,d)?.distance ?? REMIX.pulse.range);
    view.hullGroup.worldToLocal(this.point).sub(view.turretGroup.position);
    const yaw = Math.atan2(this.point.x, this.point.z);
    const pivot = view.barrelPivot.position;
    const range = Math.hypot(this.point.x, this.point.z) - pivot.z;
    const pitch = clamp(Math.atan2(pivot.y + .02 - this.point.y, range), -.68, .35);
    slewTurret(s, yaw, pitch, dt);
    view.turretGroup.rotation.y = s.turretYaw;
    view.barrelPivot.rotation.x = s.turretPitch;
    // Sight through the actual muzzle to account for parallax, cover and elevation stops.
    const barrel=view.barrelPivot;
    barrel.updateWorldMatrix(true,false);
    o.set(0,.02,2.48).applyMatrix4(barrel.matrixWorld);
    d.set(0,0,1).transformDirection(barrel.matrixWorld);
    if (this.queued && Math.abs(wrapAngle(yaw - s.turretYaw)) < .012 && Math.abs(pitch - s.turretPitch) < .012) {
      this.queued = false;
      this.remaining = .7;
      this.fire();
    }
    const hit = this.trace(o,d);
    this.ray.ray.at(hit?.distance ?? REMIX.pulse.range,this.point).project(camera);
    if(Math.abs(this.point.x)>1 || Math.abs(this.point.y)>1 || Math.abs(this.point.z)>1) return;
    this.mark.hidden=false;
    this.mark.style.left=(50+50*this.point.x)+'%';
    this.mark.style.top=(50-50*this.point.y)+'%';
    const rover = hit?.target !== undefined;
    this.mark.style.color = rover ? '#ffbd71' : '';
    this.mark.textContent = hit ? (rover ? REMIX.patrols.name + ' · ' : '') + Math.round(hit.distance)+' m' : '—';
  }
}
