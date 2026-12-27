import type { Page } from '@playwright/test';
import { expect, expectToast, openSettings, petAway, test, OWNER } from './office.ts';
import { redrawsPerSecond } from './probe.ts';
import { listRecord, mockAya, personRecord, ticketRecord, touchRecord, type MockAya } from '../../server/src/mock-aya.ts';

/**
 * The life of the office (docs/architecture/06-aya-busy-office.md): darts fly into the board and the slate shows the
 * leaderboard, the event board lists what comes, the OKR thermometers rise, beetles crawl at the
 * desks of whoever an open bug is assigned to and run off when it is closed, a check mark pops over
 * who finished a task, balloons stand at a new colleague's desk and a cake at a birthday, which its
 * person can hide. With reduced motion nothing flies; switched off by an owner, each thing is gone.
 * Aya is two stand-ins on this machine (apps/server/src/mock-aya.ts); everything in them is made up.
 */

const EXAMPLE_ORG = 'orgexample', DEMO_ORG = 'orgdemo';
const U_CRM = 'wsexamplecrm', U_EVENTS = 'wsexampleteam', U_OKR = 'wsexamplegoals';
const A_CRM = 'wsdemocrm', A_CONTENT = 'wsdemocontent', A_TICKETS = 'wsdemoissues', A_MASTER = 'wsdemodirectory';
const PEOPLE = '01e2ebusypeople00000000000a';
const KEY_U = 'busy-life-e2e-key-example-not-real', KEY_A = 'busy-life-e2e-key-aya-not-real';
const BIRTH_YEAR = '1911';
const iso = (ms = Date.now()) => new Date(ms).toISOString();
/** Today in the office's time zone (the server compares birthdays there), as "MM-DD". */
const monthDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', month: '2-digit', day: '2-digit' }).format(new Date()).replace('/', '-');
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date());
const mailOf = (name: string) => `${name.toLowerCase().replace(/[^a-z0-9]+/g, '.')}@example.test`;

let u: MockAya, a: MockAya;
test.beforeEach(async () => {
  u = await mockAya({ workspace: U_CRM, key: KEY_U });
  a = await mockAya({ workspace: A_CRM, key: KEY_A });
  u.records.crmDeals = []; u.records.webLeads = []; u.records.crmCampaigns = [];
  a.records.salesDeals = []; a.records.signupOrgs = []; a.records.signupUsers = [];
  a.workspaces[A_CONTENT] = { publications: [] };
  u.workspaces[PEOPLE] = { staff: [] };
  a.workspaces[PEOPLE] = { staff: [] };
});
test.afterEach(async () => { await u.close(); await a.close(); });

