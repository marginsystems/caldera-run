import * as THREE from 'three';

// Integrate emission through a transparent volume, including when viewed down the nozzle.
export class BlueExhaust {
  private readonly jets = new THREE.Group();
  private readonly uniforms = { power: {value: 0}, clock: {value: 0}, sweep: {value: 0} };

  constructor(parent: THREE.Group) {
    const box = new THREE.BoxGeometry(0.86, 2.1, 1.9).translate(0, 1.05, -0.48);
    const material = new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.BackSide,
      vertexShader: `
        varying vec3 localPos, eye;
        void main() {
          localPos = position;
          eye = (inverse(modelMatrix) * vec4(cameraPosition,1.)).xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
        }`,
      fragmentShader: `
        varying vec3 localPos, eye;
        uniform float power, clock, sweep;
        float hash(vec2 p) {
          vec3 v = fract(p.xyx * vec3(.1031,.1030,.0973));
          v += dot(v, v.yzx + 33.33);
          return fract((v.x+v.y)*v.z);
        }
        float noise(vec2 p) {
          vec2 i=floor(p), f=fract(p);
          f=f*f*(3.-2.*f);
          return mix(mix(hash(i), hash(i+vec2(1,0)), f.x),
                     mix(hash(i+vec2(0,1)), hash(i+1.), f.x), f.y);
        }
        void main(){
          vec3 d=normalize(eye-localPos);
          vec3 bound=vec3(.43,1.05,.95)*sign(d)+vec3(0.,1.05,-.48);
          vec3 t=(bound-localPos)/(d+vec3(1e-7));
          float stepSize=min(t.x,min(t.y,t.z))/20.;
          vec3 light=vec3(0.);
          for(int i=0;i<20;i++){
            vec3 p=localPos+d*(float(i)+.5)*stepSize;
            float h=p.y/(.58+1.42*power);
            vec2 q=p.xz+vec2(0.,sweep*p.y*p.y);
            float turbulence=noise(vec2(q.x*14.+q.y*7.,p.y*6.-clock*11.))-.5;
            q.x+=turbulence*.16*h;
            float shock=pow(max(0.,cos(h*32.+3.*h*h)),4.);
            float r=length(q)/(.125+.055*h+.035*shock+.085*turbulence*h);
            float falloff=(1.-smoothstep(.1,1.,h+.26*turbulence))*smoothstep(0.,.07,h);
            light+=(vec3(.016,.21,1.6)*exp(-1.55*r*r)+
              vec3(.65,1.52,2.1)*exp(-6.*r*r)*(.44+shock)*(1.-smoothstep(.05,.66,h)))*falloff;
          }
          gl_FragColor=vec4(light*stepSize*3.8*power,1.);
        }`,
    });
    for (const side of [-1,1]) {
      const jet = new THREE.Mesh(box, material);
      jet.position.set(side*0.68, 2.418, -7.22);
      this.jets.add(jet);
    }
    parent.add(this.jets);
  }

  update(boost: boolean, speed: number, time: number, dt: number): number {
    const u = this.uniforms;
    u.power.value = THREE.MathUtils.damp(u.power.value, boost ? 1 : 0, boost ? 14 : 9, dt);
    this.jets.visible = u.power.value > 0.01;
    u.clock.value = time;
    u.sweep.value = Math.min(0.26, speed * 0.012);
    return this.jets.visible ? u.power.value : 0;
  }
}
