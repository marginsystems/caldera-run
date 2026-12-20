import { Raycaster, Vector2, Vector3, type PerspectiveCamera } from 'three';
import { raycastWorld } from '../sim/worldLayout.ts';
import type { CrawlerView } from './crawlerView.ts';
import { slewTurret, type CrawlerState } from '../sim/crawlerSim.ts';

export class SurveyAim {
  private readonly pointer = new Vector2();
  private readonly ray = new Raycaster();
  private readonly point = new Vector3();
  private readonly mark = document.getElementById('survey-mark')!;
  private readonly hit = {
    hit:false,t:0,x:0,y:0,z:0,nx:0,ny:1,nz:0,ar:0,ag:0,ab:0,er:0,eg:0,eb:0,
  };
  private aiming = false;

  constructor(canvas:HTMLCanvasElement, fire:()=>void) {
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
    const h=this.hit;
    const hit=raycastWorld(o.x,o.y,o.z,d.x,d.y,d.z,195,h);
    this.point.copy(o).addScaledVector(d,hit?h.t:195);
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
    const terrain=raycastWorld(o.x,o.y,o.z,d.x,d.y,d.z,195,h);
    this.ray.ray.at(terrain?h.t:195,this.point).project(camera);
    if(Math.abs(this.point.x)>1 || Math.abs(this.point.y)>1 || Math.abs(this.point.z)>1) return;
    this.mark.hidden=false;
    this.mark.style.left=(50+50*this.point.x)+'%';
    this.mark.style.top=(50-50*this.point.y)+'%';
    this.mark.textContent=terrain ? Math.round(h.t)+' m' : '—';
  }
}
