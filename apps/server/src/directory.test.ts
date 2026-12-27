/**
 * Everyone of the tenant in the office, read from its directory (directory.ts): who counts, places
 * made ahead of the first sign-in and taken over by it, renames, leavers, what owners can do, what
 * guests never see, and that the record has counts only. Graph is the stand-in (mock-microsoft.ts).
 */
import { mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { basename, dirname } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_OUTFIT } from '@vo/shared';
import { DEFAULT_RATE_LIMITS } from './config.ts';
import { startingOutfit } from './db.ts';
import { isPerson, pairSeeds, personOf, pruneCopies } from './directory.ts';
import { TENANT, mockMicrosoft } from './mock-microsoft.ts';
import { TestClient, startServer, until } from './testkit.ts';

const licensed = [{ skuId: 'sku-1' }];
const entry = (id: string, name: string, upn: string, more: Record<string, unknown> = {}) => ({ id, displayName: name, userPrincipalName: upn, mail: upn, accountEnabled: true, userType: 'Member', assignedLicenses: licensed, ...more });

const OLGA = { oid: 'oid-o', name: 'Olga Owner', preferred_username: 'olga@example.test' };
const NORA = entry('oid-n', 'Nora Never', 'nora@example.test');
const PAUL = entry('oid-p', 'Paul Present', 'paul@example.test');
const OTHERS = [
  entry('oid-room', 'Room Elbe', 'elbe@example.test', { assignedLicenses: [] }),
  entry('oid-shared', 'Info Mailbox', 'info@example.test', { accountEnabled: false }),
  entry('oid-guest', 'Gus Guest', 'gus_other.test#EXT#@example.test', { userType: 'Guest' }),
];

describe('who counts as a person of the directory', () => {
  it('is switched on, a member of the tenant, with a licence', () => {
    expect(isPerson(NORA)).toBe(true);
    expect(OTHERS.map(isPerson)).toEqual([false, false, false]);
    expect(isPerson(entry('x', 'X', 'x#EXT#@example.test'))).toBe(false);
    expect(isPerson({ ...NORA, userPrincipalName: '' })).toBe(false);
    expect(personOf({ id: 'a', displayName: '  ', userPrincipalName: ' Ann@Example.test ', mail: 'ANN@example.test' })).toEqual({ id: 'a', name: 'Ann', email: 'Ann@Example.test', mail: 'ann@example.test' });
  });
});

