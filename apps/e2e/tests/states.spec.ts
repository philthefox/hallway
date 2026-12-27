import type { Page, WebSocketRoute } from '@playwright/test';
import { ROOM } from './rooms.ts';
import { encode } from '../../../packages/shared/src/protocol.ts';
import { agendaRows, inviteView, conversationCard, escapeToMap, expect, expectNoPlaceTool, expectNoSidewaysScroll, expectToast, lookUp, map, memberCard, openInvite, openPeople, openRooms, openToday, peopleList, peopleScroller, peoplePane, personRow, presentCount, roomsPane, roomsSummary, searchField, shell, showAbsent, signIn, test, tool } from './office.ts';

test('alone in the office: the list says so and offers what to do about it', async ({ page, who, tr }) => {
  await signIn(page, who('Ada'));
  // People of earlier tests count as gone ten seconds after their window closed (OFFLINE_GRACE_MS).
  const alone = (await openPeople(page)).getByTestId('alone');
  await expect(alone).toBeVisible({ timeout: 30_000 });
  await expect(alone).toContainText(tr('people.alone.title'));
  await expect(alone).toContainText(tr('people.alone.hintInvite'));
  await expect(alone.getByRole('button', { name: tr('people.alone.copy') })).toBeVisible();
  await expect(presentCount(page)).toHaveText(tr('people.here', { count: 1 }));
  // The list of rooms says the same in its own words.
  await openRooms(page);
  await expect(roomsSummary(page)).toContainText(tr('places.summary', { count: 1 }));

  // Two ways out: the link (above) and an invitation for a guest, which the head of the list offers.
  await openPeople(page);
  await peoplePane(page).getByTestId('people-invite').click();
  await expect(inviteView(page).getByRole('heading', { name: tr('invite.title'), exact: true })).toBeVisible();
});

test('someone without a desk is listed as such, and their card says so', async ({ page, who, join, tr }) => {
  await signIn(page, who('Ada'));
  const bo = await join('Bo');
  // The list by team has a heading for everyone who has no desk yet. Looked for with the search,
  // because a long list draws only what is in view and this heading comes after the teams.
  await openPeople(page);
  await page.getByTestId('roster-by-team').click();
  const row = await lookUp(page, bo.name);
  await expect(peoplePane(page).getByRole('heading', { name: new RegExp(`^${tr('people.team.noDesk')}`) })).toBeVisible();
  await row.click();
  await expect(memberCard(page)).toContainText(tr('card.noDesk'));
  // "Go to my desk" is not offered to someone who has none, and the key for it says why nothing happens.
  await escapeToMap(page);
  await expectNoPlaceTool(page, 'desk');
  await map(page).focus();
  await page.keyboard.press('z');
  await expectToast(page, tr('toast.noDesk'));
});

test('a very long name fits everywhere it is shown', async ({ page, who, join, tr }) => {
  const long = `${who('Maximiliane-Alexandra')} von Hohenzollern-Sigmaringen-Wittgenstein`.slice(0, 60);
  await signIn(page, long);
  const bo = await join('Bo');
  await lookUp(page, long);
  const fits = async (target: ReturnType<Page['locator']>, inside: ReturnType<Page['locator']>) => {
    // (Once what it lies in has arrived: a pane slides in, and two measurements during that do not belong together.)
    await inside.evaluate(el => Promise.all([el, ...(el.parentElement ? [el.parentElement] : [])].flatMap(e => e.getAnimations({ subtree: true })).map(a => a.finished.catch(() => {}))));
    const a = (await target.boundingBox())!, b = (await inside.boundingBox())!;
    expect(a.x, 'left edge').toBeGreaterThanOrEqual(b.x - 0.5);
    expect(a.x + a.width, 'right edge').toBeLessThanOrEqual(b.x + b.width + 0.5);
  };
  await fits(personRow(page, long), peoplePane(page));
  // The whole name is there for whoever points at it or listens.
  await expect(personRow(page, long)).toHaveAttribute('title', long);

  // On the other side: in the card of the person, in the list of rooms, and in the conversation.
  await (await lookUp(bo.page, long)).click();
  await expect(memberCard(bo.page).getByRole('heading')).toHaveText(long);
  await fits(memberCard(bo.page).getByRole('heading'), memberCard(bo.page));
  await memberCard(bo.page).getByRole('button', { name: tr('card.walk'), exact: true }).click();
  const face = conversationCard(bo.page).getByRole('button', { name: long });
  await expect(face).toBeVisible();
  await fits(face, conversationCard(bo.page));
  await openRooms(bo.page);
  const line = roomsPane(bo.page).getByTestId('place-person').filter({ hasText: long });
  await fits(line, roomsPane(bo.page));
  await fits(line.getByTestId('place-walk'), roomsPane(bo.page));

  for (const width of [380, 320]) {
    await bo.page.setViewportSize({ width, height: 700 });
    await expectNoSidewaysScroll(bo.page);
    // Under 1024 px the pane is no longer docked: it closed with the shrinking (waited for, the page hears of the new size a moment later), and is opened again.
    await expect(bo.page.locator('[data-testid="pane"][data-docked]')).toHaveCount(0);
    await openRooms(bo.page);
    await fits(line, roomsPane(bo.page));
  }
});

