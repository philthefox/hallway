/**
 * Meetings booked in a room: what the office sends about them, which one runs now and which comes
 * next, the day as a strip with what is taken, and the form to book one (its first values, what is
 * wrong with it, the times it stands for). Times come from the office as ISO texts and are shown in
 * the zone of the browser. Nothing here touches the page or the office, so it runs in a test.
 */
import { BOOKING_MIN_MINUTES } from '@vo/shared';

export interface Booking {
  id: string;
  /** Milliseconds since 1970. */
  start: number; end: number;
  subject: string;
  organiserName: string;
  organiserMemberId: string | null;
  online: boolean;
  /** Marked private or confidential in Outlook: what it is about is told to nobody, and `subject` is empty. */
  private: boolean;
  /** Booked in the office. Only such a meeting is cancelled here: one made in Outlook is cancelled there. */
  createdHere: boolean;
  /** What the room said to the booking: `pending` until its mailbox has answered. */
  room: 'pending' | 'accepted' | 'declined';
  /** Booked for whole days. */
  allDay: boolean;
  /** Not a booking the office knows, only a time Microsoft says the room is taken at: nothing else is known of it. */
  busyOnly?: boolean;
}

const MINUTE = 60_000, DAY = 24 * 60 * MINUTE;

/** One booking as the office sends it, read with care: null for anything that is none. */
export function bookingOf(raw: unknown): Booking | null {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== 'object') return null;
  const start = Date.parse(String(r.start ?? '')), end = Date.parse(String(r.end ?? ''));
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  return {
    id: String(r.id ?? `${start}`), start, end,
    subject: typeof r.subject === 'string' ? r.subject : '',
    organiserName: typeof r.organiserName === 'string' ? r.organiserName : '',
    organiserMemberId: typeof r.organiserMemberId === 'string' && r.organiserMemberId ? r.organiserMemberId : null,
    online: r.online === true,
    private: r.private === true,
    createdHere: r.createdHere === true,
    // An office a version behind says nothing about the room: then the booking counts as before.
    room: r.room === 'pending' || r.room === 'declined' ? r.room : 'accepted',
    allDay: r.allDay === true,
    ...(r.busyOnly === true ? { busyOnly: true } : {}),
  };
}

/** What Microsoft says about a day the office has not read: the times the room is taken at, as entries without anything else. */
export function busyOf(raw: unknown): Booking[] {
  if (!Array.isArray(raw)) return [];
  return raw.map(r => bookingOf({ ...(r as object), busyOnly: true, id: `busy-${String((r as any)?.start)}-${String((r as any)?.end)}`, subject: '' })).filter((b): b is Booking => !!b);
}

/**
 * The answer to asking for one day of a room (`GET /api/rooms/:areaId/bookings?day=…`). `known`
 * says where it comes from: `office` (the days the office has read: everything about each booking),
 * `microsoft` (a day further ahead: only when the room is taken), `unknown` (Microsoft did not say).
 * An answer without the word is one of an office a version behind, which knew its own days only.
 */
export function dayAnswer(json: unknown, areaId: number): { known: 'office' | 'microsoft' | 'unknown'; items: Booking[] } {
  const j = json as Record<string, unknown> | null;
  const known = j?.known === 'microsoft' || j?.known === 'unknown' ? j.known : 'office';
  return { known, items: [...bookingsFromAnswer(json, areaId), ...busyOf(j?.busy)].sort((a, b) => a.start - b.start || a.end - b.end) };
}

/** A list of bookings, by when they begin. Anything that is no list gives none. */
/**
 * A room held by a meeting of someone's calendar comes as a booking with no subject ('cal:<id>'):
 * it is named with its subject where the person may know it (`subjects`, null for other bookings,
 * '' where it may not be told), else with the plain word for a meeting. Never "private": it is not.
 */
export function namedScheduled(list: Booking[], subjects: (string | null)[], quoted: (subject: string) => string, plain: string): Booking[] {
  return list.map((b, i) => (subjects[i] === null ? b : { ...b, private: false, subject: subjects[i] ? quoted(subjects[i]!) : plain }));
}

export function bookingsOf(raw: unknown): Booking[] {
  if (!Array.isArray(raw)) return [];
  return raw.map(bookingOf).filter((b): b is Booking => !!b).sort((a, b) => a.start - b.start || a.end - b.end);
}