describe('reading the directory', () => {
  let ms: Awaited<ReturnType<typeof mockMicrosoft>>;
  let server: Awaited<ReturnType<typeof startServer>>;
  let olga: TestClient;
  const imports: string[][] = [];
  const sync = async (who = olga) => (await who.http('POST', '/api/admin/directory')).json;
  const memberOf = (oid: string) => server.db.allMembers().find(m => m.subject === oid);
  const audit = async () => ((await olga.http('GET', '/api/admin/audit')).json.entries as any[]).filter(e => e.action === 'directory.sync');

  beforeAll(async () => {
    ms = await mockMicrosoft();
    server = await startServer(ms.settings({ teamsConsent: 'organisation', ownerEmails: ['olga@example.test'], directory: { graphUrl: ms.graphUrl, everyMs: 3600000, startDelayMs: 3600000 }, rateLimits: { ...DEFAULT_RATE_LIMITS, directory: 500 } }));
    olga = await (await ms.signIn(server.base, OLGA)).connect();
    // What the directory tells the welcome balloons of busy.ts about (people who were there before).
    const knownBefore = server.busy.knownBefore.bind(server.busy);
    server.busy.knownBefore = ids => { imports.push([...ids]); knownBefore(ids); };
  });
  afterAll(async () => {
    olga?.close();
    await server.close();
    await ms.close();
  });

  it('is for owners, and says when Graph refuses it without changing anything', async () => {
    expect((await olga.http('GET', '/api/admin/directory')).json).toEqual({ enabled: true, everyHours: 1, last: null, leftOut: 0 });
    ms.state.directoryAccess = 'refused';
    ms.state.directory = [NORA];
    expect(await sync()).toMatchObject({ ok: true, result: { ok: false, problem: 'not_allowed', added: 0 } });
    expect(memberOf('oid-n')).toBeUndefined();
    ms.state.directoryAccess = 'ok';
    // Nobody listed: nothing is done, and nobody would be taken away either.
    ms.state.directory = [];
    expect((await sync()).result).toMatchObject({ ok: true, problem: 'empty', listed: 0 });
  });

  it('gives every person a place before they come, with a look of their own, and leaves rooms, shared mailboxes and guests out', async () => {
    ms.state.directoryPageSize = 2;
    ms.state.directory = [entry('oid-o', 'Olga Owner', 'olga@example.test'), NORA, ...OTHERS, PAUL];
    const r = (await sync()).result;
    expect(r).toMatchObject({ ok: true, problem: null, listed: 3, added: 2, renamed: 0, gone: 0, removed: 0 });
    // Page by page, asking for no more than who someone is and whether they count.
    expect(ms.state.directoryReads.length).toBeGreaterThanOrEqual(3);
    expect(decodeURIComponent(ms.state.directoryReads[0])).toContain('$select=id,displayName,givenName,surname,userPrincipalName,mail,accountEnabled,userType,assignedLicenses');
    const nora = memberOf('oid-n')!;
    expect(nora).toMatchObject({ provider: 'entra', tenant_id: TENANT, email: 'nora@example.test', name: 'Nora Never', role: 'member', directory: 1, signed_in_at: 0 });
    expect(JSON.parse(nora.outfit_json)).toEqual(startingOutfit('oid-n'));
    expect(['oid-room', 'oid-shared', 'oid-guest'].map(memberOf)).toEqual([undefined, undefined, undefined]);
    expect(memberOf('oid-o')!.directory).toBe(1);
    expect(JSON.parse(server.db.setting('directory.firstListed')!)).toEqual(expect.arrayContaining(['oid-o', 'oid-n', 'oid-p']));
    // The database was copied next to itself before the first reading, once.
    const copies = () => readdirSync(dirname(server.config.dbPath)).filter(f => f.startsWith(`${basename(server.config.dbPath)}.before-directory-`));
    expect(copies()).toHaveLength(1);
    expect(copies()[0]).not.toMatch(/\.tmp$/);
    expect(server.db.setting('directory.backedUp')).toBeTruthy();
    // The first reading imports people who were in the organisation before: no welcome at their first sign-in.
    expect(imports.map(ids => [...ids].sort())).toEqual([[nora.id, memberOf('oid-p')!.id].sort()]);
    // Members see them, as not in and never come.
    await until(() => olga.mirror.member(nora.id)?.joined === false);
    expect(olga.mirror.member(nora.id)).toMatchObject({ name: 'Nora Never', online: false, joined: false, outfit: { ...DEFAULT_OUTFIT, ...startingOutfit('oid-n') } });
    expect(olga.me.joined).toBe(true);
    // And can write to them in Teams.
    expect((await olga.http('GET', `/api/members/${nora.id}/contact`)).json).toEqual({ memberId: nora.id, name: 'Nora Never', email: 'nora@example.test' });
    // Owners see who never came and that the directory lists them.
    const listed = ((await olga.http('GET', '/api/admin/members')).json.members as any[]).find(m => m.id === nora.id);
    expect(listed).toMatchObject({ connection: 'never', joined: false, directory: 'listed' });
  });

  it('reads their Teams presence from one place like everyone else', async () => {
    ms.state.presence.set('oid-n', { availability: 'Busy', activity: 'InACall' });
    await server.teams!.poll();
    expect(ms.state.presenceBatches.at(-1)).toEqual(expect.arrayContaining(['oid-n', 'oid-p', 'oid-o']));
    await until(() => olga.mirror.member(memberOf('oid-n')!.id)?.teamsNote === 'call');
  });

  it('never shows a guest anyone who has not come', async () => {
    const made = (await olga.http('POST', '/api/invites', {})).json;
    const guest = new TestClient(server.base);
    expect((await guest.http('POST', '/api/invites/accept', { token: new URL(made.url).searchParams.get('invite'), name: 'Gita Guest' })).status).toBe(200);
    await guest.connect();
    expect(guest.mirror.members().some(m => m.joined === false)).toBe(false);
    expect(guest.mirror.member(memberOf('oid-n')!.id)).toBeUndefined();
    guest.close();
  });

  it('hands the first sign-in the place that was made, and that person is in from then on', async () => {
    const before = memberOf('oid-p')!;
    const paul = await (await ms.signIn(server.base, { oid: 'oid-p', name: 'Paul Present', preferred_username: 'paul@example.test' })).connect();
    expect(paul.memberId).toBe(before.id);
    expect(paul.me).toMatchObject({ joined: true, outfit: { ...DEFAULT_OUTFIT, ...startingOutfit('oid-p') } });
    expect(memberOf('oid-p')!.signed_in_at).toBeGreaterThan(0);
    await until(() => olga.mirror.member(before.id)?.joined === true);
    paul.close();
  });

  it('follows renames, keeps a chosen name, and does not count anyone twice', async () => {
    const nora = memberOf('oid-n')!;
    ms.state.directory = [entry('oid-o', 'Olga Owner', 'olga@example.test'), entry('oid-n', 'Nora Married', 'nora.m@example.test'), PAUL, PAUL];
    expect((await sync()).result).toMatchObject({ listed: 3, added: 0, renamed: 1 });
    expect(memberOf('oid-n')).toMatchObject({ id: nora.id, name: 'Nora Married', email: 'nora.m@example.test' });
    await until(() => olga.mirror.member(nora.id)?.name === 'Nora Married');
    // Paul chose a name of his own: the directory renews the one from Microsoft underneath.
    const paul = await (await ms.signIn(server.base, { oid: 'oid-p', name: 'Paul Present', preferred_username: 'paul@example.test' })).connect();
    expect((await paul.http('POST', '/api/me/name', { name: 'Pablo' })).status).toBe(200);
    ms.state.directory = [entry('oid-o', 'Olga Owner', 'olga@example.test'), entry('oid-n', 'Nora Married', 'nora.m@example.test'), entry('oid-p', 'Paul P. Present', 'paul@example.test')];
    expect((await sync()).result).toMatchObject({ renamed: 1 });
    expect(memberOf('oid-p')).toMatchObject({ name: 'Pablo', ms_name: 'Paul P. Present' });
    paul.close();
  });

  it('lets a leaver who never came go, and keeps one who has been here with a note for owners', async () => {
    const nora = memberOf('oid-n')!, paul = memberOf('oid-p')!;
    ms.state.directory = [entry('oid-o', 'Olga Owner', 'olga@example.test')];
    expect((await sync()).result).toMatchObject({ ok: true, problem: null, listed: 1, removed: 1, gone: 1 });
    expect(server.db.member(nora.id)).toBeUndefined();
    await until(() => !olga.mirror.member(nora.id));
    expect(memberOf('oid-p')).toMatchObject({ id: paul.id, directory: 2 });
    expect(((await olga.http('GET', '/api/admin/members')).json.members as any[]).find(m => m.id === paul.id)).toMatchObject({ directory: 'gone', joined: true });
    // Back in the directory: listed again, and Nora gets a new place.
    ms.state.directory = [entry('oid-o', 'Olga Owner', 'olga@example.test'), NORA, PAUL];
    expect((await sync()).result).toMatchObject({ added: 1, gone: 0 });
    expect(memberOf('oid-p')!.directory).toBe(1);
  });

  it('takes nothing away when more than half of those listed would go at once', async () => {
    const many = Array.from({ length: 12 }, (_, i) => entry(`oid-m${i}`, `Many ${i}`, `many${i}@example.test`));
    ms.state.directory = [entry('oid-o', 'Olga Owner', 'olga@example.test'), NORA, PAUL, ...many];
    expect((await sync()).result).toMatchObject({ added: 12 });
    ms.state.directory = [entry('oid-o', 'Olga Owner', 'olga@example.test'), NORA, PAUL];
    expect((await sync()).result).toMatchObject({ ok: true, problem: 'too_many_gone', removed: 0, gone: 0 });
    expect(memberOf('oid-m0')).toBeDefined();
    ms.state.directory = [entry('oid-o', 'Olga Owner', 'olga@example.test'), NORA, PAUL, ...many];
    await sync();
  });

  it('does not bring back someone an owner removed, until owners take that back', async () => {
    const nora = memberOf('oid-n')!;
    expect((await olga.http('DELETE', `/api/admin/members/${nora.id}`)).status).toBe(200);
    expect((await sync()).result).toMatchObject({ leftOut: 1, added: 0 });
    expect(memberOf('oid-n')).toBeUndefined();
    expect((await olga.http('GET', '/api/admin/directory')).json.leftOut).toBe(1);
    expect(await olga.http('DELETE', '/api/admin/directory/left-out')).toEqual({ status: 200, json: { ok: true } });
    expect((await sync()).result).toMatchObject({ leftOut: 0, added: 1 });
  });

  it('makes a desk of the floor plan named for an address the place of that person', async () => {
    const seed = server.db.createUser({ provider: 'seed', tenant_id: '', subject: 'desk-test', email: 'Desk.Dora@example.test', name: 'Dora' });
    const seat = server.db.createMembership(seed.id, 'member', null);
    ms.state.directory = [...ms.state.directory, entry('oid-d', 'Dora Desk', 'desk.dora@example.test')];
    expect((await sync()).result).toMatchObject({ claimed: 1, added: 0 });
    expect(memberOf('oid-d')).toMatchObject({ id: seat.id, provider: 'entra', name: 'Dora Desk', directory: 1 });
  });

  it('writes each reading down with counts only, and who asked', async () => {
    const lines = await audit();
    expect(lines.length).toBeGreaterThan(5);
    expect(lines[0]).toMatchObject({ actor: { memberId: olga.memberId }, detail: expect.objectContaining({ listed: expect.any(Number), added: expect.any(Number) }) });
    expect(JSON.stringify(lines)).not.toMatch(/nora|Nora|paul|Dora|oid-/);
  });

  it('tells the welcome balloons that one found later is new, and that many found at once were there before', async () => {
    const before = imports.length, listed = ms.state.directory;
    ms.state.directory = [...listed, entry('oid-new', 'Nina New', 'nina@example.test')];
    expect((await sync()).result).toMatchObject({ problem: null, added: 1 });
    expect(imports).toHaveLength(before);
    const many = Array.from({ length: 11 }, (_, i) => entry(`oid-dept-${i}`, `Dept ${i}`, `dept${i}@example.test`));
    ms.state.directory = [...ms.state.directory, ...many];
    expect((await sync()).result).toMatchObject({ problem: null, added: 11 });
    expect(imports).toHaveLength(before + 1);
    expect([...imports.at(-1)!].sort()).toEqual(many.map(p => memberOf(p.id)!.id).sort());
  });

  it('a Probelauf says what a reading would do, and changes nothing', async () => {
    const listed = ms.state.directory, lines = (await audit()).length, last = server.db.setting('directory.last');
    const gone = listed.find(p => p.id === 'oid-new')!;
    ms.state.directory = [...listed.filter(p => p !== gone && p.id !== 'oid-o'), entry('oid-try', 'Tara Try', 'tara@example.test'), entry('oid-o', 'Olga O.', 'olga@example.test')];
    const tried = await olga.http('POST', '/api/admin/directory/try');
    expect(tried.status).toBe(200);
    expect(tried.json.result).toMatchObject({ ok: true, problem: null, added: 1, renamed: 1, removed: 1 });
    expect(memberOf('oid-try')).toBeUndefined();
    expect(memberOf('oid-new')).toBeDefined();
    expect(memberOf('oid-o')!.ms_name).toBe('Olga Owner');
    expect((await audit()).length).toBe(lines);
    expect(server.db.setting('directory.last')).toBe(last);
    ms.state.directory = listed;
  });

  it('takes over a desk of the floor plan by the mail address too, and one without an address by a name only it and one person have', async () => {
    const seat = (subject: string, email: string, name: string) => server.db.createMembership(server.db.createUser({ provider: 'seed', tenant_id: '', subject, email, name }).id, 'member', null).id;
    const byMail = seat('desk-mail', 'm.mara@example.test', 'Mara'), byName = seat('desk-erik', '', 'Erik Empty');
    const twinA = seat('desk-twin-a', '', 'Tom Twin'), twinB = seat('desk-twin-b', '', 'Tom Twin'), solo = seat('desk-solo', '', 'Sam Same');
    ms.state.directory = [...ms.state.directory,
      entry('oid-mara', 'Mara Mail', 'mara@example.test', { mail: 'M.Mara@example.test' }),
      entry('oid-erik', ' erik EMPTY ', 'erik@example.test'),
      entry('oid-tom', 'Tom Twin', 'tom@example.test'),
      entry('oid-sam1', 'Sam Same', 'sam1@example.test'), entry('oid-sam2', 'Sam Same', 'sam2@example.test')];
    // A Probelauf names, for owners, the desks it would leave to nobody.
    const unclaimed = (await olga.http('POST', '/api/admin/directory/try')).json.result.unclaimed as string[];
    expect(unclaimed.filter(n => ['Tom Twin', 'Sam Same', 'Erik Empty', 'Mara'].includes(n))).toEqual(['Sam Same', 'Tom Twin', 'Tom Twin']);
    expect((await sync()).result).toMatchObject({ problem: null, claimed: 2, added: 3 });
    expect(memberOf('oid-mara')!.id).toBe(byMail);
    expect(memberOf('oid-erik')!.id).toBe(byName);
    // Two desks of that name, or two people of it: which is whose is not known, so neither is taken.
    expect([memberOf('oid-tom')!.id, memberOf('oid-sam1')!.id, memberOf('oid-sam2')!.id].filter(id => [twinA, twinB, solo].includes(id))).toEqual([]);
    expect(server.db.allMembers().filter(m => [twinA, twinB, solo].includes(m.id)).map(m => m.provider)).toEqual(['seed', 'seed', 'seed']);
  });

  it('never takes away a desk: one taken over, or one given to someone who never came', async () => {
    const listed = ms.state.directory, sam = memberOf('oid-sam1')!;
    server.db.sql.prepare('UPDATE memberships SET desk_area_id = ? WHERE id = ?').run(server.runtime.desks().find(d => !d.memberId)!.areaId, sam.id);
    ms.state.directory = listed.filter(p => p.id !== 'oid-erik' && p.id !== 'oid-sam1');
    expect((await sync()).result).toMatchObject({ problem: null, removed: 0, gone: 2 });
    expect(memberOf('oid-erik')).toMatchObject({ directory: 2 });
    expect(memberOf('oid-sam1')).toMatchObject({ id: sam.id, directory: 2 });
    ms.state.directory = listed;
    await sync();
  });

  it('forgets someone left out once the directory no longer lists them', async () => {
    const nina = memberOf('oid-new')!;
    expect((await olga.http('DELETE', `/api/admin/members/${nina.id}`)).status).toBe(200);
    expect((await sync()).result).toMatchObject({ leftOut: 1 });
    expect((await olga.http('GET', '/api/admin/directory')).json.leftOut).toBe(1);
    ms.state.directory = ms.state.directory.filter(p => p.id !== 'oid-new');
    await sync();
    expect((await olga.http('GET', '/api/admin/directory')).json.leftOut).toBe(0);
  });

  it('never takes part of the list for all of it', async () => {
    const listed = ms.state.directory, people = server.db.allMembers().length;
    ms.state.directoryPageSize = 3;
    ms.state.directoryNextLink = 'https://elsewhere.example/users?$skiptoken=3';
    expect((await sync()).result).toMatchObject({ ok: false, problem: 'partial', removed: 0 });
    ms.state.directoryNextLink = '';
    // More pages than a reading follows.
    ms.state.directoryPageSize = 1;
    ms.state.directory = [...listed, ...Array.from({ length: 61 }, (_, i) => entry(`oid-far-${i}`, `Far ${i}`, `far${i}@example.test`))];
    expect((await sync()).result).toMatchObject({ ok: false, problem: 'partial', added: 0 });
    expect(server.db.allMembers().length).toBe(people);
    ms.state.directoryPageSize = 0;
    ms.state.directory = listed;
  });

  it('avatar import, then directory sync (real + Probelauf): the imported look is put on, in the same step', async () => {
    const look = { skin: 'dark', hair: { style: 'afro', color: 'blonde' }, top: { type: 'hoodie', color: 'orange' }, hat: 'beanie', glasses: 'sunglasses' };
    const imported = await olga.http('POST', '/api/admin/avatars', { file: { format: 'hallway-avatars', version: 1, people: [{ email: 'gina@example.test', avatar: look }] } });
    expect(imported.status).toBe(200);
    const pending = () => (server.db.sql.prepare('SELECT count(*) AS n FROM pending_avatars').get() as { n: number }).n;
    expect(pending()).toBe(1);
    const listed = ms.state.directory;
    ms.state.directory = [...listed, entry('oid-gina', 'Gina Gather', 'gina@example.test')];
    // The Probelauf puts it on and takes it back: the look stays kept, nobody is made.
    expect((await olga.http('POST', '/api/admin/directory/try')).json.result).toMatchObject({ ok: true, problem: null, added: 1 });
    expect(memberOf('oid-gina')).toBeUndefined();
    expect(pending()).toBe(1);
    // The reading itself: Gina is made, wearing the look from the import, and the kept look is used up.
    expect((await sync()).result).toMatchObject({ ok: true, problem: null, added: 1 });
    const gina = memberOf('oid-gina')!;
    expect(JSON.parse(gina.outfit_json)).not.toEqual(startingOutfit('oid-gina'));
    expect(JSON.parse(gina.outfit_json)).toMatchObject({ hat: expect.any(Number) });
    expect(pending()).toBe(0);
  });

  it('is not for members', async () => {
    const paul = await (await ms.signIn(server.base, { oid: 'oid-p', name: 'Paul Present', preferred_username: 'paul@example.test' })).connect();
    for (const [method, path] of [['GET', '/api/admin/directory'], ['POST', '/api/admin/directory'], ['POST', '/api/admin/directory/try'], ['DELETE', '/api/admin/directory/left-out']] as const) {
      expect(await paul.http(method, path), `${method} ${path}`).toEqual({ status: 403, json: { code: 'not_allowed' } });
    }
    paul.close();
  });
});

