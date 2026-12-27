import { describe, expect, it } from 'vitest';
import { EMPTY_GRACE_MS, MeetingWalks, RETURN_GUARD_MS, type Spot, type WalkWorld } from './meeting-walks.ts';

/**
 * A floor of three meeting rooms in a row, each 4 x 3 tiles with two seats, and desks below them:
 * room 1 at x 0-3, room 2 at x 10-13, room 3 at x 20-23, all at y 0-2. Figures arrive where they
 * are walked at once.
 */
function world() {
  const rooms = [1, 2, 3].map((id, i) => ({ id, x: i * 10, y: 0, w: 4, h: 3 }));
  const people = new Map<string, { x: number; y: number; seated: boolean; online: boolean; desk: [number, number] | null }>();
  const state = {
    now: 1_000_000, on: true, booked: new Set<number>(), occupied: new Set<string>(),
    /** Real bookings that begin later: room, start. */
    later: new Map<number, number>(),
    /** `<member> <meeting>`: in it or invited. */
    belongs: new Set<string>(),
    /** `<member> <meeting>`: Microsoft reports them inside it. */
    inside: new Set<string>(),
    /** Tiles of visitor figures. */
    visitors: new Set<string>(),
    meetings: new Map<string, { end: number; roomAreaId: number | null; private?: boolean }>(), walks: [] as [string, Spot][], changed: 0,
  };
  const roomAt = (x: number, y: number) => rooms.find(r => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h)?.id ?? null;
  const w: WalkWorld = {
    now: () => state.now,
    on: () => state.on,
    meeting: ref => state.meetings.get(ref) ?? null,
    occupied: ref => state.occupied.has(ref),
    member: id => people.get(id) ?? null,
    deskSeat: id => people.get(id)?.desk ?? null,
    rooms: () => rooms,
    roomAt,
    peopleIn: roomId => [...people].filter(([, p]) => p.online && roomAt(p.x, p.y) === roomId).map(([id]) => id),
    booked: (roomId, until) => state.booked.has(roomId) || (state.later.has(roomId) && state.later.get(roomId)! < until),
    freeNear: (x, y) => { for (let d = 1; d < 5; d++) if (![...people.values()].some(p => p.online && p.x === x + d && p.y === y)) return { x: x + d, y, sit: false }; return null; },
    tilesOf: roomId => {
      const r = rooms.find(x => x.id === roomId)!, out: Spot[] = [{ x: r.x, y: r.y, sit: true }, { x: r.x + 1, y: r.y, sit: true }];
      for (let y = r.y + 1; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) out.push({ x, y, sit: false });
      return out;
    },
    belongs: (p, ref) => state.belongs.has(`${p} ${ref}`),
    inside: (p, ref) => state.inside.has(`${p} ${ref}`),
    taken: () => new Set([...[...people.values()].filter(p => p.online).map(p => `${p.x},${p.y}`), ...state.visitors]),
    walk: (id, to) => { state.walks.push([id, to]); const p = people.get(id)!; p.x = to.x; p.y = to.y; p.seated = to.sit; return true; },
    changed: () => { state.changed++; },
  };
  const walks = new MeetingWalks(w);
  const add = (id: string, x: number, y: number, desk: [number, number] | null = [x, y]) => people.set(id, { x, y, seated: !!desk, online: true, desk });
  const meeting = (ref: string, roomAreaId: number | null = null, minutes = 60) => state.meetings.set(ref, { end: state.now + minutes * 60000, roomAreaId });
  return { walks, state, people, add, meeting, roomAt };
}

