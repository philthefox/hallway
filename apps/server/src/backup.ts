/**
 * Copies of the database. SQLite writes a whole, consistent copy with `VACUUM INTO` while the
 * office runs: it reads under a snapshot, so nobody has to stop for it. Copying the file itself is
 * no backup, because the latest changes are in the `-wal` file next to it.
 *
 * Two ways to it: `pnpm backup` (backup-cli.ts), from a shell next to the database, and the server
 * itself once a day when BACKUP_DIR is set (`DailyBackup`). Both write
 * `office-<date>-<time>.sqlite` into a folder and keep the newest few.
 *
 * A copy holds everything the database holds: accounts, the encrypted Teams connections, the
 * record of who did what. It belongs somewhere only the operator reaches, and a copy on the disk
 * of the database is lost with that disk: it helps against a mistake, not against losing the volume.
 *
 * A copy counts only once it is whole. It is written under a name of its own (`….sqlite.tmp`),
 * opened and checked (`PRAGMA integrity_check`), and only then given its name. What failed on the
 * way is removed, is never "the newest copy" and never one of the kept ones, and no good copy is
 * deleted before the new one stands.
 */
import { mkdirSync, readdirSync, renameSync, rmSync, statSync, statfsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const NAME = /^office-(\d{8})-(\d{6})\.sqlite$/;
/** A copy that is being written, or that a run which was cut short left behind. */
const UNFINISHED = /^office-\d{8}-\d{6}\.sqlite\.tmp$/;
const stamp = (now: number) => new Date(now).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
/** When a copy was made, from its name (UTC). */
const madeAt = (name: string): number => {
  const m = NAME.exec(name)!;
  return Date.UTC(+m[1].slice(0, 4), +m[1].slice(4, 6) - 1, +m[1].slice(6, 8), +m[2].slice(0, 2), +m[2].slice(2, 4), +m[2].slice(4, 6));
};

/** The copies in a folder, newest first. Only files this module named: nothing else in the folder is ever touched. */
export function backups(dir: string): { name: string; path: string; at: number }[] {
  let names: string[] = [];
  try { names = readdirSync(dir); } catch { /* no folder yet: no copies */ }
  return names.filter(n => NAME.test(n)).map(name => ({ name, path: join(dir, name), at: madeAt(name) })).sort((a, b) => b.at - a.at || b.name.localeCompare(a.name));
}

/** No copy was made, and nothing is wrong with the database: there is not enough room for one. */
export class BackupSkipped extends Error {
  constructor(readonly free: number, readonly needed: number) {
    super(`not enough free space for a copy: ${free} bytes free, ${needed} wanted (twice the size of the database)`);
  }
}

/** How a copy is made and what it has room in. Replaced in tests: a disk cannot be filled or broken on demand. */
export interface BackupMeans {
  /** Writes a whole copy of the database to `path`. */
  copy(sql: DatabaseSync, path: string): void;
  /** Bytes free for this process on the volume of `dir`, or null when that cannot be told. */
  free(dir: string): number | null;
}
const MEANS: BackupMeans = {
  copy: (sql, path) => { sql.prepare('VACUUM INTO ?').run(path); },
  free: dir => { try { const s = statfsSync(dir); return Number(s.bavail) * Number(s.bsize); } catch { return null; } },
};

/** What `PRAGMA integrity_check` says about the file at `path`: 'ok', or what is wrong with it. */
function checked(path: string): string {
  let copy: DatabaseSync | undefined;
  try {
    copy = new DatabaseSync(path, { readOnly: true });
    const rows = copy.prepare('PRAGMA integrity_check').all() as { integrity_check: string }[];
    return rows.length === 1 && rows[0].integrity_check === 'ok' ? 'ok' : rows.map(r => r.integrity_check).join('; ').slice(0, 200) || 'no answer';
  } catch (err) { return String((err as Error)?.message ?? err); } finally { try { copy?.close(); } catch { /* was never open */ } }
}

/**
 * Writes a copy of the database `sql` is open on into `dir` and removes all but the newest `keep`.
 * Throws when the copy could not be written or is not whole (the folder cannot be made, the disk
 * is full, the database is held, the file does not pass the check): then nothing of it is left and
 * nothing else is removed either. Throws `BackupSkipped` when the volume has less room than twice
 * the size of the database: a copy that fills the disk the database lives on does more harm than none.
 */
export function backupDatabase(sql: DatabaseSync, dir: string, keep: number, now = Date.now(), means: BackupMeans = MEANS): { path: string; bytes: number; removed: string[] } {
  mkdirSync(dir, { recursive: true });
  // What an earlier run left half-written (the process was stopped in the middle) is nobody's copy.
  for (const name of readdirSync(dir)) if (UNFINISHED.test(name)) rmSync(join(dir, name), { force: true });
  const size = (sql.prepare('PRAGMA page_count').get() as { page_count: number }).page_count * (sql.prepare('PRAGMA page_size').get() as { page_size: number }).page_size;
  const free = means.free(dir);
  if (free !== null && free < 2 * size) throw new BackupSkipped(free, 2 * size);
  const path = join(dir, `office-${stamp(now)}.sqlite`), unfinished = `${path}.tmp`;
  try {
    means.copy(sql, unfinished);
    const state = checked(unfinished);
    if (state !== 'ok') throw new Error(`the copy is not a whole database and was removed: ${state}`);
    // Two copies in one second: the second takes the place of the first, in one step, once it is known to be good.
    renameSync(unfinished, path);
  } catch (err) {
    rmSync(unfinished, { force: true });
    throw err;
  }
  const removed: string[] = [];
  // Copies whose name is from the future are nobody's newest: they neither count among the kept ones nor push the copy just made out.
  for (const old of backups(dir).filter(copy => copy.at <= now + 300000).slice(Math.max(1, keep))) { rmSync(old.path, { force: true }); removed.push(old.name); }
  return { path, bytes: statSync(path).size, removed };
}

/** The same for a database file, opened for the copy only. For the command line. */
export function backupFile(dbPath: string, dir: string, keep: number, now = Date.now(), means?: BackupMeans): ReturnType<typeof backupDatabase> {
  // Fails here, not with an empty copy, when there is no database at that path.
  statSync(dbPath);
  const sql = new DatabaseSync(dbPath);
  try {
    sql.exec('PRAGMA busy_timeout = 10000');
    return backupDatabase(sql, dir, keep, now, means);
  } finally { sql.close(); }
}

/**
 * A copy a day, from inside the server. `check` is called now and then (at start and every hour):
 * it makes a copy when the newest one in the folder is older than a day, so a restart neither
 * skips a day nor makes a copy too many. While the copy is written, the office waits: for a
 * database of an office that is well under a second.
 */
export class DailyBackup {
  /** The clock. Replaced in tests. */
  now: () => number = Date.now;
  /** How a copy is made. Replaced in tests. */
  means: BackupMeans | undefined;
  constructor(private sql: DatabaseSync, private dir: string, private keep: number, private note: (action: string, fields: Record<string, unknown>) => void) {}

  /** Never throws: it runs from a timer. What went wrong is one line in the log, and the next hour tries again. */
  check(): boolean {
    try {
      // A copy whose name says it is from the future (a clock that was wrong once, a file someone put
      // there) says nothing about today: it must not keep the office from making copies until then.
      const now = this.now(), newest = backups(this.dir).find(copy => copy.at <= now + 300000);
      if (newest && now - newest.at < 86400000) return false;
      const made = backupDatabase(this.sql, this.dir, this.keep, now, this.means);
      this.note('backup.made', { file: made.path.slice(made.path.lastIndexOf('/') + 1), bytes: made.bytes, removed: made.removed.length });
      return true;
    } catch (err) {
      // Not made for want of room: said plainly, as what it is. The copies that exist stay, and the next hour looks again.
      if (err instanceof BackupSkipped) { try { this.note('backup.skipped', { reason: err.message, free: err.free, needed: err.needed }); } catch { /* the log is not what this is about */ } return false; }
      try { this.note('backup.failed', { reason: String((err as Error)?.message ?? err).slice(0, 200) }); } catch { /* the log is not what this is about */ }
      return false;
    }
  }
}
