import { describe, expect, it } from 'vitest';
import {
  DEFAULT_OUTFIT, compileFloor, computeGroups,
  type GroupOutput, type GroupRecord, type Layout, type MemberRecord,
} from './index.ts';

// An open hall on the left, a room on the right with a doorway at y 2 and 3.
const layout: Layout = {
  floor: 't', width: 20, height: 8,
  areas: [
    { id: 1, kind: 'spawn', x: 0, y: 0, w: 12, h: 8 },
    { id: 2, kind: 'room', name: 'Room', x: 12, y: 0, w: 8, h: 8, walled: true, doorways: [{ side: 'W', at: 2 }] },
  ],
};
const floor = compileFloor(layout);
const mk = (id: string, x: number, y: number, extra: Partial<MemberRecord> = {}): MemberRecord => ({
  id, name: id, role: 'member', online: true, status: 'active', statusText: '', x, y, dir: 0, running: false, seated: false,
  deskId: null, outfit: DEFAULT_OUTFIT, handRaised: false, following: null, teams: '', waiting: false, inMeeting: null, ...extra,
});

function run(members: MemberRecord[], prev?: GroupOutput, opts: { walking?: string[]; lock?: boolean } = {}) {
  let n = 0;
  const previousGroups: GroupRecord[] = (prev?.groups ?? []).map(g => ({ ...g, locked: opts.lock ?? g.locked }));
  return computeGroups({
    floor, members, previousGroups,
    settled: id => !(opts.walking ?? []).includes(id),
    newGroupId: () => `g${++n}`,
  });
}
/** Whether two people are in one conversation. */
const together = (o: GroupOutput, a: string, b: string) => o.groups.some(g => g.memberIds.includes(a) && g.memberIds.includes(b));

describe('conversation groups', () => {
  it('rule 1: neighbours on the 8 surrounding tiles are connected, chains form one group', () => {
    const o = run([mk('a', 2, 2), mk('b', 3, 3), mk('c', 4, 3), mk('d', 8, 6)]);
    expect(o.groups.map(g => g.memberIds)).toEqual([['a', 'b', 'c']]);
    expect(together(o, 'a', 'c')).toBe(true);
    expect(together(o, 'a', 'd')).toBe(false);
  });
  it('rule 1: a wall between two neighbours keeps them apart, a doorway does not join a room', () => {
    expect(run([mk('a', 11, 5), mk('b', 12, 5)]).groups).toEqual([]);
    expect(run([mk('a', 11, 2), mk('b', 12, 2)]).groups).toEqual([]);
  });
  it('rules 2 and 4: everyone in a room is one group, nobody outside belongs to it', () => {
    const o = run([mk('a', 13, 1), mk('b', 18, 6), mk('c', 11, 2)]);
    expect(o.groups).toEqual([{ id: 'g1', memberIds: ['a', 'b'], locked: false, roomId: 2, meeting: false }]);
    expect(together(o, 'a', 'c')).toBe(false);
  });
  it('rule 3: a follower stays connected at two tiles', () => {
    expect(run([mk('a', 2, 2), mk('b', 4, 2)]).groups).toEqual([]);
    expect(run([mk('a', 2, 2), mk('b', 4, 2, { following: 'a' })]).groups.length).toBe(1);
  });
  it('rule 5: busy people are in no group, also inside a room', () => {
    expect(run([mk('a', 2, 2), mk('b', 3, 2, { status: 'busy' })]).groups).toEqual([]);
    const o = run([mk('a', 13, 1), mk('b', 14, 1), mk('c', 15, 1, { status: 'busy' })]);
    expect(o.groups[0].memberIds).toEqual(['a', 'b']);
  });
  it('rule 5: so are people who are right back, and a conversation they stood in goes on without them', () => {
    expect(run([mk('a', 2, 2), mk('b', 3, 2, { status: 'brb' })]).groups).toEqual([]);
    const before = run([mk('a', 2, 2), mk('b', 3, 2), mk('c', 4, 2)]);
    const o = run([mk('a', 2, 2), mk('b', 3, 2), mk('c', 4, 2, { status: 'brb' })], before);
    expect(o.groups.map(g => g.memberIds)).toEqual([['a', 'b']]);
    expect(run([mk('a', 13, 1), mk('b', 14, 1, { status: 'brb' })]).groups).toEqual([]);
  });
  it('rule 6: a locked group keeps others out and keeps its id', () => {
    const first = run([mk('a', 2, 2), mk('b', 3, 2)]);
    const o = run([mk('a', 2, 2), mk('b', 3, 2), mk('c', 4, 2)], first, { lock: true });
    expect(o.groups).toEqual([{ id: first.groups[0].id, memberIds: ['a', 'b'], locked: true, roomId: null, meeting: false }]);
    const open = run([mk('a', 2, 2), mk('b', 3, 2), mk('c', 4, 2)], first);
    expect(open.groups[0].memberIds).toEqual(['a', 'b', 'c']);
    expect(open.groups[0].id).toBe(first.groups[0].id);
  });
  it('rule 6: a lock ends when the group does', () => {
    const first = run([mk('a', 2, 2), mk('b', 3, 2)]);
    const apart = run([mk('a', 2, 2), mk('b', 9, 2)], first, { lock: true });
    expect(apart.groups).toEqual([]);
    expect(run([mk('a', 2, 2), mk('b', 3, 2)], apart).groups[0].locked).toBe(false);
  });
  it('rule 7: walking past someone opens nothing, an existing conversation survives a step', () => {
    expect(run([mk('a', 2, 2), mk('b', 3, 2)], undefined, { walking: ['a'] }).groups).toEqual([]);
    const first = run([mk('a', 2, 2), mk('b', 3, 2)]);
    expect(run([mk('a', 2, 3), mk('b', 3, 2)], first, { walking: ['a'] }).groups.length).toBe(1);
  });
});