describe('walking to a room for a meeting of the calendar', () => {
  it('goes to the room the entry names first, even when another room is nearer', () => {
    const { walks, state, add, meeting, roomAt, people } = world();
    add('ada', 11, 8);
    meeting('cal:a', 3);
    walks.entered('ada', 'cal:a');
    expect(walks.roomOf('cal:a')).toBe(3);
    expect(roomAt(people.get('ada')!.x, people.get('ada')!.y)).toBe(3);
    // To a seat, sitting down.
    expect(state.walks).toEqual([['ada', { x: 20, y: 0, sit: true }]]);
    expect(state.changed).toBe(1);
  });

  it('else to the room someone of the same meeting went to, on the next free seat', () => {
    const { walks, state, add, meeting } = world();
    add('ada', 11, 8); add('ben', 21, 8);
    meeting('cal:a');
    walks.entered('ada', 'cal:a');
    walks.entered('ben', 'cal:a');
    expect(walks.roomOf('cal:a')).toBe(2);
    expect(state.walks).toEqual([['ada', { x: 10, y: 0, sit: true }], ['ben', { x: 11, y: 0, sit: true }]]);
  });

  it('else to the free room nearest to the desk: not booked, not held by another meeting, nobody in it', () => {
    const { walks, state, add, meeting } = world();
    add('ada', 11, 8); add('cy', 12, 2, null); add('ben', 10, 8);
    meeting('cal:a'); meeting('cal:b'); meeting('cal:c');
    state.booked.add(1);
    // Room 2 is nearest, but Cy stands in it; room 1 is booked: room 3.
    walks.entered('ada', 'cal:a');
    expect(walks.roomOf('cal:a')).toBe(3);
    // Then for another meeting: 2 has Cy, 3 is held, 1 is booked: none free, Ben stays.
    walks.entered('ben', 'cal:b');
    expect(walks.roomOf('cal:b')).toBeNull();
    expect(state.walks.map(([id]) => id)).toEqual(['ada']);
  });

  it('measures from where the member stands when they have no desk', () => {
    const { walks, add, meeting } = world();
    add('ada', 1, 8, null);
    meeting('cal:a');
    walks.entered('ada', 'cal:a');
    expect(walks.roomOf('cal:a')).toBe(1);
  });

  it('walks back once the member left, a minute after setting out at the soonest, and sits down again', () => {
    const { walks, state, add, meeting, people } = world();
    add('ada', 11, 8);
    meeting('cal:a');
    walks.entered('ada', 'cal:a');
    state.now += 20000;
    walks.left('ada', 'cal:a');
    walks.tick();
    expect(people.get('ada')).toMatchObject({ x: 10, y: 0 });
    state.now += RETURN_GUARD_MS - 20000;
    walks.tick();
    expect(state.walks.at(-1)).toEqual(['ada', { x: 11, y: 8, sit: true }]);
    expect(people.get('ada')).toMatchObject({ x: 11, y: 8, seated: true });
  });

  it('walks back at once when the meeting ends for them after the guard, to the desk rather than where the walk began', () => {
    const { walks, state, add, meeting, people } = world();
    // Ada was at the kitchen (30, 8) when the meeting began; her desk is at (11, 8).
    add('ada', 30, 8, [11, 8]);
    people.get('ada')!.seated = false;
    meeting('cal:a');
    walks.entered('ada', 'cal:a');
    state.now += 10 * 60000;
    expect(walks.left('ada', 'cal:a')).toBe(true);
    // No tick needed: at once.
    expect(state.walks.at(-1)).toEqual(['ada', { x: 11, y: 8, sit: true }]);
    // Who was never walked there is not this module's: it says so.
    add('ben', 11, 1, [12, 8]);
    walks.entered('ben', 'cal:b');
    expect(walks.left('ben', 'cal:b')).toBe(false);
  });

  it('does not walk back who comes back into the meeting before, and does not walk off again a moment after walking back', () => {
    const { walks, state, add, meeting } = world();
    add('ada', 11, 8);
    meeting('cal:a');
    walks.entered('ada', 'cal:a');
    walks.left('ada', 'cal:a');
    state.now += 10000;
    walks.entered('ada', 'cal:a');
    state.now += RETURN_GUARD_MS;
    walks.tick();
    expect(state.walks).toHaveLength(1);
    // Now out for good, walked back, and Microsoft flickers once more.
    walks.left('ada', 'cal:a');
    walks.tick();
    expect(state.walks).toHaveLength(2);
    state.now += 5000;
    walks.entered('ada', 'cal:a');
    expect(state.walks).toHaveLength(2);
    // After the minute it would walk again.
    state.now += RETURN_GUARD_MS;
    walks.tick();
    walks.left('ada', 'cal:a');
    walks.entered('ada', 'cal:a');
    expect(state.walks).toHaveLength(3);
  });

  it('never undoes a move by hand: who walked off is not walked back, nor into the room again for the same meeting', () => {
    const { walks, state, add, meeting } = world();
    add('ada', 11, 8);
    meeting('cal:a');
    walks.entered('ada', 'cal:a');
    walks.manual('ada');
    // Still in the meeting, Microsoft says so again: stays out.
    walks.entered('ada', 'cal:a');
    walks.left('ada', 'cal:a');
    state.now += RETURN_GUARD_MS;
    walks.tick();
    expect(state.walks).toHaveLength(1);
  });

  it('keeps the room as the meeting\'s while who walked out by hand is still in it: the plate does not follow the figure', () => {
    const { walks, state, add, meeting, people } = world();
    add('ada', 11, 8);
    meeting('cal:a');
    walks.entered('ada', 'cal:a');
    state.occupied.add('cal:a');
    const room = walks.roomOf('cal:a');
    expect(room).not.toBeNull();
    // Ada walks out by hand, far away, and stays in the meeting in Teams.
    walks.manual('ada');
    Object.assign(people.get('ada')!, { x: 30, y: 8, seated: false });
    for (let i = 0; i < 10; i++) { state.now += 60000; walks.tick(); }
    expect(walks.roomOf('cal:a')).toBe(room);
    // She hangs up: the meeting is empty, and two minutes later the room is free.
    state.occupied.delete('cal:a');
    walks.left('ada', 'cal:a');
    walks.tick();
    state.now += EMPTY_GRACE_MS;
    walks.tick();
    expect(walks.roomOf('cal:a')).toBeNull();
  });

  it('does not walk off to a room right after a walk home on hanging up, and hands who moved by hand to that walk home', () => {
    const { walks, state, add, meeting } = world();
    add('ada', 11, 8);
    meeting('cal:a');
    walks.guard('ada');
    walks.entered('ada', 'cal:a');
    expect(state.walks).toEqual([]);
    state.now += RETURN_GUARD_MS;
    walks.tick();
    // Back in the same meeting within the guard: nothing more; she walks herself. Later meetings walk her as usual.
    meeting('cal:b');
    walks.entered('ada', 'cal:b');
    expect(state.walks).toHaveLength(1);
    // Moved by hand in the room, then hung up: not walked back from here (home-walks.ts walks her to the desk).
    walks.manual('ada');
    state.now += RETURN_GUARD_MS;
    expect(walks.left('ada', 'cal:b')).toBe(false);
    walks.tick();
    expect(state.walks).toHaveLength(1);
  });

  it('walks back who the office forgot without a reported leave once the meeting is over, and lets go of the room', () => {
    const { walks, state, add, meeting, people } = world();
    add('ada', 11, 8);
    add('ben', 21, 8);
    meeting('cal:a', null, 30);
    walks.entered('ada', 'cal:a');
    walks.entered('ben', 'cal:a');
    expect(walks.roomOf('cal:a')).toBe(2);
    // Forgotten (a subscription made anew): no left. Ben is still reported inside, the meeting runs over.
    state.inside.add('ben cal:a');
    state.now += 20 * 60000;
    walks.tick();
    expect(state.walks).toHaveLength(2);
    state.now += 11 * 60000;
    walks.tick();
    // Back to the seat of the desk; whoever is still reported inside stays.
    expect(state.walks).toHaveLength(3);
    expect(state.walks[2]).toEqual(['ada', { x: 11, y: 8, sit: true }]);
    expect(people.get('ben')!.y).toBe(0);
    expect(walks.roomOf('cal:a')).toBeNull();
    // Moved by hand during the meeting: not walked back from here.
    state.now += RETURN_GUARD_MS;
    meeting('cal:b', null, 30);
    walks.entered('ada', 'cal:b');
    walks.manual('ada');
    state.now += 31 * 60000;
    walks.tick();
    expect(state.walks).toHaveLength(4);
  });

  it('does not walk, nor back, who already stands in the room', () => {
    const { walks, state, add, meeting } = world();
    add('ada', 21, 2, null);
    meeting('cal:a', 3);
    walks.entered('ada', 'cal:a');
    walks.left('ada', 'cal:a');
    state.now += RETURN_GUARD_MS;
    walks.tick();
    expect(state.walks).toEqual([]);
    expect(walks.roomOf('cal:a')).toBe(3);
  });

  it('keeps the room until the meeting ends, or two minutes after Microsoft reports it empty', () => {
    const { walks, state, add, meeting } = world();
    add('ada', 11, 8);
    meeting('cal:a', null, 30);
    walks.entered('ada', 'cal:a');
    state.occupied.add('cal:a');
    walks.tick();
    expect(walks.roomOf('cal:a')).toBe(2);
    // Empty without anyone seen leaving (after a restart Microsoft has said nothing yet): kept.
    state.occupied.delete('cal:a');
    state.now += 3 * EMPTY_GRACE_MS;
    walks.tick();
    expect(walks.roomOf('cal:a')).toBe(2);
    walks.manual('ada');
    walks.left('ada', 'cal:a');
    walks.tick();
    state.now += EMPTY_GRACE_MS - 1;
    walks.tick();
    expect(walks.roomOf('cal:a')).toBe(2);
    // Someone back inside within the grace: kept.
    state.occupied.add('cal:a');
    walks.tick();
    state.occupied.delete('cal:a');
    state.now += 1;
    walks.tick();
    expect(walks.roomOf('cal:a')).toBe(2);
    state.now += EMPTY_GRACE_MS;
    walks.tick();
    expect(walks.roomOf('cal:a')).toBeNull();
    // And at the end in the calendar, however full it is.
    meeting('cal:b', null, 5);
    walks.entered('ada', 'cal:b');
    state.occupied.add('cal:b');
    state.now += 5 * 60000;
    walks.tick();
    expect(walks.roomOf('cal:b')).toBeNull();
  });

  it('does nothing while switched off, and lets go of everything when switched off', () => {
    const { walks, state, add, meeting } = world();
    add('ada', 11, 8); add('ben', 1, 8);
    meeting('cal:a');
    walks.entered('ada', 'cal:a');
    state.on = false;
    walks.clear();
    expect(walks.rooms().size).toBe(0);
    walks.entered('ben', 'cal:a');
    walks.left('ada', 'cal:a');
    state.now += RETURN_GUARD_MS;
    walks.tick();
    expect(state.walks).toHaveLength(1);
  });
});

