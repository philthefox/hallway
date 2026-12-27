/**
 * The overview: the office as a plan, drawn by code at exactly the size it is shown, not the detail
 * level made small (docs/architecture/03-rendering.md). Here is what the plan is made of
 * (`planModel`), how it is painted (`paintPlan`), and what each level of detail shows (`LOD_LOOK`).
 * Nothing here touches the stage: the painter takes any canvas-like thing, so it runs in a test.
 */
import { CATALOGUE, type CompiledFloor, type Layout, type Outfit } from '@vo/shared';
import { LOD_CLOSE_PX, LOD_NEAR_PX, type Lod, type WorldThemeName } from './contract.ts';
import type { DeskLight } from '../model/world.ts';
import { BOTTOM_TONES, DAY, EVENING_FLOOR, EVENING_WALL, HAIR_TONES, MARK, PLAN_GROUND, PLAN_INK, SKIN_TONES, TOP_TONES, eveningOfPeople, inkOf, mix, table, type Key } from './palette.ts';
import { FABRICS, SLOTS, chairFabric, planOf, styleOf, type Fabric, type Material, type WallLook } from './world/index.ts';
import { canvasOf, ellipse, hash, p as px, scaled } from './world/sprite.ts';

// ---- levels of detail -----------------------------------------------------------------------------

/** A zoom this little above the fitted overview still is the overview: an office that fits at 24 px and more has one too. */
export const OVERVIEW_SLACK = 1.15;
/** The level of detail of a tile of `tilePx` CSS px, where the overview of this office in this window has tiles of `overviewPx`. */
export function lodAt(tilePx: number, overviewPx: number): Lod {
  if (tilePx < LOD_NEAR_PX || tilePx <= overviewPx * OVERVIEW_SLACK) return 'overview';
  return tilePx < LOD_CLOSE_PX ? 'near' : 'close';
}

/** What a level shows (docs/architecture/03-rendering.md). */
export interface LodLook {
  /** The authored plan, or the detailed world: never both. */
  plan: boolean; detail: boolean;
  /** Whose name tags: everyone's, or only the person's own, their conversation's and whoever is pointed at. */
  tags: 'all' | 'own';
  /** Names at the desks of people who are not there. */
  deskNames: 'always' | 'pointed';
  /** Room names: the state as a word after the name where both fit the room, else as a mark. */
  roomWord: boolean;
  /** The second line about the booking that runs. */
  bookingLine: boolean;
}
export const LOD_LOOK: Record<Lod, LodLook> = {
  overview: { plan: true, detail: false, tags: 'own', deskNames: 'pointed', roomWord: true, bookingLine: false },
  near: { plan: false, detail: true, tags: 'all', deskNames: 'pointed', roomWord: true, bookingLine: true },
  close: { plan: false, detail: true, tags: 'all', deskNames: 'always', roomWord: true, bookingLine: true },
};

// ---- what the plan is made of -----------------------------------------------------------------------

export interface PlanZone {
  id: number; x: number; y: number; w: number; h: number; floor: Key; room: boolean; flag: Key | null;
  /** A ground has walls and a floor of its own (halls, rooms, offices); a bay and a rug lie on one. Without a kind: a ground. */
  kind?: 'ground' | 'bay' | 'rug';
  material?: Material; joint?: Key;
  /** How the face of the north wall is dressed, and its colour where the zone is not a room. */
  wall?: WallLook; face?: Key;
  /** The hue of a bay's edge. */
  hue?: Key;
  /** A room that also exists on site: clinker inside, a brass threshold, an inlay in the floor. */
  real?: boolean;
}
export interface PlanWall { x: number; y: number; len: number; outer: boolean }
export interface PlanDesk {
  id: number; x: number; y: number; w: number; h: number; floor: Key;
  /** The tile of its chair, and what the chair is covered with. */
  seat?: { x: number; y: number }; fabric?: Fabric;
}
/** A piece of furniture, by the id of its drawing in the catalogue. */
export interface PlanThing { v: string; x: number; y: number; w: number; h: number; fabric: Fabric; seed: number; flat?: boolean }
/** A doorway: tiles `from` to `to` (exclusive) on a line between tiles. `room`: the room it leads into, 0 for none. */
export interface PlanDoor { horizontal: boolean; line: number; from: number; to: number; room: number; brass?: boolean }
export interface PlanModel {
  w: number; h: number;
  zones: PlanZone[];
  /** Walls on the north edge of tiles, as runs to the east; on the west edge, as runs to the south. */
  wallsH: PlanWall[]; wallsV: PlanWall[];
  desks: PlanDesk[];
  tables: { x: number; y: number; w: number; h: number }[];
  things?: PlanThing[];
  doors?: PlanDoor[];
  /** Per tile outside the building: 1 for the paving around it, 2 for the garden. Without: nothing but water. */
  land?: Uint8Array;
  /** The building itself, in tiles: what the overview is fitted to. */
  hull?: { x: number; y: number; w: number; h: number };
}

const SEATS = /^(wood-)?chair-/;

export function planModel(layout: Layout, floor: CompiledFloor): PlanModel {
  const W = floor.width, H = floor.height;
  const plan = planOf(layout, floor);
  const zones: PlanZone[] = [];
  const grounds = layout.areas.filter(a => !!a.walled || a.kind === 'room' || a.kind === 'spawn').sort((m, n) => n.w * n.h - m.w * m.h);
  for (const a of grounds) {
    const s = styleOf(a, layout), room = a.kind === 'room';
    zones.push({ id: a.id, x: a.x, y: a.y, w: a.w, h: a.h, floor: s.base, room, flag: room ? s.face : null, kind: 'ground', material: s.floor, joint: s.joint, wall: s.wall, face: s.face, real: s.real });
  }
  for (const b of plan.bays) { const slot = SLOTS[b.slot], a = b.area; zones.push({ id: a.id, x: a.x, y: a.y, w: a.w, h: a.h, floor: slot.base, room: false, flag: null, kind: 'bay', hue: slot.hue }); }
  plan.zones.forEach((a, i) => zones.push({ id: a.id, x: a.x, y: a.y, w: a.w, h: a.h, floor: i % 2 ? 'rugB' : 'rugH', room: false, flag: null, kind: 'rug', hue: i % 2 ? 'n4' : 'k4' }));

  const isIn = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < W && y < H && plan.ground[y * W + x] !== 0;
  const wallsH: PlanWall[] = [], wallsV: PlanWall[] = [];
  for (let y = 0; y < H; y++) {
    let run = -1, outer = false;
    for (let x = 0; x <= W; x++) {
      const on = x < W && floor.wallN[y * W + x] === 1, o = on && !(isIn(x, y) && isIn(x, y - 1));
      if (run >= 0 && (!on || o !== outer)) { wallsH.push({ x: run, y, len: x - run, outer }); run = -1; }
      if (on && run < 0) { run = x; outer = o; }
    }
  }
  for (let x = 0; x < W; x++) {
    let run = -1, outer = false;
    for (let y = 0; y <= H; y++) {
      const on = y < H && floor.wallW[y * W + x] === 1, o = on && !(isIn(x, y) && isIn(x - 1, y));
      if (run >= 0 && (!on || o !== outer)) { wallsV.push({ x, y: run, len: y - run, outer }); run = -1; }
      if (on && run < 0) { run = y; outer = o; }
    }
  }

  const fabricAt = (x: number, y: number): Fabric => chairFabric(layout, Math.max(0, Math.min(W - 1, x)), Math.max(0, Math.min(H - 1, y)));
  const desks: PlanDesk[] = [], taken = new Set<number>();
  for (const a of layout.areas) {
    if (a.kind !== 'desk') continue;
    const within = (o: { x: number; y: number }): boolean => o.x >= a.x && o.x < a.x + a.w && o.y >= a.y && o.y < a.y + a.h;
    const top = floor.objects.find(o => CATALOGUE[o.v]?.category === 'Desks' && o.v !== 'partition' && within(o));
    const v = top ? CATALOGUE[top.v] : null;
    const under = plan.style[Math.min(H - 1, a.y) * W + Math.min(W - 1, a.x)]?.base ?? 'fo2';
    if (!top || !v) { desks.push({ id: a.id, x: a.x, y: a.y, w: a.w, h: 1, floor: under }); continue; }
    const chair = floor.objects.find(o => SEATS.test(o.v) && within(o));
    taken.add(top.id); if (chair) taken.add(chair.id);
    desks.push({ id: a.id, x: top.x, y: top.y, w: v.w, h: v.h, floor: under, seat: chair ? { x: chair.x, y: chair.y } : undefined, fabric: fabricAt(chair?.x ?? top.x, chair?.y ?? top.y) });
  }
  const tables = floor.objects.filter(o => CATALOGUE[o.v]?.category === 'Tables').map(o => ({ x: o.x, y: o.y, w: CATALOGUE[o.v].w, h: CATALOGUE[o.v].h }));
  const things: PlanThing[] = [];
  for (const o of floor.objects) {
    const v = CATALOGUE[o.v];
    if (!v || taken.has(o.id) || v.category === 'Tables') continue;
    things.push({ v: o.v, x: o.x, y: o.y, w: v.w, h: v.h, fabric: fabricAt(o.x, o.y), seed: o.id, flat: v.flat });
  }
  // What lies on the floor first, then from the back to the front.
  things.sort((m, n) => (m.flat ? 0 : 1) - (n.flat ? 0 : 1) || (m.y + m.h) - (n.y + n.h) || m.x - n.x);

  const roomOf = new Map<object, { id: number; real: boolean }>();
  for (const a of layout.areas) if (a.kind === 'room') for (const g of plan.gapsOf.get(a.id) ?? []) if (!roomOf.has(g)) roomOf.set(g, { id: a.id, real: a.real === true });
  const doors: PlanDoor[] = plan.gaps.map(g => ({ horizontal: g.horizontal, line: g.line, from: g.from, to: g.to, room: roomOf.get(g)?.id ?? 0, brass: roomOf.get(g)?.real }));

  const land = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) land[i] = plan.ground[i] !== 0 ? 0 : plan.near[i] ? 1 : 2;
  let x0 = W, y0 = H, x1 = 0, y1 = 0;
  for (const a of grounds) { x0 = Math.min(x0, a.x); y0 = Math.min(y0, a.y); x1 = Math.max(x1, a.x + a.w); y1 = Math.max(y1, a.y + a.h); }
  const hull = x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : { x: 0, y: 0, w: W, h: H };
  return { w: W, h: H, zones, wallsH, wallsV, desks, tables, things, doors, land, hull };
}

