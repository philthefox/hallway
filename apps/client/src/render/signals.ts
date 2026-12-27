/**
 * The signals drawn on the floor and around things (docs/architecture/03-rendering.md): the outline of a
 * conversation with its stepped corners, the corner brackets of the cursor, of a hover and of a
 * selection. All of them are made of plain rectangles on the pixel grid, never of curves, and are
 * worked out here apart from the stage so that they run in a test.
 */
export interface Box { x: number; y: number; w: number; h: number }

/** Four corner brackets around a box: each an L with arms of `len` and `th` thick. Two rectangles a corner. */
export function bracketRects(b: Box, len: number, th: number): Box[] {
  const l = Math.min(len, b.w / 2, b.h / 2), out: Box[] = [];
  for (const [cx, sx] of [[b.x, 1], [b.x + b.w, -1]] as const) {
    for (const [cy, sy] of [[b.y, 1], [b.y + b.h, -1]] as const) {
      out.push({ x: sx > 0 ? cx : cx - l, y: sy > 0 ? cy : cy - th, w: l, h: th });
      out.push({ x: sx > 0 ? cx : cx - th, y: sy > 0 ? cy : cy - l, w: th, h: l });
    }
  }
  return out;
}
/** A box grown by `by` on every side: the keyline behind a bracket or a line. */
export const grow = (b: Box, by: number): Box => ({ x: b.x - by, y: b.y - by, w: b.w + 2 * by, h: b.h + 2 * by });

/** The corners of the outline: a box whose corners are cut in two steps of `s`. Clockwise from the top left, closed. */
export function steppedPath(b: Box, s: number): [number, number][] {
  const x0 = b.x, y0 = b.y, x1 = b.x + b.w, y1 = b.y + b.h;
  return [
    [x0 + 2 * s, y0], [x1 - 2 * s, y0], [x1 - 2 * s, y0 + s], [x1 - s, y0 + s], [x1 - s, y0 + 2 * s], [x1, y0 + 2 * s],
    [x1, y1 - 2 * s], [x1 - s, y1 - 2 * s], [x1 - s, y1 - s], [x1 - 2 * s, y1 - s], [x1 - 2 * s, y1], [x0 + 2 * s, y1],
    [x0 + 2 * s, y1 - s], [x0 + s, y1 - s], [x0 + s, y1 - 2 * s], [x0, y1 - 2 * s], [x0, y0 + 2 * s], [x0 + s, y0 + 2 * s],
    [x0 + s, y0 + s], [x0 + 2 * s, y0 + s], [x0 + 2 * s, y0],
  ];
}

/**
 * A line of thickness `th` along a path of straight pieces, as rectangles: `on` px drawn, `off` px
 * left out, starting `phase` px into the pattern (which is what makes the dashes walk). `off` 0 is
 * a solid line. The path runs clockwise around a shape and the line lies inside it.
 */
export function dashRects(path: readonly (readonly [number, number])[], th: number, on: number, off: number, phase = 0): Box[] {
  const out: Box[] = [], period = on + off;
  let at = ((phase % period) + period) % period;
  for (let i = 1; i < path.length; i++) {
    const [ax, ay] = path[i - 1], [bx, by] = path[i];
    const len = Math.abs(bx - ax) + Math.abs(by - ay), dx = Math.sign(bx - ax), dy = Math.sign(by - ay);
    let d = 0;
    while (d < len) {
      const inDash = off === 0 || at < on, run = Math.min(len - d, off === 0 ? len : inDash ? on - at : period - at);
      if (inDash) {
        // The piece from d to d + run along the direction, th thick towards the inside (to the right of the direction).
        const sx = ax + dx * d, sy = ay + dy * d;
        if (dx > 0) out.push({ x: sx, y: sy, w: run, h: th });
        else if (dx < 0) out.push({ x: sx - run, y: sy - th, w: run, h: th });
        else if (dy > 0) out.push({ x: sx - th, y: sy, w: th, h: run });
        else out.push({ x: sx, y: sy - run, w: th, h: run });
      }
      d += run; at = (at + run) % period;
    }
  }
  return out;
}

/** The box around the people of a conversation (their tiles, in px of the map), with the room the outline keeps from them. */
export function groupBox(tiles: readonly { x: number; y: number }[], tile: number): Box | null {
  if (!tiles.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const t of tiles) { x0 = Math.min(x0, t.x); y0 = Math.min(y0, t.y); x1 = Math.max(x1, t.x + tile); y1 = Math.max(y1, t.y + tile); }
  return { x: Math.round(x0) - 6, y: Math.round(y0) - 14, w: Math.round(x1 - x0) + 12, h: Math.round(y1 - y0) + 20 };
}
