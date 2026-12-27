/**
 * The life of the office in the server (round two): the first read is a baseline; a darts match,
 * a key result at its goal, a bug closed, a task done, a new event each reach every member once;
 * beetles know the member of their assignee; birthdays carry no year anywhere and a member can hide
 * theirs; who signs in for the first time is welcomed; guests learn nothing; a feature switched
 * off asks Aya nothing more. Aya is two stand-ins on this machine (mock-aya.ts); everything in them
 * is made up.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BusyLine, BusyRecord } from '@vo/shared';
import { listRecord, mockAya, personRecord, ticketRecord, touchRecord, type MockAya } from './mock-aya.ts';
import { DEMO_ORG, EXAMPLE_ORG } from './busy-feeds.ts';
import { dayIn } from './aya.ts';
import { TestClient, startServer, until } from './testkit.ts';

const KEY_U = 'key-example-life-not-real', KEY_A = 'key-demo-life-not-real';
const U_CRM = 'wsexamplecrm', U_EVENTS = 'wsexampleteam', U_OKR = 'wsexamplegoals';
const A_CRM = 'wsdemocrm', A_TICKETS = 'wsdemoissues', A_MASTER = 'wsdemodirectory';
const LIFE = new Set(['dartsGames', 'tableGames', 'tablePlayers', 'teamEvents', 'goalResults', 'issue', 'iteration', 'staff']);
const TZ = 'Europe/Berlin';
const today = dayIn(TZ);
const [, MM, DD] = today.split('-');
const BIRTH_YEAR = '1911';
/** The year as a number of its own (not part of a port, a time or another number). */
const YEAR = new RegExp(`(^|[^0-9])${BIRTH_YEAR}([^0-9]|$)`);

let u: MockAya, a: MockAya;
let server: Awaited<ReturnType<typeof startServer>>;
let olga: TestClient, ada: TestClient, bo: TestClient, guest: TestClient;
const logged: any[] = [];
const iso = (ms = Date.now()) => new Date(ms).toISOString();
const busyLines = (c: TestClient): BusyLine[] => c.events.filter(e => e.kind === 'busy').map(e => (e as { line: BusyLine }).line);
const record = (c: TestClient): BusyRecord | undefined => c.mirror.confirmed.get('busy', 'main');
const lifeRequests = () => [...u.requests, ...a.requests].filter(r => LIFE.has(r.spec));
const signIn = async (name: string) => { const c = new TestClient(server.base); expect((await c.http('POST', '/api/auth/dev', { name, email: `${name.toLowerCase()}@example.test` })).status).toBe(200); return c; };

