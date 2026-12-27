/**
 * The name a member chooses for themselves (`POST /api/me/name`), and an owner taking it back:
 * docs/architecture, "A name of one's own". Microsoft is a stand-in (mock-microsoft.ts).
 */
import { cleanName, NAME_MAX, sameName } from '@vo/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_RATE_LIMITS } from './config.ts';
import { mockMicrosoft } from './mock-microsoft.ts';
import { TestClient, startServer, until } from './testkit.ts';

const ADA = { oid: 'oid-a', name: 'Ada Lovelace', preferred_username: 'ada@example.test' };
const BEN = { oid: 'oid-b', name: 'Ben Okafor', preferred_username: 'ben@example.test' };
const OLGA = { oid: 'oid-o', name: 'Olga', preferred_username: 'olga@example.test' };

describe('the rules of a name', () => {
  it('trims, makes runs of spaces one and keeps NFC', () => {
    expect(cleanName('  Ada   L.  ')).toBe('Ada L.');
    expect(cleanName('Zoe\u0301')).toBe('Zoé');
    expect(cleanName('Jürgen 🚀')).toBe('Jürgen 🚀');
  });
  it('refuses empty, too long, other than text, and hidden or control characters', () => {
    for (const bad of ['', '   ', 'a'.repeat(NAME_MAX + 1), 'Ada\nAdmin', 'Ada\tB', 'Ada\u0000', 'Ad\u202Ea', 'A\u200Bda', 'Ada\u2028', 42, null, undefined, {}]) expect(cleanName(bad), JSON.stringify(bad)).toBeNull();
    expect(cleanName('a'.repeat(NAME_MAX))).toBe('a'.repeat(NAME_MAX));
    // An emoji counts once.
    expect(cleanName('🚀'.repeat(NAME_MAX))).not.toBeNull();
  });
  it('calls two names the same whatever the case and the spaces', () => {
    expect(sameName('Ben Okafor', ' ben  OKAFOR ')).toBe(true);
    expect(sameName('Ben', 'Benno')).toBe(false);
  });
});

