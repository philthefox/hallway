/**
 * Which room of the floor plan is which room mailbox at Exchange, and which rooms exist as real
 * ones too. A room that is linked can be booked: from the office (bookings.ts), and from Outlook
 * by inviting the room, which the office then finds in the calendars it reads.
 *
 * Two sources. The operator may ship a file (ROOMS_PATH, format in maps/rooms.example.json) so
 * that a fresh deployment starts linked. What an owner sets afterwards (`POST /api/admin/rooms`)
 * is kept in the database and wins, room by room and field by field: an owner who unlinks a room
 * is not overruled by the file at the next start.
 *
 * A link names the mailbox's main address, and may name former addresses of it (`aliases`): when
 * Exchange gives a room mailbox a new primary address it keeps the old one as a secondary, and the
 * meetings made before still name the old one. Every address finds the room; booking and asking
 * whether the room is free use the main one. A link stored, or a file written, before there were
 * former addresses is read as it is: it simply has none.
 *
 * An address is checked for its form only. Whether the mailbox exists shows when a booking is made.
 */
import type { Db } from './db.ts';
import type { SpaceRuntime } from './runtime.ts';

/**
 * `mailbox`: the room mailbox's main address, the one the office books with and asks Microsoft
 * about. `aliases`: addresses the same mailbox had before, which Exchange keeps as secondary ones:
 * meetings made before a rename still name them, so an entry of a calendar that names any of them
 * is in this room. Empty when the room is not linked.
 */
export interface RoomLink { areaId: number; name: string; mailbox: string | null; aliases: string[]; real: boolean }
/** What an owner set for a room. A field that is missing was never set: the file, then the floor plan, decide. */
interface Stored { mailbox?: string | null; aliases?: string[]; real?: boolean }
const KEY = 'room.link.';
/** Former addresses of one room, at most. A mailbox renamed now and then has a few; more is a mistake. */
export const MAX_ALIASES = 10;

