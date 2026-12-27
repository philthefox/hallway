import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FEIERABEND_UNDO_MS, WALK_OUT_MS, compileFloor, entranceDoor, isClockTime, isWalkable, minutesOf, officeFriday, afterThreshold, type Layout } from '@vo/shared';
import { Db } from './db.ts';
import { SpaceRuntime, makeConn, type Conn } from './runtime.ts';
import { HALL } from './testkit-spots.ts';

const layout = JSON.parse(readFileSync(new URL('../../../maps/fixtures/test-office.layout.json', import.meta.url), 'utf8')) as Layout;
const HOUR = 3_600_000;
/** 10:00 office time (Berlin, winter) on a Monday. */
const MORNING = Date.parse('2026-12-28T09:00:00Z');
/** 19:00 office time, the same day. */
const EVENING = Date.parse('2026-12-28T18:00:00Z');

describe('the clock of "Feierabend"', () => {
  it('reads the evening threshold, the office day and Friday in the office time zone', () => {
    expect(isClockTime('18:00')).toBe(true);
    expect(isClockTime('24:00')).toBe(false);
    expect(isClockTime('8:00')).toBe(false);
    expect(minutesOf('18:30')).toBe(18 * 60 + 30);
    expect(minutesOf(undefined)).toBe(18 * 60);
    expect(afterThreshold('Europe/Berlin', '18:00', MORNING)).toBe(false);
    expect(afterThreshold('Europe/Berlin', '18:00', EVENING)).toBe(true);
    // After midnight, before the night reset: still the evening of the day before.
    expect(afterThreshold('Europe/Berlin', '18:00', Date.parse('2026-12-29T01:30:00Z'))).toBe(true);
    expect(officeFriday('Europe/Berlin', Date.parse('2027-01-01T17:00:00Z'))).toBe(true);
    expect(officeFriday('Europe/Berlin', MORNING)).toBe(false);
  });
  it('finds the entrance door of the office, on a tile one can stand on', () => {
    const door = entranceDoor(layout.areas)!;
    expect(door).not.toBeNull();
    expect(isWalkable(compileFloor(layout), door[0], door[1])).toBe(true);
  });
});

