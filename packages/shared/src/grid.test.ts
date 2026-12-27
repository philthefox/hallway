import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DX, DY, canStep, compileFloor, findPath, validateLayout, type Dir, type Layout } from './index.ts';

const twoRooms = (doorA: boolean, doorB: boolean): Layout => ({
  floor: 't', width: 12, height: 6,
  areas: [
    { id: 1, kind: 'spawn', x: 0, y: 0, w: 5, h: 6, walled: true, doorways: doorA ? [{ side: 'E', at: 2 }] : [] },
    { id: 2, kind: 'room', x: 5, y: 0, w: 5, h: 6, walled: true, doorways: doorB ? [{ side: 'W', at: 2 }] : [] },
  ],
});

describe('walls', () => {
  it('lie on edges, so every tile inside a walled area stays walkable', () => {
    const f = compileFloor(twoRooms(true, true));
    expect(canStep(f, 0, 0, 2)).toBe(true);
    expect(canStep(f, 4, 0, 2)).toBe(false);
    expect(canStep(f, 5, 0, 1)).toBe(false);
  });
  it('open a shared wall only where both areas have a doorway', () => {
    expect(canStep(compileFloor(twoRooms(true, true)), 4, 2, 2)).toBe(true);
    expect(canStep(compileFloor(twoRooms(true, true)), 4, 3, 2)).toBe(true);
    expect(canStep(compileFloor(twoRooms(true, true)), 4, 4, 2)).toBe(false);
    expect(canStep(compileFloor(twoRooms(true, false)), 4, 2, 2)).toBe(false);
    expect(validateLayout(twoRooms(true, false)).join()).toMatch(/blocked on the other side/);
  });
  it('stop at the edge of the grid', () => {
    const f = compileFloor(twoRooms(true, true));
    expect(canStep(f, 11, 0, 2)).toBe(false);
    expect(canStep(f, 11, 0, 3)).toBe(false);
  });
  it('are symmetric: a step that is allowed can be taken back', () => {
    const f = compileFloor(JSON.parse(readFileSync(new URL('../../../maps/fixtures/test-office.layout.json', import.meta.url), 'utf8')));
    fc.assert(fc.property(fc.nat(f.width - 1), fc.nat(f.height - 1), fc.constantFrom<Dir>(0, 1, 2, 3), (x, y, d) => {
      if (f.blocked[y * f.width + x] || !canStep(f, x, y, d)) return true;
      return canStep(f, x + DX[d], y + DY[d], (3 - d) as Dir);
    }), { numRuns: 2000 });
  });
});

describe('furniture', () => {
  const layout: Layout = {
    floor: 't', width: 8, height: 4, areas: [{ id: 1, kind: 'spawn', x: 0, y: 0, w: 8, h: 4 }],
    objects: [{ id: 1, v: 'desk', x: 2, y: 1 }, { id: 2, v: 'chair-up', x: 3, y: 2 }],
  };
  it('blocks its footprint and keeps seats walkable', () => {
    const f = compileFloor(layout);
    expect(canStep(f, 1, 1, 2)).toBe(false);
    expect(canStep(f, 3, 3, 3)).toBe(true);
    expect(f.seats.get(2 * 8 + 3)).toBe(3);
  });
  it('blocks the tile of a big thing beside a desk, not that of a bottle or the chair', () => {
    const f = compileFloor({ ...layout, objects: [{ ...layout.objects![0], kit: { top: 'office', chair: 'task', tech: [], items: [], side: [{ k: 'guitar', at: 2 }, { k: 'beer', at: 0 }, { k: 'broom', at: 1 }] } }, layout.objects![1]] });
    expect(f.blocked[2 * 8 + 4]).toBe(1);
    expect(f.blocked[2 * 8 + 2]).toBe(0);
    expect(f.blocked[2 * 8 + 3]).toBe(0);
  });
});

describe('path finding', () => {
  it('goes through the doorway', () => {
    const f = compileFloor(twoRooms(true, true));
    const path = findPath(f, 0, 0, 9, 5, 1000)!;
    let x = 0, y = 0;
    for (const d of path) { expect(canStep(f, x, y, d)).toBe(true); x += DX[d]; y += DY[d]; }
    expect([x, y]).toEqual([9, 5]);
  });
  it('gives up on unreachable targets and on the node limit', () => {
    expect(findPath(compileFloor(twoRooms(false, false)), 0, 0, 9, 5, 1000)).toBeNull();
    expect(findPath(compileFloor(twoRooms(true, true)), 0, 0, 9, 5, 5)).toBeNull();
  });
});

describe('the office floor', () => {
  const layout = JSON.parse(readFileSync(new URL('../../../maps/fixtures/test-office.layout.json', import.meta.url), 'utf8')) as Layout;
  it('is valid and fully reachable', () => expect(validateLayout(layout)).toEqual([]));
  it('has the rooms, desks and seating of the team', () => {
    const rooms = layout.areas.filter(a => a.kind === 'room').map(a => a.name).sort();
    expect(rooms).toEqual(['Cedar', 'Konferenzpavillon', 'Konferenzraum Nord', 'Magnolia', 'Maple', 'North Star', 'Spruce', 'Willow', 'Zelkova']);
    // The rooms were renamed, and every one kept its id: links to room mailboxes, bookings and meetings hold on to the id.
    // The name each had before stays with it, for an operator's file that still says it.
    const byId = Object.fromEntries(layout.areas.filter(a => a.kind === 'room').map(a => [a.id, [a.name, a.formerNames ?? []]]));
    expect(byId).toEqual({
      3: ['Cedar', ['The Loop']], 4: ['Maple', ['Data Huddle']], 5: ['North Star', ['Blue Room']], 6: ['Spruce', ['Green Room']],
      39: ['Konferenzpavillon', ['Media room']], 40: ['Willow', ['Boardroom']], 41: ['Zelkova', ['Green Library']], 42: ['Magnolia', ['Black Workroom']],
      50: ['Konferenzraum Nord', []],
    });
    const desks = layout.areas.filter(a => a.kind === 'desk');
    expect(desks.length).toBe(26);
    expect(desks.filter(d => d.owner).length).toBe(21);
  });
});
