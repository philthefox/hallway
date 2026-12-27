import { describe, expect, it } from 'vitest';
import { roomAt } from './areas.ts';
import { compileFloor, type Layout } from './grid.ts';

const layout: Layout = {
  floor: 'test', width: 30, height: 12,
  areas: [
    { id: 1, kind: 'open', x: 0, y: 0, w: 30, h: 12 },
    { id: 2, kind: 'room', x: 1, y: 1, w: 5, h: 5, walled: true, name: 'Willow', teams: true, doorways: [{ side: 'S', at: 2 }] },
    { id: 3, kind: 'room', x: 8, y: 1, w: 4, h: 4, walled: true, name: 'Library' },
    { id: 4, kind: 'desk', x: 14, y: 1, w: 3, h: 3, walled: true },
    { id: 5, kind: 'open', label: 'zone', x: 19, y: 1, w: 8, h: 8, name: 'Lounge', teams: true, parent: 1 },
    { id: 6, kind: 'open', x: 20, y: 2, w: 3, h: 3, parent: 5 },
    { id: 7, kind: 'desk', x: 24, y: 6, w: 2, h: 2, walled: true, parent: 5 },
    { id: 8, kind: 'desk', x: 14, y: 8, w: 2, h: 2 },
  ],
};
const floor = compileFloor(layout);

describe('the room a tile belongs to', () => {
  it('is the walled room or office around it, marked for Teams or not', () => {
    expect(roomAt(floor, 2, 2)?.id).toBe(2);
    expect(roomAt(floor, 9, 2)?.id).toBe(3);
    expect(roomAt(floor, 15, 2)?.id).toBe(4);
  });

  it('is the meeting zone around it on the open floor, through the areas inside the zone', () => {
    expect(roomAt(floor, 19, 8)?.id).toBe(5);
    expect(roomAt(floor, 21, 3)?.id).toBe(5);
  });

  it('is the walled office, not the zone the office stands in', () => {
    expect(roomAt(floor, 24, 6)?.id).toBe(7);
  });

  it('is nothing on the plain floor, at an open desk and outside the map', () => {
    expect(roomAt(floor, 0, 0)).toBeNull();
    expect(roomAt(floor, 14, 8)).toBeNull();
    expect(roomAt(floor, -1, 3)).toBeNull();
    expect(roomAt(floor, 30, 3)).toBeNull();
    expect(roomAt(floor, 2.5, 2)).toBeNull();
  });

  it('gives up on parents that point at each other', () => {
    const loop = compileFloor({ floor: 'loop', width: 4, height: 4, areas: [
      { id: 1, kind: 'open', x: 0, y: 0, w: 4, h: 4, parent: 2 },
      { id: 2, kind: 'open', x: 0, y: 0, w: 2, h: 2, parent: 1 },
    ] });
    expect(roomAt(loop, 0, 0)).toBeNull();
  });
});
