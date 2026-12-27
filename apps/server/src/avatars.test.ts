/**
 * The avatar import over HTTP (docs/architecture, "Avatars like in Gather"): owners only, refused as a whole
 * for any problem, a dry run first, outfits people chose themselves kept, looks for people who
 * are not members yet given at their first sign-in. And the outfit everyone has before that.
 */
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_OUTFIT } from '@vo/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Db, startingOutfit } from './db.ts';
import { mockMicrosoft } from './mock-microsoft.ts';
import { TestClient, startServer, until } from './testkit.ts';

const ADA = { oid: 'oid-a', name: 'Ada Lovelace', preferred_username: 'ada@example.test' };
const BEN = { oid: 'oid-b', name: 'Ben Okafor', preferred_username: 'ben@example.test' };
const OLGA = { oid: 'oid-o', name: 'Olga', preferred_username: 'olga@example.test' };
const CARA = { oid: 'oid-c', name: 'Cara Diaz', preferred_username: 'cara@example.test' };
const DAN = { oid: 'oid-d', name: 'Dan Ito', preferred_username: 'dan@example.test' };

const file = (people: unknown[]) => ({ format: 'hallway-avatars', version: 1, people });
const LOOK = { skin: 'dark', hair: { style: 'afro', color: 'blonde' }, top: { type: 'hoodie', color: 'orange' }, hat: 'beanie', glasses: 'sunglasses' };
const WORN = { body: 4, hair: 9, hairColor: 3, topStyle: 1, top: 1, hat: 2, glasses: 2 };