describe('walking to a room: privacy, bookings and restarts', () => {
  it('walks nobody anywhere for a private or confidential meeting, and holds no room for it', () => {
    const { walks, state, add, meeting } = world();
    add('ada', 11, 8); add('ben', 12, 8);
    meeting('cal:p', 3);
    state.meetings.get('cal:p')!.private = true;
    walks.entered('ada', 'cal:p');
    walks.entered('ben', 'cal:p');
    expect(state.walks).toEqual([]);
    expect(walks.rooms().size).toBe(0);
  });

  it('skips a room with a real booking that begins before the meeting ends', () => {
    const { walks, state, add, meeting } = world();
    add('ada', 11, 8);
    meeting('cal:a', null, 60);
    // Room 2 is nearest but booked from in half an hour; room 1 is booked only after the meeting.
    state.later.set(2, state.now + 30 * 60000);
    state.later.set(1, state.now + 90 * 60000);
    walks.entered('ada', 'cal:a');
    expect(walks.roomOf('cal:a')).toBe(1);
  });

  it('after a restart takes the room the member already stands in, and walks nobody back from it', () => {
    const { walks, state, add, meeting } = world();
    add('ada', 22, 1, [11, 8]);
    add('ben', 11, 9);
    meeting('cal:a');
    walks.entered('ada', 'cal:a');
    expect(walks.roomOf('cal:a')).toBe(3);
    // Ben, of the same meeting, follows into that room.
    walks.entered('ben', 'cal:a');
    expect(state.walks).toEqual([['ben', { x: 20, y: 0, sit: true }]]);
    walks.left('ada', 'cal:a');
    state.now += RETURN_GUARD_MS;
    walks.tick();
    expect(state.walks.map(([id]) => id)).toEqual(['ben']);
  });

  it('walks back to the free place nearest the old one when someone else stands there now', () => {
    const { walks, state, add, meeting, people } = world();
    add('ada', 11, 8);
    meeting('cal:a');
    walks.entered('ada', 'cal:a');
    add('cy', 11, 8, null);
    walks.left('ada', 'cal:a');
    state.now += RETURN_GUARD_MS;
    walks.tick();
    expect(state.walks.at(-1)).toEqual(['ada', { x: 12, y: 8, sit: false }]);
    expect(people.get('cy')).toMatchObject({ x: 11, y: 8 });
  });
});

