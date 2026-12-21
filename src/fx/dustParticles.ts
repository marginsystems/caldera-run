import * as THREE from 'three';
import type { CrawlerState } from '../sim/crawlerSim.ts';
import { WORLD_BOUNDS } from '../sim/worldLayout.ts';

interface DustParticle {
  alive: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  size0: number;
  size1: number;
  opacity: number;
  seed: number;
  spin: number;
  r: number;
  g: number;
  b: number;
}

/**
 * Filmic wispy turbulent Martian desert dust & Tidal Reef mist system:
 * - Domain-warped 3-octave FBM cloud shader with per-particle rotation & horizontal wind-shear
 *   completely destroys circular billboard silhouettes (ZERO smoke circles!)
 * - Subtle translucent ground-hugging ochre veil with sunlit upper-rim scattering
 * - Zero stationary idle puffs (only kicks up when wheels actively roll or impact terrain)
 */
export class ContactDustSystem {
  readonly points: THREE.Points;
  private readonly maxParticles = 420;
  private readonly particles: DustParticle[] = [];
  private readonly posAttr: THREE.BufferAttribute;
  private readonly colAttr: THREE.BufferAttribute;
  private readonly sizeAttr: THREE.BufferAttribute;
  private readonly alphaAttr: THREE.BufferAttribute;
  private readonly seedAttr: THREE.BufferAttribute;
  private cursor = 0;
  private spawnAccum = 0;

  constructor() {
    for (let i = 0; i < this.maxParticles; i++) {
      this.particles.push({
        alive: false, age: 0, life: 1,
        x: 0, y: -999, z: 0, vx: 0, vy: 0, vz: 0,
        size0: 1.5, size1: 6.5, opacity: 0,
        seed: Math.random() * 100.0,
        spin: (Math.random() - 0.5) * 0.55,
        r: 0.72, g: 0.58, b: 0.44,
      });
    }

    const geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(new Float32Array(this.maxParticles * 3), 3);
    this.colAttr = new THREE.BufferAttribute(new Float32Array(this.maxParticles * 3), 3);
    this.sizeAttr = new THREE.BufferAttribute(new Float32Array(this.maxParticles), 1);
    this.alphaAttr = new THREE.BufferAttribute(new Float32Array(this.maxParticles), 1);
    // x = current rotation rad, y = stable per-particle FBM noise seed, z = life fraction t [0..1]
    this.seedAttr = new THREE.BufferAttribute(new Float32Array(this.maxParticles * 3), 3);

    geo.setAttribute('position', this.posAttr);
    geo.setAttribute('aColor', this.colAttr);
    geo.setAttribute('aSize', this.sizeAttr);
    geo.setAttribute('aAlpha', this.alphaAttr);
    geo.setAttribute('aSeed', this.seedAttr);

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        attribute vec3 aSeed;
        uniform float uPixelRatio;
        varying vec3 vColor;
        varying float vAlpha;
        varying vec3 vSeed;
        void main() {
          vColor = aColor;
          vAlpha = aAlpha;
          vSeed = aSeed;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          float dist = max(-mv.z, 1.0);
          gl_PointSize = clamp((aSize * uPixelRatio * 440.0) / dist, 1.0, 260.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vAlpha;
        varying vec3 vSeed;

        float dHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }
        float dNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(dHash(i), dHash(i + vec2(1.0, 0.0)), u.x),
            mix(dHash(i + vec2(0.0, 1.0)), dHash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }
        float dFbm(vec2 p) {
          float v = 0.0;
          float a = 0.52;
          mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
          for (int i = 0; i < 3; i++) {
            v += a * dNoise(p);
            p = rot * p * 2.08 + vec2(3.7, 1.9);
            a *= 0.48;
          }
          return v;
        }

        void main() {
          if (vAlpha <= 0.001) discard;
          vec2 uv = gl_PointCoord - 0.5;
          // Gentle horizontal wind-sheared elongation (wide low-clinging Martian veil, NEVER round polka dots!)
          vec2 p = vec2(uv.x, uv.y * 1.38);
          float rad = length(p);
          if (rad >= 0.50) discard;

          // Per-particle slow organic rotation + domain-warped wispy turbulent FBM tendrils!
          float ang = vSeed.x;
          float ca = cos(ang), sa = sin(ang);
          vec2 rUv = mat2(ca, -sa, sa, ca) * (p * 3.1);
          vec2 seedOff = vec2(vSeed.y * 1.73, vSeed.y * 2.41);
          vec2 warp = vec2(
            dFbm(rUv + seedOff),
            dFbm(rUv + seedOff + vec2(5.2, -3.8))
          ) - 0.5;
          float n = dFbm(rUv + warp * 1.35 + seedOff * 0.5);

          // Erode wispy edges dynamically with age so clouds shred into fine air haze instead of round blobs!
          float erode = mix(0.24, 0.52, vSeed.z);
          float edgeMask = 1.0 - smoothstep(0.10, 0.49, rad + (0.5 - n) * 0.34);
          float wisp = smoothstep(erode, 0.84, n) * edgeMask;
          float alpha = wisp * wisp * vAlpha;
          if (alpha <= 0.002) discard;

          // Soft 3D volumetric sun-rim lighting: warmer ochre top lobe, darker grounded shadow bottom lobe!
          float sunGrad = clamp(0.55 - uv.y * 1.15 + (n - 0.45) * 0.45, 0.0, 1.0);
          vec3 col = mix(vColor * 0.58, vColor * 1.18, sunGrad);
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });

    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
  }