// ---- painting it ------------------------------------------------------------------------------------

/** What of a 2D canvas the painter uses. */
export interface PlanCanvas {
  fillStyle: string | CanvasGradient | CanvasPattern; globalAlpha: number; fillRect(x: number, y: number, w: number, h: number): void; clearRect(x: number, y: number, w: number, h: number): void;
}
export type PickerLook = 'free' | 'taken';
/** What the small lamp beside a room's door says. */
export type DoorLook = 'free' | 'soon' | 'busy' | 'locked';
/** How far the plan reaches beyond the map on each side, in tiles. */
export interface PlanPad { x: number; y: number }
export interface PlanState {
  /** The light of each desk, by the id of its area. A desk that is not named is quiet. */
  lights: ReadonlyMap<number, DeskLight>;
  /** The building before its lights are on: 0 for none, up to 1. Lit desks stand out of it. */
  veil: number;
  /** The plan as room picker: what each room that can be booked is at the chosen time. Null: no picker. */
  picker: ReadonlyMap<number, PickerLook> | null;
  /** The state of each room, for the lamp at its door. A room that is not named is free. */
  doors?: ReadonlyMap<number, DoorLook>;
  /** Water around the map, so the plan fills the window. Without: one tile. */
  pad?: PlanPad;
  /** The desks whose owner left for the day ("Feierabend", docs/architecture/08-presence-end-of-day.md): a sticky note on their screen. */
  notes?: ReadonlySet<number>;
}
/** How far the plan reaches beyond the map where nothing else is asked for: room for the outer walls. */
export const PLAN_PAD = 1;
export const planSize = (m: PlanModel, T: number, pad: PlanPad = { x: PLAN_PAD, y: PLAN_PAD }): { w: number; h: number } => ({ w: (m.w + 2 * pad.x) * T, h: (m.h + 2 * pad.y) * T });

/**
 * The water around the office: calmer and darker than the canal of the detail level, so it stays
 * behind the chrome. Near black in the Evening, black in the plan theme.
 */
export function planGround(theme: WorldThemeName): string {
  if (theme === 'plan') return PLAN_GROUND;
  if (theme === 'evening') return mix(DAY.n0, PLAN_GROUND, 0.3);
  return mix(mix(DAY.g2, DAY.g1, 0.6), DAY.n3, 0.35);
}

/** How high the face of a north wall is drawn, in device px: 7 units of 24 (10 on the outer wall), and never so low that its colour is lost. */
export const planFace = (T: number, outer: boolean): number => Math.max((outer ? 10 : 7) * T / 24, outer ? 7 : 5.5);

const PLAN_LINE_QUIET = '#8a8a8a', PLAN_LINE_DESK = '#9a9a9a', PLAN_FILL_LIT = '#1c1c1c', PLAN_FILL_QUIET = '#161616';

/**
 * Paints the plan. `T` is the tile in device px (a whole number), `u` the device px of one CSS px
 * (whole, at least 1). The drawing is authored on a grid of 24 units a tile and is a model of the
 * building, not a diagram: floors by material in quiet tones, the north wall of every room in its
 * colour, furniture as small shapes. The desks of the people who are here are the lightest, warmest
 * things on it; they are painted last.
 */
