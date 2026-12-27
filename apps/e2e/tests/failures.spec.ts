import type { Page, WebSocketRoute } from '@playwright/test';
import { ROOM } from './rooms.ts';
import { bookingForm, conversationCard, dialog, dismissFirstVisit, expect, expectFirstVisit, expectInOffice, expectToast, floorCanvas, lookUp, memberCard, openBooking, openMessages, openOutfit, openSettings, roomsPane, settingsView, signIn, signInField, signOut, talkAction, test, toast, tool, zoomControl } from './office.ts';
import { fakeTeams, morning } from './teams.ts';

/**
 * What the page says when something did not work: signing out, saving, sending without a
 * connection, a browser that cannot draw the map. Each time it says so, and nothing looks done that is not.
 */

/** Takes what a test made go wrong on purpose out of the list of problems, and says whether it was there. */
function expected(problems: string[], line: RegExp): number {
  const found = problems.filter(p => line.test(p)).length;
  for (let i = problems.length - 1; i >= 0; i--) if (line.test(problems[i])) problems.splice(i, 1);
  return found;
}

/** The socket of the page, to cut it: nothing new gets through until the test allows it. */
async function holdSocket(page: Page): Promise<{ drop: () => Promise<void>; allow: () => void }> {
  let open = true;
  const live: WebSocketRoute[] = [];
  await page.routeWebSocket(/\/ws$/, ws => {
    if (!open) { void ws.close({ code: 1013, reason: 'try again later' }); return; }
    ws.connectToServer();
    live.push(ws);
  });
  return { allow: () => { open = true; }, drop: async () => { open = false; for (const ws of live.splice(0)) await ws.close({ code: 1012, reason: 'service restart' }); } };
}

test('signing out that the office did not confirm is said, and the person stays signed in', async ({ page, who, tr, problems }) => {
  const ada = who('Ada');
  await signIn(page, ada);
  // The office answers, but not with a yes: an error of the server, or of something in between.
  await page.route('**/api/auth/logout', route => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'not_saved' }) }), { times: 1 });
  await signOut(page);
  await expectToast(page, tr('toast.signOutFailed'));
  // The office is still open as it was, and the button can be pressed again.
  await expect(settingsView(page).getByTestId('sign-out')).toBeEnabled();
  await expect(settingsView(page).getByTestId('signed-in-as')).toContainText(ada);
  await expect(signInField(page)).toHaveCount(0);
  expect(expected(problems, /POST \/api\/auth\/logout answered 500/)).toBe(1);
  // The session is alive: the page opens the office again without asking for a name.
  await page.reload();
  await expectInOffice(page);

  // With a yes, it signs out.
  await signOut(page);
  await expect(signInField(page)).toBeVisible();
});

test('what the browser keeps about a person is gone at sign-out, and a language left behind is not made the setting of the next account', async ({ page, who, lang }) => {
  const other = lang === 'de' ? 'en' : 'de';
  await signIn(page, who('Ada'));
  // Ada chooses the other language. The office keeps it for her.
  await openSettings(page, 'language');
  const kept = page.waitForResponse(r => new URL(r.url()).pathname === '/api/me/settings' && r.request().method() === 'POST');
  await settingsView(page).getByTestId(`language-${other}`).click();
  expect((await kept).request().postDataJSON()).toEqual({ lang: other });
  await expect(page.locator('html')).toHaveAttribute('lang', other);
  expect(await page.evaluate(() => [localStorage.getItem('vo.lang'), localStorage.getItem('vo.lang.mine'), !!localStorage.getItem('vo.tour')])).toEqual([other, '1', true]);

  // Signing out loads the page anew. The old page may show the sign-in for a moment before it goes:
  // what the browser keeps is read from the new one, once that has loaded.
  const loaded = page.waitForEvent('load');
  await signOut(page);
  await loaded;
  await expect(signInField(page)).toBeVisible();
  // The language stays as this device was set. Whose choice it was, and who saw the tour here, is forgotten.
  expect(await page.evaluate(() => [localStorage.getItem('vo.lang'), localStorage.getItem('vo.lang.mine'), localStorage.getItem('vo.tour'), sessionStorage.getItem('vo.to')])).toEqual([other, null, null, null]);
  await expect(page.locator('html')).toHaveAttribute('lang', other);

  // Bo signs in on the same browser. Nothing is saved as Bo's language.
  const saved: unknown[] = [];
  page.on('request', r => { if (new URL(r.url()).pathname === '/api/me/settings' && r.method() === 'POST') saved.push(r.postDataJSON()); });
  await signInField(page).fill(who('Bo'));
  await page.getByTestId('signin-enter').click();
  await expectInOffice(page);
  await expectFirstVisit(page);
  await dismissFirstVisit(page);
  const settings = await page.evaluate(async () => (await (await fetch('/api/me')).json()).settings);
  expect(settings?.lang ?? null).toBeNull();
  expect(saved.filter(s => s && typeof s === 'object' && 'lang' in s)).toEqual([]);
  // The page still speaks the language of the device.
  await expect(page.locator('html')).toHaveAttribute('lang', other);
});