describe('choosing one’s own name', () => {
  let ms: Awaited<ReturnType<typeof mockMicrosoft>>;
  let server: Awaited<ReturnType<typeof startServer>>;
  let olga: TestClient, ada: TestClient, ben: TestClient;
  // The limit has a test of its own, at the end: until then it is out of the way.
  const limits = { ...DEFAULT_RATE_LIMITS, rename: 1000 };
  const entries = async () => (await olga.http('GET', '/api/admin/audit')).json.entries as any[];
  const listed = async (id: string) => ((await olga.http('GET', '/api/admin/members')).json.members as any[]).find(m => m.id === id);

  beforeAll(async () => {
    ms = await mockMicrosoft();
    server = await startServer(ms.settings({ teams: null, ownerEmails: ['olga@example.test'], rateLimits: limits }));
    olga = await (await ms.signIn(server.base, OLGA)).connect();
    ada = await (await ms.signIn(server.base, ADA)).connect();
    ben = await (await ms.signIn(server.base, BEN)).connect();
  });
  afterAll(async () => {
    for (const c of [olga, ada, ben]) c?.close();
    await server.close();
    await ms.close();
  });

  it('shows the chosen name everywhere, and keeps the one from Microsoft next to it for members', async () => {
    expect(await ada.http('POST', '/api/me/name', { name: '  Ada  ' })).toEqual({ status: 200, json: { ok: true } });
    expect((await ada.http('GET', '/api/me')).json.user).toMatchObject({ name: 'Ada', msName: 'Ada Lovelace', chosenName: true, email: 'ada@example.test' });
    await until(() => ben.mirror.member(ada.memberId)?.name === 'Ada');
    expect(ben.mirror.member(ada.memberId)).toMatchObject({ name: 'Ada', msName: 'Ada Lovelace' });
    expect(await listed(ada.memberId)).toMatchObject({ name: 'Ada', msName: 'Ada Lovelace', chosenName: true });
    const line = (await entries()).find(e => e.action === 'member.rename');
    expect(line).toMatchObject({ actor: { memberId: ada.memberId }, target: ada.memberId, detail: { from: 'Ada Lovelace', to: 'Ada' } });
  });

  it('keeps it over a new sign-in, which renews the name from Microsoft underneath', async () => {
    const again = await ms.signIn(server.base, { ...ADA, name: 'Ada King' });
    expect((await again.http('GET', '/api/me')).json.user).toMatchObject({ name: 'Ada', msName: 'Ada King', chosenName: true });
    expect(server.db.member(ada.memberId)).toMatchObject({ name: 'Ada', ms_name: 'Ada King' });
    await (await ms.signIn(server.base, ADA)).http('GET', '/api/me');
  });

  it('hides the name from Microsoft from guests', async () => {
    const made = (await olga.http('POST', '/api/invites', {})).json;
    const guest = new TestClient(server.base);
    expect((await guest.http('POST', '/api/invites/accept', { token: new URL(made.url).searchParams.get('invite'), name: 'Gita' })).status).toBe(200);
    await guest.connect();
    // A guest sees members once let in, and only who is in the office.
    expect((await olga.http('POST', `/api/guests/${guest.memberId}/admit`)).status).toBe(200);
    await until(() => !!guest.mirror.member(ada.memberId));
    expect(guest.mirror.member(ada.memberId)).toMatchObject({ name: 'Ada', msName: '' });
    // Guests keep the name they came with.
    expect(await guest.http('POST', '/api/me/name', { name: 'Admin' })).toEqual({ status: 403, json: { code: 'not_allowed' } });
    guest.close();
  });

  it('refuses a name that is no name, or someone else’s, whatever the case', async () => {
    for (const name of ['', 'x'.repeat(NAME_MAX + 1), 'Two\nlines', 'Ad\u202Ea']) expect(await ben.http('POST', '/api/me/name', { name }), name).toEqual({ status: 400, json: { code: 'bad_name' } });
    expect(await ben.http('POST', '/api/me/name', { name: 42 })).toEqual({ status: 400, json: { code: 'bad_request' } });
    expect(await ben.http('POST', '/api/me/name', {})).toEqual({ status: 400, json: { code: 'bad_request' } });
    // The name Ada chose, and the one Microsoft gives her, and Olga's.
    for (const name of ['ada', 'ADA LOVELACE', ' olga ']) expect(await ben.http('POST', '/api/me/name', { name }), name).toEqual({ status: 409, json: { code: 'name_taken' } });
    expect(ben.mirror.member(ben.memberId)?.name).toBe('Ben Okafor');
    // One's own name from Microsoft, another way of writing it, is one's own.
    expect((await ben.http('POST', '/api/me/name', { name: 'BEN OKAFOR' })).status).toBe(200);
    expect((await ben.http('GET', '/api/me')).json.user).toMatchObject({ name: 'BEN OKAFOR', chosenName: true });
    // The very name from Microsoft is going back to it.
    expect((await ben.http('POST', '/api/me/name', { name: 'Ben Okafor' })).status).toBe(200);
    expect((await ben.http('GET', '/api/me')).json.user).toMatchObject({ name: 'Ben Okafor', chosenName: false });
  });

  it('goes back to the name from Microsoft, for the member themselves', async () => {
    expect((await ben.http('POST', '/api/me/name', { name: 'Benny' })).status).toBe(200);
    expect(await ben.http('POST', '/api/me/name', { name: null })).toEqual({ status: 200, json: { ok: true } });
    await until(() => ada.mirror.member(ben.memberId)?.name === 'Ben Okafor');
    expect(ada.mirror.member(ben.memberId)?.msName).toBe('');
    // Nothing to take back is not written down again.
    const before = (await entries()).filter(e => e.action === 'member.rename').length;
    expect((await ben.http('POST', '/api/me/name', { name: null })).status).toBe(200);
    expect((await entries()).filter(e => e.action === 'member.rename').length).toBe(before);
  });

  it('lets owners take a chosen name back, and nothing more', async () => {
    expect((await ben.http('POST', '/api/me/name', { name: 'Boss' })).status).toBe(200);
    expect(await ada.http('POST', `/api/admin/members/${ben.memberId}/name`, { name: null })).toEqual({ status: 403, json: { code: 'not_allowed' } });
    expect(await olga.http('POST', `/api/admin/members/${ben.memberId}/name`, { name: 'Clown' })).toEqual({ status: 400, json: { code: 'bad_request' } });
    expect(await olga.http('POST', '/api/admin/members/nobody/name', { name: null })).toEqual({ status: 404, json: { code: 'not_found' } });
    expect(await olga.http('POST', `/api/admin/members/${ben.memberId}/name`, { name: null })).toEqual({ status: 200, json: { ok: true } });
    await until(() => ben.mirror.member(ben.memberId)?.name === 'Ben Okafor');
    const line = (await entries()).find(e => e.action === 'member.rename');
    expect(line).toMatchObject({ actor: { memberId: olga.memberId }, target: ben.memberId, detail: { from: 'Boss', to: 'Ben Okafor', reset: true } });
  });

  it('is limited per member', async () => {
    limits.rename = DEFAULT_RATE_LIMITS.rename;
    let last = 0;
    for (let i = 0; i < 12 && last !== 429; i++) last = (await ben.http('POST', '/api/me/name', { name: `Ben ${i}` })).status;
    expect(last).toBe(429);
  });
});
