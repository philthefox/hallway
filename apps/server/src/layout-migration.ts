/**
 * What the database keeps by place, carried over when the floor plan is drawn again.
 *
 * Areas keep their ids from one plan to the next (packages/map-tools/src/gather/overrides.ts): a
 * desk, a room or a team area is the same one after a new drawing, wherever it now lies. So the
 * desks people have, bookings, room mailboxes and meeting links (all kept by area id) need nothing.
 * What does are the saved positions (`last_x`, `last_y`): coordinates of the old plan, which on
 * the new one may lie in a wall or in another room. They are moved by the area they were in: to
 * the same spot, relatively, in the area with the same id, onto the nearest free tile there; and
 * forgotten (the person arrives in the lobby next time) when that area is gone. A desk whose id is
 * no desk any more goes to a free desk of the same team, and otherwise back to nobody, with a line
 * in the log for the owners to give that person a desk again.
 *
 * The plan the database was last read against is kept as a setting (`layout.areas`). A database
 * from before that setting existed was written against the plan before the Gather drawing
 * (layout-legacy.ts), if the office runs on its own map; with another map (LAYOUT_PATH) nothing is
 * known about the plan before, and nothing is moved. A setting that cannot be read counts as missing.
 *
 * Before anything is moved, the database is copied next to itself (`VACUUM INTO`), once for each
 * change of the plan: what was there before can be put back by hand.
 */
import { renameSync, rmSync } from 'node:fs';
import { compileFloor, isWalkable, type AreaKind, type Layout } from '@vo/shared';
import type { Db } from './db.ts';
import { LEGACY_AREAS } from './layout-legacy.ts';

/** An area as far as the database's places are concerned: [id, kind, x, y, w, h, parent]. */
export type AreaSnapshot = readonly [id: number, kind: AreaKind, x: number, y: number, w: number, h: number, parent: number | null];
export const LAYOUT_SETTING = 'layout.areas';

export interface LayoutMigration {
  /** Positions moved into the area of the same id on the new plan. */
  moved: number;
  /** Positions forgotten: their area is gone, or has no free tile. */
  cleared: number;
  /** Desks given to a member again, from a desk that is gone to a free one of the same team: [member, old desk, new desk]. */
  desksMoved: [string, number, number][];
  /** Desks that are gone with no free one of the team left: [member, old desk]. */
  desksFreed: [string, number][];
}

export const snapshotOf = (layout: Layout): AreaSnapshot[] => layout.areas.map(a => [a.id, a.kind, a.x, a.y, a.w, a.h, a.parent ?? null] as const);

const inside = (a: AreaSnapshot, x: number, y: number) => x >= a[2] && y >= a[3] && x < a[2] + a[4] && y < a[3] + a[5];
/** The smallest area on the tile, as `areaAt` finds it on a floor. */
const innermost = (areas: readonly AreaSnapshot[], x: number, y: number) => {
  let best: AreaSnapshot | null = null;
  for (const a of areas) if (inside(a, x, y) && (!best || a[4] * a[5] < best[4] * best[5])) best = a;
  return best;
};

export interface MigrateOptions {
  /** Whether a database without the setting was written against the plan before the Gather drawing: only with the office's own map. */
  legacy?: boolean;
  /** Where to copy the database before anything is moved. Without it, no copy is made (the tests). */
  backupTo?: string;
  /** Told what could not be read, as it is passed over. */
  warn?: (message: string) => void;
}

const AREA_KINDS = new Set(['open', 'room', 'desk', 'spawn']);
/** The stored plan, or null where it is not one: a hand edit, a cut-off write. */
export function readSnapshot(text: string): AreaSnapshot[] | null {
  let value: unknown;
  try { value = JSON.parse(text); } catch { return null; }
  const ok = Array.isArray(value) && value.every(a => Array.isArray(a) && a.length === 7 && AREA_KINDS.has(a[1])
    && [a[0], a[2], a[3], a[4], a[5]].every(Number.isInteger) && (a[6] === null || Number.isInteger(a[6])));
  return ok ? value as AreaSnapshot[] : null;
}

/**
 * Brings what the database keeps by place in line with `layout`, if it was written against another
 * plan, and notes `layout` as the plan it is written against now. Runs before the office starts.
 */
