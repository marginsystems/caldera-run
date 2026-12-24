import * as THREE from 'three';

function seededRand(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s * 1664525 + 1013904223) | 0;
    return ((s >>> 0) % 100000) / 100000;
  };
}

export interface PbrTextureSet {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

let halfSize = false;
/** Phones hold the painted maps at half size. Call this before the first map is painted. */
export function useHalfSizeMaps(): void { halfSize = true; }

function half(canvas: HTMLCanvasElement): HTMLCanvasElement {
  const small = document.createElement('canvas');
  small.width = canvas.width / 2;
  small.height = canvas.height / 2;
  small.getContext('2d')!.drawImage(canvas, 0, 0, small.width, small.height);
  return small;
}

function finalizeTex(canvas: HTMLCanvasElement, isColor: boolean, repeatX = 1, repeatY = 1): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(halfSize ? half(canvas) : canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 16;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Weathered off-white / slate-grey industrial armored hull plating
 * with panel seams, rivets, grime streaks, edge chipping, and signal-orange/teal livery.
 */
export function createHullTextures(): PbrTextureSet {
  const size = 1024;
  const colC = document.createElement('canvas');
  const rghC = document.createElement('canvas');
  const bmpC = document.createElement('canvas');
  colC.width = rghC.width = bmpC.width = size;
  colC.height = rghC.height = bmpC.height = size;

  const c = colC.getContext('2d')!;
  const r = rghC.getContext('2d')!;
  const b = bmpC.getContext('2d')!;
  const rand = seededRand(4207);

  // Base chalky off-white military primer
  c.fillStyle = '#c8cbc4';
  c.fillRect(0, 0, size, size);
  r.fillStyle = '#c4c4c4'; // ~0.77 roughness
  r.fillRect(0, 0, size, size);
  b.fillStyle = '#808080';
  b.fillRect(0, 0, size, size);

  // Panel grid with slight per-panel tonal variation (classic sci-fi heavy hardware read)
  const cols = 8;
  const rows = 4;
  const pw = size / cols;
  const ph = size / rows;
  const tones = ['#cfd2cb', '#bfc3bc', '#d6d8d2', '#b2b7b0', '#c4c8c0'];

  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const x = gx * pw;
      const y = gy * ph;
      // Subtle camo-like contrast bands across hull length
      const bandShift = (gx === 2 || gx === 5) ? '#9aa09a' : tones[Math.floor(rand() * tones.length)]!;
      c.fillStyle = bandShift;
      c.fillRect(x + 2, y + 2, pw - 4, ph - 4);

      // Slight roughness variation per plate
      const rv = Math.floor(175 + rand() * 48);
      r.fillStyle = `rgb(${rv},${rv},${rv})`;
      r.fillRect(x + 2, y + 2, pw - 4, ph - 4);

      // Recessed dark panel seams
      c.strokeStyle = 'rgba(26,28,30,0.75)';
      c.lineWidth = 3;
      c.strokeRect(x + 1.5, y + 1.5, pw - 3, ph - 3);
      b.strokeStyle = '#282828';
      b.lineWidth = 4;
      b.strokeRect(x + 1.5, y + 1.5, pw - 3, ph - 3);

      // Highlighted bevel edge beside seam
      b.strokeStyle = '#b4b4b4';
      b.lineWidth = 1.5;
      b.strokeRect(x + 4.5, y + 4.5, pw - 9, ph - 9);

      // Rivets along top/bottom of each plate
      for (let rx = x + 12; rx < x + pw - 8; rx += 22) {
        for (const ry of [y + 10, y + ph - 10]) {
          c.fillStyle = 'rgba(42,46,48,0.55)';
          c.beginPath();
          c.arc(rx, ry, 2.2, 0, Math.PI * 2);
          c.fill();
          b.fillStyle = '#d8d8d8';
          b.beginPath();
          b.arc(rx, ry, 2.0, 0, Math.PI * 2);
          b.fill();
        }
      }
    }
  }

  // Signal-orange/red diagonal industrial stripes (matches Basalt Run visual pop!)
  c.save();
  c.fillStyle = '#df3f1f';
  c.beginPath();
  c.moveTo(150, 0); c.lineTo(205, 0); c.lineTo(135, size); c.lineTo(80, size);
  c.closePath();
  c.fill();

  // Secondary thin white gap + narrow red pin-stripe
  c.fillStyle = '#df3f1f';
  c.beginPath();
  c.moveTo(222, 0); c.lineTo(240, 0); c.lineTo(170, size); c.lineTo(152, size);
  c.closePath();
  c.fill();

