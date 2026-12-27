/**
 * The pawn: a person on the overview (docs/architecture/03-rendering.md). 9 x 11 CSS px whatever the zoom: a
 * head in the skin tone, a body in the colour of the top, an ink outline and a light keyline
 * outside it, so two pawns side by side stay two. It is the only thing on the plan drawn like this,
 * which is why people can be counted there.
 *
 * You stand in a teal ring. Somebody who is away is the outline only, the floor showing through:
 * shape, not colour.
 */
import type { Outfit } from '@vo/shared';
import { DAY, MARK, PLAN_GROUND, PLAN_INK, SKIN_TONES, TOP_TONES, eveningOfPeople, inkOf, type WorldThemeName } from '../palette.ts';
import { canvasOf, ellipse, p, scaled } from './sprite.ts';

/** The image before scaling: the pawn (9 x 11) at `PAWN.x`, `PAWN.y`, with room for the keyline and the ring. */
export const PAWN = { w: 15, h: 16, x: 3, y: 2, feetY: 13 };

const kept = new Map<string, HTMLCanvasElement>();

/** `scale`: image pixels per CSS px, a whole number (the device pixel ratio, rounded). */
export function pawnImage(outfit: Pick<Outfit, 'body' | 'top'>, theme: WorldThemeName = 'day', o: { self?: boolean; away?: boolean; scale?: number } = {}): HTMLCanvasElement {
  const scale = Math.max(1, Math.round(o.scale ?? 1));
  const id = `${outfit.body}.${outfit.top}|${theme}|${o.self ? 1 : 0}${o.away ? 1 : 0}|${scale}`;
  let canvas = kept.get(id);
  if (canvas) return canvas;
  const person = (hex: string): string => (theme === 'evening' ? eveningOfPeople(hex) : hex);
  const skin = person((SKIN_TONES[outfit.body] ?? SKIN_TONES[0])[0]), top = person((TOP_TONES[outfit.top] ?? TOP_TONES[0])[1]);
  const ink = theme === 'plan' ? PLAN_INK : inkOf(theme), key = theme === 'plan' ? PLAN_GROUND : person(DAY.n8);
  const c = canvasOf(PAWN.w, PAWN.h), x = PAWN.x, y = PAWN.y;
  // The ring you stand in: its far half behind the pawn, its near half in front of the feet.
  const ring = canvasOf(PAWN.w, PAWN.h), cy = y + 10;
  if (o.self) { ellipse(ring, x + 4, cy, 7, 3, MARK[theme].signalKey); ellipse(ring, x + 4, cy, 6, 2, MARK[theme].signal); ring.clearRect(x + 1, cy - 1, 7, 2); c.drawImage(ring.canvas, 0, 0); }
  // Keyline, then the outline, then what is inside.
  p(c, x, y - 1, 9, 7, key); p(c, x - 1, y + 4, 11, 8, key);
  p(c, x + 1, y, 7, 6, ink); p(c, x, y + 5, 9, 6, ink);
  if (o.away) { c.clearRect(x + 2, y + 1, 5, 4); c.clearRect(x + 1, y + 6, 7, 4); c.clearRect(x + 2, y + 5, 5, 1); }
  else { p(c, x + 2, y + 1, 5, 4, skin); p(c, x + 1, y + 6, 7, 4, top); p(c, x + 2, y + 5, 5, 1, top); }
  if (o.self) c.drawImage(ring.canvas, 0, cy + 1, PAWN.w, PAWN.h - cy - 1, 0, cy + 1, PAWN.w, PAWN.h - cy - 1);
  canvas = scaled(c.canvas, scale);
  kept.set(id, canvas);
  return canvas;
}
