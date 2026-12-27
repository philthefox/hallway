/** Directions match the rows of an avatar sheet: down, left, right, up. */
export type Dir = 0 | 1 | 2 | 3;
export const DIR_DOWN = 0, DIR_LEFT = 1, DIR_RIGHT = 2, DIR_UP = 3;
export const DX = [0, -1, 1, 0] as const;
export const DY = [1, 0, 0, -1] as const;

import { CATALOGUE, DESK_SIDE_BLOCKS, type PlacedObject } from './catalogue.ts';

export type AreaKind = 'open' | 'room' | 'desk' | 'spawn';
export type Side = 'N' | 'S' | 'E' | 'W';

/** A gap in the wall of a walled area. `at` is the absolute x (N, S) or y (E, W) of its first tile. */
export interface Doorway { side: Side; at: number; width?: number }

export interface LayoutArea {
  id: number;
  kind: AreaKind;
  label?: 'team' | 'zone';
  x: number; y: number; w: number; h: number;
  walled?: boolean;
  name?: string;
  /**
   * Names the room had before it was renamed. An operator's file that still says one of them
   * (ROOMS_PATH) means this room, and a page dresses the room by them as it did before (its floor
   * and wall were chosen by a word in the name). The id is what everything else holds on to.
   */
  formerNames?: string[];
  /** How many the room was drawn for. Data of the floor plan only: nothing is refused by it and `/api/layout` leaves it out. */
  capacity?: number;
  /** A room that exists as a real one, too (a conference room of the building). The office treats it like any other room; a page may draw it differently. */
  real?: boolean;
  parent?: number;
  /** Display name until members exist, then a member id. Desks only. */
  owner?: string | null;
  doorways?: Doorway[];
  /** A Teams meeting zone: whoever stands in it is offered the Teams meeting that belongs to it. */
  teams?: boolean;
  /**
   * What the place is for, so that what the office shows of its own life finds a home there
   * (docs/architecture/06-aya-busy-office.md): the bell at the entrance, the event board in the kitchen. Without
   * it the page guesses from the furniture.
   */
  role?: AreaRole;
}

export type AreaRole = 'entrance' | 'kitchen' | 'games' | 'sales' | 'dev' | 'project' | 'hallway' | 'events' | 'outdoor' | 'desk';
export const AREA_ROLES: readonly AreaRole[] = ['entrance', 'kitchen', 'games', 'sales', 'dev', 'project', 'hallway', 'events', 'outdoor', 'desk'];

export interface Layout {
  /**
   * A name the floor plan once carried. Shown nowhere: the office has no name of its own, the page
   * says "Hallway". Kept optional so that an older layout file still loads.
   */
  floor?: string;
  width: number;
  height: number;
  areas: LayoutArea[];
  /** Furniture. Footprints block tiles, seats stay walkable. */
  objects?: PlacedObject[];
}

export interface CompiledFloor {
  width: number;
  height: number;
  /** 1 when a wall lies on the north edge of the tile. */
  wallN: Uint8Array;
  /** 1 when a wall lies on the west edge of the tile. */
  wallW: Uint8Array;
  blocked: Uint8Array;
  /** Id of the innermost room or walled desk on the tile, 0 for none. */
  zone: Int32Array;
  areas: LayoutArea[];
  spawnTiles: [number, number][];
  deskSeats: Map<number, [number, number]>;
  /** Seat tiles: tile index to the direction a seated person faces. */
  seats: Map<number, Dir>;
  objects: PlacedObject[];
}