  // Muted industrial teal accent band toward mid-hull
  c.fillStyle = '#257d7d';
  c.fillRect(580, 0, 38, size);

  // Lower dark skirt grime & yellow/black hazard bar
  const grimeGrad = c.createLinearGradient(0, size * 0.65, 0, size);
  grimeGrad.addColorStop(0, 'rgba(38,34,28,0.0)');
  grimeGrad.addColorStop(0.55, 'rgba(44,38,30,0.42)');
  grimeGrad.addColorStop(1, 'rgba(30,27,23,0.78)');
  c.fillStyle = grimeGrad;
  c.fillRect(0, size * 0.65, size, size * 0.35);

  // Hazard stripe strip along lower sill
  c.save();
  c.beginPath();
  c.rect(420, size * 0.78, 220, 22);
  c.clip();
  c.fillStyle = '#d49d2a';
  c.fillRect(420, size * 0.78, 220, 22);
  c.fillStyle = '#222425';
  for (let hx = 400; hx < 660; hx += 24) {
    c.beginPath();
    c.moveTo(hx, size * 0.78);
    c.lineTo(hx + 12, size * 0.78);
    c.lineTo(hx + 2, size * 0.78 + 22);
    c.lineTo(hx - 10, size * 0.78 + 22);
    c.closePath();
    c.fill();
  }
  c.restore();

  // Crisp stenciled industrial unit numbers
  c.fillStyle = 'rgba(244,244,240,0.92)';
  c.font = '900 84px ui-monospace, SFMono-Regular, Menlo, monospace';
  c.fillText('07', 260, 420);
  c.fillStyle = 'rgba(220,62,32,0.92)';
  c.font = '800 42px ui-monospace, SFMono-Regular, Menlo, monospace';
  c.fillText('CR-07', 655, 380);
  c.fillStyle = 'rgba(34,38,40,0.65)';
  c.font = '700 20px ui-monospace, SFMono-Regular, Menlo, monospace';
  c.fillText('HEAVY TERRANE UNIT // CALDERA DIV.', 655, 412);
  c.restore();

  // Weathering: fine rust/oil streaks, scratches & dust speckles
  for (let i = 0; i < 420; i++) {
    const sx = rand() * size;
    const sy = rand() * size;
    const len = 18 + rand() * 80;
    c.strokeStyle = rand() > 0.45 ? 'rgba(65,52,38,0.16)' : 'rgba(130,96,60,0.14)';
    c.lineWidth = 1 + rand() * 2.5;
    c.beginPath();
    c.moveTo(sx, sy);
    c.lineTo(sx + (rand() - 0.5) * 4, sy + len);
    c.stroke();
  }

  for (let i = 0; i < 2400; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const s = 1 + rand() * 3.5;
    const dark = rand() > 0.35;
    c.fillStyle = dark ? 'rgba(34,34,34,0.22)' : 'rgba(210,192,162,0.18)';
    c.fillRect(x, y, s, s);
    if (dark) {
      r.fillStyle = 'rgba(95,95,95,0.45)'; // Bare metal chip = smoother specular glint!
      r.fillRect(x, y, s, s);
    }
  }

  const map = finalizeTex(colC, true);
  const roughnessMap = finalizeTex(rghC, false);
  const bumpMap = finalizeTex(bmpC, false);
  for (const t of [map, roughnessMap, bumpMap]) {
    t.wrapS = THREE.ClampToEdgeWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
  }
  return { map, roughnessMap, bumpMap };
}

