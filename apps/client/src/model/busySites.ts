/**
 * Where the things of the busy office stand (docs/architecture/06-aya-busy-office.md): by the role of an area, not
 * by a coordinate, so they find a home in any floor plan. A floor plan that places them itself
 * (the catalogue variants `gong`, `pipeline-board`, `lead-mailbox`, `ticker-frame`, `launch-pad`
 * and a `reception` counter, drawn from the Gather office) is followed; otherwise each is put on a
 * free run of tiles along the north wall of the area its role names, or of the area the spec's
 * fallback finds. Pure: no page, no stage.
 */
import { CATALOGUE, TILE, areaAt, isWalkable, type AreaRole, type CompiledFloor, type Layout, type LayoutArea, type PlacedObject } from '@vo/shared';

export type SiteId = 'gong' | 'pipeline' | 'mailbox' | 'ticker' | 'launch' | 'bell';
/** The art each site shows, and how many tiles wide it is. */
export const SITE_ART: Readonly<Record<SiteId, { variant: string; w: number }>> = {
  gong: { variant: 'gong', w: 1 }, pipeline: { variant: 'pipeline-board', w: 3 }, mailbox: { variant: 'lead-mailbox', w: 1 },
  ticker: { variant: 'ticker-frame', w: 4 }, launch: { variant: 'launch-pad', w: 2 }, bell: { variant: 'reception-bell', w: 1 },
};

export interface Site {
  /** The tile of the top-left of its footprint (objects), or of the tile it stands over (the bell). */
  x: number; y: number;
  /** The floor plan draws it (a catalogue variant of the layout): the stage only plays its states over it. */
  fromLayout: boolean;
  /** For a small thing that sits on something (the bell on the counter): its anchor point in px of the map, and its depth. */
  px?: number; py?: number; z?: number;
  areaId: number | null;
}
export interface Sites {
  sites: Partial<Record<SiteId, Site>>;
  /** The middle of the sales area, px: the confetti bursts above it, the paper planes start there. */
  sales: { x: number; y: number } | null;
  /** The middle of the entrance, px: where the paper planes fly out. */
  entrance: { x: number; y: number } | null;
  /** The things of the office's life (round two). */
  life: LifeSites;
}

const objectsIn = (layout: Layout, a: LayoutArea, v?: (s: string) => boolean): PlacedObject[] =>
  (layout.objects ?? []).filter(o => o.x >= a.x && o.y >= a.y && o.x < a.x + a.w && o.y < a.y + a.h && (!v || v(o.v)));
const plain = (a: LayoutArea) => a.label !== 'zone' && a.label !== 'team';
const centre = (a: LayoutArea) => ({ x: (a.x + a.w / 2) * TILE, y: (a.y + a.h / 2) * TILE });

/** The area that plays a role: one the floor plan names, else the spec's fallback (2.1). */
export function areaForRole(layout: Layout, role: AreaRole): LayoutArea | null {
  const named = layout.areas.find(a => a.role === role);
  if (named) return named;
  const open = layout.areas.filter(a => a.kind === 'open' && plain(a));
  switch (role) {
    case 'entrance': return layout.areas.find(a => a.kind === 'spawn') ?? null;
    case 'sales': {
      const best = open.map(a => ({ a, n: objectsIn(layout, a, v => v === 'armchair').length })).filter(x => x.n > 0).sort((p, q) => q.n - p.n)[0];
      return best?.a ?? areaForRole(layout, 'entrance');
    }
    case 'hallway': return open.sort((p, q) => (q.doorways?.length ?? 0) - (p.doorways?.length ?? 0) || q.w * q.h - p.w * p.h)[0] ?? null;
    default: return null;
  }
}