describe('"Feierabend"', () => {
  let db: Db, runtime: SpaceRuntime, id: string;
  const rt = () => runtime as any;
  const person = (name: string) => db.createMembership(db.createUser({ provider: 'entra', tenant_id: 't', subject: name.toLowerCase(), email: '', name }).id, 'member', null).id;
  const open = (who = id, hello: Partial<Conn> = {}): Conn => { const c = Object.assign(makeConn(who, () => {}, () => {}), hello); expect(runtime.attach(c)).toBe(true); return c; };
  const member = (who = id) => runtime.member(who)!;
  const place = (who: string, [x, y]: [number, number]) => { rt().set('member', who, 'x', x); rt().set('member', who, 'y', y); };
  /** Lets the office run for a while, a page kept alive. */
  const run = (ms: number, conn?: Conn) => { for (let t = 0; t < ms; t += 500) { if (conn) conn.lastSeen = Date.now(); vi.advanceTimersByTime(500); } };
  const start = (at: number) => {
    vi.useFakeTimers({ now: at, toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    db = new Db(':memory:');
    id = person('Ada');
    runtime = new SpaceRuntime(db, layout, 'test');
    runtime.start();
    runtime.settlePresence();
  };
  afterEach(() => { runtime.stop(); db.close(); vi.useRealTimers(); });

  it('by hand: the figure walks out through the door in six seconds at most, then is gone and shown as "Feierabend"', () => {
    start(MORNING);
    const conn = open();
    place(id, HALL.at(6, 0));
    runtime.handleAct(conn, 1, 'presence.feierabend', {});
    expect(member().online).toBe(true);
    expect(conn.viewer).toBe(true);
    run(WALK_OUT_MS + 1000, conn);
    const door = entranceDoor(layout.areas)!;
    expect(member()).toMatchObject({ online: false, off: 'feierabend', x: door[0], y: door[1] });
  });

  it('can be undone within ten seconds: back on the tile, do not disturb kept, be right back not; not after', () => {
    start(MORNING);
    const conn = open();
    place(id, HALL.at(6, 0));
    runtime.handleAct(conn, 1, 'presence.setBusy', { busy: true });
    runtime.handleAct(conn, 2, 'presence.feierabend', {});
    run(WALK_OUT_MS + 1000, conn);
    expect(member().online).toBe(false);
    runtime.handleAct(conn, 3, 'presence.undo', {});
    expect(member()).toMatchObject({ online: true, status: 'busy', off: null, x: HALL.at(6, 0)[0], y: HALL.at(6, 0)[1] });
    expect(conn.viewer).toBe(false);
    runtime.handleAct(conn, 4, 'presence.setBrb', { brb: true });
    runtime.handleAct(conn, 5, 'presence.feierabend', {});
    run(1000, conn);
    runtime.handleAct(conn, 6, 'presence.undo', {});
    expect(member()).toMatchObject({ online: true, status: 'active' });
    runtime.handleAct(conn, 7, 'presence.feierabend', {});
    run(FEIERABEND_UNDO_MS + 1000, conn);
    runtime.handleAct(conn, 8, 'presence.undo', {});
    expect(member().online).toBe(false);
  });

  it('"Ich bin wieder da" on the way out ends the walk where it is', () => {
    start(MORNING);
    const conn = open();
    place(id, HALL.at(6, 0));
    runtime.handleAct(conn, 1, 'presence.feierabend', {});
    run(1000, conn);
    runtime.handleAct(conn, 2, 'presence.back', {});
    run(WALK_OUT_MS + 1000, conn);
    expect(member()).toMatchObject({ online: true, off: null });
  });

  it('an automatic leave is "Feierabend" only at or after the evening threshold; the night is "Nicht da"', () => {
    start(MORNING);
    runtime.takeOut(id, 'teams');
    expect(member().off).toBeNull();
    const ben = person('Ben');
    open(ben);
    vi.setSystemTime(EVENING);
    runtime.takeOut(ben, 'teams');
    expect(member(ben).off).toBe('feierabend');
    // The threshold is the owners' to set.
    runtime.setFeierabendFrom('owner', '20:00');
    expect(runtime.store.get('space', 'main')!.feierabendFrom).toBe('20:00');
  });

  it('in the evening an hour away in Teams without a page in front of them takes them out; not with the switch off, not before the threshold', () => {
    start(EVENING);
    const ben = person('Ben'), cleo = person('Cleo');
    for (const who of [id, ben, cleo]) { runtime.noteAvailability(who, 'Available'); runtime.detach(open(who)); }
    runtime.noteAvailability(id, 'Away');
    runtime.noteAvailability(ben, 'Available');
    vi.advanceTimersByTime(59 * 60_000);
    expect(member().online).toBe(true);
    vi.advanceTimersByTime(2 * 60_000);
    expect(member()).toMatchObject({ online: false, off: 'feierabend' });
    expect(runtime.offOf(id)?.reason).toBe('away');
    expect(member(ben).online).toBe(true);
    runtime.setSwitch('owner', 'feierabendAway', false);
    runtime.noteAvailability(cleo, 'Away');
    vi.advanceTimersByTime(2 * HOUR);
    expect(member(cleo).online).toBe(true);
  });

  it('the first arrival of the day comes in at the door and walks to the desk', () => {
    vi.useFakeTimers({ now: MORNING, toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    db = new Db(':memory:');
    id = person('Ada');
    const taken = new Set((db.sql.prepare('SELECT desk_area_id AS d FROM memberships WHERE desk_area_id IS NOT NULL').all() as { d: number }[]).map(r => r.d));
    const desk = [...compileFloor(layout).deskSeats.keys()].find(d => !taken.has(d) && !layout.areas.find(a => a.id === d)?.owner)!;
    db.saveDesk(id, desk);
    db.sql.prepare('UPDATE memberships SET last_x = 30, last_y = 40, last_seen_at = ? WHERE id = ?').run(MORNING - 20 * HOUR, id);
    runtime = new SpaceRuntime(db, layout, 'test');
    runtime.start();
    const conn = open();
    const door = entranceDoor(layout.areas)!;
    expect([member().x, member().y]).toEqual(door);
    run(WALK_OUT_MS + 1000, conn);
    const seat = compileFloor(layout).deskSeats.get(desk)!;
    expect(member()).toMatchObject({ x: seat[0], y: seat[1], seated: true });
  });

  it('a page that asked for less motion is at the desk at once', () => {
    vi.useFakeTimers({ now: MORNING, toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    db = new Db(':memory:');
    id = person('Ada');
    const taken = new Set((db.sql.prepare('SELECT desk_area_id AS d FROM memberships WHERE desk_area_id IS NOT NULL').all() as { d: number }[]).map(r => r.d));
    const desk = [...compileFloor(layout).deskSeats.keys()].find(d => !taken.has(d) && !layout.areas.find(a => a.id === d)?.owner)!;
    db.saveDesk(id, desk);
    db.sql.prepare('UPDATE memberships SET last_x = 30, last_y = 40, last_seen_at = ? WHERE id = ?').run(MORNING - 20 * HOUR, id);
    runtime = new SpaceRuntime(db, layout, 'test');
    runtime.start();
    open(id, { still: true });
    const seat = compileFloor(layout).deskSeats.get(desk)!;
    expect(member()).toMatchObject({ x: seat[0], y: seat[1], seated: true });
  });
});
