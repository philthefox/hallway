/**
 * Draws the office after the floor plan of the Gather space: `pnpm map:build`.
 *
 * Reads maps/gather/gather-export.txt (format in parse.ts) and the hand-made part in overrides.ts,
 * writes maps/office.layout.json (or GATHER_LAYOUT) and prints the plan as text and what of the export was left out.
 * Only the layout is taken from Gather: rooms, walls, doorways, and which kind of furniture stands
 * where. Every piece is drawn with the office's own catalogue (packages/shared/src/catalogue.ts).
 *
 * The export is not shipped with this repository, and overrides.ts/kits.ts are written for one
 * particular space: treat them as a worked example and adapt them to your own export.
 *
 * When the Gather space changes: export it again into the same file and run this. A new area of
 * the export stops the import until overrides.ts says which id it gets; a piece of furniture
 * nobody has decided about yet is left out and listed.
 *
 *   pnpm map:build            write the layout
 *   pnpm map:check            only say whether the layout on disk is what the import makes
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CATALOGUE, renderAscii, validateLayout, type Doorway, type Layout, type LayoutArea, type PlacedObject, type Side, type DeskKit } from '@vo/shared';
import { parseGatherExport, type GatherArea, type GatherObject } from './parse.ts';
import { kitOf, unknownKitItems } from './kits.ts';
import { AREAS, CROP, EXTRA_AREAS, EXTRA_DOORWAYS, EXTRA_OBJECTS, KEEP_FREE, LATE_OBJECTS, OWNERS, RULES, type AreaPlan, type Rule } from './overrides.ts';

const root = new URL('../../../../', import.meta.url);
/** The export is not part of the repository (it describes one particular Gather space): GATHER_EXPORT names another file. */
export const EXPORT_PATH = process.env.GATHER_EXPORT || fileURLToPath(new URL('maps/gather/gather-export.txt', root));
/** Where the import writes the layout (GATHER_LAYOUT names another file). Point LAYOUT_PATH of the server at it. */
export const LAYOUT_PATH = process.env.GATHER_LAYOUT || fileURLToPath(new URL('maps/office.layout.json', root));

export interface ImportResult {
  layout: Layout;
  /** Items left out on purpose (overrides.ts says so, or they stand on something), by `name@orientation`. */
  leftOut: Map<string, number>;
  /** Items overrides.ts has no rule for yet. */
  unknown: Map<string, number>;
  /** Items with a rule that found no room (something else stands there, or a wall is in the way). */
  noRoom: Map<string, number>;
}
type Rect = { x: number; y: number; w: number; h: number };

const KIND = { MeetingRoom: 'room', Desk: 'desk', Team: 'open', Common: 'open', Lobby: 'spawn', Public: 'open' } as const;
const count = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
const stripEmoji = (s: string) => s.replace(/^[^\p{L}\p{N}]+/u, '').trim();
const inside = (x: number, y: number, a: Rect) => x >= a.x && y >= a.y && x < a.x + a.w && y < a.y + a.h;