/** A tile on which something may stand: walkable, not in a doorway, not taken by another site. */
function freeTile(floor: CompiledFloor, layout: Layout, taken: Set<string>, x: number, y: number): boolean {
  if (!isWalkable(floor, x, y) || taken.has(`${x},${y}`)) return false;
  for (const a of layout.areas) for (const d of a.doorways ?? []) {
    const w = d.width ?? 1;
    const sx = d.side === 'N' || d.side === 'S', edgeY = d.side === 'N' ? a.y : a.y + a.h - 1, edgeX = d.side === 'W' ? a.x : a.x + a.w - 1;
    if (sx && Math.abs(y - edgeY) <= 1 && x >= d.at && x < d.at + w) return false;
    if (!sx && Math.abs(x - edgeX) <= 1 && y >= d.at && y < d.at + w) return false;
  }
  return true;
}
/** A free run of `w` tiles along the top row of an area (its north wall), nearest the middle when `middle`. */
function northRun(floor: CompiledFloor, layout: Layout, taken: Set<string>, a: LayoutArea, w: number, middle: boolean): { x: number; y: number } | null {
  const runs: { x: number; y: number; d: number }[] = [];
  for (let y = a.y; y < Math.min(a.y + 2, a.y + a.h); y++) {
    for (let x = a.x; x + w <= a.x + a.w; x++) {
      let ok = true;
      for (let i = 0; i < w && ok; i++) ok = freeTile(floor, layout, taken, x + i, y) && areaAt(floor, x + i, y)?.id === a.id;
      if (ok) runs.push({ x, y, d: (y - a.y) * 1000 + (middle ? Math.abs(x + w / 2 - (a.x + a.w / 2)) : x - a.x) });
    }
  }
  runs.sort((p, q) => p.d - q.d);
  return runs[0] ? { x: runs[0].x, y: runs[0].y } : null;
}
/** Ground outside every walled area with `w` free tiles and four free rows above, nearest the entrance (the launch pad). */
function outdoorRun(floor: CompiledFloor, layout: Layout, taken: Set<string>, w: number, near: { x: number; y: number } | null): { x: number; y: number } | null {
  // Outside: in no area but a zone of the grounds (a pond, a garden), never in one inside the building.
  const outside = (x: number, y: number) => !layout.areas.some(a => a.label !== 'zone' && x >= a.x && y >= a.y && x < a.x + a.w && y < a.y + a.h);
  let best: { x: number; y: number; d: number } | null = null;
  for (let y = 5; y < floor.height; y++) for (let x = 0; x + w <= floor.width; x++) {
    let ok = true;
    for (let dy = 0; dy <= 4 && ok; dy++) for (let i = 0; i < w && ok; i++) ok = outside(x + i, y - dy) && (dy === 0 ? freeTile(floor, layout, taken, x + i, y) : isWalkable(floor, x + i, y - dy));
    if (!ok) continue;
    const d = near ? Math.hypot(x * TILE - near.x, y * TILE - near.y) : y * 1000 + x;
    if (!best || d < best.d) best = { x, y, d };
  }
  return best ? { x: best.x, y: best.y } : null;
}

