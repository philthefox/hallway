/**
 * The command palette: what a search finds, in which order. Exactly three kinds:
 * people (go to), rooms (go to, book) and a few fixed commands. Nothing here touches the page or
 * the office, so it runs in a test.
 */
export type PaletteKind = 'person' | 'room' | 'command';
export type PaletteAction = 'person' | 'go' | 'book' | 'settings' | 'manage' | 'overview' | 'shortcuts' | 'brb' | 'feierabend' | 'back';
export interface PaletteItem {
  /** Unique in a list: the id of the option on the page. */
  id: string;
  kind: PaletteKind;
  action: PaletteAction;
  label: string;
  /** The line under it: where a person is, what a room says. */
  meta?: string;
  memberId?: string;
  /** For a person: whether they are in the office, so that one can go to them. */
  online?: boolean;
  /** The room to go to or to book. Null for "book a room" without one chosen. */
  areaId?: number | null;
  /** For a command that switches something: whether it is on. */
  checked?: boolean;
}

export interface PaletteInput {
  people: readonly { id: string; name: string; msName?: string; online: boolean; where: string }[];
  rooms: readonly { id: number; name: string; meta: string; bookable: boolean }[];
  selfId: string;
  /** Whether rooms are booked here at all (a guest, or the office switched it off: no). */
  booking: boolean;
  /** Whether this person looks after the office: the command "Verwaltung" is theirs only. */
  owner: boolean;
  /** The words of the commands, in the language of the page. */
  words: { book: string; bookRoom: (room: string) => string; settings: string; manage: string; overview: string; shortcuts: string; /** "Be right back", a switch. Left out where the person may not set a status. */ brb?: string; /** "Feierabend machen", or while out "Ich bin wieder da" (docs/architecture/08-presence-end-of-day.md). Left out where neither applies. */ feierabend?: { label: string; action: 'feierabend' | 'back' } };
  /** Whether "be right back" holds now. */
  brbOn?: boolean;
  compare: (a: string, b: string) => number;
  /** How many of a kind are shown at most. */
  max?: number;
}

/** The other words that find "Feierabend machen" (docs/architecture/08-presence-end-of-day.md), in both languages. */
export const FEIERABEND_WORDS = ['feierabend', 'gehen', 'tschüss', 'tschuess', 'schluss', 'offline', 'done', 'leave', 'sign off', 'finished'] as const;

/** How well a name answers a search: 0 it begins with it, 1 a word of it does, 2 it is somewhere in it, -1 not at all. */
export function rankOf(name: string, q: string): number {
  const n = name.toLocaleLowerCase();
  if (!q) return 0;
  if (n.startsWith(q)) return 0;
  if (n.split(/[\s\-_.,:;()„“”"']+/u).some(word => word.startsWith(q))) return 1;
  return n.includes(q) ? 2 : -1;
}

/**
 * What the palette lists for a search: people first, then rooms, then commands. Within a kind the
 * better match comes first, then who is in the office, then by name. Without a search: the people
 * who are in, "book a room" and the commands.
 */
export function paletteItems(query: string, i: PaletteInput): PaletteItem[] {
  const q = query.trim().toLocaleLowerCase(), max = i.max ?? 6;
  const ranked = <T,>(list: readonly T[], name: (x: T) => string, tie: (a: T, b: T) => number): T[] =>
    list.map(x => ({ x, rank: rankOf(name(x), q) })).filter(r => r.rank >= 0).sort((a, b) => a.rank - b.rank || tie(a.x, b.x)).map(r => r.x);

  // Someone who chose their own name is found by the one from Microsoft as well: the better of the two counts.
  const people = ranked(i.people.filter(p => p.id !== i.selfId && (q || p.online)), p => (p.msName && rankOf(p.msName, q) >= 0 && (rankOf(p.name, q) < 0 || rankOf(p.msName, q) < rankOf(p.name, q)) ? p.msName : p.name), (a, b) => Number(b.online) - Number(a.online) || i.compare(a.name, b.name)).slice(0, max)
    .map((p): PaletteItem => ({ id: `person-${p.id}`, kind: 'person', action: 'person', label: p.name, ...(p.where ? { meta: p.where } : {}), memberId: p.id, online: p.online }));

  const rooms: PaletteItem[] = [];
  if (q) for (const r of ranked(i.rooms, r => r.name, (a, b) => i.compare(a.name, b.name)).slice(0, max)) {
    rooms.push({ id: `room-${r.id}`, kind: 'room', action: 'go', label: r.name, ...(r.meta ? { meta: r.meta } : {}), areaId: r.id });
    if (i.booking && r.bookable) rooms.push({ id: `book-${r.id}`, kind: 'room', action: 'book', label: i.words.bookRoom(r.name), areaId: r.id });
  }
  // "Book a room" without a room chosen: found by its own words, and offered when nothing is searched.
  if (i.booking && rankOf(i.words.book, q) >= 0) rooms.push({ id: 'book', kind: 'room', action: 'book', label: i.words.book, areaId: null });

  // "Feierabend" is found by its words, and by the others people say for it (gehen, tschüss, done, leave …).
  const fa = i.words.feierabend;
  const faFound = !!fa && (rankOf(fa.label, q) >= 0 || (fa.action === 'feierabend' && !!q && FEIERABEND_WORDS.some(w => w.startsWith(q) || (q.length > 2 && w.includes(q)))));
  const faItem: PaletteItem[] = fa && faFound ? [{ id: `command-${fa.action}`, kind: 'command', action: fa.action, label: fa.label }] : [];
  const commands = ([...(i.words.brb ? [['brb', i.words.brb] as const] : []), ['overview', i.words.overview], ['settings', i.words.settings], ...(i.owner ? [['manage', i.words.manage] as const] : []), ['shortcuts', i.words.shortcuts]] as const)
    .filter(([, label]) => rankOf(label, q) >= 0)
    .map(([action, label]): PaletteItem => ({ id: `command-${action}`, kind: 'command', action, label, ...(action === 'brb' ? { checked: !!i.brbOn } : {}) }));

  return [...people, ...rooms, ...faItem, ...commands];
}

/** The option the arrow keys go to from `at`: around the ends. -1 in an empty list. */
export function stepOption(count: number, at: number, step: 1 | -1): number {
  if (count <= 0) return -1;
  return (((at < 0 ? (step > 0 ? -1 : 0) : at) + step) % count + count) % count;
}
