/**
 * For tests only, like testkit.ts: never imported by the server.
 *
 * Places on the floor plan of the office for tests, found in the plan instead of written down as
 * coordinates: when the plan is drawn again (maps/gather), the tests still stand where they mean
 * to stand. Each is a block of free tiles in one area (walkable, no seat, all in the same room or
 * none), so that a test can say "two tiles apart in the Willow" as `WILLOW.at(0, 0)` and
 * `WILLOW.at(2, 0)`.
 */
import { readFileSync } from 'node:fs';
import { compileFloor, isWalkable, roomAt, wallOnEdge, DIR_DOWN, DIR_LEFT, DIR_RIGHT, DIR_UP, type CompiledFloor, type Dir, type Layout } from '@vo/shared';

export const LAYOUT = JSON.parse(readFileSync(new URL('../../../maps/fixtures/test-office.layout.json', import.meta.url), 'utf8')) as Layout;
const floor: CompiledFloor = compileFloor(LAYOUT);

export interface Block {
  x: number; y: number; w: number; h: number;
  /** The tile `dx` to the east and `dy` to the south of the block's top left corner. */
  at(dx: number, dy: number): [number, number];
}
export const areaNamed = (name: string) => {
  const a = LAYOUT.areas.find(x => x.name === name);
  if (!a) throw new Error(`no area called ${name} in the floor plan`);
  return a;
};

const free = (x: number, y: number) => isWalkable(floor, x, y) && !floor.seats.has(y * floor.width + x);
/**
 * The first block of `w` x `h` free tiles inside the area, read from the top left, all in the same
 * room as the area itself (null on open floor) and, on open floor, with no tile of a desk.
 * `margin`: free rows and columns of the area kept round the block (for a zone a test adds).
 */
export function blockIn(name: string, w: number, h: number, margin = 0): Block {
  const a = areaNamed(name);
  const room = (x: number, y: number) => roomAt(floor, x, y)?.id ?? null;
  const home = a.kind === 'room' ? a.id : null;
  const onDesk = (x: number, y: number) => LAYOUT.areas.some(d => d.kind === 'desk' && x >= d.x && y >= d.y && x < d.x + d.w && y < d.y + d.h);
  for (let y = a.y + margin; y + h <= a.y + a.h; y++) for (let x = a.x + margin; x + w <= a.x + a.w; x++) {
    let ok = true;
    for (let dy = 0; dy < h && ok; dy++) for (let dx = 0; dx < w && ok; dx++) ok = free(x + dx, y + dy) && room(x + dx, y + dy) === home && !onDesk(x + dx, y + dy);
    if (ok) return { x, y, w, h, at: (dx, dy) => [x + dx, y + dy] };
  }
  throw new Error(`no free block of ${w} x ${h} in ${name}`);
}

/** A doorway of a room: the free tile in front of it outside, the one behind it inside, and the step from the one to the other. */
export function doorOf(name: string): { outside: [number, number]; inside: [number, number]; dir: Dir; out: Dir } {
  const a = areaNamed(name);
  for (const d of a.doorways ?? []) {
    const [ix, iy, ox, oy, dir, out]: [number, number, number, number, Dir, Dir] =
      d.side === 'N' ? [d.at, a.y, d.at, a.y - 1, DIR_DOWN, DIR_UP] : d.side === 'S' ? [d.at, a.y + a.h - 1, d.at, a.y + a.h, DIR_UP, DIR_DOWN]
      : d.side === 'W' ? [a.x, d.at, a.x - 1, d.at, DIR_RIGHT, DIR_LEFT] : [a.x + a.w - 1, d.at, a.x + a.w, d.at, DIR_LEFT, DIR_RIGHT];
    if (free(ix, iy) && free(ox, oy)) return { outside: [ox, oy], inside: [ix, iy], dir, out };
  }
  throw new Error(`${name} has no doorway with free tiles on both sides`);
}

/** A free tile of the area right inside its west wall, where a step to the west runs into the wall. */
export function againstWestWall(name: string): [number, number] {
  const a = areaNamed(name);
  for (let y = a.y; y < a.y + a.h; y++) if (free(a.x, y) && wallOnEdge(floor, a.x, y, DIR_LEFT)) return [a.x, y];
  throw new Error(`${name} has no free tile against its west wall`);
}

/** Open floor of the team hall, away from rooms and desks, with room round it for a zone of 5 x 4 a test adds. */
export const HALL = blockIn('Team hall', 21, 3, 2);
export const WILLOW = blockIn('Willow', 3, 2);
export const ZELKOVA = blockIn('Zelkova', 2, 2);
export const CEDAR = blockIn('Cedar', 5, 2);
