import { fieldFinish } from './fieldFinish.ts';
import { REMIX } from '../remix.config.ts';
import * as THREE from 'three';
import type { CalderaBounceSidecar } from '../gi/calderaBounce.ts';

// Matches the two sloping lab panels in cad/build_service_kit.py.
const slope = Math.atan2(0.64, 0.70);
const labelOffset = 0.088 + 0.006;

// Both shoulder panels share a 1K print sheet. Keep the small type inside
// the edge gutters so the other plate can't bleed in through the mip chain.
function missionPlates(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1024;
  const c = canvas.getContext('2d')!;
  const accent = '#' + REMIX.colors.hullAccent.toString(16).padStart(6,'0');
  for (const aft of [true, false]) {
    c.save();
    if (!aft) c.translate(0,512);
    c.fillStyle = aft ? '#17272e' : '#0a5964';
    c.fillRect(0,0,1024,512);
    c.fillStyle = accent;
    c.fillRect(0,0,33,512);
    c.fillStyle = '#fff7df';
    c.font = '900 476px Arial, sans-serif';
    c.fillText(aft ? '07' : 'CR', 57, 420, 562);
    c.font = 'bold 78px monospace';
    c.fillText(aft ? 'LAB' : 'EXO', 665, 314);
    c.font = 'bold 39px monospace';
    c.fillText(aft ? 'SAMPLE 02' : 'SURVEY 04', 667, 389);
    c.fillRect(665, 419, 278, 9);

    // Caldera rim mark, keyed to the vermilion wrap over each fan bay.
    c.fillStyle = accent;
    c.beginPath();
    c.moveTo(659,194);
    c.lineTo(745,79);
    c.lineTo(792,126);
    c.lineTo(855,59);
    c.lineTo(948,194);
    c.lineTo(876,194);
    c.lineTo(849,149);
    c.lineTo(791,199);
    c.lineTo(746,158);
    c.lineTo(722,194);
    c.closePath();
    c.fill();
    c.restore();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 16;
  return texture;
}

export function fitServiceKit(hull: THREE.Group, kit: THREE.Group, bounce: CalderaBounceSidecar): void {
  const satin = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.68, metalness: 0.22 });
  fieldFinish(satin, 'metal');
  bounce.patch(satin);
  kit.traverse((part) => {
    if (!(part instanceof THREE.Mesh)) return;
    part.material = satin;
    part.receiveShadow = true;
  });
  hull.add(kit);

  const paint = new THREE.MeshStandardMaterial({map: missionPlates(),roughness:.53});
  fieldFinish(paint, 'paint');
  bounce.patch(paint);
  for (const z of [-2.125, 2.125]) {
    const plate = new THREE.PlaneGeometry(1.04, .52);
    const uv = plate.getAttribute('uv');
    for (let i = 0; i < uv.count; ++i) uv.setY(i, (z < 0 ? .5 : 0) + uv.getY(i) * .5);
    for (const side of [-1, 1]) {
      const label = new THREE.Mesh(plate, paint);
      label.position.set(side * (1.64 + labelOffset * Math.cos(slope)), 1.67 + labelOffset * Math.sin(slope), z);
      label.rotation.set(0, side * Math.PI / 2, side * slope, 'ZYX');
      label.receiveShadow = true;
      hull.add(label);
    }
  }
}