/**
 * The bookings of one room out of an answer of the office. The record of a room carries `items`.
 * A list asked for over HTTP may come as a plain list, under `items` or `bookings`, or room by
 * room under `rooms`: all of these are read, since the page may be a version ahead or behind.
 */
export function bookingsFromAnswer(json: unknown, areaId: number): Booking[] {
  const j = json as Record<string, unknown> | unknown[] | null;
  if (!j || typeof j !== 'object') return [];
  // An entry that names a room counts for that room only. One that names none belongs to the room asked about.
  const ofRoom = (list: unknown): unknown[] => (Array.isArray(list) ? list.filter(x => ((x as any)?.areaId ?? (x as any)?.roomAreaId ?? areaId) === areaId) : []);
  if (Array.isArray(j)) return bookingsOf(ofRoom(j));
  if (Array.isArray(j.rooms)) {
    const room = (j.rooms as any[]).find(r => r?.areaId === areaId);
    return bookingsOf(room?.items ?? room?.bookings);
  }
  return bookingsOf(ofRoom(j.items ?? j.bookings));
}

/** The booking that runs at a moment, and the first one after it. */
export function nowAndNext(items: readonly Booking[], now: number): { current: Booking | null; next: Booking | null } {
  // A booking the room declined is none: it neither runs nor comes next.
  const held = items.filter(b => b.room !== 'declined');
  return { current: held.find(b => b.start <= now && now < b.end) ?? null, next: held.find(b => b.start > now) ?? null };
}

/** Midnight at the start of the day a moment lies in, in the zone of the browser. */
export function dayStart(at: number | Date): Date {
  const d = new Date(at);
  d.setHours(0, 0, 0, 0);
  return d;
}
/** Midnight after it. Asked of the calendar, so a day of 23 or 25 hours is as long as it is. */
export function dayEnd(at: number | Date): Date {
  const d = dayStart(at);
  d.setDate(d.getDate() + 1);
  return d;
}

/** What touches a day, a meeting across midnight on both of its days. */
export function onDay(items: readonly Booking[], day: number | Date): Booking[] {
  const from = +dayStart(day), to = +dayEnd(day);
  return items.filter(b => b.start < to && b.end > from);
}

/** Bookings that share time with a span. One that ends when the other begins does not. */
export function conflicts(items: readonly Booking[], start: number, end: number): Booking[] {
  return items.filter(b => b.room !== 'declined' && b.start < end && b.end > start);
}

/** The hours of the day the strip shows: the working day, wider when something lies outside it. */
export function stripHours(spans: readonly { start: number; end: number }[], day: number | Date): { from: number; to: number } {
  const d0 = +dayStart(day), d1 = +dayEnd(day);
  let from = 7, to = 20;
  for (const s of spans) {
    if (s.end <= d0 || s.start >= d1) continue;
    const a = new Date(Math.max(s.start, d0)), b = new Date(Math.min(s.end, d1));
    from = Math.min(from, a.getHours());
    to = Math.max(to, b.getTime() >= d1 ? 24 : b.getHours() + (b.getMinutes() ? 1 : 0));
  }
  return { from: Math.max(0, from), to: Math.min(24, Math.max(to, from + 1)) };
}

export interface Segment { left: number; width: number }
/** Where a span lies on the strip of a day, in per cent of its width. Null when it does not touch what the strip shows. */
export function segment(span: { start: number; end: number }, day: number | Date, hours: { from: number; to: number }): Segment | null {
  const base = dayStart(day);
  const a = new Date(base).setHours(hours.from), b = hours.to >= 24 ? +dayEnd(day) : new Date(base).setHours(hours.to);
  const s = Math.max(span.start, a), e = Math.min(span.end, b);
  if (e <= s) return null;
  return { left: ((s - a) / (b - a)) * 100, width: Math.max(0.8, ((e - s) / (b - a)) * 100) };
}

// ---- the form ------------------------------------------------------------------------------------

/**
 * What the fields of the dialog hold: a day and two times of day as the browser's fields give them,
 * how long the meeting is, and whether it ends on the day after. The length is kept, so that a new
 * beginning moves the end with it. It is counted in real minutes: on the two days a year the clocks
 * change, "01:30 to 03:30" is one hour or three, and the office is sent the moments, not the digits.
 */