export function paintPlan(c: PlanCanvas, m: PlanModel, T: number, u: number, theme: WorldThemeName, s: PlanState): void {
  const plan = theme === 'plan', eve = theme === 'evening';
  const P = table(plan ? 'day' : theme), Q = table(plan ? 'day' : theme, true), D = DAY;
  const pad = s.pad ?? { x: PLAN_PAD, y: PLAN_PAD }, ox = pad.x * T, oy = pad.y * T, size = planSize(m, T, pad);
  const U = T / 24, fine = U >= 0.7, mid = U >= 0.45;
  const put = (a: number, b: number, w: number, h: number, col: string, alpha = 1): void => {
    if (w <= 0 || h <= 0) return;
    if (alpha !== 1) c.globalAlpha = alpha;
    c.fillStyle = col; c.fillRect(a, b, w, h);
    if (alpha !== 1) c.globalAlpha = 1;
  };
  const X = (t: number): number => Math.round(ox + t * T), Y = (t: number): number => Math.round(oy + t * T);
  /** A box in tiles. */
  const R = (x: number, y: number, w: number, h: number, col: string, alpha = 1): void => { const a = X(x), b = Y(y); put(a, b, X(x + w) - a, Y(y + h) - b, col, alpha); };
  /** A box in units, from the corner of a tile; never thinner than one px. */
  const B = (tx: number, ty: number, ux: number, uy: number, uw: number, uh: number, col: string, alpha = 1): void => {
    const a = Math.round(ox + tx * T + ux * U), b = Math.round(oy + ty * T + uy * U);
    put(a, b, Math.max(1, Math.round(ox + tx * T + (ux + uw) * U) - a), Math.max(1, Math.round(oy + ty * T + (uy + uh) * U) - b), col, alpha);
  };
  /** A box in units with an edge all round that is never lost: at least one px on every side. */
  const boxed = (tx: number, ty: number, ux: number, uy: number, uw: number, uh: number, edge: string, fill: string): void => {
    const a = Math.round(ox + tx * T + ux * U), b = Math.round(oy + ty * T + uy * U), e = Math.max(1, Math.round(U));
    const w = Math.max(3 * e, Math.round(ox + tx * T + (ux + uw) * U) - a), h = Math.max(3 * e, Math.round(oy + ty * T + (uy + uh) * U) - b);
    put(a, b, w, h, edge); put(a + e, b + e, w - 2 * e, h - 2 * e, fill);
  };
  /** A frame of fixed thickness, in px from the corner of the plan. */
  const frame = (x: number, y: number, w: number, h: number, t: number, col: string): void => { put(ox + x, oy + y, w, t, col); put(ox + x, oy + y + h - t, w, t, col); put(ox + x, oy + y, t, h, col); put(ox + x + w - t, oy + y, t, h, col); };
  // The Evening of floors and of walls is authored: floors clearly darker, walls well above them.
  const F = eve ? EVENING_FLOOR : P, WL = eve ? EVENING_WALL : P;
  const tone = (k: Key): string => (eve ? F[k] : mix(P[k], P.n5, 0.1));
  const shade = eve ? 0.3 : 0.16, ink = eve ? D.n0 : D.n1;

  // Which ground every tile belongs to: the index of its zone and one, 0 outside the building.
  const gid = new Int32Array(m.w * m.h);
  m.zones.forEach((z, i) => { if ((z.kind ?? 'ground') !== 'ground') return; for (let y = Math.max(0, z.y); y < Math.min(m.h, z.y + z.h); y++) gid.fill(i + 1, y * m.w + Math.max(0, z.x), y * m.w + Math.min(m.w, z.x + z.w)); });
  const at = (x: number, y: number): number => (x >= 0 && y >= 0 && x < m.w && y < m.h ? gid[y * m.w + x] : 0);
  const zoneAt = (x: number, y: number): PlanZone | null => { const i = at(x, y); return i ? m.zones[i - 1] : null; };
  const landAt = (x: number, y: number): number => (m.land && x >= 0 && y >= 0 && x < m.w && y < m.h ? m.land[y * m.w + x] : 0);
  const grounds = m.zones.filter(z => (z.kind ?? 'ground') === 'ground');
  const lightOf = (d: PlanDesk): DeskLight => s.lights.get(d.id) ?? 'quiet';
  const isOn = (d: PlanDesk): boolean => { const l = lightOf(d); return l === 'lit' || l === 'standby'; };

  const hatch = (z: PlanZone, col: string): void => {
    const x = z.x * T, y = z.y * T, w = z.w * T, h = z.h * T;
    for (let k = -h; k < w; k += 8 * u) for (let j = 0; j < h; j += u) { const dx = k + j; if (dx >= 0 && dx + u <= w) put(ox + x + dx, oy + y + h - j - u, u, u, col); }
  };
  /** The veil of the unlit building: over its floor only, row by row, so what is around it stays as it is. */
  const veil = (col: string, alpha: number): void => {
    for (let y = 0; y < m.h; y++) for (let x = 0, run = -1; x <= m.w; x++) {
      const on = x < m.w && gid[y * m.w + x] !== 0;
      if (on && run < 0) run = x;
      if (!on && run >= 0) { R(run, y, x - run, 1, col, alpha); run = -1; }
    }
  };

  c.clearRect(0, 0, size.w, size.h);
  put(0, 0, size.w, size.h, planGround(theme));

  // ---- the plan theme: lines only ----
  if (plan) {
    for (const t of m.tables) { const x = t.x * T + 2 * u, y = t.y * T + 2 * u; frame(x, y, t.w * T - 4 * u, t.h * T - 4 * u, u, PLAN_LINE_QUIET); }
    const desk = (d: PlanDesk): void => {
      const on = isOn(d), here = lightOf(d) === 'lit', t = on ? 2 * u : u, line = on ? PLAN_INK : PLAN_LINE_DESK;
      const a = d.x * T + u, b = d.y * T + Math.round(4 * U), w = d.w * T - 2 * u, h = Math.max(4 * u, T - Math.round(4 * U));
      put(ox + a, oy + b, w, h, line); put(ox + a + t, oy + b + t, w - 2 * t, h - 2 * t, on ? PLAN_FILL_LIT : PLAN_FILL_QUIET);
      if (d.seat) {
        const cw = Math.max(3 * u, Math.round(8 * U)), ch = Math.max(2 * u, Math.round(6 * U)), cx = Math.round((d.seat.x + 0.5) * T - cw / 2), cy = d.seat.y * T + (on ? Math.round(4 * U) : 0);
        put(ox + cx, oy + cy, cw, ch, line); if (!on) put(ox + cx + u, oy + cy, cw - 2 * u, ch - u, PLAN_GROUND);
      }
      if (on) {
        const sw = Math.max(6 * u, Math.round(26 * U)), sh = Math.max(3 * u, Math.round(9 * U)), sx = Math.round((d.x + d.w / 2) * T - sw / 2), sy = b + ((h - sh) >> 1);
        put(ox + sx, oy + sy, sw, sh, PLAN_INK);
        if (!here) { put(ox + sx + u, oy + sy + u, sw - 2 * u, sh - 2 * u, PLAN_FILL_LIT); put(ox + sx + (sw >> 1) - u, oy + sy + (sh >> 1) - u, 2 * u, 2 * u, PLAN_INK); }
      }
      // The sticky note of "Feierabend": a small filled square on the quiet desk, in line only.
      if (!on && s.notes?.has(d.id)) { const n = Math.max(3 * u, Math.round(7 * U)); put(ox + Math.round((d.x + d.w / 2) * T) + 2 * u, oy + b + ((h - n) >> 1), n, n, PLAN_LINE_DESK); }
    };
    for (const d of m.desks) if (!isOn(d)) desk(d);
    if (s.picker) for (const z of grounds) {
      const look = z.room ? s.picker.get(z.id) : undefined;
      if (look === 'free') frame(z.x * T + 2 * u, z.y * T + 2 * u, z.w * T - 4 * u, z.h * T - 4 * u, 2 * u, PLAN_INK);
      if (look === 'taken') hatch(z, PLAN_LINE_QUIET);
    }
    for (const wl of m.wallsH) put(ox + wl.x * T - u, oy + wl.y * T - u, wl.len * T + 2 * u, 2 * u, PLAN_INK);
    for (const wl of m.wallsV) put(ox + wl.x * T - u, oy + wl.y * T - u, 2 * u, wl.len * T + 2 * u, PLAN_INK);
    if (s.veil > 0) veil(PLAN_GROUND, Math.min(1, s.veil) * 0.6);
    for (const d of m.desks) if (isOn(d)) desk(d);
    return;
  }

  // ---- water, the paving around the building, the garden ----
  {
    const base = planGround(theme), light = mix(base, eve ? '#5b7196' : D.n8, eve ? 0.16 : 0.13), dark = mix(base, D.n0, eve ? 0.3 : 0.12);
    for (let ty = -pad.y; ty < m.h + pad.y; ty++) for (let tx = -pad.x; tx < m.w + pad.x; tx++) {
      if (landAt(tx, ty) || at(tx, ty)) continue;
      const h = hash(tx + 600, ty + 600), k = h % 4;
      if (k === 0) B(tx, ty, (h >>> 3) % 14, (h >>> 7) % 20, 5 + (h >>> 11) % 6, 1, light);
      else if (k === 1) B(tx, ty, (h >>> 4) % 16, (h >>> 8) % 20, 4 + (h >>> 12) % 4, 1, dark);
    }
  }
  if (m.land) {
    const quay = eve ? F.s2 : mix(P.s2, P.n5, 0.18), joint = mix(quay, eve ? F.s1 : P.s1, 0.3), lawn = eve ? F.l2 : mix(P.l2, P.n5, 0.2), tuft = eve ? F.l1 : mix(P.l1, P.n5, 0.2);
    const edge = eve ? F.s1 : P.s1, foot = eve ? mix(F.s1, D.n0, 0.4) : P.n4;
    // The shadow the land throws on the water, then the land, row by row.
    for (let y = 0; y < m.h; y++) for (let x = 0, run = -1; x <= m.w; x++) {
      const on = x < m.w && landAt(x, y) !== 0 && !landAt(x, y + 1) && !at(x, y + 1);
      if (on && run < 0) run = x;
      if (!on && run >= 0) { B(run, y + 1, 6, 4, (x - run) * 24, 6, D.n0, eve ? 0.35 : 0.2); run = -1; }
    }
    for (let y = 0; y < m.h; y++) for (let x = 0, run = -1, kind = 0; x <= m.w; x++) {
      const k = x < m.w ? landAt(x, y) : 0;
      if (run >= 0 && k !== kind) { R(run, y, x - run, 1, kind === 1 ? quay : lawn); run = -1; }
      if (k && run < 0) { run = x; kind = k; }
    }
    for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) {
      const k = landAt(x, y);
      if (!k) continue;
      if (k === 1 && mid) { B(x, y, ((y % 2) * 12 + 11) % 24, 0, 1, 24, joint); B(x, y, 0, 23, 24, 1, joint); }
      if (k === 2 && mid) { const h = hash(x + 31, y + 17); if (h % 3 === 0) B(x, y, (h >>> 3) % 20, (h >>> 8) % 20, 2, 1, tuft); if (h % 5 === 0) B(x, y, (h >>> 5) % 18, (h >>> 11) % 22, 3, 1, tuft); }
      // The edge of the land towards the water in the south: a quay wall.
      if (!landAt(x, y + 1) && !at(x, y + 1)) { B(x, y + 1, 0, 0, 24, 3, edge); B(x, y + 1, 0, 3, 24, 1, foot); }
      if (k === 1 && !landAt(x, y - 1) && !at(x, y - 1)) B(x, y, 0, 0, 24, 1, edge);
    }
  }

  // ---- floors by material, in quiet tones ----
  const floorCol = new Map<number, string>();
  for (const z of grounds) {
    const base = tone(z.floor), W = z.w * 24;
    floorCol.set(z.id, base);
    R(z.x, z.y, z.w, z.h, base);
    if (!mid) continue;
    const j = z.joint ? mix(base, tone(z.joint), fine ? 0.8 : 0.45) : base;
    if (z.material === 'planks') {
      const l = mix(base, tone('fo3'), 0.5), rows = fine ? 4 : 2, step = 24 / rows;
      for (let ty = z.y; ty < z.y + z.h; ty++) {
        for (let tx = z.x; tx < z.x + z.w; tx++) { const h = hash(tx, ty); if (h % 5 === 0) B(tx, ty, 0, ((h >>> 6) % rows) * step, 24, step, l); }
        for (let k = 0; k < rows; k++) B(z.x, ty, 0, k * step + step - 1, W, 1, j);
        for (let tx = z.x; tx < z.x + z.w; tx++) { const h = hash(tx, ty); B(tx, ty, h % 22, ((h >>> 4) % rows) * step, 1, step - 1, j); }
      }
    } else if (z.material === 'concrete') {
      for (let tx = z.x + (z.x % 2 ? 1 : 2); tx < z.x + z.w; tx += 2) B(tx, z.y, 0, 0, 1, z.h * 24, j);
      for (let ty = z.y + (z.y % 2 ? 1 : 2); ty < z.y + z.h; ty += 2) B(z.x, ty, 0, 0, W, 1, j);
    } else if (z.material === 'terrazzo') {
      const chips: Key[] = ['s1', 'k5', 'g3', 's1'];
      for (let ty = z.y; ty < z.y + z.h; ty++) for (let tx = z.x; tx < z.x + z.w; tx++) for (let i = 0; i < (fine ? 4 : 2); i++) {
        const h = hash(tx * 4 + i, ty * 4 + i); B(tx, ty, h % 22, (h >>> 5) % 22, 1 + (i & 1), 1, mix(base, tone(chips[i]), 0.7));
      }
    } else if (z.material === 'herringbone') {
      const l = mix(base, tone('fo3'), 0.8);
      for (let ty = 0; ty < z.h * 2; ty++) for (let tx = 0; tx < z.w * 2; tx++) {
        const v = (tx + ty) % 2, h = hash(tx + z.x * 2, ty + z.y * 2);
        if (h % 4 === 0) B(z.x, z.y, tx * 12, ty * 12, 12, 12, l);
        if (v) { if (fine) B(z.x, z.y, tx * 12 + 5, ty * 12, 1, 12, j); B(z.x, z.y, tx * 12 + 11, ty * 12, 1, 12, j); }
        else { if (fine) B(z.x, z.y, tx * 12, ty * 12 + 5, 12, 1, j); B(z.x, z.y, tx * 12, ty * 12 + 11, 12, 1, j); }
      }
    } else if (z.material === 'carpet' && fine) {
      for (let ty = z.y; ty < z.y + z.h; ty++) for (let tx = z.x; tx < z.x + z.w; tx++) { const h = hash(tx + 7, ty + 3); if (h % 2) B(tx, ty, h % 22, (h >>> 6) % 22, 2, 1, j); }
    }
    // The room that exists on site: a brass line let into its floor.
    if (z.real) { const b = mix(base, WL.y2, eve ? 0.55 : 0.6); B(z.x, z.y, 6, 16, W - 12, 1, b); B(z.x, z.y, 6, z.h * 24 - 8, W - 12, 1, b); B(z.x, z.y, 6, 16, 1, z.h * 24 - 23, b); B(z.x, z.y, W - 7, 16, 1, z.h * 24 - 23, b); }
  }
  // Team bays and named places: rugs with an edge.
  for (const z of m.zones) {
    if (z.kind !== 'bay' && z.kind !== 'rug') continue;
    const base = tone(z.floor), W = z.w * 24, H = z.h * 24, inset = z.kind === 'bay' ? 0 : 4;
    const edge = mix(z.hue ? (eve ? WL[z.hue] : P[z.hue]) : base, base, z.kind === 'bay' ? 0.45 : 0.6);
    floorCol.set(z.id, base);
    B(z.x, z.y, inset, inset, W - 2 * inset, H - 2 * inset, base);
    const e = inset + 3, t = Math.max(1, Math.round(2 * U)) / U;
    B(z.x, z.y, e, e, W - 2 * e, t, edge); B(z.x, z.y, e, H - e - t, W - 2 * e, t, edge); B(z.x, z.y, e, e, t, H - 2 * e, edge); B(z.x, z.y, W - e - t, e, t, H - 2 * e, edge);
  }
  /** A round shape, stepped. Centre and radius in tiles. */
  const disc = (cx: number, cy: number, r: number, col: string, alpha = 1): void => {
    const st = Math.max(1, Math.round(2 * U)), y0 = Y(cy - r), y1 = Y(cy + r), mx = X(cx);
    for (let y = y0; y < y1; y += st) { const dy = (y + st / 2 - (oy + cy * T)) / T, hw = Math.round(Math.sqrt(Math.max(0, r * r - dy * dy)) * T / st) * st; if (hw > 0) put(mx - hw, y, hw * 2, Math.min(st, y1 - y), col, alpha); }
  };
  // Under the tables of the rooms: a rug in a breath of the room's colour.
  for (const t of m.tables) {
    const z = zoneAt(t.x, t.y);
    if (!z || !z.room || t.w < 2) continue;
    const base = floorCol.get(z.id) ?? tone(z.floor), hue = z.flag ? WL[z.flag] : P.n4, fill = mix(base, hue, eve ? 0.16 : 0.1), edge = mix(base, hue, eve ? 0.4 : 0.3);
    if (t.w === t.h) { const cx = t.x + t.w / 2, cy = t.y + t.h / 2, r = Math.min(t.w / 2 + 1.45, z.w / 2 - 0.3, z.h / 2 - 0.5); disc(cx, cy, r, edge); disc(cx, cy, r - 2.5 / 24, fill); disc(cx, cy, r - 0.5, edge); disc(cx, cy, r - 0.5 - 2.5 / 24, fill); }
    else {
      const x0 = Math.max(z.x + 0.4, t.x - 1.5), y0 = Math.max(z.y + 0.7, t.y - 1.5), x1 = Math.min(z.x + z.w - 0.4, t.x + t.w + 1.5), y1 = Math.min(z.y + z.h - 0.4, t.y + t.h + 1.5);
      R(x0, y0, x1 - x0, y1 - y0, edge); B(x0, y0, 2, 2, (x1 - x0) * 24 - 4, (y1 - y0) * 24 - 4, fill);
      if (fine) { B(x0, y0, 5, 5, (x1 - x0) * 24 - 10, 1, edge); B(x0, y0, 5, (y1 - y0) * 24 - 6, (x1 - x0) * 24 - 10, 1, edge); B(x0, y0, 5, 5, 1, (y1 - y0) * 24 - 10, edge); B(x0, y0, (x1 - x0) * 24 - 6, 5, 1, (y1 - y0) * 24 - 10, edge); }
    }
  }

  // ---- daylight under the north windows; warm pools around the desks of the people who are here ----
  const windowed = (x: number, y: number): boolean => { const b = zoneAt(x, y); return !!b && !at(x, y - 1) && !b.room && x % 2 === 0; };
  if (!eve && s.veil <= 0) {
    const sun = mix(D.y5, D.n8, 0.5);
    for (const wl of m.wallsH) for (let x = wl.x; x < wl.x + wl.len; x++) if (windowed(x, wl.y)) { B(x, wl.y, 3, 9, 19, 8, sun, 0.3); B(x, wl.y, 6, 17, 19, 8, sun, 0.3); B(x, wl.y, 9, 25, 19, 8, sun, 0.3); B(x, wl.y, 12, 33, 19, 6, sun, 0.3); }
  }
  const pool = (x: number, y: number, w: number, h: number, ex: number, ey: number, alpha: number, col: string): void => {
    const k = 0.22;
    R(x - ex, y - ey + k, w + 2 * ex, h + 2 * ey - 2 * k, col, alpha); R(x - ex + k, y - ey, w + 2 * ex - 2 * k, k, col, alpha); R(x - ex + k, y + h + ey - k, w + 2 * ex - 2 * k, k, col, alpha);
  };
  const POOL: readonly (readonly [number, number])[] = [[1.05, 0.85], [0.62, 0.5], [0.22, 0.18]];
  const pools = (): void => {
    const warm = eve ? D.y4 : D.y5, alpha = eve ? [0.11, 0.14, 0.2] : [0.34, 0.42, 0.5];
    POOL.forEach(([ex, ey], i) => { for (const d of m.desks) { const l = lightOf(d); if (l === 'lit' || (l === 'standby' && i > 0)) pool(d.x, d.y + 0.1, d.w, 1.9, ex, ey, alpha[i], warm); } });
  };
  if (s.veil <= 0) {
    pools();
    if (eve) for (const o of m.things ?? []) if (o.v === 'lamp-floor' || o.v === 'street-lamp') { pool(o.x, o.y, 1, 1, 1.2, 1.2, 0.08, D.y4); pool(o.x, o.y, 1, 1, 0.6, 0.6, 0.1, D.y4); }
  }

  // ---- walls across: the cap, then the face in the room's colour (the room's flag) ----
  const face = (z: PlanZone, x: number, y: number, fh: number, outer: boolean): void => {
    const f = (ux: number, uy: number, uw: number, uh: number, col: string): void => B(x, y, ux, uy, uw, uh, col);
    const look: WallLook = outer || z.real ? 'clinker' : z.wall ?? 'plain', key: Key = z.flag ?? z.face ?? 'n6';
    if (look === 'clinker') {
      f(0, 0, 24, fh, WL.k3);
      if (fine) { for (let j = 2; j < fh; j += 3) f(0, j, 24, 1, WL.k2); const h = hash(x, y); f(h % 18, ((h >>> 5) % 2) * 3, 5, 2, WL.k4); f((h >>> 8) % 18, 3, 4, 2, WL.k2); }
      else if (mid) { const h = hash(x, y); f(h % 16, (h >>> 5) % Math.max(1, fh - 2), 7, 2, h % 2 ? WL.k4 : WL.k2); }
      if (outer && windowed(x, y)) { f(2, 1, 20, fh - 2, P.n3); for (let i = 0; i < 3; i++) f(3 + i * 6.4, 2, 5.4, fh - 4, P.glass); if (!eve && fine) f(4, 2, 2, 2, P.g4); }
      return;
    }
    f(0, 0, 24, fh, WL[key]);
    if (look === 'wainscot') f(0, fh - 3, 24, 3, WL.w3);
    else if (look === 'panel') { f(0, 0, 24, 1, WL.w3); f(11, 0, 1, fh, WL.w1); f(23, 0, 1, fh, WL.w1); }
    else if (look === 'rail') f(0, 2, 24, 1, WL.p2);
    else if (look === 'board') { f(0, 0, 24, 1, P.n3); if (x % 3 === 1) { f(-9, 1, 42, fh - 2, eve ? P.n5 : P.n7); } }
    else if (look === 'loop') f(0, 3, 24, 2, WL.c2);
    else if (look === 'screens') { if (x % 2 === 0) { f(5, 1, 14, fh - 2, P.n1); f(6, 2, 12, fh - 4, eve ? D.g2 : P.g2); } }
    else if (look === 'acoustic') { f(0, 0, 24, fh, mix(WL.v1, D.n0, 0.4)); f(1, 1, 10, fh - 2, WL.v1); f(13, 1, 10, fh - 2, WL.v1); f(1, 1, 10, 1, P.v2); f(13, 1, 10, 1, P.v2); }
    else f(0, 0, 24, 1, mix(WL[key], WL.n8, 0.3));
  };
  for (const wl of m.wallsH) for (let x = wl.x; x < wl.x + wl.len; x++) {
    const y = wl.y, a = zoneAt(x, y - 1), b = zoneAt(x, y);
    if (!b) { B(x, y, 0, -3, 24, 6, WL.k4); B(x, y, 0, -3, 24, 1, WL.k5); B(x, y, 0, 3, 24, 1, WL.k1); continue; }
    const outer = !a, fh = planFace(T, outer) / U;
    B(x, y, 0, -4, 24, 4, outer ? WL.k4 : WL.n8); B(x, y, 0, outer ? -4 : -1, 24, 1, outer ? WL.k5 : WL.n6);
    if (a === b) continue;
    face(b, x, y, fh, outer);
    B(x, y, 0, fh, 24, 1, mix(D.n1, floorCol.get(b.id) ?? D.n0, 0.35)); B(x, y, 0, fh + 1, 24, 2, D.n0, shade * 0.7);
  }
  // Doorways: a threshold of wood, of brass at the room that exists on site; beside it the lamp of the room.
  const DOOR: Record<DoorLook, string> = { free: D.p4, soon: D.y3, busy: D.v3, locked: D.c2 };
  for (const d of m.doors ?? []) {
    const outer = d.horizontal ? !at(d.from, d.line - 1) || !at(d.from, d.line) : !at(d.line - 1, d.from) || !at(d.line, d.from);
    const sill = d.brass ? WL.y2 : outer ? P.s1 : P.w3, lip = d.brass ? D.y4 : outer ? P.s3 : P.w5, len = (d.to - d.from) * 24;
    if (d.horizontal) {
      B(d.from, d.line, 0, -3, len, 5, sill); B(d.from, d.line, 0, -3, len, 1, lip); if (d.brass && fine) B(d.from, d.line, 0, 0, len, 1, D.y4);
      B(d.from, d.line, 0, -4, 2, 7, P.n3); B(d.to, d.line, -2, -4, 2, 7, P.n3);
      if (d.room) {
        const look = s.doors?.get(d.room) ?? 'free', a = X(d.to) + 2 * u, b = Y(d.line) + u, k = mid ? 2 : 1;
        put(a, b, (k + 2) * u, (k + 2) * u, ink); put(a + u, b + u, k * u, k * u, DOOR[look]);
      }
    } else {
      B(d.line, d.from, -2, 0, 4, len, sill); B(d.line, d.from, -2, 0, 1, len, lip); B(d.line, d.from, -2, -4, 4, 4, P.n3); B(d.line, d.to, -2, -2, 4, 2, P.n3);
      if (d.room) {
        const look = s.doors?.get(d.room) ?? 'free', a = X(d.line) + 2 * u, b = Y(d.to) + 2 * u, k = mid ? 2 : 1;
        put(a, b, (k + 2) * u, (k + 2) * u, ink); put(a + u, b + u, k * u, k * u, DOOR[look]);
      }
    }
  }

  // ---- furniture: small authored shapes ----
  const fab = (f: Fabric, quiet = false): [string, string, string] => { const t = quiet ? Q : P, k = FABRICS[f]; return [t[k[0]], t[k[1]], t[k[2]]]; };
  const chair = (x: number, y: number, dir: string, f: Fabric, quiet: boolean, dy = 0): void => {
    const [dk, col, lt] = fab(f, quiet), g = (ux: number, uy: number, uw: number, uh: number, cc: string, al = 1): void => B(x, y, ux, uy + dy, uw, uh, cc, al);
    g(7, 9, 13, 12, D.n0, quiet ? shade * 0.6 : shade); g(6, 6, 12, 12, dk); g(7, 7, 10, 10, col); if (fine) g(7, 7, 10, 1, lt);
    if (dir === 'down') { g(5, 3, 14, 4, dk); g(6, 4, 12, 2, col); } else if (dir === 'up') { g(5, 17, 14, 4, dk); g(6, 18, 12, 2, col); } else if (dir === 'right') { g(3, 5, 4, 14, dk); g(4, 6, 2, 12, col); } else { g(17, 5, 4, 14, dk); g(18, 6, 2, 12, col); }
  };
  const tableTop = (t: { x: number; y: number; w: number; h: number }): void => {
    const W = t.w * 24, H = t.h * 24, f = (ux: number, uy: number, uw: number, uh: number, col: string, al = 1): void => B(t.x, t.y, ux, uy, uw, uh, col, al);
    if (t.w === 1 && t.h === 1) { f(7, 8, 14, 12, D.n0, shade); f(5, 5, 14, 12, P.n4); f(6, 6, 12, 10, P.n8); f(9, 9, 3, 3, P.n5); return; }
    f(4, 5, W - 4, H - 4, D.n0, shade); f(1, 2, W - 2, H - 5, P.w1); f(2, 3, W - 4, H - 10, P.w4); f(2, H - 7, W - 4, 3, P.w3);
    if (fine) { f(2, 3, W - 4, 1, P.w5); f(5, 6, W - 10, 1, P.w5); }
    if (t.w >= 2 && t.h >= 2) { f(W / 2 - 3, H / 2 - 4, 6, 4, P.n2); if (fine) f(W / 2 - 1, H / 2 - 3, 2, 2, D.v3); }
    if (t.w >= 4) { f(W / 2 + 12, H / 2 - 6, 7, 5, P.n7); f(W / 2 - 20, H / 2 - 5, 4, 4, P.g3); }
  };
  const greens = (x: number, y: number, kind: 'plant' | 'bush' | 'fig' | 'snake' | 'flowers' | 'fir', seed: number): void => {
    const f = (ux: number, uy: number, uw: number, uh: number, col: string, al = 1): void => B(x, y, ux, uy, uw, uh, col, al);
    f(9, 17, 10, 5, D.n0, shade);
    if (kind === 'snake') { f(6, 13, 12, 8, P.k2); f(7, 14, 10, 6, P.k3); [5, 9, 13, 16].forEach((i, n) => { f(i, 3 + (n % 2) * 3, 3, 11 - (n % 2) * 3, n % 2 ? P.p2 : P.p3); }); return; }
    if (kind === 'fir') { f(10, 17, 4, 4, P.w2); f(4, 12, 16, 6, P.p1); f(6, 7, 12, 6, P.p1); f(9, 2, 6, 6, P.p1); f(7, 8, 8, 3, P.p2); f(6, 13, 3, 2, D.y4); f(14, 9, 2, 2, D.c2); f(11, 4, 2, 2, D.y4); return; }
    if (kind !== 'bush') { f(8, 14, 8, 8, kind === 'fig' ? P.n5 : P.k1); f(9, 14, 6, 7, kind === 'fig' ? P.n7 : P.k3); }
    const t = kind === 'fig' ? -3 : kind === 'bush' ? 3 : 0;
    f(5, 3 + t, 14, 12, P.p1); f(3, 6 + t, 18, 7, P.p1); f(6, 4 + t, 12, 10, P.p2); f(4, 7 + t, 16, 5, P.p2); f(7, 4 + t, 6, 5, P.p3); f(14, 8 + t, 4, 3, P.p3);
    if (fine) f(8, 5 + t, 2, 2, P.p4);
    if (kind === 'flowers') { f(6, 5, 3, 3, P.r2); f(13, 4, 3, 3, P.y3); f(10, 9, 3, 3, P.c3); }
    else if (kind === 'bush' && seed % 3 === 0) f(12, 8, 2, 2, P.r3);
  };
  const thing = (o: PlanThing): void => {
    const x = o.x, y = o.y, W = o.w * 24, H = o.h * 24, v = o.v;
    const f = (ux: number, uy: number, uw: number, uh: number, col: string, al = 1): void => B(x, y, ux, uy, uw, uh, col, al);
    const [dk, col, lt] = fab(o.fabric);
    const box = (top: string, front: string, edge: string): void => { f(3, 5, W - 2, H - 6, D.n0, shade); f(1, 2, W - 2, H - 5, edge); f(2, 3, W - 4, H - 14, top); f(2, H - 11, W - 4, 7, front); };
    const m4 = SEATS.exec(v);
    if (m4) { chair(x, y, v.slice(m4[0].length), o.fabric, false); return; }
    switch (v) {
      case 'stool': f(7, 8, 10, 10, P.w1); f(8, 9, 8, 8, P.w4); break;
      case 'beanbag': f(6, 9, 15, 12, D.n0, shade); f(4, 6, 16, 14, dk); f(5, 7, 14, 12, col); f(7, 8, 7, 5, lt); break;
      case 'armchair': case 'couch': case 'bench': case 'park-bench': {
        const wood = v === 'bench' || v === 'park-bench', a = wood ? P.w1 : dk, b = wood ? P.w3 : col, l = wood ? P.w4 : lt;
        f(3, 6, W - 2, 17, D.n0, shade); f(1, 2, W - 2, 19, a); f(2, 3, W - 4, 6, b); f(2, 3, W - 4, 1, l); f(4, 9, W - 8, 10, l); f(4, 17, W - 8, 2, b);
        if (fine) for (let i = 1; i < o.w; i++) f(i * 24 - 1, 9, 1, 10, a);
        f(1, 7, 3, 14, b); f(W - 4, 7, 3, 14, b);
        break;
      }
      case 'plant': greens(x, y, o.seed % 4 === 0 ? 'snake' : 'plant', o.seed); break;
      case 'plant-tall': greens(x, y, 'fig', o.seed); break;
      case 'cactus': greens(x, y, 'snake', o.seed); break;
      case 'flowers': greens(x, y, 'flowers', o.seed); break;
      case 'bush': greens(x, y, 'bush', o.seed); break;
      case 'fir-tree': greens(x, y, 'fir', o.seed); break;
      case 'planter': f(3, 10, W - 2, 12, D.n0, shade); f(1, 8, W - 2, 13, P.n4); f(2, 9, W - 4, 11, P.n6); for (let i = 0; i * 12 + 12 < W; i++) { f(3 + i * 12, 3, 9, 9, i % 2 ? P.p2 : P.p1); f(5 + i * 12, 4, 5, 5, P.p3); } break;
      case 'coffee': case 'counter': case 'sink': case 'snack-table':
        f(3, 5, W - 2, 18, D.n0, shade); f(1, 2, W - 2, 19, P.w1); f(2, 3, W - 4, 10, P.w4); f(2, 3, W - 4, 1, P.w5); f(2, 13, W - 4, 7, P.n8);
        if (fine) for (let i = 14; i < W - 4; i += 14) f(i, 13, 1, 7, P.n6);
        if (v === 'coffee') { f(6, 0, 12, 11, P.n1); f(7, 1, 10, 9, P.n3); f(14, 2, 2, 2, D.y3); f(26, 5, 4, 4, P.n8); f(32, 5, 4, 4, P.c3); f(38, 5, 4, 4, P.g3); }
        else if (v === 'counter') { f(8, 3, 18, 9, P.n3); f(9, 4, 12, 7, P.n1); f(23, 5, 2, 2, D.y3); f(32, 5, 5, 5, P.n7); }
        else if (v === 'sink') { f(9, 4, 22, 8, P.n4); f(10, 5, 20, 6, P.n7); f(19, 2, 2, 4, P.n3); }
        else { f(6, 5, 6, 5, P.c2); f(15, 5, 6, 5, P.y3); f(24, 5, 6, 5, P.p3); f(33, 5, 6, 5, P.r2); }
        break;
      case 'fridge': case 'vending':
        f(5, 4, 18, 19, D.n0, shade); f(3, 1, 18, 20, P.n4); f(4, 2, 16, 18, v === 'vending' ? P.c2 : P.n7); f(4, 9, 16, 1, P.n5); f(17, 4, 1, 4, P.n5);
        if (v === 'vending') { f(6, 4, 9, 10, P.n1); f(7, 5, 3, 3, D.y4); f(11, 5, 3, 3, P.g3); f(7, 9, 3, 3, P.p4); } else f(6, 4, 2, 2, P.c2);
        break;
      case 'water-cooler': f(8, 16, 10, 6, D.n0, shade); f(7, 9, 10, 12, P.n4); f(8, 10, 8, 10, P.n7); f(8, 2, 8, 8, P.g1); f(9, 3, 6, 6, P.g3); break;
      case 'bins': for (let i = 0; i < 3; i++) { f(3 + i * 15, 8, 12, 13, P.n3); f(4 + i * 15, 9, 10, 4, [P.p3, P.g2, P.y3][i]); } break;
      case 'shelf': {
        f(3, 4, W - 2, 19, D.n0, shade); f(1, 1, W - 2, 20, P.w1); f(2, 2, W - 4, 18, P.w2);
        const books: Key[] = ['n6', 'k3', 'w5', 'p2', 'g1', 'c2'];
        for (let r = 0; r < 2; r++) { let i = 4; while (i < W - 7) { const h = hash(x * 7 + i, o.seed + r), bw = 2 + h % 2; if (h % 5) f(i, 4 + r * 8 + (h >>> 3) % 2, bw, 6 - (h >>> 3) % 2, P[books[(h >>> 5) % 6]]); i += bw + 1; } f(2, 10 + r * 8, W - 4, 1, P.w3); }
        break;
      }
      case 'filing-cabinet': f(5, 5, 17, 17, D.n0, shade); f(3, 2, 18, 19, P.n3); f(4, 3, 16, 8, P.n5); f(4, 12, 16, 8, P.n5); f(10, 6, 4, 1, P.n2); f(10, 15, 4, 1, P.n2); break;
      case 'locker': f(3, 4, W - 2, 19, D.n0, shade); f(1, 1, W - 2, 20, P.n3); for (let i = 0; i * 11.5 + 12 < W; i++) { f(2 + i * 11.5, 2, 10.5, 18, i % 2 ? P.g2 : P.g1); f(9 + i * 11.5, 9, 2, 3, P.n7); } break;
      case 'sideboard': box(P.w4, P.w3, P.w1); f(2, 3, W - 4, 1, P.w5); f(W / 2 - 4, 5, 8, 4, P.n7); break;
      case 'printer': f(6, 8, 16, 13, D.n0, shade); f(4, 5, 16, 14, P.n3); f(5, 6, 14, 6, P.n7); f(7, 13, 10, 3, P.n8); f(16, 8, 2, 2, D.p4); break;
      case 'server-rack': f(6, 4, 16, 19, D.n0, shade); f(4, 1, 16, 20, P.n1); f(5, 2, 14, 18, P.n2); for (let i = 0; i < 4; i++) { f(7, 4 + i * 4, 2, 1, D.p4); f(11, 4 + i * 4, 2, 1, i % 2 ? D.y3 : D.p4); } break;
      case 'coat-rack': f(10, 18, 6, 3, D.n0, shade); f(10, 4, 3, 16, P.w2); f(6, 4, 11, 3, P.w1); f(6, 7, 4, 7, P.g1); f(14, 7, 3, 6, P.c2); break;
      case 'boxes': f(6, 10, 16, 12, D.n0, shade); f(4, 8, 16, 13, P.w3); f(5, 9, 14, 5, P.w5); f(11, 8, 2, 13, P.w2); break;
      case 'whiteboard': case 'projector-screen': f(2, 1, W - 4, 11, P.n3); f(3, 2, W - 6, 9, P.n8); if (v === 'whiteboard') { f(6, 4, W / 3, 1, P.c2); f(6, 7, W / 2, 1, P.g1); } break;
      case 'flipchart': f(7, 18, 10, 3, D.n0, shade); f(6, 1, 12, 15, P.n3); f(7, 2, 10, 13, P.n8); f(9, 5, 6, 1, P.c2); f(9, 8, 4, 1, P.n3); f(8, 16, 1, 5, P.n3); f(15, 16, 1, 5, P.n3); break;
      case 'tv': f(4, 13, W - 8, 8, P.w1); f(5, 14, W - 10, 6, P.w3); f(3, 1, W - 6, 10, P.n1); f(4, 2, W - 8, 8, P.n3); f(W / 2 - 5, 11, 10, 2, P.n2); break;
      case 'podium': f(8, 9, 12, 13, D.n0, shade); f(6, 6, 12, 14, P.w1); f(7, 7, 10, 6, P.w4); f(7, 13, 10, 6, P.w2); break;
      case 'speaker': f(8, 2, 8, 12, P.n1); f(10, 4, 4, 3, P.n3); f(10, 9, 4, 4, P.n3); break;
      case 'lamp-floor': case 'street-lamp': f(9, 18, 8, 4, D.n0, shade); f(11, 10, 2, 10, v === 'street-lamp' ? P.n2 : P.y2); f(8, 19, 8, 2, v === 'street-lamp' ? P.n2 : P.y1); f(7, 2, 10, 9, v === 'street-lamp' ? P.n2 : P.y1); f(8, 3, 8, 7, eve || s.veil <= 0 ? D.y5 : P.s2); f(8, 8, 8, 2, D.y4); break;
      case 'globe': f(10, 18, 6, 3, D.n0, shade); f(11, 15, 3, 5, P.w2); f(7, 4, 11, 11, P.g1); f(8, 5, 9, 9, P.g2); f(9, 6, 4, 4, P.p3); f(13, 10, 3, 3, P.p3); break;
      case 'cat': f(8, 13, 10, 6, P.n2); f(15, 10, 5, 5, P.n2); f(6, 11, 2, 5, P.n2); f(16, 9, 1, 1, P.n2); f(19, 9, 1, 1, P.n2); if (fine) f(17, 12, 1, 1, D.y4); break;
      case 'dog': f(6, 12, 13, 7, P.w3); f(16, 8, 6, 6, P.w3); f(15, 8, 2, 4, P.w1); f(5, 10, 2, 3, P.w3); if (fine) f(20, 10, 1, 1, P.n1); break;
      case 'guitar': f(11, 2, 3, 12, P.w2); f(8, 11, 9, 9, P.w1); f(9, 12, 7, 7, P.w4); f(11, 14, 3, 3, P.w1); break;
      case 'arcade': f(6, 5, 16, 18, D.n0, shade); f(4, 2, 16, 19, P.v1); f(6, 4, 12, 7, P.n1); f(7, 5, 10, 5, eve ? D.g2 : P.g2); f(7, 14, 3, 2, P.c2); f(13, 14, 2, 2, P.y3); break;
      case 'dartboard': f(7, 1, 10, 10, P.n1); f(9, 3, 6, 6, P.k3); f(11, 5, 2, 2, D.y4); break;
      case 'foosball': f(5, 9, W - 6, H - 12, D.n0, shade); f(3, 6, W - 6, H - 14, P.w2); f(5, 8, W - 10, H - 18, P.p3); for (let i = 0; i < 4; i++) { f(1, 11 + i * 7, W - 2, 1, P.n6); f(9 + i * 8, 10 + i * 7, 3, 3, i % 2 ? P.c2 : P.g1); } break;
      case 'pingpong': f(5, 9, W - 6, H - 12, D.n0, shade); f(3, 6, W - 6, H - 14, P.n2); f(4, 7, W - 8, H - 16, P.g1); f(4, H / 2 - 1, W - 8, 1, P.g3); f(W / 2 - 1, 4, 2, H - 10, P.n8); break;
      case 'piano': box(P.n2, P.n8, P.n1); break;
      case 'aquarium': f(3, 6, W - 2, 16, D.n0, shade); f(1, 3, W - 2, 17, P.n2); f(2, 4, W - 4, 12, eve ? D.g2 : P.g2); f(3, 5, W - 6, 2, P.g3); f(10, 9, 4, 2, D.c2); f(28, 11, 3, 2, D.y3); f(2, 16, W - 4, 3, P.w2); break;
      case 'rug': case 'rug-long': f(1, 1, W - 2, H - 2, mix(tone('rugB'), P.n4, 0.25)); f(2, 2, W - 4, H - 4, tone('rugB')); if (fine) { f(5, 5, W - 10, 1, P.n5); f(5, H - 6, W - 10, 1, P.n5); } break;
      case 'rug-round': { const base = tone('rugH'), e = mix(base, P.k4, 0.4), r = Math.min(o.w, o.h) / 2; disc(x + o.w / 2, y + o.h / 2, r, e); disc(x + o.w / 2, y + o.h / 2, r - 2.5 / 24, base); disc(x + o.w / 2, y + o.h / 2, r - 0.45, e); disc(x + o.w / 2, y + o.h / 2, r - 0.45 - 2.5 / 24, base); break; }
      case 'standing-desk': f(3, 8, W - 2, 15, D.n0, shade * 0.6); f(1, 5, W - 2, 15, Q.n3); f(2, 6, W - 4, 10, mix(Q.w5, Q.n6, 0.3)); f(2, 16, W - 4, 3, Q.n4); f(W / 2 - 9, 2, 18, 9, Q.n2); f(W / 2 - 8, 3, 16, 7, Q.n3); break;
      case 'partition': f(0, 8, W, 6, P.n4); f(1, 9, W - 2, 3, P.n7); f(6, 9, 4, 3, D.y4); f(W - 14, 9, 4, 3, P.r3); break;
      // Outdoors.
      case 'tree': case 'cherry': case 'pine': {
        const cx = x + o.w / 2, cy = y + o.h / 2, r = Math.min(o.w, o.h) / 2 - 0.08, pine = v === 'pine';
        disc(cx + 0.18, cy + 0.22, r, D.n0, shade); disc(cx, cy, r, P.p1); disc(cx - 0.05, cy - 0.06, r * 0.78, pine ? mix(P.p1, P.p2, 0.5) : P.p2); disc(cx - 0.12, cy - 0.14, r * 0.48, pine ? P.p2 : P.p3);
        if (v === 'cherry') { disc(cx, cy, r * 0.86, P.r2); disc(cx - 0.1, cy - 0.12, r * 0.5, P.r3); } else if (!pine) { disc(cx - 0.2, cy - 0.24, r * 0.2, P.p4); if (o.seed % 2) { f(W / 2 + 4, H / 2 - 2, 3, 3, P.r3); f(W / 2 - 9, H / 2 + 5, 3, 3, P.r3); } } else disc(cx, cy, r * 0.14, P.w2);
        break;
      }
      case 'rock': f(6, 11, 15, 9, D.n0, shade); f(5, 9, 14, 9, P.n4); f(6, 8, 10, 8, P.n5); f(8, 9, 4, 2, P.n6); break;
      case 'flowerbed': f(1, 6, W - 2, 14, P.w2); f(2, 7, W - 4, 12, P.p2); for (let i = 4; i < W - 6; i += 5) { const h = hash(o.seed, i); f(i, 8 + h % 8, 3, 3, [P.r2, D.y4, P.c3, P.n8][(h >>> 4) % 4]); } break;
      case 'pond': case 'koi-pond': {
        const rim = eve ? F.s1 : P.s1, wet = mix(planGround(theme), eve ? D.g1 : D.g3, eve ? 0.35 : 0.45);
        f(10, 2, W - 20, H - 4, rim); f(4, 6, W - 8, H - 12, rim); f(1, 12, W - 2, H - 24, rim);
        f(11, 4, W - 22, H - 8, wet); f(6, 8, W - 12, H - 16, wet); f(3, 13, W - 6, H - 26, wet);
        f(W / 4, H / 3, 7, 4, P.p3); f(W / 4 + 2, H / 3 + 1, 3, 2, P.p4); f(W * 0.62, H * 0.6, 6, 4, P.p3); f(W / 2, H / 2 - 2, 5, 2, D.c2); f(W * 0.36, H * 0.66, 4, 2, D.c3);
        break;
      }
      case 'fountain': { const cx = x + o.w / 2, cy = y + o.h / 2; disc(cx + 0.12, cy + 0.15, 0.92, D.n0, shade); disc(cx, cy, 0.92, eve ? F.s1 : P.s1); disc(cx, cy, 0.72, mix(planGround(theme), eve ? D.g1 : D.g3, 0.5)); disc(cx, cy, 0.22, P.n7); break; }
      case 'picnic-table': f(14, 26, W - 24, H - 46, D.n0, shade); f(12, 8, W - 24, 8, P.w2); f(12, H - 16, W - 24, 8, P.w2); f(10, 22, W - 20, H - 44, P.w1); f(11, 23, W - 22, H - 47, P.w4); break;
      case 'bike-rack': for (let i = 4; i < W - 4; i += 9) { f(i, 5, 2, 14, P.n3); } f(2, 18, W - 4, 2, P.n4); break;
      case 'mailbox': f(9, 17, 8, 4, D.n0, shade); f(8, 6, 8, 12, P.y2); f(9, 7, 6, 4, P.y3); f(11, 17, 2, 4, P.n3); break;
      case 'campfire': f(6, 7, 12, 12, P.n4); f(7, 8, 10, 10, P.n2); f(9, 10, 6, 6, D.c2); f(11, 11, 2, 3, D.y4); break;
      case 'snowman': f(9, 17, 10, 4, D.n0, shade); f(7, 10, 10, 10, P.n8); f(9, 4, 6, 7, P.n8); f(11, 6, 1, 1, P.n1); f(13, 6, 1, 1, P.n1); f(12, 8, 3, 1, D.c2); break;
      case 'gifts': f(5, 10, 9, 9, P.c2); f(8, 10, 2, 9, D.y4); f(13, 13, 8, 7, P.g1); f(16, 13, 2, 7, P.n8); break;
      case 'pumpkin': f(7, 9, 11, 10, P.c2); f(9, 10, 3, 8, P.c3); f(11, 7, 2, 3, P.p2); break;
      default: {
        const cat = CATALOGUE[v]?.category;
        if (cat === 'Storage') box(P.w4, P.w3, P.w1); else if (cat === 'Kitchen') box(P.n8, P.n6, P.n4); else if (cat === 'Leisure' || cat === 'Meeting') box(P.n5, P.n4, P.n2);
      }
    }
  };
  for (const o of m.things ?? []) if (o.flat) thing(o);
  for (const t of m.tables) tableTop(t);
  for (const o of m.things ?? []) if (!o.flat) thing(o);

  // ---- desks: a quiet one is still a desk; a lit one is the brightest, warmest thing on the plan ----
  const desk = (d: PlanDesk): void => {
    const l = lightOf(d), on = l === 'lit' || l === 'standby', here = l === 'lit', x = d.x, y = d.y, W = d.w * 24, C = on ? D : Q, mx = W / 2;
    const f = (ux: number, uy: number, uw: number, uh: number, col: string, al = 1): void => B(x, y, ux, uy, uw, uh, col, al);
    if (d.seat) chair(d.seat.x, d.seat.y, 'up', d.fabric ?? 'n3', !on, on ? (here ? 2 : -2) : -9);
    f(3, 8, W - 2, 17, D.n0, on ? shade : shade * 0.6);
    if (on) boxed(x, y, 1, 5, W - 2, 17, ink, mix(D.w5, D.y5, 0.55)); else { f(1, 5, W - 2, 17, mix(Q.w1, Q.n5, 0.35)); f(2, 6, W - 4, 11, mix(Q.w4, Q.n6, 0.45)); }
    f(2, 17, W - 4, 4, on ? D.w4 : mix(Q.w3, Q.n5, 0.35));
    if (fine && on) f(2, 6, W - 4, 1, D.y5);
    if (fine && W >= 60) { f(mx + 10, 12, 12, 3, C.n7); f(mx + 24, 12, 3, 3, C.n6); }
    // The lamp: a warm pixel with its glow while someone is in, a dull dot otherwise.
    if (on) { f(5, 7, 9, 9, D.y4); f(7, 9, 5, 5, D.y5); f(4, 9, 1, 5, D.y4); f(14, 9, 1, 5, D.y4); } else { f(7, 9, 5, 5, Q.y1); f(8, 10, 3, 3, Q.s2); }
    // The screen: warm white while its owner sits in front of it, dark with a dot while they are elsewhere in the office, dark otherwise.
    const sw = Math.min(30, W - 26), sx = mx - sw / 2;
    if (on) {
      boxed(x, y, sx, 0, sw, 15, ink, here ? D.e_screen : D.n4);
      if (here) { if (fine) { f(sx + 4, 5, 12, 1, D.y4); f(sx + 4, 8, 18, 1, D.y4); f(sx + 4, 11, 9, 1, D.y4); } } else f(mx - 4, 6, 8, 4, D.y5);
      f(mx - 3, 15, 6, 2, D.n2);
    } else { f(sx + 2, 3, sw - 4, 11, Q.n3); f(sx + 3, 4, sw - 6, 9, mix(Q.n3, Q.n4, 0.5)); f(mx - 3, 14, 6, 2, Q.n3); }
    // The sticky note of "Feierabend" on the dark screen, from the quiet palette like the rest of the desk.
    if (!on && s.notes?.has(d.id)) { f(sx + sw - 10, 5, 6, 6, Q.y4); f(sx + sw - 5, 10, 1, 1, Q.y3); }
  };
  for (const d of m.desks) if (!isOn(d)) desk(d);

  // ---- walls down: caps ----
  for (const wl of m.wallsV) for (let y = wl.y; y < wl.y + wl.len; y++) {
    const x = wl.x, a = at(x - 1, y), b = at(x, y);
    if (!a || !b) { B(x, y, -3, -4, 6, 28, WL.k4); B(x, y, -3, -4, 1, 28, WL.k5); B(x, y, 2, -4, 1, 28, WL.k2); }
    else { B(x, y, -2, -4, 4, 28, WL.n8); B(x, y, 1, -4, 1, 28, WL.n6); B(x, y, 2, y === wl.y ? 3 : 0, 2, 24, D.n0, shade * 0.6); }
  }

  // ---- the room picker: a room that cannot be had steps back, a taken one is hatched as well ----
  if (s.picker) for (const z of grounds) {
    const look = z.room ? s.picker.get(z.id) : undefined;
    if (look === 'free') { if (eve) R(z.x, z.y, z.w, z.h, D.y5, 0.16); }
    else R(z.x, z.y, z.w, z.h, eve ? D.n0 : D.n5, eve ? (look === 'taken' ? 0.5 : 0.3) : 0.5);
    if (look === 'taken') hatch(z, eve ? P.n5 : Q.n3);
  }

  // ---- the building before its lights are on ----
  if (s.veil > 0) { veil(eve ? D.n0 : D.n1, Math.min(1, s.veil) * (eve ? 0.5 : 0.62)); pools(); }

  for (const d of m.desks) if (isOn(d)) desk(d);
}