/** Heavy blocky off-road vulcanized rubber tread texture with dust packed in grooves */
export function createTreadTextures(): PbrTextureSet {
  const w = 512, h = 512;
  const colC = document.createElement('canvas');
  const rghC = document.createElement('canvas');
  const bmpC = document.createElement('canvas');
  colC.width = rghC.width = bmpC.width = w;
  colC.height = rghC.height = bmpC.height = h;

  const c = colC.getContext('2d')!;
  const r = rghC.getContext('2d')!;
  const b = bmpC.getContext('2d')!;

  // Dusty sand-packed tread groove base
  c.fillStyle = '#4e473b';
  c.fillRect(0, 0, w, h);
  r.fillStyle = '#ececec';
  r.fillRect(0, 0, w, h);
  b.fillStyle = '#202020';
  b.fillRect(0, 0, w, h);

  // Staggered chunky off-road rubber lug blocks
  const rows = 16;
  const rh = h / rows;
  for (let i = 0; i < rows; i++) {
    const y = i * rh;
    const shift = (i % 2) * 14;
    // Left, center, right heavy chevron blocks
    const blocks = [
      [18 + shift, y + 3, 138, rh - 7],
      [182 - shift * 0.5, y + 3, 148, rh - 7],
      [356 - shift, y + 3, 138, rh - 7],
    ];
    for (const [bx, by, bw, bh] of blocks) {
      c.fillStyle = '#262728';
      c.fillRect(bx!, by!, bw!, bh!);
      c.strokeStyle = '#3a3b39';
      c.lineWidth = 2;
      c.strokeRect(bx! + 2, by! + 2, bw! - 4, bh! - 4);
      r.fillStyle = '#b4b4b4';
      r.fillRect(bx!, by!, bw!, bh!);
      b.fillStyle = '#dcdcdc';
      b.fillRect(bx!, by!, bw!, bh!);
    }
  }

  return {
    map: finalizeTex(colC, true, 1, 3),
    roughnessMap: finalizeTex(rghC, false, 1, 3),
    bumpMap: finalizeTex(bmpC, false, 1, 3),
  };
}

/** Brutalist weathered board-formed concrete for Spillway Gallery walls, ribs & Outpost */
export function createConcreteTextures(): PbrTextureSet {
  const size = 512;
  const colC = document.createElement('canvas');
  const rghC = document.createElement('canvas');
  const bmpC = document.createElement('canvas');
  colC.width = rghC.width = bmpC.width = size;
  colC.height = rghC.height = bmpC.height = size;

  const c = colC.getContext('2d')!;
  const r = rghC.getContext('2d')!;
  const b = bmpC.getContext('2d')!;
  const rand = seededRand(8821);

  c.fillStyle = '#7e7c76';
  c.fillRect(0, 0, size, size);
  r.fillStyle = '#d8d8d8';
  r.fillRect(0, 0, size, size);
  b.fillStyle = '#808080';
  b.fillRect(0, 0, size, size);

  // Horizontal poured concrete formwork seams + tie holes
  const planks = 8;
  const ph = size / planks;
  for (let i = 0; i < planks; i++) {
    const y = i * ph;
    const tone = Math.floor(114 + rand() * 24);
    c.fillStyle = `rgb(${tone},${tone - 2},${tone - 6})`;
    c.fillRect(0, y, size, ph);
    c.fillStyle = 'rgba(28,28,28,0.45)';
    c.fillRect(0, y, size, 3);
    b.fillStyle = '#303030';
    b.fillRect(0, y, size, 3);

    // Formwork tie-rod sockets
    for (let tx = 48; tx < size; tx += 128) {
      c.fillStyle = 'rgba(25,24,22,0.65)';
      c.beginPath();
      c.arc(tx, y + ph * 0.5, 4.5, 0, Math.PI * 2);
      c.fill();
      b.fillStyle = '#181818';
      b.beginPath();
      b.arc(tx, y + ph * 0.5, 5, 0, Math.PI * 2);
      b.fill();
    }
  }

  // Vertical moisture & rust runoff streaks
  for (let i = 0; i < 140; i++) {
    const x = rand() * size;
    const y = rand() * size * 0.6;
    const h = 80 + rand() * 260;
    c.fillStyle = rand() > 0.35 ? 'rgba(55,52,46,0.14)' : 'rgba(128,74,38,0.13)';
    c.fillRect(x, y, 2 + rand() * 7, h);
  }

  // Surface aggregate grit
  for (let i = 0; i < 4000; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const g = Math.floor(90 + rand() * 80);
    b.fillStyle = `rgb(${g},${g},${g})`;
    b.fillRect(x, y, 2, 2);
  }

  return {
    map: finalizeTex(colC, true, 3, 2),
    roughnessMap: finalizeTex(rghC, false, 3, 2),
    bumpMap: finalizeTex(bmpC, false, 3, 2),
  };
}

/**
 * Seamless 1024x1024 high-frequency weathered industrial armor texture set
 * designed for object-space triplanar projection across Cycles-baked GLBs:
 * - map: fine brushed steel grain, vertical oil/rain grime streaks, rivet rows, chipped dark paint flecks
 * - roughnessMap: matte dust vs satin military primer vs glossy chipped bare metal
 */