export function resolveSites(layout: Layout, floor: CompiledFloor): Sites {
  const taken = new Set<string>();
  const take = (x: number, y: number, w: number) => { for (let i = 0; i < w; i++) taken.add(`${x + i},${y}`); };
  // What stands on the floor already (a couch, a vending machine) is no place for a board or a beetle corner.
  for (const o of layout.objects ?? []) { const v = CATALOGUE[o.v]; for (let dy = 0; dy < (v?.h ?? 1); dy++) for (let dx = 0; dx < (v?.w ?? 1); dx++) taken.add(`${o.x + dx},${o.y + dy}`); }
  const sites: Partial<Record<SiteId, Site>> = {};
  const entranceArea = areaForRole(layout, 'entrance'), salesArea = areaForRole(layout, 'sales'), hallArea = areaForRole(layout, 'hallway');
  const entrance = entranceArea ? centre(entranceArea) : null;
  // What the floor plan places itself.
  for (const id of ['gong', 'pipeline', 'mailbox', 'ticker', 'launch'] as SiteId[]) {
    const o = (layout.objects ?? []).find(x => x.v === SITE_ART[id].variant);
    if (o) { sites[id] = { x: o.x, y: o.y, fromLayout: true, areaId: areaAt(floor, o.x, o.y)?.id ?? null }; take(o.x, o.y, SITE_ART[id].w); }
  }
  const place = (id: SiteId, a: LayoutArea | null, middle = false) => {
    if (sites[id] || !a) return;
    const at = northRun(floor, layout, taken, a, SITE_ART[id].w, middle);
    if (at) { sites[id] = { ...at, fromLayout: false, areaId: a.id }; take(at.x, at.y, SITE_ART[id].w); }
  };
  place('pipeline', salesArea ?? hallArea);
  place('gong', salesArea);
  place('ticker', hallArea, true);
  place('mailbox', entranceArea);
  if (!sites.launch) {
    const out = areaForRole(layout, 'outdoor');
    const at = out ? northRun(floor, layout, taken, out, 2, true) : outdoorRun(floor, layout, taken, 2, entrance);
    if (at) { sites.launch = { ...at, fromLayout: false, areaId: out?.id ?? null }; take(at.x, at.y, 2); }
  }
  // The bell: on a counter of the entrance (a reception, else a counter, a coffee bar or a small table), else on the floor by the north wall.
  if (entranceArea) {
    const counters = ['reception', 'counter', 'coffee', 'table-s'];
    const o = objectsIn(layout, entranceArea, v => counters.includes(v)).sort((p, q) => counters.indexOf(p.v) - counters.indexOf(q.v))[0];
    const widths: Record<string, number> = { reception: 3, counter: 2, coffee: 2, 'table-s': 2 };
    if (o) {
      const w = widths[o.v] ?? 1;
      sites.bell = { x: o.x, y: o.y, fromLayout: false, px: o.x * TILE + Math.round(w * TILE / 2), py: o.y * TILE - 4, z: (o.y + 1) * TILE, areaId: entranceArea.id };
    } else place('bell', entranceArea);
  }
  return { sites, sales: salesArea ? centre(salesArea) : null, entrance, life: resolveLifeSites(layout, floor, taken) };
}

// ---- the life of the office (round two) ------------------------------------------------------------

/** A thing of the office's life: the tile of its top-left, and whether the furniture draws its rest already (a catalogue variant of the floor plan). */
export interface LifeSite { x: number; y: number; w: number; drawn: boolean; areaId: number | null }
export interface LifeSites {
  /** The catalogue's dartboard the darts fly into (the floor plan's, in the games area first). */
  dartboard: LifeSite | null;
  /** The slate of the leaderboard: the floor plan's `scoreboard`, else by the north wall of the games area, else of the kitchen. */
  scoreboard: LifeSite | null;
  /** The table football (the floor plan's): the score shows above it. */
  foosball: LifeSite | null;
  /** The coffee bar of the kitchen: steam rises from it while people gather. */
  coffee: LifeSite | null;
  /** The kitchen, whose people make the coffee machine steam. */
  kitchenId: number | null;
  /** The event board: the floor plan's, else by the north wall of the events area, the kitchen or the hallway. */
  eventBoard: LifeSite | null;
  /** Up to three thermometers: the floor plan's, else side by side in the project area or the hallway. */
  okr: LifeSite[];
  /** The sprint board: the floor plan's where it stands in the hallway, else on the hallway's wall. */
  sprint: LifeSite | null;
  /** The team plant: by the entrance, else in the hallway. */
  plant: LifeSite | null;
  /** The corner where the beetles of bugs without a desk crawl, px. */
  bugCorner: { x: number; y: number } | null;
  /** Where a desk area's desk stands, px (the top middle of its first desk, else the middle of the area): beetles, balloons and the cake. */
  desks: Map<number, { x: number; y: number }>;
}

const objIn = (layout: Layout, a: LayoutArea | null, v: string) => (layout.objects ?? []).find(o => o.v === v && (!a || (o.x >= a.x && o.y >= a.y && o.x < a.x + a.w && o.y < a.y + a.h)));
const areaWith = (layout: Layout, v: string) => { const o = objIn(layout, null, v); return o ? layout.areas.find(a => a.label !== 'zone' && o.x >= a.x && o.y >= a.y && o.x < a.x + a.w && o.y < a.y + a.h) ?? null : null; };