describe('an office without the directory', () => {
  it('says so, and reads nothing', async () => {
    const ms = await mockMicrosoft();
    const server = await startServer(ms.settings({ ownerEmails: ['olga@example.test'] }));
    const olga = await ms.signIn(server.base, OLGA);
    expect((await olga.http('GET', '/api/admin/directory')).json).toEqual({ enabled: false, everyHours: null, last: null, leftOut: 0 });
    expect(await olga.http('POST', '/api/admin/directory')).toEqual({ status: 409, json: { code: 'directory_off' } });
    expect(await olga.http('POST', '/api/admin/directory/try')).toEqual({ status: 409, json: { code: 'directory_off' } });
    expect(ms.state.directoryReads).toEqual([]);
    await server.close();
    await ms.close();
  });
});

describe('the copies of the database made before a change', () => {
  it('are deleted once older than 30 days, and nothing else is', () => {
    const dir = mkdtempSync(join(tmpdir(), 'vo-copies-')), db = join(dir, 'office.sqlite'), now = Date.now();
    const file = (name: string, days: number) => { const p = join(dir, name); writeFileSync(p, 'x'); const t = (now - days * 86400_000) / 1000; utimesSync(p, t, t); return p; };
    const oldDir = file('office.sqlite.before-directory-2026-01-01', 31), oldLayout = file('office.sqlite.before-layout-2026-01-01', 40);
    const young = file('office.sqlite.before-directory-2026-12-01', 5), other = file('office.sqlite-wal', 90), self = file('office.sqlite', 90);
    expect(pruneCopies(db, now)).toBe(2);
    expect([oldDir, oldLayout, young, other, self].map(existsSync)).toEqual([false, false, true, true, true]);
    expect(pruneCopies(':memory:')).toBe(0);
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('desks of the floor plan named by a first name', () => {
  const person = (id: string, name: string, more: Record<string, string> = {}) => ({ id, name, email: `${id}@example.test`, mail: '', ...more });
  it('pair a whole name first, then a name that begins exactly one person\'s, and never one that fits two', () => {
    const pairs = pairSeeds(
      [{ id: 's-robin', name: 'Robin' }, { id: 's-emil', name: 'Emil' }, { id: 's-falk', name: ' Emil  Falk ' }, { id: 's-lukas', name: 'Lukas Strauss' }, { id: 's-hoelzer', name: 'Bastian Hölzer' }, { id: 's-al', name: 'Anna Louise' }, { id: 's-nova', name: 'Nova' }, { id: 's-konrad', name: 'Konrad' }],
      [person('robin', 'Robin Meyer'), person('hoelzer', 'Bastian Hoelzer'), person('falk', 'Emil Falk'), person('brandt', 'Emil Brandt'), person('lukas', 'Lukas Strauß'), person('mj', 'Anna Louise Abc'), person('konrad', 'Weber, Konrad', { given: 'Konrad', surname: 'Weber' })]);
    expect(Object.fromEntries(pairs)).toEqual({ 's-robin': 'robin', 's-hoelzer': 'hoelzer', 's-falk': 'falk', 's-lukas': 'lukas', 's-al': 'mj', 's-konrad': 'konrad' });
    // A first name only for those the first reading listed; a whole name for everyone.
    expect(Object.fromEntries(pairSeeds([{ id: 'c', name: 'Robin' }, { id: 'k', name: 'Konrad Weber' }], [person('robin', 'Robin Meyer'), person('konrad', 'Konrad Weber')], new Set(['someone-else'])))).toEqual({ k: 'konrad' });
    // Someone hired since still makes a first name ambiguous.
    expect(pairSeeds([{ id: 'c', name: 'Robin' }], [person('robin', 'Robin Meyer'), person('new', 'Robin Neu')], new Set(['robin'])).size).toBe(0);
    // One desk "Max" and two people it fits, or two desks "Max" and one person: nobody's.
    expect(pairSeeds([{ id: 'a', name: 'Max' }, { id: 'b', name: 'Max' }], [person('m', 'Max Muster')]).size).toBe(0);
  });

  let ms: Awaited<ReturnType<typeof mockMicrosoft>>;
  let server: Awaited<ReturnType<typeof startServer>>;
  let olga: TestClient;
  afterAll(async () => { olga?.close(); await server?.close(); await ms?.close(); });

  it('a reading gives them to the person they name, and merges a place an earlier reading made into the desk', async () => {
    ms = await mockMicrosoft();
    server = await startServer(ms.settings({ teamsConsent: 'organisation', ownerEmails: ['olga@example.test'], directory: { graphUrl: ms.graphUrl, everyMs: 3600000, startDelayMs: 3600000 }, rateLimits: { ...DEFAULT_RATE_LIMITS, directory: 500 } }));
    olga = await (await ms.signIn(server.base, OLGA)).connect();
    const db = server.db, free = server.runtime.desks().filter(d => !d.memberId).map(d => d.areaId);
    // Six of the placeholders below sit at a desk; the floor plan leaves five free. The sixth desk is taken from a placeholder
    // of the floor plan that no one in this test is named like. (Without it the last one got `undefined` as its desk, which
    // Node 24's node:sqlite refuses and newer versions store as no desk.)
    const spare = db.allMembers().find(m => m.provider === 'seed' && m.desk_area_id != null && m.name !== 'Pippa' && !/^(Olga|Robinus|Emilo|Novax|Idalia|Ottilie|Olek|Ottokar)/.test(m.name))!;
    free.push(spare.desk_area_id!);
    db.sql.prepare('DELETE FROM memberships WHERE id = ?').run(spare.id);
    const seat = (name: string, desk = true) => {
      const user = db.createUser({ provider: 'seed', tenant_id: '', subject: `seed-${name}`, email: '', name });
      const deskAreaId = desk ? free.shift() : null;
      if (deskAreaId === undefined) throw new Error(`no free desk left for ${name}`);
      const m = db.createMembership(user.id, 'member', deskAreaId);
      db.sql.prepare('UPDATE memberships SET last_x = 3, last_y = 4 WHERE id = ?').run(m.id);
      return { userId: user.id, id: m.id, desk: m.desk_area_id! };
    };
    const robinus = seat('Robinus'), emilo = seat('Emilo'), falk = seat('Emilo Falk'), novax = seat('Novax', false), idalia = seat('Idalia'), ottilie = seat('Ottilie');
    // What the first reading on the live office did: places for Idalia and Ottilie, next to their desks. Ottilie got a desk of her own since.
    const made = (oid: string, name: string, desk: number | null = null) => {
      const user = db.createUser({ provider: 'entra', tenant_id: TENANT, subject: oid, email: `${oid}@example.test`, name });
      db.setDirectoryState(user.id, 1);
      return db.createMembership(user.id, 'member', desk, true, oid).id;
    };
    // (Her desk was a desk of the floor plan's placeholder "Pippa" before.)
    const pippa = db.allMembers().find(m => m.provider === 'seed' && m.name === 'Pippa')!, ownDesk = pippa.desk_area_id!;
    db.sql.prepare('UPDATE memberships SET desk_area_id = NULL WHERE id = ?').run(pippa.id);
    const idaliaPlace = made('oid-idalia', 'Idalia Lang'), ottiliePlace = made('oid-ottilie', 'Ottilie Own', ownDesk);
    server.runtime.fromDirectory([idaliaPlace, ottiliePlace]);
    // Who the first reading listed (as on the live office): a desk named by a first name is only for them.
    db.setSetting('directory.firstListed', JSON.stringify(['oid-o', 'oid-robinus', 'oid-ef', 'oid-eb', 'oid-idalia', 'oid-ottilie', 'oid-ottokar']));
    const olek = seat('Olek');
    // A placeholder without a desk: nothing to move, so nothing is merged.
    const ottokar = seat('Ottokar', false), ottokarPlace = made('oid-ottokar', 'Ottokar Plain');
    ms.state.directory = [entry('oid-o', 'Olga Owner', 'olga@example.test'), entry('oid-robinus', 'Robinus Meyer', 'robinus@example.test'),
      entry('oid-ef', 'Emilo Falk', 'ef@example.test'), entry('oid-eb', 'Emilo Brandt', 'eb@example.test'),
      entry('oid-idalia', 'Idalia Lang', 'oid-idalia@example.test'), entry('oid-ottilie', 'Ottilie Own', 'oid-ottilie@example.test'),
      // Hired since: only a desk with their whole name or address would be theirs.
      entry('oid-olek', 'Olek Neu', 'olek@example.test'), entry('oid-ottokar', 'Ottokar Plain', 'oid-ottokar@example.test')];
    const mine = (r: any) => (r.unclaimed as string[]).filter(n => ['Robinus', 'Emilo', 'Emilo Falk', 'Novax', 'Idalia', 'Ottilie', 'Olek'].includes(n));
    // The Probelauf says so first, and changes nothing.
    const tried = (await olga.http('POST', '/api/admin/directory/try')).json.result;
    expect(tried).toMatchObject({ ok: true, claimed: 2, merged: 1 });
    expect(mine(tried)).toEqual(['Emilo', 'Novax', 'Olek', 'Ottilie']);
    // For owners, which placeholder would go to whom.
    expect(tried.pairs).toEqual(expect.arrayContaining([{ placeholder: 'Robinus', person: 'Robinus Meyer', kind: 'claim' }, { placeholder: 'Emilo Falk', person: 'Emilo Falk', kind: 'claim' }, { placeholder: 'Idalia', person: 'Idalia Lang', kind: 'merge' }]));
    expect(tried.pairs).toHaveLength(3);
    expect(db.member(idalia.id)).toBeDefined();
    const r = (await olga.http('POST', '/api/admin/directory')).json.result;
    expect(r).toMatchObject({ ok: true, problem: null, claimed: 2, merged: 1 });
    const of = (oid: string) => db.allMembers().find(m => m.subject === oid)!;
    expect(of('oid-robinus')).toMatchObject({ id: robinus.id, desk_area_id: robinus.desk, provider: 'entra' });
    expect(of('oid-ef')).toMatchObject({ id: falk.id, desk_area_id: falk.desk });
    // "Emilo" fits two people: the desk keeps its placeholder, and Emilo Brandt gets a place of his own.
    expect(of('oid-eb')).toMatchObject({ desk_area_id: null });
    expect(db.member(emilo.id)).toMatchObject({ provider: 'seed', desk_area_id: emilo.desk });
    // Idalia's place gets her desk (and where she stood), and the placeholder goes, on the pages too.
    expect(of('oid-idalia')).toMatchObject({ id: idaliaPlace, desk_area_id: idalia.desk, last_x: 3, last_y: 4 });
    expect(db.getUser(of('oid-idalia').user_id)!.from_seed).toBe(1);
    expect(db.member(idalia.id)).toBeUndefined();
    expect(db.getUser(idalia.userId)).toBeUndefined();
    await until(() => !olga.mirror.member(idalia.id) && olga.mirror.member(idaliaPlace)?.deskId === idalia.desk);
    // Ottilie has a desk of her own: both stay as they are.
    expect(of('oid-ottilie')).toMatchObject({ id: ottiliePlace, desk_area_id: ownDesk });
    expect(db.member(ottilie.id)).toMatchObject({ provider: 'seed', desk_area_id: ottilie.desk });
    // Novax names nobody, and Olek came after the first reading.
    expect(db.member(novax.id)).toMatchObject({ provider: 'seed' });
    expect(db.member(olek.id)).toMatchObject({ provider: 'seed' });
    expect(db.member(ottokar.id)).toMatchObject({ provider: 'seed' });
    expect(db.member(ottokarPlace)).toMatchObject({ desk_area_id: null });
    expect(of('oid-olek')).toMatchObject({ desk_area_id: null });
    // A second reading changes nothing more.
    expect((await olga.http('POST', '/api/admin/directory')).json.result).toMatchObject({ claimed: 0, merged: 0, added: 0 });
  });
});