describe('walking to a room: rooms in use, visitors, rooms that go to a booking', () => {
  it('never takes a room from people talking in it who have nothing to do with the meeting: stays, holds nothing', () => {
    const { walks, state, add, meeting } = world();
    add('ada', 22, 1, [11, 8]); add('cy', 21, 2, null);
    meeting('cal:a');
    walks.entered('ada', 'cal:a');
    expect(walks.roomOf('cal:a')).toBeNull();
    expect(state.walks).toEqual([]);
  });

  it('takes the room it stands in when everyone else there is in or invited to the meeting', () => {
    const { walks, state, add, meeting } = world();
    add('ada', 22, 1, [11, 8]); add('cy', 21, 2, null);
    meeting('cal:a');
    state.belongs.add('cy cal:a');
    walks.entered('ada', 'cal:a');
    expect(walks.roomOf('cal:a')).toBe(3);
    expect(state.walks).toEqual([]);
  });

  it('does not walk onto a visitor figure', () => {
    const { walks, state, add, meeting } = world();
    add('ada', 11, 8);
    meeting('cal:a');
    state.visitors.add('10,0');
    walks.entered('ada', 'cal:a');
    expect(state.walks).toEqual([['ada', { x: 11, y: 0, sit: true }]]);
  });

  it('lets a real booking that begins in the room have it: the hold goes, nobody walks back before the meeting is over for them, nobody walks there again', () => {
    const { walks, state, add, meeting } = world();
    add('ada', 11, 8); add('ben', 1, 8);
    meeting('cal:a', null, 60);
    walks.entered('ada', 'cal:a');
    expect(walks.roomOf('cal:a')).toBe(2);
    state.booked.add(2);
    walks.tick();
    expect(walks.roomOf('cal:a')).toBeNull();
    expect(state.changed).toBe(2);
    state.now += RETURN_GUARD_MS;
    walks.tick();
    expect(state.walks).toHaveLength(1);
    // Ben comes into the meeting: stays where he is.
    walks.entered('ben', 'cal:a');
    expect(state.walks).toHaveLength(1);
    expect(walks.rooms().size).toBe(0);
    // Ada leaves the meeting: now she walks back.
    walks.left('ada', 'cal:a');
    walks.tick();
    expect(state.walks.at(-1)).toEqual(['ada', { x: 11, y: 8, sit: true }]);
  });
});

