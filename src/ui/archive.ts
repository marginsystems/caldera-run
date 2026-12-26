import { REMIX } from '../remix.config.ts';
import * as T from 'three';
import {Archive,sector,types,type Specimen} from '../sim/archive.ts';
import {getWorldBoulders,terrainHeightAt,WORLD_BOUNDS} from '../sim/worldLayout.ts';
import {makeCore} from '../world/stone.ts';
import './archive.css';

type Position={x:number,z:number};
const tag=(r:Specimen)=>'CR–'+String(r.id).padStart(4,'0');

function locator(canvas:HTMLCanvasElement, r:Specimen, rover:Position){
  const c=canvas.getContext('2d')!;
  const {width:w,height:h}=canvas;
  const {x,z}=r.point;
  // North is -Z. Sample actual relief at a fixed 0.25 m per pixel.
  const heights=new Float32Array(w*h);
  let lo=Infinity, hi=-Infinity;
  for(let j=0;j<h;j+=3)for(let i=0;i<w;i+=3){
    const y=terrainHeightAt(x+(i-w/2)/4,z+(j-h/2)/4);
    heights[j*w+i]=y;
    lo=Math.min(lo,y);hi=Math.max(hi,y);
  }
  for(let j=0;j<h;j+=3)for(let i=0;i<w;i+=3){
    const k=j*w+i, y=heights[k], slope=i&&j?y-heights[k-3*w-3]:0;
    const band=(y-lo)/Math.max(1,hi-lo)*12;
    const light=T.MathUtils.clamp(21+band+12*slope+(band%1<.09?9:0),10,60);
    c.fillStyle=y<WORLD_BOUNDS.waterY?'#196770':'hsl(165 13% '+light+'%)';
    c.fillRect(i,j,3,3);
  }
  c.fillStyle='#09161980';
  for(const rock of getWorldBoulders()){
    const px=w/2+4*(rock.x-x),py=h/2+4*(rock.z-z);
    if(px<0||px>w||py<0||py>h)continue;
    c.beginPath();c.arc(px,py,Math.max(1,rock.boundR*3),0,7);c.fill();
  }
  c.strokeStyle='#ffffff22';
  for(let i=0;i<w;i+=80){
    c.strokeRect(i,0,80,h);
    if(i<h)c.strokeRect(0,i,w,80);
  }
  c.font='bold 26px monospace';
  c.fillStyle='#fff';c.fillText('↑ N',14,34);c.fillText('20 m',14,h-24);c.fillRect(14,h-15,80,3);
  c.translate(w/2,h/2);
  c.fillStyle='#ff783f';c.strokeStyle='#fff';c.lineWidth=3;
  c.beginPath();c.arc(0,0,10,0,Math.PI*2);c.fill();c.stroke();
  const dx=4*(rover.x-x),dz=4*(rover.z-z);
  const extent=Math.max(1,Math.abs(dx)/(w/2-15),Math.abs(dz)/(h/2-15));
  c.fillStyle='#92ffed';
  c.rotate(Math.atan2(dz,dx));c.translate(Math.hypot(dx,dz)/extent,0);
  c.beginPath();c.moveTo(12,0);c.lineTo(-8,-10);c.lineTo(-8,10);c.fill();
}