describe('the outfit everyone has before choosing one', () => {
  it('is drawn from the id, the same each time and varied between people', () => {
    expect(startingOutfit('abc123')).toEqual(startingOutfit('abc123'));
    const looks = new Set(Array.from({ length: 50 }, (_, i) => JSON.stringify(startingOutfit(`member-${i}`))));
    expect(looks.size).toBeGreaterThan(45);
    const bodies = new Set(Array.from({ length: 50 }, (_, i) => startingOutfit(`m${i}`).body));
    expect(bodies.size).toBeGreaterThan(3);
  });

  it('counts as chosen only where it differs from that, in a database from before the flag', () => {
    const dir = mkdtempSync(join(tmpdir(), 'vo-avatars-'));
    try {
      const path = join(dir, 'db.sqlite');
      new Db(path).close();
      const raw = new DatabaseSync(path);
      raw.exec('ALTER TABLE memberships DROP COLUMN outfit_custom');
      raw.prepare("INSERT INTO users (id, provider, tenant_id, subject, email, name, created_at) VALUES ('u1', 'dev', '', 'a', '', 'A', 0), ('u2', 'dev', '', 'b', '', 'B', 0)").run();
      // One with the outfit the office gave, its keys in another order; one who changed it.
      const given = startingOutfit('m1');
      raw.prepare('INSERT INTO memberships (id, user_id, role, outfit_json) VALUES (?, ?, ?, ?)').run('m1', 'u1', 'member', JSON.stringify(Object.fromEntries(Object.entries(given).reverse())));
      raw.prepare('INSERT INTO memberships (id, user_id, role, outfit_json) VALUES (?, ?, ?, ?)').run('m2', 'u2', 'member', JSON.stringify({ ...startingOutfit('m2'), hat: (startingOutfit('m2').hat! + 1) % 7 }));
      raw.close();
      const db = new Db(path);
      expect(db.member('m1')?.outfit_custom).toBe(0);
      expect(db.member('m2')?.outfit_custom).toBe(1);
      db.close();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('importing avatars', () => {
  let ms: Awaited<ReturnType<typeof mockMicrosoft>>;
  let server: Awaited<ReturnType<typeof startServer>>;
  let olga: TestClient, ada: TestClient, ben: TestClient;
  const entries = async () => (await olga.http('GET', '/api/admin/audit')).json.entries as any[];
  const outfit = (id: string) => ({ ...DEFAULT_OUTFIT, ...JSON.parse(server.db.member(id)!.outfit_json) });

  beforeAll(async () => {
    ms = await mockMicrosoft();
    server = await startServer(ms.settings({ teams: null, ownerEmails: ['olga@example.test'] }));
    olga = await (await ms.signIn(server.base, OLGA)).connect();
    ada = await (await ms.signIn(server.base, ADA)).connect();
    ben = await (await ms.signIn(server.base, BEN)).connect();
  });
  afterAll(async () => {
    for (const c of [olga, ada, ben]) c?.close();
    await server.close();
    await ms.close();
  });

  it('is for owners only', async () => {
    for (const [method, body] of [['GET', undefined], ['POST', { file: file([]) }], ['DELETE', undefined]] as const) {
      expect(await ada.http(method, '/api/admin/avatars', body), method).toEqual({ status: 403, json: { code: 'not_allowed' } });
    }
    expect((await olga.http('GET', '/api/admin/avatars')).json).toEqual({ format: 'hallway-avatars', version: 1, maxPeople: 2000, pending: 0, importedAt: null });
  });

  it('refuses a file with any problem as a whole, and says what', async () => {
    const before = outfit(ada.memberId);
    const r = await olga.http('POST', '/api/admin/avatars', { file: file([{ email: 'ada@example.test', avatar: LOOK }, { email: 'ben@example.test', avatar: { hat: 'sombrero' } }]) });
    expect(r).toEqual({ status: 400, json: { code: 'bad_file', errors: ['$.people[1].avatar.hat: "sombrero" is not one of the known words'] } });
    expect(outfit(ada.memberId)).toEqual(before);
    expect(await olga.http('POST', '/api/admin/avatars', { file: file([]), dryRun: 'yes' })).toEqual({ status: 400, json: { code: 'bad_request' } });
  });

  it('says first what it would do, and changes nothing', async () => {
    const before = outfit(ada.memberId);
    const people = [
      { email: 'ADA@example.test', avatar: LOOK },
      { name: 'ben okafor', avatar: { top: { color: 'white' } } },
      { email: 'cara@example.test', name: 'Cara Diaz', avatar: LOOK },
      { name: 'Dan Ito', avatar: { glasses: 'glasses' } },
    ];
    const r = await olga.http('POST', '/api/admin/avatars', { file: file(people), dryRun: true });
    expect(r).toEqual({ status: 200, json: { ok: true, dryRun: true, people: 4, matched: 2, applied: 2, keptOwn: 0, ambiguous: [], pending: ['cara@example.test', 'Dan Ito'], ignored: [] } });
    expect(outfit(ada.memberId)).toEqual(before);
    expect((await olga.http('GET', '/api/admin/avatars')).json.pending).toBe(0);
    expect((await entries()).some(e => e.action === 'avatars.import')).toBe(false);
  });

  it('keeps an outfit someone chose themselves, and dresses everyone else', async () => {
    // Ben picks his own outfit first.
    const own = { ...outfit(ben.memberId), hat: 3 };
    expect(await ben.result(ben.act('outfit.save', { outfit: own }))).toEqual([true, undefined]);
    const people = [
      { email: 'ada@example.test', avatar: LOOK },
      { name: 'Ben Okafor', avatar: { hat: 'crown' } },
      { email: 'cara@example.test', avatar: LOOK },
      { name: 'Dan Ito', avatar: { glasses: 'glasses' } },
    ];
    const r = await olga.http('POST', '/api/admin/avatars', { file: file(people) });
    expect(r.json).toMatchObject({ ok: true, dryRun: false, matched: 2, applied: 1, keptOwn: 1, pending: ['cara@example.test', 'Dan Ito'] });
    expect(outfit(ada.memberId)).toMatchObject(WORN);
    expect(server.db.member(ada.memberId)?.outfit_custom).toBe(0);
    expect(outfit(ben.memberId)).toEqual(own);
    // Everyone sees the new look at once.
    await until(() => ben.mirror.member(ada.memberId)?.outfit.hair === 9);
    // Counts only, in the record.
    const line = (await entries()).find(e => e.action === 'avatars.import');
    expect(line).toMatchObject({ actor: { memberId: olga.memberId }, detail: { people: 4, matched: 2, applied: 1, keptOwn: 1, ambiguous: 0, pending: 2 } });
    expect(JSON.stringify(line)).not.toMatch(/cara|Dan Ito|afro/);
    expect((await olga.http('GET', '/api/admin/avatars')).json).toMatchObject({ pending: 2, importedAt: expect.any(Number) });
  });

  it('gives a kept look at the first sign-in, by address or by name, and forgets it then', async () => {
    const cara = await (await ms.signIn(server.base, CARA)).connect();
    const dan = await (await ms.signIn(server.base, DAN)).connect();
    expect(outfit(cara.memberId)).toMatchObject(WORN);
    expect(cara.me.outfit).toMatchObject(WORN);
    expect(outfit(dan.memberId).glasses).toBe(1);
    expect((await olga.http('GET', '/api/admin/avatars')).json.pending).toBe(0);
    // A guest never gets one, whatever name they give.
    const made = (await olga.http('POST', '/api/invites', {})).json;
    expect((await olga.http('POST', '/api/admin/avatars', { file: file([{ name: 'Gita Guest', avatar: LOOK }]) })).json.pending).toEqual(['Gita Guest']);
    const guest = new TestClient(server.base);
    expect((await guest.http('POST', '/api/invites/accept', { token: new URL(made.url).searchParams.get('invite'), name: 'Gita Guest' })).status).toBe(200);
    // The guest wears exactly the look the office drew for them (from the id of their membership), nothing of the kept one.
    const guestId = server.db.membershipOfUser(server.db.findUser('guest', '', (server.db.sql.prepare("SELECT subject FROM users WHERE provider = 'guest'").get() as any).subject)!.id)!.id;
    expect(outfit(guestId)).toEqual({ ...DEFAULT_OUTFIT, ...startingOutfit(guestId) });
    expect((await olga.http('GET', '/api/admin/avatars')).json.pending).toBe(1);
    for (const c of [cara, dan]) c.close();
  });

  it('a later import replaces a look the import gave, and a name that fits two people is left out', async () => {
    const r = await olga.http('POST', '/api/admin/avatars', { file: file([{ email: 'ada@example.test', avatar: { hat: 'crown' } }]) });
    expect(r.json).toMatchObject({ applied: 1 });
    expect(outfit(ada.memberId).hat).toBe(5);
    // Two accounts of the tenant with the same name: by name the import cannot tell them apart.
    const twin = await ms.signIn(server.base, { oid: 'oid-d2', name: 'Dan Ito', preferred_username: 'dan.ito@example.test' });
    expect((await twin.http('GET', '/api/me')).status).toBe(200);
    expect((await olga.http('POST', '/api/admin/avatars', { file: file([{ name: 'dan ito', avatar: { hat: 'cap' } }]), dryRun: true })).json).toMatchObject({ matched: 0, ambiguous: ['dan ito'], pending: [] });
    // By address it can.
    expect((await olga.http('POST', '/api/admin/avatars', { file: file([{ email: 'dan.ito@example.test', name: 'Dan Ito', avatar: { hat: 'cap' } }]), dryRun: true })).json).toMatchObject({ matched: 1, ambiguous: [] });
    // Something to forget for the next test.
    await olga.http('POST', '/api/admin/avatars', { file: file([{ email: 'eve@example.test', avatar: LOOK }]) });
  });

  it('forgets the kept looks when an owner asks, and writes that down', async () => {
    expect((await olga.http('GET', '/api/admin/avatars')).json.pending).toBeGreaterThan(0);
    expect(await olga.http('DELETE', '/api/admin/avatars')).toEqual({ status: 200, json: { ok: true } });
    expect((await olga.http('GET', '/api/admin/avatars')).json.pending).toBe(0);
    expect((await entries()).find(e => e.action === 'avatars.clear')).toMatchObject({ actor: { memberId: olga.memberId } });
  });
});
