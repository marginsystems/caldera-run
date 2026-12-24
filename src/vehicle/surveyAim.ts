import { REMIX } from '../remix.config.ts';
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

  constructor(canvas:HTMLCanvasElement, fire:()=>void, private readonly trace: Trace) {
    let start:PointerEvent | null = null;
    const aim = (e:PointerEvent) => {
      const rect=canvas.getBoundingClientRect();
      this.pointer.set(2*(e.clientX-rect.left)/rect.width-1,1-2*(e.clientY-rect.top)/rect.height);
      this.aiming = true;
    };
    canvas.addEventListener('pointerdown', e=>{
      if(e.isPrimary && e.button===0) start=e;
    });
    canvas.addEventListener('pointermove', e=>{
      if(e.buttons===0) aim(e);
      else if(start && Math.hypot(e.clientX-start.clientX,e.clientY-start.clientY)>5) {
        start=null;
        this.aiming=false;
      }
    });
    canvas.addEventListener('pointerup', e=>{
      if(start?.pointerId===e.pointerId && e.button===0) {
        aim(e);
        fire();
      }
      start=null;
    });
    canvas.addEventListener('pointercancel', ()=>{start=null; this.aiming=false;});
    canvas.addEventListener('pointerleave', ()=>{this.aiming=false;});
  }

  update(view:CrawlerView, camera:PerspectiveCamera, s:CrawlerState, enabled:boolean, dt:number) {
    this.mark.hidden=true;
    s.manualAim = this.aiming && enabled;
    if(!this.aiming || !enabled) return;
    camera.updateMatrixWorld();
    this.ray.setFromCamera(this.pointer,camera);
    const {origin:o,direction:d}=this.ray.ray;
    this.point.copy(o).addScaledVector(d,this.trace(o,d)?.distance ?? REMIX.pulse.range);
    view.hullGroup.worldToLocal(this.point).sub(view.turretGroup.position);
    const yaw = Math.atan2(this.point.x, this.point.z);
    const pivot = view.barrelPivot.position;
    const range = Math.hypot(this.point.x, this.point.z) - pivot.z;
    slewTurret(s, yaw, Math.atan2(pivot.y + .02 - this.point.y, range), dt);
    view.turretGroup.rotation.y = s.turretYaw;
    view.barrelPivot.rotation.x = s.turretPitch;
    // Sight through the actual muzzle to account for parallax, cover and elevation stops.
    const barrel=view.barrelPivot;
    barrel.updateWorldMatrix(true,false);
    o.set(0,.02,2.48).applyMatrix4(barrel.matrixWorld);
    d.set(0,0,1).transformDirection(barrel.matrixWorld);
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
