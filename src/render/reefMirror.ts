import * as T from 'three';
import {spineX, WORLD_BOUNDS} from '../sim/worldLayout.ts';

const level=WORLD_BOUNDS.waterY;
const pool=new T.Box3(new T.Vector3(spineX(-142)-46,level-.6,-176),
  new T.Vector3(spineX(-142)+46,level+.6,-108));
const layer=27;

export class ReefMirror {
  private camera=new T.PerspectiveCamera();
  private target?:T.WebGLRenderTarget;
  private requested=0;
  private samples=0;
  private clip=new T.Plane();
  private direction=new T.Vector3();
  private matrix=new T.Matrix4();
  private view=new T.Matrix4();
  private frustum=new T.Frustum();
  private clear=new T.Color();
  private last=-Infinity;
  private reused=0;
  private frameTime=16;
  private previous=0;
  private anchor=new T.Vector3();
  private offset=new T.Vector3();
  private active={value:false};
  private image={value:null as T.Texture|null};
  private readonly root:T.Object3D;
  enabled=true;
  frames=0;

  constructor(root:T.Object3D, material:T.ShaderMaterial) {
    this.root=root;
    Object.assign(material.uniforms,{mirrorActive:this.active,mirrorImage:this.image,
      mirrorVP:{value:this.matrix},mirrorOffset:{value:this.offset}});
  }
  get stats(){
    return {active:this.active.value,frames:this.frames,width:this.target?.width,height:this.target?.height,samples:this.requested,actualSamples:this.samples};
  }

  dispose(): void {
    this.active.value = false;
    this.image.value = null;
    this.target?.dispose();
    this.target = undefined;
    this.requested = 0;
    this.samples = 0;
  }

  update(renderer:T.WebGLRenderer,scene:T.Scene,eye:T.PerspectiveCamera,main:T.WebGLRenderTarget) {
    const p=this.root.position;
    const distance=pool.distanceToPoint(p);
    if (this.target && (!this.enabled || distance>45)) {
      // Release the resolved reflection texture well outside the
      // reef. Hysteresis keeps the shoreline from repeatedly allocating them.
      this.image.value=null;
      this.target.dispose();
      this.target=undefined;
      this.requested=0;
      this.samples=0;
    }
    if(!this.enabled || eye.position.y<=level+.02 || distance>25 ||
        !this.frustum.setFromProjectionMatrix(this.view.multiplyMatrices(eye.projectionMatrix,eye.matrixWorldInverse)).intersectsBox(pool)){
      this.active.value=false;
      return;
    }
    const now=performance.now();
    // Project with the previous capture's own camera between updates.
    if(this.previous) this.frameTime+=.15*(Math.min(100,now-this.previous)-this.frameTime);
    this.previous=now;
    // Scale capture cadence with frame pressure. Track lateral
    // translation in the old projection while the wake still updates every frame.
    // A parked rover still refreshes animated lights, the mast and suspension.
    const parked=this.anchor.distanceToSquared(p)<.0001 &&
      this.camera.position.distanceToSquared(this.direction.set(eye.position.x,2*level-eye.position.y,eye.position.z))<.0001;
    const interval=parked ? 150 : 32;
    const skip=this.frameTime>30 ? 2 : 1;
    if(this.active.value && (this.reused<skip || now-this.last<interval) &&
        this.target?.width===main.width && this.target.height===main.height &&
        this.anchor.distanceToSquared(p)<16){
      this.reused++;
      this.offset.subVectors(this.anchor,p).y=0;
      return;
    }
    this.reused=0;
    this.anchor.copy(p);
    this.offset.setScalar(0);
    const cam=this.camera;
    cam.copy(eye);
    cam.layers.set(layer);
    cam.position.y=2*level-eye.position.y;
    eye.getWorldDirection(this.direction);
    this.direction.y*=-1;
    cam.up.set(0,1,0).transformDirection(eye.matrixWorld);
    cam.up.y*=-1;
    cam.lookAt(this.direction.add(cam.position));
    cam.updateMatrixWorld();
    // Oblique near plane (Lengyel) removes submerged tracks and wheel segments.
    const plane=this.clip.setComponents(0,1,0,-level).applyMatrix4(cam.matrixWorldInverse);
    const {x,y,z}=plane.normal, w=plane.constant;
    const e=cam.projectionMatrix.elements;
    const dot=x*(Math.sign(x)+e[8])/e[0]+y*(Math.sign(y)+e[9])/e[5]-z+w*(1+e[10])/e[14];
    if(dot<=.0001){this.active.value=false;return;}
    const k=2/dot;
    e[2]=x*k;e[6]=y*k;e[10]=z*k+1;e[14]=w*k;
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    this.matrix.multiplyMatrices(cam.projectionMatrix,cam.matrixWorldInverse);
    // Only the rover and existing lights. Reuse the sun shadow and probe volume.
    this.root.traverse(o=>o.layers.enable(layer));
    scene.traverseVisible(o=>{if((o as T.Light).isLight)o.layers.enable(layer);});
    const verify=!this.target || this.target.width!==main.width || this.target.height!==main.height;
    // This camera always draws before the main clear, so it can borrow the
    // very same multisample color and depth attachments. Only the resolved
    // HDR image needs to survive between water updates.
    const target=this.target??=new T.WebGLRenderTarget(main.width,main.height,
      {type:T.HalfFloatType,depthBuffer:false});
    target.setSize(main.width,main.height);
    const bg=scene.background, previous=renderer.getRenderTarget(), alpha=renderer.getClearAlpha();
    renderer.getClearColor(this.clear);
    try {
      scene.background=null;
      renderer.setRenderTarget(main);
      if(verify) {
        this.requested=main.samples;
        const gl=renderer.getContext();
        this.samples=gl.getParameter(gl.SAMPLES);
        console.info('[Caldera Run] Reflection target', JSON.stringify({width:target.width,height:target.height,samples:this.samples}));
      }
      renderer.setClearColor(0,0);
      if(!renderer.autoClear)renderer.clear();
      renderer.render(scene,cam);
      renderer.setRenderTarget(null);
      if(verify)renderer.initRenderTarget(target);
      renderer.copyTextureToTexture(main.texture,target.texture);
      this.frames++;
      this.image.value=target.texture;
      this.active.value=true;
      this.last=now;
    } finally {
      renderer.setRenderTarget(previous);
      renderer.setClearColor(this.clear,alpha);
      scene.background=bg;
    }
  }
}