test('a list of more than a hundred people stays quick: only what is in view is drawn', async ({ page, who, playwright, baseURL, tr }) => {
  // 130 more members, made the way the development login makes them. They never open the office, so they are listed as out.
  const stem = who('Crowd');
  for (let i = 0; i < 130; i += 10) {
    await Promise.all(Array.from({ length: 10 }, async (_, k) => {
      const request = await playwright.request.newContext({ baseURL });
      expect((await request.post('/api/auth/dev', { data: { name: `${stem} ${String(i + k).padStart(3, '0')}` } })).status()).toBe(200);
      await request.dispose();
    }));
  }
  const me = who('Ada');
  await signIn(page, me);
  const lines = (await openPeople(page)).getByTestId('roster-lines');
  // Who is not in is folded away at first: one line. Unfolded, they are all on the list.
  await showAbsent(page);
  await expect.poll(async () => Number(await lines.getAttribute('data-total'))).toBeGreaterThan(130);
  // Far fewer lines are on the page than people on the list.
  const drawn = await peoplePane(page).getByTestId('person-row').count();
  expect(drawn).toBeGreaterThan(5);
  expect(drawn).toBeLessThan(70);
  // The last of the crowd is not drawn yet.
  const last = `${stem} 129`;
  await expect(personRow(page, last)).toHaveCount(0);

  // Scrolling to the end draws the end, and the height of the whole list stays what it was.
  const scroller = peopleScroller(page);
  const height = await scroller.evaluate(el => el.scrollHeight);
  expect(height).toBeGreaterThan(130 * 40);
  const started = Date.now();
  await scroller.evaluate(el => { el.scrollTop = el.scrollHeight; });
  // The end is drawn when the last line on the page reaches the bottom of the list and the first person is no longer on it.
  // Who that last line belongs to depends on who else has been in this office, so it is not asked for by name.
  await expect.poll(() => scroller.evaluate(el => {
    const rows = el.querySelectorAll('[data-testid="person-row"]');
    const lastRow = rows[rows.length - 1];
    return !!lastRow && lastRow.getBoundingClientRect().bottom >= el.getBoundingClientRect().bottom - 60;
  }), { message: 'the last line drawn is at the end of the list' }).toBe(true);
  await expect(personRow(page, me)).toHaveCount(0);
  expect(Date.now() - started, 'milliseconds until the end of the list was drawn').toBeLessThan(2000);
  expect(await scroller.evaluate(el => el.scrollHeight)).toBe(height);
  expect(await peoplePane(page).getByTestId('person-row').count()).toBeLessThan(70);
  await expect(peoplePane(page).getByTestId('person-row').last()).toContainText(tr('people.statusOf', { status: tr('status.offline') }));

  // The search finds someone who is not drawn, and the keyboard reaches them.
  await lookUp(page, me);
  await searchField(page).fill(`${stem} 077`);
  await expect(peoplePane(page).getByTestId('person-row')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(memberCard(page).getByRole('heading')).toHaveText(`${stem} 077`);
});

/** The socket of the page, held so that the test can cut it and decide whether a new one gets through. */
async function holdSocket(page: Page): Promise<{ drop: (last?: Uint8Array) => Promise<void>; allow: (on: boolean) => void }> {
  let open = true;
  const live: WebSocketRoute[] = [];
  await page.routeWebSocket(/\/ws$/, ws => {
    if (!open) { void ws.close({ code: 1013, reason: 'try again later' }); return; }
    ws.connectToServer();
    live.push(ws);
  });
  return {
    allow: on => { open = on; },
    drop: async last => {
      open = false;
      for (const ws of live.splice(0)) { if (last) ws.send(Buffer.from(last)); await ws.close({ code: 1012, reason: 'service restart' }); }
    },
  };
}

test('a lost connection is said in a banner, and the office comes back by itself', async ({ page, who, tr }) => {
  const socket = await holdSocket(page);
  await signIn(page, who('Ada'));
  await expect(page.getByTestId('banner')).toHaveCount(0);

  await socket.drop();
  const banner = page.getByTestId('banner');
  await expect(banner).toHaveText(tr('banner.reconnecting'));
  await expect(banner).toHaveAttribute('data-banner', 'banner.reconnecting');
  // Said to a screen reader without interrupting, from a region that was there before.
  expect(await banner.evaluate(el => el.parentElement?.getAttribute('role'))).toBe('status');
  // The office stays on screen underneath.
  await expect(shell(page)).toBeVisible();
  await expect(tool(page, 'busy')).toBeVisible();

  // The device itself goes offline: that is what the banner says then.
  await page.evaluate(() => { Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false }); window.dispatchEvent(new Event('offline')); });
  await expect(banner).toHaveText(tr('banner.offline'));
  await page.evaluate(() => { Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true }); window.dispatchEvent(new Event('online')); });
  await expect(banner).toHaveText(tr('banner.reconnecting'));

  socket.allow(true);
  await expect(banner).toHaveCount(0, { timeout: 30_000 });
  await expect(tool(page, 'busy')).toBeVisible();
});

