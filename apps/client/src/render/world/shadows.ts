/**
 * Shadows the stage places itself (docs/architecture/03-rendering.md): under a figure a pixel ellipse and not
 * a vector one, under things it moves. Ink at 20 %, hard-edged. The contact shadow of furniture is
 * part of its own sprite and needs none of these.
 */
import { DAY, hexToRgb } from '../palette.ts';
import { canvasOf } from './sprite.ts';

export type ShadowKind = 'figure' | 'pass' | 'desk' | 'plant' | 'table';
/** Width and height of each shadow. `pass` is the smaller one of the two walk frames in which the feet pass. */
export const SHADOWS: Record<ShadowKind, readonly [number, number]> = { figure: [12, 4], pass: [10, 3], desk: [92, 6], plant: [16, 5], table: [60, 8] };
export const SHADOW_FIGURE_ALPHA = 51;

const kept = new Map<ShadowKind, HTMLCanvasElement>();

export function shadowImage(kind: ShadowKind): HTMLCanvasElement {
  let canvas = kept.get(kind);
  if (canvas) return canvas;
  const [w, h] = SHADOWS[kind], c = canvasOf(w, h), img = c.createImageData(w, h), [r, g, b] = hexToRgb(DAY.n1);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = (x + 0.5 - w / 2) / (w / 2), dy = (y + 0.5 - h / 2) / (h / 2);
    if (dx * dx + dy * dy > 1) continue;
    const i = (y * w + x) * 4;
    img.data[i] = r; img.data[i + 1] = g; img.data[i + 2] = b; img.data[i + 3] = SHADOW_FIGURE_ALPHA;
  }
  c.putImageData(img, 0, 0);
  canvas = c.canvas;
  kept.set(kind, canvas);
  return canvas;
}
