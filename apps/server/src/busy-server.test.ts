/**
 * The busy office in the server: nothing is asked of Aya while it is off or a feature is switched
 * off; the first read is a baseline that announces nothing; a deal won, new leads, a new
 * organisation and a burst of sign-ups reach every member once, as an event and on the ticker;
 * guests learn nothing of it; the owners' routes (switches, mappings, test mapping) and the
 * request budget. Aya is two stand-ins on this machine (mock-aya.ts); everything in them is made up.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BUSY_FEATURES, type BusyLine, type BusyRecord } from '@vo/shared';
import { mockAya, type MockAya, type MockAyaRecord } from './mock-aya.ts';
import { DEMO_ORG, EXAMPLE_ORG } from './busy-feeds.ts';
import { TestClient, startServer, until } from './testkit.ts';

const KEY_U = 'key-example-0000-not-real', KEY_A = 'key-demo-0000-not-real';
const U_CRM = 'wsexamplecrm', A_CRM = 'wsdemocrm', A_CONTENT = 'wsdemocontent';
const U_EVENTS = 'wsexampleteam', U_OKR = 'wsexamplegoals', A_TICKETS = 'wsdemoissues';
const PEOPLE_U = 'wsexamplepeople', PEOPLE_A = 'wsdemopeople';

let u: MockAya, a: MockAya;
let server: Awaited<ReturnType<typeof startServer>>;
let olga: TestClient, ada: TestClient, guest: TestClient;
const logged: any[] = [];
const iso = (ms = Date.now()) => new Date(ms).toISOString();
const deal = (id: string, status: string, more: Record<string, unknown> = {}, created = iso(Date.now() - 30 * 86400_000)): MockAyaRecord =>
  ({ id, createdAt: created, updatedAt: iso(), values: { deal_stage__value: status, headline__value: `Topic ${id}`, customer__computed_title: `Company ${id}`, monetary_value__value: 98765, ...more } });
const touch = (r: MockAyaRecord, values: Record<string, unknown>) => { Object.assign(r.values, values); r.updatedAt = iso(); };
const busyLines = (c: TestClient): BusyLine[] => c.events.filter(e => e.kind === 'busy').map(e => (e as { line: BusyLine }).line);
const record = (c: TestClient): BusyRecord | undefined => c.mirror.confirmed.get('busy', 'main');
const busyRequests = () => [...u.requests, ...a.requests].filter(r => r.spec !== 'staff' && r.spec !== 'officePresence');
const signIn = async (name: string) => { const c = new TestClient(server.base); expect((await c.http('POST', '/api/auth/dev', { name, email: `${name.toLowerCase()}@example.test` })).status).toBe(200); return c; };

beforeAll(async () => {
  u = await mockAya({ workspace: U_CRM, key: KEY_U });
  a = await mockAya({ workspace: A_CRM, key: KEY_A });
  u.workspaces[PEOPLE_U] = { staff: [] };
  a.workspaces[PEOPLE_A] = { staff: [] };
  u.records.crmDeals = [deal('d-open', 'workshop'), deal('d-offer', 'demoBooked'), deal('d-old-won', 'closedWon'), deal('d-lost', 'lost')];
  u.records.webLeads = [{ id: 'l-1', createdAt: iso(), updatedAt: iso(), computedTitle: 'Anna Schmidt', values: { organisation__value: 'Acme', lead_source__value: 'contactForm' } }];
  u.records.crmCampaigns = [{ id: 'k-1', createdAt: iso(), updatedAt: iso(), computedTitle: 'Winter mailing', values: { campaign_state__value: 'planning' } }];
  a.records.salesDeals = [];
  a.records.signupOrgs = [];
  a.records.signupUsers = [];
  a.workspaces[A_CONTENT] = { publications: [] };
  a.forbidden.add(A_CONTENT);
  // `busyRetryMs`: a request that fails on its way (a socket reset on a loaded machine) is tried again at once, not after
  // the 2 and 8 seconds of a real server, which made a baseline miss its wait under the load of the whole suite.
  server = await startServer({ ayaTestGapMs: 0, busyHotMs: 150, busyHours: 'always', busyBudget: 100000, busyRetryMs: [10, 10], log: true, logStream: { write: (line: string) => { logged.push(JSON.parse(line)); } } as any });
  olga = await signIn('Olga');
  ada = await signIn('Ada');
  for (const c of [olga, ada]) await c.connect();
  const invite = (await olga.http('POST', '/api/invites', {})).json;
  guest = new TestClient(server.base);
  expect((await guest.http('POST', '/api/invites/accept', { token: new URL(invite.url).searchParams.get('invite'), name: 'Gast' })).status).toBe(200);
  await guest.connect();
  olga.act('guest.admit', { memberId: guest.memberId });
  await until(() => !!guest.mirror.member(guest.memberId) && !guest.mirror.member(guest.memberId)!.waiting);
});
afterAll(async () => { await server?.close(); await u?.close(); await a?.close(); });

let cu = '', ca = '';
describe('the busy office', () => {
  it('asks Aya nothing and shows nothing while Aya is off, even with connections', async () => {
    cu = (await olga.http('POST', '/api/admin/aya/connections', { label: 'Example Co', baseUrl: u.url, orgId: EXAMPLE_ORG, peopleWorkspace: PEOPLE_U, features: { presence: { on: false } }, key: KEY_U })).json.id;
    ca = (await olga.http('POST', '/api/admin/aya/connections', { label: 'Demo Org', baseUrl: a.url, orgId: DEMO_ORG, peopleWorkspace: PEOPLE_A, features: { presence: { on: false } }, key: KEY_A })).json.id;
    expect(cu && ca).toBeTruthy();
    await new Promise(r => setTimeout(r, 400));
    expect(busyRequests()).toEqual([]);
    expect(record(ada)).toBeUndefined();
    // For owners only.
    expect((await ada.http('GET', '/api/admin/busy')).status).toBe(403);
    expect((await ada.http('POST', '/api/admin/busy', { gong: false })).status).toBe(403);
    const view = (await olga.http('GET', '/api/admin/busy')).json;
    expect(view.switches).toEqual(Object.fromEntries(BUSY_FEATURES.map(f => [f, true])));
    // A connection starts with the presets of its organisation, on (the bugs of Example Co have no assignee: those of Demo Org are the default).
    expect(Object.entries(view.connections[0].feeds).filter(([, m]: any) => m.on).map(([f]) => f).sort()).toEqual(['campaigns', 'darts', 'deals', 'events', 'foosball', 'foosballPlayers', 'leads', 'okr', 'people']);
    expect(Object.entries(view.connections[1].feeds).filter(([, m]: any) => m.on).map(([f]) => f).sort()).toEqual(['bugs', 'deals', 'orgs', 'people', 'signups', 'sprints', 'tasks']);
  });

  it('switched on: reads a baseline that announces nothing, and hands members (not guests) the record', async () => {
    expect((await olga.http('POST', '/api/admin/aya', { enabled: true })).status).toBe(200);
    await until(() => !!record(ada)?.pipeline && record(ada)!.leads.count === 1 && record(ada)!.on.rocket);
    const r = record(ada)!;
    expect(r.on).toEqual(Object.fromEntries(BUSY_FEATURES.map(f => [f, true])));
    // The wall: the open deals by stage, the won column last; no amount anywhere.
    expect(r.pipeline!.map(s => [s.id, s.deals.map(d => d.id)])).toEqual([['qualified', []], ['contacted', []], ['firstCall', []], ['demoBooked', ['d-offer']], ['workshop', ['d-open']], ['trial', []], ['offerSent', []], ['closedWon', []]]);
    expect(r.pipeline![4].deals[0]).toMatchObject({ title: 'Topic d-open', sub: 'Company d-open', link: `${u.url}/workspace/${U_CRM}/record/crmDeals/d-open` });
    expect(JSON.stringify(r)).not.toContain('98765');
    // A lead is named by its company, never by the person (its computed title); its source by the label of the option.
    expect(JSON.stringify(r)).not.toContain('Anna Schmidt');
    expect(r.leads.items[0]).toMatchObject({ title: 'Acme', sub: 'Contact form', link: `${u.url}/workspace/${U_CRM}/record/webLeads/l-1` });
    expect(r.deals).toEqual([]);
    expect(r.ticker).toEqual([]);
    expect(busyLines(ada)).toEqual([]);
    // The content-marketing list of Demo Org needs rights a key rarely has: it ships off and is not asked for.
    await until(() => logged.filter(l => l.audit === 'busy.sync.ok').length >= 5);
    expect(JSON.stringify(logged)).not.toContain(KEY_U);
    expect(JSON.stringify(logged)).not.toContain(KEY_A);
    // Guests: nothing of it.
    expect(record(guest)).toBeUndefined();
    // Reads ask with constant times only, through the workspace that owns each list.
    // The lists of the office's life too (their workspaces are not in this stand-in: they fail, and wait), but not the tasks of a sprint nobody found.
    // They are read in the same look as the pipeline, but not necessarily before the record has the pipeline: waited for, not assumed.
    const lists = new Set([
      `${U_CRM}/crmDeals`, `${U_CRM}/webLeads`, `${U_CRM}/crmCampaigns`, `${A_CRM}/salesDeals`, `${A_CRM}/signupOrgs`, `${A_CRM}/signupUsers`,
      `${U_EVENTS}/dartsGames`, `${U_EVENTS}/tableGames`, `${U_EVENTS}/tablePlayers`, `${U_EVENTS}/teamEvents`, `${U_OKR}/goalResults`, `${A_TICKETS}/issue`, `${A_TICKETS}/iteration`,
    ]);
    const askedLists = () => new Set(busyRequests().map(q => `${q.workspace}/${q.spec}`));
    await until(() => [...lists].every(l => askedLists().has(l)));
    const asked = busyRequests();
    expect(askedLists()).toEqual(lists);
    // The one expression: "from now on" (upcoming events), Aya's own `now()`.
    expect(new Set(JSON.stringify(asked.map(q => q.query)).match(/"valueType":"dateExpression","value":"[^"]*"/g) ?? [])).toEqual(new Set(['"valueType":"dateExpression","value":"now()"']));
  });

  it('a deal won: one event to each member, once, a line on the ticker and the deal of today; the guest gets nothing', async () => {
    const before = busyLines(ada).length;
    touch(u.records.crmDeals[0], { deal_stage__value: 'closedWon' });
    await until(() => busyLines(ada).some(l => l.kind === 'dealWon'));
    await new Promise(r => setTimeout(r, 600));
    const won = busyLines(ada).filter(l => l.kind === 'dealWon');
    expect(won).toHaveLength(1);
    expect(won[0]).toMatchObject({ icon: 'deal', feature: 'gong', params: { deal: 'Topic d-open', customer: 'Company d-open' }, item: { id: 'd-open', link: `${u.url}/workspace/${U_CRM}/record/crmDeals/d-open` } });
    expect(busyLines(olga).filter(l => l.kind === 'dealWon')).toHaveLength(1);
    expect(busyLines(guest)).toEqual([]);
    expect(busyLines(ada).length).toBe(before + 1);
    await until(() => record(ada)!.deals.length === 1);
    expect(record(ada)!.ticker.map(l => l.kind)).toEqual(['dealWon']);
    expect(record(ada)!.pipeline!.find(s => s.id === 'closedWon')!.deals.map(d => d.id)).toEqual(['d-open']);
    expect(record(ada)!.pipeline!.find(s => s.id === 'workshop')!.deals).toEqual([]);
    // An old won deal somebody edits is no news.
    touch(u.records.crmDeals[2], { headline__value: 'Renamed' });
    await new Promise(r => setTimeout(r, 600));
    expect(busyLines(ada).filter(l => l.kind === 'dealWon')).toHaveLength(1);
  });

  it('a deal moving to the last stages is a line; to an earlier one only moves its note', async () => {
    touch(u.records.crmDeals[1], { deal_stage__value: 'workshop' });
    await until(() => record(ada)!.pipeline!.find(s => s.id === 'workshop')!.deals.some(d => d.id === 'd-offer'));
    expect(busyLines(ada).some(l => l.kind === 'dealStage')).toBe(false);
    touch(u.records.crmDeals[1], { deal_stage__value: 'offerSent' });
    await until(() => busyLines(ada).some(l => l.kind === 'dealStage'));
    expect(busyLines(ada).find(l => l.kind === 'dealStage')!.params).toEqual({ deal: 'Topic d-offer', stage: 'Offer sent' });
  });

  it('a new lead, a new organisation and a burst of sign-ups: a line each, the burst as one with its number', async () => {
    u.records.webLeads.push({ id: 'l-2', createdAt: iso(), updatedAt: iso(), computedTitle: 'Bert Bauer', values: { lead_source__value: 'xk3j9q' } });
    a.records.signupOrgs.push({ id: 'o-1', createdAt: iso(), updatedAt: iso(), computedTitle: 'Initech', values: { created_at__value: iso(), origin__value: 'customer', tier__value: 'business' } });
    a.records.signupOrgs.push({ id: 'o-2', createdAt: iso(), updatedAt: iso(), computedTitle: 'Max Mustermann', values: { created_at__value: iso(), origin__value: 'customer', tier__value: 'free' } });
    a.records.signupOrgs.push({ id: 'o-int', createdAt: iso(), updatedAt: iso(), computedTitle: 'Our own', values: { created_at__value: iso(), origin__value: 'internal' } });
    for (const n of [1, 2, 3]) a.records.signupUsers.push({ id: `s-${n}`, createdAt: iso(), updatedAt: iso(), values: { registered_at__value: iso(), kind__value: 'person', is_internal__value: false, is_test_account__value: null, email__value: `person${n}@firma${n}.test` } });
    a.records.signupUsers.push({ id: 's-4', createdAt: iso(), updatedAt: iso(), values: { registered_at__value: iso(), kind__value: 'person', is_internal__value: false, email__value: 'someone@gmail.com' } });
    a.records.signupUsers.push({ id: 's-test', createdAt: iso(), updatedAt: iso(), values: { registered_at__value: iso(), kind__value: 'person', is_internal__value: false, is_test_account__value: true, email__value: 'x@test.test' } });
    await until(() => ['lead', 'org', 'signups'].every(k => busyLines(ada).some(l => l.kind === k)));
    // A lead without a company is a private person: no name, "Individual" on the page; an option id without a label is left out.
    const lead = busyLines(ada).find(l => l.kind === 'lead')!;
    expect(lead.params).toEqual({ company: '' });
    expect(lead.item).toMatchObject({ individual: true, title: '' });
    expect(lead.item!.sub).toBeUndefined();
    expect(lead.text).toBe('New website lead: Individual');
    expect(JSON.stringify(busyLines(ada))).not.toContain('Bert Bauer');
    // A free organisation named like a person is one too.
    await until(() => busyLines(ada).filter(l => l.kind === 'org').length === 2);
    expect(busyLines(ada).filter(l => l.kind === 'org').map(l => l.params.org).sort()).toEqual(['', 'Initech']);
    expect(JSON.stringify(busyLines(ada))).not.toContain('Mustermann');
    const burst = busyLines(ada).find(l => l.kind === 'signups')!;
    expect(burst).toMatchObject({ count: 4, params: { count: 4 }, icon: 'signup', feature: 'bell' });
    expect(JSON.stringify(busyLines(ada))).not.toContain('gmail');
    expect(JSON.stringify(busyLines(ada))).not.toContain('person1@');
    await until(() => record(ada)!.signups.count === 4 && record(ada)!.leads.count === 2 && record(ada)!.orgs.length === 2);
    expect(record(ada)!.orgs.find(o => o.id === 'o-1')).toMatchObject({ title: 'Initech', sub: 'business' });
    expect(record(ada)!.signups.items.map(i => i.title).sort()).toEqual(['', 'firma1.test', 'firma2.test', 'firma3.test']);
  });

  it('a feature switched off: its feed is no longer read, its part goes; on again, a new baseline announces nothing old', async () => {
    expect((await olga.http('POST', '/api/admin/busy', { gong: false, pipeline: false })).status).toBe(200);
    await until(() => record(ada)!.on.gong === false && record(ada)!.pipeline === null);
    await new Promise(r => setTimeout(r, 300));
    const n = busyRequests().filter(q => q.spec === 'crmDeals').length;
    touch(u.records.crmDeals[1], { deal_stage__value: 'closedWon' });
    await new Promise(r => setTimeout(r, 800));
    expect(busyRequests().filter(q => q.spec === 'crmDeals').length).toBe(n);
    expect(record(ada)!.deals).toEqual([]);
    expect((await olga.http('POST', '/api/admin/busy', { gong: true, pipeline: true })).status).toBe(200);
    await until(() => !!record(ada)!.pipeline);
    await new Promise(r => setTimeout(r, 600));
    expect(busyLines(ada).filter(l => l.kind === 'dealWon')).toHaveLength(1);
    // The owner's change is in the record of the office.
    const log = (await olga.http('GET', '/api/admin/audit')).json;
    expect(JSON.stringify(log)).toContain('busy.switch');
  });

  it('the owners change a mapping, refused when it is not right, and test it: one record, an empty list warns', async () => {
    expect((await olga.http('PATCH', `/api/admin/busy/connections/${cu}/feeds/leads`, { workspace: 'w-s' })).json.code).toBe('bad_workspace');
    expect((await olga.http('PATCH', `/api/admin/busy/connections/${cu}/feeds/nope`, { on: false })).status).toBe(404);
    expect((await olga.http('PATCH', `/api/admin/busy/connections/${cu}/feeds/signups`, { on: true })).json.code).toBe('mapping_incomplete');
    expect((await ada.http('PATCH', `/api/admin/busy/connections/${cu}/feeds/leads`, { on: false })).status).toBe(403);
    const t1 = (await olga.http('POST', `/api/admin/busy/connections/${cu}/feeds/leads/test`)).json;
    expect(t1).toMatchObject({ ok: true, records: 1, sample: { title: expect.any(String) } });
    const t2 = (await olga.http('POST', `/api/admin/busy/connections/${ca}/feeds/deals/test`)).json;
    expect(t2).toMatchObject({ ok: true, records: 0, sample: null });
    const t3 = (await olga.http('POST', `/api/admin/busy/connections/${ca}/feeds/campaigns/test`)).json;
    expect(t3).toMatchObject({ ok: false, problem: 'forbidden' });
    expect(t3.status).toBeUndefined();
    const t4 = (await olga.http('POST', `/api/admin/busy/connections/${cu}/feeds/leads/test`, { spec: 'nothere' })).json;
    expect(t4).toMatchObject({ ok: false, problem: 'not_found' });
    // Off: the mailbox goes from the record, and leads are read no more.
    expect((await olga.http('PATCH', `/api/admin/busy/connections/${cu}/feeds/leads`, { on: false })).status).toBe(200);
    await until(() => record(ada)!.on.mailbox === false && record(ada)!.leads.count === 0);
    expect((await olga.http('GET', '/api/admin/busy')).json.connections.find((c: any) => c.id === cu).feeds.leads.on).toBe(false);
  });

  it('a connection removed: its lines leave the ticker, its things the record', async () => {
    expect(record(ada)!.ticker.some(l => l.item?.conn === ca)).toBe(true);
    expect((await olga.http('DELETE', `/api/admin/aya/connections/${ca}`)).status).toBe(200);
    await until(() => !record(ada)!.ticker.some(l => l.item?.conn === ca) && record(ada)!.orgs.length === 0 && record(ada)!.signups.count === 0);
    expect(record(ada)!.ticker.some(l => l.item?.conn === cu)).toBe(true);
  });

  it('Aya off: the record goes at once and nothing more is asked', async () => {
    expect((await olga.http('POST', '/api/admin/aya', { enabled: false })).status).toBe(200);
    await until(() => record(ada) === undefined);
    await new Promise(r => setTimeout(r, 200));
    const n = busyRequests().length;
    await new Promise(r => setTimeout(r, 600));
    expect(busyRequests().length).toBe(n);
  });
});

describe('the request budget', () => {
  it('stops reading a connection when its budget for the hour is spent, and says so once in the log', async () => {
    const lines: any[] = [];
    const m = await mockAya({ workspace: A_CRM, key: KEY_A });
    m.workspaces[PEOPLE_A] = { staff: [] };
    m.records.salesDeals = []; m.records.signupOrgs = []; m.records.signupUsers = [];
    m.workspaces[A_CONTENT] = { publications: [] };
    const s = await startServer({ ayaTestGapMs: 0, busyHotMs: 100, busyHours: 'always', busyBudget: 6, busyRetryMs: [10, 10], log: true, logStream: { write: (line: string) => { lines.push(JSON.parse(line)); } } as any });
    try {
      const o = new TestClient(s.base);
      await o.http('POST', '/api/auth/dev', { name: 'Olga', email: 'olga@example.test' });
      await o.http('POST', '/api/admin/aya/connections', { label: 'Demo Org', baseUrl: m.url, orgId: DEMO_ORG, peopleWorkspace: PEOPLE_A, features: { presence: { on: false } }, key: KEY_A });
      await o.http('POST', '/api/admin/aya', { enabled: true });
      await until(() => lines.some(l => l.audit === 'busy.budget.spent'));
      await new Promise(r => setTimeout(r, 500));
      // Every request counts, the members of the office's life too (presence is off: nothing else asks for them).
      expect(m.requests.length).toBe(6);
      expect(lines.filter(l => l.audit === 'busy.budget.spent')).toHaveLength(1);
    } finally { await s.close(); await m.close(); }
  });

  it('counts every try against the budget, repeats a 5xx but never a 429, and waits longer after each failure', async () => {
    const lines: any[] = [];
    const m = await mockAya({ workspace: A_CRM, key: KEY_A });
    m.workspaces[PEOPLE_A] = { staff: [] };
    m.records.salesDeals = []; m.records.signupOrgs = []; m.records.signupUsers = [];
    const s = await startServer({ ayaTestGapMs: 0, busyHotMs: 100, busyHours: 'always', busyBudget: 1000, busyRetryMs: [10, 10], log: true, logStream: { write: (line: string) => { lines.push(JSON.parse(line)); } } as any });
    try {
      const o = new TestClient(s.base);
      await o.http('POST', '/api/auth/dev', { name: 'Olga', email: 'olga@example.test' });
      const id = (await o.http('POST', '/api/admin/aya/connections', { label: 'Demo Org', baseUrl: m.url, orgId: DEMO_ORG, peopleWorkspace: PEOPLE_A, features: { presence: { on: false } }, key: KEY_A })).json.id;
      // The content-marketing list needs rights a key rarely has: it starts off, and is not asked for.
      expect((await o.http('GET', '/api/admin/busy')).json.connections[0].feeds.campaigns.on).toBe(false);
      m.failWith = 429;
      await o.http('POST', '/api/admin/aya', { enabled: true });
      await until(() => lines.filter(l => l.audit === 'busy.sync.failed').length >= 3);
      const failed = lines.filter(l => l.audit === 'busy.sync.failed');
      // A 429: one request per read, nothing repeated.
      expect(failed.every(l => l.requests === 1 && l.status === 429)).toBe(true);
      expect(m.requests.some(r => r.spec === 'publications')).toBe(false);
      const view = (await o.http('GET', '/api/admin/busy')).json.connections[0];
      expect(view.requests).toBe(m.requests.length);
      // A 503: tried three times, each counted.
      m.failWith = 503;
      expect((await o.http('PATCH', `/api/admin/busy/connections/${id}/feeds/deals`, { on: true })).status).toBe(200);
      await until(() => lines.some(l => l.audit === 'busy.sync.failed' && l.status === 503));
      expect(lines.find(l => l.audit === 'busy.sync.failed' && l.status === 503).requests).toBe(3);
      // Waits that grow: each failure of a list waits twice as long as the one before. Read from what the office
      // says it will wait, not from the clock, which a loaded machine stretches.
      const waits = (feed: string) => lines.filter(l => l.audit === 'busy.sync.failed' && l.status === 503 && l.feed === feed).map(l => l.waitMs as number);
      await until(() => waits('deals').length >= 3);
      const w = waits('deals');
      for (let i = 1; i < w.length; i++) expect(w[i]).toBe(w[i - 1] * 2);
      // A test of a mapping counts too.
      m.failWith = null;
      const used = (await o.http('GET', '/api/admin/busy')).json.connections[0].requests;
      await o.http('POST', `/api/admin/busy/connections/${id}/feeds/orgs/test`);
      expect((await o.http('GET', '/api/admin/busy')).json.connections[0].requests).toBeGreaterThan(used);
    } finally { await s.close(); await m.close(); }
  });

  it('waits for hours after Aya refused a list for good (403), until an owner changes something', async () => {
    const lines: any[] = [];
    const m = await mockAya({ workspace: A_CRM, key: KEY_A });
    m.workspaces[PEOPLE_A] = { staff: [] };
    m.records.salesDeals = []; m.records.signupOrgs = []; m.records.signupUsers = [];
    m.forbidden.add(A_CRM);
    const s = await startServer({ ayaTestGapMs: 0, busyHotMs: 100, busyHours: 'always', busyBudget: 1000, log: true, logStream: { write: (line: string) => { lines.push(JSON.parse(line)); } } as any });
    try {
      const o = new TestClient(s.base);
      await o.http('POST', '/api/auth/dev', { name: 'Olga', email: 'olga@example.test' });
      const id = (await o.http('POST', '/api/admin/aya/connections', { label: 'Demo Org', baseUrl: m.url, orgId: DEMO_ORG, peopleWorkspace: PEOPLE_A, features: { presence: { on: false } }, key: KEY_A })).json.id;
      await o.http('POST', '/api/admin/aya', { enabled: true });
      await until(() => lines.filter(l => l.audit === 'busy.sync.failed').length >= 3);
      await new Promise(r => setTimeout(r, 300));
      const n = m.requests.length;
      await new Promise(r => setTimeout(r, 1500));
      expect(m.requests.length).toBe(n);
      m.forbidden.delete(A_CRM);
      expect((await o.http('PATCH', `/api/admin/busy/connections/${id}/feeds/deals`, { on: true })).status).toBe(200);
      await until(() => lines.some(l => l.audit === 'busy.sync.ok'));
    } finally { await s.close(); await m.close(); }
  });
});
