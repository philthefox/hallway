import { describe, expect, it } from 'vitest';
import {
  ACTIONS, DEFAULT_OUTFIT, compileFloor, computeGroups, focusBlock, focusing, keepsApart, ownStatus,
  type GroupOutput, type Layout, type MemberRecord, type Status,
} from './index.ts';

/** "Bin konzentriert": the status, what it does to conversations (groups.ts rule 5b), and how it is set and ended. */

// An open hall on the left, a room on the right with a doorway at y 2.
const layout: Layout = {
  floor: 't', width: 20, height: 8,
  areas: [
    { id: 1, kind: 'spawn', x: 0, y: 0, w: 12, h: 8 },
    { id: 2, kind: 'room', name: 'Room', x: 12, y: 0, w: 8, h: 8, walled: true, doorways: [{ side: 'W', at: 2 }] },
  ],
};
const floor = compileFloor(layout);
const mk = (id: string, x: number, y: number, status: Status = 'active'): MemberRecord => ({
  id, name: id, role: 'member', online: true, status, statusText: '', x, y, dir: 0, running: false, seated: false,
  deskId: null, outfit: DEFAULT_OUTFIT, handRaised: false, following: null, teams: '', waiting: false, inMeeting: null,
} as MemberRecord);

/** Groups, with when each last stepped (who stepped later walked up) and who was let in. */
function run(members: MemberRecord[], o: { moved?: Record<string, number>; admitted?: [string, string][]; prev?: GroupOutput; walking?: string[] } = {}) {
  let n = 0;
  return computeGroups({
    floor, members, previousGroups: o.prev?.groups ?? [],
    settled: id => !(o.walking ?? []).includes(id),
    newGroupId: () => `g${++n}`,
    lastMoved: id => o.moved?.[id] ?? 0,
    // [focused, came]: one way only.
    admitted: (focused, came) => (o.admitted ?? []).some(([x, y]) => x === focused && y === came),
  });
}
const together = (o: GroupOutput, a: string, b: string) => o.groups.some(g => g.memberIds.includes(a) && g.memberIds.includes(b));

describe('focusing: the status', () => {
  it('is an own status, but does not keep people apart the way do not disturb does', () => {
    expect(focusing({ status: 'focus' })).toBe(true);
    expect(keepsApart({ status: 'focus' })).toBe(false);
    expect(ownStatus({ status: 'focus' })).toBe(true);
    expect(ownStatus({ status: 'busy' })).toBe(true);
    expect(ownStatus({ status: 'brb' })).toBe(true);
    expect(ownStatus({ status: 'away' })).toBe(false);
  });
  it('is set until ended or for 30, 60 or 90 minutes, and nothing else', () => {
    const a = ACTIONS['presence.setFocus'];
    expect(a.permission).toBe('presence');
    expect(a.parse({ focus: true })).toEqual({ focus: true, minutes: null });
    expect(a.parse({ focus: true, minutes: 60 })).toEqual({ focus: true, minutes: 60 });
    expect(a.parse({ focus: true, minutes: 45 })).toBeNull();
    expect(a.parse({ focus: 'yes' })).toBeNull();
    // Off needs no time.
    expect(a.parse({ focus: false, minutes: 30 })).toEqual({ focus: false, minutes: null });
  });
  it('replaces any other own status; off ends only itself', () => {
    const a = ACTIONS['presence.setFocus'];
    const status = (from: Status, focus: boolean) => a.predict({ floor }, mk('a', 1, 1, from), { focus, minutes: null }).find(p => p[3] === 'status')?.[4];
    expect(status('active', true)).toBe('focus');
    expect(status('busy', true)).toBe('focus');
    expect(status('brb', true)).toBe('focus');
    expect(status('focus', false)).toBe('active');
    expect(status('busy', false)).toBeUndefined();
    expect(status('away', false)).toBeUndefined();
    // And the others replace it: do not disturb and "be right back" from focusing.
    expect(ACTIONS['presence.setBusy'].predict({ floor }, mk('a', 1, 1, 'focus'), { busy: true }).find(p => p[3] === 'status')?.[4]).toBe('busy');
    expect(ACTIONS['presence.setBrb'].predict({ floor }, mk('a', 1, 1, 'focus'), { brb: true }).find(p => p[3] === 'status')?.[4]).toBe('brb');
    // "Be right back" off does not end focusing.
    expect(ACTIONS['presence.setBrb'].predict({ floor }, mk('a', 1, 1, 'focus'), { brb: false })).toEqual([]);
  });
  it('is not ended by a step', () => {
    expect(ACTIONS['move.step'].predict({ floor }, mk('a', 1, 1, 'focus'), { dir: 2, run: false }).some(p => p[3] === 'status')).toBe(false);
  });
});

