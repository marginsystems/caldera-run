import { clamp, smoothstep } from '../sim/math.ts';

// On a tall screen fit the width of the crawler instead of cropping a landscape shot.
// Split the extra room between moving back and a wider lens, so a wall behind
// the camera doesn't swallow the whole correction. Preserve deliberate close zooms.
export function fitView(aspect: number, fov: number, distance: number, widthRatio: number) {
  const scale = Math.max(1, widthRatio / Math.max(.25, aspect));
  const back = Math.min(1.35, scale ** .32);
  const tangent = Math.tan(fov * Math.PI / 360);
  const degrees = Math.atan(tangent * scale / back) * 360 / Math.PI;
  const lens = Math.min(84, degrees);
  return { fov: lens, distance: distance * tangent * scale / Math.tan(lens * Math.PI / 360) };
}

export const startOrbit = { yaw: .52, pitch: .183 };

// Share the parked three-quarter shot with the lens test. At the stock
// distance and FOV allow 18 m across the focal plane for the long chassis.
export function chaseWidthRatio(side: number) {
  return .90 + .45 * side;
}

// A long wheelbase projects below the centre of a three-quarter view.
// Reserve the lower edge for the pedals, speedometer and terrain ahead.
export function chaseComposition(aspect: number, pitch: number) {
  const wide = smoothstep(.6, 1.26, aspect);
  const angle = smoothstep(.06, .34, pitch);
  return {
    distanceScale: 1 + wide * (.09 + .095 * angle),
    lookY: .35 - wide * (.48 + .25 * angle),
  };
}

/** Chase stays offset while parked. As speed builds, open a sight line up the valley. */
export function drivingOrbit(speed: number, gallery: number, aspect: number) {
  const motion = smoothstep(.7, 7, Math.abs(speed));
  const tight = clamp(1 - aspect, 0, 1);
  return {
    yaw: .105 + .105 * (1 - motion) - .10 * tight,
    pitch: .31 + .065 * tight - .15 * gallery,
    follow: Math.max(gallery, motion),
  };
}
