import { describe, expect, it } from 'vitest';
import { tagBox, type TagSpec } from './tags.ts';
import type { Booking } from '../model/bookings.ts';
import { PLATE_SNUG, hyphenName, plateChoice, plateForms, splitName, BOOKING_LINE_MAX, BOOKING_LINE_MIN_ZOOM, REAL_MARK, PLATE_AIR, ROOM_LABEL_AIR, PAWN_STILL_MS, clip, inTopBand, pawnStands, plateClear, plateFits, plateInWindow, plateUnder, platesApart, tagInWindow, roomLine, roomLineText, roomMarks, roomNameShown, roomStateTime, roomWordShown } from './roomLabel.ts';

const at = (h: number, m = 0, day = 10) => +new Date(2026, 2, day, h, m);
const b = (subject: string, start: number, end: number, more: Partial<Booking> = {}): Booking => ({ id: subject, start, end, subject, organiserName: '', organiserMemberId: null, online: false, private: false, createdHere: false, room: 'accepted', allDay: false, ...more });
const words = { noTitle: 'No title', private: 'Private', asked: 'requested' };
const items = [b('Standup', at(9), at(9, 15)), b('Sprint planning', at(14), at(15)), b('Tomorrow', at(10, 0, 11), at(11, 0, 11))];
const time = (t: number) => `${String(new Date(t).getHours()).padStart(2, '0')}:${String(new Date(t).getMinutes()).padStart(2, '0')}`;

describe('the line about a booking under the name of a room', () => {
  it('is about what runs now, else about the next one of today', () => {
    expect(roomLine(items, at(9, 5), 2)).toMatchObject({ current: true, booking: { subject: 'Standup' } });
    expect(roomLine(items, at(10), 2)).toMatchObject({ current: false, booking: { subject: 'Sprint planning' } });
    expect(roomLine(items, at(14, 30), 2)).toMatchObject({ current: true, booking: { subject: 'Sprint planning' } });
  });
  it('says nothing about tomorrow, and nothing where nothing is booked', () => {
    expect(roomLine(items, at(16), 2)).toBeNull();
    expect(roomLine([], at(9), 2)).toBeNull();
  });
  it('is hidden at a low zoom, where it could not be read', () => {
    expect(roomLine(items, at(9, 5), BOOKING_LINE_MIN_ZOOM)).not.toBeNull();
    expect(roomLine(items, at(9, 5), BOOKING_LINE_MIN_ZOOM - 0.01)).toBeNull();
    expect(roomLine(items, at(9, 5), 0.5)).toBeNull();
  });
  it('reads as the time and the subject, on one line, cut with an ellipsis', () => {
    expect(roomLineText(roomLine(items, at(10), 2)!, time, words)).toBe('14:00 Sprint planning');
    const long = roomLineText({ booking: b('Quarterly planning of everything with everyone', at(14), at(15)), current: false }, time, words);
    expect(long.startsWith('14:00 Quarterly planning')).toBe(true);
    expect(long.endsWith('…')).toBe(true);
    expect([...long].length).toBe('14:00 '.length + BOOKING_LINE_MAX);
    // An entry without a subject, and one marked private, which is called that.
    expect(roomLineText({ booking: b('', at(14), at(15)), current: true }, time, words)).toBe('14:00 No title');
    expect(roomLineText({ booking: b('', at(14), at(15), { private: true }), current: true }, time, words)).toBe('14:00 Private');
    // Until the room has answered, the line says that it was asked.
    expect(roomLineText({ booking: b('Review', at(14), at(15), { room: 'pending' }), current: false }, time, words)).toBe('14:00 Review (requested)');
  });
  it('says nothing about a booking the room declined', () => {
    const declined = [b('Declined', at(9), at(10), { room: 'declined' })];
    expect(roomLine(declined, at(9, 30), 2)).toBeNull();
  });
  it('cuts by characters, not in the middle of one', () => {
    expect(clip('short', 10)).toBe('short');
    expect(clip('  Größenänderung  ', 7)).toBe('Größen…');
    expect([...clip('👩‍💻👩‍💻👩‍💻👩‍💻', 4)].length).toBeLessThanOrEqual(4);
  });
});