export interface BookingForm { date: string; start: string; end: string; subject: string; minutes: number; overnight: boolean }
export const QUICK_LENGTHS = [15, 30, 45, 60] as const;
/** The longest a meeting in a room may be. The office decides in the end (`too_long`). */
export const MAX_MINUTES = 24 * 60;
/** From here on the dialog asks whether the length is meant. */
export const LONG_MINUTES = 8 * 60;
/** How far ahead a room is booked. The office decides in the end (`too_far`). */
export const AHEAD_DAYS = 180;
export const SUBJECT_MAX = 120;

const two = (n: number) => String(n).padStart(2, '0');
export const dateField = (d: Date): string => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
export const timeField = (d: Date): string => `${two(d.getHours())}:${two(d.getMinutes())}`;
/** The last day a room can be booked for, for the field that takes the day. */
export const lastDay = (now: number): string => { const d = dayStart(now); d.setDate(d.getDate() + AHEAD_DAYS); return dateField(d); };

/** The moment a day and a time of day stand for, in the zone of the browser. `days` later when asked. Null for what is no time. */
function moment(date: string, time: string, days = 0): Date | null {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date), at = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!day || !at) return null;
  const [y, m, d, h, min] = [Number(day[1]), Number(day[2]) - 1, Number(day[3]), Number(at[1]), Number(at[2])];
  if (h > 23 || min > 59) return null;
  const first = new Date(y, m, d);
  if (Number.isNaN(+first) || first.getMonth() !== m || first.getDate() !== d) return null;
  const out = new Date(y, m, d + days, h, min);
  return Number.isNaN(+out) ? null : out;
}

/** Whether a meeting ends on a later day than it begins. One that ends at midnight sharp ends with its day, not on the next. */
export function endsNextDay(slot: { start: Date | number; end: Date | number }): boolean {
  return +dayStart(+slot.end - 1) !== +dayStart(slot.start);
}

/** The beginning a form stands for. Null when the fields hold no day or no time. */
export const startOf = (form: Pick<BookingForm, 'date' | 'start'>): Date | null => moment(form.date, form.start);

/**
 * The end a form stands for, wherever it lies: on the day of the beginning, or on the next one
 * when the form says so. "00:00" without that is the midnight the day ends with. Null when the
 * fields hold no time. It may lie before the beginning: `slotOf` and `formProblems` say so.
 */
export function endOf(form: Pick<BookingForm, 'date' | 'end' | 'overnight'>): Date | null {
  const midnight = /^0?0:00$/.test(form.end);
  return moment(form.date, form.end, form.overnight || midnight ? 1 : 0);
}

/**
 * The two moments a form stands for, in the zone of the browser. Null when a field holds no time,
 * and when the end is not after the beginning: nothing is guessed about which day was meant.
 */
export function slotOf(form: Pick<BookingForm, 'date' | 'start' | 'end' | 'overnight'>): { start: Date; end: Date } | null {
  const start = startOf(form), end = endOf(form);
  return start && end && +end > +start ? { start, end } : null;
}

/** The form with its end put where a meeting of its length ends, counted from its beginning. */
function endFromLength(form: BookingForm): BookingForm {
  const start = startOf(form);
  if (!start) return form;
  const end = new Date(+start + form.minutes * MINUTE);
  return { ...form, end: timeField(end), overnight: endsNextDay({ start, end }) };
}
/** The form with its length read from its two times. Kept as it was while they stand for no meeting. */
function lengthFromEnd(form: BookingForm): BookingForm {
  const slot = slotOf(form);
  return slot ? { ...form, minutes: Math.round((+slot.end - +slot.start) / MINUTE) } : form;
}

/** The first values: the next half hour that has not begun, for half an hour. */
export function defaultForm(now: number): BookingForm {
  const start = new Date(now);
  start.setSeconds(0, 0);
  start.setMinutes(start.getMinutes() < 30 ? 30 : 60);
  return endFromLength({ date: dateField(start), start: timeField(start), end: '', subject: '', minutes: 30, overnight: false });
}