type Call = (method: string, path: string, body?: unknown) => Promise<any>;
async function asOwner(base: string): Promise<Call> {
  const signedIn = await fetch(`${base}/api/auth/dev`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ name: OWNER }) });
  const cookie = (signedIn.headers.getSetCookie?.() ?? []).map(c => c.split(';')[0]).join('; ');
  return async (method, path, body) => {
    const res = await fetch(base + path, { method, headers: { cookie, origin: base, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    expect(res.status, `${method} ${path}`).toBe(200);
    return res.json();
  };
}
async function connectBoth(call: Call): Promise<void> {
  // The people of each organisation for the busy office are read where its presets say (Team life, Directory), not in the workspace of presence.
  await call('POST', '/api/admin/aya/connections', { label: 'Example Co', baseUrl: u.url, orgId: EXAMPLE_ORG, peopleWorkspace: PEOPLE, features: { presence: { on: false } }, key: KEY_U });
  await call('POST', '/api/admin/aya/connections', { label: 'Demo Org', baseUrl: a.url, orgId: DEMO_ORG, peopleWorkspace: PEOPLE, features: { presence: { on: false } }, key: KEY_A });
  await call('POST', '/api/admin/aya', { enabled: true });
}
/** Gives a member a free desk; the desk is handed back when the test is done. */
async function giveDesk(call: Call, memberId: string, given: number[]): Promise<number> {
  const desks = (await call('GET', '/api/desks')).desks as { areaId: number; memberId: string | null }[];
  const desk = desks.find(d => !d.memberId && !given.includes(d.areaId));
  if (!desk) throw new Error('no free desk');
  await call('POST', `/api/desks/${desk.areaId}/assign`, { memberId });
  given.push(desk.areaId);
  return desk.areaId;
}
const memberIdOf = async (page: Page): Promise<string> => (await (await page.request.get('/api/me')).json()).memberId as string;
const played = (page: Page) => page.evaluate(() => (window as unknown as { __voProbe?: { busy?: string[] } }).__voProbe?.busy ?? []);
const life = (page: Page) => page.evaluate(() => (window as unknown as { __voProbe?: { life?: { sites: any; beetles: Record<string, { x: number; y: number }> } } }).__voProbe?.life ?? null);
const thing = (page: Page, id: string) => page.getByTestId(`busy-${id}`);
const press = async (page: Page, id: string) => { await expect(thing(page, id)).toHaveCount(1); await thing(page, id).dispatchEvent('click'); };

/** The made-up organisations of a test: Ada has a birthday today and an open bug, Bo is new and has a task in the sprint. */
function fill(adaMail: string, boMail: string): void {
  const [MM, DD] = monthDay().split('-');
  u.workspaces[U_EVENTS] = {
    staff: [
      personRecord('um-ada', 'Ada Aya', adaMail, { birthday: `${BIRTH_YEAR}-${MM}-${DD}`, streak: 12, elo: 1310, games: 6 }),
      personRecord('um-bo', 'Bo Aya', boMail, { birthday: '1985-01-01', since: today(), streak: 4, elo: 1190, games: 3 }),
    ],
    dartsGames: [listRecord('dm-1', { match_state__value: 'closed', finished_at__value: iso(Date.now() - 86400_000) }, { title: 'Spiel 150' })],
    tableGames: [], tablePlayers: [],
    teamEvents: [listRecord('ev-1', { title__value: 'Sommerfest', starts_at__value: iso(Date.now() + 20 * 86400_000), stage__value: 'scheduled', location__value: 'Garten', attendee_count__value: 12 }, { title: 'Sommerfest' })],
  };
  u.workspaces[U_OKR] = {
    goalResults: [listRecord('kr-g1', { progress__value: 40, level__value: 'global', active__value: true, goal__computed_title: 'Wachstum' }, { title: 'ARR verdoppeln' })],
  };
  a.workspaces[A_MASTER] = { staff: [personRecord('am-ada', 'Ada A.', adaMail), personRecord('am-bo', 'Bo B.', boMail)] };
  a.workspaces[A_TICKETS] = {
    iteration: [listRecord('sp-12', { name__value: 'Sprint Dezember', status__value: 'current', start__value: '2026-12-01', until__value: '2026-12-31' }, { title: 'Sprint 12 (Dezember)' })],
    issue: [
      ticketRecord('b-1', 'Login hakt', 'open', { assignee: 'am-ada' }),
      ticketRecord('b-2', 'Export leer', 'open'),
      ticketRecord('t-1', 'Task eins', 'open', { category: 'feature', assignee: 'am-bo', sprint: 'sp-12' }),
      ticketRecord('t-2', 'Task zwei', 'open', { category: 'feature', sprint: 'sp-12' }),
      ticketRecord('t-3', 'Task drei', 'closed', { category: 'feature', sprint: 'sp-12' }),
      ticketRecord('t-4', 'Task vier', 'open', { category: 'feature', sprint: 'sp-12' }),
    ],
  };
}

test('darts, the event board, the thermometer, beetles at the assignee\'s desk, the sprint check mark, balloons and a birthday cake the person can hide', async ({ join, tr, baseURL }) => {
  test.setTimeout(120_000);
  // The pet walks (measured in ambience.spec.ts): it stays away, so the redraws counted below are the beetles' and the office's.
  await petAway(baseURL!);
  const call = await asOwner(baseURL!);
  const given: number[] = [];
  const ada = await join('Ada', { query: '?probe=1', email: mailOf });
  const bo = await join('Bo', { query: '?probe=1', email: mailOf });
  const adaId = await memberIdOf(ada.page), boId = await memberIdOf(bo.page);
  try {
    const adaDesk = await giveDesk(call, adaId, given);
    await giveDesk(call, boId, given);
    fill(mailOf(ada.name), mailOf(bo.name));
    await connectBoth(call);

    // The first reading is a baseline: everything stands, nothing has happened.
    for (const id of ['scoreboard', 'dartboard', 'events', 'okr-0', 'sprint', 'plant', 'beetle-b-1', 'beetle-b-2', `cake-${adaId}`, `balloons-${boId}`]) await expect(thing(bo.page, id)).toHaveCount(1);
    await expect(thing(bo.page, 'okr-0')).toHaveAttribute('data-count', '40');
    await expect(thing(bo.page, 'sprint')).toHaveAttribute('data-count', '1/4');
    expect((await played(bo.page)).filter(p => /dart|fireworks|check-pop|beetle/.test(p))).toEqual([]);

    // The beetle of Ada's bug crawls at her desk; the one without an assignee in the corner.
    await expect.poll(async () => { const l = await life(bo.page); const b = l?.beetles['b-1'], d = l?.sites.desks?.[adaDesk]; return !!b && !!d && Math.abs(b.x - d.x) <= 12 && b.y >= d.y && b.y <= d.y + 40; }).toBe(true);
    await expect.poll(async () => { const l = await life(bo.page); const b = l?.beetles['b-2'], c = l?.sites.bugCorner; return !!b && !!c && Math.hypot(b.x - c.x, b.y - c.y) <= 12; }).toBe(true);
    // Beetles crawl on the beat of the world: with them about, the map at rest is still drawn at most four times a second (and a bit).
    await bo.page.waitForTimeout(1500);
    expect(await redrawsPerSecond(bo.page, 4000), 'redraws per second with beetles crawling').toBeLessThanOrEqual(17 / 4);
    // A click on the beetle: the card of the bug, its title only, and the way into Aya.
    await press(bo.page, 'beetle-b-1');
    const card = bo.page.getByTestId('busy-card');
    await expect(card).toContainText('Login hakt');
    await expect(bo.page.getByTestId('pane-busy-item')).not.toContainText('Internal description');
    await expect(bo.page.getByTestId('pane-busy-item').getByTestId('busy-open')).toHaveAttribute('href', `${a.url}/workspace/${A_TICKETS}/record/issue/b-1`);

    // The event board: the event with where and how many are going; its card leads into Aya.
    await press(bo.page, 'events');
    const events = bo.page.getByTestId('busy-view-events');
    await expect(events.locator('[data-testid="busy-row"][data-id="ev-1"]')).toContainText('Sommerfest');
    await expect(events.locator('[data-testid="busy-row"][data-id="ev-1"]')).toContainText('Garten');
    await expect(events.locator('[data-testid="busy-row"][data-id="ev-1"]')).toContainText(tr('busy.event.going', { count: 12 }));
    await expect(events.getByTestId('busy-open')).toHaveAttribute('href', /\/record\/events\/ev-1$/);

    // A darts match is recorded: a dart flies into the board, the slate updates, a line; the slate lists the leaderboard.
    u.workspaces[U_EVENTS].dartsGames.unshift(listRecord('dm-2', { match_state__value: 'closed', finished_at__value: iso() }, { title: 'Spiel 151' }));
    await expect.poll(() => played(bo.page)).toEqual(expect.arrayContaining(['dart:fly', 'dartboard-darts:thud', 'scoreboard:update']));
    await expect(thing(bo.page, 'dartboard')).toHaveAttribute('data-count', '2');
    await press(bo.page, 'scoreboard');
    const darts = bo.page.getByTestId('busy-view-darts');
    await expect(darts.getByTestId('busy-row')).toHaveCount(2);
    await expect(darts.getByTestId('busy-leader').first()).toContainText('Ada Aya');
    await expect(darts.getByTestId('busy-leader').first()).toContainText('1310');

    // A key result reaches its goal: the thermometer is full, fireworks, a line.
    touchRecord(u.workspaces[U_OKR].goalResults[0], { progress__value: 100 });
    await expect(thing(bo.page, 'okr-0')).toHaveAttribute('data-count', '100');
    await expect.poll(() => played(bo.page)).toEqual(expect.arrayContaining(['okr-thermometer:goal', 'fireworks:burst']));

    // Bo finishes his task: a check mark pops over him (no line of its own), the sprint is half done.
    touchRecord(a.workspaces[A_TICKETS].issue[2], { status__value: 'closed' });
    await expect(thing(bo.page, 'sprint')).toHaveAttribute('data-count', '2/4');
    await expect.poll(() => played(bo.page)).toContain('check-pop:pop');

    // Ada's bug is closed: its beetle runs off.
    touchRecord(a.workspaces[A_TICKETS].issue[0], { status__value: 'closed' });
    await expect(thing(bo.page, 'beetle-b-1')).toHaveCount(0);
    await expect.poll(() => played(bo.page)).toContain('beetle:vanish');

    // The Flurfunk: the lines of all this, the birthday as the brief has it.
    await press(bo.page, 'ticker');
    const rows = bo.page.getByTestId('busy-ticker-list').getByTestId('busy-ticker-row');
    for (const kind of ['darts', 'okr', 'sprintHalf', 'bugFixed']) await expect(rows.and(bo.page.locator(`[data-kind="${kind}"]`))).toHaveCount(1);
    // A birthday and a welcome are about a member of the office, not a record of a connection: today's lines of earlier tests stay. Ours, once each.
    await expect(rows.and(bo.page.locator('[data-kind="birthday"]')).filter({ hasText: ada.name })).toHaveCount(1);
    await expect(rows.and(bo.page.locator('[data-kind="welcome"]')).filter({ hasText: bo.name })).toHaveCount(1);
    await expect(rows.and(bo.page.locator('[data-kind="taskDone"]'))).toHaveCount(0);
    await expect(rows.and(bo.page.locator('[data-kind="birthday"]')).filter({ hasText: ada.name })).toContainText(tr('busy.line.birthday', { name: ada.name }));
    // Never a year or an age.
    expect(await bo.page.content()).not.toMatch(new RegExp(`(^|[^0-9])${BIRTH_YEAR}([^0-9]|$)`));

    // The cake opens Ada's card: she has her birthday today. The balloons Bo's... his own, so they open nothing of his: Ada sees them.
    await press(bo.page, `cake-${adaId}`);
    await expect(bo.page.getByTestId('member-card').getByTestId('card-life')).toHaveText(tr('busy.card.birthday'));
    await press(ada.page, `balloons-${boId}`);
    await expect(ada.page.getByTestId('member-card').getByTestId('card-life')).toHaveText(tr('busy.card.welcome'));

    // Ada hides her birthday: the cake goes, and the line with it.
    const view = await openSettings(ada.page, 'display');
    const own = view.getByTestId('busy-birthday');
    await expect(own).toHaveAttribute('data-on', 'true');
    await own.getByTestId('busy-birthday-switch').click();
    await expectToast(ada.page, tr('busy.birthday.done.off'));
    await expect(thing(bo.page, `cake-${adaId}`)).toHaveCount(0);
    await press(bo.page, 'ticker');
    await expect(bo.page.getByTestId('busy-ticker-list').locator('[data-kind="birthday"]').filter({ hasText: ada.name })).toHaveCount(0);
    await own.getByTestId('busy-birthday-switch').click();
    await expectToast(ada.page, tr('busy.birthday.done.on'));
    await expect(thing(bo.page, `cake-${adaId}`)).toHaveCount(1);
  } finally {
    for (const d of given) await call('POST', `/api/desks/${d}/unassign`).catch(() => {});
  }
});

test('with reduced motion nothing flies: the dart is a thud, the beetle just goes, no fireworks', async ({ join, baseURL }) => {
  const call = await asOwner(baseURL!);
  const ada = await join('Ada', { query: '?probe=1', email: mailOf });
  await ada.page.emulateMedia({ reducedMotion: 'reduce' });
  fill(mailOf(ada.name), 'nobody@example.test');
  await connectBoth(call);
  await expect(thing(ada.page, 'beetle-b-2')).toHaveCount(1);
  u.workspaces[U_EVENTS].dartsGames.unshift(listRecord('dm-2', { match_state__value: 'closed', finished_at__value: iso() }, { title: 'Spiel 151' }));
  touchRecord(u.workspaces[U_OKR].goalResults[0], { progress__value: 100 });
  touchRecord(a.workspaces[A_TICKETS].issue[1], { status__value: 'closed' });
  await expect.poll(() => played(ada.page)).toEqual(expect.arrayContaining(['dartboard-darts:thud', 'okr-thermometer:goal', 'beetle:vanish']));
  // The beetle stays where it is while it is there: it does not crawl.
  expect((await played(ada.page)).filter(p => /^dart:|fireworks|trail-puff|check-pop/.test(p))).toEqual([]);
});

test('an owner switches each part off: it is gone from the map, and on again it comes back', async ({ join, baseURL }) => {
  test.setTimeout(120_000);
  const call = await asOwner(baseURL!);
  const given: number[] = [];
  const bo = await join('Bo', { query: '?probe=1', email: mailOf });
  const ada = await join('Ada', { query: '?probe=1', email: mailOf });
  const adaId = await memberIdOf(ada.page), boId = await memberIdOf(bo.page);
  try {
    await giveDesk(call, adaId, given);
    await giveDesk(call, boId, given);
    fill(mailOf(ada.name), mailOf(bo.name));
    await connectBoth(call);
    const parts: [string, string][] = [['darts', 'dartboard'], ['events', 'events'], ['okr', 'okr-0'], ['bugs', 'beetle-b-1'], ['sprint', 'sprint'], ['streak', 'plant'], ['birthday', `cake-${adaId}`], ['welcome', `balloons-${boId}`]];
    for (const [, id] of parts) await expect(thing(bo.page, id)).toHaveCount(1);
    for (const [feature, id] of parts) {
      await call('POST', '/api/admin/busy', { [feature]: false });
      await expect(thing(bo.page, id), `${feature} off`).toHaveCount(0);
    }
    // With darts off and no foosball match, the slate goes too.
    await expect(thing(bo.page, 'scoreboard')).toHaveCount(0);
    await call('POST', '/api/admin/busy', Object.fromEntries(parts.map(([f]) => [f, true])));
    for (const [feature, id] of parts) await expect(thing(bo.page, id), `${feature} on again`).toHaveCount(1);
  } finally {
    for (const d of given) await call('POST', `/api/desks/${d}/unassign`).catch(() => {});
  }
});