  private emit(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    isWater: boolean,
    isImpact: boolean,
  ): void {
    const p = this.particles[this.cursor]!;
    this.cursor = (this.cursor + 1) % this.maxParticles;

    p.alive = true;
    p.age = 0;
    p.life = (isWater ? 0.95 : 1.75) + Math.random() * 0.95;
    p.x = x + (Math.random() - 0.5) * 1.45;
    p.y = y + 0.24 + Math.random() * 0.32;
    p.z = z + (Math.random() - 0.5) * 1.45;
    p.vx = vx + (Math.random() - 0.5) * 2.0;
    p.vy = vy + (isWater ? 1.8 : 0.45) + Math.random() * 0.65;
    p.vz = vz + (Math.random() - 0.5) * 2.0;
    p.size0 = isImpact ? 2.4 : 1.75;
    p.size1 = isWater ? 5.6 : 7.8 + Math.random() * 3.2;
    // Whisper-subtle filmic Martian dust veil (NOT opaque grey balls!)
    p.opacity = isWater ? 0.24 : isImpact ? 0.23 : 0.165;
    p.seed = Math.random() * 62.8;
    p.spin = (Math.random() - 0.5) * 0.48;

    if (isWater) {
      p.r = 0.62;
      p.g = 0.84;
      p.b = 0.88;
    } else {
      // Muted warm Mars-dust ochre matching canyon floor shader so dust merges organically with terrain!
      const v = 0.88 + Math.random() * 0.20;
      p.r = 0.68 * v;
      p.g = 0.50 * v;
      p.b = 0.37 * v;
    }
  }

  reset(): void {
    this.spawnAccum = this.cursor = 0;
    for (const p of this.particles) p.alive = false;
    this.alphaAttr.array.fill(0);
    this.alphaAttr.needsUpdate = true;
  }

  shedFromHull(state: CrawlerState): void {
    // Short, downward wisps from the sill during hydraulic extension.
    const c = Math.cos(state.yaw), sn = Math.sin(state.yaw);
    for (const u of state.units) {
      const x = 2 * u.spec.side, z = u.spec.localZ;
      const p = this.particles[this.cursor]!;
      this.emit(state.x + c*x + sn*z, state.y - .55, state.z - sn*x + c*z,
        c*u.spec.side, -4.2, -sn*u.spec.side, false, false);
      p.size0 = .55;
      p.size1 = 3.6;
      p.opacity = .68;
      p.life = 1.45;
    }
  }

