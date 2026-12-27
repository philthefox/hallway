import { describe, expect, it } from 'vitest';
import { FREE_POLLS, HomeWalks, JOIN_WINDOW_MS, MOVING_MS, WALK_START_MS, readingOf, type HomeWorld, type Spot } from './home-walks.ts';

/** A reading by the activity that gives it; anything else is the activity itself. */
const ACT: Record<string, string> = { call: 'InAConferenceCall', free: 'Available', unknown: 'DoNotDisturb' };
const act = (r: string | null) => (r === null ? null : ACT[r] ?? r);

/**
 * A floor with two rooms to meet in: room 3 (a Teams zone) at x 0-3, room 40 (a booked room) at
 * x 10-13, both at y 0-2. Desks and the kitchen lie below. Figures arrive where they are walked at once.
 */
function world() {
  const rooms = [{ id: 3, x: 0 }, { id: 40, x: 10 }];
  const people = new Map<string, { x: number; y: number; seated: boolean; online: boolean; desk: [number, number] | null }>();
  const state = { now: 1_000_000, on: true, reported: new Set<string>(), private: new Set<string>(), meetingRooms: new Map<string, number>([['cal:booked', 40]]), walks: [] as [string, Spot][], guarded: [] as string[], notes: [] as Record<string, unknown>[] };
  const roomAt = (x: number, y: number) => rooms.find(r => x >= r.x && x < r.x + 4 && y >= 0 && y < 3)?.id ?? null;
  const w: HomeWorld = {
    now: () => state.now,
    on: () => state.on,
    member: id => people.get(id) ?? null,
    deskSeat: id => people.get(id)?.desk ?? null,
    roomAt,
    roomOfMeeting: m => (m.startsWith('room:') ? Number(m.slice(5)) : state.meetingRooms.get(m) ?? null),
    privateMeeting: m => state.private.has(m),
    reported: m => state.reported.has(m),
    taken: () => new Set([...people.values()].filter(p => p.online).map(p => `${p.x},${p.y}`)),
    freeNear: (x, y) => ({ x: x + 1, y, sit: false }),
    walk: (id, to) => { state.walks.push([id, to]); const p = people.get(id)!; Object.assign(p, { x: to.x, y: to.y, seated: to.sit }); return true; },
    walked: id => { state.guarded.push(id); },
    note: (action, fields) => { state.notes.push({ action, ...fields }); },
  };
  const home = new HomeWalks(w);
  const add = (id: string, x: number, y: number, desk: [number, number] | null = null) => { people.set(id, { x, y, seated: false, online: true, desk }); return people.get(id)!; };
  /** Steps by hand from where the figure stands to a tile, as a page does: one call before each step. */
  const stepTo = (id: string, x: number, y: number) => { home.manual(id); Object.assign(people.get(id)!, { x, y, seated: false }); };
  const wait = (ms: number) => { state.now += ms; };
  /** One poll of presence, a while after the last. */
  const poll = (id: string, r: string | null, ms = 15000) => { wait(ms); return home.presence(id, act(r)); };
  const joined = (id: string, meeting: string, roomId: number, r: string | null) => home.joined(id, meeting, roomId, act(r));
  return { home, state, people, add, stepTo, wait, poll, joined };
}

describe('what a reading of Teams presence says about a call', () => {
  it('takes a call, a conference call (a joined Teams meeting) and presenting as a call, "in a meeting" of the calendar as none, and what is set by hand as nothing', () => {
    expect(['InACall', 'InAConferenceCall', 'Presenting'].map(a => readingOf(a))).toEqual(['call', 'call', 'call']);
    expect(['Available', 'InAMeeting', 'OffWork', 'Offline'].map(a => readingOf(a))).toEqual(['free', 'free', 'free', 'free']);
    expect(['DoNotDisturb', 'Away', 'BeRightBack', 'Busy', 'Inactive', 'PresenceUnknown', ''].map(a => readingOf(a))).toEqual(Array(7).fill('unknown'));
  });
});

