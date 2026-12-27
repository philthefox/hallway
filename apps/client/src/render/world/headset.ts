/**
 * The headset of the hand-over (docs/architecture/03-rendering.md): somebody who is in a Teams call wears it.
 * An overlay the size of an avatar frame, drawn over today's figure, one per direction. For a
 * seated figure the stage draws it three pixels lower (`HEADSET_SIT_DY`), as the figure sits.
 */
import type { Dir } from '@vo/shared';
import { DAY, type WorldThemeName } from '../palette.ts';
import { canvasOf, mirrored, outline, p, type Ctx } from './sprite.ts';
import { themed } from './themed.ts';

const K = DAY, H = 27;
export const HEADSET_SIT_DY = 3;

function paintHeadset(c: Ctx, dir: 0 | 2 | 3): void {
  if (dir === 2) {
    p(c, 13, H - 2, 3, 6, K.n2); p(c, 14, H - 2, 1, 6, K.n4);
    p(c, 12, H + 4, 5, 6, K.n2); p(c, 13, H + 5, 3, 4, K.n4);
    p(c, 16, H + 9, 4, 1, K.n2); p(c, 20, H + 9, 2, 2, K.n4);
    return;
  }
  p(c, 9, H - 2, 14, 2, K.n2); p(c, 10, H - 2, 12, 1, K.n4);
  p(c, 6, H + 4, 3, 6, K.n2); p(c, 23, H + 4, 3, 6, K.n2); p(c, 7, H + 5, 1, 4, K.n4); p(c, 24, H + 5, 1, 4, K.n4);
  p(c, 7, H - 1, 2, 5, K.n2); p(c, 23, H - 1, 2, 5, K.n2);
  if (dir === 0) { p(c, 7, H + 10, 1, 2, K.n2); p(c, 8, H + 11, 3, 1, K.n2); p(c, 11, H + 10, 2, 2, K.n4); }
}

export function headsetImage(dir: Dir, theme: WorldThemeName = 'day'): HTMLCanvasElement {
  return themed('headset.' + dir, theme, { people: true }, () => {
    const c = canvasOf(32, 64);
    paintHeadset(c, dir === 1 ? 2 : (dir as 0 | 2 | 3));
    outline(c, K.n1);
    return dir === 1 ? mirrored(c.canvas) : c.canvas;
  });
}