export function compileFloor(layout: Layout): CompiledFloor {
  const { width, height } = layout;
  const n = width * height;
  const f: CompiledFloor = {
    width, height,
    wallN: new Uint8Array(n), wallW: new Uint8Array(n), blocked: new Uint8Array(n),
    zone: new Int32Array(n), areas: layout.areas, spawnTiles: [], deskSeats: new Map(),
    seats: new Map(), objects: layout.objects ?? [],
  };
  const idx = (x: number, y: number) => y * width + x;
  const inDoor = (a: LayoutArea, side: Side, c: number) =>
    (a.doorways ?? []).some(d => d.side === side && c >= d.at && c < d.at + (d.width ?? 2));

  for (const a of layout.areas) {
    if (!a.walled) continue;
    for (let x = a.x; x < a.x + a.w; x++) {
      if (!inDoor(a, 'N', x)) f.wallN[idx(x, a.y)] = 1;
      if (a.y + a.h < height && !inDoor(a, 'S', x)) f.wallN[idx(x, a.y + a.h)] = 1;
    }
    for (let y = a.y; y < a.y + a.h; y++) {
      if (!inDoor(a, 'W', y)) f.wallW[idx(a.x, y)] = 1;
      if (a.x + a.w < width && !inDoor(a, 'E', y)) f.wallW[idx(a.x + a.w, y)] = 1;
    }
  }
  for (const o of layout.objects ?? []) {
    const variant = CATALOGUE[o.v];
    if (!variant) continue;
    const cells: [number, number][] = variant.footprint ?? rectCells(variant.w, variant.h);
    for (const [dx, dy] of cells) if (o.x + dx < width && o.y + dy < height) f.blocked[idx(o.x + dx, o.y + dy)] = 1;
    // What stands beside a desk on the floor (a guitar, a broom, a cabinet) takes its tile of the chair's row; the chair's own tile stays free.
    for (const s of o.kit?.side ?? []) {
      const x = o.x + s.at, y = o.y + 1;
      if (DESK_SIDE_BLOCKS.has(s.k) && s.at !== 1 && x < width && y < height) f.blocked[idx(x, y)] = 1;
    }
  }
  for (const o of layout.objects ?? []) {
    for (const [dx, dy, dir] of CATALOGUE[o.v]?.seats ?? []) {
      f.blocked[idx(o.x + dx, o.y + dy)] = 0;
      f.seats.set(idx(o.x + dx, o.y + dy), dir);
    }
  }

  // Larger areas first, so the innermost one wins.
  const bySize = [...layout.areas].sort((p, q) => q.w * q.h - p.w * p.h);
  for (const a of bySize) {
    if (a.kind === 'room' || (a.kind === 'desk' && a.walled)) {
      for (let y = a.y; y < a.y + a.h; y++) for (let x = a.x; x < a.x + a.w; x++) f.zone[idx(x, y)] = a.id;
    }
    if (a.kind === 'spawn') {
      for (let y = a.y + 1; y < a.y + a.h - 1; y++) for (let x = a.x + 1; x < a.x + a.w - 1; x++) {
        if (!f.blocked[idx(x, y)]) f.spawnTiles.push([x, y]);
      }
    }
    if (a.kind === 'desk') {
      // The seat is the middle of the lowest row for an open desk, the centre for an office.
      const seat: [number, number] = a.walled
        ? [a.x + (a.w >> 1), a.y + (a.h >> 1)]
        : [a.x + (a.w >> 1), a.y + a.h - 1];
      f.deskSeats.set(a.id, seat);
    }
  }
  return f;
}

function rectCells(w: number, h: number): [number, number][] {
  const out: [number, number][] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out.push([x, y]);
  return out;
}

export function inBounds(f: CompiledFloor, x: number, y: number): boolean {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < f.width && y < f.height;
}

/** True when a wall lies on the edge that a step from (x, y) in `dir` crosses. */
export function wallOnEdge(f: CompiledFloor, x: number, y: number, dir: Dir): boolean {
  const w = f.width;
  switch (dir) {
    case DIR_UP: return f.wallN[y * w + x] === 1;
    case DIR_DOWN: return y + 1 < f.height && f.wallN[(y + 1) * w + x] === 1;
    case DIR_LEFT: return f.wallW[y * w + x] === 1;
    default: return x + 1 < w && f.wallW[y * w + x + 1] === 1;
  }
}