describe('back to the desk after hanging up, by what Microsoft reports', () => {
  it('walks who leaves the room\'s own meeting from the room to the seat of their desk, at once, and keeps walking to a room off them for a while', () => {
    const { home, state, add } = world();
    add('ada', 1, 1, [5, 8]);
    expect(home.left('ada', 'room:3')).toBe(true);
    expect(state.walks).toEqual([['ada', { x: 5, y: 8, sit: true }]]);
    expect(state.guarded).toEqual(['ada']);
  });

  it('walks back from a booked room whose meeting they were in, and from a room a meeting of a calendar holds, but never for a private one', () => {
    const { home, state, add } = world();
    add('ada', 11, 1, [5, 8]);
    expect(home.left('ada', 'cal:booked')).toBe(true);
    add('ben', 1, 1, [6, 8]);
    state.meetingRooms.set('cal:held', 3);
    expect(home.left('ben', 'cal:held')).toBe(true);
    expect(state.walks.map(([id, to]) => [id, to.x])).toEqual([['ada', 5], ['ben', 6]]);
    // A meeting in no room (a call of a group, one of a calendar without a room): nobody walks.
    add('cy', 1, 2, [7, 8]);
    expect(home.left('cy', 'group:g1')).toBe(false);
    expect(home.left('cy', 'cal:nowhere')).toBe(false);
    // Private or confidential: nobody is moved for it.
    state.meetingRooms.set('cal:secret', 3);
    state.private.add('cal:secret');
    expect(home.left('cy', 'cal:secret')).toBe(false);
  });

  it('walks home who took another seat in the room by hand during the meeting: only a step after hanging up keeps them', () => {
    const { home, state, add, stepTo, wait } = world();
    add('ada', 1, 1, [5, 8]);
    wait(60000); stepTo('ada', 2, 1);
    wait(10 * 60000);
    expect(home.left('ada', 'room:3')).toBe(true);
    expect(state.walks).toEqual([['ada', { x: 5, y: 8, sit: true }]]);
  });

  it('without a desk: back to where they stood before walking into the room, never to a place in it, else stays', () => {
    const { home, state, add, stepTo, wait } = world();
    add('ada', 20, 8);
    // Stood at the kitchen, then walked into room 3, a step at a time.
    wait(60000);
    stepTo('ada', 19, 8); wait(300); stepTo('ada', 3, 3); wait(300); stepTo('ada', 2, 1);
    wait(10 * 60000);
    expect(home.left('ada', 'room:3')).toBe(true);
    expect(state.walks).toEqual([['ada', { x: 20, y: 8, sit: false }]]);
    // Came in from another room to meet in: no place to go back to outside, stays.
    const b = add('ben', 12, 1);
    wait(60000); stepTo('ben', 4, 1); wait(300); stepTo('ben', 2, 2);
    wait(60000);
    expect(home.left('ben', 'room:3')).toBe(false);
    expect(b).toMatchObject({ x: 2, y: 2 });
  });

  it('stays when the desk is in the room they stand in', () => {
    const { home, state, add } = world();
    add('ada', 1, 1, [2, 2]);
    expect(home.left('ada', 'room:3')).toBe(false);
    expect(state.walks).toEqual([]);
  });

  it('never goes against the member: elsewhere by now, stepping this moment, offline, or switched off', () => {
    const { home, state, add, stepTo, wait, people } = world();
    add('ada', 20, 8, [5, 8]);
    // Walked out by hand while still in the meeting: not in the room any more, stays where she went.
    expect(home.left('ada', 'room:3')).toBe(false);
    add('ben', 1, 1, [6, 8]);
    stepTo('ben', 2, 1);
    wait(MOVING_MS - 500);
    expect(home.left('ben', 'room:3')).toBe(false);
    wait(60000);
    people.get('ben')!.online = false;
    expect(home.left('ben', 'room:3')).toBe(false);
    people.get('ben')!.online = true;
    state.on = false;
    expect(home.left('ben', 'room:3')).toBe(false);
    state.on = true;
    expect(home.left('ben', 'room:3')).toBe(true);
    expect(state.walks.map(([id]) => id)).toEqual(['ben']);
  });

  it('goes next to the desk when someone else stands on its seat', () => {
    const { home, state, add } = world();
    add('ada', 1, 1, [5, 8]);
    add('cy', 5, 8);
    home.left('ada', 'room:3');
    expect(state.walks).toEqual([['ada', { x: 6, y: 8, sit: false }]]);
  });
});