export function importGather(text: string): ImportResult {
  const space = parseGatherExport(text);
  const leftOut = new Map<string, number>(), unknown = new Map<string, number>(), noRoom = new Map<string, number>();

  // ---- areas ---------------------------------------------------------------------------------
  const matches = (g: GatherArea, p: AreaPlan) =>
    (p.match.name === undefined || p.match.name === g.name) && (p.match.at === undefined || (p.match.at[0] === g.x && p.match.at[1] === g.y));
  const isGround = (g: GatherArea) => g.parent < 0 && g.x === 0 && g.y === 0 && g.w === space.width && g.h === space.height;
  const idOf = new Map<number, number>(); // line of the export -> id in the office
  const planOf = new Map<number, AreaPlan>();
  const problems: string[] = [];
  for (const g of space.areas) {
    if (isGround(g) || g.type === 'Desk' && space.areas[g.parent]?.type === 'Team') continue;
    const found = AREAS.filter(p => matches(g, p));
    if (found.length !== 1) { problems.push(`"${g.name}" (${g.type}) at ${g.x},${g.y} ${g.w}x${g.h}: ${found.length ? 'matched more than once' : 'no id in overrides.ts'}`); continue; }
    idOf.set(g.index, found[0].id);
    planOf.set(g.index, found[0]);
  }
  // The desks of a team take the ids their team lists, in reading order.
  for (const g of space.areas) {
    const plan = planOf.get(g.index);
    if (g.type !== 'Team' || !plan) continue;
    const desks = space.areas.filter(d => d.parent === g.index && d.type === 'Desk').sort((p, q) => p.y - q.y || p.x - q.x);
    if (desks.length !== (plan.desks?.length ?? 0)) problems.push(`team "${g.name}": ${desks.length} desks in the export, ${plan.desks?.length ?? 0} ids in overrides.ts`);
    desks.forEach((d, i) => { const id = plan.desks?.[i]; if (id != null) idOf.set(d.index, id); });
  }
  if (problems.length) throw new Error(`overrides.ts does not say which id these areas of the export get:\n  ${problems.join('\n  ')}`);

  const doorsOf = (g: GatherArea): Doorway[] => g.doorways.map(d => {
    const ax = g.x + d.x, ay = g.y + d.y;
    const side: Side | null = d.orientation === 'Horizontal' ? (ay === g.y ? 'N' : ay === g.y + g.h - 1 ? 'S' : null)
      : (ax === g.x ? 'W' : ax === g.x + g.w - 1 ? 'E' : null);
    if (!side) throw new Error(`"${g.name}": the doorway at ${ax},${ay} lies on none of its walls`);
    return { side, at: side === 'N' || side === 'S' ? ax : ay };
  });
  const areas: LayoutArea[] = [];
  for (const g of space.areas) {
    const id = idOf.get(g.index);
    if (id == null) continue;
    const plan = planOf.get(g.index);
    const kind = plan?.kind ?? KIND[g.type];
    const label = plan?.label ?? (g.type === 'Team' ? 'team' : g.type === 'Common' ? 'zone' : undefined);
    const name = plan?.name ?? (stripEmoji(g.name) || undefined);
    const a: LayoutArea = { id, kind, ...(label ? { label } : {}), ...(name ? { name } : {}), x: g.x, y: g.y, w: g.w, h: g.h, ...plan?.rect };
    if (plan?.formerNames) a.formerNames = plan.formerNames;
    if (g.walled) { a.walled = true; a.doorways = [...doorsOf(g), ...(EXTRA_DOORWAYS[id] ?? [])]; }
    const parent = g.parent > 0 ? idOf.get(g.parent) : undefined;
    if (parent != null) a.parent = parent;
    if (kind === 'desk') a.owner = OWNERS[id] ?? null;
    if (plan?.teams) a.teams = true;
    if (plan?.real) a.real = true;
    if (plan?.role) a.role = plan.role;
    if (plan?.capacity) a.capacity = plan.capacity;
    areas.push(a);
  }
  for (const { keepExport: _keep, ...e } of EXTRA_AREAS) areas.push(e);
  areas.sort((p, q) => p.id - q.id);
  for (let i = 1; i < areas.length; i++) if (areas[i].id === areas[i - 1].id) throw new Error(`id ${areas[i].id} is given twice`);
  const byId = new Map(areas.map(a => [a.id, a]));

  // ---- furniture -----------------------------------------------------------------------------
  const W = space.width, H = space.height;
  const objects: Omit<PlacedObject, 'id'>[] = [];
  // The kit of each desk, after the desk of the export that became it (kits.ts).
  const gatherOf = new Map([...idOf].map(([index, id]) => [id, space.areas[index]]));
  // Each desk looks like the Gather desk it was made from: that of the person who has it (AREAS, `desks`).
  const kitFor = (id: number) => { const g = gatherOf.get(id); return g ? kitOf(g, space.objects) : null; };
  const taken = new Uint8Array(W * H), reserved = new Uint8Array(W * H);
  const walled = areas.filter(a => a.walled);
  const smallestAt = (x: number, y: number, among: LayoutArea[]) => among.filter(a => inside(x, y, a)).sort((p, q) => p.w * p.h - q.w * q.h)[0];
  /** The innermost walled area of a tile, 0 outside: a piece never reaches through a wall. */
  const container = (x: number, y: number): number => smallestAt(x, y, walled)?.id ?? 0;
  /** Whether a tile lies in area `id` or in an area inside it. */
  const within = (x: number, y: number, id: number): boolean => {
    for (let a: LayoutArea | undefined = smallestAt(x, y, areas); a; a = a.parent != null ? byId.get(a.parent) : undefined) if (a.id === id) return true;
    return false;
  };
  const tiles = (v: string, x: number, y: number): [number, number][] => {
    const c = CATALOGUE[v], out: [number, number][] = [];
    for (let dy = 0; dy < c.h; dy++) for (let dx = 0; dx < c.w; dx++) out.push([x + dx, y + dy]);
    return out;
  };
  const variant = (v: string) => {
    const c = CATALOGUE[v];
    if (!c) throw new Error(`overrides.ts names "${v}", which the catalogue does not have`);
    return c;
  };
  const fits = (v: string, x: number, y: number, outdoor: boolean): boolean => {
    const c = variant(v);
    if (x < CROP.x || y < CROP.y || x + c.w > CROP.x + CROP.w || y + c.h > CROP.y + CROP.h) return false;
    const home = container(x, y + c.h - 1);
    if (home === 0 && !outdoor) return false;
    return tiles(v, x, y).every(([tx, ty]) => !taken[ty * W + tx] && !reserved[ty * W + tx] && container(tx, ty) === home);
  };
  const place = (v: string, x: number, y: number, kit?: DeskKit | null) => {
    objects.push(kit ? { v, x, y, kit } : { v, x, y });
    if (!variant(v).flat) for (const [tx, ty] of tiles(v, x, y)) taken[ty * W + tx] = 1;
  };
  const reserve = (r: Rect) => { for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) reserved[y * W + x] = 1; };

  // What is placed by hand comes first and must find its tiles free.
  for (const o of EXTRA_OBJECTS) {
    if (tiles(o.v, o.x, o.y).some(([tx, ty]) => taken[ty * W + tx])) throw new Error(`overrides.ts: ${o.v} at ${o.x},${o.y} stands on something else placed by hand`);
    place(o.v, o.x, o.y);
  }
  // Doorways stay free on both sides, two tiles deep.
  for (const a of walled) for (const d of a.doorways ?? []) for (let k = 0; k < (d.width ?? 2); k++) for (let depth = 0; depth < 2; depth++) {
    const [x, y] = d.side === 'N' ? [d.at + k, a.y] : d.side === 'S' ? [d.at + k, a.y + a.h - 1] : d.side === 'W' ? [a.x, d.at + k] : [a.x + a.w - 1, d.at + k];
    const [ix, iy] = d.side === 'N' ? [0, 1] : d.side === 'S' ? [0, -1] : d.side === 'W' ? [1, 0] : [-1, 0];
    for (const [tx, ty] of [[x + ix * depth, y + iy * depth], [x - ix * (depth + 1), y - iy * (depth + 1)]]) {
      if (tx < 0 || ty < 0 || tx >= W || ty >= H) continue;
      if (taken[ty * W + tx]) throw new Error(`overrides.ts: something placed by hand stands in front of the doorway ${d.side}@${d.at} of area ${a.id}`);
      reserved[ty * W + tx] = 1;
    }
  }
  for (const e of EXTRA_AREAS) if (!e.keepExport) reserve(e);
  for (const r of KEEP_FREE) reserve(r);

  // Desks: a desk of a team is a desk and the chair behind it, as everywhere in the office; an
  // office has its desk in the middle, where compileFloor puts the seat the office walks people to.
  const deskRooms: LayoutArea[] = [];
  for (const a of areas.filter(b => b.kind === 'desk')) {
    if (a.walled) {
      const cx = a.x + (a.w >> 1), cy = a.y + (a.h >> 1);
      place('desk', cx - 1, cy - 1, kitFor(a.id)); place('chair-up', cx, cy);
      reserved[(cy + 1) * W + cx] = 1; // the way to the chair
      deskRooms.push(a);
    } else {
      place('desk', a.x, a.y, kitFor(a.id)); place('chair-up', a.x + 1, a.y + 1);
      reserve(a);
    }
  }

  // The rest of the export. Tables first, so that the chairs round them find their places.
  const ruleOf = (o: GatherObject): Rule | null | undefined => {
    const rule = RULES[o.name];
    if (rule === null || rule === undefined) return rule;
    return 'v' in rule ? rule as Rule : (rule as Record<string, Rule>)[o.orientation] ?? null;
  };
  const order = (o: GatherObject) => (ruleOf(o)?.first ? -1 : o.table ? 0 : o.desk ? 1 : o.seat ? 3 : 2);
  const sized = (w: number, h: number) => (`table-${w}x${h}` in CATALOGUE ? `table-${w}x${h}` : w === 1 && h === 1 ? 'bar-table' : w >= 4 ? 'table-m' : 'table-s');
  const gatherDesks = space.objects.filter(o => o.desk);
  const teamDesks = areas.filter(a => a.kind === 'desk' && !a.walled);
  for (const o of [...space.objects].sort((p, q) => order(p) - order(q) || p.y - q.y || p.x - q.x)) {
    const rule = ruleOf(o);
    const key = `${o.name}@${o.orientation}`;
    if (rule === undefined) { count(unknown, key); continue; }
    // A size of zero is a thing that sits on something else.
    if (rule === null || o.w === 0 || o.h === 0) { count(leftOut, key); continue; }
    const baseY = o.y + o.h - 1;
    // Outside the part of the space that becomes the office; at a desk of a team (drawn above).
    if (!inside(o.x, baseY, CROP) || teamDesks.some(a => inside(o.x, baseY, a))) { count(leftOut, key); continue; }
    // In an office: its desk and the chair at it are the office's own (above).
    const room = deskRooms.find(a => inside(o.x, baseY, a));
    const atDesk = (d: GatherObject) => inside(d.x, d.y, room!) && o.x >= d.x - 1 && o.x <= d.x + d.w && o.y >= d.y - 1 && o.y <= d.y + 1;
    if (room && (o.desk || (o.seat && gatherDesks.some(atDesk)))) { count(leftOut, key); continue; }
    if (rule.where && !rule.where.some(id => within(o.x, baseY, id))) { count(leftOut, key); continue; }
    let done = false;
    for (const pattern of rule.v) {
      const v = pattern === '@size' ? sized(o.w, o.h) : pattern.replace('{dir}', o.orientation.toLowerCase());
      const c = variant(v);
      const [x, y] = rule.at === 'top' ? [o.x, o.y] : [o.x + Math.floor((o.w - c.w) / 2), baseY - c.h + 1];
      const at = (rule.shift ?? [[0, 0]]).map(([dx, dy]) => [x + dx, y + dy]).find(([sx, sy]) => fits(v, sx, sy, !!rule.outdoor));
      if (at) { place(v, at[0], at[1]); done = true; break; }
    }
    if (!done) { count(noRoom, key); if (process.env.MAP_DEBUG) console.error(`no room: ${key} at ${o.x},${o.y} ${o.w}x${o.h}`); }
  }

  for (const o of LATE_OBJECTS) {
    if (tiles(o.v, o.x, o.y).some(([tx, ty]) => taken[ty * W + tx])) throw new Error(`overrides.ts: ${o.v} at ${o.x},${o.y} (LATE_OBJECTS) stands on something else`);
    place(o.v, o.x, o.y);
  }

  // ---- the crop ------------------------------------------------------------------------------
  const moved: LayoutArea[] = areas.map(a => ({
    ...a, x: a.x - CROP.x, y: a.y - CROP.y,
    ...(a.doorways ? { doorways: a.doorways.map(d => ({ ...d, at: d.at - (d.side === 'N' || d.side === 'S' ? CROP.x : CROP.y) })) } : {}),
  }));
  const placed: PlacedObject[] = objects.map((o, i) => ({ id: i + 1, v: o.v, x: o.x - CROP.x, y: o.y - CROP.y, ...(o.kit ? { kit: o.kit } : {}) }));
  // How many a room was drawn for, where overrides.ts does not say: the seats in it.
  for (const a of moved) {
    if (a.kind !== 'room' || a.capacity) continue;
    let seats = 0;
    for (const o of placed) for (const [dx, dy] of CATALOGUE[o.v].seats ?? []) if (inside(o.x + dx, o.y + dy, a)) seats++;
    a.capacity = Math.max(2, seats);
  }
  // Keys in a fixed order, so that the file changes only where the plan does.
  const KEYS = ['id', 'kind', 'label', 'role', 'name', 'formerNames', 'capacity', 'real', 'teams', 'x', 'y', 'w', 'h', 'walled', 'doorways', 'parent', 'owner'] as const;
  const tidy = (a: LayoutArea) => Object.fromEntries(KEYS.filter(k => a[k] !== undefined).map(k => [k, a[k]])) as unknown as LayoutArea;
  return { layout: { width: CROP.w, height: CROP.h, areas: moved.map(tidy), objects: placed }, leftOut, unknown, noRoom };
}

