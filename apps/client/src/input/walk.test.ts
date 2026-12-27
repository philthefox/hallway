import { describe, expect, it } from 'vitest';
import { DX, DY, canStep, compileFloor, isWalkable, roomAt, type Dir, type Layout } from '@vo/shared';
import layoutJson from '../../../../maps/fixtures/test-office.layout.json';
import { WALK_RETRIES, pageWalkGoesOn, walkOn } from './walk.ts';

const layout = layoutJson as unknown as Layout, floor = compileFloor(layout);
const room = layout.areas.find(a => a.name === 'Zelkova')!;
const spawn = { x: floor.spawnTiles[0][0], y: floor.spawnTiles[0][1] };
const inside = (() => {
  for (let y = room.y; y < room.y + room.h; y++) for (let x = room.x; x < room.x + room.w; x++) if (roomAt(floor, x, y)?.id === room.id && !floor.seats.has(y * floor.width + x) && isWalkable(floor, x, y)) return { x, y };
  throw new Error('no tile in the Zelkova');
})();
/** Walks the steps as the office does: a step into a wall changes nothing. */
const walk = (from: { x: number; y: number }, path: Dir[]) => path.reduce((p, d) => (canStep(floor, p.x, p.y, d) ? { x: p.x + DX[d], y: p.y + DY[d] } : p), from);

describe('a walk of the page taken up again from where the office has the figure', () => {
  it('reaches the room although the office had stood the figure two tiles off when the way was planned', () => {
    const planned = walkOn(floor, spawn, inside, 0, 0)!;
    // The office had walked the figure on by two steps the page had not shown yet: the planned steps land beside the way.
    const shifted = walk(spawn, planned.slice(0, 2));
    const ended = walk(shifted, planned);
    expect(ended).not.toEqual(inside);
    const again = walkOn(floor, ended, inside, 0, 0)!;
    expect(walk(ended, again)).toEqual(inside);
  });
  it('waits while steps are on the way, stops at the goal, after a few tries, and without a goal', () => {
    expect(walkOn(floor, spawn, inside, 1, 0)).toBeNull();
    expect(walkOn(floor, inside, inside, 0, 0)).toBeNull();
    expect(walkOn(floor, spawn, inside, 0, WALK_RETRIES)).toBeNull();
    expect(walkOn(floor, spawn, null, 0, 0)).toBeNull();
    expect(walkOn(floor, spawn, inside, 0, WALK_RETRIES - 1)?.length).toBeGreaterThan(0);
  });
  it('gives way to a walk of the office asked for after it began, and to nothing else', () => {
    const goal = { ...inside, tries: 0, walks: 4 };
    expect(pageWalkGoesOn(goal, 4)).toBe(true);
    // To the desk, to someone, after someone (office.ts counts them): the page's walk ends.
    expect(pageWalkGoesOn(goal, 5)).toBe(false);
    expect(pageWalkGoesOn(null, 5)).toBe(true);
  });
});
