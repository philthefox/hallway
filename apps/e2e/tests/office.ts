import { test as base, expect, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { landed } from './landed.ts';
import { conversationCard, dismissFirstVisit, expectFirstVisit, expectInOffice, expectOwnerTools, lookUp, memberCard, openPeople, paneToggle, presentCount, searchField, type Scope } from './surfaces.ts';
import { translate, type MessageKey } from '../../client/src/i18n/index.ts';

/** Answers that belong to a healthy office without Microsoft Teams and before sign-in. */
export interface ExpectedResponse { method: string; path: string | RegExp; status: number; why: string }
const EXPECTED_RESPONSES: ExpectedResponse[] = [
  { method: 'GET', path: '/api/me', status: 401, why: 'asked before signing in' },
  { method: 'POST', path: '/api/auth/dev', status: 403, why: 'someone who is blocked tries to sign in again (code blocked)' },
  { method: 'POST', path: /^\/api\/admin\/members\/[^/]+\/role$/, status: 409, why: 'the only owner tries to stop being one (code last_owner)' },
  { method: 'DELETE', path: '/api/me', status: 409, why: 'the only owner tries to delete their account (code last_owner)' },
  { method: 'POST', path: /^\/api\/rooms\/\d+\/bookings$/, status: 409, why: 'a room is booked at a time it is taken at, or one that is not linked to Outlook (codes room_taken, room_not_linked; answered by the stand-in of teams.ts)' },
  { method: 'POST', path: '/api/admin/avatars', status: 400, why: 'an owner chooses an avatar file with a mistake (code bad_file): the page names the problems' },
  { method: 'POST', path: '/api/me/name', status: 409, why: 'a member chooses a name someone else of the office has (code name_taken)' },
  { method: 'POST', path: '/api/admin/rooms', status: 409, why: 'an owner gives a second room a mailbox that belongs to another (code mailbox_in_use)' },
  { method: 'POST', path: '/api/teams/meeting', status: 404, why: 'no Microsoft sign-in and so no Teams in these tests: the office has no meeting to hand out (code teams_unavailable)' },
];

export interface Person { name: string; page: Page; context: BrowserContext }
export type Lang = 'de' | 'en';
/** A sentence of the office in the language of the test, from the catalogue the page itself reads. */
export type Tr = (key: MessageKey, params?: Record<string, string | number>) => string;

interface Fixtures {
  /** Puts back what a test changed for everyone, after the test (see `restoreOffice`). */
  officeAsItWas: void;
  /** Everything that went wrong in any page of the test. Checked to be empty when the test ends. */
  problems: string[];
  /** The language this test runs in: the one of its project. */
  lang: Lang;
  tr: Tr;
  /** A name nobody else in this run has, starting with the given first name. */
  who: (first: string) => string;
  /** Another person in a browser of their own, signed in and standing in the office. `firstVisit: 'keep'` leaves what comes up on a first visit. */
  join: (first: string, options?: { firstVisit?: 'keep'; viewport?: { width: number; height: number }; email?: (name: string) => string; query?: string }) => Promise<Person>;
}

/** Writes down what goes wrong in a page. `expected`: the answers from 400 on that belong to a healthy office of this kind. */
export function watch(page: Page, origin: string, problems: string[], expected: ExpectedResponse[] = EXPECTED_RESPONSES): void {
  const own = (url: string) => url.startsWith(origin);
  page.on('pageerror', err => problems.push(`uncaught error: ${err.message}`));
  page.on('console', msg => {
    if (msg.type() !== 'error') return;
    // Chrome writes one of these for every answer from 400 on. Those are judged below, by status and address.
    if (msg.text().startsWith('Failed to load resource')) return;
    problems.push(`console error: ${msg.text()}`);
  });
  page.on('response', res => {
    if (res.status() < 400 || !own(res.url())) return;
    const method = res.request().method(), path = new URL(res.url()).pathname;
    if (expected.some(e => e.method === method && (typeof e.path === 'string' ? e.path === path : e.path.test(path)) && e.status === res.status())) return;
    problems.push(`${method} ${path} answered ${res.status()}`);
  });
  page.on('requestfailed', req => {
    if (!own(req.url())) return;
    const reason = req.failure()?.errorText ?? '';
    // A reload or a sign-out cuts off whatever was still under way.
    if (reason === 'net::ERR_ABORTED') return;
    problems.push(`${req.method()} ${new URL(req.url()).pathname} failed: ${reason}`);
  });
}

let ownerCookie = '';
/** A request to the test office as its owner, without a browser; signs in again once if a test signed the owner out. */
export async function asOwner(base: string, method: string, path: string, body?: unknown): Promise<{ status: number; json: any }> {
  const owner = process.env.VO_E2E_OWNER;
  if (!owner) throw new Error('global-setup.ts did not say who owns the office');
  for (let attempt = 0; ; attempt++) {
    if (!ownerCookie) {
      const signedIn = await fetch(`${base}/api/auth/dev`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ name: owner }) });
      ownerCookie = (signedIn.headers.getSetCookie?.() ?? []).map(c => c.split(';')[0]).join('; ');
    }
    const res = await fetch(base + path, { method, headers: { cookie: ownerCookie, origin: base, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    // A test signed the owner out everywhere: once more, with a new session.
    if (res.status === 401 && attempt === 0) { ownerCookie = ''; continue; }
    const json = await res.json().catch(() => null);
    if (res.status >= 400) throw new Error(`the test office, as its owner: ${method} ${path} answered ${res.status} ${JSON.stringify(json)}`);
    return { status: res.status, json };
  }
}

/**
 * The office pet stays at home for a test that clicks the floor: it walks about by itself and a
 * click meant for the floor could land on it. The office is put back after the test (`restoreOffice`).
 */
export async function petAway(base: string): Promise<void> {
  await asOwner(base, 'POST', '/api/admin/settings', { officePet: false });
}

/**
 * The test office is one for all tests, and some of what a test changes is there for everyone: the
 * switches of the office, the mailboxes of rooms, who is an owner, the owner's desk and settings.
 * This puts all of that back to what global-setup.ts found at the start, as the owner and without a
 * browser, and says what it had to put back. A test that tidies up after itself leaves nothing to do
 * here; one that failed before it got that far no longer spoils the tests after it.
 */
export async function restoreOffice(base: string): Promise<string[]> {
  const owner = process.env.VO_E2E_OWNER, start = JSON.parse(process.env.VO_E2E_START ?? 'null') as { settings: Record<string, boolean>; rooms: { areaId: number; mailbox: string | null; real: boolean }[]; ambience: Record<string, string | number> } | null;
  if (!owner || !start) throw new Error('global-setup.ts did not say how the office started');
  const call = (method: string, path: string, body?: unknown) => asOwner(base, method, path, body);
  const done: string[] = [];
  const settings = (await call('GET', '/api/admin/settings')).json as Record<string, boolean>;
  const switches = Object.fromEntries(Object.entries(start.settings).filter(([name, on]) => settings[name] !== on));
  if (Object.keys(switches).length) { await call('POST', '/api/admin/settings', switches); done.push(`switches ${Object.keys(switches).join(', ')}`); }
  const rooms = (await call('GET', '/api/admin/rooms')).json.rooms as { areaId: number; mailbox: string | null; real: boolean }[];
  const changed = start.rooms.filter(r => { const now = rooms.find(x => x.areaId === r.areaId); return !now || now.mailbox !== r.mailbox || now.real !== r.real; });
  if (changed.length) {
    // Unlinked first, one request: a mailbox may have moved from one room to another.
    await call('POST', '/api/admin/rooms', { rooms: changed.map(r => ({ areaId: r.areaId, mailbox: null, real: r.real })) });
    const linked = changed.filter(r => r.mailbox);
    if (linked.length) await call('POST', '/api/admin/rooms', { rooms: linked.map(r => ({ areaId: r.areaId, mailbox: r.mailbox, real: r.real })) });
    done.push(`rooms ${changed.map(r => r.areaId).join(', ')}`);
  }
  const me = (await call('GET', '/api/me')).json as { memberId: string; settings?: { tourSeen?: boolean; lang?: string | null } };
  const members = (await call('GET', '/api/admin/members')).json.members as { id: string; role: string; name: string }[];
  for (const m of members.filter(m => m.role === 'owner' && m.id !== me.memberId)) { await call('POST', `/api/admin/members/${encodeURIComponent(m.id)}/role`, { role: 'member' }); done.push(`owner ${m.name}`); }
  const desks = (await call('GET', '/api/desks')).json.desks as { areaId: number; memberId: string | null }[];
  for (const d of desks.filter(d => d.memberId === me.memberId)) { await call('POST', `/api/desks/${d.areaId}/unassign`); done.push(`the owner's desk ${d.areaId}`); }
  // Where the office is, its clock and its pet.
  const ambience = (await call('GET', '/api/admin/ambience')).json as Record<string, string | number>;
  const place = Object.fromEntries(Object.entries(start.ambience).filter(([key, value]) => ambience[key] !== value));
  if (Object.keys(place).length) { await call('POST', '/api/admin/ambience', place); done.push(`the place and pet of the office: ${Object.keys(place).join(', ')}`); }
  // "Feierabend": the evening from 18:00, as the office starts.
  const evening = (await call('GET', '/api/admin/feierabend')).json as { from?: string };
  if (evening.from && evening.from !== '18:00') { await call('POST', '/api/admin/feierabend', { from: '18:00' }); done.push('the evening threshold'); }
  // Aya: off, and no connection left (their keys go with them).
  const aya = (await call('GET', '/api/admin/aya')).json as { enabled: boolean; connections: { id: string }[] };
  if (aya.enabled) { await call('POST', '/api/admin/aya', { enabled: false }); done.push('the Aya connection'); }
  for (const c of aya.connections) { await call('DELETE', `/api/admin/aya/connections/${encodeURIComponent(c.id)}`); done.push(`the Aya connection ${c.id}`); }
  // Avatar looks kept for people who have not come yet: none.
  if ((await call('GET', '/api/admin/avatars')).json.pending > 0) { await call('DELETE', '/api/admin/avatars'); done.push('the kept avatar looks'); }
  // The lively office: every feature on again.
  const busy = (await call('GET', '/api/admin/busy')).json as { switches: Record<string, boolean> };
  const off = Object.entries(busy.switches).filter(([, on]) => !on).map(([f]) => f);
  if (off.length) { await call('POST', '/api/admin/busy', Object.fromEntries(off.map(f => [f, true]))); done.push(`the busy office: ${off.join(', ')}`); }
  if (me.settings?.tourSeen !== true || (me.settings?.lang ?? null) !== null) { await call('POST', '/api/me/settings', { tourSeen: true, lang: null }); done.push("the owner's settings"); }
  return done;
}

export const test = base.extend<Fixtures>({
  baseURL: async ({}, use) => {
    const url = process.env.VO_E2E_BASE;
    if (!url) throw new Error('global-setup.ts did not start the server');
    await use(url);
  },
  problems: [async ({}, use) => {
    const problems: string[] = [];
    await use(problems);
    expect(problems, 'errors in the page and failed requests to the office').toEqual([]);
  }, { auto: true }],
  officeAsItWas: [async ({ baseURL }, use, testInfo) => {
    await use();
    // After every test, also one that failed halfway: the next test finds the office as it started.
    const restored = await restoreOffice(baseURL!);
    if (restored.length) testInfo.annotations.push({ type: 'office put back', description: restored.join('; ') });
  }, { auto: true }],
  page: async ({ page, baseURL, problems }, use) => {
    watch(page, baseURL!, problems);
    await use(page);
  },
  lang: async ({ locale }, use) => { await use(locale?.toLowerCase().startsWith('de') ? 'de' : 'en'); },
  tr: async ({ lang }, use) => { await use((key, params) => translate(lang, key, params)); },
  who: async ({}, use, testInfo) => {
    const run = `${testInfo.workerIndex}${Date.now().toString(36).slice(-5)}${testInfo.retry}`;
    let n = 0;
    await use(first => `${first} ${run}${n++}`);
  },
  join: async ({ browser, baseURL, problems, who, locale }, use) => {
    const contexts: BrowserContext[] = [];
    await use(async (first, options = {}) => {
      const context = await browser.newContext({ baseURL, locale, viewport: options.viewport ?? { width: 1280, height: 800 } });
      contexts.push(context);
      const page = await context.newPage();
      watch(page, baseURL!, problems);
      const name = who(first);
      if (options.email) {
        // The sign-in card asks for a name only. With an address (to stand for someone of Aya), the development login is asked directly; the page then finds itself signed in.
        const res = await page.request.post('/api/auth/dev', { data: { name, email: options.email(name) }, headers: { origin: baseURL! } });
        expect(res.status(), 'signing in with an address').toBe(200);
        await page.goto(`/${options.query ?? ''}`);
        await expectInOffice(page);
        await expectFirstVisit(page);
        if (options.firstVisit !== 'keep') await dismissFirstVisit(page);
      } else await signIn(page, name, options);
      return { name, page, context };
    });
    for (const c of contexts) await c.close();
  },
});

export { expect };

// ---- the screens: surfaces.ts is the seam; what follows here is who a person is and how they come in ----

export * from './surfaces.ts';
export { landed, awaits } from './landed.ts';

export const signInField = (page: Page) => page.getByTestId('signin-name');

/** Walks to someone the way a person does: their line in the people list, then "Walk over". Ends when the two stand together. */
export async function walkOver(s: Scope, name: string, tr: Tr): Promise<void> {
  await (await lookUp(s, name)).click();
  await searchField(s).fill('');
  await memberCard(s).getByRole('button', { name: tr('card.walk'), exact: true }).click();
  // (The way can be long: everyone arrives somewhere in the lobby.)
  await expect(conversationCard(s).getByRole('button', { name })).toBeVisible({ timeout: 30_000 });
}

/**
 * Opens the office and signs in with the development login. Ends when the office is on screen and
 * what comes up on a first visit is out of the way (`firstVisit: 'keep'` leaves it for the test).
 */
export async function signIn(page: Page, name: string, options: { firstVisit?: 'keep'; query?: string } = {}): Promise<void> {
  // `query`: what the address carries besides, such as `?probe=1` (the counters of the stage, read when the page loads).
  await page.goto(`/${options.query ?? ''}`);
  await signInField(page).fill(name);
  await page.getByTestId('signin-enter').click();
  await expectInOffice(page);
  // Everyone in these tests is new to the office, so the first visit comes up for each of them.
  await expectFirstVisit(page);
  if (options.firstVisit !== 'keep') await dismissFirstVisit(page);
}

/** The name of the one account that owns the test office from its start (global-setup.ts). */
export const OWNER = process.env.VO_E2E_OWNER ?? '';

/**
 * Signs in as the owner of the test office. It is one account for all tests, so whatever a test
 * changes about it or about the office (a desk, a setting) it puts back. No first visit: long ago.
 */
export async function signInOwner(page: Page): Promise<void> {
  if (!OWNER) throw new Error('global-setup.ts did not set up the owner');
  await page.goto('/');
  await signInField(page).fill(OWNER);
  await page.getByTestId('signin-enter').click();
  await expectInOffice(page);
  await expectOwnerTools(page, true);
}

/**
 * Everything the office says aloud for a screen reader from now on, in order. Kept as a list,
 * because one sentence replaces the last: a test that looks a moment later would miss it. And
 * looked for among the sentences, because someone of an earlier test may still stand nearby for
 * the ten seconds the office takes to count them as gone, and be named in a sentence of their own.
 */
export async function listen(page: Page): Promise<() => Promise<string[]>> {
  await page.getByTestId('announcer').evaluate(el => {
    const said: string[] = (window as any).__said = [];
    new MutationObserver(() => { const text = el.textContent ?? ''; if (text && said[said.length - 1] !== text) said.push(text); }).observe(el, { childList: true, characterData: true, subtree: true });
  });
  return () => page.evaluate(() => [...(window as any).__said as string[]]);
}

/**
 * Waits until exactly `count` people are in the office. People of the test before stay on the map
 * for the ten seconds the office takes to count them as gone (OFFLINE_GRACE_MS), and whoever walks
 * up to someone next to them ends up in a conversation with them too. Tests that look at who is
 * in a conversation wait for them to be gone first.
 */
export async function expectPresent(s: Scope, count: number, _tr?: Tr): Promise<void> {
  // The face pile of the cluster carries the number; nothing is opened and the focus stays. Where the cluster gives way to an open pane, the pane says it.
  const inCluster = s.getByTestId('cluster-count'), n = new RegExp(`(^|\\D)${count}(\\D|$)`);
  await expect(async () => {
    expect(await (await inCluster.isVisible() ? inCluster : presentCount(s)).textContent()).toMatch(n);
  }).toPass({ timeout: 30_000 });
}

/**
 * The number of different colours in a picture of the element. A canvas that was never drawn to, or
 * only cleared, has one. Counted from a screenshot, because the pixels of a WebGL canvas cannot be
 * read back from outside the frame that drew them.
 */
export async function coloursOf(page: Page, target: Locator): Promise<number> {
  const png = (await target.screenshot()).toString('base64');
  return page.evaluate(async data => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const px = new Uint32Array(ctx.getImageData(0, 0, c.width, c.height).data.buffer);
    const seen = new Set<number>();
    for (let i = 0; i < px.length; i += 7) seen.add(px[i]);
    return seen.size;
  }, png);
}
