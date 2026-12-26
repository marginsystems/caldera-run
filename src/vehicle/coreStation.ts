import { fieldFinish } from './fieldFinish.ts';
import type { CalderaBounceSidecar } from '../gi/calderaBounce.ts';
import { REMIX } from '../remix.config.ts';
import {inRack,RACK} from '../sim/rack.ts';
import {makeCore} from '../world/stone.ts';
import {Archive} from '../sim/archive.ts';
import {boreRadius, type BoreField} from '../world/coreCut.ts';
import type {ContactDustSystem} from '../fx/dustParticles.ts';
import type {Gravel} from '../fx/gravel.ts';
import * as T from 'three';
import {assay,cameras,park,phase,phases,shoulder,survey,toolHeight,toolPath,type Target} from '../sim/coreLab.ts';
import type {CrawlerState} from '../sim/crawlerSim.ts';

const up=new T.Vector3(0,1,0);
const position=(s:CrawlerState)=>new T.Vector3(s.x,s.y,s.z);
const attitude=(s:CrawlerState)=>new T.Quaternion(s.qx,s.qy,s.qz,s.qw);
const localPoint=(s:CrawlerState,t:Target)=>t.point.clone().sub(position(s)).applyQuaternion(attitude(s).invert());
const stationary=(s:CrawlerState)=>Math.hypot(s.vx,s.vy,s.vz)<.65 && Math.abs(s.roll)<.46 &&
  Math.abs(s.pitch)<.48 && s.units.filter(u=>u.grounded).length>=3;
const aqua=0x71fff0;

export class CoreStation {
  readonly archive=new Archive();
  readonly used=this.archive.used;
  /** A new core is in: how many there are now, and what they are worth together. */
  onCore?:(cores:number,points:number)=>void;
  private readonly axis=new T.Vector3(0,1,0);
  private readonly inventory=document.getElementById('geo-lab') as HTMLButtonElement;
  private readonly bar=document.getElementById('geo-progress')!;
  private readonly detail=document.getElementById('geo-detail')!;
  private readonly rack=document.getElementById('core-rack')!;
  private lastCount=-1;
  private readonly title=document.getElementById('geo-title')!;
  readonly scan=document.getElementById('geo-scan')!;
  readonly collect=document.getElementById('geo-core') as HTMLButtonElement;
  private readonly fork:T.Mesh;
  private readonly slides:T.Mesh[];
  private readonly motor:T.Mesh;
  private readonly crown:T.Mesh;
  private coreLength=0;
  private readonly core=makeCore();
  readonly sample=this.core.mesh;
  private discovery='';

  private readonly beams=new T.LineSegments(new T.BufferGeometry(),
    new T.LineBasicMaterial({color:aqua,transparent:true,opacity:.66,depthWrite:false}));
  private readonly halo=new T.Mesh(new T.RingGeometry(.18,.20,48),
    new T.MeshBasicMaterial({color:aqua,side:T.DoubleSide}));
  private readonly lamp=new T.PointLight(0xffedcd,0,1.5);
  private target:Target|null=null;
  private time=0;
  private next=0;
  private locked=0;
  private note='';
  private mode:'off'|'scan'|'run'|'report'='off';
  get busy(){return this.mode==='run'}
  get on(){return this.mode==='scan'||this.busy}
  /** The drill can start right now. */
  get ready(){return !this.collect.disabled}
  /** The cameras see a rock that the drill cannot reach from here. */
  get far(){return this.mode==='scan'&&!!this.target&&!this.target.reachable}
  private readonly bores:BoreField;
  private readonly dust:ContactDustSystem;
  private readonly gravel:Gravel;
  private ejecta = 0;