/** Whether a text has the form of a mail address. Nothing is asked of Microsoft. */
export const isMailbox = (v: unknown): v is string => typeof v === 'string' && v.length <= 254
  && /^[^\s@<>(),;:"\\]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/.test(v);

/** An address as the office keeps it: trimmed, lower case. */
const norm = (v: string): string => v.trim().toLowerCase();
/**
 * The former addresses of a room as given (a list of addresses; an empty list, null or nothing for
 * none), trimmed, lower case, each once, without the main address. Undefined when they are not
 * that: not a list, an entry that is no address, too many.
 */
export function aliasesOf(v: unknown, mailbox: string | null): string[] | undefined {
  if (v === undefined || v === null) return [];
  // Counted once written the way the office keeps them: the same address twice, or in capitals, is one. A list far too long is not looked at.
  if (!Array.isArray(v) || v.length > MAX_ALIASES * 4) return undefined;
  const out: string[] = [];
  for (const a of v) {
    if (typeof a !== 'string' || !isMailbox(norm(a))) return undefined;
    const n = norm(a);
    if (n !== mailbox && !out.includes(n)) out.push(n);
  }
  return out.length > MAX_ALIASES ? undefined : out;
}

export class Rooms {
  private defaults = new Map<number, Stored>();
  /** What of the file could not be used, or is out of date, for the log at start. Never an address. */
  readonly problems: string[] = [];
  /** Called after a link changed: the bookings are sorted to other rooms then. */
  onChange: () => void = () => {};
  /** Called after a room was marked as a real one, or no longer: the floor plan every page has says so. */
  onRealChange: () => void = () => {};

  /** `file`: the parsed content of ROOMS_PATH, or undefined when there is none. */
  constructor(private db: Db, private runtime: SpaceRuntime, file?: unknown) {
    if (file !== undefined) this.read(file);
    this.checkOwned();
    this.publish();
  }

  /**
   * The file: room name or area id → address, or → `{ mailbox, aliases, real }`. An entry that fits
   * no room is said and skipped; one under a former name of a room is used and said.
   */
  private read(file: unknown): void {
    if (!file || typeof file !== 'object' || Array.isArray(file)) { this.problems.push('the rooms file is not an object of room → mailbox'); return; }
    const rooms = this.runtime.rooms(), taken = new Set<string>();
    for (const [key, value] of Object.entries(file as Record<string, unknown>)) {
      // A key that starts with an underscore is a note of whoever wrote the file.
      if (key.startsWith('_')) continue;
      const name = key.trim().toLowerCase();
      // By id, by name, or by a name the room had before it was renamed: that one still links the room, and is said, so the file gets brought up to date.
      const former = rooms.find(r => r.formerNames?.some(n => n.toLowerCase() === name));
      const room = rooms.find(r => String(r.id) === key) ?? rooms.find(r => r.name!.toLowerCase() === name) ?? former;
      if (room && room === former && room.name!.toLowerCase() !== name && String(room.id) !== key) this.problems.push(`the rooms file names "${key.slice(0, 60)}", which is now called "${room.name}" (area ${room.id}): the entry is used, write the new name or the id`);
      if (!room) { this.problems.push(`the rooms file names "${key.slice(0, 60)}", which is no room of the floor plan`); continue; }
      const entry = typeof value === 'string' ? { mailbox: value } : value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
      const mailbox = entry?.mailbox === undefined || entry.mailbox === null || entry.mailbox === '' ? null : typeof entry.mailbox === 'string' ? norm(entry.mailbox) : undefined;
      const aliases = entry && mailbox !== undefined ? aliasesOf(entry.aliases, mailbox) : undefined;
      const addresses = mailbox ? [mailbox, ...(aliases ?? [])] : [];
      if (!entry || mailbox === undefined || (mailbox !== null && !isMailbox(mailbox)) || !aliases || (aliases.length && !mailbox)
        || addresses.some(a => taken.has(a)) || (entry.real !== undefined && typeof entry.real !== 'boolean')) {
        this.problems.push(`the rooms file has no usable entry for "${key.slice(0, 60)}" (an address, former addresses as a list, each address used once, and real as true or false)`);
        continue;
      }
      for (const a of addresses) taken.add(a);
      this.defaults.set(room.id, { ...(mailbox ? { mailbox, aliases } : {}), ...(typeof entry.real === 'boolean' ? { real: entry.real } : {}) });
    }
  }

  /**
   * An owner linked a room to an address the file names as a former one (of that room or another):
   * the room is then linked to the old address, and the file's former addresses are not used for it.
   * Said at start, so that the new main address gets set. Which room, never which address.
   */
  private checkOwned(): void {
    const former = new Set([...this.defaults.values()].flatMap(d => d.aliases ?? []));
    if (!former.size) return;
    for (const a of this.runtime.rooms()) {
      const own = this.stored(a.id).mailbox;
      if (typeof own === 'string' && former.has(own)) this.problems.push(`an owner linked "${a.name}" (area ${a.id}) to an address the rooms file names as a former one: set the new main address in the settings (Rooms)`);
    }
  }

  private stored(areaId: number): Stored {
    try { const v = JSON.parse(this.db.setting(KEY + areaId) ?? '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
  }
  list(): RoomLink[] {
    const owned = new Set<number>();
    const out = this.runtime.rooms().map(a => {
      const own = this.stored(a.id), file = this.defaults.get(a.id) ?? {};
      // Field by field: what an owner set, else the file. A link stored before there were former addresses has none.
      const raw = own.mailbox !== undefined ? own.mailbox : file.mailbox ?? null;
      const mailbox = isMailbox(raw) ? raw : null;
      // Former addresses belong to a mailbox, not to a room: the file's only go with the file's main address.
      const fileAliases = own.mailbox === undefined || own.mailbox === file.mailbox ? file.aliases : undefined;
      const aliases = mailbox ? (aliasesOf(own.aliases !== undefined ? own.aliases : fileAliases, mailbox) ?? []) : [];
      if (own.mailbox !== undefined || own.aliases !== undefined) owned.add(a.id);
      return { areaId: a.id, name: a.name!, mailbox, aliases, real: own.real ?? file.real ?? a.real === true };
    });
    // An address belongs to one room, former ones included. Where the file and an owner name the
    // same one for two, the owner's room keeps it: owners' rooms are served first. A main address
    // that is taken leaves its room unlinked; a former one that is taken is left out.
    const seen = new Set<string>();
    for (const r of [...out.filter(r => owned.has(r.areaId)), ...out.filter(r => !owned.has(r.areaId))]) {
      if (!r.mailbox) continue;
      if (seen.has(r.mailbox)) { r.mailbox = null; r.aliases = []; continue; }
      seen.add(r.mailbox);
      r.aliases = r.aliases.filter(a => !seen.has(a));
      for (const a of r.aliases) seen.add(a);
    }
    return out;
  }
  get(areaId: number): RoomLink | undefined { return this.list().find(r => r.areaId === areaId); }
  /**
   * Room mailbox address (lower case) → area id, for every linked room: its main address and its
   * former ones. An entry of a calendar that names any of them is in that room.
   */
  byMailbox(): Map<string, number> {
    const out = new Map<string, number>();
    for (const r of this.list()) if (r.mailbox) for (const a of [r.mailbox, ...r.aliases]) out.set(a, r.areaId);
    return out;
  }

  /**
   * What an owner sets, for any number of rooms at once: all of it or nothing. `mailbox`: an
   * address, or null to unlink (which drops the former addresses too). `aliases`: the former
   * addresses of the room's mailbox, a list (empty for none); left out, they stay as they are,
   * except one that is the new main address. `real`: whether the room exists as a real one.
   * Returns why not.
   */
  update(actorId: string, changes: unknown): 'bad_request' | 'not_found' | 'mailbox_in_use' | null {
    if (!Array.isArray(changes) || !changes.length || changes.length > 200) return 'bad_request';
    const before = this.list(), next = new Map(before.map(r => [r.areaId, { ...r }]));
    const writes = new Map<number, Stored>();
    for (const c of changes as Record<string, unknown>[]) {
      if (!c || typeof c !== 'object' || !Number.isInteger(c.areaId)) return 'bad_request';
      const room = next.get(c.areaId as number);
      if (!room) return 'not_found';
      const own = writes.get(room.areaId) ?? this.stored(room.areaId);
      if (c.mailbox === undefined && c.aliases === undefined && c.real === undefined) return 'bad_request';
      if (c.mailbox !== undefined) {
        const mailbox = c.mailbox === null || c.mailbox === '' ? null : typeof c.mailbox === 'string' ? norm(c.mailbox) : undefined;
        if (mailbox === undefined || (mailbox !== null && !isMailbox(mailbox))) return 'bad_request';
        own.mailbox = room.mailbox = mailbox;
        // Unlinked: no former addresses either. A new main address is no former one of itself.
        room.aliases = mailbox ? room.aliases.filter(a => a !== mailbox) : [];
        own.aliases = room.aliases;
      }
      if (c.aliases !== undefined) {
        const aliases = aliasesOf(c.aliases, room.mailbox);
        // Former addresses of a room that has no mailbox would be of nothing.
        if (!aliases || (aliases.length && !room.mailbox)) return 'bad_request';
        own.aliases = room.aliases = aliases;
      }
      if (c.real !== undefined) {
        if (typeof c.real !== 'boolean') return 'bad_request';
        own.real = room.real = c.real;
      }
      writes.set(room.areaId, own);
    }
    const used = [...next.values()].flatMap(r => (r.mailbox ? [r.mailbox, ...r.aliases] : []));
    if (new Set(used).size !== used.length) return 'mailbox_in_use';
    // Which rooms and how many, never an address: the record is read by every owner, and kept for long.
    // Written with the change itself: all of it and the line about it, or nothing.
    this.runtime.noteRooms(actorId, [...writes.keys()].sort((a, b) => a - b).join(','), () => { for (const [areaId, own] of writes) this.db.setSetting(KEY + areaId, JSON.stringify(own)); });
    const after = this.list();
    const linksChanged = after.some((r, i) => r.mailbox !== before[i].mailbox || r.aliases.join() !== before[i].aliases.join()), realChanged = after.some((r, i) => r.real !== before[i].real);
    this.publish();
    if (realChanged) this.onRealChange();
    if (linksChanged) this.onChange();
    return null;
  }

  private publish(): void { this.runtime.setBookableRooms(this.list().filter(r => r.mailbox).map(r => r.areaId)); }
}