beforeAll(async () => {
  u = await mockAya({ workspace: U_CRM, key: KEY_U });
  a = await mockAya({ workspace: A_CRM, key: KEY_A });
  u.records.crmDeals = []; u.records.webLeads = []; u.records.crmCampaigns = [];
  a.records.salesDeals = []; a.records.signupOrgs = []; a.records.signupUsers = [];
  u.workspaces[U_EVENTS] = {
    staff: [
      personRecord('um-ada', 'Ada Lovelace', 'Ada@Example.test', { birthday: `${BIRTH_YEAR}-${MM}-${DD}`, streak: 12, elo: 1310, games: 6 }),
      personRecord('um-bo', 'Bo Beispiel', 'bo@example.test', { birthday: '1985-01-01', since: today, streak: 4, elo: 1190, games: 3 }),
      personRecord('um-cy', 'Cy Nobody', 'cy@elsewhere.test', { streak: 30, elo: 1500, games: 0 }),
    ],
    dartsGames: [listRecord('dm-1', { match_state__value: 'closed', finished_at__value: iso(Date.now() - 86400_000) }, { title: 'Spiel 150' })],
    tableGames: [],
    tablePlayers: [
      listRecord('kp-1', { player__computed_title: 'Ada Lovelace', rating__value: 1250, games_played__value: 4 }),
      listRecord('kp-2', { player__computed_title: 'Cy Nobody', rating__value: 1400, games_played__value: 0 }),
    ],
    teamEvents: [listRecord('ev-1', { title__value: 'Sommerfest', starts_at__value: iso(Date.now() + 20 * 86400_000), stage__value: 'scheduled', location__value: 'Garten', attendee_count__value: 12 })],
  };
  u.workspaces[U_OKR] = {
    goalResults: [
      listRecord('kr-g1', { progress__value: 40, level__value: 'global', active__value: true, goal__computed_title: 'Wachstum' }, { title: 'ARR verdoppeln' }),
      listRecord('kr-t1', { progress__value: 80, level__value: 'team', active__value: true }, { title: 'Release jeden Monat' }),
      listRecord('kr-p1', { progress__value: 99, level__value: 'person', active__value: true }, { title: 'Personal goal' }),
    ],
  };
  a.workspaces[A_MASTER] = { staff: [personRecord('am-ada', 'Ada L.', 'ada@example.test'), personRecord('am-bo', 'Bo B.', 'bo@example.test')] };
  a.workspaces[A_TICKETS] = {
    iteration: [listRecord('sp-12', { name__value: 'Sprint Dezember', status__value: 'current', start__value: '2026-12-01', until__value: '2026-12-31' }, { title: 'Sprint 12 (Dezember)' })],
    issue: [
      ticketRecord('b-1', 'Login hakt', 'open', { assignee: 'am-ada' }),
      ticketRecord('b-2', 'Export leer', 'inProgress', { assignee: 'am-nobody' }),
      ticketRecord('b-3', 'Kein Bug', 'open', { category: 'feature', assignee: 'am-ada' }),
      ticketRecord('t-1', 'Task eins', 'open', { category: 'feature', assignee: 'am-bo', sprint: 'sp-12' }),
      ticketRecord('t-2', 'Task zwei', 'inReview', { category: 'feature', assignee: 'am-bo', sprint: 'sp-12' }),
      ticketRecord('t-3', 'Task drei', 'closed', { category: 'feature', sprint: 'sp-12' }),
      ticketRecord('t-4', 'Task vier', 'open', { category: 'feature', sprint: 'sp-12' }),
    ],
  };
  // No seating file: the desks of the layout are seeded without addresses, and claimed by name at a first sign-in.
  server = await startServer({ seatingPath: '/nonexistent/seating.json', ayaTestGapMs: 0, ayaTimeZone: TZ, busyHotMs: 150, busyHours: 'always', busyBudget: 100000, busyRetryMs: [10, 10], log: true, logStream: { write: (line: string) => { logged.push(JSON.parse(line)); } } as any });
  olga = await signIn('Olga');
  ada = await signIn('Ada');
  bo = await signIn('Bo');
  for (const c of [olga, ada, bo]) await c.connect();
  const invite = (await olga.http('POST', '/api/invites', {})).json;
  guest = new TestClient(server.base);
  expect((await guest.http('POST', '/api/invites/accept', { token: new URL(invite.url).searchParams.get('invite'), name: 'Gast' })).status).toBe(200);
  await guest.connect();
  olga.act('guest.admit', { memberId: guest.memberId });
  await until(() => !!guest.mirror.member(guest.memberId) && !guest.mirror.member(guest.memberId)!.waiting);
  await olga.http('POST', '/api/admin/aya/connections', { label: 'Example Co', baseUrl: u.url, orgId: EXAMPLE_ORG, peopleWorkspace: U_EVENTS, features: { presence: { on: false } }, key: KEY_U });
  await olga.http('POST', '/api/admin/aya/connections', { label: 'Demo Org', baseUrl: a.url, orgId: DEMO_ORG, peopleWorkspace: A_MASTER, features: { presence: { on: false } }, key: KEY_A });
});
afterAll(async () => { await server?.close(); await u?.close(); await a?.close(); });

