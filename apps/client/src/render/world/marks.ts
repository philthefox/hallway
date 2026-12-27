/**
 * The small marks of the map (docs/architecture/03-rendering.md): the 5 x 5 set that says how a
 * person or a room is, the pips on a figure, the hatch over a room that is taken, the ticks of a
 * free desk. Every state has a shape of its own; the colour is the second channel and comes from
 * the tokens of the page (mirrored per world in render/palette.ts).
 *
 * A mark carries its own keyline, one pixel of the opposite lightness around every filled cell, so
 * it holds on any floor without a plate.
 */
import { TILE } from '@vo/shared';
import { MARK, type MarkColours, type WorldThemeName } from '../palette.ts';
import { canvasOf, p } from './sprite.ts';

export type MarkName = 'available' | 'away' | 'dnd' | 'offline' | 'meeting' | 'hand' | 'lock' | 'booked' | 'real';

/** The 5 x 5 set. meeting is the camera, booked the calendar, real the house of a room that exists. */
export const MARKS: Record<MarkName, readonly string[]> = {
  available: ['.###.', '#####', '#####', '#####', '.###.'],
  away: ['.###.', '##..#', '##..#', '##..#', '.###.'],
  dnd: ['.###.', '#####', '#...#', '#####', '.###.'],
  offline: ['.###.', '#...#', '#...#', '#...#', '.###.'],
  meeting: ['.....', '###.#', '#####', '###.#', '.....'],
  hand: ['#.#.#', '#.#.#', '#####', '.###.', '.###.'],
  lock: ['.###.', '.#.#.', '#####', '##.##', '#####'],
  booked: ['#.#.#', '#####', '#...#', '#.#.#', '#####'],
  real: ['..#..', '.###.', '#####', '##.##', '##.##'],
};
export const MARK_NAMES = Object.keys(MARKS) as MarkName[];

const colourOf = (name: MarkName, m: MarkColours): string =>
  name === 'available' ? m.available : name === 'away' ? m.away : name === 'dnd' ? m.dnd : name === 'offline' ? m.offline
    : name === 'meeting' || name === 'booked' ? m.meeting : name === 'hand' ? m.signal : m.key === m.blank ? m.offline : m.key;

const kept = new Map<string, HTMLCanvasElement>();
const keep = (id: string, make: () => HTMLCanvasElement): HTMLCanvasElement => { let c = kept.get(id); if (!c) { c = make(); kept.set(id, c); } return c; };

/**
 * A mark of the 5 x 5 set. `cell` is the size of a cell in pixels of the image: 2 gives the 10 px
 * mark at one image pixel per CSS px; the stage asks for 2 x its device pixel ratio.
 * The image is one pixel larger all round, for the keyline.
 */
export function markImage(name: MarkName, theme: WorldThemeName = 'day', o: { cell?: number } = {}): HTMLCanvasElement {
  const cell = Math.max(1, Math.round(o.cell ?? 2));
  return keep(`mark|${name}|${theme}|${cell}`, () => {
    const m = MARK[theme], rows = MARKS[name], size = 5 * cell + 2, c = canvasOf(size, size);
    for (let pass = 0; pass < 2; pass++) for (let j = 0; j < 5; j++) for (let i = 0; i < 5; i++) {
      if (rows[j][i] !== '#') continue;
      if (pass === 0) p(c, i * cell, j * cell, cell + 2, cell + 2, m.blank);
      else p(c, 1 + i * cell, 1 + j * cell, cell, cell, colourOf(name, m));
    }
    return c.canvas;
  });
}

/** The pip a figure carries at its shoulder in the near view, 7 x 7: do not disturb (a bar) and a raised hand. */
export function pipImage(kind: 'dnd' | 'hand', theme: WorldThemeName = 'day'): HTMLCanvasElement {
  return keep(`pip|${kind}|${theme}`, () => {
    const m = MARK[theme], c = canvasOf(7, 7), fill = kind === 'dnd' ? m.dnd : m.signal;
    p(c, 2, 0, 3, 7, m.blank); p(c, 0, 2, 7, 3, m.blank); p(c, 1, 1, 5, 5, m.blank);
    p(c, 2, 1, 3, 5, fill); p(c, 1, 2, 5, 3, fill);
    if (kind === 'dnd') p(c, 2, 3, 3, 1, m.blank);
    else { p(c, 2, 2, 1, 2, m.blank); p(c, 4, 2, 1, 2, m.blank); }
    return c.canvas;
  });
}

/** The hatch over a room that is taken, in the map as room picker: a tile of diagonal lines, to be repeated. */
export function hatchImage(theme: WorldThemeName = 'day'): HTMLCanvasElement {
  return keep(`hatch|${theme}`, () => {
    const m = MARK[theme], c = canvasOf(8, 8), color = m.offline;
    for (let i = 0; i < 8; i++) p(c, i, 7 - i, 1, 1, color);
    return c.canvas;
  });
}

/** The corner ticks of a desk that is nobody's: four small angles on the footprint of `w` x `h` tiles. */
export function freeDeskTicks(theme: WorldThemeName = 'day', w = 3, h = 2): HTMLCanvasElement {
  return keep(`ticks|${theme}|${w}|${h}`, () => {
    const W = w * TILE, H = h * TILE, c = canvasOf(W, H), color = MARK[theme].offline;
    for (const [x, y, sx, sy] of [[1, 1, 1, 1], [W - 2, 1, -1, 1], [1, H - 2, 1, -1], [W - 2, H - 2, -1, -1]] as const) {
      p(c, sx > 0 ? x : x - 4, y, 5, 1, color); p(c, x, sy > 0 ? y : y - 4, 1, 5, color);
    }
    return c.canvas;
  });
}
