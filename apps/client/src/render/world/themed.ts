/**
 * Painted once, kept per world. A sprite is painted in Day colours the first time it is asked for;
 * every other world, and the quiet variant, is that sprite recoloured (render/colourise.ts) and
 * kept under `(name, world, quiet)`. So a theme change costs a recolour per sprite in use, and a
 * second change back costs nothing.
 */
import { colourise, type ColouriseOptions } from '../colourise.ts';
import type { WorldThemeName } from '../palette.ts';

const day = new Map<string, HTMLCanvasElement>();
const worlds = new Map<string, HTMLCanvasElement>();

export function themed(name: string, theme: WorldThemeName, o: ColouriseOptions, paint: () => HTMLCanvasElement): HTMLCanvasElement {
  const id = `${name}|${theme}|${o.quiet ? 1 : 0}`;
  let canvas = worlds.get(id);
  if (canvas) return canvas;
  let base = day.get(name);
  if (!base) { base = paint(); day.set(name, base); }
  canvas = colourise(base, theme, { rim: theme === 'evening' && !o.people && !o.flat, ...o });
  worlds.set(id, canvas);
  return canvas;
}

/** Forgets every kept sprite. For tests, and for a page that has to give memory back. */
export function forgetSprites(): void { day.clear(); worlds.clear(); }

/** How many sprites are kept, by day and in all worlds: what the preview reports. */
export const keptSprites = (): { day: number; worlds: number } => ({ day: day.size, worlds: worlds.size });
