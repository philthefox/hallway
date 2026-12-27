import { mkdirSync } from 'node:fs';
import { join as joinPath } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, expectToast, openSettings, petAway, signInOwner, test, OWNER } from './office.ts';
import { redrawsPerSecond } from './probe.ts';
import { listRecord, mockAya, touchRecord, type MockAya } from '../../server/src/mock-aya.ts';

/**
 * The lively office (docs/architecture/06-aya-busy-office.md): what happens in Aya shows up in the building. A deal won strikes
 * the gong and throws confetti, a new lead drops into the mailbox, a new organisation launches the
 * rocket, sign-ups ring the bell, and each is a line of the Flurfunk that opens its card with the way
 * into Aya. With reduced motion nothing flies; switched off by an owner, a thing is gone. Aya is two
 * stand-ins on this machine (apps/server/src/mock-aya.ts); everything in them is made up.
 */

const EXAMPLE_ORG = 'orgexample', DEMO_ORG = 'orgdemo';
const U_CRM = 'wsexamplecrm', A_CRM = 'wsdemocrm', A_CONTENT = 'wsdemocontent';
const PEOPLE = '01e2ebusypeople00000000000a';
const KEY_U = 'busy-e2e-key-example-not-real', KEY_A = 'busy-e2e-key-aya-not-real';
const WON = 'closedWon';
const old = new Date(Date.now() - 30 * 86400_000).toISOString();

let u: MockAya, a: MockAya;
test.beforeEach(async () => {
  u = await mockAya({ workspace: U_CRM, key: KEY_U });
  a = await mockAya({ workspace: A_CRM, key: KEY_A });
  u.workspaces[PEOPLE] = { staff: [] };
  a.workspaces[PEOPLE] = { staff: [] };
  u.records.crmDeals = [
    listRecord('d-nord', { deal_stage__value: 'workshop', headline__value: 'Rollout Nord', customer__computed_title: 'Nordwerk', monetary_value__value: 424242 }, { createdAt: old }),
    listRecord('d-sued', { deal_stage__value: 'demoBooked', headline__value: 'Pilot Süd', customer__computed_title: 'Südhaus' }, { createdAt: old }),
  ];
  u.records.webLeads = [listRecord('l-1', { organisation__value: 'Acme', lead_source__value: 'contactForm' }, { title: 'Anna Beispiel' })];
  u.records.crmCampaigns = [];
  a.records.salesDeals = []; a.records.signupOrgs = []; a.records.signupUsers = [];
  a.workspaces[A_CONTENT] = { publications: [] };
});
test.afterEach(async () => { await u.close(); await a.close(); });

