/**
 * What becomes of the Teams meeting of a group when the group changes: the rules of `groupsChanged`
 * in teams.ts, against a stand-in for the office floor. Nothing here asks Microsoft or waits.
 */
import { describe, expect, it, vi } from 'vitest';
import { Db } from './db.ts';
import { GROUP_GRACE_MS, Teams } from './teams.ts';
import { refOf } from './calendar-meetings.ts';

interface Group { id: string; memberIds: string[] }

function floor() {
  const groups = new Map<string, Group>();
  /** People who stand in a room: they are offered the room's meeting, not their group's. */
  const inRoom = new Set<string>();
  const flagged = new Set<string>();
  const notified: { to: string[]; event: any }[] = [];
  const runtime: any = {
    groups: () => groups.values(),
    members: () => [],
    switchOn: () => true,
    lockedOut: () => null,
    membersAt: (place: { key: string }) => [...groups.values()].flatMap(x => x.memberIds).filter(id => runtime.placeOf(id)?.key === place.key),
    notify: (to: string[], event: any) => { notified.push({ to, event }); },
    placeOf: (id: string) => {
      if (inRoom.has(id)) return { scope: 'room', id: 7, key: 'room:7', name: 'Room' };
      const g = [...groups.values()].find(x => x.memberIds.includes(id));
      return g ? { scope: 'group', id: g.id, key: `group:${g.id}`, name: 'Conversation' } : null;
    },
    setMeeting: (place: { scope: string; id: string }, on: boolean) => { const id = place.scope === 'group' ? place.id : `room:${place.id}`; if (on) flagged.add(id); else flagged.delete(id); },
    areaName: () => 'Room',
  };
  const notes: { action: string; fields: any }[] = [];
  const config: any = { entra: { tenantId: 't', clientId: 'c', clientSecret: 's' }, teams: { graphUrl: 'https://graph.invalid', pollMs: 3600000 }, meetingEvents: null };
  const teams: any = new Teams(config, new Db(':memory:'), runtime, {} as any, { byMailbox: () => new Map() } as any);
  teams.onAudit = (action: string, fields: any) => { notes.push({ action, fields }); };
  /** What Microsoft is asked to delete, by the id of the meeting there. */
  const deleted: string[] = [];
  teams.deleteAtMicrosoft = (_user: string, graphId: string) => { deleted.push(graphId); };
  /** Who Microsoft reports inside which meeting, as meeting-events.ts would answer; and what the office listens to. */
  const inside = new Map<string, 'empty' | 'occupied' | 'unknown'>();
  const watched: string[] = [];
  teams.events = {
    inUse: (ref: string) => inside.get(ref) ?? 'unknown', occupied: (ref: string) => inside.get(ref) === 'occupied',
    watch: (ref: string) => { watched.push(ref); }, unwatch: () => {}, showAll: () => {},
  };
  const state = { now: 1_000_000 };
  teams.now = () => state.now;
  /** Gives a group a meeting, as `meeting()` does once Microsoft created one. */
  const meet = (ref: string, groupId: string) => {
    teams.groupMeetings.set(ref, { ref, url: `https://teams.test/${ref}`, by: 'user-1', graphId: '', groupId, members: [...groups.get(groupId)!.memberIds], goneAt: 0 });
    flagged.add(groupId);
  };
  /** Gives a group a meeting that was only prepared in the background: nobody opened it, so the group shows none. */
  const prepare = (ref: string, groupId: string) => {
    teams.groupMeetings.set(ref, { ref, url: `https://teams.test/${ref}`, by: 'user-1', graphId: `graph-${ref}`, groupId, members: [...groups.get(groupId)!.memberIds], goneAt: 0, prepared: true });
  };
  /** The groups as they are now. What is no longer among them is reported gone, as the runtime does. */
  const now = (...next: Group[]) => {
    const gone = [...groups.values()].filter(g => !next.some(n => n.id === g.id));
    groups.clear();
    for (const g of next) groups.set(g.id, g);
    for (const g of gone) flagged.delete(g.id);
    runtime.onGroupsChanged(gone);
  };
  const of = (ref: string) => teams.groupMeetings.get(ref);
  return { teams, groups, inRoom, flagged, state, meet, prepare, now, of, deleted, inside, watched, notified, notes };
}
const g = (id: string, ...memberIds: string[]): Group => ({ id, memberIds });

