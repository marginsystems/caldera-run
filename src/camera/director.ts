export const SWEEP_SECONDS = 40;

// A periodic arc in polar coordinates keeps the path outside the hull.
// The outbound pass looks down on the deck, the return follows the bogies.
export function directorPose(seconds: number, aspect: number, gallery: number) {
  const phase = seconds * (2 * Math.PI / SWEEP_SECONDS);
  const forward = (1 - Math.cos(phase)) * 0.5;
  const outside = 1 - gallery;
  const yaw = 0.33 + (0.32 + 1.93 * forward) * outside;
  const pitch = 0.16 + (0.13 + 0.19 * Math.sin(phase)) * outside;
  // Back up on narrower frames to fit the 15.8 m silhouette.
  const distance = 18 + (6 + 1.5 * Math.cos(2 * phase)) * outside;
  const framing = Math.min(1.7, Math.max(1, 1.6 / aspect));
  return {
    yaw, pitch,
    distance: distance * framing,
    fov: 36 + 10 * gallery,
    lead: (1 - 2 * forward) * outside + 1.5 * gallery,
  };
}