// ---- the people on the plan ---------------------------------------------------------------------------

/** The pawn: 13 by 15 with its ink outline. o outline, h hair, s skin, e eye, t top, l its light, p legs. */
const PAWN_ROWS = ['...ooooooo...', '..ohhhhhhho..', '.ohhhhhhhhho.', '.ohhssssshho.', '.ohsesssesho.', '.ossssssssso.', '..ossssssso..', '.ooooooooooo.', 'ottttttttttto', 'otlttttttttto', 'ottttttttttto', 'ottttttttttto', '.ottttttttto.', '..opppopppo..', '..ooooooooo..'];
/** Where 13 by 15 does not fit a tile: 5 by 7. */
const PAWN_ROWS_SMALL = ['.ooo.', 'ohhho', 'ossso', 'ooooo', 'ottto', 'ottto', 'ooooo'];
/** The image of a pawn before scaling: the pawn at `x`, `y`, with room for the keyline and for the ring of the person's own. */
export const PLAN_PAWN = { w: 13, h: 15, x: 5, y: 2, imageW: 23, imageH: 23 };
export const PLAN_PAWN_SMALL = { w: 5, h: 7, x: 5, y: 2, imageW: 15, imageH: 14 };

const pawns = new Map<string, HTMLCanvasElement>();
/**
 * A person on the plan: full colour with an ink outline and a light keyline, so it holds on every
 * floor; away: the outline only; the person's own: in the teal ring. `scale`: image px per CSS px.
 */