/** The end that makes the meeting this many minutes long. */
export const withLength = (form: BookingForm, minutes: number): BookingForm => endFromLength({ ...form, minutes });
/** A new beginning keeps the length the meeting had: the end moves with it. */
export const withStart = (form: BookingForm, start: string): BookingForm => endFromLength({ ...form, start });
/** Another day keeps the beginning and the length. */
export const withDate = (form: BookingForm, date: string): BookingForm => endFromLength({ ...form, date });
/** A new end changes the length. One at or before the beginning is left standing as typed: it is an error, said by `formProblems`. */
export const withEnd = (form: BookingForm, end: string): BookingForm => lengthFromEnd({ ...form, end });
/** "Until the next day", ticked or not: the end lies a day later or on the day itself, and the length follows. */
export const withOvernight = (form: BookingForm, overnight: boolean): BookingForm => lengthFromEnd({ ...form, overnight });

/** How long the meeting of a form is, in minutes. 0 when the fields stand for none. */
export function lengthOf(form: BookingForm): number {
  const slot = slotOf(form);
  return slot ? Math.round((+slot.end - +slot.start) / MINUTE) : 0;
}
/** Whether the meeting is so long that the dialog asks before it books. */
export const isLong = (form: BookingForm): boolean => lengthOf(form) > LONG_MINUTES;

/** `end`: the end is at or before the beginning. `time`: no time, or longer than a meeting may be. `far`: further ahead than a room is booked. */
/** The shortest meeting the office books, in minutes: the number the office itself refuses by. */
export const MIN_MINUTES = BOOKING_MIN_MINUTES;
export type FormProblem = 'time' | 'end' | 'short' | 'past' | 'far' | 'subject';
/** What keeps a form from being sent, in the order the fields stand in. Empty when it can go. */
export function formProblems(form: BookingForm, now: number): FormProblem[] {
  const out: FormProblem[] = [];
  const start = startOf(form), end = endOf(form);
  if (!start || !end) out.push('time');
  else if (+end <= +start) out.push('end');
  // By whole seconds, as the office counts.
  else if (+end - +start < MIN_MINUTES * MINUTE) out.push('short');
  else if (+end - +start > MAX_MINUTES * MINUTE) out.push('time');
  // A minute of grace: the clock moves on while the form is filled in.
  else if (+start < now - MINUTE) out.push('past');
  else if (+start > now + AHEAD_DAYS * DAY) out.push('far');
  if (!form.subject.trim()) out.push('subject');
  return out;
}

/** What is sent to the office: ISO times, the subject without the air around it, and whom to invite. */
export function bookingBody(form: BookingForm, attendees: readonly string[]): { start: string; end: string; subject: string; attendees: string[] } | null {
  const slot = slotOf(form);
  if (!slot) return null;
  return { start: slot.start.toISOString(), end: slot.end.toISOString(), subject: form.subject.trim().slice(0, SUBJECT_MAX), attendees: [...new Set(attendees)] };
}

/** The first values of the form: the time and the subject the view was opened with (another room for a declined booking), or the next half hour. */
export function formFor(view: { start?: number; end?: number; subject?: string }, now: number): BookingForm {
  const form = { ...defaultForm(now), ...(view.subject ? { subject: view.subject.slice(0, SUBJECT_MAX) } : {}) };
  if (view.start === undefined) return form;
  const at = new Date(view.start), minutes = view.end !== undefined && view.end > view.start ? Math.round((view.end - view.start) / MINUTE) : 30;
  return withLength({ ...form, date: dateField(at), start: timeField(at) }, minutes);
}

/** Whether a day is another one than the day of a moment: an entry of tomorrow says so. */
export const otherDay = (at: number, now: number): boolean => +dayStart(at) !== +dayStart(now);
export { DAY, MINUTE };

// ---- who may be invited --------------------------------------------------------------------------

/** Members a search finds to invite: by name, not the person themselves, not who is chosen already, a few at a time. */
export function inviteMatches<M extends { id: string; name: string; msName?: string; role: string }>(members: readonly M[], query: string, chosen: readonly string[], selfId: string, compare: (a: string, b: string) => number, max = 6): M[] {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return [];
  return members.filter(m => m.role !== 'guest' && m.id !== selfId && !chosen.includes(m.id) && (m.name.toLocaleLowerCase().includes(q) || !!m.msName?.toLocaleLowerCase().includes(q))).sort((a, b) => compare(a.name, b.name)).slice(0, max);
}

// ---- booking at once ("Jetzt buchen") -------------------------------------------------------------

/**
 * The slot of "Jetzt buchen": from now to the next half-hour boundary that is at least 15 minutes
 * away, so it lasts 15 to 44 minutes. The start is a whole minute. The office refuses a start more
 * than a minute before its own clock (`in_the_past`, apps/server/src/app.ts), and the two clocks
 * and the way there take time: so the minute that runs is sent only in its first half, and the
 * next one after that. The start is then at most 30 s behind this clock and at most 30 s ahead.
 */
