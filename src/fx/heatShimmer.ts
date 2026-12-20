import * as THREE from 'three';

/**
 * Futuristic RTG / Fusion-Electric Engine Thermal Heat Shimmer:
 * - Zero blurry 3D smudge planes over the hull roof (eliminates rear-deck haze & armor shimmer!)
 * - Clean blackbody internal RTG core glow nested strictly inside the recessed 5-louver radiator bay
 * - Projects ONLY the elevated twin exhaust nozzle tips (strictly clearing the rear hull armor!) into
 *   the background-only screen-space refraction pass so distant ridges shimmer cleanly above the stacks!
 */
export class EngineHeatShimmer {
  readonly group = new THREE.Group();

  private readonly coreMat: THREE.MeshBasicMaterial;
  private readonly ventLocalPositions: readonly THREE.Vector3[] = [
    new THREE.Vector3(0.0, 2.48, -6.15),   // Above main 5-louver aft RTG radiator bay (strictly clear of roof!)
    new THREE.Vector3(-0.68, 2.44, -7.22), // Port sculpted exhaust stack exit lip
    new THREE.Vector3(0.68, 2.44, -7.22),  // Starboard sculpted exhaust stack exit lip
  ];
  private readonly ventWorldPositions: readonly THREE.Vector3[] = [
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
  ];
  private readonly trailWorldDir = new THREE.Vector3(0, 1, 0);
  private readonly tmpWorldFwd = new THREE.Vector3();
  private readonly tmpWorldUp = new THREE.Vector3();
  private smoothedHeat = 0.22;

  constructor() {
    // Deep recessed RTG blackbody thermal core glow nested cleanly beneath the 5 active roof louvers
    const coreGeo = new THREE.PlaneGeometry(1.26, 0.92);
    coreGeo.rotateX(-Math.PI * 0.5);
    this.coreMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.25, 0.42, 0.10),
      transparent: true,
      opacity: 0.32,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const coreMesh = new THREE.Mesh(coreGeo, this.coreMat);
    coreMesh.position.set(0.0, 2.06, -6.15);
    this.group.add(coreMesh);
  }

  update(
    hullMatrixWorld: THREE.Matrix4,
    hullQuaternion: THREE.Quaternion,
    forwardSpeed: number,
    boosting: boolean,
    simTime: number,
    dt: number,
  ): { vents: readonly THREE.Vector3[]; heatStrength: number; trailDir: THREE.Vector3 } {
    const speedAbs = Math.abs(forwardSpeed);
    // Whisper-subtle thermal mirage at idle/crawl, rising cleanly during high-speed runs & Shift overdrive!
    const targetHeat = boosting
      ? 1.25
      : Math.min(0.68, 0.16 + speedAbs * 0.022);
    this.smoothedHeat += (targetHeat - this.smoothedHeat) * Math.min(1, Math.max(0.05, dt * 4.0));

    // Gentle steady RTG blackbody core warmth beneath the 5 active roof louvers (zero distracting flicker!)
    const pulse = 0.94 + 0.06 * Math.sin(simTime * 2.4);
    this.coreMat.opacity = (0.20 + this.smoothedHeat * 0.44) * pulse;
    this.coreMat.color.setRGB(
      1.05 + this.smoothedHeat * 0.72,
      0.32 + this.smoothedHeat * 0.30,
      0.07 + this.smoothedHeat * 0.10,
    );

    for (let i = 0; i < 3; i++) {
      this.ventWorldPositions[i]!.copy(this.ventLocalPositions[i]!).applyMatrix4(hullMatrixWorld);
    }
    this.tmpWorldUp.set(0, 1, 0).applyQuaternion(hullQuaternion);
    this.tmpWorldFwd.set(0, 0, 1).applyQuaternion(hullQuaternion);
    const backSweep = Math.min(0.80, speedAbs * 0.032 + (boosting ? 0.24 : 0));
    this.trailWorldDir
      .set(0, 1.35, 0)
      .addScaledVector(this.tmpWorldUp, 0.50)
      .addScaledVector(this.tmpWorldFwd, -backSweep)
      .normalize()
      .multiplyScalar(2.4);

    return {
      vents: this.ventWorldPositions,
      heatStrength: this.smoothedHeat,
      trailDir: this.trailWorldDir,
    };
  }
}