export const layoutText = (layout: Layout): string => JSON.stringify(layout, null, 1) + '\n';

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (!existsSync(EXPORT_PATH)) {
    // The shipped layout is maintained by hand (or by your own import); without an export there is nothing to compare.
    console.log(`No Gather export at ${EXPORT_PATH}: ${process.argv.includes('--check') ? 'skipping the import check.' : 'nothing to import (set GATHER_EXPORT).'}`);
    process.exit(process.argv.includes('--check') ? 0 : 1);
  }
  const { layout, leftOut, unknown, noRoom } = importGather(readFileSync(EXPORT_PATH, 'utf8'));
  const errors = validateLayout(layout);
  if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
  const text = layoutText(layout);
  if (process.argv.includes('--check')) {
    const same = existsSync(LAYOUT_PATH) && readFileSync(LAYOUT_PATH, 'utf8') === text;
    console.log(same ? `${LAYOUT_PATH} is what the import makes.` : `${LAYOUT_PATH} is missing or differs from what the import makes: run pnpm map:build.`);
    process.exit(same ? 0 : 1);
  }
  writeFileSync(LAYOUT_PATH, text);
  const list = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k, n]) => (n > 1 ? `${k} x${n}` : k)).join(', ');
  console.log(renderAscii(layout));
  console.log(`\n${layout.areas.length} areas, ${layout.objects!.length} pieces of furniture, ${layout.width} x ${layout.height} tiles -> ${LAYOUT_PATH}`);
  if (unknown.size) console.log(`\nNo rule in overrides.ts yet, left out: ${list(unknown)}`);
  if (unknownKitItems.size) console.log(`\nOn a desk, and no kit item for it in kits.ts: ${list(unknownKitItems)}`);
  if (noRoom.size) console.log(`\nNo room for: ${list(noRoom)}`);
  if (process.argv.includes('--verbose')) console.log(`\nLeft out on purpose: ${list(leftOut)}`);
  else console.log(`\nLeft out on purpose: ${[...leftOut.values()].reduce((a, b) => a + b, 0)} items (--verbose lists them)`);
}