describe('back to the desk after hanging up, by Teams presence', () => {
  it('takes a call that began soon after the office handed the meeting, and two polls without one, as having hung up', () => {
    const { home, state, add, poll, people, joined } = world();
    add('ada', 1, 1, [5, 8]);
    joined('ada', 'room:3', 3, 'free');
    poll('ada', 'call');
    for (let i = 0; i < 20; i++) poll('ada', 'call', 60000);
    expect(FREE_POLLS).toBe(2);
    // One poll without a call is not enough: a moment between two calls.
    expect(poll('ada', 'free')).toBe(false);
    expect(poll('ada', 'call')).toBe(false);
    expect(poll('ada', 'free')).toBe(false);
    expect(poll('ada', 'free')).toBe(true);
    expect(state.walks).toEqual([['ada', { x: 5, y: 8, sit: true }]]);
    expect(state.guarded).toEqual(['ada']);
    // Forgotten after that: a later call and its end walk nobody.
    Object.assign(people.get('ada')!, { x: 1, y: 1 });
    poll('ada', 'call'); poll('ada', 'free');
    expect(poll('ada', 'free')).toBe(false);
  });

  it('takes "do not disturb", away and the like set by hand during the call for nothing: neither free nor hung up', () => {
    const { home, state, add, poll, joined } = world();
    add('ada', 1, 1, [5, 8]);
    joined('ada', 'room:3', 3, 'free');
    poll('ada', 'call');
    for (let i = 0; i < 10; i++) expect(poll('ada', 'DoNotDisturb')).toBe(false);
    expect(poll('ada', 'Away')).toBe(false);
    expect(state.walks).toEqual([]);
    // Then the call ends for real.
    poll('ada', 'free');
    expect(poll('ada', 'free')).toBe(true);
  });

  it('walks nobody for "in a meeting" from the calendar, nor for a call that was there before or began much later', () => {
    const { home, state, add, wait, poll, joined } = world();
    // Invited to the room's booking; a meeting of the calendar is no call, so presence never showed one. Talk pressed, never joined.
    add('ada', 11, 1, [5, 8]);
    joined('ada', 'cal:booked', 40, 'InAMeeting');
    for (let i = 0; i < 5; i++) expect(poll('ada', 'InAMeeting')).toBe(false);
    for (let i = 0; i < 3; i++) expect(poll('ada', 'free')).toBe(false);
    // On another call already when Talk was pressed, and hanging that up.
    add('ben', 1, 1, [6, 8]);
    joined('ben', 'room:3', 3, 'call');
    poll('ben', 'call');
    poll('ben', 'free');
    expect(poll('ben', 'free')).toBe(false);
    // Talk pressed, not joined; a call begins later.
    add('cy', 1, 2, [7, 8]);
    joined('cy', 'room:3', 3, 'free');
    wait(JOIN_WINDOW_MS);
    poll('cy', 'call');
    poll('cy', 'free');
    expect(poll('cy', 'free')).toBe(false);
    expect(state.walks).toEqual([]);
  });

  it('leaves it to what Microsoft reports where it tells the office about the meeting, and moves nobody for a private one', () => {
    const { home, state, add, poll, joined } = world();
    state.reported.add('room:3');
    add('ada', 1, 1, [5, 8]);
    joined('ada', 'room:3', 3, 'free');
    poll('ada', 'call'); poll('ada', 'free');
    expect(poll('ada', 'free')).toBe(false);
    state.meetingRooms.set('cal:secret', 40);
    state.private.add('cal:secret');
    add('ben', 11, 1, [6, 8]);
    joined('ben', 'cal:secret', 40, 'free');
    poll('ben', 'call'); poll('ben', 'free');
    expect(poll('ben', 'free')).toBe(false);
    expect(state.walks).toEqual([]);
  });

  it('counts two polls without a call only in a row: one that says nothing between them starts over', () => {
    const { state, add, poll, joined } = world();
    add('ada', 1, 1, [5, 8]);
    joined('ada', 'room:3', 3, 'free');
    poll('ada', 'call');
    expect(poll('ada', 'free')).toBe(false);
    expect(poll('ada', 'Busy')).toBe(false);
    expect(poll('ada', 'free')).toBe(false);
    expect(state.walks).toEqual([]);
    expect(poll('ada', 'free')).toBe(true);
  });

  it('takes "in a meeting" after a call in a room\'s own meeting for nothing, which no calendar has; for a booking it is free', () => {
    const { state, add, poll, joined } = world();
    add('ada', 1, 1, [5, 8]);
    joined('ada', 'room:3', 3, 'free');
    // Before any call it is the calendar's: free.
    poll('ada', 'InAMeeting');
    poll('ada', 'call');
    for (let i = 0; i < 5; i++) expect(poll('ada', 'InAMeeting')).toBe(false);
    expect(state.walks).toEqual([]);
    poll('ada', 'free');
    expect(poll('ada', 'free')).toBe(true);
    add('ben', 11, 1, [6, 8]);
    joined('ben', 'cal:booked', 40, 'free');
    poll('ben', 'call');
    poll('ben', 'InAMeeting');
    expect(poll('ben', 'InAMeeting')).toBe(true);
  });

  it('logs each change of the activity while a meeting is handed: the activity, room or calendar, seconds since, and nothing more', () => {
    const { state, add, poll, joined } = world();
    add('ada', 1, 1, [5, 8]);
    joined('ada', 'room:3', 3, 'free');
    poll('ada', 'call');
    poll('ada', 'call');
    poll('ada', null);
    poll('ada', '');
    poll('ada', 'evil link https://x');
    poll('ada', 'free');
    expect(state.notes).toEqual([
      { action: 'home.presence', member: 'ada', kind: 'room', activity: 'Available', afterSeconds: 0 },
      { action: 'home.presence', member: 'ada', kind: 'room', activity: 'InAConferenceCall', afterSeconds: 15 },
      { action: 'home.presence', member: 'ada', kind: 'room', activity: 'Other', afterSeconds: 75 },
      { action: 'home.presence', member: 'ada', kind: 'room', activity: 'Available', afterSeconds: 90 },
    ]);
    // Nothing handed: nothing logged.
    add('ben', 1, 2, [6, 8]);
    poll('ben', 'call');
    expect(state.notes).toHaveLength(4);
  });

  it('walks nobody who stepped by hand since presence last showed the call', () => {
    const { home, state, add, wait, poll, stepTo, joined } = world();
    add('ada', 1, 1, [5, 8]);
    joined('ada', 'room:3', 3, 'free');
    poll('ada', 'call');
    // Hung up, stood up and took another seat in the room before the next readings: that is hers.
    wait(5000); stepTo('ada', 2, 1);
    wait(WALK_START_MS + MOVING_MS);
    poll('ada', 'free');
    expect(poll('ada', 'free')).toBe(false);
    expect(state.walks).toEqual([]);
  });
});
