/**
 * What the map writes at a room: its name with how many people are in it, and under it one line
 * about the meeting booked there that runs now or comes next. Nothing here touches the stage, so
 * it runs in a test.
 */
import { nowAndNext, otherDay, type Booking } from '../model/bookings.ts';
import type { TagSpec } from './tags.ts';

/** Below this zoom the second line is left out: the letters would be too small to read and the map too full. */
export const BOOKING_LINE_MIN_ZOOM = 1.5;
/** The most letters of a subject on the map. The whole subject is in the list and in the details of the room. */
export const BOOKING_LINE_MAX = 26;

/** A text cut to a length with an ellipsis, by letters and not by code units. */
export function clip(text: string, max: number): string {
  const chars = [...text.trim()];
  return chars.length <= max ? chars.join('') : `${chars.slice(0, Math.max(1, max - 1)).join('').trimEnd()}…`;
}

export interface RoomLine {
  booking: Booking;
  /** It runs right now: drawn stronger than one that is still to come. */
  current: boolean;
}

/**
 * The booking the line is about, or null for no line: the one that runs now, else the next one of
 * today. Nothing at a low zoom, and nothing about tomorrow: the map says what is on, not the week.
 */
export function roomLine(items: readonly Booking[], now: number, zoom: number): RoomLine | null {
  if (zoom < BOOKING_LINE_MIN_ZOOM || !items.length) return null;
  const { current, next } = nowAndNext(items, now);
  if (current) return { booking: current, current: true };
  return next && !otherDay(next.start, now) ? { booking: next, current: false } : null;
}

/** The words of the line: the time it begins and the subject, cut to fit ("14:00 Sprint planning"). */
export function roomLineText(line: RoomLine, time: (at: number) => string, words: { noTitle: string; private: string; asked: string }, max = BOOKING_LINE_MAX): string {
  const b = line.booking;
  // While the room has not answered, the line says so: the booking may still be declined.
  return `${time(b.start)} ${clip(b.private ? words.private : b.subject || words.noTitle, max)}${b.room === 'pending' ? ` (${words.asked})` : ''}`;
}

/** The mark of a room that also exists on site: a small house, drawn on a 7 by 7 grid. */
export const REAL_MARK = [
  '...#...',
  '..###..',
  '.#####.',
  '#######',
  '.##.##.',
  '.##.##.',
  '.##.##.',
];

// ---- the state of a room at its name -----------------------------------------------

/** The five states a door plate shows (model/world.ts of the art package). */
export type RoomState = 'free' | 'soon' | 'booked' | 'live' | 'locked';
export type RoomMark = 'house' | 'calendar' | 'camera' | 'lock';

/** The marks after a room's name: the house of a room that exists on site, then the mark of its state. A free room has none. */
export function roomMarks(state: RoomState, real: boolean): RoomMark[] {
  const out: RoomMark[] = real ? ['house'] : [];
  if (state === 'locked') out.push('lock'); else if (state === 'live') out.push('camera'); else if (state !== 'free') out.push('calendar');
  return out;
}

/** The time a room's state word names: when the booking that runs ends, or when the next one begins. Null where the word needs none. */
export function roomStateTime(state: RoomState, items: readonly { start: number; end: number }[], now: number): number | null {
  if (state === 'booked') return items.find(b => b.start <= now && now < b.end)?.end ?? null;
  if (state === 'soon') return items.filter(b => b.start > now).sort((a, b) => a.start - b.start)[0]?.start ?? null;
  return null;
}

/** The air kept between a room's label and its walls, on both sides together, in px of the screen. */
export const ROOM_LABEL_AIR = 16;
/**
 * Whether the state is written as a word after the name: only where name and word together fit
 * inside the room's width at the current zoom, and never in the overview. Otherwise the mark alone
 * says it, and the word is left to the list of rooms.
 */
export function roomWordShown(i: { overview: boolean; withWord: number; roomPx: number }): boolean {
  return !i.overview && i.withWord <= i.roomPx - ROOM_LABEL_AIR;
}
/** Whether the name is shown at all in the overview: a room too narrow for its name shows the mark of its state only when even that fits. */
export const roomNameShown = (labelW: number, roomPx: number): boolean => labelW <= roomPx - 4;

/**
 * Where the name plate of a room stands in the plan so that it covers none of the boxes given
 * (the table of the room, a desk whose lamp is on): its `y`, moved up until it stands above
 * whatever it would lie on. A small room has its table right under the wall, and the plate then
 * stands on the wall instead of on the table.
 */
