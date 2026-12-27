/**
 * The door plate: 11 x 11 on the wall face beside a door, five states that differ in shape and not
 * only in colour (docs/architecture/03-rendering.md). It shows schedule and lock only; who is inside is shown
 * by the people. An outer frame and an inner frame of opposite lightness, so it holds on every wall.
 *
 * Its colours are tokens of the page (render/palette.ts mirrors them per world), so the plate is
 * painted per world and does not go through the recolour.
 */
import type { PlateState } from '../../model/world.ts';
import { MARK, type WorldThemeName } from '../palette.ts';
import { canvasOf, grid } from './sprite.ts';

/** o: outer frame, w: inner frame and glyph, n: free, m: meeting, k: locked. */
export const PLATES: Record<PlateState, readonly string[]> = {
  free: ['ooooooooooo', 'owwwwwwwwwo', 'ownnnnnnnwo', 'ownnnnnnnwo', 'ownnnnnnnwo', 'ownnnnnnnwo', 'ownnnnnnnwo', 'ownnnnnnnwo', 'ownnnnnnnwo', 'owwwwwwwwwo', 'ooooooooooo'],
  soon: ['ooooooooooo', 'owwwwwwwwwo', 'ownnnnmmmwo', 'ownnnnnmmwo', 'ownnnnnnmwo', 'ownnnnnnnwo', 'ownnnnnnnwo', 'ownnnnnnnwo', 'ownnnnnnnwo', 'owwwwwwwwwo', 'ooooooooooo'],
  booked: ['ooooooooooo', 'owwwwwwwwwo', 'owmmmmmmmwo', 'owmwmwmwmwo', 'owmwwwwwmwo', 'owmwmmmwmwo', 'owmwmmmwmwo', 'owmwwwwwmwo', 'owmmmmmmmwo', 'owwwwwwwwwo', 'ooooooooooo'],
  live: ['ooooooooooo', 'owwwwwwwwwo', 'owmmmmmmmwo', 'owmmmmmmmwo', 'owwwwwmwmwo', 'owwwwwwwmwo', 'owwwwwmwmwo', 'owmmmmmmmwo', 'owmmmmmmmwo', 'owwwwwwwwwo', 'ooooooooooo'],
  locked: ['ooooooooooo', 'owwwwwwwwwo', 'owkkkkkkkwo', 'owkkwwwkkwo', 'owkwkkkwkwo', 'owkwwwwwkwo', 'owkwwkwwkwo', 'owkwwwwwkwo', 'owkkkkkkkwo', 'owwwwwwwwwo', 'ooooooooooo'],
};
export const PLATE_STATES = Object.keys(PLATES) as PlateState[];

const kept = new Map<string, HTMLCanvasElement>();

export function plateImage(state: PlateState, theme: WorldThemeName = 'day'): HTMLCanvasElement {
  const id = `${state}|${theme}`;
  let canvas = kept.get(id);
  if (canvas) return canvas;
  const m = MARK[theme], c = canvasOf(11, 11);
  // The glyph inside is written with the same letter as the inner frame; it takes the glyph colour.
  const rows = PLATES[state].map((row, j) => [...row].map((ch, i) => (ch === 'w' && i > 1 && i < 9 && j > 1 && j < 9 ? 'g' : ch)).join(''));
  grid(c, 0, 0, rows, { o: m.doorOuter, w: m.doorInner, n: m.doorFree, m: state === 'soon' ? m.doorSoon : m.doorMeeting, k: m.doorLocked, g: m.doorGlyph });
  canvas = c.canvas;
  kept.set(id, canvas);
  return canvas;
}

/** The dot a live meeting blinks in the top right corner of its plate: where, and how large, in pixels of the plate. */
export const PLATE_DOT = { x: 7, y: 2, size: 2 };
