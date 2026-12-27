import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OFFLINE_GRACE_MS, SETTLE_MS, type Layout } from '@vo/shared';
import { Db } from './db.ts';
import { NIGHT_RESET_HOUR, PRESENCE_WAIT_MS, RESTORE_PRESENT_MS, SIGNAL_CAP_MS, SpaceRuntime, holdOf, makeConn, officeDay, type Conn } from './runtime.ts';
import { HALL } from './testkit-spots.ts';

const layout = JSON.parse(readFileSync(new URL('../../../maps/fixtures/test-office.layout.json', import.meta.url), 'utf8')) as Layout;

describe('holdOf: a closed page is not a status', () => {
  const base = { guest: false, signedOut: false, availability: '' };
  it('keeps whoever Teams reports as anything but offline, with no time limit', () => {
    for (const availability of ['Available', 'AvailableIdle', 'Away', 'BeRightBack', 'Busy', 'BusyIdle', 'DoNotDisturb']) expect(holdOf({ ...base, availability })).toBeNull();
  });
  it('lets go of whoever Teams reports offline after the short grace', () => {
    expect(holdOf({ ...base, availability: 'Offline' })).toBe(OFFLINE_GRACE_MS);
  });
  it('without a word from Teams: held, a closed browser tab as much as a page put away by Teams (the safety cap is `sweep`)', () => {
    expect(holdOf(base)).toBeNull();
    expect(holdOf({ ...base, availability: 'PresenceUnknown' })).toBeNull();
    expect(SIGNAL_CAP_MS).toBe(12 * 60 * 60000);
  });
  it('lets nobody go while the office waits for the first answer of Teams after a start', () => {
    expect(holdOf({ ...base, availability: 'Offline', pending: true })).toBeNull();
    expect(holdOf({ ...base, pending: true })).toBeNull();
    expect(holdOf({ ...base, guest: true, pending: true })).toBe(OFFLINE_GRACE_MS);
    expect(holdOf({ ...base, signedOut: true, pending: true })).toBe(OFFLINE_GRACE_MS);
  });
  it('never holds a guest, nor someone who signed out, nor a development login', () => {
    expect(holdOf({ ...base, dev: true, availability: 'Available' })).toBe(OFFLINE_GRACE_MS);
    expect(holdOf({ ...base, guest: true, availability: 'Available' })).toBe(OFFLINE_GRACE_MS);
    expect(holdOf({ ...base, signedOut: true, availability: 'Available' })).toBe(OFFLINE_GRACE_MS);
  });
});