  drillDust(origin: THREE.Vector3, direction: THREE.Vector3) {
    const p = this.particles[this.cursor]!;
    this.cursor = (this.cursor+1) % this.maxParticles;
    const velocity = .18 + Math.random()*.45;
    p.alive = true;
    p.age = 0;
    p.life = .45 + Math.random()*.52;
    p.x = origin.x;
    p.y = origin.y;
    p.z = origin.z;
    p.vx = direction.x*velocity + .10;
    p.vy = direction.y*velocity + .19 + .32*Math.random();
    p.vz = direction.z*velocity;
    p.size0 = .12;
    p.size1 = .62 + .45*Math.random();
    p.opacity = .50;
    p.seed = Math.random()*62.8;
    p.spin = Math.random()*2-1;
    const shade = .65 + Math.random()*.38;
    p.r = .64*shade;
    p.g = .47*shade;
    p.b = .35*shade;
  }

  update(state: CrawlerState, dt: number): void {
    const speed = Math.abs(state.forwardSpeed);
    // Gate steady dust strictly on rolling motion (> 1.8 m/s) so idling produces zero weird smoke circles!
    const rate = speed > 1.8 ? Math.min(34, (speed - 1.5) * 7.5) : 0;
    this.spawnAccum += rate * dt;

    while (this.spawnAccum >= 1) {
      this.spawnAccum -= 1;
      const u = state.units[Math.floor(Math.random() * state.units.length)]!;
      if (!u.grounded) continue;
      const inWater = u.contactY <= WORLD_BOUNDS.waterY + 0.25 && u.contactZ < -112 && u.contactZ > -174;
      this.emit(
        u.contactX,
        u.contactY,
        u.contactZ,
        -state.vx * 0.26 + u.spec.side * 0.95,
        0.22 + speed * 0.032,
        -state.vz * 0.26,
        inWater,
        false,
      );
    }

    // Subtle ground-hug impact dust veil when a wheel lands hard from airborne droop
    for (const u of state.units) {
      if (u.impact > 0.45) {
        const inWater = u.contactY <= WORLD_BOUNDS.waterY + 0.25 && u.contactZ < -112 && u.contactZ > -174;
        this.emit(u.contactX, u.contactY, u.contactZ, (Math.random() - 0.5) * 2.4, 0.85, (Math.random() - 0.5) * 2.4, inWater, true);
      }
    }

    const pArr = this.posAttr.array as Float32Array;
    const cArr = this.colAttr.array as Float32Array;
    const sArr = this.sizeAttr.array as Float32Array;
    const aArr = this.alphaAttr.array as Float32Array;
    const seedArr = this.seedAttr.array as Float32Array;

    for (let i = 0; i < this.maxParticles; i++) {
      const p = this.particles[i]!;
      if (!p.alive) {
        aArr[i] = 0;
        continue;
      }
      p.age += dt;
      if (p.age >= p.life) {
        p.alive = false;
        aArr[i] = 0;
        continue;
      }

      const t = p.age / p.life;
      const dragXZ = Math.exp(-1.7 * dt);
      p.vx *= dragXZ;
      p.vz *= dragXZ;
      p.vy *= Math.exp(-1.5 * dt);
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;

      const fadeIn = Math.min(1, t * 4.2);
      const fadeOut = Math.pow(1 - t, 2.35);

      pArr[i * 3] = p.x;
      pArr[i * 3 + 1] = p.y;
      pArr[i * 3 + 2] = p.z;
      cArr[i * 3] = p.r;
      cArr[i * 3 + 1] = p.g;
      cArr[i * 3 + 2] = p.b;
      sArr[i] = p.size0 + (p.size1 - p.size0) * Math.pow(t, 0.62);
      aArr[i] = p.opacity * fadeIn * fadeOut;
      seedArr[i * 3] = p.seed + p.age * p.spin;
      seedArr[i * 3 + 1] = p.seed;
      seedArr[i * 3 + 2] = t;
    }

    this.posAttr.needsUpdate = true;
    this.colAttr.needsUpdate = true;
    this.sizeAttr.needsUpdate = true;
    this.alphaAttr.needsUpdate = true;
    this.seedAttr.needsUpdate = true;
  }
}