describe('the meeting of a group that changes', () => {
  it('stays with the group while people come and go', () => {
    const f = floor();
    f.now(g('g1', 'a', 'b'));
    f.meet('m1', 'g1');
    f.now(g('g1', 'a', 'b', 'c'));
    f.now(g('g1', 'b', 'c'));
    expect(f.of('m1')).toMatchObject({ groupId: 'g1', members: ['b', 'c'], goneAt: 0 });
    expect([...f.flagged]).toEqual(['g1']);
  });

  it('waits five minutes for its people when the group dissolves, and passes to the group they form again', () => {
    const f = floor();
    f.now(g('g1', 'a', 'b', 'c'));
    f.meet('m1', 'g1');
    f.now();
    expect(f.of('m1')).toMatchObject({ groupId: null, members: ['a', 'b', 'c'], goneAt: f.state.now });
    expect([...f.flagged]).toEqual([]);
    // One of them with a stranger is not "its people".
    f.state.now += 60000;
    f.now(g('g2', 'a', 'x'));
    expect(f.of('m1').groupId).toBeNull();
    // Two of them are, under whatever id the new group has.
    f.state.now += 60000;
    f.now(g('g2', 'a', 'x'), g('g3', 'b', 'c'));
    expect(f.of('m1')).toMatchObject({ groupId: 'g3', members: ['b', 'c'], goneAt: 0, url: 'https://teams.test/m1' });
    expect([...f.flagged]).toEqual(['g3']);
    // Not dropped later on account of the time it once waited.
    f.teams.expireGroupMeetings(f.state.now + 10 * GROUP_GRACE_MS);
    expect(f.of('m1')).toBeTruthy();
  });

  it('is dropped when nobody took it over within five minutes', () => {
    const f = floor();
    f.now(g('g1', 'a', 'b'));
    f.meet('m1', 'g1');
    f.now();
    f.teams.expireGroupMeetings(f.state.now + GROUP_GRACE_MS - 1);
    expect(f.of('m1')).toBeTruthy();
    // Too late: they stand together again after the five minutes, and start a new meeting if they want one.
    f.state.now += GROUP_GRACE_MS;
    f.now(g('g2', 'a', 'b'));
    expect(f.of('m1').groupId).toBeNull();
    f.teams.expireGroupMeetings();
    expect(f.of('m1')).toBeUndefined();
    expect([...f.flagged]).toEqual([]);
  });

  it('is carried over when its group merges into one without a meeting', () => {
    const f = floor();
    f.now(g('g1', 'a', 'b'), g('g2', 'c', 'd', 'e'));
    f.meet('m1', 'g1');
    // The groups become one, and it is the other group's id that lives on.
    f.now(g('g2', 'a', 'b', 'c', 'd', 'e'));
    expect(f.of('m1')).toMatchObject({ groupId: 'g2', goneAt: 0 });
    expect([...f.flagged]).toEqual(['g2']);
  });

  it('gives way to the meeting of the larger group when both groups of a merge have one', () => {
    const small = floor();
    small.now(g('g1', 'a', 'b'), g('g2', 'c', 'd', 'e'));
    small.meet('m1', 'g1'); small.meet('m2', 'g2');
    small.now(g('g2', 'a', 'b', 'c', 'd', 'e'));
    // The larger group's meeting stays where it is. The other waits, in case its two step aside again.
    expect(small.of('m2')).toMatchObject({ groupId: 'g2' });
    expect(small.of('m1')).toMatchObject({ groupId: null });
    small.now(g('g2', 'c', 'd', 'e'), g('g3', 'a', 'b'));
    expect(small.of('m1')).toMatchObject({ groupId: 'g3' });

    const large = floor();
    large.now(g('g1', 'a', 'b', 'c'), g('g2', 'd', 'e'));
    large.meet('m1', 'g1'); large.meet('m2', 'g2');
    // This time the id of the smaller group lives on. The larger group's meeting wins all the same.
    large.now(g('g2', 'a', 'b', 'c', 'd', 'e'));
    expect(large.of('m1')).toMatchObject({ groupId: 'g2' });
    expect(large.of('m2')).toBeUndefined();
    expect([...large.flagged]).toEqual(['g2']);
  });

  it('waits when all of its group stand in a room, where the room\'s meeting is the one on offer', () => {
    const f = floor();
    f.now(g('g1', 'a', 'b'));
    f.meet('m1', 'g1');
    f.inRoom.add('a');
    f.now(g('g1', 'a', 'b'));
    // One of them is still offered the group's own.
    expect(f.of('m1').groupId).toBe('g1');
    f.inRoom.add('b');
    f.now(g('g1', 'a', 'b'));
    expect(f.of('m1')).toMatchObject({ groupId: null, members: ['a', 'b'] });
    expect([...f.flagged]).toEqual([]);
    // Back on the open floor within the five minutes, it is theirs again.
    f.inRoom.clear();
    f.now(g('g1', 'a', 'b'));
    expect(f.of('m1').groupId).toBe('g1');
  });

  it('does not let an error in here stop the office', () => {
    const f = floor();
    f.now(g('g1', 'a', 'b'));
    f.meet('m1', 'g1');
    const lines: string[] = [];
    f.teams.onAudit = (action: string) => { lines.push(action); };
    f.teams.runtime.placeOf = () => { throw new Error('boom'); };
    expect(() => f.now(g('g1', 'a', 'b'))).not.toThrow();
    expect(lines).toEqual(['teams.error']);
  });

  it('never shows a meeting that was only prepared, wherever it goes, and drops it without a trace', () => {
    const f = floor();
    f.now(g('g1', 'a', 'b'));
    f.prepare('m1', 'g1');
    f.now(g('g1', 'a', 'b', 'c'));
    f.now();
    expect(f.of('m1')).toMatchObject({ groupId: null, prepared: true });
    // Its people stand together again: it is theirs to open, and still nothing is shown.
    f.now(g('g2', 'a', 'b'));
    expect(f.of('m1')).toMatchObject({ groupId: 'g2', prepared: true });
    expect([...f.flagged]).toEqual([]);
    f.now();
    f.teams.expireGroupMeetings(f.state.now + GROUP_GRACE_MS);
    expect(f.of('m1')).toBeUndefined();
    expect([...f.flagged]).toEqual([]);
  });

  it('lets an opened meeting win a merge over a prepared one, whatever the size of the groups', () => {
    const f = floor();
    f.now(g('g1', 'a', 'b', 'c'), g('g2', 'd', 'e'));
    f.prepare('m1', 'g1'); f.meet('m2', 'g2');
    f.now(g('g1', 'a', 'b', 'c', 'd', 'e'));
    expect(f.of('m2')).toMatchObject({ groupId: 'g1' });
    expect(f.of('m1')).toBeUndefined();
    expect([...f.flagged]).toEqual(['g1']);
  });

  it('never deletes a prepared meeting someone may sit in: the page may have opened it without saying so', () => {
    // Microsoft reports someone inside: it is kept, and not offered, until they have left.
    const sat = floor();
    sat.now(g('g1', 'a', 'b'));
    sat.prepare('m1', 'g1');
    sat.inside.set('m1', 'occupied');
    sat.now();
    sat.teams.expireGroupMeetings(sat.state.now + GROUP_GRACE_MS);
    expect(sat.of('m1')).toBeTruthy();
    expect(sat.deleted).toEqual([]);
    sat.inside.set('m1', 'empty');
    sat.teams.expireGroupMeetings(sat.state.now + GROUP_GRACE_MS);
    expect(sat.of('m1')).toBeUndefined();
    expect(sat.deleted).toEqual(['graph-m1']);
    // Nothing known about who is inside: let go, and left at Microsoft.
    const blind = floor();
    blind.now(g('g1', 'a', 'b'));
    blind.prepare('m1', 'g1');
    blind.now();
    blind.teams.expireGroupMeetings(blind.state.now + GROUP_GRACE_MS);
    expect(blind.of('m1')).toBeUndefined();
    expect(blind.deleted).toEqual([]);
  });

  it('does not delete the prepared meeting that loses a merge unless it is known to be empty', () => {
    const f = floor();
    f.now(g('g1', 'a', 'b', 'c'), g('g2', 'd', 'e'));
    f.prepare('m1', 'g1'); f.meet('m2', 'g2');
    f.now(g('g1', 'a', 'b', 'c', 'd', 'e'));
    expect(f.of('m1')).toBeUndefined();
    expect(f.deleted).toEqual([]);
  });

  it('does not delete a prepared room link it replaces after a day unless the meeting is known to be empty', () => {
    const f = floor();
    const teams = f.teams;
    teams.saveRoomLink(7, 'https://teams.test/room', 'user-1', 'a', 'graph-room');
    const age = (hours: number) => teams.db.setSetting('teams.meeting.room.7', JSON.stringify({ ...JSON.parse(teams.db.setting('teams.meeting.room.7')), at: teams.now() - hours * 3600000 }));
    age(24.5);
    // Made a moment ago: someone holds it, and it is not replaced under them.
    expect(teams.roomLink(7, 'b')).toBe('https://teams.test/room');
    // Handing it out again (a prepare, a press) does not renew the hold.
    f.state.now += 11 * 60000;
    age(24.5);
    expect(teams.roomLink(7, 'b')).toBeNull();
    // And past 25 hours no hold counts, however recent.
    teams.saveRoomLink(7, 'https://teams.test/room', 'user-1', 'a', 'graph-room');
    age(25);
    expect(teams.roomLink(7, 'b')).toBeNull();
    teams.saveRoomLink(7, 'https://teams.test/room', 'user-1', 'a', 'graph-room');
    age(24.5);
    f.state.now += 11 * 60000;
    age(24.5);
    expect(teams.roomLink(7, 'b')).toBeNull();
    expect(f.deleted).toEqual([]);
    // Whoever was handed it is told that it is gone; with no link in it.
    expect(f.notified.at(-1)).toEqual({ to: ['a'], event: { kind: 'meetingGone', key: 'room:7', unopened: true } });
    expect(f.notified.filter(n => n.event.kind === 'meetingGone').map(n => n.to)).toEqual([['a', 'b'], ['a'], ['a']]);
  });

  it('drops a prepared meeting at once when Microsoft refuses to let the office listen to it, and keeps one that was opened', () => {
    const f = floor();
    f.now(g('g1', 'a', 'b'), g('g2', 'c', 'd'));
    f.prepare('m1', 'g1'); f.meet('m2', 'g2');
    f.teams.groupMeetings.get('m1').handed = new Map([['group:g1', new Set(['a'])]]);
    f.teams.refusedAtStart('m1'); f.teams.refusedAtStart('m2');
    expect(f.of('m1')).toBeUndefined();
    expect(f.deleted).toEqual(['graph-m1']);
    expect(f.notified.at(-1)).toEqual({ to: ['a'], event: { kind: 'meetingGone', key: 'group:g1', unopened: true } });
    expect(f.of('m2')).toBeTruthy();
    // A room: the same, and an opened room link stays.
    f.teams.saveRoomLink(7, 'https://teams.test/room', 'user-1', 'a', 'graph-room');
    f.teams.refusedAtStart('room:7');
    expect(f.teams.db.setting('teams.meeting.room.7')).toBeUndefined();
    expect(f.deleted).toEqual(['graph-m1', 'graph-room']);
    f.teams.db.setSetting('teams.meeting.room.8', JSON.stringify({ url: 'https://teams.test/r8', at: f.teams.now(), by: 'user-1', meeting: 'graph-r8' }));
    f.teams.refusedAtStart('room:8');
    expect(f.teams.db.setting('teams.meeting.room.8')).toBeTruthy();
    expect(f.deleted).toEqual(['graph-m1', 'graph-room']);
  });

  it('answers a report during a booking the reporter is invited to as a press does, and refreshes the hold of the room link', async () => {
    const f = floor();
    const teams = f.teams;
    f.inRoom.add('a'); f.inRoom.add('g');
    teams.db.member = (id: string) => ({ role: id === 'g' ? 'guest' : 'member' });
    teams.saveRoomLink(7, 'https://teams.test/room', 'user-1', 'a', 'graph-room');
    const end = teams.now() + 3600000;
    teams.bookings.running = () => ({ joinUrl: 'https://teams.test/booked', subject: 'Review', end });
    teams.bookings.invited = (_b: unknown, user: { id: string }) => user.id === 'user-1';
    f.state.now += 5 * 60000;
    const told = { subject: 'Review', end: new Date(end).toISOString() };
    const r = await teams.meeting({ id: 'user-1', lang: 'en' }, 'a', { opened: { key: 'room:7', url: 'https://teams.test/room' } });
    expect(r).toEqual({ url: 'https://teams.test/booked', scope: 'room', id: 7, name: 'Room', created: true, booking: { ...told, ref: refOf('https://teams.test/booked') } });
    expect(teams.handedAt.get(7)).toBe(f.state.now);
    // Not invited: the room's link, and that a booking runs.
    expect(await teams.meeting({ id: 'user-2', lang: 'en' }, 'a', { opened: { key: 'room:7', url: 'https://teams.test/room' } })).toEqual({ url: 'https://teams.test/room', scope: 'room', id: 7, name: 'Room', created: false, booked: true, bookedMeeting: told });
    expect(await teams.meeting({ id: 'user-3', lang: 'en' }, 'g', { opened: { key: 'room:7', url: 'https://teams.test/room' } })).toEqual({ url: 'https://teams.test/room', scope: 'room', id: 7, name: 'Room', created: false, booked: true });
  });

  it('prepares no meeting of its own for a room while a booked meeting runs there or a meeting of a calendar holds it, and does again once it is over', async () => {
    const f = floor();
    const teams = f.teams;
    f.inRoom.add('a');
    teams.db.member = () => ({ role: 'member' });
    teams.connected.add('user-1');
    teams.create = vi.fn(async () => ({ url: 'https://teams.test/new', id: 'graph-new' }));
    const user: any = { id: 'user-1', lang: 'en' };
    const end = teams.now() + 3600000;
    let running: any = { id: 'cal:abc', joinUrl: 'https://teams.test/held', subject: '', end };
    teams.bookings.running = () => running;
    teams.bookings.invited = () => false;
    // Not invited, standing in a held room: nothing is made at Microsoft, nothing is kept or listened to.
    await expect(teams.meeting(user, 'a', { prepare: true })).rejects.toMatchObject({ code: 'booked' });
    // The same for a real booking with a Teams meeting.
    running = { id: 'b1', joinUrl: 'https://teams.test/booked', subject: 'Review', end };
    await expect(teams.meeting(user, 'a', { prepare: true })).rejects.toMatchObject({ code: 'booked' });
    expect(teams.create).not.toHaveBeenCalled();
    expect(teams.db.setting('teams.meeting.room.7')).toBeUndefined();
    expect(f.watched).toEqual([]);
    // Invited: the booked meeting's link, as at a press, and still nothing made.
    teams.bookings.invited = () => true;
    expect(await teams.meeting(user, 'a', { prepare: true })).toMatchObject({ url: 'https://teams.test/booked', booking: { subject: 'Review' } });
    expect(teams.create).not.toHaveBeenCalled();
    // A press by who is not invited still opens the room's own meeting, as before.
    teams.bookings.invited = () => false;
    expect(await teams.meeting(user, 'a')).toMatchObject({ url: 'https://teams.test/new', created: true, booked: true });
    expect(teams.create).toHaveBeenCalledTimes(1);
    // A booking without a Teams meeting leaves the room its own: prepared as always.
    teams.clearRoomLink(7);
    running = { id: 'b2', joinUrl: '', subject: 'Lunch', end };
    expect(await teams.meeting(user, 'a', { prepare: true })).toMatchObject({ url: 'https://teams.test/new', created: false });
    expect(teams.create).toHaveBeenCalledTimes(2);
    // Over: prepared again.
    teams.clearRoomLink(7);
    running = null;
    expect(await teams.meeting(user, 'a', { prepare: true })).toMatchObject({ url: 'https://teams.test/new', scope: 'room', id: 7 });
    expect(teams.create).toHaveBeenCalledTimes(3);
  });

  it('listens from the moment a meeting is prepared, and says once that it was opened, however many press', async () => {
    const f = floor();
    const teams = f.teams;
    f.now(g('g1', 'a', 'b'));
    teams.db.member = () => ({ role: 'member' });
    teams.connected.add('user-1');
    let release: () => void = () => {};
    teams.create = vi.fn(() => new Promise(r => { release = () => r({ url: 'https://teams.test/new', id: 'graph-new' }); }));
    const user: any = { id: 'user-1', lang: 'en' };
    const prep = teams.meeting(user, 'a', { prepare: true });
    const [pressA, pressB] = [teams.meeting(user, 'a'), teams.meeting({ ...user, id: 'user-2' }, 'b')];
    release();
    const answers = await Promise.all([prep, pressA, pressB]);
    expect(teams.create).toHaveBeenCalledTimes(1);
    expect(f.watched).toHaveLength(1);
    expect(answers.map(a => a.created)).toEqual([false, true, false]);
    expect(f.notified.filter(n => n.event.kind === 'meeting')).toHaveLength(1);
    expect([...f.flagged]).toEqual(['g1']);
  });

  it('opens a prepared meeting of a group when Microsoft reports someone inside, with nobody named as its opener', () => {
    const f = floor();
    f.now(g('g1', 'a', 'b'));
    f.prepare('m1', 'g1');
    f.teams.openedOutside('m1');
    expect(f.of('m1').prepared).toBeUndefined();
    expect([...f.flagged]).toEqual(['g1']);
    expect(f.notified.filter(n => n.event.kind === 'meeting')).toEqual([{ to: ['a', 'b'], event: { kind: 'meeting', from: '', scope: 'group', id: 'g1' } }]);
    expect(f.notes.filter(n => n.action === 'meeting.opened_outside')).toEqual([{ action: 'meeting.opened_outside', fields: { place: 'conversation' } }]);
    // Reported again: it is open already, nothing more happens.
    f.teams.openedOutside('m1');
    expect(f.notified.filter(n => n.event.kind === 'meeting')).toHaveLength(1);
    expect(f.notes.filter(n => n.action === 'meeting.opened_outside')).toHaveLength(1);
  });

  it('leaves a meeting someone opened in the office as it is when Microsoft reports someone inside', () => {
    const f = floor();
    f.now(g('g1', 'a', 'b'));
    f.meet('m1', 'g1');
    f.teams.openedOutside('m1');
    expect(f.notified).toEqual([]);
    expect(f.notes.filter(n => n.action === 'meeting.opened_outside')).toEqual([]);
  });

  it('opens a prepared room link when Microsoft reports someone inside, and tells who stands in the room without a name', () => {
    const f = floor();
    f.inRoom.add('a'); f.inRoom.add('b');
    f.now(g('g1', 'a', 'b'));
    f.teams.saveRoomLink(7, 'https://teams.test/room', 'user-1', 'a', 'graph-room');
    expect(f.flagged.has('room:7')).toBe(false);
    f.teams.openedOutside('room:7');
    expect(f.flagged.has('room:7')).toBe(true);
    expect(JSON.parse(f.teams.db.setting('teams.meeting.room.7')).prepared).toBeUndefined();
    expect(f.notified.filter(n => n.event.kind === 'meeting')).toEqual([{ to: ['a', 'b'], event: { kind: 'meeting', from: '', scope: 'room', id: 7 } }]);
    expect(f.notes.filter(n => n.action === 'meeting.opened_outside')).toEqual([{ action: 'meeting.opened_outside', fields: { place: 'room Room' } }]);
  });
});
