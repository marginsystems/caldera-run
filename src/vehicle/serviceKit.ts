import * as THREE from 'three';
import type { CalderaBounceSidecar } from '../gi/calderaBounce.ts';

// Matches the two sloping lab panels in cad/build_service_kit.py.
const slope = Math.atan2(0.64, 0.70);
const labelOffset = 0.088 + 0.006;

function missionPlate(aft: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = aft ? '#252d31' : '#105360';
  ctx.fillRect(0, 0, 1024, 512);
  ctx.fillStyle = '#f5f1de';
  ctx.font = '900 442px Arial, sans-serif';
  ctx.fillText(aft ? '07' : 'CR', 32, 410, 600);
  ctx.font = 'bold 64px monospace';
  ctx.fillText(aft ? 'LAB' : 'EXO', 668, 276);
  ctx.font = 'bold 38px monospace';
  ctx.fillText(aft ? 'SAMPLE 02' : 'SURVEY 04', 668, 343);
  ctx.fillRect(668, 380, 275, 22);
  ctx.fillStyle = '#ff5626';
  for (let i = 0; i < 3; i++) {
    const x = 662 + 94 * i;
    ctx.beginPath();
    ctx.moveTo(x, 175);
    ctx.lineTo(x + 54, 74);
    ctx.lineTo(x + 119, 74);
    ctx.lineTo(x + 65, 175);
    ctx.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

export function fitServiceKit(hull: THREE.Group, kit: THREE.Group, bounce: CalderaBounceSidecar): void {
  const satin = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.68, metalness: 0.22 });
  bounce.patch(satin);
  kit.traverse((part) => {
    if (!(part instanceof THREE.Mesh)) return;
    part.material = satin;
    part.receiveShadow = true;
  });
  hull.add(kit);

  const plate = new THREE.PlaneGeometry(1.04, 0.52);
  for (const z of [-2.125, 2.125]) {
    const paint = new THREE.MeshStandardMaterial({ map: missionPlate(z < 0), roughness: 0.8 });
    bounce.patch(paint);
    for (const side of [-1, 1]) {
      const label = new THREE.Mesh(plate, paint);
      label.position.set(side * (1.64 + labelOffset * Math.cos(slope)), 1.67 + labelOffset * Math.sin(slope), z);
      label.rotation.set(0, side * Math.PI / 2, side * slope, 'ZYX');
      label.receiveShadow = true;
      hull.add(label);
    }
  }
}