export function createWeatheredArmorDetailMaps(): { map: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture } {
  const size = 1024;
  const colC = document.createElement('canvas');
  const rghC = document.createElement('canvas');
  colC.width = rghC.width = size;
  colC.height = rghC.height = size;

  const c = colC.getContext('2d')!;
  const r = rghC.getContext('2d')!;
  const rand = seededRand(7703);

  // Neutral white base (multiplied over each Blender GLB material's PBR Base Color!)
  c.fillStyle = '#f2f1ec';
  c.fillRect(0, 0, size, size);
  r.fillStyle = '#c8c8c8';
  r.fillRect(0, 0, size, size);

  // 1) Subtle broad mottled tonal weathering clouds (eliminates flat plastic CGI look!)
  for (let i = 0; i < 180; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rad = 32 + rand() * 110;
    const dark = rand() > 0.42;
    const g = c.createRadialGradient(x, y, 2, x, y, rad);
    g.addColorStop(0, dark ? 'rgba(62,56,48,0.16)' : 'rgba(255,252,244,0.12)');
    g.addColorStop(1, 'rgba(128,128,128,0.0)');
    c.fillStyle = g;
    c.fillRect(x - rad, y - rad, rad * 2, rad * 2);

    const rg = r.createRadialGradient(x, y, 2, x, y, rad);
    rg.addColorStop(0, dark ? 'rgba(235,235,235,0.22)' : 'rgba(140,140,140,0.18)');
    rg.addColorStop(1, 'rgba(180,180,180,0.0)');
    r.fillStyle = rg;
    r.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }

  // 2) Fine riveted sub-panel grid lines & fastener dots
  const step = 256;
  c.strokeStyle = 'rgba(38,40,42,0.34)';
  c.lineWidth = 2;
  for (let g = 0; g < size; g += step) {
    c.beginPath();
    c.moveTo(0, g + 1);
    c.lineTo(size, g + 1);
    c.stroke();
    c.beginPath();
    c.moveTo(g + 1, 0);
    c.lineTo(g + 1, size);
    c.stroke();
    for (let k = 24; k < size; k += 42) {
      c.fillStyle = 'rgba(34,36,38,0.44)';
      c.beginPath();
      c.arc(k, g + 14, 2.2, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = 'rgba(255,255,255,0.38)';
      c.beginPath();
      c.arc(k - 0.8, g + 13.2, 1.1, 0, Math.PI * 2);
      c.fill();
    }
  }

  // 3) Vertical oil / rust / rain runoff streaks (signature Basalt Run heavy hardware grit!)
  for (let i = 0; i < 620; i++) {
    const sx = rand() * size;
    const sy = rand() * size;
    const len = 28 + rand() * 165;
    const w = 1.0 + rand() * 3.8;
    const grad = c.createLinearGradient(sx, sy, sx, sy + len);
    const rusty = rand() > 0.55;
    grad.addColorStop(0, rusty ? 'rgba(84,56,34,0.32)' : 'rgba(38,40,42,0.28)');
    grad.addColorStop(0.65, rusty ? 'rgba(92,64,40,0.12)' : 'rgba(42,44,46,0.10)');
    grad.addColorStop(1, 'rgba(60,55,48,0.0)');
    c.fillStyle = grad;
    c.fillRect(sx, sy, w, len);
  }

  // 4) Fine horizontal brushed steel & micro-scratch abrasion + chipped bare metal flecks
  for (let i = 0; i < 4200; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const s = 1 + rand() * 3.2;
    const isChip = rand() > 0.62;
    c.fillStyle = isChip ? 'rgba(46,48,50,0.38)' : 'rgba(206,190,164,0.22)';
    c.fillRect(x, y, s * (1 + rand() * 1.4), s * 0.7);
    if (isChip) {
      r.fillStyle = 'rgba(72,72,72,0.62)'; // Chipped bare metal catches crisp grazing sun!
      r.fillRect(x, y, s * 1.3, s);
    }
  }

  // 5) Soft anti-aliased micro-scratches (zero sub-pixel grazing-angle shimmer!)
  for (let i = 0; i < 320; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const ang = (rand() - 0.5) * 1.1;
    const len = 10 + rand() * 34;
    c.strokeStyle = rand() > 0.45 ? 'rgba(232,232,226,0.14)' : 'rgba(32,34,36,0.22)';
    c.lineWidth = 1.6 + rand() * 1.0;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    c.stroke();
  }

  return {
    map: finalizeTex(colC, true, 1, 1),
    roughnessMap: finalizeTex(rghC, false, 1, 1),
  };
}

/**
 * Seamless 1024x1024 high-resolution volcanic basalt rock & wind-rippled ochre sand detail textures
 * (world-space triplanar projected on terrain -> eliminates 50cm stretched pixels on steep slopes!)
 */
export function createTerrainRockDetailMaps(): { rockDetail: THREE.CanvasTexture; sandDetail: THREE.CanvasTexture } {
  const size = 1024;
  const rockC = document.createElement('canvas');
  const sandC = document.createElement('canvas');
  rockC.width = sandC.width = size;
  rockC.height = sandC.height = size;

  const rc = rockC.getContext('2d')!;
  const sc = sandC.getContext('2d')!;
  const rand = seededRand(5150);

  // Craggy fractured dark volcanic basalt grain + angular mineral facets
  rc.fillStyle = '#808080';
  rc.fillRect(0, 0, size, size);
  for (let i = 0; i < 2400; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rw = 8 + rand() * 54;
    const rh = 4 + rand() * 22;
    const v = Math.floor(38 + rand() * 175);
    rc.save();
    rc.translate(x, y);
    rc.rotate((rand() - 0.5) * 1.4);
    rc.fillStyle = `rgba(${v},${v},${v},0.34)`;
    rc.fillRect(-rw * 0.5, -rh * 0.5, rw, rh);
    rc.restore();
  }
  // Fine fracture cracks
  for (let i = 0; i < 420; i++) {
    let x = rand() * size;
    let y = rand() * size;
    rc.strokeStyle = `rgba(18,18,20,${0.25 + rand() * 0.35})`;
    rc.lineWidth = 1 + rand() * 2.2;
    rc.beginPath();
    rc.moveTo(x, y);
    for (let s = 0; s < 4; s++) {
      x += (rand() - 0.5) * 42;
      y += (rand() - 0.5) * 32;
      rc.lineTo(x, y);
    }
    rc.stroke();
  }
  for (let i = 0; i < 12000; i++) {
    const v = Math.floor(24 + rand() * 210);
    rc.fillStyle = `rgba(${v},${v},${v},0.32)`;
    rc.fillRect(rand() * size, rand() * size, 2, 2);
  }

  // Fine powdery windblown desert sand + tiny basalt gravel flecks
  sc.fillStyle = '#828282';
  sc.fillRect(0, 0, size, size);
  for (let y = 0; y < size; y += 3) {
    const wave = Math.sin((y / size) * Math.PI * 24) * 26;
    const v = Math.floor(128 + wave);
    sc.fillStyle = `rgba(${v},${v},${v},0.42)`;
    sc.fillRect(0, y, size, 3);
  }
  for (let i = 0; i < 10000; i++) {
    const dark = rand() > 0.55;
    const v = dark ? Math.floor(45 + rand() * 55) : Math.floor(155 + rand() * 75);
    sc.fillStyle = `rgba(${v},${v},${v},0.28)`;
    sc.fillRect(rand() * size, rand() * size, 2, 2);
  }

  return {
    rockDetail: finalizeTex(rockC, false, 1, 1),
    sandDetail: finalizeTex(sandC, false, 1, 1),
  };
}

/** High-frequency basalt rock & windblown sand detail bump texture */
export function createTerrainDetailTexture(): THREE.CanvasTexture {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const rand = seededRand(1337);
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);

  // Layered angular basalt striations + micro gravel grit
  for (let i = 0; i < 900; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rw = 6 + rand() * 34;
    const rh = 3 + rand() * 14;
    const v = Math.floor(70 + rand() * 115);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate((rand() - 0.5) * 0.9);
    ctx.fillStyle = `rgba(${v},${v},${v},0.35)`;
    ctx.fillRect(-rw * 0.5, -rh * 0.5, rw, rh);
    ctx.restore();
  }
  for (let i = 0; i < 4500; i++) {
    const v = Math.floor(40 + rand() * 180);
    ctx.fillStyle = `rgba(${v},${v},${v},0.3)`;
    ctx.fillRect(rand() * size, rand() * size, 2, 2);
  }
  return finalizeTex(c, false, 24, 36);
}

/** Soft radial smoke/dust cloud sprite texture */
export function createDustSpriteTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const rand = seededRand(909);

  ctx.clearRect(0, 0, size, size);
  for (let i = 0; i < 16; i++) {
    const ox = size * 0.5 + (rand() - 0.5) * 26;
    const oy = size * 0.5 + (rand() - 0.5) * 26;
    const rad = 26 + rand() * 28;
    const grad = ctx.createRadialGradient(ox, oy, 2, ox, oy, rad);
    grad.addColorStop(0, 'rgba(255,255,255,0.28)');
    grad.addColorStop(0.55, 'rgba(255,255,255,0.11)');
    grad.addColorStop(1, 'rgba(255,255,255,0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