describe('switching away from the office changes nothing anyone sees', () => {
  let db: Db, runtime: SpaceRuntime, id: string, patches: unknown[][];
  const rt = () => runtime as any;
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000, toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    db = new Db(':memory:');
    runtime = new SpaceRuntime(db, layout, 'test');
    id = person('Ada');
    patches = [];
  });
  afterEach(() => { runtime.stop(); db.close(); vi.useRealTimers(); });

  const person = (name: string) => db.createMembership(db.createUser({ provider: 'entra', tenant_id: 't', subject: name.toLowerCase(), email: '', name }).id, 'member', null).id;
  /** A page of someone's (Ada's unless said), with whatever its hello said. */
  const open = (who = id, hello: Partial<Conn> = {}): Conn => { const c = Object.assign(makeConn(who, () => {}, () => {}), hello); expect(runtime.attach(c)).toBe(true); return c; };
  /** Every change to Ada's record that everyone else is sent (a value set to what it was already is no change). */
  const watchAda = () => { const orig = rt().set.bind(runtime); rt().set = (t: string, rid: string, f: string, v: unknown) => { if (t === 'member' && rid === id && JSON.stringify((runtime.member(id) as any)?.[f]) !== JSON.stringify(v)) patches.push([f, v]); return orig(t, rid, f, v); }; };
  const member = (who = id) => runtime.member(who)!;
  const place = (who: string, [x, y]: [number, number]) => { rt().set('member', who, 'x', x); rt().set('member', who, 'y', y); };
  const regroup = () => rt().recomputeGroups(Date.now() + SETTLE_MS + 1);
  const together = (a: string, b: string) => runtime.groupOf(a) !== undefined && runtime.groupOf(a) === runtime.groupOf(b);

  it('a page that closes while Teams says she is available: she stays, where she stood, as she was, for hours, and nothing is sent', () => {
    runtime.noteAvailability(id, 'Available');
    const conn = open();
    runtime.handleAct(conn, 1, 'presence.setBusy', { busy: true });
    const before = { x: member().x, y: member().y, status: member().status };
    expect(before.status).toBe('busy');
    watchAda();
    runtime.detach(conn);
    vi.advanceTimersByTime(4 * 60 * 60000);
    expect(member().online).toBe(true);
    expect({ x: member().x, y: member().y, status: member().status }).toEqual(before);
    expect(patches).toEqual([]);
    // And coming back changes nothing either: no arrival, no new place, no new status.
    open();
    expect({ x: member().x, y: member().y, status: member().status, online: member().online }).toEqual({ ...before, online: true });
    expect(patches).toEqual([]);
  });

  it('a page in the background, or held without one, is walked up to and talked to as anyone who is there', () => {
    const ben = person('Ben');
    const a = open(); open(ben);
    runtime.setPageVisible(a, false);
    place(id, HALL.at(6, 0)); place(ben, HALL.at(7, 0));
    regroup();
    expect(together(id, ben)).toBe(true);
    place(ben, HALL.at(12, 0)); regroup();
    expect(runtime.groupOf(id)).toBeUndefined();
    runtime.noteAvailability(id, 'Available');
    runtime.detach(a);
    place(ben, HALL.at(7, 0)); regroup();
    expect(together(id, ben)).toBe(true);
  });

  it('"in a call" written for a held member goes with the conversation: it does not keep them held', () => {
    const wants = new Map<string, string | null>();
    runtime.onTeamsWant = (who, want) => { wants.set(who, want); };
    const ben = person('Ben');
    const a = open(); open(ben);
    place(id, HALL.at(6, 0)); place(ben, HALL.at(7, 0));
    regroup(); rt().trackTeamsWants();
    expect(wants.get(id)).toBe('call');
    runtime.noteAvailability(id, 'Busy');
    runtime.detach(a);
    place(ben, HALL.at(12, 0)); regroup(); rt().trackTeamsWants();
    expect(wants.get(id) ?? null).toBeNull();
  });

  it('she is gone once Teams says she is offline, not before', () => {
    runtime.noteAvailability(id, 'Available');
    runtime.detach(open());
    vi.advanceTimersByTime(20 * 60000);
    expect(member().online).toBe(true);
    runtime.noteAvailability(id, 'Offline');
    vi.advanceTimersByTime(OFFLINE_GRACE_MS - 1);
    expect(member().online).toBe(true);
    vi.advanceTimersByTime(1);
    expect(member().online).toBe(false);
  });

  it('Teams saying she is back before the grace ran out keeps her', () => {
    runtime.noteAvailability(id, 'Offline');
    runtime.detach(open());
    vi.advanceTimersByTime(OFFLINE_GRACE_MS / 2);
    runtime.noteAvailability(id, 'Available');
    vi.advanceTimersByTime(OFFLINE_GRACE_MS * 10);
    expect(member().online).toBe(true);
  });

  it('without any signal for twelve hours she goes; Teams saying she is there is a signal, away is not', () => {
    const HOUR = 3600000;
    vi.setSystemTime(new Date('2026-12-28T03:30:00Z')); // 04:30 office time, just after the night reset
    runtime.start();
    runtime.settlePresence();
    // The evening rule (an hour away after 18:00) would take her out first: this is about the cap alone.
    runtime.setSwitch('owner', 'feierabendAway', false);
    runtime.detach(open());
    vi.advanceTimersByTime(5.5 * HOUR);
    runtime.noteAvailability(id, 'Available'); // 10:00
    vi.advanceTimersByTime(2 * HOUR);
    runtime.noteAvailability(id, 'Away'); // 12:00: no signal
    vi.advanceTimersByTime(SIGNAL_CAP_MS - 2 * HOUR - 60000);
    expect(member().online).toBe(true);
    vi.advanceTimersByTime(2 * 60000 + 1000);
    expect(member().online).toBe(false);
    expect(runtime.offOf(id)?.reason).toBe('cap');
  });

  it('a page in front of her is a signal all day', () => {
    vi.setSystemTime(new Date('2026-12-28T03:30:00Z'));
    runtime.start();
    runtime.settlePresence();
    const conn = open();
    for (let i = 0; i < 14 * 360; i++) { conn.lastSeen = Date.now(); vi.advanceTimersByTime(10000); }
    expect(runtime.conns.get(id)).toBe(conn);
    expect(member().online).toBe(true);
  });

  it('the night reset at four takes everyone out; a page open overnight brings her in once it is in front of her', () => {
    runtime.start();
    runtime.noteAvailability(id, 'Available');
    runtime.detach(open());
    const day = officeDay('Europe/Berlin');
    // To 04:00 office time of the next day, and a little.
    let t = 0;
    while (officeDay('Europe/Berlin', Date.now() + t) === day) t += 60000;
    vi.advanceTimersByTime(t + 2000);
    expect(member().online).toBe(false);
    expect(runtime.offOf(id)?.reason).toBe('night');
    const conn = open(id, { pageVisible: false });
    expect(conn.viewer).toBe(true);
    expect(member().online).toBe(false);
    runtime.setPageVisible(conn, true);
    expect(member().online).toBe(true);
    expect(runtime.offOf(id)).toBeUndefined();
    expect(NIGHT_RESET_HOUR).toBe(4);
  });

  it('Teams offline takes her out as an automatic leave: a page that opens in front of her brings her back in', () => {
    runtime.noteAvailability(id, 'Offline');
    runtime.detach(open());
    vi.advanceTimersByTime(OFFLINE_GRACE_MS);
    expect(member().online).toBe(false);
    expect(runtime.offOf(id)?.reason).toBe('teams');
    open(id, { pageVisible: false });
    expect(member().online).toBe(false);
    runtime.setPageVisible(runtime.conns.get(id)!, true);
    expect(member().online).toBe(true);
  });

  it('signing out ends it, whatever Teams says, with a page open or held without one', () => {
    runtime.noteAvailability(id, 'Available');
    runtime.signOut(id);
    open();
    runtime.signOut(id);
    vi.advanceTimersByTime(OFFLINE_GRACE_MS);
    expect(member().online).toBe(false);
    // Held without a page, then signed out elsewhere. (What Teams said was forgotten when she left; the next reading says it again.)
    runtime.noteAvailability(id, 'Available');
    runtime.detach(open());
    vi.advanceTimersByTime(60 * 60000);
    expect(member().online).toBe(true);
    runtime.signOut(id);
    vi.advanceTimersByTime(OFFLINE_GRACE_MS);
    expect(member().online).toBe(false);
  });

  it('"Feierabend" takes her out at once; her page looks on; nothing reaches her; only "Ich bin wieder da" brings her back, also after a reload and a restart', () => {
    const ben = person('Ben');
    const nudged: string[][] = [];
    runtime.onNudge = (_k, _from, to) => { nudged.push(to); };
    const wants = new Map<string, string | null>();
    runtime.onTeamsWant = (who, want) => { wants.set(who, want); };
    const conn = open(); const b = open(ben);
    runtime.handleAct(conn, 1, 'presence.setBrb', { brb: true });
    rt().trackTeamsWants();
    expect(wants.get(id)).toBe('brb');
    runtime.handleAct(conn, 2, 'presence.feierabend', { still: true });
    expect(member().online).toBe(false);
    expect(runtime.offOf(id)?.reason).toBe('hand');
    expect(conn.viewer).toBe(true);
    // Only what the office wrote to Teams is taken back.
    rt().trackTeamsWants();
    expect(wants.get(id) ?? null).toBeNull();
    // No wave reaches her, nor a notification.
    runtime.handleAct(b, 1, 'social.wave', { memberId: id });
    expect(b.acks.at(-1)).toEqual([1, false, 'failed']);
    rt().nudge('wave', ben, [id]);
    expect(nudged.at(-1)).toEqual([]);
    // Her page looking on moves nothing and cannot bring her in, visible or not.
    runtime.setPageVisible(conn, true);
    expect(member().online).toBe(false);
    // A reload: still out, the page looks on.
    runtime.detach(conn);
    open();
    expect(member().online).toBe(false);
    expect(runtime.conns.get(id)?.viewer).toBe(true);
    // A restart keeps it.
    runtime.stop();
    runtime = new SpaceRuntime(db, layout, 'test');
    runtime.start();
    expect(runtime.offOf(id)?.reason).toBe('hand');
    const again = open();
    expect(member().online).toBe(false);
    // "Ich bin wieder da".
    runtime.handleAct(again, 1, 'presence.back', {});
    expect(member().online).toBe(true);
    expect(again.viewer).toBe(false);
    expect(runtime.offOf(id)).toBeUndefined();
  });

  it('a page left open overnight is told it looks on now; her first input the next morning brings her in', () => {
    vi.setSystemTime(new Date('2026-12-28T20:00:00Z')); // 21:00 office time
    runtime.start();
    runtime.settlePresence();
    const sent: any[] = [];
    const conn = makeConn(id, msg => { sent.push(msg); }, () => {});
    expect(runtime.attach(conn)).toBe(true);
    // Kept alive through the night, in front of her all along.
    for (let i = 0; i < 8 * 360; i++) { conn.lastSeen = Date.now(); vi.advanceTimersByTime(10000); }
    expect(member().online).toBe(false);
    expect(runtime.offOf(id)?.reason).toBe('night');
    expect(conn.viewer).toBe(true);
    expect(sent.flatMap(m => m.events ?? [])).toContainEqual({ kind: 'out', reason: 'night' });
    runtime.handleAct(conn, 7, 'move.face', { dir: 1 });
    expect(member().online).toBe(true);
    expect(conn.viewer).toBe(false);
    runtime.flush();
    expect(sent.flatMap(m => m.acks ?? [])).toContainEqual([7, true]);
  });

  it('after "Feierabend" her page refuses every action but "Ich bin wieder da"; the day after, that entry is gone', () => {
    vi.setSystemTime(new Date('2026-12-28T16:00:00Z'));
    runtime.start();
    const conn = open();
    runtime.handleAct(conn, 1, 'presence.feierabend', { still: true });
    expect(conn.events).toContainEqual({ kind: 'out', reason: 'hand' });
    const [x, y] = [member().x, member().y];
    runtime.handleAct(conn, 2, 'move.step', { dir: 1, run: false });
    runtime.handleAct(conn, 3, 'move.toDesk', {});
    expect(conn.acks).toContainEqual([2, false, 'denied']);
    expect(conn.acks).toContainEqual([3, false, 'denied']);
    expect([member().x, member().y, member().online]).toEqual([x, y, false]);
    runtime.handleAct(conn, 4, 'presence.back', {});
    expect(conn.acks).toContainEqual([4, true]);
    expect(member().online).toBe(true);
    // Out again, the page closed; the next office day the entry is gone.
    runtime.handleAct(conn, 5, 'presence.feierabend', { still: true });
    runtime.detach(conn);
    vi.advanceTimersByTime(14 * 3600000);
    expect(runtime.offOf(id)).toBeUndefined();
  });

  it('a guest has no "Feierabend"', () => {
    const g = db.createMembership(db.createUser({ provider: 'guest', tenant_id: 't', subject: 'g', email: '', name: 'Gast' } as any).id, 'guest', null).id;
    const c = open(g);
    runtime.handleAct(c, 1, 'presence.feierabend', { still: true });
    expect(runtime.offOf(g)).toBeUndefined();
  });

  it('forgets what holding someone needed once they are gone', () => {
    runtime.noteAvailability(id, 'Offline');
    runtime.detach(open());
    vi.advanceTimersByTime(OFFLINE_GRACE_MS);
    expect(member().online).toBe(false);
    expect(rt().availability.has(id)).toBe(false);
    expect(rt().signedOut.has(id)).toBe(false);
  });
});

