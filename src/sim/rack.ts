import { REMIX } from '../remix.config.ts';
/** Cores in a rack: the goal after the first one. */
export const RACK: number = REMIX.cores.perRack;

/** Place of the newest core in its rack, from 1 to RACK. */
export const inRack = (cores: number): number => (cores - 1) % RACK + 1;

/** What a fresh core means for the rack, so there is always a next thing to do. */
export function rackText(cores: number, points: number): string {
  return inRack(cores) === RACK ? `Rack full at ${points} points. Start another`
    : cores === 1 ? 'First core. Follow the marker to the next' : REMIX.texts.rackTip;
}

/** What the arcade hears after every new core: all points so far. A full rack is a result, the cores before it are steps on the way. */
export function coreScore(cores: number, points: number): [number, { unit: 'pts'; board: 'cores'; checkpoint: boolean }] {
  return [points, { unit: 'pts', board: 'cores', checkpoint: inRack(cores) !== RACK }];
}