export function resolveLifeSites(layout: Layout, floor: CompiledFloor, taken = new Set<string>()): LifeSites {
  const take = (x: number, y: number, w: number) => { for (let i = 0; i < w; i++) taken.add(`${x + i},${y}`); };
  // What stands on the floor already (a couch, a vending machine) is no place for a board or a beetle corner.
  for (const o of layout.objects ?? []) { const v = CATALOGUE[o.v]; for (let dy = 0; dy < (v?.h ?? 1); dy++) for (let dx = 0; dx < (v?.w ?? 1); dx++) taken.add(`${o.x + dx},${o.y + dy}`); }
  const named = (r: AreaRole) => layout.areas.find(a => a.role === r) ?? null;
  const hall = areaForRole(layout, 'hallway');
  const games = named('games') ?? areaWith(layout, 'dartboard') ?? areaWith(layout, 'foosball');
  const kitchen = named('kitchen') ?? areaWith(layout, 'coffee');
  const fromPlan = (v: string, w: number, a: LayoutArea | null = null): LifeSite | null => {
    const o = (a && objIn(layout, a, v)) || objIn(layout, null, v);
    if (!o) return null;
    take(o.x, o.y, w);
    return { x: o.x, y: o.y, w, drawn: !!CATALOGUE[v], areaId: areaAt(floor, o.x, o.y)?.id ?? null };
  };
  const byWall = (w: number, ...areas: (LayoutArea | null)[]): LifeSite | null => {
    for (const a of areas) {
      if (!a) continue;
      const at = northRun(floor, layout, taken, a, w, false);
      if (at) { take(at.x, at.y, w); return { ...at, w, drawn: false, areaId: a.id }; }
    }
    return null;
  };
  const dartboard = fromPlan('dartboard', 1, games);
  const foosball = fromPlan('foosball', 2, games);
  const coffee = fromPlan('coffee', 2, kitchen);
  const scoreboard = fromPlan('scoreboard', 1) ?? byWall(1, games, kitchen);
  const eventBoard = fromPlan('event-board', 2) ?? byWall(2, named('events'), kitchen, hall);
  const planned = (layout.objects ?? []).filter(o => o.v === 'okr-thermometer').slice(0, 3);
  const okr: LifeSite[] = planned.map(o => { take(o.x, o.y, 1); return { x: o.x, y: o.y, w: 1, drawn: !!CATALOGUE['okr-thermometer'], areaId: areaAt(floor, o.x, o.y)?.id ?? null }; });
  for (let i = okr.length; i < 3; i++) { const t = byWall(1, named('project'), hall); if (t) okr.push(t); }
  // The sprint board belongs to everyone: the floor plan's only where it stands in the hallway (the Street);
  // one the plan put in a room (Magnolia) goes on the hallway's wall instead.
  const planSprint = objIn(layout, null, 'sprint-board');
  const sprint = (planSprint && (!hall || areaAt(floor, planSprint.x, planSprint.y)?.id === hall.id) ? fromPlan('sprint-board', 2) : null) ?? byWall(2, hall);
  const plant = byWall(1, areaForRole(layout, 'entrance'), hall);
  // The collection corner: the free tile nearest the south-west corner of the hallway (or the project area).
  let bugCorner: { x: number; y: number } | null = null;
  const cornerArea = hall ?? named('project');
  if (cornerArea) {
    outer: for (let y = cornerArea.y + cornerArea.h - 1; y >= cornerArea.y; y--) for (let x = cornerArea.x; x < cornerArea.x + cornerArea.w; x++) {
      if (freeTile(floor, layout, taken, x, y) && areaAt(floor, x, y)?.id === cornerArea.id) { bugCorner = { x: x * TILE + TILE / 2, y: y * TILE + TILE - 4 }; break outer; }
    }
  }
  const desks = new Map<number, { x: number; y: number }>();
  for (const a of layout.areas) {
    if (a.kind !== 'desk') continue;
    const d = (layout.objects ?? []).find(o => o.v.startsWith('desk') && o.x >= a.x && o.y >= a.y && o.x < a.x + a.w && o.y < a.y + a.h);
    const w = d ? CATALOGUE[d.v]?.w ?? 1 : 0;
    desks.set(a.id, d ? { x: d.x * TILE + Math.round(w * TILE / 2), y: d.y * TILE + 4 } : centre(a));
  }
  return { dartboard, scoreboard, foosball, coffee, kitchenId: kitchen?.id ?? null, eventBoard, okr, sprint, plant, bugCorner, desks };
}