test('a language the office could not keep is said, not passed over', async ({ page, who, lang, problems }) => {
  const other = lang === 'de' ? 'en' : 'de';
  await signIn(page, who('Ada'));
  await page.route('**/api/me/settings', route => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'not_saved' }) }), { times: 1 });
  await openSettings(page, 'language');
  await settingsView(page).getByTestId(`language-${other}`).click();
  // Said in the language just chosen, which the page speaks all the same.
  const { translate } = await import('../../client/src/i18n/index.ts');
  await expectToast(page, translate(other, 'toast.saveFailed'));
  await expect(page.locator('html')).toHaveAttribute('lang', other);
  expect(expected(problems, /POST \/api\/me\/settings answered 500/)).toBe(1);
});

test('without a connection, a wave and a saved look are not said to be done', async ({ page, who, join, tr }) => {
  const socket = await holdSocket(page);
  await signIn(page, who('Ada'));
  const bo = await join('Bo');
  await (await lookUp(page, bo.name)).click();
  const wave = memberCard(page).getByRole('button', { name: tr('card.wave'), exact: true });
  // Connected: the wave goes out and is said.
  await wave.click();
  await expectToast(page, tr('toast.waved', { name: bo.name }));

  // What was said so far, to read again: "you waved" is in it once.
  const saidWaved = async () => { const log = await openMessages(page); const n = await log.getByText(tr('toast.waved', { name: bo.name }), { exact: true }).count(); await page.keyboard.press('Escape'); return n; };
  expect(await saidWaved()).toBe(1);

  await socket.drop();
  await expect(page.getByTestId('banner')).toBeVisible();
  await wave.click();
  await expectToast(page, tr('toast.notSent'));
  // Not said a second time: nothing went out.
  expect(await saidWaved()).toBe(1);
  await memberCard(page).getByRole('button', { name: tr('common.close'), exact: true }).click();

  // The look of the figure: saving without a connection says so, and the dialog stays open with what was chosen.
  const outfit = await openOutfit(page);
  // Something is changed first: there is nothing to save otherwise.
  const free = await outfit.locator('[data-part="hat"]').getByRole('button').and(outfit.locator('[aria-pressed="false"]')).first().getAttribute('data-option');
  const hat = outfit.locator(`[data-part="hat"] [data-option="${free}"]`);
  await hat.click();
  await outfit.getByTestId('outfit-save').click();
  await expect(outfit.getByTestId('outfit-save')).toBeEnabled();
  await expectToast(page, tr('toast.notSent'));
  await expect(hat).toHaveAttribute('aria-pressed', 'true');

  // Connected again, it saves and says so.
  socket.allow();
  await expect(page.getByTestId('banner')).toHaveCount(0, { timeout: 30_000 });
  await outfit.getByTestId('outfit-save').click();
  await expectToast(page, tr('outfit.saved'));
  await expect(outfit.getByTestId('outfit-save')).toBeDisabled();
});

test('a browser that cannot draw the map says so, and the office works as the list of rooms and people', async ({ page, who, tr, problems }) => {
  // No WebGL and no WebGPU, as in a browser that has them switched off. The drawing library then
  // draws with the plain canvas, which it loads as a part of its own: that part does not arrive either.
  await page.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
      return /webgl|webgpu/i.test(kind) ? null : (real as (...a: unknown[]) => unknown).call(this, kind, ...rest);
    } as typeof real;
    Object.defineProperty(navigator, 'gpu', { configurable: true, get: () => undefined });
  });
  await page.route(/\/assets\/CanvasRenderer-[^/]+\.js$/, route => route.abort());
  // Signed in by hand: `signIn` waits for the map, which is what does not come here.
  await page.goto('/');
  await signInField(page).fill(who('Ada'));
  await page.getByTestId('signin-enter').click();
  // (What a first visit shows without a map is the test marked fixme below.)
  const failed = page.getByTestId('map-failed');
  await expect(failed).toBeVisible();
  await expect(failed).toHaveAttribute('role', 'alert');
  await expect(failed).toContainText(tr('map.failed.title'));
  await expect(failed).toContainText(tr('map.failed.text'));
  await expect(floorCanvas(page)).toHaveCount(0);
  // The button leads to the list of rooms and people, which is the office without the map.
  await failed.getByTestId('map-failed-list').click();
  await expect(roomsPane(page)).toBeVisible();
  await expect(roomsPane(page).getByRole('heading', { level: 2 })).toBeFocused();
  // The rest of the page is there: the status, the bars.
  await expect(tool(page, 'busy')).toBeVisible();
  await expect(zoomControl(page)).toHaveCount(0);

  // Walking works without the map: "Go there" arrives, and the room says so.
  const boardroom = roomsPane(page).getByTestId('place-room').filter({ hasText: ROOM.board });
  await boardroom.getByTestId('place-go').click();
  await expect(boardroom).toContainText(tr('places.room.here'), { timeout: 30_000 });
  await expect(conversationCard(page).getByRole('heading', { name: ROOM.board })).toBeVisible();
  await expect(page.getByTestId('announcer')).toContainText(tr('announce.room', { room: ROOM.board }));
  // What the drawing library wrote about it is not an error of the page.
  expect(expected(problems, /CanvasRenderer-[^/]+\.js failed/)).toBeGreaterThan(0);
  expected(problems, /console error: /);
});