export function canStep(f: CompiledFloor, x: number, y: number, dir: Dir): boolean {
  if (!inBounds(f, x, y)) return false;
  const tx = x + DX[dir], ty = y + DY[dir];
  if (!inBounds(f, tx, ty)) return false;
  if (wallOnEdge(f, x, y, dir)) return false;
  return f.blocked[ty * f.width + tx] === 0;
}

export function isWalkable(f: CompiledFloor, x: number, y: number): boolean {
  return inBounds(f, x, y) && f.blocked[y * f.width + x] === 0;
}

/** Innermost area that contains the tile. */
export function areaAt(f: CompiledFloor, x: number, y: number): LayoutArea | null {
  let best: LayoutArea | null = null;
  for (const a of f.areas) {
    if (x >= a.x && y >= a.y && x < a.x + a.w && y < a.y + a.h) {
      if (!best || a.w * a.h < best.w * best.h) best = a;
    }
  }
  return best;
}

/** Breadth-first search with a node limit. Returns the steps, [] when already there, null when no path. */
export function findPath(
  f: CompiledFloor, sx: number, sy: number, tx: number, ty: number, maxNodes: number,
): Dir[] | null {
  if (!isWalkable(f, tx, ty) || !inBounds(f, sx, sy)) return null;
  if (sx === tx && sy === ty) return [];
  const w = f.width;
  const from = new Int8Array(w * f.height).fill(-1);
  const start = sy * w + sx, goal = ty * w + tx;
  const queue = new Int32Array(Math.min(maxNodes, w * f.height) + 4);
  let head = 0, tail = 0;
  queue[tail++] = start;
  from[start] = 4;
  let expanded = 0;
  while (head < tail && expanded < maxNodes) {
    const cur = queue[head++];
    expanded++;
    const cx = cur % w, cy = (cur - cx) / w;
    for (let d = 0 as Dir; d < 4; d++) {
      if (!canStep(f, cx, cy, d)) continue;
      const nx = cx + DX[d], ny = cy + DY[d], ni = ny * w + nx;
      if (from[ni] !== -1) continue;
      from[ni] = d;
      if (ni === goal) {
        const path: Dir[] = [];
        let i = goal;
        while (i !== start) {
          const dd = from[i] as Dir;
          path.push(dd);
          i = (Math.floor(i / w) - DY[dd]) * w + (i % w) - DX[dd];
        }
        return path.reverse();
      }
      if (tail < queue.length) queue[tail++] = ni;
    }
  }
  return null;
}

/** Tiles reachable from a start tile, as a bitmap. */
export function floodFill(f: CompiledFloor, sx: number, sy: number): Uint8Array {
  const w = f.width;
  const seen = new Uint8Array(w * f.height);
  const stack = [sy * w + sx];
  seen[stack[0]] = 1;
  while (stack.length) {
    const cur = stack.pop()!;
    const cx = cur % w, cy = (cur - cx) / w;
    for (let d = 0 as Dir; d < 4; d++) {
      if (!canStep(f, cx, cy, d)) continue;
      const ni = (cy + DY[d]) * w + cx + DX[d];
      if (!seen[ni]) { seen[ni] = 1; stack.push(ni); }
    }
  }
  return seen;
}

