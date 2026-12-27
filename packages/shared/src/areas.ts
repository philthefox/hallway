import { areaAt, inBounds, type CompiledFloor, type LayoutArea } from './grid.ts';

/**
 * The room a tile belongs to, for everything that is kept per room (its Teams meeting above all).
 * Walls decide first: inside a walled room or a walled office it is that area, the same one a
 * conversation there carries as `roomId`. On the open floor it is the nearest area around the tile
 * that the layout marks as a meeting zone (`teams`). Null for the plain open floor and for a tile
 * outside the map.
 *
 * Server and client both ask this, so they never disagree about whose meeting a person is offered.
 */
export function roomAt(f: CompiledFloor, x: number, y: number): LayoutArea | null {
  if (!inBounds(f, x, y)) return null;
  const zone = f.zone[y * f.width + x];
  if (zone) {
    const room = f.areas.find(a => a.id === zone);
    if (room) return room;
  }
  let a = areaAt(f, x, y);
  // A chain of parents that runs in a circle must not hang the page: no layout nests this deep.
  for (let i = 0; a && i < 8; i++) {
    if (a.teams) return a;
    const parent: number | undefined = a.parent;
    a = parent != null ? f.areas.find(p => p.id === parent) ?? null : null;
  }
  return null;
}