describe('focusing: walking up (rule 5b)', () => {
  it('who walks up to someone focused asks first, and the two do not talk yet', () => {
    // b is focused and stood there; a stepped last: a walked up.
    const o = run([mk('a', 2, 2), mk('b', 3, 2, 'focus')], { moved: { a: 10, b: 1 } });
    expect(o.groups).toEqual([]);
    expect(o.asks).toEqual([{ from: 'a', to: 'b' }]);
    expect(focusBlock(mk('a', 2, 2), mk('b', 3, 2, 'focus'), id => ({ a: 10, b: 1 })[id]!)).toEqual({ from: 'a', to: 'b' });
  });
  it('asks only once the one walking up stands still', () => {
    const o = run([mk('a', 2, 2), mk('b', 3, 2, 'focus')], { moved: { a: 10, b: 1 }, walking: ['a'] });
    expect(o.groups).toEqual([]);
    expect(o.asks).toEqual([]);
  });
  it('once let in, the two talk, and keep talking after that', () => {
    const o = run([mk('a', 2, 2), mk('b', 3, 2, 'focus')], { moved: { a: 10, b: 1 }, admitted: [['b', 'a']] });
    expect(together(o, 'a', 'b')).toBe(true);
    expect(o.asks).toEqual([]);
    // The admission may run out: who were talking stay together (rule 7).
    expect(together(run([mk('a', 2, 2), mk('b', 3, 2, 'focus')], { moved: { a: 10, b: 1 }, prev: o }), 'a', 'b')).toBe(true);
  });
  it('a grant the other way round lets nobody in: the one who came cannot admit themselves', () => {
    // a once let b in (while a was focused); now b is focused and a walks up: that old grant does not count.
    const o = run([mk('a', 2, 2), mk('b', 3, 2, 'focus')], { moved: { a: 10, b: 1 }, admitted: [['a', 'b']] });
    expect(o.groups).toEqual([]);
    expect(o.asks).toEqual([{ from: 'a', to: 'b' }]);
  });
  it('someone focused who walks up to others chose to, and talks at once', () => {
    const o = run([mk('a', 2, 2), mk('b', 3, 2, 'focus')], { moved: { a: 1, b: 10 } });
    expect(together(o, 'a', 'b')).toBe(true);
    expect(o.asks).toEqual([]);
  });
  it('setting focusing while talking keeps the conversation', () => {
    const before = run([mk('a', 2, 2), mk('b', 3, 2)]);
    expect(together(run([mk('a', 2, 2), mk('b', 3, 2, 'focus')], { moved: { a: 10 }, prev: before }), 'a', 'b')).toBe(true);
  });
  it('holds in a room too: who comes in asks the one focused there, the others talk', () => {
    const o = run([mk('a', 13, 1, 'focus'), mk('b', 14, 1), mk('c', 15, 3)], { moved: { a: 1, b: 2, c: 20 } });
    expect(together(o, 'b', 'c')).toBe(true);
    expect(together(o, 'a', 'c')).toBe(false);
    expect(o.asks).toContainEqual({ from: 'c', to: 'a' });
    expect(o.asks).toContainEqual({ from: 'b', to: 'a' });
  });
  it('two focused: who walked up asks the other', () => {
    const o = run([mk('a', 2, 2, 'focus'), mk('b', 3, 2, 'focus')], { moved: { a: 5, b: 1 } });
    expect(o.groups).toEqual([]);
    expect(o.asks).toEqual([{ from: 'a', to: 'b' }]);
  });
  it('do not disturb still keeps everyone apart, and asks nobody', () => {
    const o = run([mk('a', 2, 2), mk('b', 3, 2, 'busy')], { moved: { a: 10 } });
    expect(o.groups).toEqual([]);
    expect(o.asks).toEqual([]);
  });
});

describe('focusing: a conversation the focused person joined', () => {
  it('who joins it through somebody else is in it, and asks nothing', () => {
    // a (focused) walked up to b and talks; c comes to b, standing next to a too.
    const o = run([mk('a', 2, 2, 'focus'), mk('b', 3, 2), mk('c', 3, 3)], { moved: { b: 1, a: 5, c: 9 } });
    expect(together(o, 'a', 'c')).toBe(true);
    expect(o.asks).toEqual([]);
  });
});