/** The owners' side, without a browser: the connections to both organisations, and Aya switched on. */
async function asOwner(base: string): Promise<(method: string, path: string, body?: unknown) => Promise<any>> {
  const signedIn = await fetch(`${base}/api/auth/dev`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ name: OWNER }) });
  const cookie = (signedIn.headers.getSetCookie?.() ?? []).map(c => c.split(';')[0]).join('; ');
  return async (method, path, body) => {
    const res = await fetch(base + path, { method, headers: { cookie, origin: base, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    expect(res.status, `${method} ${path}`).toBe(200);
    return res.json();
  };
}
async function connectBoth(base: string): Promise<void> {
  const call = await asOwner(base);
  await call('POST', '/api/admin/aya/connections', { label: 'Example Co', baseUrl: u.url, orgId: EXAMPLE_ORG, peopleWorkspace: PEOPLE, features: { presence: { on: false } }, key: KEY_U });
  await call('POST', '/api/admin/aya/connections', { label: 'Demo Org', baseUrl: a.url, orgId: DEMO_ORG, peopleWorkspace: PEOPLE, features: { presence: { on: false } }, key: KEY_A });
  await call('POST', '/api/admin/aya', { enabled: true });
}
/** Pictures of the tags and the cue when asked for (`E2E_SHOTS`): for people to look at, not compared. */
const SHOTS = process.env.E2E_SHOTS ?? '';
/** Drags the map until a thing stands in the middle of the view. */
async function centre(page: Page, id: string): Promise<void> {
  const box = await thing(page, id).boundingBox(), view = page.viewportSize()!;
  if (box) {
    const cx = view.width / 2, cy = view.height / 2;
    await page.mouse.move(cx, cy); await page.mouse.down();
    await page.mouse.move(cx - (box.x + box.width / 2 - cx), cy - (box.y + box.height / 2 - cy), { steps: 8 }); await page.mouse.up();
    await page.waitForTimeout(400);
  }
}
async function shot(page: Page, name: string, around: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await centre(page, around);
  const at = await thing(page, around).boundingBox();
  await page.screenshot({ path: joinPath(SHOTS, `${name}-${test.info().project.name}.png`), ...(at ? { clip: { x: Math.max(0, at.x - 220), y: Math.max(0, at.y - 160), width: 520, height: 360 } } : {}) });
}
const played = (page: Page) => page.evaluate(() => (window as unknown as { __voProbe?: { busy?: string[] } }).__voProbe?.busy ?? []);
const sounds = (page: Page) => page.evaluate(() => (window as unknown as { __voSounds?: string[] }).__voSounds ?? []);
/** A thing on the map, by the button the page lays over it. It may lie outside the view: clicked where it is. */
const thing = (page: Page, id: string) => page.getByTestId(`busy-${id}`);
const press = async (page: Page, id: string) => { await expect(thing(page, id)).toHaveCount(1); await thing(page, id).dispatchEvent('click'); };

test('a deal won strikes the gong with confetti and a line of the Flurfunk; its card leads into Aya; the wall, the mailbox, the rocket and the bell', async ({ join, tr, baseURL }) => {
  const ada = await join('Ada', { query: '?probe=1' });
  // Sounds on for this test: the page makes them itself, and says which.
  await ada.page.evaluate(() => { localStorage.setItem('vo.sounds', '1'); (window as unknown as { __voSounds: string[] }).__voSounds = []; });
  await connectBoth(baseURL!);

  // The first reading is a baseline: the things are there, nothing has happened.
  for (const id of ['gong', 'pipeline', 'mailbox', 'launch', 'bell', 'ticker']) await expect(thing(ada.page, id)).toHaveCount(1);
  await expect(thing(ada.page, 'mailbox')).toHaveAttribute('data-count', '1');
  await expect(ada.page.getByTestId('busy-ticker-text')).toHaveAttribute('data-kind', '');
  expect(await played(ada.page)).toEqual([]);

  // Won in Aya.
  touchRecord(u.records.crmDeals[0], { deal_stage__value: WON });
  const line = tr('busy.line.dealWon', { deal: 'Rollout Nord', customer: 'Nordwerk' });
  await expect(ada.page.getByTestId('busy-ticker-text')).toHaveAttribute('aria-label', line);
  await expect.poll(() => played(ada.page)).toEqual(expect.arrayContaining(['gong:strike', 'confetti:burst', 'ticker-frame:new']));
  await expect.poll(() => sounds(ada.page)).toEqual(['gong']);
  // Never an amount.
  expect(await ada.page.content()).not.toContain('424242');

  // The line opens the card of the deal, with the way into Aya.
  await ada.page.getByTestId('busy-ticker-text').dispatchEvent('click');
  const card = ada.page.getByTestId('busy-card');
  await expect(card).toContainText('Rollout Nord');
  await expect(card.getByTestId('busy-card-line')).toHaveText(line);
  const open = ada.page.getByTestId('pane-busy-item').getByTestId('busy-open');
  await expect(open).toHaveText(tr('busy.open'));
  await expect(open).toHaveAttribute('href', `${u.url}/workspace/${U_CRM}/record/crmDeals/d-nord`);
  await expect(open).toHaveAttribute('target', '_blank');

  // The wall: every stage with its deals, the won one last with today's win.
  await press(ada.page, 'pipeline');
  const view = ada.page.getByTestId('busy-view-pipeline');
  await expect(view.locator('[data-testid="busy-stage"][data-stage="demoBooked"] [data-testid="busy-row"]')).toHaveAttribute('data-id', 'd-sued');
  await expect(view.locator(`[data-testid="busy-stage"][data-stage="${WON}"] [data-testid="busy-row"]`)).toHaveAttribute('data-id', 'd-nord');
  await expect(view.locator('[data-testid="busy-stage"][data-stage="workshop"] [data-testid="busy-row"]')).toHaveCount(0);
  await expect(view.locator('[data-testid="busy-row"]').first().getByTestId('busy-open')).toHaveAttribute('href', /\/record\/deals\/d-/);

  // A new lead drops into the mailbox: today's count goes up.
  u.records.webLeads.push(listRecord('l-2', {}, { title: 'Bert Beispiel' }));
  await expect(thing(ada.page, 'mailbox')).toHaveAttribute('data-count', '2');
  await expect.poll(() => played(ada.page)).toContain('lead-mailbox:drop');
  await press(ada.page, 'mailbox');
  await expect(ada.page.getByTestId('busy-view-mailbox').getByTestId('busy-row')).toHaveCount(2);
  // A lead is named by its company with its source; one without a company is a private person, never the name of whoever wrote.
  const mailbox = ada.page.getByTestId('busy-view-mailbox');
  await expect(mailbox.locator('[data-testid="busy-row"][data-id="l-1"]')).toContainText('Acme');
  await expect(mailbox.locator('[data-testid="busy-row"][data-id="l-1"]')).toContainText(tr('busy.source.contactForm'));
  await expect(mailbox.locator('[data-testid="busy-row"][data-id="l-2"]')).toContainText(tr('busy.individual'));
  await expect(mailbox).not.toContainText('Beispiel');

  // A new customer organisation of Aya: the rocket lifts off, the pad names it.
  a.records.signupOrgs.push(listRecord('o-1', { created_at__value: new Date().toISOString(), origin__value: 'customer', tier__value: 'business' }, { title: 'Initech' }));
  await expect(ada.page.getByTestId('busy-badge')).toHaveText('Initech');
  await expect.poll(() => played(ada.page)).toContain('rocket:fly');

  // Three sign-ups at once: one ding that says how many, one line.
  for (const n of [1, 2, 3]) a.records.signupUsers.push(listRecord(`s-${n}`, { registered_at__value: new Date().toISOString(), kind__value: 'person', is_internal__value: false, email__value: `p${n}@firma${n}.test` }));
  await expect(ada.page.getByTestId('busy-burst')).toHaveText(tr('busy.burst', { n: '3' }));
  await expect.poll(() => played(ada.page)).toContain('reception-bell:ding');
  await press(ada.page, 'ticker');
  const rows = ada.page.getByTestId('busy-ticker-list').getByTestId('busy-ticker-row');
  await expect(rows.first()).toHaveAttribute('data-kind', 'signups');
  await expect(rows).toHaveCount(4);
  await expect(rows.first()).toContainText(tr('busy.line.signups', { count: 3 }));
});

test('with reduced motion nothing flies: the gong shows its strike, the Flurfunk changes line without scrolling', async ({ join, tr, baseURL }) => {
  const ada = await join('Ada', { query: '?probe=1' });
  await ada.page.emulateMedia({ reducedMotion: 'reduce' });
  await connectBoth(baseURL!);
  await expect(thing(ada.page, 'gong')).toHaveCount(1);
  touchRecord(u.records.crmDeals[1], { deal_stage__value: WON });
  await expect(ada.page.getByTestId('busy-ticker-text')).toHaveAttribute('aria-label', tr('busy.line.dealWon', { deal: 'Pilot Süd', customer: 'Südhaus' }));
  await expect.poll(() => played(ada.page)).toContain('gong:strike');
  await expect(ada.page.getByTestId('busy-ticker-text')).toHaveClass(/is-still/);
  a.records.signupOrgs.push(listRecord('o-2', { created_at__value: new Date().toISOString(), origin__value: 'customer' }, { title: 'Umbrella' }));
  await expect(ada.page.getByTestId('busy-badge')).toHaveText('Umbrella');
  // Nothing that flies, ever.
  expect((await played(ada.page)).filter(p => /confetti|paper-plane|rocket:fly|launch-smoke|trail-puff/.test(p))).toEqual([]);
});

test('an owner switches the gong off in the settings: it is gone for everyone, and a won deal makes no line', async ({ page, join, tr, baseURL }) => {
  const ada = await join('Ada', { query: '?probe=1' });
  await connectBoth(baseURL!);
  await expect(thing(ada.page, 'gong')).toHaveCount(1);

  await signInOwner(page);
  const view = await openSettings(page, 'busy');
  await expect(view.getByTestId('busy-aya-off')).toHaveCount(0);
  const gong = view.locator('[data-testid="busy-switch"][data-feature="gong"]');
  await expect(gong).toHaveAttribute('data-on', 'true');
  await expect(gong).toHaveAttribute('data-live', 'true');
  await gong.getByTestId('busy-switch-gong').click();
  await expectToast(page, tr('busy.switch.done.off', { feature: tr('busy.switch.gong') }));
  await expect(gong).toHaveAttribute('data-on', 'false');

  await expect(thing(ada.page, 'gong')).toHaveCount(0);
  // The wall still reads the deals; the win moves its note, but there is no gong and no line of it.
  touchRecord(u.records.crmDeals[0], { deal_stage__value: WON });
  await press(ada.page, 'pipeline');
  await expect(ada.page.locator(`[data-testid="busy-stage"][data-stage="${WON}"] [data-testid="busy-row"]`)).toHaveAttribute('data-id', 'd-nord');
  expect((await played(ada.page)).filter(p => p.startsWith('gong') || p.startsWith('confetti'))).toEqual([]);
  await press(ada.page, 'ticker');
  await expect(ada.page.getByTestId('busy-ticker-empty')).toBeVisible();

  // Each connection says which of its lists feed the office (under the connection, in the section Aya), and a test reads one record of a list.
  const feeds = (await openSettings(page, 'aya')).locator('[data-testid="busy-feeds"]').first();
  await feeds.locator(':scope > summary').click();
  const leads = feeds.locator('[data-testid="busy-feed"][data-feed="leads"]');
  await expect(leads).toHaveAttribute('data-on', 'true');
  await leads.getByTestId('busy-feed-test').click();
  await expect(leads.getByTestId('busy-feed-result')).toHaveAttribute('data-ok', 'true');
});

test('at rest with the busy things and the look of the office both on, the map is drawn at most four times a second', async ({ join, baseURL }) => {
  // The weather (cloudy: clouds drift in the windows every 2 s) and the daylight are on; the pet, which walks, is measured in ambience.spec.ts.
  await petAway(baseURL!);
  const ada = await join('Ada', { query: '?probe=1' });
  await connectBoth(baseURL!);
  await expect(thing(ada.page, 'gong')).toHaveCount(1);
  await expect(ada.page.getByTestId('weather-chip')).toBeVisible();
  // Let the camera, the arrival and the first reading of Aya settle.
  await ada.page.waitForTimeout(3000);
  expect(await redrawsPerSecond(ada.page, 4000), 'redraws per second with nothing going on').toBeLessThanOrEqual(17 / 4);
});

test('every thing Aya feeds carries the same tag with its number, lights up under the pointer, and gives a short cue when it changes', async ({ join, tr, baseURL }) => {
  const ada = await join('Ada', { query: '?probe=1' });
  await connectBoth(baseURL!);
  for (const id of ['gong', 'pipeline', 'mailbox', 'launch', 'bell', 'ticker']) await expect(ada.page.getByTestId(`busy-tag-${id}`)).toHaveCount(1);
  await expect(ada.page.getByTestId('busy-tag-mailbox').locator('.vo-busy-tag-count')).toHaveText('1');
  // No deal yet: the gong's tag is only its dot, no nought.
  await expect(ada.page.getByTestId('busy-tag-gong').locator('.vo-busy-tag-count')).toHaveCount(0);
  // The tag stands on the top corner of the thing, not over what it shows.
  const [tagBox, gongBox] = [await ada.page.getByTestId('busy-tag-gong').boundingBox(), await thing(ada.page, 'gong').boundingBox()];
  expect(tagBox!.y + tagBox!.height).toBeLessThanOrEqual(gongBox!.y + 4);
  // What it is says where it comes from; the pointer says it can be opened.
  await expect(thing(ada.page, 'gong')).toHaveAttribute('title', tr('busy.live', { what: tr('busy.gong') }));
  expect(await thing(ada.page, 'gong').evaluate(e => getComputedStyle(e).cursor)).toBe('pointer');
  await expect(thing(ada.page, 'gong')).not.toHaveAttribute('data-fresh', 'true');
  await shot(ada.page, 'busy-tags-rest', 'gong');

  // A deal won: the gong and the wall give their cue, the number goes up, and the cue goes by itself.
  touchRecord(u.records.crmDeals[0], { deal_stage__value: WON });
  await expect(thing(ada.page, 'gong')).toHaveAttribute('data-fresh', 'true');
  await expect(thing(ada.page, 'pipeline')).toHaveAttribute('data-fresh', 'true');
  await expect(ada.page.getByTestId('busy-tag-gong').locator('.vo-busy-tag-count')).toHaveText('1');
  await expect(thing(ada.page, 'gong').locator('.vo-busy-cue')).toHaveCount(1);
  await shot(ada.page, 'busy-tags-cue', 'gong');
  await expect(thing(ada.page, 'gong')).not.toHaveAttribute('data-fresh', 'true', { timeout: 8000 });
  await expect(thing(ada.page, 'gong').locator('.vo-busy-cue')).toHaveCount(0);

  // A count that changes is news as well.
  u.records.webLeads.push(listRecord('l-2', {}, { title: 'Bert Beispiel' }));
  await expect(thing(ada.page, 'mailbox')).toHaveAttribute('data-fresh', 'true');
  await expect(ada.page.getByTestId('busy-tag-mailbox').locator('.vo-busy-tag-count')).toHaveText('2');

  // Under the pointer the thing is ringed in Aya blue and its tag names Aya.
  await centre(ada.page, 'gong');
  await thing(ada.page, 'gong').hover({ force: true });
  await expect(ada.page.getByTestId('busy-tag-gong').locator('.vo-busy-tag-mark')).toBeVisible();
  expect(await thing(ada.page, 'gong').evaluate(e => getComputedStyle(e).boxShadow)).not.toBe('none');
  await shot(ada.page, 'busy-tags-hover', 'gong');

  // With reduced motion the cue does not move: it stands, and goes.
  await ada.page.emulateMedia({ reducedMotion: 'reduce' });
  a.records.signupOrgs.push(listRecord('o-9', { created_at__value: new Date().toISOString(), origin__value: 'customer' }, { title: 'Initech' }));
  await expect(thing(ada.page, 'launch')).toHaveAttribute('data-fresh', 'true');
  expect(await thing(ada.page, 'launch').locator('.vo-busy-cue').evaluate(e => getComputedStyle(e).animationName)).toBe('vo-busy-hold');
});