export function validateLayout(layout: Layout): string[] {
  const errors: string[] = [];
  const byId = new Map(layout.areas.map(a => [a.id, a]));
  if (byId.size !== layout.areas.length) errors.push('duplicate area ids');
  for (const a of layout.areas) {
    const tag = `area ${a.id}${a.name ? ` (${a.name})` : ''}`;
    if (a.x < 0 || a.y < 0 || a.x + a.w > layout.width || a.y + a.h > layout.height) errors.push(`${tag}: outside the grid`);
    if (a.parent != null) {
      const p = byId.get(a.parent);
      if (!p) errors.push(`${tag}: parent ${a.parent} missing`);
      else if (a.x < p.x || a.y < p.y || a.x + a.w > p.x + p.w || a.y + a.h > p.y + p.h) errors.push(`${tag}: not inside its parent`);
    }
    for (const d of a.doorways ?? []) {
      const w = d.width ?? 2;
      const lo = d.side === 'N' || d.side === 'S' ? a.x : a.y;
      const hi = d.side === 'N' || d.side === 'S' ? a.x + a.w : a.y + a.h;
      if (d.at < lo || d.at + w > hi) errors.push(`${tag}: doorway ${d.side}@${d.at} lies outside its wall`);
      if (!a.walled) errors.push(`${tag}: doorway on an area without walls`);
    }
  }
  const walled = layout.areas.filter(a => a.walled);
  for (let i = 0; i < walled.length; i++) for (let j = i + 1; j < walled.length; j++) {
    const p = walled[i], q = walled[j];
    if (p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h) errors.push(`areas ${p.id} and ${q.id}: walled areas overlap`);
  }
  for (const o of layout.objects ?? []) {
    const variant = CATALOGUE[o.v];
    if (!variant) errors.push(`object ${o.id}: unknown variant ${o.v}`);
    else if (o.x < 0 || o.y < 0 || o.x + variant.w > layout.width || o.y + variant.h > layout.height) errors.push(`object ${o.id}: outside the grid`);
  }
  if (errors.length) return errors;

  const f = compileFloor(layout);
  // A doorway must lead somewhere: the step through it has to be open.
  for (const a of walled) for (const d of a.doorways ?? []) {
    for (let k = 0; k < (d.width ?? 2); k++) {
      const [x, y, dir]: [number, number, Dir] =
        d.side === 'N' ? [d.at + k, a.y, DIR_UP] : d.side === 'S' ? [d.at + k, a.y + a.h - 1, DIR_DOWN]
        : d.side === 'W' ? [a.x, d.at + k, DIR_LEFT] : [a.x + a.w - 1, d.at + k, DIR_RIGHT];
      if (!canStep(f, x, y, dir)) errors.push(`area ${a.id}${a.name ? ` (${a.name})` : ''}: doorway ${d.side}@${d.at} is blocked on the other side`);
    }
  }
  if (!f.spawnTiles.length) { errors.push('no spawn tiles'); return errors; }
  const [sx, sy] = f.spawnTiles[0];
  const seen = floodFill(f, sx, sy);
  for (const a of layout.areas) {
    let reached = false;
    for (let y = a.y; y < a.y + a.h && !reached; y++) for (let x = a.x; x < a.x + a.w; x++) if (seen[y * f.width + x]) { reached = true; break; }
    if (!reached) errors.push(`area ${a.id}${a.name ? ` (${a.name})` : ''}: not reachable from the spawn`);
  }
  for (const [id, [x, y]] of f.deskSeats) if (!seen[y * f.width + x]) errors.push(`desk ${id}: seat not reachable`);
  return errors;
}

/** The plan drawing: # wall side of a tile, R room, d desk, t team, z zone, S spawn, . open, space outside. */
export function renderAscii(layout: Layout): string {
  const f = compileFloor(layout);
  const rows: string[] = [];
  for (let y = 0; y < f.height; y++) {
    let row = '';
    for (let x = 0; x < f.width; x++) {
      const a = areaAt(f, x, y);
      if (!a) { row += ' '; continue; }
      const walls = [0, 1, 2, 3].some(d => wallOnEdge(f, x, y, d as Dir));
      const insideWalled = layout.areas.some(q => q.walled && x >= q.x && y >= q.y && x < q.x + q.w && y < q.y + q.h);
      if (walls && insideWalled) { row += '#'; continue; }
      row += a.kind === 'room' ? 'R' : a.kind === 'desk' ? 'd' : a.kind === 'spawn' ? 'S' : a.label === 'team' ? 't' : a.label === 'zone' ? 'z' : '.';
    }
    rows.push(row.replace(/\s+$/, ''));
  }
  return rows.join('\n');
}