export function migrateLayout(db: Db, layout: Layout, options: MigrateOptions = {}): LayoutMigration | null {
  const now = snapshotOf(layout), text = JSON.stringify(now);
  const stored = db.setting(LAYOUT_SETTING);
  if (stored === text) return null;
  const rows = db.allMembers();
  let read = stored ? readSnapshot(stored) : null;
  if (stored && !read) options.warn?.(`the setting ${LAYOUT_SETTING} cannot be read, and counts as missing`);
  // A database without the setting and with nobody's position saved has nothing from an older plan.
  if (!read && options.legacy && rows.some(r => r.last_x != null)) read = LEGACY_AREAS.slice();
  const before: readonly AreaSnapshot[] | null = read;
  const done: LayoutMigration = { moved: 0, cleared: 0, desksMoved: [], desksFreed: [] };
  if (!before) { db.setSetting(LAYOUT_SETTING, text); return null; }
  // A copy of the database as it was, before the first thing is moved. If it cannot be made, nothing is moved.
  // Written under a name of its own and named only once whole, as backup.ts does.
  if (options.backupTo) {
    const unfinished = `${options.backupTo}.tmp`;
    rmSync(unfinished, { force: true });
    db.sql.prepare('VACUUM INTO ?').run(unfinished);
    renameSync(unfinished, options.backupTo);
  }

  const floor = compileFloor(layout);
  const byId = new Map(layout.areas.map(a => [a.id, a]));
  const seat = new Set([...floor.deskSeats.values()].map(([x, y]) => y * floor.width + x));
  /** A free tile of the area, on its own floor (not inside a room within it, unless the area is that room). */
  const freeIn = (id: number, x: number, y: number) => {
    const a = byId.get(id)!, i = y * floor.width + x;
    return isWalkable(floor, x, y) && !seat.has(i) && !floor.seats.has(i) && floor.zone[i] === (a.kind === 'room' || (a.kind === 'desk' && a.walled) ? a.id : 0);
  };
  const same = (a: AreaSnapshot, b: AreaSnapshot) => a.every((v, i) => v === b[i]);
  const position = db.sql.prepare('UPDATE memberships SET last_x = ?, last_y = ? WHERE id = ?');
  const desk = db.sql.prepare('UPDATE memberships SET desk_area_id = ? WHERE id = ?');
  const taken = new Set(rows.map(r => r.desk_area_id).filter((d): d is number => d != null));

  db.sql.exec('BEGIN IMMEDIATE');
  try {
    for (const r of rows) {
      if (r.last_x == null || r.last_y == null) continue;
      const old = innermost(before, r.last_x, r.last_y);
      const next = old && now.find(a => a[0] === old[0]);
      if (old && next && same(old, next) && freeIn(old[0], r.last_x, r.last_y)) continue;
      let tile: [number, number] | null = null;
      if (old && next) {
        // The same spot in the area, relatively, and from there the nearest free tile in it.
        const tx = next[2] + Math.floor(((r.last_x - old[2]) + 0.5) / old[4] * next[4]);
        const ty = next[3] + Math.floor(((r.last_y - old[3]) + 0.5) / old[5] * next[5]);
        let best = Infinity;
        for (let y = next[3]; y < next[3] + next[5]; y++) for (let x = next[2]; x < next[2] + next[4]; x++) {
          const d = Math.abs(x - tx) + Math.abs(y - ty);
          if (d < best && freeIn(next[0], x, y)) { best = d; tile = [x, y]; }
        }
      }
      position.run(tile?.[0] ?? null, tile?.[1] ?? null, r.id);
      if (tile) done.moved++; else done.cleared++;
    }
    for (const r of rows) {
      const id = r.desk_area_id;
      if (id == null || byId.get(id)?.kind === 'desk') continue;
      // The team is what the desk lay in on the old plan: an area of the same id on the new one.
      const team = before.find(a => a[0] === id)?.[6] ?? null;
      const free = team == null ? undefined : layout.areas.find(a => a.kind === 'desk' && a.parent === team && !taken.has(a.id));
      taken.delete(id);
      if (free) { taken.add(free.id); desk.run(free.id, r.id); done.desksMoved.push([r.id, id, free.id]); }
      else { desk.run(null, r.id); done.desksFreed.push([r.id, id]); }
    }
    for (const [member, from, to] of done.desksMoved) db.audit('', 'layout.deskMoved', member, JSON.stringify({ from, to }));
    for (const [member, from] of done.desksFreed) db.audit('', 'layout.deskGone', member, JSON.stringify({ desk: from }));
    db.setSetting(LAYOUT_SETTING, text);
    db.sql.exec('COMMIT');
  } catch (err) {
    try { db.sql.exec('ROLLBACK'); } catch { /* nothing was open any more */ }
    throw err;
  }
  return done;
}