test('the seconds of a wait count down on the card and are said once', async ({ page, who, tr, problems }) => {
  await signIn(page, who('Ada'));
  await page.goto('/?to=room:41');
  await expect(conversationCard(page).getByRole('heading', { name: ROOM.library })).toBeVisible({ timeout: 30_000 });
  await page.route('**/api/teams/meeting', route => route.fulfill({ status: 429, contentType: 'application/json', headers: { 'retry-after': '30' }, body: JSON.stringify({ code: 'rate_limited', retryAfter: 30 }) }), { times: 1 });
  const tab = page.context().waitForEvent('page');
  await talkAction(page).click();
  const shown = conversationCard(page).getByTestId('talk-wait'), said = conversationCard(page).getByTestId('talk-wait-said');
  await expect(said).toHaveText(tr('talk.notice.wait', { count: 30 }));
  await expect(said).toHaveAttribute('role', 'alert');
  // The line that counts is not one that is read out when it changes.
  expect(await shown.evaluate(el => !!el.closest('[role="alert"], [role="status"], [aria-live]'))).toBe(false);
  // The alert was put on the page once and is the same element with the same words while the seconds run down next to it.
  await said.evaluate(el => { (window as unknown as { saidChanges: number }).saidChanges = 0; new MutationObserver(() => { (window as unknown as { saidChanges: number }).saidChanges++; }).observe(el, { childList: true, characterData: true, subtree: true }); });
  await expect(shown).toHaveText(tr('talk.line.wait', { count: 27 }), { timeout: 8000 });
  await expect(said).toHaveText(tr('talk.notice.wait', { count: 30 }));
  expect(await page.evaluate(() => (window as unknown as { saidChanges: number }).saidChanges), 'changes to what is read out').toBe(0);
  await expect(talkAction(page)).toBeDisabled();
  await (await tab).close().catch(() => {});
  expect(expected(problems, /POST \/api\/teams\/meeting answered 429/)).toBe(1);
});

test('a booking refused for a person without an address names that person', async ({ page, who, join, tr, problems }) => {
  await morning(page);
  await fakeTeams(page, { bookable: [5] });
  await signIn(page, who('Ada'));
  const bo = await join('Bo');
  const boId: string = await bo.page.evaluate(async () => (await (await fetch('/api/me')).json()).memberId);
  // The office answers as it does when it knows no address of an invited member: with the code and who it is.
  await page.route(/\/api\/rooms\/5\/bookings$/, route => (route.request().method() === 'POST' ? route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ code: 'no_address', memberId: boId }) }) : route.fallback()));
  const d = await openBooking(page, 5);
  await d.getByTestId('book-subject').fill('Planning');
  await d.getByTestId('book-invite').fill(bo.name);
  await d.getByTestId('book-match').first().click();
  await d.getByTestId('book-submit').click();
  const error = d.locator('[data-testid="book-error"][data-problem="no_address"]');
  await expect(error).toHaveText(tr('book.error.no_address.named', { name: bo.name }));
  await expect(error).toContainText(bo.name);
  expect(expected(problems, /POST \/api\/rooms\/5\/bookings answered 400/)).toBe(1);
});

test('without a map a first visit shows no hint about the map, and nothing of it stays behind', async ({ page, who, problems }) => {
  await page.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
      return /webgl|webgpu/i.test(kind) ? null : (real as (...a: unknown[]) => unknown).call(this, kind, ...rest);
    } as typeof real;
    Object.defineProperty(navigator, 'gpu', { configurable: true, get: () => undefined });
  });
  await page.route(/\/assets\/CanvasRenderer-[^/]+\.js$/, route => route.abort());
  await page.goto('/');
  await signInField(page).fill(who('Ada'));
  await page.getByTestId('signin-enter').click();
  await expect(page.getByTestId('map-failed')).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(page.getByTestId('hint')).toHaveCount(0);
  // What the drawing library wrote about it is not an error of the page.
  expected(problems, /CanvasRenderer-[^/]+\.js failed/);
  expected(problems, /console error: /);
});