function viewer(canvas:HTMLCanvasElement){
  const renderer=new T.WebGLRenderer({canvas,alpha:true,antialias:true});
  renderer.setPixelRatio(Math.min(2,devicePixelRatio));
  const scene=new T.Scene(), camera=new T.OrthographicCamera();
  const core=makeCore();
  const grains=new T.InstancedMesh(new T.IcosahedronGeometry(1,0),new T.MeshStandardMaterial(),64);
  core.mesh.add(grains);
  let length=.1;
  const fingers=new Map<number,PointerEvent>();
  const release=()=>fingers.clear();
  function select(r:Specimen){
    release();
    length=r.depth;
    core.mapLength(length,r.id);
    core.mesh.material.color.set(0xb2a59a).multiplyScalar(.85+r.chemistry.silica*.006);
    core.mesh.material.color.b*=1-r.chemistry.iron*.014;
    const [rare,dark,,clean]=REMIX.cores.finds;
    const platinum=r.bonus.name===rare.name, black=r.bonus.name===dark.name;
    grains.count=r.bonus.name===clean.name?0:platinum?14:black?36:58;
    grains.material.color.set(platinum?0xf8eee2:black?0x24232a:0x9baf4c);
    grains.material.metalness=platinum ? .68 : black ? .32 : .02;
    grains.material.roughness=black ? .46 : .26;
    const grain=new T.Object3D();
    let seed=r.id+1;
    function random(){seed=Math.imul(seed,1664525)+1013904223>>>0;return seed/4294967296;}
    for(let i=0;i<grains.count;i++){
      const a=random()*Math.PI*2, size=.00075+random()*.00135;
      grain.position.set(.053*Math.sin(a),length*(random()-.5)*.83,.053*Math.cos(a));
      grain.scale.set(size*1.3,size*.83,size);
      grain.rotation.set(random(),random(),random());
      grain.updateMatrix();grains.setMatrixAt(i,grain.matrix);
    }
    grains.instanceMatrix.needsUpdate=true;grains.boundingSphere=null;
    spin=.35;tilt=.48;zoom=1;draw();
  }
  function texture(stone:T.MeshStandardMaterial){
    if(dead)return;
    const {map,normalMap,roughnessMap}=stone;
    Object.assign(core.mesh.material,{map,normalMap,roughnessMap,needsUpdate:true});
    core.mesh.material.normalScale.copy(stone.normalScale);
    draw();canvas.style.opacity='1';
  }
  const key=new T.DirectionalLight(0xffe9d7,3.1), rim=new T.DirectionalLight(0xc3f6ff,2.6);
  key.position.set(2,4,3);rim.position.set(-3,1,-2);
  scene.add(core.mesh,key,rim,new T.HemisphereLight(0xe0f3ff,0xb59686,1.35));
  camera.position.z=1;
  let tilt=.48,spin=.35,zoom=1,dead=false;
  function draw(){
    if(dead||!canvas.clientHeight||!canvas.clientWidth)return;
    const aspect=canvas.clientWidth/canvas.clientHeight;
    const radius=Math.hypot(.108,length)*.62/zoom;
    camera.top=radius/Math.min(1,aspect);
    camera.bottom=-camera.top;
    camera.right=camera.top*aspect;
    camera.left=-camera.right;
    camera.updateProjectionMatrix();
    core.mesh.rotation.set(tilt,spin,-.42,'ZXY');
    renderer.render(scene,camera);
  }
  const observer=new ResizeObserver(()=>{
    renderer.setSize(canvas.clientWidth,canvas.clientHeight,false);draw();
  });
  observer.observe(canvas);
  // Measure in CSS pixels. Lift either finger after a pinch and the remaining
  // one rotates from its last position without a jump.
  function span(){
    const [a,b]=fingers.values();
    return Math.max(12,Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY));
  }
  canvas.onpointerdown=e=>{
    if(fingers.size>=2 || e.button!==0)return;
    canvas.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId,e);
  };
  canvas.onpointermove=e=>{
    const last=fingers.get(e.pointerId);
    if(!last)return;
    const before=fingers.size===2?span():0;
    fingers.set(e.pointerId,e);
    if(before)adjust(span()/before);
    else{
      spin+=(e.clientX-last.clientX)*.013;
      tilt+=(e.clientY-last.clientY)*.013;
      draw();
    }
  };
  canvas.onpointercancel=canvas.onlostpointercapture=canvas.onpointerup=e=>{
    fingers.delete(e.pointerId);
  };
  window.addEventListener('blur',release);
  document.addEventListener('visibilitychange',release);
  function adjust(f:number){zoom=T.MathUtils.clamp(zoom*f,.65,3);draw();}
  canvas.onwheel=e=>{e.preventDefault();adjust(Math.exp(-e.deltaY*.002));};
  canvas.onkeydown=e=>{
    if(!e.key.startsWith('Arrow'))return;
    e.preventDefault();
    if(e.key==='ArrowLeft'||e.key==='ArrowRight')spin+=e.key==='ArrowLeft'?-.2:.2;
    else tilt+=e.key==='ArrowUp'?-.2:.2;
    draw();
  };
  return {select,texture,adjust,canvas,dispose(){
    dead=true;observer.disconnect();release();
    window.removeEventListener('blur',release);
    document.removeEventListener('visibilitychange',release);
    grains.dispose();grains.geometry.dispose();grains.material.dispose();
    core.mesh.material.dispose();core.mesh.geometry.dispose();
    renderer.dispose();renderer.forceContextLoss();
  }};
}