describe('walking to a room, on the office floor', () => {
  it('walks by the server\'s own path into the room and onto a seat, and a step by hand is reported', async () => {
    const { startServer, TestClient, until } = await import('./testkit.ts');
    const server = await startServer();
    const ada = await (await new TestClient(server.base).devLogin('Ada')).connect();
    try {
      const rt = server.runtime;
      const room = rt.rooms().find(r => r.kind === 'room' && rt.tilesOfRoom(r.id).length)!;
      expect(room).toBeTruthy();
      const spot = rt.tilesOfRoom(room.id)[0];
      expect(rt.roomIdAt(spot.x, spot.y)).toBe(room.id);
      const moved: string[] = [];
      rt.onManualMove = id => { moved.push(id); };
      expect(rt.walkMember(ada.memberId, spot.x, spot.y, spot.sit)).toBe(true);
      await until(() => { const m = rt.member(ada.memberId)!; return m.x === spot.x && m.y === spot.y; }, 15000);
      expect(moved).toEqual([]);
      const free = ([0, 1, 2, 3] as const).find(d => ada.mirror.act('move.step', { dir: d, run: false }) > 0)!;
      await ada.result(ada.step(free));
      expect(moved).toEqual([ada.memberId]);
    } finally { ada.ws?.close(); await server.close(); }
  }, 20000);
});