export function quickSlot(now: number): { start: number; end: number } {
  const minute = Math.floor(now / MINUTE) * MINUTE;
  const start = now - minute <= 30_000 ? minute : minute + MINUTE;
  // The boundary as the clock on the wall shows it (a zone may stand at a half hour to UTC).
  const past = new Date(start).getMinutes() % 30;
  const left = 30 - past;
  return { start, end: start + (left < 15 ? left + 30 : left) * MINUTE };
}

// ---- time first: which rooms are free at a time ---------------------------------------------------

/**
 * The bookings of every room out of the answer to `GET /api/bookings?from&to`: one list, each
 * entry with the room it is in (`areaId`). Anything else gives an empty answer.
 */
export function bookingsByRoom(json: unknown): Map<number, Booking[]> {
  const list = (json as { bookings?: unknown } | null)?.bookings;
  const out = new Map<number, Booking[]>();
  if (!Array.isArray(list)) return out;
  for (const raw of list) {
    const areaId = (raw as { areaId?: unknown } | null)?.areaId, b = bookingOf(raw);
    if (typeof areaId !== 'number' || !b) continue;
    const of = out.get(areaId);
    if (of) of.push(b); else out.set(areaId, [b]);
  }
  for (const of of out.values()) of.sort((a, b) => a.start - b.start || a.end - b.end);
  return out;
}

/** Several lists of bookings of one room as one, each booking once (the later list wins), without what the room declined. */
export function mergeBookings(...lists: readonly (readonly Booking[])[]): Booking[] {
  const known = new Map<string, Booking>();
  for (const list of lists) for (const b of list) if (b.room !== 'declined') known.set(b.id, b); else known.delete(b.id);
  return [...known.values()].sort((a, b) => a.start - b.start || a.end - b.end);
}

/** Until when a room is taken, counted from a moment it is taken at: the end of what runs then and of everything that follows without a gap. */
export function takenUntil(items: readonly Booking[], at: number): number {
  let until = at;
  for (let again = true; again;) {
    again = false;
    for (const b of items) if (b.room !== 'declined' && b.start <= until && b.end > until) { until = b.end; again = true; }
  }
  return until;
}

/** The first start from `from` on at which the room is free for this long, on a five-minute step. Null when none is found within a day. */
export function nextFree(items: readonly Booking[], from: number, minutes: number): number | null {
  const step = 5 * MINUTE;
  let start = from;
  for (let n = 0; n < 200 && start < from + DAY; n++) {
    const inWay = conflicts(items, start, start + minutes * MINUTE);
    if (!inWay.length) return start;
    start = Math.ceil(Math.max(...inWay.map(b => b.end)) / step) * step;
  }
  return null;
}

/** What a room answers to a time: free, or taken until when and free again from when; `bookable` is false for a room that cannot be booked at all. */
export interface RoomAnswer { bookable: boolean; free: boolean; until?: number; next?: number }

/**
 * The answer of every room to one time, for the list of rooms and for the map as the picker. A
 * room that is known not to be linked to Outlook cannot be booked; one the office says nothing
 * about is left to the office. Without a time no room is free.
 */
export function availability(rooms: readonly { id: number; linked: boolean | null }[], byRoom: ReadonlyMap<number, readonly Booking[]>, slot: { start: number; end: number } | null): Map<number, RoomAnswer> {
  const out = new Map<number, RoomAnswer>();
  for (const r of rooms) {
    if (r.linked === false) { out.set(r.id, { bookable: false, free: false }); continue; }
    if (!slot) { out.set(r.id, { bookable: true, free: false }); continue; }
    const items = byRoom.get(r.id) ?? [], inWay = conflicts(items, slot.start, slot.end);
    if (!inWay.length) { out.set(r.id, { bookable: true, free: true }); continue; }
    const next = nextFree(items, slot.start, Math.round((slot.end - slot.start) / MINUTE));
    out.set(r.id, { bookable: true, free: false, until: takenUntil(items, Math.max(slot.start, Math.min(...inWay.map(b => b.start)))), ...(next === null ? {} : { next }) });
  }
  return out;
}

