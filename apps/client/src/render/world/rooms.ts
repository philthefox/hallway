/**
 * What a place is made of: its floor, the colour of its north wall face (the room's flag), what its
 * chairs are covered with (docs/architecture/03-rendering.md). Derived from what the layout already
 * says (kind, walls, name, teams), so no map has to be changed: a room the table does not know
 * gets one of four plain signatures by its id.
 */
import { compileFloor, type CompiledFloor, type Layout, type LayoutArea } from '@vo/shared';
import type { Key } from '../palette.ts';
import type { Fabric } from './desks.ts';

export type Material = 'planks' | 'concrete' | 'terrazzo' | 'herringbone' | 'carpet' | 'cobbles' | 'lawn';
export type WallLook = 'plain' | 'wainscot' | 'panel' | 'rail' | 'board' | 'loop' | 'screens' | 'acoustic' | 'clinker';
export interface Style {
  floor: Material;
  /** The floor's base colour and its joint. */
  base: Key; joint: Key;
  /** The north wall face and how it is dressed. */
  face: Key; wall: WallLook;
  fabric: Fabric;
  /** A room that exists as a real one: brass threshold, the house plate. */
  real?: boolean;
}

const S = (floor: Material, base: Key, joint: Key, face: Key, wall: WallLook, fabric: Fabric): Style => ({ floor, base, joint, face, wall, fabric });
const HALL = S('planks', 'fo2', 'fo1', 'n6', 'plain', 'n3');
const STREET = S('concrete', 'n7', 'n6', 'n6', 'plain', 'n3');
const LOBBY = S('terrazzo', 's3', 's1', 'n6', 'wainscot', 'n4');
const LOUNGE = S('herringbone', 'fo2', 'fo1', 'n6', 'wainscot', 'w3');
const OFFICE = S('planks', 'fo2', 'fo1', 'n6', 'plain', 'n3');
const BLUE = S('carpet', 'bay1', 'n7', 'g1', 'plain', 'g1');
const GREEN = S('carpet', 'cgreen', 'l2', 'p2', 'plain', 'p2');
const LOOP = S('carpet', 'n7', 'n8', 'n6', 'loop', 'c2');
const MEDIA = S('carpet', 'cviolet', 'n7', 'v1', 'acoustic', 'v1');
/** Rooms known by a word in their name, or in a name they had before, in this order. */
const BY_NAME: readonly (readonly [RegExp, Style])[] = [
  [/board/i, S('herringbone', 'fo2', 'fo1', 'w2', 'panel', 'g1')],
  [/librar|biblio/i, S('carpet', 'cgreen', 'l2', 'p1', 'rail', 'p2')],
  [/black|schwarz|work|werk/i, S('concrete', 'n7', 'n6', 'n2', 'board', 'n3')],
  [/blue|blau/i, BLUE],
  [/green|gr\u00fcn/i, GREEN],
  [/loop/i, LOOP],
  [/data|daten/i, S('carpet', 'n7', 'n8', 'n2', 'screens', 'n4')],
  [/media|medien/i, MEDIA],
];
const PLAIN_ROOMS = [BLUE, GREEN, LOOP, MEDIA];
const REAL: Style = { ...S('planks', 'fo2', 'fo1', 'k3', 'clinker', 'k3'), real: true };
export const OUTDOOR_NEAR = S('cobbles', 's2', 's1', 'k3', 'clinker', 'n3');
export const OUTDOOR = S('lawn', 'l2', 'l1', 'k3', 'clinker', 'n3');

/** The four team slots: carpet, its joint, and the hue of the inlay line and the chairs. No slot is teal, none is violet. */
export const SLOTS: readonly { base: Key; joint: Key; hue: Fabric; light: Key }[] = [
  { base: 'bay1', joint: 'n7', hue: 'g1', light: 'g3' }, { base: 'bay2', joint: 'n7', hue: 'r1', light: 'r3' },
  { base: 'bay4', joint: 's3', hue: 'y1', light: 'y4' }, { base: 'bay3', joint: 'l2', hue: 'p2', light: 'p4' },
];

const isBay = (a: LayoutArea): boolean => a.kind === 'open' && a.label === 'team';
const isGround = (a: LayoutArea): boolean => !!a.walled || a.kind === 'room' || a.kind === 'spawn';