export function planPawn(outfit: Pick<Outfit, 'body' | 'top' | 'hairColor' | 'bottom'>, theme: WorldThemeName, o: { self?: boolean; away?: boolean; scale?: number; small?: boolean } = {}): HTMLCanvasElement {
  const scale = Math.max(1, Math.round(o.scale ?? 1)), G = o.small ? PLAN_PAWN_SMALL : PLAN_PAWN, rows = o.small ? PAWN_ROWS_SMALL : PAWN_ROWS;
  const id = [outfit.body, outfit.top, outfit.hairColor, outfit.bottom, theme, o.self ? 1 : 0, o.away ? 1 : 0, scale, o.small ? 1 : 0].join('.');
  let canvas = pawns.get(id);
  if (canvas) return canvas;
  if (pawns.size > 600) pawns.clear();
  const plan = theme === 'plan', person = (hex: string): string => (theme === 'evening' ? eveningOfPeople(hex) : hex);
  const skin = person((SKIN_TONES[outfit.body] ?? SKIN_TONES[0])[0]), hair = person((HAIR_TONES[outfit.hairColor] ?? HAIR_TONES[0])[1]);
  const top = person((TOP_TONES[outfit.top] ?? TOP_TONES[0])[1]), legs = person((BOTTOM_TONES[outfit.bottom] ?? BOTTOM_TONES[0])[1]);
  const ink = plan ? PLAN_INK : inkOf(theme), key = plan ? PLAN_GROUND : person(DAY.n8), blank = plan ? PLAN_GROUND : theme === 'evening' ? person(DAY.n6) : DAY.n7;
  const c = canvasOf(G.imageW, G.imageH), x = G.x, y = G.y;
  // The ring you stand in: its far half behind the pawn, its near half in front of the feet.
  const ring = canvasOf(G.imageW, G.imageH), cx = x + (G.w >> 1), cy = y + G.h - 2, rx = (G.w >> 1) + 3, ry = o.small ? 3 : 4;
  if (o.self) {
    // Two px of teal inside a keyline, open in the middle.
    ellipse(ring, cx, cy, rx + 1, ry + 1, MARK[theme].signalKey); ellipse(ring, cx, cy, rx, ry, MARK[theme].signal);
    for (let yy = -(ry - 2); yy <= ry - 2; yy++) { const half = Math.round((rx - 3) * Math.sqrt(1 - (yy / (ry - 1)) ** 2)); ring.clearRect(cx - half, cy + yy, half * 2, 1); }
    c.drawImage(ring.canvas, 0, 0);
  }
  const each = (fn: (ch: string, i: number, j: number) => void): void => rows.forEach((row, j) => { for (let i = 0; i < row.length; i++) if (row[i] !== '.') fn(row[i], i, j); });
  each((ch, i, j) => { if (ch === 'o') px(c, x + i - 1, y + j - 1, 3, 3, key); });
  const fill: Record<string, string> = { o: ink, h: hair, s: skin, e: plan ? PLAN_GROUND : ink, t: top, l: mix(top, '#ffffff', 0.25), p: legs };
  each((ch, i, j) => px(c, x + i, y + j, 1, 1, o.away && ch !== 'o' ? blank : fill[ch]));
  if (o.self) c.drawImage(ring.canvas, 0, cy + 1, G.imageW, G.imageH - cy - 1, 0, cy + 1, G.imageW, G.imageH - cy - 1);
  canvas = scaled(c.canvas, scale);
  pawns.set(id, canvas);
  return canvas;
}