export function plateClear(plate: { x: number; y: number; w: number; h: number }, on: readonly { x: number; y: number; w: number; h: number }[], gap = 1): number {
  let y = plate.y;
  for (let i = 0; i <= on.length; i++) {
    const hit = on.filter(o => plate.x < o.x + o.w && plate.x + plate.w > o.x && y < o.y + o.h && y + plate.h > o.y);
    if (!hit.length) break;
    y = Math.min(...hit.map(o => o.y)) - plate.h - gap;
  }
  return y;
}

/**
 * How long a figure has to be still before a plate makes room for it. Someone walking on another
 * screen arrives here step by step, with a short stop between two steps: a plate that gave way at
 * every stop would hop onto the wall and back while that person walks under it.
 */
export const PAWN_STILL_MS = 300;
/** Whether a figure counts as standing for the plates: no step taken or waiting for `PAWN_STILL_MS` (`busyAt`: when it last walked). */
export const pawnStands = (busyAt: number, now: number): boolean => now - busyAt >= PAWN_STILL_MS;
/**
 * The boxes a plate has to look at: those in the band at the top of its room, from just above the
 * wall (where a plate that gave way goes) down to the foot of the plate where it would stand. The
 * pawns further down in the room, or in other rooms, are not looked at for this plate.
 */
export function inTopBand<B extends { x: number; y: number; w: number; h: number }>(boxes: readonly B[], band: { x: number; w: number; top: number; bottom: number }): B[] {
  return boxes.filter(o => o.x < band.x + band.w && o.x + o.w > band.x && o.y < band.bottom && o.y + o.h > band.top);
}

/** The air a name plate keeps to the walls of its room in the plan: 4 px on either side. */
export const PLATE_AIR = 8;
/** Whether a name plate is shown in the plan: only where it fits within the width of its room. One that does not is left out, and the room says its name when it is pointed at or tapped. */
export const plateFits = (plateW: number, roomPx: number): boolean => plateW <= roomPx - PLATE_AIR;
/**
 * Which of the plates of the plan stay, so that none lies on another: the ones given first win
 * (the plate of the room pointed at, which may be wider than its room, goes first). Answers one
 * flag a plate.
 */
export function platesApart(boxes: readonly ({ x: number; y: number; w: number; h: number } | null)[]): boolean[] {
  const kept: { x: number; y: number; w: number; h: number }[] = [];
  return boxes.map(b => {
    if (!b) return false;
    if (kept.some(k => b.x < k.x + k.w && b.x + b.w > k.x && b.y < k.y + k.h && b.y + b.h > k.y)) return false;
    kept.push(b);
    return true;
  });
}
/** A plate wider than what is left of the window from where it starts is moved back in, with a little air. */
export const plateInWindow = (x: number, w: number, windowW: number, air = 4): number => Math.max(air, Math.min(x, windowW - w - air));
/** The middle of a name tag of `w` px, moved so that the whole tag is in the window. A tag wider than the window stays where it is. */
export const tagInWindow = (cx: number, w: number, windowW: number, air = 4): number => (w + 2 * air > windowW ? cx : Math.max(w / 2 + air, Math.min(cx, windowW - w / 2 - air)));
/**
 * Where the plate of the room pointed at stands so that no name tag lies on it: its `y`, moved
 * down until it is under whatever tag would cover it (a tag hangs above its figure, so under it is
 * the figure's own room). Unchanged when nothing covers it.
 */
export function plateUnder(plate: { x: number; y: number; w: number; h: number }, tags: readonly { x: number; y: number; w: number; h: number }[], gap = 2): number {
  let y = plate.y;
  for (let i = 0; i <= tags.length; i++) {
    const hit = tags.filter(o => plate.x < o.x + o.w && plate.x + plate.w > o.x && y < o.y + o.h && y + plate.h > o.y);
    if (!hit.length) break;
    y = Math.max(...hit.map(o => o.y + o.h)) + gap;
  }
  return y;
}

/**
 * A name on two lines: broken at the space or after the hyphen that leaves the two lines most
 * alike in length ("North" / "Star"). Null for a name of one word: such a word is broken only
 * by `hyphenName`, as the last resort of a plate.
 */
export function splitName(name: string): [string, string] | null {
  let best: [string, string] | null = null, bestLong = Infinity;
  for (let i = 1; i < name.length - 1; i++) {
    const ch = name[i];
    if (ch !== ' ' && ch !== '-') continue;
    const a = ch === ' ' ? name.slice(0, i) : name.slice(0, i + 1), b = name.slice(i + 1);
    if (!a.trim() || !b.trim()) continue;
    const long = Math.max([...a].length, [...b].length);
    if (long < bestLong) { bestLong = long; best = [a.trim(), b.trim()]; }
  }
  return best;
}