describe('the life of the office', () => {
  it('asks nothing while Aya is off', async () => {
    await new Promise(r => setTimeout(r, 400));
    expect(lifeRequests()).toEqual([]);
  });

  it('a baseline: darts, events, thermometers, beetles at their assignee, the sprint board, the plant; birthdays and new colleagues by id', async () => {
    expect((await olga.http('POST', '/api/admin/aya', { enabled: true })).status).toBe(200);
    await until(() => { const r = record(ada); return !!r?.sprint && (r.bugs?.total ?? 0) > 0 && (r.darts?.leaders.length ?? 0) > 0 && (r.events?.length ?? 0) > 0 && (r.okr?.length ?? 0) > 0 && !!r.streak && (r.foosball?.leaders.length ?? 0) > 0
      // The people of Demo Org may come a read after its bugs: the beetle finds its assignee then.
      && !!r.bugs?.items.find(b => b.id === 'b-1')?.memberId; });
    const r = record(ada)!;
    expect(r.darts!.matches.map(m => m.id)).toEqual(['dm-1']);
    // Only who played, by ELO; the member of the office where the address matches (case does not matter).
    expect(r.darts!.leaders).toEqual([{ name: 'Ada Lovelace', score: 1310, memberId: ada.memberId }, { name: 'Bo Beispiel', score: 1190, memberId: bo.memberId }]);
    // The kicker table too: only who played.
    expect(r.foosball!.leaders).toEqual([{ name: 'Ada Lovelace', score: 1250 }]);
    expect(r.events![0]).toMatchObject({ id: 'ev-1', title: 'Sommerfest', place: 'Garten', going: 12, link: `${u.url.replace('//127', '//127')}/workspace/${U_EVENTS}/record/teamEvents/ev-1` });
    // Company first, never personal.
    expect(r.okr!.map(k => [k.id, k.progress])).toEqual([['kr-g1', 40], ['kr-t1', 80]]);
    // Open bugs only (no features), each with the member it is assigned to where the office knows them.
    expect(r.bugs!.items.map(b => [b.id, b.memberId ?? null])).toEqual([['b-1', ada.memberId], ['b-2', null]]);
    expect(JSON.stringify(r)).not.toContain('Internal description');
    expect(JSON.stringify(r)).not.toContain('am-ada');
    expect(r.sprint).toMatchObject({ item: { title: 'Sprint Dezember' }, done: 1, total: 4, start: '2026-12-01', end: '2026-12-31' });
    expect(r.streak).toEqual({ days: 12, stage: 4 });
    expect(r.people!.birthday).toEqual([ada.memberId]);
    expect(r.people!.welcome).toEqual([bo.memberId]);
    // No year, no age: anywhere in what members get, or in the log.
    expect(JSON.stringify(r)).not.toMatch(YEAR);
    expect(JSON.stringify(busyLines(ada))).not.toMatch(YEAR);
    expect(JSON.stringify(logged)).not.toMatch(YEAR);
    expect(JSON.stringify(logged)).not.toContain(`${BIRTH_YEAR}-${MM}-${DD}`);
    expect(JSON.stringify(logged)).not.toContain('birthDate');
    // The baseline announces no match, no bug, no task; the birthday and the welcome are told once.
    expect(busyLines(ada).map(l => l.kind).sort()).toEqual(['birthday', 'welcome']);
    expect(busyLines(ada).find(l => l.kind === 'birthday')).toMatchObject({ memberId: ada.memberId, params: { name: 'Ada' }, icon: 'birthday' });
    expect(r.ticker.map(l => l.kind).sort()).toEqual(['birthday', 'welcome']);
    // Read through the workspace that owns each list, with constant values only.
    const lifeLists = () => new Set(lifeRequests().map(q => `${q.workspace}/${q.spec}`));
    // Every list is read in the first looks, but not necessarily before the record has what was waited for above.
    await until(() => lifeLists().size >= 9);
    expect(lifeLists()).toEqual(new Set([
      `${U_EVENTS}/staff`, `${U_EVENTS}/dartsGames`, `${U_EVENTS}/tableGames`, `${U_EVENTS}/tablePlayers`, `${U_EVENTS}/teamEvents`, `${U_OKR}/goalResults`,
      `${A_MASTER}/staff`, `${A_TICKETS}/issue`, `${A_TICKETS}/iteration`,
    ]));
    // Constant values only, but for "from now on", which is Aya's own `now()`, not the office's clock.
    const exprs = lifeRequests().flatMap(q => JSON.stringify(q.query).match(/"valueType":"dateExpression","value":"[^"]*"/g) ?? []);
    expect(exprs.length).toBeGreaterThan(0);
    expect(new Set(exprs)).toEqual(new Set(['"valueType":"dateExpression","value":"now()"']));
    // Titles from their own columns: the computed title of a ticket or a sprint is not its name.
    expect(JSON.stringify(r)).not.toContain(' · ');
    expect(JSON.stringify(r)).not.toContain('Sprint 12 (Dezember)');
    // Guests: nothing.
    expect(record(guest)).toBeUndefined();
    expect(busyLines(guest)).toEqual([]);
  });

  it('a darts match finished: one line, the leaderboard read again', async () => {
    const before = u.requests.filter(q => q.spec === 'staff').length;
    u.workspaces[U_EVENTS].dartsGames.push(listRecord('dm-2', { match_state__value: 'closed', finished_at__value: iso() }, { title: 'Spiel 151' }));
    (u.workspaces[U_EVENTS].staff[1].values as any).darts_rating__value = 1400;
    await until(() => busyLines(ada).some(l => l.kind === 'darts'));
    const line = busyLines(ada).find(l => l.kind === 'darts')!;
    // Nobody named: whether both players allow it is not known.
    expect(line).toMatchObject({ icon: 'darts', feature: 'darts', params: {}, item: { id: 'dm-2' } });
    await until(() => record(ada)!.darts!.leaders[0]?.name === 'Bo Beispiel');
    expect(u.requests.filter(q => q.spec === 'staff').length).toBeGreaterThan(before);
    expect(record(ada)!.darts!.matches.map(m => m.id)).toEqual(['dm-2', 'dm-1']);
    expect(busyLines(guest)).toEqual([]);
  });

  it('a key result at its goal: the bubbles (not on the ticker) and a line', async () => {
    touchRecord(u.workspaces[U_OKR].goalResults[0], { progress__value: 100 });
    await until(() => busyLines(ada).some(l => l.kind === 'okr'));
    expect(busyLines(ada).filter(l => l.kind === 'okrRise')).toHaveLength(1);
    expect(busyLines(ada).find(l => l.kind === 'okr')!.params).toEqual({ kr: 'ARR verdoppeln' });
    await until(() => record(ada)!.ticker.some(l => l.kind === 'okr'));
    expect(record(ada)!.ticker.some(l => l.kind === 'okrRise')).toBe(false);
    expect(record(ada)!.okr![0]).toMatchObject({ id: 'kr-g1', progress: 100 });
  });

  it('a bug closed: its beetle goes, one line with the title only', async () => {
    touchRecord(a.workspaces[A_TICKETS].issue[0], { status__value: 'closed' });
    await until(() => busyLines(ada).some(l => l.kind === 'bugFixed'));
    const line = busyLines(ada).find(l => l.kind === 'bugFixed')!;
    expect(line).toMatchObject({ params: { title: 'Login hakt' }, item: { id: 'b-1', memberId: ada.memberId } });
    await until(() => record(ada)!.bugs!.total === 1);
    expect(record(ada)!.bugs!.items.map(b => b.id)).toEqual(['b-2']);
  });

  it('a task done: a check mark above whoever did it (not on the ticker), and the sprint\'s half on the ticker', async () => {
    touchRecord(a.workspaces[A_TICKETS].issue[4], { status__value: 'closed' });
    await until(() => busyLines(ada).some(l => l.kind === 'taskDone'));
    expect(busyLines(ada).find(l => l.kind === 'taskDone')).toMatchObject({ memberId: bo.memberId, feature: 'sprint', icon: 'task' });
    await until(() => busyLines(ada).some(l => l.kind === 'sprintHalf'));
    expect(busyLines(ada).find(l => l.kind === 'sprintHalf')!.params).toEqual({ name: 'Sprint Dezember' });
    await until(() => record(ada)!.sprint!.done === 2);
    expect(record(ada)!.ticker.some(l => l.kind === 'taskDone')).toBe(false);
  });

  it('a new event: one line', async () => {
    u.workspaces[U_EVENTS].teamEvents.push(listRecord('ev-2', { title__value: 'Spieleabend', starts_at__value: iso(Date.now() + 5 * 86400_000), stage__value: 'voting', attendee_count__value: 3 }));
    await until(() => busyLines(ada).some(l => l.kind === 'event'));
    expect(busyLines(ada).find(l => l.kind === 'event')!.params.title).toBe('Spieleabend');
    await until(() => record(ada)!.events!.map(e => e.id).join() === 'ev-2,ev-1');
  });

  it('a member hides their birthday: the cake and its line go for everyone; guests may not ask', async () => {
    expect((await ada.http('GET', '/api/me/busy')).json).toEqual({ birthday: true });
    expect((await guest.http('POST', '/api/me/busy', { birthday: false })).status).toBe(403);
    expect((await ada.http('POST', '/api/me/busy', { birthday: 'no' })).status).toBe(400);
    expect((await ada.http('POST', '/api/me/busy', { birthday: false })).json).toEqual({ birthday: false });
    // The choice is part of what one gets of one's own data.
    expect((await ada.http('GET', '/api/me/export')).json.membership.showBirthdayInOffice).toBe(false);
    await until(() => record(bo)!.people!.birthday.length === 0 && !record(bo)!.ticker.some(l => l.kind === 'birthday'));
    expect((await ada.http('POST', '/api/me/busy', { birthday: true })).json).toEqual({ birthday: true });
    await until(() => record(bo)!.people!.birthday.length === 1);
    // Told once a day: shown again, not announced again.
    expect(busyLines(bo).filter(l => l.kind === 'birthday')).toHaveLength(1);
  });

  it('who signs in for the first time is welcomed: balloons for their first days, one line; a seeded desk claimed is no newcomer', async () => {
    // Mira owns a desk of the seating plan: her membership was there before the busy office first looked.
    const mira = await signIn('Mira');
    await mira.connect();
    expect(mira.mirror.member(mira.memberId)!.deskId).not.toBeNull();
    const neo = await signIn('Neo');
    await neo.connect();
    await until(() => busyLines(ada).some(l => l.kind === 'welcome' && l.memberId === neo.memberId));
    await until(() => record(ada)!.people!.welcome.includes(neo.memberId));
    expect(busyLines(ada).filter(l => l.kind === 'welcome' && l.memberId === neo.memberId)).toHaveLength(1);
    expect(busyLines(ada).some(l => l.kind === 'welcome' && l.memberId === mira.memberId)).toBe(false);
    expect(record(ada)!.people!.welcome).not.toContain(mira.memberId);
    neo.close(); mira.close();
  });

  it('people the directory brought in before they came are no newcomers at their first sign-in; one found later is', async () => {
    // Two places made ahead of a first sign-in (directory.ts): one by an import, one by a later reading.
    const made = (name: string) => {
      const user = server.db.createUser({ provider: 'entra', tenant_id: 'tenant-life', subject: `oid-${name}`, email: `${name}@example.test`, name });
      return server.db.createMembership(user.id, 'member', null, true, user.subject).id;
    };
    const imported = made('ina'), later = made('lars');
    server.busy.knownBefore([imported]);
    // Both sign in for the first time (seen by the office as a last visit).
    server.db.sql.prepare('UPDATE memberships SET last_seen_at = ? WHERE id IN (?, ?)').run(Date.now(), imported, later);
    await until(() => record(ada)!.people!.welcome.includes(later));
    await new Promise(r => setTimeout(r, 400));
    expect(record(ada)!.people!.welcome).not.toContain(imported);
    expect(busyLines(ada).some(l => l.kind === 'welcome' && l.memberId === imported)).toBe(false);
  });

  it('a bug discarded: its beetle goes, and nothing is said (only a closed bug is a fixed one)', async () => {
    const fixed = busyLines(ada).filter(l => l.kind === 'bugFixed').length;
    touchRecord(a.workspaces[A_TICKETS].issue[1], { status__value: 'rejected' });
    await until(() => record(ada)!.bugs!.total === 0);
    await new Promise(r => setTimeout(r, 300));
    expect(busyLines(ada).filter(l => l.kind === 'bugFixed')).toHaveLength(fixed);
  });

  it('a list that changes a lot at once makes a few lines, not a flood', async () => {
    const krs = u.workspaces[U_OKR].goalResults;
    for (let i = 0; i < 8; i++) krs.push(listRecord(`kr-n${i}`, { progress__value: 50, level__value: 'team', active__value: true }, { title: `Neues Ziel ${i}` }));
    const okrReads = () => u.requests.filter(q => q.spec === 'goalResults').length, n = okrReads();
    await until(() => okrReads() >= n + 2);
    const lines = busyLines(ada).length;
    for (let i = 0; i < 8; i++) touchRecord(krs.find(k => k.id === `kr-n${i}`)!, { progress__value: 100 });
    await until(() => busyLines(ada).length > lines);
    await new Promise(r => setTimeout(r, 500));
    // Eight goals reached at once (and eight rises): five lines.
    expect(busyLines(ada).length - lines).toBe(5);
  });

  it('a whole list that suddenly comes back empty while many were known is suspect: nothing changes, nothing is said', async () => {
    const krs = u.workspaces[U_OKR].goalResults;
    const before = record(ada)!.okr!.map(k => k.id), lines = busyLines(ada).length;
    u.workspaces[U_OKR].goalResults = [];
    try {
      await until(() => logged.some(l => l.audit === 'busy.sync.suspect' && l.feed === 'okr'));
      // While it stays empty: read at the feed's pace (warm: 10/3 × 150 ms = 500 ms), not at every look (150 ms), and said once.
      const reads = () => u.requests.filter(q => q.spec === 'goalResults').length, n = reads();
      await new Promise(r => setTimeout(r, 2000));
      expect(reads() - n).toBeLessThanOrEqual(5);
      expect(reads() - n).toBeGreaterThanOrEqual(1);
      expect(logged.filter(l => l.audit === 'busy.sync.suspect' && l.feed === 'okr')).toHaveLength(1);
      expect(record(ada)!.okr!.map(k => k.id)).toEqual(before);
      expect(busyLines(ada)).toHaveLength(lines);
    } finally { u.workspaces[U_OKR].goalResults = krs; }
  });

  it('the tickets of the sprint are read whole once a day; in between only what changed', async () => {
    const reads = () => a.requests.filter(q => q.spec === 'issue' && JSON.stringify(q.query).includes('"iteration"'));
    await until(() => reads().length >= 3);
    const later = reads().slice(1);
    // After the first (whole) read: each asks for what changed since the last read.
    for (const q of later) expect(JSON.stringify(q.query)).toContain('"brickValueKey":"updatedAt","comparator":"greaterThanEqual"');
    expect(JSON.stringify(reads()[0].query)).not.toContain('"comparator":"greaterThanEqual"');
  });

  it('each feature switched off: its part goes and its lists are asked no more', async () => {
    const off = { darts: false, foosball: false, events: false, okr: false, bugs: false, sprint: false, streak: false, welcome: false, birthday: false, coffee: false };
    expect((await olga.http('POST', '/api/admin/busy', off)).status).toBe(200);
    await until(() => { const r = record(ada)!; return !r.darts && !r.foosball && !r.events!.length && !r.okr!.length && !r.bugs && !r.sprint && !r.streak && r.people!.birthday.length === 0 && r.people!.welcome.length === 0 && !r.on.coffee; });
    // The birthday line leaves the ticker with its feature.
    expect(record(ada)!.ticker.some(l => l.kind === 'birthday')).toBe(false);
    await new Promise(r => setTimeout(r, 300));
    const n = lifeRequests().length;
    u.workspaces[U_EVENTS].dartsGames.push(listRecord('dm-3', { match_state__value: 'closed', finished_at__value: iso() }, { title: 'Spiel 152' }));
    await new Promise(r => setTimeout(r, 900));
    expect(lifeRequests().length).toBe(n);
    expect(busyLines(ada).filter(l => l.kind === 'darts')).toHaveLength(1);
    // On again: a new baseline, the match of meanwhile is no news.
    expect((await olga.http('POST', '/api/admin/busy', { darts: true })).status).toBe(200);
    await until(() => record(ada)!.darts?.matches[0]?.id === 'dm-3');
    await new Promise(r => setTimeout(r, 400));
    expect(busyLines(ada).filter(l => l.kind === 'darts')).toHaveLength(1);
  });
});

describe('after a restart', () => {
  it('the people of Aya (kept in memory only) are read again at once, also outside office hours', async () => {
    const dbPath = server.config.dbPath;
    await server.close();
    // Office hours that never come: only what has to be read at once is read.
    server = await startServer({ dbPath, seatingPath: '/nonexistent/seating.json', ayaTestGapMs: 0, ayaTimeZone: TZ, busyHotMs: 150, busyHours: '1-7 0-0', busyBudget: 100000, busyRetryMs: [10, 10] });
    const owner = await signIn('Olga');
    await owner.connect();
    expect((await owner.http('POST', '/api/admin/busy', { birthday: true })).status).toBe(200);
    await until(() => (record(owner)?.people?.birthday.length ?? 0) > 0);
    expect(record(owner)!.people!.birthday).toEqual([ada.memberId]);
    owner.close();
  });
});
