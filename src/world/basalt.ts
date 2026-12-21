import * as THREE from 'three';
import {fbm2} from '../sim/math.ts';

export const buildSculptedBasaltRockGeo = (): THREE.BufferGeometry => {
    const raw = new THREE.IcosahedronGeometry(0.45, 2);
    const posR = raw.attributes['position']!;
    for (let i = 0; i < posR.count; i++) {
      let vx = posR.getX(i);
      let vy = posR.getY(i);
      let vz = posR.getZ(i);
      const len = Math.hypot(vx, vy, vz) || 1;
      const nx = vx / len, ny = vy / len, nz = vz / len;
      // Natural angular basalt cleavage planes + strata grooves + flared broad skirt base!
      const ridge = 1.0 - Math.abs(fbm2(nx * 2.6 + nz * 1.4, ny * 2.8 - nx * 1.1, 2) * 2.0 - 1.0);
      const strata = Math.sin(ny * 7.5 + nx * 2.2) * 0.06;
      const flare = ny < 0.0 ? 1.0 + (-ny) * 0.32 : 1.0 - ny * 0.08;
      const rScale = (0.82 + ridge * 0.32 + strata) * flare;
      // Flatten underside slightly so every outcrop seats solidly into volcanic sand
      const yFlat = vy < -0.22 ? -0.22 + (vy + 0.22) * 0.35 : vy;
      posR.setXYZ(i, vx * rScale, yFlat * rScale, vz * rScale);
    }
    raw.computeVertexNormals();
    return raw;
  };
