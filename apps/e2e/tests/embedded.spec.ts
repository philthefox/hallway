import { centerOf, conversationCard, dismissFirstVisit, expect, expectInOffice, expectToast, floorCanvas, openBooking, openSettings, openRoomDetails, openShortcuts, shell, test, zoomOf } from './office.ts';
import { EMBEDDED_LAUNCH, TEAMS_BASE, expectInOfficeEmbedded, microsoftState, openInTeams, resumeInTeams, suspendInTeams, teamsOwner, teamsPageHtml, teamsPerson, teamsToken, tradeAs } from './embedded.ts';
import { ROOM } from './rooms.ts';

/**
 * The office as Microsoft Teams shows it: in a frame of a page of another site, signed in by the
 * token Teams hands over, with no sign-in screen. The office is the second one of global-setup.ts,
 * which runs as a Teams app against the stand-in for Microsoft; how the page of Teams is stood in
 * for is told in embedded.ts.
 */
test.use({ launchOptions: EMBEDDED_LAUNCH });

test.describe('inside Microsoft Teams', () => {
  test('the office says that Teams may frame it, and a page of another site may not', async ({ page, context, who, problems, baseURL }) => {
    await test.step('the headers of the office itself, asked without a browser', async () => {
      const headers = (await fetch(`${TEAMS_BASE}/`)).headers;
      const policy = headers.get('content-security-policy') ?? '';
      expect(policy).toMatch(/frame-ancestors 'self'( https:\/\/\S+)* https:\/\/teams\.microsoft\.com( |$)/);
      expect(headers.get('x-frame-options'), 'the header that forbids every frame').toBeNull();
      // The office of the other tests is no Teams app: it forbids every frame.
      expect((await fetch(`${baseURL}/`)).headers.get('x-frame-options')).toBe('DENY');
    });

    await test.step('a page of another site gets no office into its frame', async () => {
      const other = await context.newPage();
      await other.route('https://elsewhere.example/', route => route.fulfill({ contentType: 'text/html', body: teamsPageHtml('en-us') }));
      // Chrome says why it shows nothing, and names the rule of the office that forbade it.
      const refused = other.waitForEvent('console', msg => msg.text().includes('frame-ancestors'));
      await other.goto('https://elsewhere.example/');
      expect((await refused).text()).toContain(TEAMS_BASE);
      await expect(other.frameLocator('#office').locator('#root, [data-testid]')).toHaveCount(0);
      await other.close();
    });

    await test.step('the page of Teams does, and the browser was sent the same headers', async () => {
      const office = await openInTeams(page, teamsPerson(who('Tessa')), { problems });
      await expectInOfficeEmbedded(office.frame);
      expect(office.pageHeaders['content-security-policy']).toContain('https://teams.microsoft.com');
      expect(office.pageHeaders['x-frame-options']).toBeUndefined();
      expect(await office.frame.evaluate(() => { try { return window.top!.location.href; } catch { return null; } }), 'the frame cannot see the page around it: another site').toBeNull();
    });
  });

  test('Teams signs the person in: no sign-in screen, and Teams is told the page is up', async ({ page, who, problems }) => {
    const tessa = teamsPerson(who('Tessa'));
    const office = await openInTeams(page, tessa, { problems });
    // From the first moment to the office there is nothing to type a name or press a sign-in button on.
    const signInSeen = office.frame.waitForSelector('[data-testid="signin-name"], [data-testid="signin-microsoft"], [data-testid="signin-enter"], [data-testid="teams-gate"]', { timeout: 0 }).then(() => true, () => false);
    await expectInOfficeEmbedded(office.frame);
    expect(await Promise.race([signInSeen, Promise.resolve(false)]), 'a sign-in screen or the gate was shown on the way').toBe(false);
    expect(office.trades).toHaveLength(1);
    expect(office.trades[0].status).toBe(200);
    expect(office.trades[0].key).toBeTruthy();
    // Who it is came from the token of Teams, not from anything typed.
    const me = await (await tradeAs(tessa)).call('GET', '/api/me');
    expect(me.json.user).toEqual({ name: tessa.name, email: tessa.email, msName: tessa.name, chosenName: false, teamsUser: { oid: tessa.oid, tid: expect.any(String) } });
    await expect.poll(() => office.asked()).toEqual(expect.arrayContaining(['initialize', 'authentication.getAuthToken', 'appInitialization.success']));
    expect(await office.asked()).not.toContain('appInitialization.failure');
  });

  test('switching to a chat and back: Teams keeps the page, nothing loads anew, nobody signs in again', async ({ page, who, problems }) => {
    const tessa = teamsPerson(who('Tessa'));
    const office = await openInTeams(page, tessa, { problems });
    await expectInOfficeEmbedded(office.frame);
    // Both handlers were registered before the page said it was up: Teams keeps only such an app.
    const asked = await office.asked();
    expect(asked.filter(f => f === 'registerHandler').length).toBeGreaterThanOrEqual(2);
    expect(asked.indexOf('registerHandler')).toBeLessThan(asked.indexOf('appInitialization.success'));
    const started = await office.frame.evaluate(() => performance.timeOrigin);

    await suspendInTeams(page);
    await page.waitForTimeout(1500);
    const successes = (await office.asked()).filter(f => f === 'appInitialization.success').length;
    // Back, with a deep link to a room opened meanwhile.
    await resumeInTeams(page, 'room:41');
    await expect.poll(async () => (await office.asked()).filter(f => f === 'appInitialization.success').length).toBe(successes + 1);
    expect(await office.frame.evaluate(() => performance.timeOrigin), 'the page was not loaded anew').toBe(started);
    await expectInOffice(office.frame);
    expect(office.trades, 'no second sign-in').toHaveLength(1);
    // The deep link is followed: a link to a room walks there.
    await expect(conversationCard(office.frame).getByRole('heading', { name: ROOM.library })).toBeVisible({ timeout: 30_000 });
  });

  test('a reload inside Teams keeps the session: the office is back before Teams hands over a token', async ({ page, context, who, problems }) => {
    const tessa = teamsPerson(who('Tessa'));
    const office = await openInTeams(page, tessa, { problems });
    await expectInOfficeEmbedded(office.frame);
    expect(office.trades).toHaveLength(1);
    // The office of the tests runs on http, where its cookie inside Teams is `SameSite=Lax` and so never
    // comes back from a frame of another site, and Chrome takes no `Secure` cookie for it from a test
    // either. On https it is `SameSite=None; Secure; Partitioned` and does come back: from here on every
    // request of the frame carries such a cookie of Tessa's, as in a Teams client on https.
    const traded = await fetch(`${TEAMS_BASE}/api/auth/teams`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: await teamsToken(tessa) }) });
    const cookie = /vo_session_teams=([^;]+)/.exec(traded.headers.get('set-cookie') ?? '')?.[1];
    expect(cookie, 'the office hands out a cookie inside Teams').toBeTruthy();
    await context.route(`${TEAMS_BASE}/api/**`, async route => route.fulfill({ response: await route.fetch({ headers: { ...route.request().headers(), cookie: `vo_session_teams=${cookie}` } }) }));
    // From now on Teams takes long for a token, far longer than the office takes to come back.
    await page.evaluate(() => { (window as any).__tokenDelayMs = 8000; });
    const from = office.requests.length;
    const gateSeen = office.frame.waitForSelector('[data-testid="teams-gate"], [data-testid="signin-name"], [data-testid="signin-microsoft"]', { timeout: 0 }).then(() => true, () => false);
    await office.frame.evaluate(() => location.reload());
    await expectInOffice(office.frame, 6000);
    expect(await Promise.race([gateSeen, Promise.resolve(false)]), 'the gate was shown on the way').toBe(false);
    expect(office.trades, 'the office came back without waiting for Teams').toHaveLength(1);
    // The first thing the page asked was who the session it still holds belongs to, with that session alone (no key; the cookie is added on the way, see above).
    expect(office.requests.slice(from)[0]).toMatchObject({ method: 'GET', path: '/api/me', key: null, status: 200 });
    // Teams vouches for the person behind it, and the session is renewed through Teams as before.
    await expect.poll(() => office.trades.length, { timeout: 20_000 }).toBe(2);
    expect(office.trades[1].status).toBe(200);
    await expectInOffice(office.frame);
  });

  test('where the organisation decided, Teams is connected at sign-in and nobody is asked', async ({ page, who, problems }) => {
    const tessa = teamsPerson(who('Tessa'));
    const office = await openInTeams(page, tessa, { problems });
    // The first visit starts at once: it would wait for an answer to the card that asks.
    await expectInOfficeEmbedded(office.frame, { firstVisit: 'keep' });
    await expect(office.frame.getByTestId('teams-offer')).toHaveCount(0);
    await dismissFirstVisit(office.frame);
    // The office connected Teams on behalf of the person, with the token of the sign-in.
    await expect.poll(async () => (await microsoftState()).exchanges).toContain(tessa.oid);
    await expect.poll(async () => (await tradeAs(tessa)).body.teamsConnected).toBe(true);
    await expect(office.frame.getByTestId('teams-offer')).toHaveCount(0);
    // And the settings say that the organisation decided, with nothing to connect or disconnect.
    await expect((await openSettings(office.frame, 'teams')).getByTestId('settings-teams-org')).toBeVisible();
    await expect(office.frame.locator('a[href="/api/teams/connect"]')).toHaveCount(0);
  });

  test('a blocked account is told so, and gets no office', async ({ page, who, problems }) => {
    const bea = teamsPerson(who('Bea'));
    expect((await tradeAs(bea)).status).toBe(200);
    const owner = await tradeAs(teamsOwner());
    expect(owner.status).toBe(200);
    const row = ((await owner.call('GET', '/api/admin/members')).json.members as { id: string; email: string }[]).find(m => m.email === bea.email);
    expect(row, 'the member in the list of the owner').toBeTruthy();
    expect((await owner.call('POST', `/api/admin/members/${encodeURIComponent(row!.id)}/block`)).status).toBe(200);
    try {
      const office = await openInTeams(page, bea, {
        problems,
        expected: [
          { method: 'POST', path: '/api/auth/teams', status: 403, why: 'the blocked account is refused a session (code blocked)' },
          { method: 'GET', path: '/api/me', status: 401, why: 'asked for the ways to sign in after the refusal' },
        ],
      });
      await expect(office.frame.getByTestId('teams-gate')).toHaveAttribute('data-problem', 'blocked', { timeout: 20_000 });
      expect(office.trades[0]).toMatchObject({ status: 403, code: 'blocked', key: null });
      await expect(shell(office.frame)).toHaveCount(0);
      await expect(floorCanvas(office.frame)).toHaveCount(0);
      // Teams is told that the page did not come up, so that it does not wait for it.
      await expect.poll(() => office.asked()).toContain('appInitialization.failure');
    } finally {
      // The block is lifted again: the office of these tests is one for all of them.
      const blocks = (await owner.call('GET', '/api/admin/blocks')).json.blocks as { id: number; email: string }[];
      for (const b of blocks.filter(b => b.email === bea.email)) await owner.call('DELETE', `/api/admin/blocks/${b.id}`);
    }
  });

  test('two fingers on a trackpad zoom the map, where a pinch never arrives, and the map is dragged', async ({ page, who, tr, problems, lang }) => {
    const office = await openInTeams(page, teamsPerson(who('Zoe')), { problems, locale: lang === 'de' ? 'de-de' : 'en-us' });
    const frame = office.frame;
    await expectInOfficeEmbedded(frame);
    const canvas = floorCanvas(frame);
    const zoom = () => zoomOf(frame);
    const center = () => centerOf(frame);
    const slide = async (dx: number, dy: number) => {
      const box = (await canvas.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      // Small steps with a pixel count no mouse wheel sends, as a trackpad does.
      for (let i = 0; i < 6; i++) await page.mouse.wheel(dx, dy);
    };
    const outside = () => page.evaluate(() => ({ x: scrollX, y: scrollY, scale: visualViewport?.scale ?? 1 }));
    const before = await outside();

    const start = await zoom();
    await slide(0, -17);
    await expect.poll(zoom).toBeGreaterThan(start);
    const zoomedIn = await zoom();
    await slide(0, 17);
    await expect.poll(zoom).toBeLessThan(zoomedIn);
    await slide(0, -17);
    await expect.poll(zoom).toBeGreaterThan(start);

    // Sideways neither zooms nor moves. First the zoom comes to rest; then the frame draws twice after the movement arrived.
    // (The zoom snaps onto its stop a moment after the last movement, and the camera follows: both have to stand still.)
    await expect.poll(async () => { const a = `${await zoom()}|${await center()}`; await new Promise(r => setTimeout(r, 400)); return `${await zoom()}|${await center()}` === a; }, { message: 'the zoom and the map have come to rest' }).toBe(true);
    const rest = { zoom: await zoom(), at: await center() };
    await slide(23, 0);
    await frame.evaluate(() => new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
    expect({ zoom: await zoom(), at: await center() }).toEqual(rest);
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    // Dragging moves the map and does not zoom it.
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 - 120, box.y + box.height / 2 - 90, { steps: 6 });
    await page.mouse.up();
    await expect.poll(center).not.toBe(rest.at);
    expect(await zoom()).toBe(rest.zoom);
    // The page of Teams around the frame neither scrolled nor was zoomed by the browser.
    expect(await outside()).toEqual(before);
    // The list of keys says how it works here.
    const keys = await openShortcuts(frame);
    await expect(keys.getByTestId('keys-trackpad')).toHaveText(tr('keys.trackpadTeams'));
    await expect(keys.getByTestId('keys-trackpad')).toHaveAttribute('data-hosted', 'true');
  });

  // The whole way of a booking through the real office and its stand-in for Microsoft: nothing of
  // `/api/rooms` is answered by the test. The office asks Microsoft whether the room is free,
  // creates the event in the calendar of whoever books, reads it back, and cancels it there.
  test('a room is booked, shows on the room and is cancelled again, through the office and Microsoft', async ({ page, who, tr, problems, lang }) => {
    const BLUE = 5;
    const owner = await tradeAs(teamsOwner());
    expect((await owner.call('POST', '/api/admin/rooms', { rooms: [{ areaId: BLUE, mailbox: 'blue.room@example.test' }] })).status).toBe(200);
    const rosa = teamsPerson(who('Rosa'));
    const office = await openInTeams(page, rosa, { problems, locale: lang === 'de' ? 'de-de' : 'en-us' });
    const frame = office.frame;
    await expectInOfficeEmbedded(frame);
    await expect.poll(async () => (await tradeAs(rosa)).body.teamsConnected).toBe(true);

    const dialog = await openBooking(frame, BLUE);
    // Tomorrow, at an hour of its own for each language: both run against the one office.
    const subject = `Planning ${rosa.name}`, hour = lang === 'de' ? 16 : 14;
    const date = await frame.evaluate(() => { const d = new Date(); d.setDate(d.getDate() + 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
    await dialog.getByTestId('book-subject').fill(subject);
    await dialog.getByTestId('book-date').fill(date);
    await dialog.getByTestId('book-start').fill(`${hour}:00`);
    await expect(dialog.getByTestId('book-end')).toHaveValue(`${hour}:30`);
    await dialog.getByTestId('book-submit').click();
    await expect(dialog).toHaveCount(0);

    // The office has it from Microsoft: as a booking made here, by this person.
    const session = await tradeAs(rosa);
    await expect.poll(async () => ((await session.call('GET', `/api/rooms/${BLUE}/bookings`)).json.bookings as any[]).filter(b => b.subject === subject).map(b => [b.createdHere, b.invited, b.online])).toEqual([[true, true, true]]);
    const details = await openRoomDetails(frame, BLUE);
    const mine = details.getByTestId('room-booking').filter({ hasText: subject });
    await expect(mine).toHaveCount(1);
    await expect(mine).toHaveAttribute('data-created-here', 'true');
    // The same hour again is refused, by what Microsoft says about the room.
    const taken = await session.call('POST', `/api/rooms/${BLUE}/bookings`, { start: new Date(`${date}T${hour}:00:00`).toISOString(), end: new Date(`${date}T${hour}:30:00`).toISOString(), subject: 'Again', attendees: [] });
    expect([taken.status, taken.json.code]).toEqual([409, 'room_taken']);

    await mine.getByTestId('room-cancel').click();
    await frame.getByTestId('confirm-yes').click();
    await expectToast(frame, tr('room.cancelled', { subject }));
    await expect(details.getByTestId('room-booking').filter({ hasText: subject })).toHaveCount(0);
    await expect.poll(async () => ((await session.call('GET', `/api/rooms/${BLUE}/bookings`)).json.bookings as any[]).filter(b => b.subject === subject).length).toBe(0);
  });
});