export function showArchive(dialog:HTMLDialogElement,archive:Archive,rover:Position,
  stone:T.MeshStandardMaterial,load:()=>Promise<void>){
  const records=archive.records, touch=document.body.classList.contains('touch');
  dialog.classList.toggle('empty', !records.length);
  dialog.scrollTop=0;
  dialog.innerHTML=`
    <header><div><small>CR–07 &nbsp; / &nbsp; GEOLOGY LAB</small><h2>Core inventory</h2></div>
    <strong>${records.length} ${records.length===1?'core':'cores'} &nbsp; · &nbsp; ${archive.points} pts</strong>
    <button id="exit-lab" aria-label="Close inventory">${touch?'Close':'Esc'} &nbsp; ×</button></header>
    <div role="status">${archive.warning}</div>
    <section><aside><input type="search" placeholder="${touch?'Core or site':'Find a core or site'}" aria-label="Search cores">
    <div class="minerals" role="group" aria-label="Filter by discovery">
    ${['',...types].map(t=>`<button value="${t}" aria-pressed="${!t}">${t||(touch?'All':'All discoveries')} <span>${records.filter(r=>!t||r.bonus.name===t).length}</span></button>`).join('')}</div>
    <nav aria-label="Samples"></nav></aside><article></article></section>`;
  const exit=dialog.querySelector('button')!;
  exit.onclick=()=>dialog.close();exit.focus();
  const search=dialog.querySelector('input')!, filters=dialog.querySelectorAll<HTMLButtonElement>('.minerals button');
  let filter='';
  const list=dialog.querySelector('nav')!, panel=dialog.querySelector('article')!;
  let view:ReturnType<typeof viewer>|undefined;
  let current:Specimen|undefined, timer=0;
  dialog.addEventListener('close',()=>{clearTimeout(timer);view?.dispose();},{once:true});
  function inspect(r:Specimen,button:HTMLButtonElement){
    list.querySelector('[aria-current]')?.removeAttribute('aria-current');
    button.setAttribute('aria-current','true');
    const {point:p,chemistry:a}=r;
    const distance=Math.hypot(p.x-rover.x,p.z-rover.z);
    if(r===current)return;
    current=r;
    panel.scrollTop=0;
    panel.innerHTML=`
      <div class="specimen"><small>${tag(r)} &nbsp; / &nbsp; Ø 108 mm</small>
        <canvas tabindex="0" aria-label="3D core. Drag or use arrow keys to rotate. Pinch to zoom."></canvas>
        <footer><span>${touch?'Drag to turn<br>Pinch to zoom':'Drag to rotate'}</span><button aria-label="Zoom out">−</button><button aria-label="Zoom in">+</button></footer>
      </div>
      <div class="assay">
      <small>DISCOVERY &nbsp; / &nbsp; +${r.bonus.points} PTS</small><h3>${r.bonus.name}</h3>
      <b>${a.kind}</b> · ${Math.round(r.depth*1000)} mm long
      <p>SiO₂ ${a.silica}% &nbsp; FeO ${a.iron}%<br>Tray · ${r.bonus.name===REMIX.cores.finds[3].name?'No trace find':r.bonus.name.replace('Rare · ' ,'')+' detected'}<br>Simulated assay</p>
      <small>DRILL SITE &nbsp; / &nbsp; ${distance.toFixed(1)} m away</small>
      <h4>${sector(p.z)}</h4>
      <canvas width="480" height="240" aria-label="Terrain around drill site"></canvas>
      <div class="legend">● Core &nbsp; <span>▲ Rover direction</span></div>
      <p>X ${p.x.toFixed(1)} · Z ${p.z.toFixed(1)} m<br>Elevation ${p.y.toFixed(1)} m</p>
      <time>${new Date(r.date).toLocaleString()}</time></div>`;
    const [surface,map]=panel.querySelectorAll('canvas');
    locator(map,r,rover);
    try{
      if(!view){
        const initial=view=viewer(surface);
        surface.style.opacity='0';
        void load().then(()=>initial.texture(stone));
      }else surface.replaceWith(view.canvas);
      const model=view;
      model.select(r);
      const [minus,plus]=panel.querySelectorAll('button');
      minus.onclick=()=>model.adjust(.8);plus.onclick=()=>model.adjust(1.25);

    }catch{surface.replaceWith('3D inspection unavailable');}
  }
  function populate(){
    list.replaceChildren();
    let keep:HTMLButtonElement|undefined;
    const query=search.value.trim().toLowerCase();
    for(const r of records){
      if(filter&&filter!==r.bonus.name)continue;
      if(![tag(r),sector(r.point.z),r.bonus.name,r.chemistry.kind].join(' ').toLowerCase().replace('–','-').includes(query.replace('–','-')))continue;
      const button=document.createElement('button');
      button.innerHTML=`<small>${tag(r)} · +${r.bonus.points}</small><b>${r.bonus.name}</b>${sector(r.point.z)}`;
      button.onclick=()=>inspect(r,button);
      list.append(button);
      if(current===r)keep=button;
    }
    if(list.firstChild)(keep??list.firstChild as HTMLButtonElement).click();
    else{
      current=undefined;
      panel.innerHTML=records.length?'<p>No matching cores. Try another site or mineral.</p>':
        '<div><small>FIELD GUIDE &nbsp; / &nbsp; 01</small><h3>Collect your first core</h3>Stop facing exposed rock. '+(touch?'Tap Scan, then Drill core':'Press I to scan, then O')+' when both cameras lock. The lab logs the core once analysis finishes.</div>';
    }
  }
  search.oninput=()=>{clearTimeout(timer);timer=window.setTimeout(populate,150);};
  filters.forEach(button=>button.onclick=()=>{
    filter=button.value;
    filters.forEach(b=>b.setAttribute('aria-pressed',String(b===button)));
    populate();
  });
  populate();
}
