import { existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compileFloor, isWalkable, roomAt, type Layout } from '@vo/shared';
import { Db } from './db.ts';
import { LEGACY_AREAS } from './layout-legacy.ts';
import { LAYOUT_SETTING, migrateLayout, readSnapshot, snapshotOf } from './layout-migration.ts';
import { LAYOUT } from './testkit-spots.ts';

const freshDb = () => new Db(join(mkdtempSync(join(tmpdir(), 'vo-migrate-')), 'office.db'));
const dbIn = () => { const dir = mkdtempSync(join(tmpdir(), 'vo-migrate-')); return { dir, db: new Db(join(dir, 'office.db')) }; };
const legacy = (id: number) => LEGACY_AREAS.find(a => a[0] === id)!;
let n = 0;
const member = (db: Db, desk: number | null, at?: [number, number]) => {
  const user = db.createUser({ provider: 'dev', tenant_id: '', subject: `s${++n}`, email: '', name: `P${n}` });
  const m = db.createMembership(user.id, 'member', desk);
  if (at) db.savePosition(m.id, at[0], at[1], 0);
  return m.id;
};
const row = (db: Db, id: string) => db.member(id)!;

describe('carrying the database over to a redrawn floor plan', () => {
  it('notes the plan of a new database and changes nothing', () => {
    const db = freshDb();
    const a = member(db, 11);
    expect(migrateLayout(db, LAYOUT)).toBeNull();
    expect(db.setting(LAYOUT_SETTING)).toBe(JSON.stringify(snapshotOf(LAYOUT)));
    expect(row(db, a).desk_area_id).toBe(11);
    // And the next start finds it in line.
    expect(migrateLayout(db, LAYOUT)).toBeNull();
  });

  it('reads the positions of a database from before against the plan before the Gather drawing', () => {
    const db = freshDb();
    const floor = compileFloor(LAYOUT);
    // In the old Cedar (4,16 6x6), in the middle of the old Zelkova, and on a tile of the old plan in no area.
    const [cx, cy] = legacy(3).slice(2) as number[];
    const [zx, zy, zw, zh] = legacy(41).slice(2) as number[];
    const inCedar = member(db, 11, [cx + 2, cy + 2]);
    const inZelkova = member(db, null, [zx + (zw >> 1), zy + (zh >> 1)]);
    const nowhere = member(db, 12, [0, 0]);
    const done = migrateLayout(db, LAYOUT, { legacy: true })!;
    expect(done).toMatchObject({ moved: 2, cleared: 1, desksMoved: [], desksFreed: [] });
    for (const [id, room] of [[inCedar, 3], [inZelkova, 41]] as const) {
      const r = row(db, id);
      expect(isWalkable(floor, r.last_x!, r.last_y!)).toBe(true);
      expect(roomAt(floor, r.last_x!, r.last_y!)?.id).toBe(room);
    }
    expect([row(db, nowhere).last_x, row(db, nowhere).last_y]).toEqual([null, null]);
    // The desks kept their ids, and with them their people.
    expect([row(db, inCedar).desk_area_id, row(db, nowhere).desk_area_id]).toEqual([11, 12]);
  });

  it('assumes the plan before the Gather drawing only for the office\'s own map', () => {
    const db = freshDb();
    const [cx, cy] = legacy(3).slice(2) as number[];
    const a = member(db, 11, [cx + 2, cy + 2]);
    // Another map (LAYOUT_PATH): nothing is known about the plan before, nothing is moved, and the plan is noted.
    expect(migrateLayout(db, LAYOUT)).toBeNull();
    expect([row(db, a).last_x, row(db, a).last_y]).toEqual([cx + 2, cy + 2]);
    expect(db.setting(LAYOUT_SETTING)).toBe(JSON.stringify(snapshotOf(LAYOUT)));
  });

  it('counts a stored plan it cannot read as missing, says so, and starts all the same', () => {
    for (const broken of ['[[1,"room",0,0', '{"areas":[]}', '[[1,"hall",0,0,4,4,null]]', '[["1","room",0,0,4,4,null]]']) {
      expect(readSnapshot(broken), broken).toBeNull();
      const db = freshDb();
      const [cx, cy] = legacy(3).slice(2) as number[];
      member(db, 11, [cx + 2, cy + 2]);
      db.setSetting(LAYOUT_SETTING, broken);
      const warned: string[] = [];
      expect(migrateLayout(db, LAYOUT, { legacy: true, warn: m => warned.push(m) })).toMatchObject({ moved: 1 });
      expect(warned).toEqual([`the setting ${LAYOUT_SETTING} cannot be read, and counts as missing`]);
      expect(db.setting(LAYOUT_SETTING)).toBe(JSON.stringify(snapshotOf(LAYOUT)));
    }
    expect(readSnapshot(JSON.stringify(LEGACY_AREAS))).toEqual(LEGACY_AREAS);
  });

  it('copies the database next to itself before it moves anything, and only then', () => {
    const { dir, db } = dbIn();
    // A quote in the name: the path is a parameter of `VACUUM INTO`, never part of the statement.
    const backupTo = join(dir, "office's.db.before-layout");
    // A new database: nothing to move, no copy.
    expect(migrateLayout(db, LAYOUT, { legacy: true, backupTo })).toBeNull();
    expect(existsSync(backupTo)).toBe(false);
    // In line with the plan: no copy either.
    member(db, 11, [5, 5]);
    expect(migrateLayout(db, LAYOUT, { legacy: true, backupTo })).toBeNull();
    expect(existsSync(backupTo)).toBe(false);
    // The plan changed: a whole copy of the database as it was, with the position not yet moved.
    const fewer: Layout = { ...LAYOUT, areas: LAYOUT.areas.filter(a => a.id !== 49) };
    expect(migrateLayout(db, fewer, { legacy: true, backupTo })).not.toBeNull();
    const copy = new Db(backupTo);
    expect(copy.setting(LAYOUT_SETTING)).toBe(JSON.stringify(snapshotOf(LAYOUT)));
    expect(copy.allMembers()).toHaveLength(1);
    expect(readdirSync(dir).filter(n => n.endsWith('.tmp'))).toEqual([]);
  });

  it('keeps a position that is still free in an area that did not move', () => {
    const db = freshDb();
    migrateLayout(db, LAYOUT);
    const floor = compileFloor(LAYOUT);
    const lobby = LAYOUT.areas.find(a => a.id === 1)!;
    const [x, y] = floor.spawnTiles.find(([x, y]) => x > lobby.x && y > lobby.y)!;
    const a = member(db, null, [x, y]);
    // Only another area changed.
    const moved: Layout = { ...LAYOUT, areas: LAYOUT.areas.map(r => r.id === 8 ? { ...r, name: 'Zen' } : r) };
    expect(migrateLayout(db, moved)).toBeNull();
    const shifted: Layout = { ...LAYOUT, areas: LAYOUT.areas.filter(r => r.id !== 49) };
    expect(migrateLayout(db, shifted)).toMatchObject({ moved: 0, cleared: 0 });
    expect([row(db, a).last_x, row(db, a).last_y]).toEqual([x, y]);
  });

  it('gives a desk that is gone a free desk of the same team, or nobody, with a line for the owners', () => {
    const db = freshDb();
    migrateLayout(db, LAYOUT);
    const garnet = LAYOUT.areas.filter(a => a.kind === 'desk' && a.parent === 10).map(a => a.id);
    // Everyone of Garnet has a desk but the last one, which nobody has.
    const people = garnet.slice(0, -1).map(d => member(db, d));
    const fewer: Layout = { ...LAYOUT, areas: LAYOUT.areas.filter(a => a.id !== garnet[0] && a.id !== garnet[1]) };
    const done = migrateLayout(db, fewer)!;
    expect(done.desksMoved).toEqual([[people[0], garnet[0], garnet.at(-1)]]);
    expect(done.desksFreed).toEqual([[people[1], garnet[1]]]);
    expect([row(db, people[0]).desk_area_id, row(db, people[1]).desk_area_id]).toEqual([garnet.at(-1), null]);
    const lines = db.sql.prepare("SELECT actor_id, action, target, detail FROM audit WHERE action LIKE 'layout.%' ORDER BY id").all();
    expect(lines).toEqual([
      { actor_id: '', action: 'layout.deskMoved', target: people[0], detail: JSON.stringify({ from: garnet[0], to: garnet.at(-1) }) },
      { actor_id: '', action: 'layout.deskGone', target: people[1], detail: JSON.stringify({ desk: garnet[1] }) },
    ]);
  });
});
