import { REMIX } from '../remix.config.ts';
import {hash2} from './math.ts';
import {Vector3} from 'three';
import {assay,discovery,type Target} from './coreLab.ts';
import {getWorldBoulders} from './worldLayout.ts';

const prefix='cr07.lab.v1.';
const finds:ReturnType<typeof discovery>[]=REMIX.cores.finds.map(({name,points})=>({name,points}));
export const types=finds.map(f=>f.name);
export function sector(z:number){
  return z>290?'Highlands':z>96?'Basalt Saddle':z>25?'Archway':z> -45?'Spillway Gallery':
    z> -108?'High Basin':z> -176?'Tidal Reef':'Spire Outpost';
}
export interface Specimen {
  id:number; point:Vector3; axis:Vector3; depth:number; date:number;
  bonus:ReturnType<typeof discovery>; chemistry:ReturnType<typeof assay>;
}
// The survey ray always crosses the centre of its boulder. Retain the
// original serial and chemistry even if a future layout changes array order.
function keyAt(p:{x:number,z:number}){
  return prefix+Math.round(p.x*1000)+'.'+Math.round(p.z*1000);
}
function decode(key:string,raw:string):Specimen|undefined {
  let a;
  try{a=JSON.parse(raw);}catch{return;}
  if(!Array.isArray(a)||a.length!==12||!a.every(Number.isFinite))return;
  const [id,x,y,z,depth,ax,ay,az,date,index,iron,silica]=a;
  const axis=new Vector3(ax,ay,az);
  if(!Number.isSafeInteger(id)||id<0||keyAt({x,z})!==key || Math.abs(x)>500 || Math.abs(z)>1000 ||
    Math.abs(y)>300 || depth<=0 || depth>.22 || Math.abs(axis.length()-1)>.001 ||
    ay<.5 || date<0 || date>8.64e15 || !finds[index] || iron<0 || iron>100 || silica<0 || silica>100)return;
  return {id,point:new Vector3(x,y,z),depth,axis,date,bonus:finds[index],chemistry:{
    iron,silica,kind:iron>=12?'Iron-rich basalt':silica>=49?'Siliceous basalt':'Olivine basalt'}};
}

export class Archive {
  readonly records:Specimen[]=[];
  readonly used=new Set<number>();
  readonly sites=new Map<Specimen,number>();
  private pending=new Map<string,string>();
  private unreadable=new Set<string>();
  points=0;
  private blocked=false;
  private open:()=>Storage;
  get warning(){
    if(this.pending.size)return 'Unsaved cores · retrying on next visit';
    if(this.blocked)return 'Storage unavailable · session only';
    return this.unreadable.size?'Some records unreadable':'';
  }

  constructor(open=()=>window.localStorage){
    this.open=open;
    try {
      const storage=open();
      let layout:Map<string,number>|undefined;
      for(let i=0;i<storage.length;i++){
        const key=storage.key(i);
        if(!key?.startsWith(prefix))continue;
        const entry=decode(key,storage.getItem(key)??'null');
        if(!entry){this.unreadable.add(key);continue;}
        layout??=new Map(getWorldBoulders().map((rock,id)=>[keyAt(rock),id]));
        const index=layout.get(key);
        this.add(entry,index!==undefined && Math.abs(getWorldBoulders()[index].y-entry.point.y)<=4 ? index:undefined);
      }
      this.records.sort((a,b)=>b.date-a.date);
    }catch{this.blocked=true;}
  }

  private add(entry:Specimen,site?:number){
    this.records.push(entry);
    if(site!==undefined){
      this.used.add(site);
      this.sites.set(entry,site);
    }
    this.points+=entry.bonus.points;
  }

  flush(){
    for(const [key,data] of this.pending){
      try{
        this.open().setItem(key,data);
        this.pending.delete(key);
        this.unreadable.delete(key);
      }catch{return;}
    }
  }

  deliver(target:Target,axis:Vector3){
    this.flush();
    const {id,depth}=target;
    const key=keyAt(target.point);
    const known=this.records.find(r=>keyAt(r.point)===key);
    if(known)return {entry:known,fresh:false};
    let saved;
    try{saved=decode(key,this.open().getItem(key)??'null');}catch{/* retry via flush */}
    // The same site always yields the same reward, even if two isolated
    // Arcade frames finish together. One storage key and one score per site.
    const roll=hash2(Math.round(target.point.x*1000),Math.round(target.point.z*1000));
    const entry=saved??{id,point:target.point.clone(),axis:axis.clone().normalize(),depth,
      date:Date.now(),bonus:discovery(roll),chemistry:assay(id)};
    this.add(entry,id);
    this.records.sort((a,b)=>b.date-a.date);
    if(!saved){
      this.pending.set(key,JSON.stringify([id,...entry.point,depth,...entry.axis,entry.date,
        types.indexOf(entry.bonus.name),entry.chemistry.iron,entry.chemistry.silica]));
      this.flush();
    }
    return {entry,fresh:!saved};
  }
}
