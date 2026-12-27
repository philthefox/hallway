/**
 * The office as a list: the rooms with who is in them, and everyone who stands elsewhere. It is
 * what the map shows, for a keyboard and a screen reader. Also what is said aloud when something
 * changes around the person. Nothing here touches the page or the office, so it runs in a test.
 */
export interface PlaceMember { id: string; name: string; /** The room they stand in (`roomAt`), or null. */ roomId: number | null; /** The named area they stand in, for people outside a room. */ place: string }
export interface PlaceRoomIn { id: number; name: string }

export interface PlaceRoom<M> { id: number; name: string; people: M[]; meeting: boolean; locked: boolean; here: boolean }
export interface Places<M> { rooms: PlaceRoom<M>[]; elsewhere: M[]; total: number }

/**
 * `members` are the people who are in (online, let in). The person themselves comes first in
 * their room, the others by name. Rooms are listed by name, whoever is in them: a list that
 * reorders itself while people walk would be hard to read along.
 */
export function placesOf<M extends PlaceMember>(i: {
  rooms: readonly PlaceRoomIn[]; members: readonly M[]; selfId: string;
  /** Whether the Teams meeting of a room was started, as far as this person is told. */
  meeting: (roomId: number) => boolean;
  /** Rooms in which a locked conversation takes place. */
  locked: ReadonlySet<number>;
  compare: (a: string, b: string) => number;
}): Places<M> {
  const order = (a: M, b: M) => Number(b.id === i.selfId) - Number(a.id === i.selfId) || i.compare(a.name, b.name);
  const known = new Set(i.rooms.map(r => r.id));
  const rooms = [...i.rooms].sort((a, b) => i.compare(a.name, b.name)).map(({ id, name }) => {
    const r = { id, name };
    const people = i.members.filter(m => m.roomId === r.id).sort(order);
    return { ...r, people, meeting: i.meeting(r.id), locked: i.locked.has(r.id), here: people.some(p => p.id === i.selfId) };
  });
  const elsewhere = i.members.filter(m => m.roomId == null || !known.has(m.roomId)).sort(order);
  return { rooms, elsewhere, total: i.members.length };
}

// ---- what is said aloud ------------------------------------------------------------------------

/** Where the person is and with whom, as far as it is said aloud. */
export interface Scene {
  room: { id: number; name: string } | null;
  /** The others in that room. */
  inRoom: number;
  /** The others in the person's conversation. */
  group: { id: string; name: string }[] | null;
}

export type Said =
  | { kind: 'room'; room: string; others: number }
  | { kind: 'leftRoom'; room: string }
  | { kind: 'talking'; names: string[] }
  | { kind: 'joined'; name: string }
  | { kind: 'left'; name: string }
  | { kind: 'alone' };

/**
 * What to say when the scene changed: arriving in a room, leaving one for the open floor, a
 * conversation beginning, someone joining or leaving it, and its end. Nothing for the first scene
 * (the page just opened) and nothing when nothing of this changed.
 */
export function announcements(before: Scene | null, now: Scene): Said[] {
  if (!before) return [];
  const out: Said[] = [];
  if (now.room && now.room.id !== before.room?.id) out.push({ kind: 'room', room: now.room.name, others: now.inRoom });
  else if (!now.room && before.room) out.push({ kind: 'leftRoom', room: before.room.name });

  const was = before.group, is = now.group;
  if (is && !was) { if (is.length) out.push({ kind: 'talking', names: is.map(m => m.name) }); }
  else if (!is && was) out.push({ kind: 'alone' });
  else if (is && was) {
    const old = new Set(was.map(m => m.id)), cur = new Set(is.map(m => m.id));
    const came = is.filter(m => !old.has(m.id)), went = was.filter(m => !cur.has(m.id));
    // Two conversations became one: said once, with everyone, instead of name by name.
    if (came.length > 2) out.push({ kind: 'talking', names: is.map(m => m.name) });
    else for (const m of came) out.push({ kind: 'joined', name: m.name });
    for (const m of went.slice(0, 2)) out.push({ kind: 'left', name: m.name });
  }
  return out;
}

/** Two scenes that would be said the same way: used to wait until the person stands still. */
export const sceneKey = (s: Scene): string => `${s.room?.id ?? ''}|${s.group ? s.group.map(m => m.id).sort().join(',') : '-'}`;

// ---- the first visit ---------------------------------------------------------------------------

/** Whether the question "connect the office with your Teams?" is on screen (TeamsOffer). */
export function teamsQuestion(i: { inTeams: boolean; guest: boolean; consent?: 'organisation' | 'personal'; teams: { available: boolean; connected: boolean; choice: string } }): boolean {
  return i.consent !== 'organisation' && i.inTeams && !i.guest && i.teams.available && !i.teams.connected && i.teams.choice === 'unset';
}

/** Who has seen the first visit (the lights and the hints), kept per browser as a short list of member ids. */
export function tourSeen(list: string | null, memberId: string): boolean {
  try { const ids: unknown = JSON.parse(list ?? '[]'); return Array.isArray(ids) && ids.includes(memberId); } catch { return false; }
}
export function tourMark(list: string | null, memberId: string): string {
  let ids: string[] = [];
  try { const got: unknown = JSON.parse(list ?? '[]'); if (Array.isArray(got)) ids = got.filter((x): x is string => typeof x === 'string'); } catch { /* start over */ }
  return JSON.stringify([...ids.filter(id => id !== memberId), memberId].slice(-30));
}

/** What the banner over the map says about the connection, or null when all is well. */
export function connectionBanner(i: { phase: string; restarting: boolean; online: boolean }): 'banner.offline' | 'banner.restarting' | 'banner.reconnecting' | null {
  if (i.phase !== 'reconnecting') return null;
  if (!i.online) return 'banner.offline';
  return i.restarting ? 'banner.restarting' : 'banner.reconnecting';
}

// ---- the state of a room, as its door plate shows it ----------------------------------------------

/** The five states of a room, the same on the door plate, in the list and in the details. */
export type RoomState = 'free' | 'soon' | 'booked' | 'live' | 'locked';
/** How long before a booking the room says "soon". */
export const SOON_MS = 15 * 60_000;

/**
 * The state of a room and the time that goes with it: when the next booking begins (`soon`), until
 * when the one that runs lasts (`booked`). Priority: locked, live, booked, soon, free. Who is
 * inside is never a state. (The art package holds the same rule for the plate, `plateState`.)
 */
export function roomStateOf(i: { locked: boolean; meeting: boolean; bookings: readonly { start: number; end: number; room?: string }[]; now: number }): { state: RoomState; time?: number } {
  if (i.locked) return { state: 'locked' };
  if (i.meeting) return { state: 'live' };
  const held = i.bookings.filter(b => b.room !== 'declined');
  const running = held.find(b => b.start <= i.now && i.now < b.end);
  if (running) return { state: 'booked', time: running.end };
  const next = held.filter(b => b.start > i.now && b.start - i.now <= SOON_MS).sort((a, b) => a.start - b.start)[0];
  return next ? { state: 'soon', time: next.start } : { state: 'free' };
}