test('a server that restarts says so, and the page waits as long as it was told to', async ({ page, who, tr }) => {
  const socket = await holdSocket(page);
  await signIn(page, who('Ada'));

  // What the server sends before it goes down for a new version.
  const started = Date.now();
  await socket.drop(encode({ type: 'bye', reason: 'restart', retryInMs: 3000 }));
  socket.allow(true);
  const banner = page.getByTestId('banner');
  await expect(banner).toHaveText(tr('banner.restarting'));
  // Not back before the three seconds the server asked for, and back soon after.
  await expect(banner).toHaveCount(0, { timeout: 30_000 });
  expect(Date.now() - started).toBeGreaterThanOrEqual(2900);
  await expect(tool(page, 'busy')).toBeVisible();
  // Nothing was lost: the person is still signed in and on the list.
  await expect((await openPeople(page)).getByTestId('person-row').first()).toBeVisible();
});

/** An office that has Teams, as far as the page can tell: what `/api/me` says about it is changed on the way. */
async function withTeams(page: Page, connected: boolean, events: unknown[] = []): Promise<void> {
  await page.route('**/api/me', async route => {
    const response = await route.fetch();
    if (response.status() !== 200) { await route.fulfill({ response }); return; }
    await route.fulfill({ response, json: { ...await response.json(), teams: { available: true, connected }, teamsChoice: connected ? 'on' : 'off' } });
  });
  await page.route('**/api/teams/calendar?*', route => route.fulfill({ json: { events } }));
}

test('the calendar says when Teams is not connected, and when the day is empty', async ({ page, who, tr }) => {
  await withTeams(page, false);
  await signIn(page, who('Ada'));
  await openToday(page);
  const connect = page.getByTestId('calendar-connect');
  await expect(connect).toContainText(tr('cal.connect'));
  await expect(connect.getByRole('button').or(connect.getByRole('link')).first()).toBeVisible();

  await page.unroute('**/api/me');
  await withTeams(page, true);
  await page.reload();
  await openToday(page);
  await expect(page.getByTestId('calendar-empty')).toHaveText(tr('cal.empty.today'));
  // The day in one line with its way back and forth; "Heute" appears only on another day, and leads back.
  await expect(page.getByTestId('calendar-today')).toHaveCount(0);
  await page.getByRole('button', { name: tr('cal.next'), exact: true }).click();
  await expect(page.getByTestId('calendar-empty')).toHaveText(tr('cal.empty.day'));
  await expect(page.getByRole('group', { name: tr('cal.nav') }).getByTestId('calendar-today')).toHaveText(tr('cal.today'));
  await page.getByTestId('calendar-today').click();
  await expect(page.getByTestId('calendar-empty')).toHaveText(tr('cal.empty.today'));
  await expect(page.getByTestId('calendar-today')).toHaveCount(0);
});

test('times in the calendar follow the language: 24 hours in German', async ({ page, who, tr, lang }) => {
  const at = (h: number, m: number) => { const d = new Date(); d.setHours(h, m, 0, 0); return d.toISOString(); };
  await withTeams(page, true, [
    { subject: 'Sprint review', start: at(14, 5), end: at(15, 30), allDay: false, joinUrl: null, location: ROOM.board },
    { subject: '', start: at(0, 0), end: at(23, 59), allDay: true, joinUrl: null, location: '' },
  ]);
  await signIn(page, who('Ada'));
  await openToday(page);
  const rows = agendaRows(page);
  await expect(rows).toHaveCount(2);
  // The entry for the whole day first, with words for a missing title.
  await expect(rows.nth(0)).toContainText(tr('cal.allDay'));
  await expect(rows.nth(0)).toContainText(tr('cal.noTitle'));
  const [start, end] = lang === 'de' ? ['14:05', '15:30'] : ['2:05 PM', '3:30 PM'];
  // The two times as figures for the eye, hidden from a screen reader, which gets them as a sentence instead.
  await expect(rows.nth(1).locator('[aria-hidden="true"]').filter({ hasText: new RegExp(`^${start.replace(' ', '\\s')}\\s*${end.replace(' ', '\\s')}$`) })).toHaveCount(1);
  await expect(rows.nth(1).getByText(new RegExp(`^${tr('cal.range', { start, end }).replace(/ /g, '\\s')}$`))).toHaveCount(1);
  // The column of times is set in the face of the interface, with figures of one width, and "Ganztägig" stands in it, apart from the title.
  const face = (l: import('@playwright/test').Locator) => l.evaluate(el => { const c = getComputedStyle(el); return { family: c.fontFamily, nums: c.fontVariantNumeric }; });
  const column = rows.nth(1).getByTestId('agenda-time');
  const title = rows.nth(1).locator('b');
  expect((await face(column)).family).toBe((await face(title)).family);
  expect((await face(column)).nums).toContain('tabular-nums');
  const allDay = await rows.nth(0).getByTestId('agenda-time').boundingBox(), named = await rows.nth(0).locator('b').boundingBox();
  expect(allDay!.x + allDay!.width).toBeLessThanOrEqual(named!.x);
});
