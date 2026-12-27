/** What happens to a database from before connecting Teams was a recorded choice. */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { Db } from './db.ts';

describe('a database from before Teams was opt-in', () => {
  it('keeps the connections people asked for, ends the ones made for them, and keeps a disconnect', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'vo-db-')), 'old.sqlite');
    // The tables as the first version made them.
    const old = new DatabaseSync(path);
    old.exec(`
      CREATE TABLE users (id TEXT PRIMARY KEY, provider TEXT NOT NULL, tenant_id TEXT NOT NULL DEFAULT '', subject TEXT NOT NULL, email TEXT NOT NULL DEFAULT '', name TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE (provider, tenant_id, subject));
      CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL);
      CREATE TABLE memberships (id TEXT PRIMARY KEY, user_id TEXT NOT NULL UNIQUE, role TEXT NOT NULL, desk_area_id INTEGER UNIQUE, outfit_json TEXT NOT NULL, status_text TEXT NOT NULL DEFAULT '', last_x INTEGER, last_y INTEGER, last_dir INTEGER NOT NULL DEFAULT 0, last_seen_at INTEGER NOT NULL DEFAULT 0, admitted INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE graph_tokens (user_id TEXT PRIMARY KEY, refresh TEXT NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE audit (id INTEGER PRIMARY KEY AUTOINCREMENT, actor_id TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, at INTEGER NOT NULL);
    `);
    const person = (id: string, token: boolean, ...actions: string[]) => {
      old.prepare("INSERT INTO users (id, provider, subject, name, created_at) VALUES (?, 'entra', ?, ?, 0)").run(id, id, id);
      old.prepare("INSERT INTO memberships (id, user_id, role, outfit_json) VALUES (?, ?, 'member', '{}')").run(`m-${id}`, id);
      if (token) old.prepare("INSERT INTO graph_tokens (user_id, refresh, updated_at) VALUES (?, 'x', 0)").run(id);
      for (const a of actions) old.prepare("INSERT INTO audit (actor_id, action, target, at) VALUES (?, ?, '', 0)").run(`m-${id}`, a);
    };
    person('asked', true, 'teams.connect');
    person('asked-twice', true, 'teams.connect', 'teams.disconnect', 'teams.connect');
    // Connected by opening the office inside Teams, never asked.
    person('never-asked', true);
    // Disconnected, and connected again by the office inside Teams all the same.
    person('said-no', true, 'teams.connect', 'teams.disconnect');
    person('disconnected', false, 'teams.connect', 'teams.disconnect');
    person('untouched', false);
    old.close();

    const db = new Db(path);
    const choices = Object.fromEntries((db.sql.prepare('SELECT id, teams_choice FROM users').all() as any[]).map(r => [r.id, r.teams_choice]));
    expect(choices).toEqual({ asked: 'on', 'asked-twice': 'on', 'never-asked': 'unset', 'said-no': 'off', disconnected: 'off', untouched: 'unset' });
    expect(db.graphTokenUsers().sort()).toEqual(['asked', 'asked-twice']);
    expect(db.getUser('asked')!.teams_choice).toBe('on');
    db.close();
    // Opening it again changes nothing more.
    const again = new Db(path);
    again.setTeamsChoice('untouched', 'on');
    again.close();
    const third = new Db(path);
    expect(third.getUser('untouched')!.teams_choice).toBe('on');
    expect(third.graphTokenUsers().sort()).toEqual(['asked', 'asked-twice']);
    expect(third.alive()).toBe(true);
    third.close();
  });
});

describe('the bookings made here for later days', () => {
  it('are kept until they are over or deleted, and go with the account of whoever made them', () => {
    const db = new Db(':memory:');
    for (const id of ['ada', 'ben']) {
      db.sql.prepare("INSERT INTO users (id, provider, subject, name, created_at) VALUES (?, 'entra', ?, ?, 0)").run(id, id, id);
      db.sql.prepare("INSERT INTO memberships (id, user_id, role, outfit_json) VALUES (?, ?, 'member', '{}')").run(`m-${id}`, id);
    }
    const row = (id: string, user: string, end: number) => ({ id, key: `k|${id}`, area_id: 3, user_id: user, graph_id: `ev-${id}`, room: 'pending', start_at: end - 1000, end_at: end });
    db.saveOfficeBooking(row('a', 'ada', 5000)); db.saveOfficeBooking(row('b', 'ben', 6000)); db.saveOfficeBooking(row('over', 'ada', 1000));
    // Saved again, it is the same booking with what changed.
    db.saveOfficeBooking({ ...row('a', 'ada', 5000), room: 'accepted' });
    expect(db.officeBookings(2000)).toEqual([{ ...row('a', 'ada', 5000), room: 'accepted' }, row('b', 'ben', 6000)]);
    expect(db.sql.prepare('SELECT COUNT(*) AS n FROM office_bookings').get()).toEqual({ n: 2 });
    db.deleteMember('m-ada');
    expect(db.officeBookings(2000).map(r => r.id)).toEqual(['b']);
    db.deleteOfficeBooking('b');
    expect(db.officeBookings(2000)).toEqual([]);
    db.close();
  });
});

describe('a step of the database inside another', () => {
  const open = () => new Db(join(mkdtempSync(join(tmpdir(), 'vo-tx-')), 'office.sqlite'));
  it('is undone alone when it fails and the outer step goes on, and kept with the outer step', () => {
    const db = open();
    db.tx(() => {
      db.setSetting('outer', 'yes');
      expect(() => db.tx(() => { db.setSetting('inner', 'failed'); throw new Error('inner'); })).toThrow('inner');
      db.tx(() => db.setSetting('inner2', 'kept'));
    });
    expect([db.setting('outer'), db.setting('inner'), db.setting('inner2')]).toEqual(['yes', undefined, 'kept']);
  });
  it('is undone with the outer step when that fails, though it succeeded', () => {
    const db = open();
    expect(() => db.tx(() => { db.tx(() => db.setSetting('inner', 'done')); throw new Error('outer'); })).toThrow('outer');
    expect(db.setting('inner')).toBeUndefined();
    // And the next step starts afresh.
    db.tx(() => db.setSetting('after', 'ok'));
    expect(db.setting('after')).toBe('ok');
  });
});
