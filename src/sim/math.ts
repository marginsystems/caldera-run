export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function wrapAngle(a: number): number {
  let r = (a + Math.PI) % (Math.PI * 2);
  if (r < 0) r += Math.PI * 2;
  return r - Math.PI;
}

export function hash2(ix: number, iz: number): number {
  let n = (ix * 374761393 + iz * 668265263) | 0;
  n = ((n ^ (n >>> 13)) * 1274126177) | 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

export function valueNoise2(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uz);
}

export function fbm2(x: number, z: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise2(x * freq, z * freq) * amp;
    norm += amp;
    freq *= 2.03;
    amp *= 0.5;
    // Domain rotation per octave to eliminate grid axis alignment
    const nx = x * 0.8 - z * 0.6;
    const nz = x * 0.6 + z * 0.8;
    x = nx;
    z = nz;
  }
  return sum / norm;
}

export function ridgedFbm2(x: number, z: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  let weight = 1;
  for (let i = 0; i < octaves; i++) {
    const n = valueNoise2(x * freq, z * freq);
    let r = 1 - Math.abs(n * 2 - 1);
    r = r * r * weight;
    weight = clamp(r * 1.45, 0.25, 1.0);
    sum += r * amp;
    norm += amp;
    freq *= 2.11;
    amp *= 0.48;
    const nx = x * 0.8 - z * 0.6;
    const nz = x * 0.6 + z * 0.8;
    x = nx;
    z = nz;
  }
  return sum / norm;
}

export interface SpringAxis {
  x: number;
  v: number;
}

export function stepSpring(axis: SpringAxis, goal: number, frequency: number, damping: number, dt: number): void {
  const decay = frequency * damping;
  const disc = Math.max(0.001, 1 - damping * damping);
  const omega = frequency * Math.sqrt(disc);
  const disp = axis.x - goal;
  const tan = (axis.v + decay * disp) / omega;
  const c = Math.cos(omega * dt);
  const s = Math.sin(omega * dt);
  const env = Math.exp(-decay * dt);
  const rem = disp * c + tan * s;
  axis.x = goal + env * rem;
  axis.v = env * (omega * (tan * c - disp * s) - decay * rem);
}