/** The rooms in the order the list shows them: the one asked for first, then free ones, taken ones, and those that cannot be booked; by name within each. */
export function roomOrder<R extends { id: number; name: string }>(rooms: readonly R[], answers: ReadonlyMap<number, RoomAnswer>, first: number | null, compare: (a: string, b: string) => number): R[] {
  const rank = (r: R) => { const a = answers.get(r.id); return r.id === first ? 0 : !a || !a.bookable ? 3 : a.free ? 1 : 2; };
  return [...rooms].sort((a, b) => rank(a) - rank(b) || compare(a.name, b.name));
}

// ---- a booking that takes long ---------------------------------------------------------------------

/**
 * One request at a time, and a word when it takes long. A booking can take the office about two
 * minutes when Microsoft is slow: a second press in that time must not book twice, and after
 * `slowMs` the person is told that it is still on its way. `run` answers null for a press that
 * came while one is on its way. `onSlow(false)` is said again when the answer is in.
 */
export function oneAtATime(slowMs: number, onSlow: (slow: boolean) => void, timers: { set: (fn: () => void, ms: number) => unknown; clear: (id: unknown) => void } = { set: (fn, ms) => setTimeout(fn, ms), clear: id => clearTimeout(id as ReturnType<typeof setTimeout>) }): { run: <T>(send: () => Promise<T>) => Promise<T | null>; busy: () => boolean } {
  let onWay = false;
  return {
    busy: () => onWay,
    async run(send) {
      if (onWay) return null;
      onWay = true;
      const timer = timers.set(() => onSlow(true), slowMs);
      try { return await send(); } finally { timers.clear(timer); onWay = false; onSlow(false); }
    },
  };
}

// ---- a booking Microsoft did not confirm, and takes up after all -----------------------------------

/**
 * How long the page waits for a booking the office said had failed (`booking_failed`): the office
 * looks for it at Microsoft after one minute and after five more, and takes it up as a booking like
 * any other when it is there. A little longer than both, for the way to the page.
 */
export const ADOPT_WAIT_MS = 8 * MINUTE;

/** The booking the person asked for, when the office shows it now: their own, made here, at exactly that time, and not declined. */
export function adoptedOf(items: readonly Booking[], sent: { start: number; end: number }, selfId: string): Booking | null {
  return items.find(b => b.createdHere && b.organiserMemberId === selfId && b.start === sent.start && b.end === sent.end && b.room !== 'declined') ?? null;
}

/**
 * The bookings that failed and may still come. `add` when the office says `booking_failed`,
 * `check` whenever the office changed: it gives back those the rooms now carry (each once) and
 * forgets those nobody looks for any more. Nothing here touches the page or the office.
 */
export class Unconfirmed<E extends { areaId: number; start: number; end: number; at: number }> {
  private waiting: E[] = [];
  /** What was said to have arrived, and when: the record of the room and the notice of the office may both tell, and it is said once. */
  private said = new Map<string, number>();
  private static key = (e: { areaId: number; start: number; end: number }): string => `${e.areaId}|${e.start}|${e.end}`;
  get size(): number { return this.waiting.length; }
  add(entry: E): void { this.waiting.push(entry); }
  check(bookingsOf: (areaId: number) => readonly Booking[], selfId: string, now: number): E[] {
    const found: E[] = [], keep: E[] = [];
    for (const e of this.waiting) {
      if (adoptedOf(bookingsOf(e.areaId), e, selfId)) { found.push(e); this.said.set(Unconfirmed.key(e), now); }
      else if (now - e.at < ADOPT_WAIT_MS) keep.push(e);
    }
    this.waiting = keep;
    return found;
  }
  /**
   * The office says by a notice that this booking was taken up (`booking_adopted`): the way one
   * arrives that the record of its room does not carry (more than a week ahead, or past what a room
   * shows). Gives back who waited for it, which is nobody on a page that was loaded since, and
   * null when its arrival was said already.
   */
  arrive(sent: { areaId: number; start: number; end: number }, now: number): E[] | null {
    for (const [key, at] of this.said) if (now - at >= ADOPT_WAIT_MS) this.said.delete(key);
    const key = Unconfirmed.key(sent);
    if (this.said.has(key)) return null;
    this.said.set(key, now);
    const found = this.waiting.filter(e => Unconfirmed.key(e) === key);
    this.waiting = this.waiting.filter(e => Unconfirmed.key(e) !== key);
    return found;
  }
}
