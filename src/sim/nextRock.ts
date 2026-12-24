import { Euler, Quaternion, Vector3 } from 'three';
import { survey } from './coreLab.ts';
import type { CrawlerState } from './crawlerSim.ts';
import { clamp } from './math.ts';
import { WORLD_ARCH, getWorldBoulders, spineX, terrainMeshHeightAt } from './worldLayout.ts';

/** Where the hull centre stops, in metres short of the rock, for the drill to reach it. */
export const STOP_SHORT = 12;
const RIDE = 3.5;         // hull centre above the ground at rest
const LANE = 8;           // stay on drivable ground, this close to the valley's spine
const HALF = 4.2;         // half the crawler's width, tyres included
const STEP = 0.95;        // the tallest bank a tyre takes head-on, over 1.5 m
const NEAR = 24, FAR = 160, BEST = 42;
const TURN_BACK = 200;    // turning 15 m of crawler round in the valley comes last
const CLEAR = 20;         // metres to straighten up in between the gallery's mouth and the stop
const WALLS_END = -48;    // past here (z) the crawler can turn out of the gallery
const AHEAD = 24;         // how far ahead the marker runs along the gallery road

/** The Spillway Gallery and its approaches (z): a road to follow, with no room to stop for a rock. */
export const GALLERY = { north: 26, south: -60 } as const;

export interface RockGoal { id: number; point: Vector3 }

/** The hull parked in front of a rock, coming from (x, z), level with the ground under it. */
function parkedAt(x: number, z: number, rock: { x: number; z: number }): { pos: Vector3; q: Quaternion } {
  const yaw = Math.atan2(rock.x - x, rock.z - z), fx = Math.sin(yaw), fz = Math.cos(yaw);
  const px = rock.x - fx * STOP_SHORT, pz = rock.z - fz * STOP_SHORT;
  const front = terrainMeshHeightAt(px + fx * 5.5, pz + fz * 5.5), back = terrainMeshHeightAt(px - fx * 5.5, pz - fz * 5.5);
  return {
    pos: new Vector3(px, (front + back) / 2 + RIDE, pz),
    q: new Quaternion().setFromEuler(new Euler(-Math.atan2(front - back, 11), yaw, 0, 'YXZ')),
  };
}

/** A straight run the tyres can take: no bank in either wheel track and no structure in the way. */
function clearRun(x: number, z: number, to: { x: number; z: number }): boolean {
  const d = Math.hypot(to.x - x, to.z - z), fx = (to.x - x) / d, fz = (to.z - z) / d;
  for (const side of [-HALF, 0, HALF]) {
    let last = NaN;
    for (let t = 0; t < d - 1; t += 1.5) {
      const px = x + fx * t + fz * side, pz = z + fz * t - fx * side, h = terrainMeshHeightAt(px, pz);
      if (Math.abs(h - last) > STEP) return false;
      last = h;
      for (const b of WORLD_ARCH.boxes) {
        if (px > b.minX - 1 && px < b.maxX + 1 && pz > b.minZ - 1 && pz < b.maxZ + 1 && b.minY < h + 7 && b.maxY > h + .5) return false;
      }
    }
  }
  return true;
}

/** Where the straight run to a rock begins: the gallery's far mouth when it lies between, or null inside the gallery. */
function runFrom(s: { x: number; z: number }, rockZ: number): { x: number; z: number } | null {
  if (rockZ < GALLERY.north && rockZ > GALLERY.south) return null;
  if (rockZ <= GALLERY.south && s.z > GALLERY.south) return { x: spineX(GALLERY.south), z: GALLERY.south };
  if (rockZ >= GALLERY.north && s.z < GALLERY.north) return { x: spineX(GALLERY.north), z: GALLERY.north };
  return s;
}

/**
 * Where to steer for a rock: straight at it, or down the middle of the gallery road while the gallery lies between.
 * A straight line there ends at a wall or a pillar.
 */
export function wayTo(s: { x: number; z: number }, rock: { x: number; z: number }): { x: number; z: number } {
  const mouth = runFrom(s, rock.z);
  if (!mouth || mouth === s) return rock;
  const z = s.z + Math.sign(mouth.z - s.z) * AHEAD, x = spineX(z);
  // The spine bends early at both ends, so hold the middle, clear of the pillars, until the nose is out.
  const walls = Math.min(s.z, z) < GALLERY.north && Math.max(s.z, z) > WALLS_END;
  return { x: walls ? clamp(x, -10, 2) : x, z };
}

/**
 * The next rock worth driving to: ahead, on drivable ground, and one the survey cameras and the drill can both use
 * from where the crawler would stop. Any other rock can still be scanned; this one is the signpost.
 */
export function nextRock(s: Pick<CrawlerState, 'x' | 'z' | 'yaw'>, used: Set<number>): RockGoal | null {
  const rocks = getWorldBoulders(), fx = Math.sin(s.yaw), fz = Math.cos(s.yaw);
  const list: { id: number; cost: number }[] = [];
  for (let id = 0; id < rocks.length; id++) {
    const b = rocks[id]!, dx = b.x - s.x, dz = b.z - s.z, d = Math.hypot(dx, dz);
    if (used.has(id) || b.boundH < 0.13 || d < NEAR || d > FAR || Math.abs(b.x - spineX(b.z)) > LANE) continue;
    const ahead = (dx * fx + dz * fz) / d;
    list.push({ id, cost: Math.abs(d - BEST) + (1 - ahead) * 60 + (ahead < .35 ? TURN_BACK : 0) - b.boundH * 30 });
  }
  list.sort((a, b) => a.cost - b.cost);
  for (const { id } of list.slice(0, 80)) {
    const from = runFrom(s, rocks[id]!.z);
    if (!from || !clearRun(from.x, from.z, rocks[id]!)) continue;
    if (from !== s && Math.hypot(rocks[id]!.x - from.x, rocks[id]!.z - from.z) < CLEAR + STOP_SHORT) continue;
    const at = parkedAt(from.x, from.z, rocks[id]!), hit = survey(at.pos, at.q, used);
    if (hit?.id === id && hit.reachable) return { id, point: hit.point };
  }
  return null;
}