describe('a restart announces no departures', () => {
  afterEach(() => { vi.useRealTimers(); });
  /** An office with Ada in it, stopped as a deploy stops it; the database stays. */
  const stoppedWithAda = () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-28T03:30:00Z'), toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    const db = new Db(':memory:');
    const ada = db.createMembership(db.createUser({ provider: 'entra', tenant_id: 't', subject: 'ada', email: '', name: 'Ada' }).id, 'member', null).id;
    const before = new SpaceRuntime(db, layout, 'test');
    before.start();
    const conn = makeConn(ada, () => {}, () => {});
    before.attach(conn);
    (before as any).set('member', ada, 'x', HALL.at(6, 0)[0]); (before as any).set('member', ada, 'y', HALL.at(6, 0)[1]);
    before.persistNow();
    before.stop();
    return { db, ada };
  };
  const startAgain = (db: Db, teams = true) => {
    const after = new SpaceRuntime(db, layout, 'test');
    if (teams) after.presencePending = true;
    after.start();
    return after;
  };

  it('brings back who was there, where they stood, and lets nobody go before Teams answered', () => {
    const { db, ada } = stoppedWithAda();
    vi.advanceTimersByTime(60000);
    const after = startAgain(db);
    try {
      expect(after.member(ada)!).toMatchObject({ online: true, x: HALL.at(6, 0)[0], y: HALL.at(6, 0)[1] });
      // Teams says offline before its first reading is done: nobody is let go yet.
      after.noteAvailability(ada, 'Offline');
      vi.advanceTimersByTime(OFFLINE_GRACE_MS * 3);
      expect(after.member(ada)!.online).toBe(true);
      after.settlePresence();
      vi.advanceTimersByTime(OFFLINE_GRACE_MS);
      expect(after.member(ada)!.online).toBe(false);
    } finally { after.stop(); db.close(); }
  });

  it('keeps them while Teams says they are there; and waits for Teams no longer than a few minutes', () => {
    const { db, ada } = stoppedWithAda();
    const after = startAgain(db);
    try {
      vi.advanceTimersByTime(PRESENCE_WAIT_MS);
      expect(after.presencePending).toBe(false);
      // No word from Teams: held.
      vi.advanceTimersByTime(60 * 60000);
      expect(after.member(ada)!.online).toBe(true);
      after.noteAvailability(ada, 'Available');
      vi.advanceTimersByTime(4 * 60 * 60000);
      expect(after.member(ada)!.online).toBe(true);
    } finally { after.stop(); db.close(); }
  });

  it('keeps the status she chose here through the restart', () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-28T09:00:00Z'), toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    const db = new Db(':memory:');
    const ada = db.createMembership(db.createUser({ provider: 'entra', tenant_id: 't', subject: 'ada', email: '', name: 'Ada' }).id, 'member', null).id;
    const before = new SpaceRuntime(db, layout, 'test');
    before.start();
    const conn = makeConn(ada, () => {}, () => {});
    before.attach(conn);
    before.handleAct(conn, 1, 'presence.setBrb', { brb: true });
    before.stop();
    const after = startAgain(db);
    try { expect(after.member(ada)!).toMatchObject({ online: true, status: 'brb' }); } finally { after.stop(); db.close(); }
  });

  it('brings back nobody after a long stop', () => {
    const { db, ada } = stoppedWithAda();
    vi.advanceTimersByTime(RESTORE_PRESENT_MS + 1000);
    const after = startAgain(db);
    try { expect(after.member(ada)!.online).toBe(false); } finally { after.stop(); db.close(); }
  });
});