const VOWEL = /[aeiouyäöüAEIOUYÄÖÜ]/, LETTER = /\p{L}/u;
/** Pairs of letters that are one sound in German and are never split: "sch" counts through "ch". */
const KEPT = new Set(['ch', 'ck', 'ph', 'th', 'sc', 'qu']);
/** Pairs of consonants a syllable can begin with: they go to the second line together ("Master-" / "planet"). */
const ONSET = new Set(['bl', 'br', 'dr', 'fl', 'fr', 'gl', 'gr', 'kl', 'kr', 'pl', 'pr', 'tr', 'st', 'sp']);
/**
 * A name with a compound word on two lines, the first ending in a hyphen ("Konferenz-" /
 * "pavillon"): the break goes between two consonants of a word where a vowel follows
 * (Konferenz|pavillon), or a pair a syllable begins with and then a vowel (Master|planet), at least
 * three letters from either end of the word, where the two lines are most alike in length. Null
 * where no word of the name has such a place.
 */
export function hyphenName(name: string): [string, string] | null {
  const chars = [...name.trim()];
  let best: [string, string] | null = null, bestLong = Infinity;
  for (let i = 1; i < chars.length - 1; i++) {
    const [p, c, n] = [chars[i - 1], chars[i], chars[i + 1]], pair = (p + c).toLowerCase();
    if (![p, c, n].every(ch => LETTER.test(ch)) || VOWEL.test(p) || VOWEL.test(c) || KEPT.has(pair) || ONSET.has(pair)) continue;
    // Not right after a sound of two letters ("Synch-ronaut").
    if (KEPT.has(`${chars[i - 2] ?? ''}${p}`.toLowerCase())) continue;
    const onset = ONSET.has((c + n).toLowerCase()) ? 2 : (c + n + (chars[i + 2] ?? '')).toLowerCase() === 'sch' ? 3 : 0;
    if (!VOWEL.test(n) && !(onset && VOWEL.test(chars[i + onset] ?? ''))) continue;
    // Three letters of the word on either side.
    let left = 0, right = 0;
    for (let j = i - 1; j >= 0 && LETTER.test(chars[j]); j--) left++;
    for (let j = i; j < chars.length && LETTER.test(chars[j]); j++) right++;
    if (left < 3 || right < 3) continue;
    const a = `${chars.slice(0, i).join('')}-`, b = chars.slice(i).join('');
    const long = Math.max([...a].length, [...b].length);
    if (long < bestLong) { bestLong = long; best = [a, b]; }
  }
  return best;
}

/**
 * The forms the name plate of a room can take in the plan, in the order in which they are tried:
 * one line, two lines, one line set tight, two lines set tight. Then the same without the marks of
 * its state, where it has any: a name alone says more than no plate. Then, as the last resort, a
 * compound word broken with a hyphen (`hyphenName`), with and without the marks. After the last,
 * the plate is left out and the room says its name when it is pointed at.
 */
export function plateForms(base: TagSpec): TagSpec[] {
  const two = splitName(base.text), forms: TagSpec[] = [];
  const four = (s: TagSpec): void => {
    forms.push({ ...s });
    if (two) forms.push({ ...s, text: two[0], second: two[1] });
    forms.push({ ...s, tight: true });
    if (two) forms.push({ ...s, text: two[0], second: two[1], tight: true });
  };
  const { word: _word, ...plain } = base;
  void _word;
  four(plain);
  if (plain.trail?.length) four({ ...plain, trail: [] });
  const broken = hyphenName(base.text);
  if (broken && (!two || Math.max(...broken.map(t => [...t].length)) < Math.max(...two.map(t => [...t].length)))) {
    for (const s of plain.trail?.length ? [plain, { ...plain, trail: [] }] : [plain]) {
      forms.push({ ...s, text: broken[0], second: broken[1] });
      forms.push({ ...s, text: broken[0], second: broken[1], tight: true });
    }
  }
  return forms;
}

/** The air a plate keeps as a last resort, before it is left out: 2 px on either side, and the plate stands in the middle of its room. */
export const PLATE_SNUG = 4;
/**
 * Which form the plate takes in a room `roomPx` wide: the first that fits with the air of a plate,
 * and where none does, the first that fits snugly (`PLATE_SNUG`). `form` is `widths.length` when
 * no form fits at all, and the plate is left out. A function of the room as it is now and of
 * nothing else: whatever way the view came to this size, the plate is the same, so it widens again
 * when the room does. (The tile of the plan is a whole number of device px, so the width of a room
 * moves in steps and not with every px of the window.)
 */
export function plateChoice(widths: readonly number[], roomPx: number): { form: number; snug: boolean } {
  const first = (limit: number): number => widths.findIndex(w => w <= limit);
  const airy = first(roomPx - PLATE_AIR);
  if (airy >= 0) return { form: airy, snug: false };
  const snug = first(roomPx - PLATE_SNUG);
  return snug >= 0 ? { form: snug, snug: true } : { form: widths.length, snug: false };
}
