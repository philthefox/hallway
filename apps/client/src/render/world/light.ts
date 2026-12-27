/**
 * "Licht an" on the floor (docs/architecture/03-rendering.md): the warm pool a desk lays around
 * itself while its owner is in, and the discs of the lamps that are always on. Stepped, never a
 * gradient, never dithered.
 *
 * One image for the office at half the resolution of the art (16 px per tile; the stage draws it
 * at twice its size, between the floor and the furniture). Pixels are lamp yellow at three
 * strengths. By day only the desks give a pool, and a faint one; in the evening the lamps join in.
 * The plan has no light: there the white screen says it.
 */
import { CATALOGUE, TILE, type CompiledFloor, type Layout } from '@vo/shared';
import { DAY, hexToRgb, type WorldThemeName } from '../palette.ts';
import { canvasOf } from './sprite.ts';

/** Image pixels per tile. */
export const LIGHT_TILE = TILE / 2;
/** The alpha of the three steps, from the rim inwards, in the evening and by day. */
export const LIGHT_STEPS = { evening: [44, 92, 150], day: [22, 40, 60] } as const;

/** Lamps that are always on: the radius of their outer step in art pixels, and where the light comes from in the sprite's footprint. */
const LAMPS: Record<string, number> = { 'lamp-floor': 76, 'street-lamp': 92 };

/** The colour of lamplight on a dark floor: warmer than the lamp itself, so the innermost step reads as lit wood and not as fog. */
const GLOW = '#ffd08a';

export interface LightOptions {
  /** Day or Evening. The plan has no light and gets an empty image. */
  theme?: WorldThemeName;
  /** The ids of the placed desks whose lamp is on (their light is `lit` or `standby`). */
  on?: Iterable<number>;
}

export function lightImage(layout: Layout, floor: CompiledFloor, o: LightOptions = {}): HTMLCanvasElement {
  const theme = o.theme ?? 'evening';
  if (theme === 'plan') return canvasOf(1, 1).canvas;
  const S = LIGHT_TILE, W = layout.width * S, H = layout.height * S;
  const level = new Uint8Array(W * H);
  // A pool: three discs around a point, flattened a little, the widest the faintest.
  const pool = (cx: number, cy: number, r: number): void => {
    for (let step = 0; step < 3; step++) {
      const rx = r * (1 - step * 0.28), ry = rx * 0.72;
      for (let y = Math.max(0, Math.floor(cy - ry)); y < Math.min(H, Math.ceil(cy + ry)); y++) for (let x = Math.max(0, Math.floor(cx - rx)); x < Math.min(W, Math.ceil(cx + rx)); x++) {
        const dx = (x + 0.5 - cx) / rx, dy = (y + 0.5 - cy) / ry;
        if (dx * dx + dy * dy <= 1 && level[y * W + x] < step + 1) level[y * W + x] = step + 1;
      }
    }
  };
  const on = new Set(o.on ?? []);
  for (const obj of floor.objects) {
    const v = CATALOGUE[obj.v];
    if (!v) continue;
    const cx = (obj.x + v.w / 2) * S;
    if ((obj.v === 'desk' || obj.v === 'standing-desk') && on.has(obj.id)) pool(cx, (obj.y + 1.05) * S, 3.5 * S);
    else if (theme === 'evening' && LAMPS[obj.v]) pool(cx, (obj.y + v.h - 0.3) * S, LAMPS[obj.v] / 2);
  }
  const c = canvasOf(W, H), img = c.createImageData(W, H), [r, g, b] = hexToRgb(theme === 'evening' ? GLOW : DAY.y4), steps = LIGHT_STEPS[theme];
  for (let i = 0; i < W * H; i++) {
    if (!level[i]) continue;
    img.data[i * 4] = r; img.data[i * 4 + 1] = g; img.data[i * 4 + 2] = b; img.data[i * 4 + 3] = steps[level[i] - 1];
  }
  c.putImageData(img, 0, 0);
  return c.canvas;
}