export function styleOf(a: LayoutArea, layout: Layout): Style {
  if (a.kind === 'spawn') return LOBBY;
  if (a.kind === 'desk') return OFFICE;
  if (a.kind === 'room') {
    if (a.real) return REAL;
    // A renamed room keeps the look it had: the names it had before are asked as well ("Willow" was the "Boardroom").
    const names = [a.name ?? '', ...(a.formerNames ?? [])];
    for (const [word, style] of BY_NAME) if (names.some(n => word.test(n))) return style;
    return PLAIN_ROOMS[a.id % PLAIN_ROOMS.length];
  }
  if (/lounge/i.test(a.name ?? '')) return LOUNGE;
  return layout.areas.some(b => isBay(b) && b.parent === a.id) ? HALL : STREET;
}

/** A gap in a wall: tiles `from` up to `to` on the wall line `line` (a row for a horizontal wall, a column for a vertical one). */
export interface Gap { horizontal: boolean; line: number; from: number; to: number }

export interface Plan {
  floor: CompiledFloor;
  /** Per tile: the style of the ground it belongs to, null outdoors. */
  style: (Style | null)[];
  /** Per tile: the id of that ground area, 0 outdoors. */
  ground: Int32Array;
  /** Per tile: 1 within three tiles of the building. */
  near: Uint8Array;
  bays: { area: LayoutArea; slot: number }[];
  /** Named places inside a hall or a room: a light rug. */
  zones: LayoutArea[];
  gaps: Gap[];
  /** The gaps on the edge of each walled area. */
  gapsOf: Map<number, Gap[]>;
}

const plans = new WeakMap<Layout, Plan>();

/** Reads a layout once: which ground every tile is, where the bays and the doorways are. */
export function planOf(layout: Layout, compiled?: CompiledFloor): Plan {
  let plan = plans.get(layout);
  if (plan) return plan;
  const floor = compiled ?? compileFloor(layout);
  const W = layout.width, H = layout.height, n = W * H;
  const style: (Style | null)[] = new Array(n).fill(null);
  const ground = new Int32Array(n), near = new Uint8Array(n);
  // Larger areas first, so the innermost one wins.
  const grounds = layout.areas.filter(isGround).sort((p, q) => q.w * q.h - p.w * p.h);
  for (const a of grounds) {
    const s = styleOf(a, layout);
    for (let y = Math.max(0, a.y); y < Math.min(H, a.y + a.h); y++) for (let x = Math.max(0, a.x); x < Math.min(W, a.x + a.w); x++) { style[y * W + x] = s; ground[y * W + x] = a.id; }
  }
  for (const a of grounds) {
    for (let y = Math.max(0, a.y - 3); y < Math.min(H, a.y + a.h + 3); y++) for (let x = Math.max(0, a.x - 3); x < Math.min(W, a.x + a.w + 3); x++) near[y * W + x] = 1;
  }
  const bays = layout.areas.filter(isBay).map((area, i) => ({ area, slot: i % SLOTS.length }));
  const zones = layout.areas.filter(a => a.kind === 'open' && a.label === 'zone' && a.parent != null);

  // A doorway is where the edge of a walled area carries no wall: every area on that edge agreed to leave it open.
  const gaps: Gap[] = [], gapsOf = new Map<number, Gap[]>(), seen = new Map<string, Gap>();
  const run = (a: LayoutArea, horizontal: boolean, line: number, start: number, len: number): void => {
    if (line <= 0 || line >= (horizontal ? H : W)) return;
    const open = (i: number): boolean => (horizontal ? floor.wallN[line * W + i] : floor.wallW[i * W + line]) === 0;
    for (let i = start; i < start + len; i++) {
      if (!open(i)) continue;
      let to = i; while (to < start + len && open(to)) to++;
      const id = `${horizontal ? 1 : 0}.${line}.${i}`;
      let gap = seen.get(id);
      if (!gap) { gap = { horizontal, line, from: i, to }; seen.set(id, gap); gaps.push(gap); }
      gapsOf.set(a.id, [...(gapsOf.get(a.id) ?? []), gap]);
      i = to;
    }
  };
  for (const a of layout.areas) {
    if (!a.walled) continue;
    run(a, true, a.y, a.x, a.w); run(a, true, a.y + a.h, a.x, a.w);
    run(a, false, a.x, a.y, a.h); run(a, false, a.x + a.w, a.y, a.h);
  }
  plan = { floor, style, ground, near, bays, zones, gaps, gapsOf };
  plans.set(layout, plan);
  return plan;
}

/** What a chair on this tile is covered with: the team's hue in a bay, the room's accent in a room, steel grey elsewhere. */
export function chairFabric(layout: Layout, x: number, y: number): Fabric {
  const plan = planOf(layout);
  for (const b of plan.bays) if (x >= b.area.x && y >= b.area.y && x < b.area.x + b.area.w && y < b.area.y + b.area.h) return SLOTS[b.slot].hue;
  return plan.style[y * layout.width + x]?.fabric ?? 'n3';
}
