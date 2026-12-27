/**
 * The public demo (DEMO_MODE=1, README "Demo mode", demo.ts): signing up with a name and an
 * outfit, the limits against abuse, visitors removed with their rows when their time is up, the
 * reset, simulated colleagues and made-up feeds, no request to the network, and a normal office
 * that has none of it.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as pathJoin } from 'node:path';
import { DEFAULT_OUTFIT, sameName, type BusyLine } from '@vo/shared';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { DEFAULT_RATE_LIMITS, DEMO_LAYOUT_PATH, loadConfig, startErrors, type DemoConfig } from './config.ts';
import { Db } from './db.ts';
import { BOT_PROVIDER, DEMO_COLLEAGUES, DEMO_MARK, DEMO_PROVIDER, DEMO_REJOINS_PER_HOUR, NUDGE_COOLDOWN_MS, DemoFeeds, colleagueDesks, demoDay, demoName, demoTextOk, prepareDemoDatabase } from './demo.ts';
import { demoAddressKey, shortAddress } from './limits.ts';
import { TestClient, sleep, startServer, until } from './testkit.ts';
import { WEATHER_DEFAULTS } from './weather.ts';

const DEMO: DemoConfig = { maxVisitors: 50, idleMs: 120 * 60000, sessionMs: 8 * 3600000, signupsPerHour: 1000, signupsPerMinute: 1000, perAddress: 50, offlineMs: 10 * 60000, bots: 6, resetHour: 4, feedMs: 3600000, botTickMs: 2000, wipeOnStart: true };
const demoServer = (demo: Partial<DemoConfig> = {}, more: Parameters<typeof startServer>[0] = {}) => startServer({ demo: { ...DEMO, ...demo }, layoutPath: DEMO_LAYOUT_PATH, ...more });

async function join(base: string, name: string, headers: Record<string, string> = {}): Promise<{ status: number; json: any; cookie: string }> {
  const res = await fetch(`${base}/api/demo/join`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ name, outfit: { ...DEFAULT_OUTFIT, hair: 3 } }) });
  const cookie = (res.headers.getSetCookie?.() ?? []).find(c => c.startsWith('vo_session='))?.split(';')[0] ?? '';
  return { status: res.status, json: await res.json().catch(() => null), cookie };
}
const visitor = (base: string, cookie: string) => { const c = new TestClient(base); c.cookie = cookie; return c; };

describe('the configuration', () => {
  const keep = { ...process.env };
  afterEach(() => { for (const k of Object.keys(process.env)) if (!(k in keep)) delete process.env[k]; Object.assign(process.env, keep); });

  it('has no demo unless DEMO_MODE=1', () => {
    delete process.env.DEMO_MODE;
    expect(loadConfig().demo).toBeNull();
    process.env.DEMO_MODE = 'yes';
    expect(loadConfig().demo).toBeNull();
  });

  it('turns off every way to Microsoft, the development login and the real weather, whatever else is set', () => {
    Object.assign(process.env, { DEMO_MODE: '1', ENTRA_TENANT_ID: 't', ENTRA_CLIENT_ID: 'c', ENTRA_CLIENT_SECRET: 's', TEAMS_APP: '1', TEAMS_NOTIFICATIONS: '1', TEAMS_MEETING_EVENTS: '1', DEV_LOGIN: '1', OWNER_EMAILS: 'a@example.test', DEMO_MAX_VISITORS: '7', DEMO_IDLE_MINUTES: '30', DEMO_BOTS: '40' });
    delete process.env.LAYOUT_PATH;
    const c = loadConfig();
    expect(c.demo).toMatchObject({ maxVisitors: 7, idleMs: 30 * 60000, bots: 12, signupsPerHour: 20, signupsPerMinute: 20, perAddress: 7, offlineMs: 10 * 60000, resetHour: 4, wipeOnStart: true });
    expect([c.entra, c.teams, c.meetingEvents, c.notifications, c.directory, c.teamsApp, c.devLogin]).toEqual([null, null, null, null, null, false, false]);
    expect(c.ownerEmails).toEqual([]);
    expect(c.weather?.url).toMatch(/\.invalid\//);
    expect(c.layoutPath).toBe(DEMO_LAYOUT_PATH);
    delete process.env.DEMO_IDLE_MINUTES;
    expect(loadConfig().demo?.idleMs).toBe(20 * 60000);
    // A company network behind one address: 8 at once, never more than the demo holds (7 above).
    delete process.env.DEMO_MAX_VISITORS;
    expect(loadConfig().demo).toMatchObject({ maxVisitors: 50, perAddress: 8, signupsPerHour: 20 });
  });
});

describe('the demo in production', () => {
  it('does not start while it trusts no proxy: every visitor would count as the proxy\'s address', () => {
    const config = loadConfig({ demo: DEMO, trustProxy: 0, allowUntrustedProxy: false, publicUrl: 'https://demo.test', sessionSecret: 'a-long-random-value-of-at-least-32-characters' });
    expect(startErrors(config, true)).toEqual([expect.stringMatching(/DEMO_MODE=1 with TRUST_PROXY=0 in production/)]);
    expect(startErrors({ ...config, trustProxy: 2 }, true)).toEqual([]);
    expect(startErrors({ ...config, allowUntrustedProxy: true }, true)).toEqual([]);
    // A normal office is not asked.
    expect(startErrors({ ...config, demo: null, trustProxy: 0 }, true)).toEqual([]);
  });
});

describe('what a visitor types', () => {
  it('takes ordinary names, the office’s own rules and a shorter length', () => {
    for (const ok of ['Ada', 'Jürgen 🚀', 'Cassandra', 'Marschall', 'Staffan', 'Dickens', 'Zoë Ng', 'Анна']) expect(demoName(ok), ok).toEqual({ name: ok });
    expect(demoName('  Ada   L. ')).toEqual({ name: 'Ada L.' });
    for (const bad of ['', '   ', 'x'.repeat(25), 'Ada\nB', 'A\u202Eda', '1234', '🚀🚀', 42, null]) expect(demoName(bad), JSON.stringify(bad)).toEqual({ problem: 'bad_name' });
  });
  it('refuses slurs and swearing, written plainly, spaced out, with digits or accents, and names that pose as the office or send elsewhere', () => {
    for (const bad of ['fuck you', 'F u c k', 'sh1t head', 'Arschloch', 'Hurensohn 99', 'nígger', 'Admin', 'the owner', 'Support Team', 'Hallway', 'visit www.spam.example', 'me@mail.com', 'buy at spam.com', 'https://x.example']) {
      expect(demoName(bad), bad).toEqual({ problem: 'name_blocked' });
    }
  });
  it('lets a status text through that is short and clean, and clears with an empty one', () => {
    expect(demoTextOk('')).toBe(true);
    expect(demoTextOk('Lunch, back at 2')).toBe(true);
    for (const bad of ['fuck this', 'see spam.com', 'x'.repeat(61), 'a\u0000b', 42]) expect(demoTextOk(bad), String(bad)).toBe(false);
  });
});

describe('a normal office', () => {
  let s: Awaited<ReturnType<typeof startServer>>;
  beforeAll(async () => { s = await startServer(); });
  afterAll(async () => { await s.close(); });

  it('has nothing of the demo: no sign-up, nothing said about it, no colleagues, routes as they were', async () => {
    expect(s.demo).toBeNull();
    const r = await join(s.base, 'Ada');
    expect(r.status).toBe(404);
    expect(r.json.code).toBe('not_found');
    const me = await new TestClient(s.base).http('GET', '/api/me');
    expect(me.status).toBe(401);
    expect(me.json).not.toHaveProperty('demo');
    expect(me.json.devLogin).toBe(true);
    expect(s.db.allMembers().some(m => m.provider === BOT_PROVIDER || m.provider === DEMO_PROVIDER)).toBe(false);
    const ada = await new TestClient(s.base).devLogin('Ada');
    // The first person is the owner, as always; the owners' pages answer.
    expect((await ada.http('GET', '/api/admin/settings')).status).toBe(200);
    expect((await ada.http('GET', '/api/invites')).status).toBe(200);
    expect(s.runtime.allowAct('x', 'presence.setText', { text: 'fuck' })).toBe(true);
  });
});

describe('the demo', () => {
  let s: Awaited<ReturnType<typeof demoServer>>;
  beforeAll(async () => { s = await demoServer({}, { weather: { ...WEATHER_DEFAULTS } }); });
  afterAll(async () => { await s.close(); });

  it('says it is the demo, and has no other way in', async () => {
    const me = await new TestClient(s.base).http('GET', '/api/me');
    expect(me.status).toBe(401);
    expect(me.json).toMatchObject({ devLogin: false, sso: false, demo: { idleMinutes: 120, maxVisitors: 50 } });
    expect((await new TestClient(s.base).http('POST', '/api/auth/dev', { name: 'Ada' })).status).toBe(404);
    expect((await new TestClient(s.base).http('GET', '/api/auth/start')).status).toBe(404);
  });

  it('lets a visitor in with a name and an outfit: a member without an address, owner of nothing', async () => {
    const r = await join(s.base, 'Visiting Vera');
    expect(r.status).toBe(200);
    expect(r.cookie).toMatch(/^vo_session=/);
    const c = visitor(s.base, r.cookie);
    const me = await c.http('GET', '/api/me');
    expect(me.json).toMatchObject({ role: 'member', user: { name: 'Visiting Vera', email: '' }, teams: { available: false }, demo: { idleMinutes: 120 } });
    const row = s.db.member(me.json.memberId)!;
    expect(row).toMatchObject({ provider: DEMO_PROVIDER, email: '', role: 'member', desk_area_id: null });
    expect(JSON.parse(row.outfit_json).hair).toBe(3);
    await c.connect();
    expect(c.me.online).toBe(true);
    c.close();
  });

  it('refuses an outfit that is none, and names by the rules, with a code each', async () => {
    const bad = await fetch(`${s.base}/api/demo/join`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Otto', outfit: { body: 99 } }) });
    expect([bad.status, (await bad.json()).code]).toEqual([400, 'bad_outfit']);
    expect((await join(s.base, 'x'.repeat(30))).json.code).toBe('bad_name');
    expect((await join(s.base, 'Admin')).json.code).toBe('name_blocked');
    // The name of a colleague, or of another visitor, in any case: taken.
    const taken = await join(s.base, DEMO_COLLEAGUES[0].name.toUpperCase());
    expect([taken.status, taken.json.code]).toEqual([409, 'name_taken']);
    expect((await join(s.base, 'Twin')).status).toBe(200);
    expect((await join(s.base, ' twin ')).json.code).toBe('name_taken');
  });

  it('has colleagues at their desks and about the office, with statuses, and the busy office from made-up feeds', async () => {
    const r = await join(s.base, 'Curious Carl');
    const c = await visitor(s.base, r.cookie).connect();
    const bots = DEMO_COLLEAGUES.slice(0, DEMO.bots).map(b => c.byName(b.name));
    expect(bots.every(b => b?.online)).toBe(true);
    expect(new Set(bots.map(b => b!.deskId)).size).toBe(DEMO.bots);
    // The first look shows a little of everything: focus time, a meeting (as Teams would say it), right back, out for the day.
    // Focus time is "Bin konzentriert": the status of its own, which asks whoever walks up first.
    expect(bots.some(b => b!.status === 'focus')).toBe(true);
    expect(bots.some(b => b!.teamsNote === 'meeting')).toBe(true);
    expect(bots.some(b => b!.status === 'brb')).toBe(true);
    const busy = (c.mirror as any).confirmed.tables.get('busy')?.get('main');
    expect(busy.on).toMatchObject({ gong: true, pipeline: true, rocket: true, darts: true, bugs: true, birthday: true });
    expect(busy.deals.length).toBeGreaterThan(0);
    expect(busy.pipeline.length).toBe(4);
    expect(busy.darts.leaders.every((l: { memberId: string }) => bots.some(b => b!.id === l.memberId))).toBe(true);
    expect(busy.people.birthday).toHaveLength(1);
    // Something happens: the line reaches the page as an event, the record changes with it.
    s.demo!.feeds.happen('dealWon');
    await until(() => c.events.some(e => e.kind === 'busy' && (e as { line: BusyLine }).line.kind === 'dealWon'));
    c.close();
  });

  it('lets a colleague call it a day the real way: out through the door, "Feierabend" on the record, and back in later', async () => {
    const bot = s.demo!.bots.bots.find(b => b.activity !== 'feierabend')!;
    s.demo!.bots.begin(bot, 'feierabend');
    await until(() => s.runtime.member(bot.id)?.online === false, 10_000);
    expect(s.runtime.member(bot.id)?.off).toBe('feierabend');
    // The tick does not bring someone who called it a day back in.
    s.demo!.bots.tick();
    expect(s.runtime.member(bot.id)?.online).toBe(false);
    s.demo!.bots.begin(bot, 'desk');
    await until(() => s.runtime.member(bot.id)?.online === true, 10_000);
  });

  it('shows the fixed weather of the demo, asked of nobody', async () => {
    const c = await visitor(s.base, (await join(s.base, 'Weather Wanda')).cookie).connect();
    await until(() => !!(c.mirror as any).confirmed.tables.get('space')?.get('main')?.weather);
    expect((c.mirror as any).confirmed.tables.get('space').get('main').weather).toMatchObject({ tempC: 18 });
    c.close();
  });

  it('closes invitations, guests, the owners’ pages and choosing another name', async () => {
    const c = visitor(s.base, (await join(s.base, 'Nosy Nina')).cookie);
    for (const [method, path, body] of [['POST', '/api/invites', {}], ['GET', '/api/invites', undefined], ['GET', '/api/guests', undefined], ['GET', '/api/admin/members', undefined], ['POST', '/api/admin/avatars', { file: {} }], ['POST', '/api/me/name', { name: 'Bad' }], ['POST', '/api/invites/accept', { token: 'x', name: 'Y' }]] as const) {
      const r = await c.http(method, path, body);
      expect([path, r.status, r.json?.code]).toEqual([path, 403, 'demo_disabled']);
    }
  });

  it('takes a clean status text and refuses one the filter catches', async () => {
    const c = await visitor(s.base, (await join(s.base, 'Typing Tom')).cookie).connect();
    expect(await c.result(c.act('presence.setText', { text: 'Exploring the demo' }))).toEqual([true, undefined]);
    expect(await c.result(c.act('presence.setText', { text: 'fuck this' }))).toEqual([false, 'denied']);
    expect(c.me.statusText).toBe('Exploring the demo');
    c.close();
  });

  it('removes a visitor who signs out, with every row kept of them', async () => {
    const r = await join(s.base, 'Leaving Lea');
    const c = visitor(s.base, r.cookie);
    const id = (await c.http('GET', '/api/me')).json.memberId, userId = s.db.member(id)!.user_id;
    expect((await c.http('POST', '/api/auth/logout')).status).toBe(200);
    expect(s.db.member(id)).toBeUndefined();
    expect(s.db.getUser(userId)).toBeUndefined();
    expect((s.db.sql.prepare('SELECT count(*) AS n FROM sessions WHERE user_id = ?').get(userId) as { n: number }).n).toBe(0);
    expect(s.runtime.member(id)).toBeUndefined();
  });

  it('puts the office back at the reset: every visitor goes, the record is emptied, the colleagues start again', async () => {
    await join(s.base, 'Night Owl');
    expect(s.demo!.visitors.count()).toBeGreaterThan(0);
    s.db.audit('', 'test.line', '');
    s.demo!.reset();
    expect(s.demo!.visitors.count()).toBe(0);
    expect((s.db.sql.prepare('SELECT count(*) AS n FROM audit').get() as { n: number }).n).toBe(0);
    expect(s.db.allMembers().filter(m => m.provider === BOT_PROVIDER)).toHaveLength(DEMO.bots);
    expect([...s.runtime.members()].filter(m => m.online && s.db.member(m.id)?.provider === BOT_PROVIDER).length).toBeGreaterThanOrEqual(DEMO.bots - 1);
  });
});

describe('limits of the demo', () => {
  it('counts visits begun per address and hour, by the address TRUST_PROXY says', async () => {
    const s = await demoServer({ signupsPerHour: 2 }, { trustProxy: 1 });
    try {
      const from = (ip: string) => ({ 'x-forwarded-for': ip });
      expect((await join(s.base, 'One', from('203.0.113.1'))).status).toBe(200);
      // A name the office refuses, twice, spends nothing of the hour.
      expect((await join(s.base, 'Admin', from('203.0.113.1'))).status).toBe(400);
      expect((await join(s.base, 'One', from('203.0.113.1'))).status).toBe(409);
      expect((await join(s.base, 'Two', from('203.0.113.1'))).status).toBe(200);
      const third = await join(s.base, 'Three', from('203.0.113.1'));
      expect([third.status, third.json.code]).toEqual([429, 'rate_limited']);
      expect(third.json.retryAfter).toBeGreaterThan(3500);
      expect(third.json.retryAfter).toBeLessThanOrEqual(3600);
      // Another address has its own count.
      expect((await join(s.base, 'Four', from('203.0.113.2'))).status).toBe(200);
    } finally { await s.close(); }
  });

  it('never counts a sign-up a limit refused: trying again does not push the wait further out', async () => {
    let now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    const s = await demoServer({ signupsPerHour: 1 }, { trustProxy: 1 });
    try {
      const from = { 'x-forwarded-for': '203.0.113.9' };
      expect((await join(s.base, 'Early Eve', from)).status).toBe(200);
      now += 30 * 60000;
      for (let i = 0; i < 5; i++) {
        const r = await join(s.base, `Retry ${'abcde'[i]}`, from);
        expect([r.status, r.json.code]).toEqual([429, 'rate_limited']);
        expect(r.json.retryAfter).toBeLessThanOrEqual(30 * 60);
      }
      // An hour after the one visit that began, the address is let in again, however often it was turned away.
      now += 30 * 60000 + 1000;
      expect((await join(s.base, 'Later Lou', from)).status).toBe(200);
    } finally { await s.close(); clock.mockRestore(); }
  });

  it('lets a browser whose visit is still there come back without spending the hour: the same visit, renamed', async () => {
    const s = await demoServer({ signupsPerHour: 1, perAddress: 1 }, { trustProxy: 1 });
    try {
      const from = { 'x-forwarded-for': '203.0.113.10' };
      const first = await join(s.base, 'Back Bea', from);
      expect(first.status).toBe(200);
      const memberId = first.json.memberId, userId = s.db.member(memberId)!.user_id;
      const expiry = () => s.db.sql.prepare('SELECT expires_at FROM sessions WHERE user_id = ?').all(userId);
      const before = expiry();
      // Same browser, another name: let in, although the hour and the address are used up.
      const again = await join(s.base, 'Back Ben', { ...from, cookie: first.cookie });
      expect([again.status, again.json.memberId, again.cookie]).toEqual([200, memberId, '']);
      // The same account and the same session, which ends when it would have; only the name changed.
      expect(s.db.member(memberId)!.user_id).toBe(userId);
      expect(expiry()).toEqual(before);
      expect(s.db.member(memberId)!.name).toBe('Back Ben');
      expect(s.demo!.visitors.list().map(v => v.name)).toEqual(['Back Ben']);
      expect((await visitor(s.base, first.cookie).http('GET', '/api/me')).status).toBe(200);
      // Without the session, the hour holds.
      expect((await join(s.base, 'New Nora', from)).json.code).toBe('rate_limited');
    } finally { await s.close(); }
  });

  it('lets one visit come back only so many times an hour', async () => {
    const s = await demoServer({}, { trustProxy: 1 });
    try {
      const from = { 'x-forwarded-for': '203.0.113.11' };
      const first = await join(s.base, 'Loop Lou', from);
      const answers: number[] = [];
      for (let i = 0; i < 30; i++) answers.push((await join(s.base, `Loop ${'abcdefghijklmnopqrstuvwxyzABCD'[i]}`, { ...from, cookie: first.cookie })).status);
      expect(answers.slice(0, DEMO_REJOINS_PER_HOUR)).toEqual(Array(DEMO_REJOINS_PER_HOUR).fill(200));
      expect(answers.slice(DEMO_REJOINS_PER_HOUR)).toEqual(Array(30 - DEMO_REJOINS_PER_HOUR).fill(429));
      // Still one visitor, the one account it began with.
      expect(s.demo!.visitors.list().map(v => v.id)).toEqual([first.json.memberId]);
    } finally { await s.close(); }
  });

  it('treats a browser whose visit has ended as a new sign-up, under the limits of sign-ups', async () => {
    const s = await demoServer({ signupsPerHour: 1 }, { trustProxy: 1 });
    try {
      const from = { 'x-forwarded-for': '203.0.113.12' };
      const first = await join(s.base, 'Gone Gus', from);
      s.demo!.visitors.remove(first.json.memberId);
      expect((await join(s.base, 'Gone Gus', { ...from, cookie: first.cookie })).json.code).toBe('rate_limited');
    } finally { await s.close(); }
  });

  it('lets all sign-ups together through only so many times a minute, from whatever addresses', async () => {
    const s = await demoServer({ signupsPerMinute: 2 }, { trustProxy: 1 });
    try {
      const from = (ip: string) => ({ 'x-forwarded-for': ip });
      expect((await join(s.base, 'One', from('203.0.113.1'))).status).toBe(200);
      // A refused name is not a visit: it takes nothing of the minute.
      expect((await join(s.base, 'Admin', from('198.51.100.1'))).status).toBe(400);
      expect((await join(s.base, 'Two', from('198.51.100.1'))).status).toBe(200);
      const third = await join(s.base, 'Three', from('192.0.2.1'));
      expect([third.status, third.json.code]).toEqual([429, 'rate_limited']);
      expect(third.json.retryAfter).toBeLessThanOrEqual(60);
    } finally { await s.close(); }
  });

  it('does not count a visitor turned away because the address is full, and lets the next one in once a place is free', async () => {
    const s = await demoServer({ signupsPerHour: 2, perAddress: 1 }, { trustProxy: 1 });
    try {
      const from = { 'x-forwarded-for': '203.0.113.20' };
      const first = await join(s.base, 'Full Fay', from);
      expect(first.status).toBe(200);
      for (const name of ['Wait One', 'Wait Two', 'Wait Three']) expect((await join(s.base, name, from)).json.code).toBe('address_full');
      expect((await visitor(s.base, first.cookie).http('POST', '/api/auth/logout')).status).toBe(200);
      expect((await join(s.base, 'Next Ned', from)).status).toBe(200);
    } finally { await s.close(); }
  });

  it('stops whoever hammers the form with names it refuses', async () => {
    const s = await demoServer({}, { trustProxy: 1, rateLimits: { ...DEFAULT_RATE_LIMITS, signIn: 3 } });
    try {
      const from = { 'x-forwarded-for': '203.0.113.30' };
      for (let i = 0; i < 3; i++) expect((await join(s.base, 'Admin', from)).status).toBe(400);
      const r = await join(s.base, 'Proper Pia', from);
      expect([r.status, r.json.code]).toEqual([429, 'rate_limited']);
      // Somebody else is not.
      expect((await join(s.base, 'Other Ole', { 'x-forwarded-for': '203.0.113.31' })).status).toBe(200);
    } finally { await s.close(); }
  });

  it('keeps the session a browser still had when it joins again, and refuses a name someone else has', async () => {
    const s = await demoServer();
    try {
      const first = await join(s.base, 'Visiting Vera');
      await join(s.base, 'Other Otto');
      expect((await visitor(s.base, first.cookie).http('GET', '/api/me')).status).toBe(200);
      const taken = await join(s.base, 'Other Otto', { cookie: first.cookie });
      expect([taken.status, taken.json.code]).toEqual([409, 'name_taken']);
      const again = await join(s.base, 'Visiting Vic', { cookie: first.cookie });
      expect([again.status, again.json.memberId]).toEqual([200, first.json.memberId]);
      expect((await visitor(s.base, first.cookie).http('GET', '/api/me')).json.user.name).toBe('Visiting Vic');
    } finally { await s.close(); }
  });

  it('lets no more visitors in than it has room for', async () => {
    const s = await demoServer({ maxVisitors: 2 });
    try {
      expect((await join(s.base, 'First')).status).toBe(200);
      expect((await join(s.base, 'Second')).status).toBe(200);
      const full = await join(s.base, 'Third');
      expect([full.status, full.json.code, full.json.max]).toEqual([503, 'demo_full', 2]);
    } finally { await s.close(); }
  });

  it('removes a visitor who has been idle for too long, with their rows, and keeps one who is active', async () => {
    const s = await demoServer({ idleMs: 300 });
    try {
      const idle = visitor(s.base, (await join(s.base, 'Idle Ida')).cookie);
      const busy = await visitor(s.base, (await join(s.base, 'Busy Bo')).cookie).connect();
      const idleId = (await idle.http('GET', '/api/me')).json.memberId;
      await sleep(250);
      busy.step(0);
      await sleep(150);
      s.demo!.minute();
      expect(s.db.member(idleId)).toBeUndefined();
      expect((await idle.http('GET', '/api/me')).status).toBe(401);
      expect(s.db.member(busy.memberId)).toBeDefined();
      // Once idle too, it goes as well, and its page is told.
      await sleep(350);
      s.demo!.minute();
      await until(() => busy.bye === 'deleted');
      expect(s.db.member(busy.memberId)).toBeUndefined();
      expect(s.db.allMembers().filter(m => m.provider === DEMO_PROVIDER)).toEqual([]);
    } finally { await s.close(); }
  });
});

describe('no request leaves the demo', () => {
  it('runs colleagues, feeds and the weather for a while without calling fetch', async () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    const s = await demoServer({ feedMs: 5, botTickMs: 50 }, { weather: { ...WEATHER_DEFAULTS } });
    try {
      // The calls of the test itself go to the server on this machine; nothing else may be asked.
      const c = await visitor(s.base, (await join(s.base, 'Quiet Quinn')).cookie).connect();
      await sleep(1500);
      expect(spy.mock.calls.map(([url]) => String(url)).filter(url => !url.startsWith(s.base))).toEqual([]);
      expect(s.teams).toBeNull();
      expect(s.directory).toBeNull();
      expect(s.notifier).toBeNull();
      expect(s.entra).toBeNull();
      expect(c.events.filter(e => e.kind === 'busy').length).toBeGreaterThan(0);
      c.close();
    } finally { await s.close(); spy.mockRestore(); }
  });
});

describe('the database of the demo', () => {
  it('is deleted at start only when the demo made it, and a real office refuses to start', () => {
    const dir = mkdtempSync(pathJoin(tmpdir(), 'vo-demo-'));
    const real = pathJoin(dir, 'real.sqlite');
    const db = new Db(real);
    db.createUser({ provider: 'entra', tenant_id: 't', subject: 's', email: 'a@example.test', name: 'Ada' });
    db.close();
    expect(() => prepareDemoDatabase(real, true)).toThrow(/database of a real office/);
    expect(new Db(real).allMembers).toBeDefined();
    const ours = pathJoin(dir, 'demo.sqlite');
    const d = new Db(ours);
    d.setSetting(DEMO_MARK, '1');
    d.createUser({ provider: 'entra', tenant_id: 't', subject: 's', email: 'a@example.test', name: 'Ada' });
    d.close();
    prepareDemoDatabase(ours, true);
    const fresh = new Db(ours);
    expect(fresh.setting(DEMO_MARK)).toBeUndefined();
    fresh.close();
  });

  it('starts empty after a restart: visitors of the last run are gone', async () => {
    const dir = mkdtempSync(pathJoin(tmpdir(), 'vo-demo-'));
    const dbPath = pathJoin(dir, 'demo.sqlite');
    const first = await demoServer({}, { dbPath });
    await join(first.base, 'Yesterday Yuri');
    await first.close();
    const second = await demoServer({}, { dbPath });
    try {
      expect(second.db.allMembers().filter(m => m.provider === DEMO_PROVIDER)).toEqual([]);
      expect(second.db.allMembers().filter(m => m.provider === BOT_PROVIDER)).toHaveLength(DEMO.bots);
    } finally { await second.close(); }
  });
});

describe('parts of the demo', () => {
  it('seats the colleagues in turns across the teams of the plan', async () => {
    const layout = JSON.parse((await import('node:fs')).readFileSync(DEMO_LAYOUT_PATH, 'utf8'));
    const desks = colleagueDesks(layout);
    const parents = desks.slice(0, 3).map(id => layout.areas.find((a: { id: number }) => a.id === id).parent);
    expect(new Set(parents).size).toBe(3);
    // The plan of the demo names nobody at a desk.
    expect(layout.areas.filter((a: { kind: string; owner?: string | null }) => a.kind === 'desk' && a.owner)).toEqual([]);
  });

  it('changes the day of the reset at its hour', () => {
    const at = Date.parse('2026-06-10T01:30:00Z'); // 03:30 in Berlin
    expect(demoDay('Europe/Berlin', 4, at)).toBe('2026-06-09');
    expect(demoDay('Europe/Berlin', 4, at + 3600000)).toBe('2026-06-10');
  });

  it('makes every kind of event from the feeds, each changing the record as it says', () => {
    const published: unknown[] = [], sent: BusyLine[] = [];
    const people = [{ id: 'a', name: 'Ava' }, { id: 'b', name: 'Ben' }, { id: 'c', name: 'Cy' }, { id: 'd', name: 'Di' }, { id: 'e', name: 'Ed' }];
    let seed = 1;
    const f = new DemoFeeds({ colleagues: () => people, publish: r => published.push(r), send: l => sent.push(l) }, { feedMs: 1000 }, () => ((seed = (seed * 16807) % 2147483647) / 2147483647));
    const r = f.build();
    expect(r.ticker.map(l => l.kind)).toEqual(['dealWon', 'birthday']);
    expect(r.people).toEqual({ welcome: ['e'], birthday: ['e'] });
    const deals = r.deals.length, orgs = r.orgs.length, bugs = r.bugs!.items.length;
    for (const kind of ['dealWon', 'dealStage', 'lead', 'org', 'darts', 'bugFixed', 'okrRise', 'taskDone', 'signup', 'campaign', 'foosball']) expect(f.happen(kind).kind, kind).toBe(kind);
    expect(f.record.deals.length).toBe(deals + 1);
    expect(f.record.orgs.length).toBe(orgs + 1);
    expect(f.record.bugs!.items.length).toBe(bugs - 1);
    f.happen('bugNew');
    expect(f.record.bugs!.items.length).toBe(bugs);
    expect(sent.map(l => l.kind)).toContain('org');
    expect(f.record.ticker.length).toBeLessThanOrEqual(20);
    // Nothing of a feed names an amount or an address.
    expect(JSON.stringify(f.record)).not.toMatch(/@|€|\$/);
  });
});

describe('places in the demo are held by who is there', () => {
  it('removes a visitor whose page never connected, and one whose last page went, after the offline time', async () => {
    const s = await demoServer({ offlineMs: 300 });
    try {
      const never = visitor(s.base, (await join(s.base, 'Never Ned')).cookie);
      const neverId = (await never.http('GET', '/api/me')).json.memberId;
      const here = await visitor(s.base, (await join(s.base, 'Here Hana')).cookie).connect();
      await sleep(400);
      s.demo!.minute();
      expect(s.db.member(neverId)).toBeUndefined();
      expect(s.db.member(here.memberId)).toBeDefined();
      here.close();
      await until(() => !s.runtime.conns.has(here.memberId));
      await sleep(400);
      s.demo!.minute();
      expect(s.db.member(here.memberId)).toBeUndefined();
    } finally { await s.close(); }
  });

  it('counts only who still holds a place against the limit of visitors', async () => {
    const s = await demoServer({ maxVisitors: 2, offlineMs: 300 });
    try {
      expect((await join(s.base, 'Squat One')).status).toBe(200);
      expect((await join(s.base, 'Squat Two')).status).toBe(200);
      expect((await join(s.base, 'Real Rita')).json.code).toBe('demo_full');
      await sleep(400);
      // Nobody connected: the two places are free again at the next sign-up, without waiting for the minute.
      expect((await join(s.base, 'Real Rita')).status).toBe(200);
    } finally { await s.close(); }
  });

  it('lets at most so many visitors in from one address, an IPv6 address by its /48', async () => {
    const s = await demoServer({ perAddress: 2 }, { trustProxy: 1 });
    try {
      const from = (ip: string) => ({ 'x-forwarded-for': ip });
      expect((await join(s.base, 'Addr One', from('203.0.113.7'))).status).toBe(200);
      expect((await join(s.base, 'Addr Two', from('203.0.113.7'))).status).toBe(200);
      const third = await join(s.base, 'Addr Three', from('203.0.113.7'));
      expect([third.status, third.json.code, third.json.max]).toEqual([429, 'address_full', 2]);
      expect((await join(s.base, 'Addr Four', from('203.0.113.8'))).status).toBe(200);
      expect((await join(s.base, 'Six One', from('2001:db8:1:2::1'))).status).toBe(200);
      expect((await join(s.base, 'Six Two', from('2001:db8:1:2:ffff::9'))).status).toBe(200);
      expect((await join(s.base, 'Six Three', from('2001:db8:1:2::3'))).json.code).toBe('address_full');
      // Another /64 of the same /48 is the same address here.
      expect((await join(s.base, 'Six Near', from('2001:db8:1:3::1'))).json.code).toBe('address_full');
      expect((await join(s.base, 'Six Other', from('2001:db8:2::1'))).status).toBe(200);
    } finally { await s.close(); }
  });

  it('writes the address of a sign-in only roughly: an IPv4 address by its /24, an IPv6 address by its /48', () => {
    expect(shortAddress('203.0.113.77')).toBe('203.0.113.0/24');
    expect(shortAddress('::ffff:203.0.113.77')).toBe('203.0.113.0/24');
    expect(shortAddress('2001:db8:abcd:12::1')).toBe('2001:db8:abcd::/48');
    expect(shortAddress('nonsense')).toBe('unknown');
  });
});

describe('names that look alike', () => {
  it('are the same name: lookalike letters of Cyrillic and Greek, full-width letters, the dotless i', () => {
    expect(sameName('\u0410va Lindqvist', 'Ava Lindqvist')).toBe(true);
    expect(sameName('B\u0435n Ok\u0430for', 'Ben Okafor')).toBe(true);
    expect(sameName('\u0391va', 'ava')).toBe(true);
    expect(sameName('\uFF21va', 'Ava')).toBe(true);
    expect(sameName('Elif Yilmaz', 'Elif Y\u0131lmaz')).toBe(true);
    expect(sameName('Ava', 'Eva')).toBe(false);
    expect(sameName('Анна', 'Anna')).toBe(false);
  });
  it('so a visitor cannot pose as a colleague by swapping letters', async () => {
    const s = await demoServer();
    try {
      const r = await join(s.base, '\u0410va Lindqvist');
      expect([r.status, r.json.code]).toEqual([409, 'name_taken']);
    } finally { await s.close(); }
  });
});

describe('visitors cannot pester each other', () => {
  it('waves at, follows or knocks at the same target once in half a minute, others at once', async () => {
    const s = await demoServer();
    try {
      const a = await visitor(s.base, (await join(s.base, 'Pesky Pat')).cookie).connect();
      const b = await visitor(s.base, (await join(s.base, 'Target Tia')).cookie).connect();
      const c = await visitor(s.base, (await join(s.base, 'Other Ole')).cookie).connect();
      expect(await a.result(a.act('social.wave', { memberId: b.memberId }))).toEqual([true, undefined]);
      expect(await a.result(a.act('social.wave', { memberId: b.memberId }))).toEqual([false, 'denied']);
      expect(await a.result(a.act('social.wave', { memberId: c.memberId }))).toEqual([true, undefined]);
      // Someone else may wave at the same person.
      expect(await c.result(c.act('social.wave', { memberId: b.memberId }))).toEqual([true, undefined]);
      expect(NUDGE_COOLDOWN_MS).toBe(30_000);
      for (const x of [a, b, c]) x.close();
    } finally { await s.close(); }
  });
  it('only an action that worked starts the wait; a follow that ended may be taken up again once inside it, not in a loop', async () => {
    const s = await demoServer();
    try {
      const a = await visitor(s.base, (await join(s.base, 'Pesky Pat')).cookie).connect();
      const b = await visitor(s.base, (await join(s.base, 'Target Tia')).cookie).connect();
      // Tia follows Pat, so Pat cannot follow Tia: the follow fails and costs Pat nothing.
      expect(await b.result(b.act('social.follow', { memberId: a.memberId }))).toEqual([true, undefined]);
      expect(await a.result(a.act('social.follow', { memberId: b.memberId }))).toEqual([false, 'failed']);
      expect(await b.result(b.act('social.unfollow', {}))).toEqual([true, undefined]);
      expect(await a.result(a.act('social.follow', { memberId: b.memberId }))).toEqual([true, undefined]);
      // Unfollowed, followed again at once.
      expect(await a.result(a.act('social.unfollow', {}))).toEqual([true, undefined]);
      expect(await a.result(a.act('social.follow', { memberId: b.memberId }))).toEqual([true, undefined]);
      // Without unfollowing, the wait holds.
      expect(await a.result(a.act('social.follow', { memberId: b.memberId }))).toEqual([false, 'denied']);
      // Taken up again once already: follow, step, follow … is held by the wait (a step by hand ends a follow too).
      for (const dir of [0, 1, 2, 3] as const) { await a.result(a.step(dir)); if (!a.me.following) break; }
      expect(a.me.following).toBeFalsy();
      expect(await a.result(a.act('social.follow', { memberId: b.memberId }))).toEqual([false, 'denied']);
      // A wave at nobody fails and starts no wait for a wave at Tia.
      expect(await a.result(a.act('social.wave', { memberId: 'nobody' }))).toEqual([false, 'failed']);
      expect(await a.result(a.act('social.wave', { memberId: b.memberId }))).toEqual([true, undefined]);
      expect(await a.result(a.act('social.wave', { memberId: b.memberId }))).toEqual([false, 'denied']);
      for (const x of [a, b]) x.close();
    } finally { await s.close(); }
  });
});

describe('the mark of a demo database', () => {
  it('is set only on a database the demo made itself, not on one it found and kept', async () => {
    const dir = mkdtempSync(pathJoin(tmpdir(), 'vo-demo-'));
    const dbPath = pathJoin(dir, 'found.sqlite');
    new Db(dbPath).close();
    expect(prepareDemoDatabase(pathJoin(dir, 'missing.sqlite'), true)).toBe(true);
    const s = await demoServer({ wipeOnStart: false }, { dbPath });
    try { expect(s.db.setting(DEMO_MARK)).toBeUndefined(); } finally { await s.close(); }
    const fresh = await demoServer({}, { dbPath: pathJoin(dir, 'fresh.sqlite') });
    try { expect(fresh.db.setting(DEMO_MARK)).toBe('1'); } finally { await fresh.close(); }
  });
});

describe('the privacy page of the demo', () => {
  it('says what the demo does with an address, who sees what, and when it is deleted; the hosting logs and the imprint from the operator', async () => {
    const base = { name: 'Example GmbH', contact: 'privacy@example.test', retention: '', terms: '', reviewed: false };
    const s = await demoServer({}, { operator: { ...base, hostLogDays: 14, imprint: 'https://example.test/imprint' } });
    try {
      const de = await (await fetch(`${s.base}/privacy?lang=de`)).text();
      expect(de).toContain('IP-Adresse');
      expect(de).toContain('höchstens 1.000 Anmeldungen je Adresse und Stunde');
      expect(de).toContain('bis zu 14 Tage');
      expect(de).toContain('auch Fremde');
      expect(de).toContain('120 Minuten');
      expect(de).toContain('<a href="https://example.test/imprint">Impressum</a>');
      expect(de).toContain('Entwurf');
      expect(de).not.toContain('Microsoft-Anmeldung');
      const en = await (await fetch(`${s.base}/privacy?lang=en`)).text();
      expect(en).toContain('for up to 14 days');
      expect(en).toContain('strangers included');
    } finally { await s.close(); }
    const gaps = await demoServer({}, { operator: base });
    try {
      const de = await (await fetch(`${gaps.base}/privacy?lang=de`)).text();
      expect(de).toContain('OPERATOR_HOST_LOG_DAYS');
      expect(de).not.toContain('Impressum');
    } finally { await gaps.close(); }
  });
  it('links the built-in imprint once there is an address, and an imprint elsewhere before it', async () => {
    const base = { name: 'Example GmbH', contact: 'privacy@example.test', retention: '', terms: '', reviewed: false };
    const s = await demoServer({}, { operator: { ...base, address: 'Street 1|12345 Town' } });
    try {
      expect(await (await fetch(`${s.base}/privacy?lang=de`)).text()).toContain('<a href="/imprint?lang=de">Impressum</a>');
      const de = await (await fetch(`${s.base}/imprint?lang=de`)).text();
      expect(de).toContain('Street 1<br>12345 Town');
      expect(de).toContain('§ 18 Abs. 2 MStV');
    } finally { await s.close(); }
    const elsewhere = await demoServer({}, { operator: { ...base, address: 'Street 1', imprint: 'https://example.test/imprint' } });
    try {
      expect(await (await fetch(`${elsewhere.base}/privacy?lang=de`)).text()).toContain('<a href="https://example.test/imprint">Impressum</a>');
      const r = await fetch(`${elsewhere.base}/imprint`, { redirect: 'manual' });
      expect([r.status, r.headers.get('location')]).toEqual([302, 'https://example.test/imprint']);
    } finally { await elsewhere.close(); }
  });
  it('is the office\'s own page in a normal office', async () => {
    const s = await startServer();
    try { expect(await (await fetch(`${s.base}/privacy?lang=de`)).text()).not.toContain('öffentliche Demo'); } finally { await s.close(); }
  });
});
