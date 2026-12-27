import { describe, expect, it } from 'vitest';
import { ACTIONS, DEFAULT_OUTFIT, compileFloor, seatFor, sitPatches, type Layout, type MemberRecord } from './index.ts';

// A floor of 6 by 4 with one chair at 2,1 that faces up (3).
const floor = compileFloor({ floor: 't', width: 6, height: 4, areas: [{ id: 1, kind: 'spawn', x: 0, y: 0, w: 6, h: 4 }] } as Layout);
floor.seats.set(1 * floor.width + 2, 3);
const mk = (id: string, x: number, y: number, o: Partial<MemberRecord> = {}): MemberRecord => ({
  id, name: id, role: 'member', online: true, status: 'active', statusText: '', x, y, dir: 0, running: false, seated: false,
  deskId: null, outfit: DEFAULT_OUTFIT, handRaised: false, following: null, teams: '', waiting: false, inMeeting: null, ...o,
} as MemberRecord);

describe('sitting follows from where the figure stands', () => {
  it('sits on a chair, facing its way, and nowhere else', () => {
    expect(seatFor(floor, mk('a', 2, 1), [])).toBe(3);
    expect(seatFor(floor, mk('a', 3, 1), [])).toBeNull();
    expect(sitPatches(mk('a', 2, 1), 3)).toEqual([['set', 'member', 'a', 'seated', true], ['set', 'member', 'a', 'dir', 3]]);
    // Already sitting that way: nothing to change.
    expect(sitPatches(mk('a', 2, 1, { seated: true, dir: 3 }), 3)).toEqual([]);
  });
  it('does not sit where somebody else already sits; stands there instead', () => {
    const a = mk('a', 2, 1), b = mk('b', 2, 1, { seated: true });
    expect(seatFor(floor, a, [a, b])).toBeNull();
    // Somebody standing there, or somebody seated who is not in the office, takes nothing away.
    expect(seatFor(floor, a, [a, { ...b, seated: false }])).toBe(3);
    expect(seatFor(floor, a, [a, { ...b, online: false }])).toBe(3);
    // One's own record in the list does not count against oneself.
    const sitting = { ...a, seated: true };
    expect(seatFor(floor, sitting, [sitting])).toBe(3);
  });
  it('stands up with any step, also one against a wall', () => {
    const seated = mk('a', 2, 1, { seated: true, dir: 3 });
    expect(ACTIONS['move.step'].predict({ floor }, seated, { dir: 2, run: false })).toContainEqual(['set', 'member', 'a', 'seated', false]);
    expect(ACTIONS['move.step'].predict({ floor }, mk('a', 0, 0, { seated: true }), { dir: 1, run: false })).toContainEqual(['set', 'member', 'a', 'seated', false]);
  });
  it('is no action the page can send any more: the office decides it', () => {
    expect(Object.keys(ACTIONS)).not.toContain('move.sit');
  });
});