describe('the marks of a room', () => {
  it('are small pictures of the office itself, seven squares each way', () => {
    expect(REAL_MARK).toHaveLength(7);
    for (const row of REAL_MARK) expect(row).toMatch(/^[#.]{7}$/);
    expect(REAL_MARK.join('').includes('#')).toBe(true);
  });
});

describe('the state of a room at its name', () => {
  it('is a mark for every state but free, after the house of a room that exists on site', () => {
    expect(roomMarks('free', false)).toEqual([]);
    expect(roomMarks('free', true)).toEqual(['house']);
    expect(roomMarks('soon', false)).toEqual(['calendar']);
    expect(roomMarks('booked', true)).toEqual(['house', 'calendar']);
    expect(roomMarks('live', false)).toEqual(['camera']);
    expect(roomMarks('locked', true)).toEqual(['house', 'lock']);
  });
  it('names the end of the booking that runs, or the start of the next one', () => {
    const items = [{ start: 500, end: 900 }, { start: 100, end: 200 }, { start: 300, end: 400 }];
    expect(roomStateTime('booked', items, 150)).toBe(200);
    expect(roomStateTime('soon', items, 210)).toBe(300);
    expect(roomStateTime('soon', items, 950)).toBeNull();
    expect(roomStateTime('booked', items, 250)).toBeNull();
    expect(roomStateTime('live', items, 150)).toBeNull();
  });
  it('writes the state as a word only where name and word fit the room, and never in the overview', () => {
    expect(roomWordShown({ overview: false, withWord: 120, roomPx: 120 + ROOM_LABEL_AIR })).toBe(true);
    expect(roomWordShown({ overview: false, withWord: 121, roomPx: 120 + ROOM_LABEL_AIR })).toBe(false);
    expect(roomWordShown({ overview: true, withWord: 20, roomPx: 500 })).toBe(false);
  });
  it('leaves out a name that is wider than its room', () => {
    expect(roomNameShown(80, 84)).toBe(true);
    expect(roomNameShown(80, 83)).toBe(false);
  });
});

describe('the name plate of a room in the plan', () => {
  // A room of six tiles at 12 px a tile, its table two tiles under the wall: the smallest rooms of the office.
  const table = { x: 24, y: 24, w: 24, h: 24 }, plate = { x: 4, y: 11, w: 62, h: 18 };
  it('stays where it is while it covers nothing', () => {
    expect(plateClear(plate, [])).toBe(11);
    expect(plateClear(plate, [{ ...table, y: 40 }])).toBe(11);
    // Beside the table is not on it.
    expect(plateClear({ ...plate, w: 18 }, [table])).toBe(11);
  });
  it('stands above the table of a small room instead of on it', () => {
    const y = plateClear(plate, [table]);
    expect(y + plate.h).toBeLessThan(table.y);
    expect(y).toBe(5);
  });
  it('clears everything it would lie on, a lit desk above the table too', () => {
    const desk = { x: 0, y: 0, w: 30, h: 8 };
    const y = plateClear(plate, [table, desk]);
    expect(y + plate.h).toBeLessThan(desk.y);
  });
});

describe('which name plates the plan shows', () => {
  it('only one that fits within its room, with air to both walls', () => {
    expect(plateFits(62, 72)).toBe(true);
    expect(plateFits(72 - PLATE_AIR, 72)).toBe(true);
    expect(plateFits(72 - PLATE_AIR + 1, 72)).toBe(false);
    // The smallest windows: a room of six tiles is 24 px wide at 4 px a tile, and no name fits it.
    expect(plateFits(50, 24)).toBe(false);
  });
  it('never two on top of each other: the first one given stays', () => {
    const a = { x: 0, y: 0, w: 60, h: 18 }, b = { x: 40, y: 10, w: 60, h: 18 }, c = { x: 200, y: 0, w: 60, h: 18 };
    expect(platesApart([a, b, c])).toEqual([true, false, true]);
    expect(platesApart([b, a, c])).toEqual([true, false, true]);
    // One that is not shown takes no room, and plates that only touch are apart.
    expect(platesApart([null, b, { x: 100, y: 10, w: 20, h: 18 }])).toEqual([false, true, true]);
  });
  it('keeps a plate that is shown for the room pointed at inside the window', () => {
    expect(plateInWindow(100, 60, 380)).toBe(100);
    expect(plateInWindow(350, 60, 380)).toBe(316);
    expect(plateInWindow(-20, 60, 380)).toBe(4);
  });
});

describe('name tags and the plate of the room pointed at', () => {
  it('keeps a whole name tag in the window when its figure stands at the edge', () => {
    expect(tagInWindow(160, 120, 320)).toBe(160);
    expect(tagInWindow(20, 120, 320)).toBe(64);
    expect(tagInWindow(310, 120, 320)).toBe(256);
    // Wider than the window: nothing to gain, it stays over its figure.
    expect(tagInWindow(20, 400, 320)).toBe(20);
  });
  it('moves the plate under a name tag that would lie on it, and under the next one too', () => {
    const plate = { x: 100, y: 50, w: 80, h: 18 };
    expect(plateUnder(plate, [])).toBe(50);
    expect(plateUnder(plate, [{ x: 300, y: 50, w: 60, h: 20 }])).toBe(50);
    expect(plateUnder(plate, [{ x: 120, y: 44, w: 60, h: 20 }])).toBe(66);
    expect(plateUnder(plate, [{ x: 120, y: 44, w: 60, h: 20 }, { x: 90, y: 70, w: 40, h: 20 }])).toBe(92);
  });
});

describe('the forms of a name plate in the plan', () => {
  // The names of the office and how wide their rooms are, in tiles (maps/fixtures/test-office.layout.json, drawn after the Gather space).
  const rooms: [string, number][] = [['Cedar', 10], ['Maple', 10], ['North Star', 10], ['Spruce', 10], ['Konferenzpavillon', 10], ['Willow', 16], ['Zelkova', 10], ['Magnolia', 10], ['Konferenzraum Nord', 11]];
  // The monospace of the plan: 0.605 of its size a letter (6.65 px at 11 px), set tight 10 px with the letters three quarters of a px closer.
  const widthOf = (s: TagSpec): number => {
    const per = s.tight ? 10 * 0.609 - 0.75 : 11 * 0.605, wide = (text: string): number => [...text].length * per + (s.tight ? 0.75 : 0);
    return tagBox(s, wide(s.text), 0, s.second !== undefined ? wide(s.second) : 0).w;
  };
  const say = (s: TagSpec | undefined): string => (!s ? 'hidden' : `${s.second !== undefined ? `${s.text}/${s.second}` : s.text}${s.tight ? ' tight' : ''}${s.trail?.length ? ' +marks' : ''}`);
  const at = (tile: number, trail: TagSpec['trail'] = []): string[] => rooms.map(([name, tiles]) => {
    const forms = plateForms({ kind: 'room', text: name, trail });
    const c = plateChoice(forms.map(widthOf), tiles * tile);
    return say(forms[c.form]) + (c.snug ? ' snug' : '');
  });

  it('breaks a name at a space or after a hyphen, where the lines are most alike, and not inside a word', () => {
    expect(splitName('North Star')).toEqual(['North', 'Star']);
    expect(splitName('Konferenzraum Nord')).toEqual(['Konferenzraum', 'Nord']);
    expect(splitName('Well-being')).toEqual(['Well-', 'being']);
    expect(splitName('Raum am See')).toEqual(['Raum', 'am See']);
    expect(splitName('Spruce')).toBeNull();
    expect(splitName(' Willow ')).toBeNull();
  });
  it('breaks a compound word with a hyphen between its parts, as a last resort', () => {
    expect(hyphenName('Konferenzpavillon')).toEqual(['Konferenz-', 'pavillon']);
    expect(hyphenName('Masterplan')).toEqual(['Master-', 'plan']);
    // Never "sch" or a pair a syllable begins with, never fewer than three letters on a line.
    expect(hyphenName('Tisch')).toBeNull();
    expect(hyphenName('Raumschiff')).toEqual(['Raum-', 'schiff']);
    expect(hyphenName('Spruce')).toBeNull();
    expect(hyphenName('HH')).toBeNull();
    // Only when it gives shorter lines than the break at a space: "North Star" keeps its own.
    expect(plateForms({ kind: 'room', text: 'North Star' }).map(say)).toEqual(['North Star', 'North/Star', 'North Star tight', 'North/Star tight']);
    expect(plateForms({ kind: 'room', text: 'Konferenzpavillon', trail: ['lock'] }).map(say)).toEqual([
      'Konferenzpavillon +marks', 'Konferenzpavillon tight +marks', 'Konferenzpavillon', 'Konferenzpavillon tight',
      'Konferenz-/pavillon +marks', 'Konferenz-/pavillon tight +marks', 'Konferenz-/pavillon', 'Konferenz-/pavillon tight']);
  });
  it('tries one line, two lines, one line tight, two lines tight, and then the same without the marks', () => {
    expect(plateForms({ kind: 'room', text: 'North Star' }).map(say)).toEqual(['North Star', 'North/Star', 'North Star tight', 'North/Star tight']);
    expect(plateForms({ kind: 'room', text: 'Spruce' }).map(say)).toEqual(['Spruce', 'Spruce tight']);
    expect(plateForms({ kind: 'room', text: 'North Star', trail: ['lock'] }).map(say)).toEqual([
      'North Star +marks', 'North/Star +marks', 'North Star tight +marks', 'North/Star tight +marks', 'North Star', 'North/Star', 'North Star tight', 'North/Star tight']);
    // The state as a word is for the plate that has room for it: none of these forms carries it.
    expect(plateForms({ kind: 'room', text: 'Zelkova', word: 'frei' }).every(f => f.word === undefined)).toBe(true);
  });
  it('shows every name of the office at the tile sizes of a desktop window', () => {
    // 1280 by 800 with the pane beside the map: 9 px a tile. Konferenzpavillon, one word of 17 letters in a room of
    // ten tiles, is broken with a hyphen below 12 px.
    expect(at(9)).toEqual(['Cedar', 'Maple', 'North Star', 'Spruce', 'Konferenz-/pavillon', 'Willow', 'Zelkova', 'Magnolia', 'Konferenzraum/Nord tight']);
    // 1440 by 900: 10 px.
    expect(at(10)).toEqual(['Cedar', 'Maple', 'North Star', 'Spruce', 'Konferenz-/pavillon', 'Willow', 'Zelkova', 'Magnolia', 'Konferenzraum/Nord']);
    expect(at(12)).toEqual(['Cedar', 'Maple', 'North Star', 'Spruce', 'Konferenzpavillon tight', 'Willow', 'Zelkova', 'Magnolia', 'Konferenzraum/Nord']);
    for (const tile of [8, 9, 10, 11, 12, 13, 14, 16, 18]) expect(at(tile), String(tile)).not.toContain('hidden');
  });
  it('still leaves a name out where no form fits: the small windows', () => {
    expect(at(4).filter(f => f === 'hidden').length).toBeGreaterThanOrEqual(3);
  });
  it('is decided by the room as it is now: it tightens when the room narrows, and widens again when the room does', () => {
    const widths = [99, 65, 80, 53], n = widths.length;
    expect(plateChoice(widths, 79)).toEqual({ form: 1, snug: false });
    expect(plateChoice(widths, 64)).toEqual({ form: 3, snug: false });
    expect(plateChoice(widths, 57)).toEqual({ form: 3, snug: true });
    expect(plateChoice(widths, 50)).toEqual({ form: n, snug: false });
    // The booking form opens and closes: 320, 440, 320 px of pane. The same plates as before, every time.
    const spruce = [85, 67];
    const walk = [13, 12, 11, 12, 13, 14.5, 13].map(tile => plateChoice(spruce, 6 * tile));
    expect(walk.map(c => (c.form === 2 ? 'out' : `${c.form}${c.snug ? 's' : ''}`))).toEqual(['1', '1s', 'out', '1s', '1', '1', '1']);
    // Snug is the last resort only: with the air of a plate where that fits.
    expect(plateChoice([67], 67 + PLATE_AIR).snug).toBe(false);
    expect(plateChoice([67], 67 + PLATE_SNUG).snug).toBe(true);
    expect(plateChoice([67], 67 + PLATE_SNUG - 1).form).toBe(1);
  });
});

describe('the people a plate makes room for', () => {
  it('counts a figure as standing only once it has been still a while', () => {
    expect(PAWN_STILL_MS).toBe(300);
    expect(pawnStands(-Infinity, 0)).toBe(true);
    expect(pawnStands(1000, 1299)).toBe(false);
    expect(pawnStands(1000, 1300)).toBe(true);
  });
  it('does not hop while someone from another screen walks under it with stops between the steps', () => {
    const plate = { x: 100, y: 40, w: 60, h: 12 };
    const pawn = (x: number) => ({ x, y: 36, w: 12, h: 20 });
    // Steps arrive every 250 ms; between two the figure stands for 100 ms.
    let busyAt = 0;
    const ys: number[] = [];
    for (let t = 0; t <= 1500; t += 50) {
      const walking = t < 1000 && t % 250 < 150;
      if (walking) busyAt = t;
      const x = 80 + Math.min(3, Math.floor(t / 250)) * 16;
      ys.push(plateClear(plate, walking || !pawnStands(busyAt, t) ? [] : [pawn(x)]));
    }
    // Under the plate the whole walk: it stays where it is. The figure last walks at 850 ms; the plate gives way 300 ms later, at 1150 (the 24th look).
    expect(new Set(ys.slice(0, 23))).toEqual(new Set([40]));
    expect(ys[23]).toBe(36 - 12 - 1);
    expect(ys.at(-1)).toBe(36 - 12 - 1);
  });
  it('looks only at the band at the top of the room', () => {
    const band = { x: 100, w: 200, top: 20, bottom: 60 };
    const under = { x: 150, y: 40, w: 12, h: 20 }, deeper = { x: 150, y: 120, w: 12, h: 20 }, nextRoom = { x: 320, y: 40, w: 12, h: 20 }, above = { x: 150, y: -10, w: 12, h: 20 };
    expect(inTopBand([under, deeper, nextRoom, above], band)).toEqual([under]);
  });
});
