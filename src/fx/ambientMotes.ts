import * as THREE from 'three';

/**
 * 1-draw-call sunlit drifting volcanic dust & Spillway Gallery air motes
 * wrapping seamlessly around the crawler (pure Afterlight atmosphere in volumetric skylight shafts!).
 */
export class AmbientMotesSystem {
  readonly points: THREE.Points;
  private readonly material: THREE.ShaderMaterial;

  constructor(count = 320) {
    const pos = new Float32Array(count * 3);
    const seed = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 48;
      pos[i * 3 + 1] = Math.random() * 16;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 48;
      seed[i * 3] = Math.random() * Math.PI * 2;
      seed[i * 3 + 1] = 0.5 + Math.random() * 1.4;
      seed[i * 3 + 2] = 0.65 + Math.random() * 1.25;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 3));

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uCenter: { value: new THREE.Vector3() },
        uTime: { value: 0 },
        uColor: { value: new THREE.Color(1.0, 0.86, 0.64) },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 1.5) },
      },
      vertexShader: `
        attribute vec3 aSeed;
        uniform vec3 uCenter;
        uniform float uTime;
        uniform float uPixelRatio;
        varying float vAlpha;
        void main() {
          vec3 box = vec3(48.0, 16.0, 48.0);
          vec3 drift = vec3(
            sin(uTime * 0.25 * aSeed.y + aSeed.x) * 1.8,
            uTime * 0.22 * aSeed.y,
            cos(uTime * 0.21 * aSeed.y + aSeed.x) * 1.8
          );
          vec3 rel = mod(position + drift - uCenter + box * 0.5, box) - box * 0.5;
          vec3 wp = uCenter + rel;
          float edgeFade = 1.0 - smoothstep(14.0, 23.5, length(rel.xz));
          float shimmer = 0.55 + 0.45 * sin(uTime * 1.8 * aSeed.y + aSeed.x * 3.0);
          vAlpha = edgeFade * shimmer * 0.34;
          vec4 mv = modelViewMatrix * vec4(wp, 1.0);
          gl_PointSize = clamp((aSeed.z * uPixelRatio * 48.0) / max(-mv.z, 1.5), 1.0, 8.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        varying float vAlpha;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          if (d > 0.5) discard;
          float glow = smoothstep(0.5, 0.05, d);
          gl_FragColor = vec4(uColor * 1.35, glow * vAlpha);
        }
      `,
    });

    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
  }

  update(centerX: number, centerY: number, centerZ: number, time: number): void {
    this.material.uniforms['uCenter']!.value.set(centerX, centerY + 3.5, centerZ);
    this.material.uniforms['uTime']!.value = time;
  }
}