  constructor(parent:T.Group,asset:T.Group,bores:BoreField,dust:ContactDustSystem,gravel:Gravel,bounce:CalderaBounceSidecar){
    for(let i=0;i<RACK;i++)this.rack.append(document.createElement('i'));
    this.bores=bores;
    this.dust=dust;
    this.gravel=gravel;
    const part=(name:string)=>{
      const m=asset.getObjectByName(name) as T.Mesh;
      if (!m.geometry.hasAttribute('normal')) m.geometry.computeVertexNormals();
      const metal = new T.MeshStandardMaterial({name,vertexColors:true,metalness:.52,roughness:.4});
      fieldFinish(metal, 'metal');
      m.material = bounce.patch(metal);
      m.receiveShadow=m.castShadow=true;
      return m;
    };
    this.fork=part('Fork');
    this.fork.position.copy(shoulder);
    this.slides=Array.from({length:6},(_,i)=>part('Slide'+i));
    this.motor=part('Motor');
    this.crown=part('Crown');
    this.beams.geometry.setAttribute('position',new T.BufferAttribute(new Float32Array(12),3));
    this.beams.frustumCulled=false;
    this.halo.rotation.x=-Math.PI/2;
    parent.add(part('Manifold'),this.fork,...this.slides,this.motor,this.crown,
      this.sample,this.lamp,this.beams,this.halo);
    this.beams.visible=this.halo.visible=this.sample.visible=false;
    this.pose(park,0,0);
  }
  close(note=''){
    this.mode='off';
    this.note=note;
    this.target=null;
    this.locked=this.time=this.next=0;
  }
  toggle(){
    if(this.busy)return;
    const start=this.mode!=='scan';
    this.close();
    if(start)this.mode='scan';
  }
  start(s:CrawlerState){
    if(s.rapierRig.shell.tip.distanceTo(park)>.001||this.mode!=='scan'||!this.target?.reachable||this.locked<.8||!stationary(s))return;
    const check=survey(position(s),attitude(s),this.used);
    if(check?.id!==this.target.id||!check.reachable)return;
    this.target=check;
    this.axis.copy(up).applyQuaternion(attitude(s));
    this.mode='run';
    this.ejecta=0;
    this.time=0;
  }
  step(s:CrawlerState,dt:number){
    const shell=s.rapierRig.shell;
    if(!this.busy&&!shell.tip.equals(park)){
      const gap=shell.tip.distanceTo(park);
      shell.tool(shell.tip.clone().lerp(park,Math.min(1,dt*3/gap)));
    }
    if(this.mode==='scan'){
      this.next-=dt;
      if(this.next<=0){
        this.next=.18;
        const hit=survey(position(s),attitude(s),this.used);
        if(!hit||hit.id!==this.target?.id)this.locked=0;
        this.target=hit;
      }
      if(!stationary(s))this.locked=0;
      else if(this.target)this.locked+=dt;
    }else if(this.busy&&this.target){
      this.time+=dt;
      const path=toolPath(this.time,localPoint(s,this.target),this.target.depth);
      if(path.tip.clone().addScaledVector(up,toolHeight).distanceTo(shoulder)>6.44 ||
        Math.abs(s.roll)>.65 || Math.abs(s.pitch)>.65){
        this.close('Position lost · scan again');
      }else if(!shell.tool(path.tip)){
        this.close('Drill path obstructed · reposition');
      }else if(this.time>3.5 && this.time-dt<6){
        const {feed}=path;
        const q=attitude(s);
        const gained=this.bores.advance(this.target.id,this.target.point,this.axis,
          this.target.depth*feed,feed===1,park.y-localPoint(s,this.target).y);
        // Emit only for depth newly cut, so a rescan over an existing bore stays quiet.
        this.ejecta+=gained/this.target.depth*(92+380*this.target.depth);
        while(this.ejecta>=1){
          this.ejecta--;
          const a=Math.random()*Math.PI*2;
          const radial=new T.Vector3(Math.cos(a),0,Math.sin(a)).applyQuaternion(q);
          const rim=this.target.point.clone().addScaledVector(radial,boreRadius).addScaledVector(up,.012);
          const direction=new T.Vector3(Math.cos(a-.7),0,Math.sin(a-.7)).applyQuaternion(q);
          this.dust.drillDust(rim,direction);
          if(Math.random()<.57)this.gravel.drillChip(rim,direction);
        }
      }else if(this.time>=13){
        const {entry,fresh}=this.archive.deliver(this.target,this.axis);
        this.discovery=entry.bonus.name+' +'+entry.bonus.points;
        this.mode='report';
        if(fresh)this.onCore?.(this.archive.records.length,this.archive.points);
      }
    }
  }
  private pose(tip:T.Vector3,length:number,transfer:number){
    const wrist=tip.clone().addScaledVector(up,toolHeight);
    const axis=wrist.clone().sub(shoulder);
    const stroke=(axis.length()-1.24)/5;
    axis.normalize();
    this.fork.rotation.y=Math.atan2(axis.x,axis.z);
    this.slides.forEach((m,i)=>{
      m.position.copy(shoulder).addScaledVector(axis,i*stroke);
      m.quaternion.copy(this.fork.quaternion);
      m.rotateX(Math.acos(axis.y));
    });
    this.motor.position.copy(wrist);
    this.motor.rotation.y=this.fork.rotation.y;
    this.crown.position.copy(wrist);
    this.crown.rotation.y=phase(this.time,3.25,2.95)*Math.PI*24;
    this.sample.visible=length>0 && transfer<1;
    if(length>0 && this.coreLength!==length)this.core.mapLength(length,this.target?.id);
    this.coreLength=length;
    this.sample.position.copy(tip).addScaledVector(up,-length*.5-transfer*.47);
    this.lamp.position.copy(tip).add(new T.Vector3(.24,.24,.03));
    this.lamp.intensity=this.busy?.75:0;
  }
  sync(s:CrawlerState,camera:T.PerspectiveCamera,show:boolean,remaining?:number){
    const target=this.target;
    const scan=this.mode==='scan';
    const p=target?localPoint(s,target):park;
    const path=target&&this.busy?toolPath(this.time,p,target.depth):null;
    this.pose(s.rapierRig.shell.tip,path?.coreLength??0,path?.transfer??0);
    this.beams.visible=this.halo.visible=!!target&&scan&&show;
    if(this.beams.visible){
      const attr=this.beams.geometry.attributes.position;
      cameras.forEach((c,i)=>{
        attr.setXYZ(i*2,c.x,c.y,c.z);
        attr.setXYZ(i*2+1,p.x,p.y,p.z);
      });
      attr.needsUpdate=true;
      this.halo.position.copy(p).addScaledVector(up,.032);
      this.halo.scale.setScalar(1.55-.55*phase(this.locked,0,.8));
    }
    const parked=s.rapierRig.shell.tip.distanceTo(park)<=.001;
    const ready=parked&&scan&&target?.reachable&&this.locked>=.8&&stationary(s);
    this.inventory.disabled=this.busy;
    const touch=document.body.classList.contains('touch');
    const caption=(touch?'':'U · ')+'Lab · '+this.archive.points+' pts';
    if(this.inventory.textContent!==caption)this.inventory.textContent=caption;
    this.collect.disabled=!ready;
    this.collect.hidden=!scan;
    this.scan.setAttribute('aria-pressed',String(scan));
    this.scan.toggleAttribute('disabled',this.busy);
    const cores=this.used.size;
    if (cores !== this.lastCount) {
      const filled = cores ? inRack(cores) : 0;
      for (const [i, slot] of [...this.rack.children].entries()) {
        slot.classList.toggle('filled', i < filled);
      }
      if (cores > this.lastCount && this.lastCount >= 0 && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        this.rack.animate([{filter:'brightness(3)'},{filter:'brightness(1)'}], {duration:950});
      }
      this.lastCount = cores;
    }
    this.rack.hidden = this.on;
    let label='Core hunt · '+(cores ? inRack(cores) : 0)+' of '+RACK;
    let detail=this.note||(cores?'Follow the marker to the next rock':touch?
      'Tap the orange marker to approach and scan':'Click the marker or press N to approach and scan');
    let progress=0;
    if (remaining !== undefined) {
      label = remaining < 1 ? 'Braking' : 'Approach' + (Number.isFinite(remaining) ? ' · '+Math.round(remaining)+' m' : '');
      detail = touch ? 'Steer to take over or tap Stop' : 'Steer to take over or press N to stop';
    } else if(scan){
      label=target?'Stereo · '+target.range.toFixed(1)+' m':'Searching';
      detail=!parked?'Waiting for drill to stow':!target?'Look for rocks ahead in the valley':!target.reachable?'Move closer and center the rock':
        !stationary(s)?'Brake on steady ground':ready?'Both cameras locked · '+Math.round(100*REMIX.cores.finds[2].upTo)+'% bonus chance':'Matching left and right views';
      progress=phase(this.locked,0,.8);
    }else if(this.busy){
      label=phases.filter(([start])=>this.time>=start).at(-1)![1];
      detail='CR–07   /   '+Math.round(100*this.time/13)+'%   ·   Brake engaged';
      if (target && path && this.time >= 3.5 && this.time < 7.6) {
        const mm = target.depth * 1000;
        detail = Math.round(path.feed * mm) + ' / ' + Math.round(mm) + ' mm · Brake engaged';
      }
      progress=this.time/13;
    }else if(this.mode==='report'&&target){
      const a=assay(target.id);
      label=this.discovery+' · '+inRack(cores)+' of '+RACK;
      detail='№ '+cores+' '+a.kind+' · '+Math.round(target.depth*1000)+' mm  ·  SiO₂ '+a.silica+'%  ·  FeO '+a.iron+'%  (sim.)';
      progress=1;
    }
    if (this.title.textContent !== label) this.title.textContent = label;
    if (this.archive.warning) detail += ' · ' + this.archive.warning;
    if (this.detail.textContent !== detail) this.detail.textContent = detail;
    this.bar.style.transform='scaleX('+progress+')';
    if(!show || !target || !(this.busy || scan&&stationary(s)))return;
    // Side-on inspection follows the diamond crown, then the transfer lock.
    const close=phase(this.time,2,1.7)-phase(this.time,6.5,1.5);
    const handoff=phase(this.time,8,1.6)-phase(this.time,11,1);
    const focus=new T.Vector3(0,.35,8.65).lerp(p,.5);
    if(path)focus.lerp(path.tip,.87+.13*Math.max(close,handoff)).addScaledVector(up,.16-.24*handoff);
    const distance=6.6-close*5.35-handoff*4.95;
    // Hold on the exposed socket briefly while the crown clears the rim.
    const reveal=phase(this.time,5.8,.78)-phase(this.time,7.05,.58);
    focus.lerp(p,reveal);
    const eye=focus.clone().addScaledVector(
      new T.Vector3(.87,.46+.67*reveal,.50),T.MathUtils.lerp(distance,.76,reveal));
    const q=attitude(s),origin=position(s);
    camera.position.copy(eye.applyQuaternion(q).add(origin));
    camera.lookAt(focus.applyQuaternion(q).add(origin));
    // Keep both the sample and the drill head in view on a vertical display.
    camera.fov = Math.min(80, Math.atan(Math.tan(46 * Math.PI / 360) * Math.max(1, .96 / camera.aspect)) * 360 / Math.PI);
    camera.updateProjectionMatrix();
  }
}
