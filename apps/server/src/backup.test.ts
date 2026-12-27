/** Copies of the database: that a copy is whole, how many are kept, and when the server makes one by itself. */
import { existsSync, mkdtempSync, readdirSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { BackupSkipped, DailyBackup, backupDatabase, backupFile, backups, type BackupMeans } from './backup.ts';
import { TestClient, startServer } from './testkit.ts';

const HOUR = 3600000;
const T0 = Date.UTC(2026, 11, 22, 3, 4, 5);
const folder = () => mkdtempSync(join(tmpdir(), 'vo-backup-'));
const source = () => {
  const path = join(folder(), 'office.sqlite');
  const sql = new DatabaseSync(path);
  sql.exec("PRAGMA journal_mode = WAL; CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('one'), ('two')");
  return { path, sql };
};

describe('a copy of the database', () => {
  it('is a whole database under a name with the date, and only the newest few are kept', () => {
    const { sql } = source(), dir = join(folder(), 'not', 'there', 'yet');
    const first = backupDatabase(sql, dir, 3, T0);
    expect(first.path).toBe(join(dir, 'office-20261222-030405.sqlite'));
    expect(first.bytes).toBeGreaterThan(0);
    expect(first.removed).toEqual([]);
    // What was written after the copy is not in it. What was there is, also what only the -wal file held.
    sql.exec("INSERT INTO t VALUES ('three')");
    const copy = new DatabaseSync(first.path);
    expect(copy.prepare('SELECT v FROM t ORDER BY rowid').all()).toEqual([{ v: 'one' }, { v: 'two' }]);
    expect(copy.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
    copy.close();
    // Other files in the folder are nobody's to delete.
    writeFileSync(join(dir, 'notes.txt'), 'keep me');
    writeFileSync(join(dir, 'office-old.sqlite'), 'not one of ours');
    for (let day = 1; day <= 3; day++) backupDatabase(sql, dir, 3, T0 + day * 24 * HOUR);
    expect(backups(dir).map(b => b.name)).toEqual(['office-20261225-030405.sqlite', 'office-20261224-030405.sqlite', 'office-20261223-030405.sqlite']);
    expect(readdirSync(dir).sort()).toEqual(['notes.txt', 'office-20261223-030405.sqlite', 'office-20261224-030405.sqlite', 'office-20261225-030405.sqlite', 'office-old.sqlite']);
    expect(backupDatabase(sql, dir, 1, T0 + 5 * 24 * HOUR).removed.sort()).toEqual(['office-20261223-030405.sqlite', 'office-20261224-030405.sqlite', 'office-20261225-030405.sqlite']);
    // Twice in one second: the second copy stands in for the first.
    sql.exec("INSERT INTO t VALUES ('four')");
    const again = backupDatabase(sql, dir, 1, T0 + 5 * 24 * HOUR);
    expect(backups(dir)).toHaveLength(1);
    const latest = new DatabaseSync(again.path);
    expect(latest.prepare('SELECT count(*) AS n FROM t').get()).toEqual({ n: 4 });
    latest.close();
    sql.close();
  });

  it('is made from the command line of a database that is in use, and fails loudly when there is none', () => {
    const { path, sql } = source(), dir = folder();
    const made = backupFile(path, dir, 7, T0);
    expect(existsSync(made.path)).toBe(true);
    sql.close();
    const missing = join(folder(), 'nothing.sqlite');
    expect(() => backupFile(missing, dir, 7, T0)).toThrow(/ENOENT/);
    expect(existsSync(missing)).toBe(false);
    expect(backups(dir)).toHaveLength(1);
  });
});

describe('a copy that did not come out whole', () => {
  const vacuum: BackupMeans['copy'] = (sql, path) => { sql.prepare('VACUUM INTO ?').run(path); };
  const roomy = () => 1e12;
  /** Half a copy: the disk filled up, or the process was stopped, while it was written. */
  const cutShort: BackupMeans['copy'] = (sql, path) => { vacuum(sql, path); truncateSync(path, Math.floor(statSync(path).size / 2)); };
  const fill = (sql: DatabaseSync) => { sql.exec('BEGIN'); for (let i = 0; i < 2000; i++) sql.prepare('INSERT INTO t VALUES (?)').run(`row ${i} ${'x'.repeat(200)}`); sql.exec('COMMIT'); };

  it('is removed, is neither the newest nor one of the kept ones, and no good copy goes for it', () => {
    const { sql } = source(), dir = folder();
    fill(sql);
    const good = [backupDatabase(sql, dir, 2, T0), backupDatabase(sql, dir, 2, T0 + 24 * HOUR)].map(m => m.path.slice(dir.length + 1));
    expect(backups(dir).map(b => b.name)).toEqual([...good].reverse());
    // Cut short, not a database at all, and a copy that fails after it began to write.
    const failures: [BackupMeans['copy'], RegExp][] = [
      [cutShort, /not a whole database and was removed/],
      [(_sql, path) => writeFileSync(path, 'this is no database'), /not a whole database and was removed/],
      [(_sql, path) => { writeFileSync(path, 'SQLite format 3\0 and then the disk was full'); throw new Error('database or disk is full'); }, /disk is full/],
    ];
    failures.forEach(([copy, said], i) => {
      expect(() => backupDatabase(sql, dir, 2, T0 + (2 + i) * 24 * HOUR, { copy, free: roomy }), String(i)).toThrow(said);
      // Nothing of it is left, under no name, and both good copies are where they were.
      expect(readdirSync(dir).sort(), String(i)).toEqual([...good].sort());
      expect(backups(dir)[0].name).toBe(good[1]);
    });
    // The server's own look: the failure is one line, and because the newest good copy is two days old by then, the next look tries again.
    const lines: [string, Record<string, unknown>][] = [];
    const daily = new DailyBackup(sql, dir, 2, (action, fields) => { lines.push([action, fields]); });
    daily.now = () => T0 + 3 * 24 * HOUR;
    daily.means = { copy: cutShort, free: roomy };
    expect(daily.check()).toBe(false);
    expect(lines).toEqual([['backup.failed', { reason: expect.stringMatching(/not a whole database/) }]]);
    daily.means = undefined;
    expect(daily.check()).toBe(true);
    expect(backups(dir).map(b => b.name)).toEqual(['office-20261225-030405.sqlite', good[1]]);
    // Twice in one second, and the second one fails: the first one stands, untouched.
    const before = statSync(backups(dir)[0].path).size;
    expect(() => backupDatabase(sql, dir, 2, T0 + 3 * 24 * HOUR, { copy: cutShort, free: roomy })).toThrow();
    expect(statSync(backups(dir)[0].path).size).toBe(before);
    const kept = new DatabaseSync(backups(dir)[0].path);
    expect(kept.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
    kept.close();
    // What a run that was stopped in the middle left behind is cleared away by the next one, and never counted.
    writeFileSync(join(dir, 'office-20261226-030405.sqlite.tmp'), 'half');
    expect(backups(dir)).toHaveLength(2);
    backupDatabase(sql, dir, 2, T0 + 5 * 24 * HOUR);
    expect(readdirSync(dir).filter(n => !/^office-\d{8}-\d{6}\.sqlite$/.test(n))).toEqual([]);
    sql.close();
  });

  it('is not started where the volume has less room than twice the database, and says so in one clear line', () => {
    const { sql } = source(), dir = folder();
    fill(sql);
    const size = (sql.prepare('PRAGMA page_count').get() as any).page_count * (sql.prepare('PRAGMA page_size').get() as any).page_size;
    let copies = 0;
    const means = (free: number | null): BackupMeans => ({ copy: (s, path) => { copies++; vacuum(s, path); }, free: () => free });
    expect(() => backupDatabase(sql, dir, 3, T0, means(2 * size - 1))).toThrow(BackupSkipped);
    expect([copies, readdirSync(dir)]).toEqual([0, []]);
    const lines: [string, Record<string, unknown>][] = [];
    const daily = new DailyBackup(sql, dir, 3, (action, fields) => { lines.push([action, fields]); });
    daily.now = () => T0;
    daily.means = means(size);
    expect(daily.check()).toBe(false);
    expect(lines).toEqual([['backup.skipped', { reason: `not enough free space for a copy: ${size} bytes free, ${2 * size} wanted (twice the size of the database)`, free: size, needed: 2 * size }]]);
    // Just enough, or a volume that does not say how much it has: the copy is made.
    daily.means = means(2 * size);
    expect(daily.check()).toBe(true);
    expect(backupDatabase(sql, dir, 3, T0 + 24 * HOUR, means(null)).bytes).toBeGreaterThan(0);
    // And on a real disk the real question is asked and answered.
    expect(backupDatabase(sql, dir, 3, T0 + 48 * HOUR).bytes).toBeGreaterThan(0);
    expect([copies, backups(dir).length]).toEqual([2, 3]);
    sql.close();
  });
});

describe('the copy the server makes by itself', () => {
  it('is made once a day, whenever it is looked at, and a failure is one line', () => {
    const { sql } = source(), dir = folder();
    const lines: [string, Record<string, unknown>][] = [];
    const daily = new DailyBackup(sql, dir, 2, (action, fields) => { lines.push([action, fields]); });
    let now = T0;
    daily.now = () => now;
    expect(daily.check()).toBe(true);
    expect(lines).toEqual([['backup.made', { file: 'office-20261222-030405.sqlite', bytes: expect.any(Number), removed: 0 }]]);
    // Looked at every hour: nothing until a day has passed. A restart in between changes nothing, the folder is what counts.
    for (let h = 1; h < 24; h++) {
      now = T0 + h * HOUR;
      const restarted = new DailyBackup(sql, dir, 2, () => {});
      restarted.now = () => now;
      expect(restarted.check()).toBe(false);
    }
    expect(backups(dir)).toHaveLength(1);
    now = T0 + 24 * HOUR;
    expect(daily.check()).toBe(true);
    now = T0 + 48 * HOUR;
    expect(daily.check()).toBe(true);
    expect(backups(dir).map(b => b.name)).toEqual(['office-20261224-030405.sqlite', 'office-20261223-030405.sqlite']);
    expect(lines.at(-1)).toEqual(['backup.made', { file: 'office-20261224-030405.sqlite', bytes: expect.any(Number), removed: 1 }]);
    // A folder that cannot be made: said once per try, and nothing thrown into the timer.
    const blocked = join(dir, 'notes.txt');
    writeFileSync(blocked, 'a file where a folder should be');
    const failing = new DailyBackup(sql, join(blocked, 'sub'), 2, (action, fields) => { lines.push([action, fields]); });
    expect(failing.check()).toBe(false);
    expect(lines.at(-1)).toEqual(['backup.failed', { reason: expect.any(String) }]);
    sql.close();
  });

  it('is not held up by a copy whose name is from the future, and does not lose the new copy to it', () => {
    const { sql } = source(), dir = folder();
    // A clock that was wrong once left this behind: a copy "from" next year.
    writeFileSync(join(dir, 'office-20271222-030405.sqlite'), 'not looked at');
    const daily = new DailyBackup(sql, dir, 1, () => {});
    let now = T0;
    daily.now = () => now;
    expect(daily.check()).toBe(true);
    expect(backups(dir).map(b => b.name)).toEqual(['office-20271222-030405.sqlite', 'office-20261222-030405.sqlite']);
    // The day's copy stands: nothing more until a day has passed, then the next one, and the old one goes.
    now = T0 + HOUR;
    expect(daily.check()).toBe(false);
    now = T0 + 24 * HOUR;
    expect(daily.check()).toBe(true);
    expect(backups(dir).map(b => b.name)).toEqual(['office-20271222-030405.sqlite', 'office-20261223-030405.sqlite']);
    sql.close();
  });

  it('is off unless BACKUP_DIR is set, and with it one is made at start', async () => {
    const off = await startServer();
    expect(off.config.backup).toBeNull();
    expect(off.backup).toBeNull();
    await off.close();
    const dir = join(folder(), 'copies');
    const logged: any[] = [];
    const on = await startServer({ backup: { dir, keep: 2 }, log: true, logStream: { write: (line: string) => { logged.push(JSON.parse(line)); } } });
    try {
      await new TestClient(on.base).devLogin('Kept Person');
      expect(backups(dir)).toHaveLength(1);
      expect(logged.filter(l => l.audit === 'backup.made')).toMatchObject([{ removed: 0 }]);
      // The hourly look a day later makes the next one, with what happened since.
      on.backup!.now = () => Date.now() + 25 * HOUR;
      on.hourly();
      expect(backups(dir)).toHaveLength(2);
      const copy = new DatabaseSync(backups(dir)[0].path);
      expect(copy.prepare("SELECT name FROM users WHERE provider = 'dev'").all()).toEqual([{ name: 'Kept Person' }]);
      copy.close();
    } finally { await on.close(); }
  });
});
