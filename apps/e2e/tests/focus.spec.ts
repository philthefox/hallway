import type { Page } from '@playwright/test';
import { afterClick, closePane, fullView, openSettings, escapeToMap, conversationCard, dialog, expect, expectOwnerTools, expectToast, lookUp, manage, manageMember, map, memberCard, openPeople, paneToggle, peoplePane, peopleScroller, searchField, settingsOpener, showAbsent, signIn, signInOwner, test, tool, walkOver, zoomButton, zoomOf, petAway } from './office.ts';

// Clicks here mean the floor: the office pet stays at home (office.ts, `petAway`).
test.beforeEach(async ({ baseURL }) => { await petAway(baseURL!); });

/**
 * Where the focus is decides what a key does: the keys of the map act on the map and nowhere else.
 * And a question before something serious lies on top of what asked, which keeps its place and
 * gets the focus back.
 */

/** A window under 1024 px: the pane is not docked there, it opens when asked for and closes again. */
const NARROW = { width: 1000, height: 800 };
const pressed = (page: Page, id: string) => tool(page, id).getAttribute('aria-pressed');

test('the keys of the map act with the focus on the map, and never from a list, a bar or a card', async ({ page, who, join, tr }) => {
  const ada = who('Ada');
  await signIn(page, ada);
  const bo = await join('Bo');

  // The map can take the focus, has a name for a screen reader, and shows a ring when the keyboard put the focus there.
  await expect(page.getByRole('application', { name: tr('app.map'), exact: true })).toHaveCount(1);
  await expect(map(page)).toHaveAttribute('tabindex', '0');
  await expect(page.locator('#map-keys')).toHaveText(tr('app.map.keys'));
  await (await lookUp(page, bo.name)).focus();
  // Escape in the list of the docked pane leads to the map; the pane stays where it is, at its view.
  await page.keyboard.press('Escape');
  await expect(map(page)).toBeFocused();
  await expect(page.getByTestId('pane')).toHaveAttribute('data-docked', '');
  await expect(page.getByTestId('pane')).toHaveAttribute('data-view', 'people');
  expect(await map(page).evaluate(el => { const s = getComputedStyle(el); return el.matches(':focus-visible') && s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2; }), 'a visible focus ring on the map').toBe(true);

  // On the map a letter is a command.
  expect(await pressed(page, 'busy')).toBe('false');
  await page.keyboard.press('b');
  await expect(tool(page, 'busy')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('b');
  await expect(tool(page, 'busy')).toHaveAttribute('aria-pressed', 'false');

  // On a line of the people list it is not: do not disturb stays off, nothing zooms, no dialog opens.
  const row = await lookUp(page, bo.name);
  await row.focus();
  const zoom = await zoomOf(page);
  for (const key of ['b', 'h', 'x', 'z', '+', '0', '?']) await page.keyboard.press(key);
  await page.keyboard.press('h');
  await expect(row).toBeFocused();
  await expect(tool(page, 'busy')).toHaveAttribute('aria-pressed', 'false');
  await expect(dialog(page)).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(await zoomOf(page)).toBe(zoom);
  // The same from a button of the dock, and from the button that shows and hides the people list.
  for (const button of [settingsOpener(page), paneToggle(page, 'people')]) {
    await button.focus();
    await page.keyboard.press('b');
    await expect(button).toBeFocused();
  }
  await expect(tool(page, 'busy')).toHaveAttribute('aria-pressed', 'false');

  // Standing with someone: arrow keys pressed in the list walk nobody away.
  await searchField(page).fill('');
  await walkOver(page, bo.name, tr);
  const together = conversationCard(page).getByRole('button', { name: bo.name });
  await (await lookUp(page, bo.name)).focus();
  for (const key of ['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown']) { await page.keyboard.down(key); await page.waitForTimeout(700); await page.keyboard.up(key); }
  await expect(together).toBeVisible();
  // Escape leads from the list back to the map, and does not step out of the conversation on the way.
  await escapeToMap(page);
  await expect(together).toBeVisible();
  // There the arrow keys walk.
  const apart = async () => (await together.count()) === 0;
  for (const key of ['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown']) {
    await page.keyboard.down(key); await page.waitForTimeout(1500); await page.keyboard.up(key);
    await page.waitForTimeout(400);
    if (await apart()) break;
  }
  expect(await apart(), 'walked away with the arrow keys once the map had the focus').toBe(true);
});

test('a click with the mouse on a button of the bar gives the map its keys back, a press with the keyboard leaves the focus where it is', async ({ page, who, join, tr }) => {
  const ada = who('Ada');
  await signIn(page, ada);
  const bo = await join('Bo');
  const together = conversationCard(page).getByRole('button', { name: bo.name });

  // With the keyboard: Tab to the button, Enter. The focus stays on it, for the next key of someone who uses no mouse.
  await tool(page, 'busy').focus();
  await page.keyboard.press('Enter');
  await expect(tool(page, 'busy')).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(150);
  await expect(tool(page, 'busy')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(tool(page, 'busy')).toHaveAttribute('aria-pressed', 'false');
  await expect(tool(page, 'busy')).toBeFocused();

  // A button of the cluster at the top of the docked pane opens nothing: after a click the focus is on the map, where the keys walk.
  await paneToggle(page, 'rooms').click();
  await expect(page.getByTestId('pane')).toHaveAttribute('data-view', 'rooms');
  await expect(map(page)).toBeFocused();
  await paneToggle(page, 'people').click();
  await expect(map(page)).toBeFocused();
  // A button that opens something keeps the focus for what it opened, also after a click: the menu of the Ich button.
  await settingsOpener(page).click();
  await expect(page.getByTestId('ich-menu')).toBeVisible();
  await page.waitForTimeout(150);
  await expect(map(page)).not.toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('ich-menu')).toHaveCount(0);

  // With the mouse: the click acts, and the focus is on the map afterwards.
  await tool(page, 'busy').click();
  await expect(tool(page, 'busy')).toHaveAttribute('aria-pressed', 'true');
  await expect(map(page)).toBeFocused();
  await tool(page, 'busy').click();
  await expect(tool(page, 'busy')).toHaveAttribute('aria-pressed', 'false');
  await expect(map(page)).toBeFocused();
  await zoomButton(page, 'in').click();
  await expect(map(page)).toBeFocused();
  // So the arrow keys walk, without a click on the map in between: the other person comes over, and the keys lead away.
  await walkOver(bo.page, ada, tr);
  await expect(together).toBeVisible();
  await expect(map(page)).toBeFocused();
  const apart = async () => (await together.count()) === 0;
  for (const key of ['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown']) {
    await page.keyboard.down(key); await page.waitForTimeout(1500); await page.keyboard.up(key);
    await page.waitForTimeout(400);
    if (await apart()) break;
  }
  expect(await apart(), 'walked away with the arrow keys after a click on a button of the bar').toBe(true);
});

test('arrow keys scroll a list that has the focus', async ({ page, who, playwright, baseURL }) => {
  // Enough people for the list to scroll: they never open the office, so they are listed as out.
  const stem = who('Row');
  await Promise.all(Array.from({ length: 30 }, async (_, k) => {
    const request = await playwright.request.newContext({ baseURL });
    expect((await request.post('/api/auth/dev', { data: { name: `${stem} ${String(k).padStart(2, '0')}` } })).status()).toBe(200);
    await request.dispose();
  }));
  await signIn(page, who('Ada'));
  await openPeople(page);
  await showAbsent(page);
  const scroller = peopleScroller(page);
  await expect.poll(() => scroller.evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(200);
  // Once the list has all its lines (the people who are out arrive in parts): a line drawn anew while the focus is on it takes the focus with it.
  const total = () => peoplePane(page).getByTestId('roster-lines').getAttribute('data-total');
  let before = '';
  await expect.poll(async () => { const now = await total(); const same = now === before; before = now ?? ''; return same; }, { message: 'the list has come to rest', intervals: [500] }).toBe(true);
  const first = peoplePane(page).locator('button[data-testid="person-row"]').first();
  await first.focus();
  await expect(first).toBeFocused();
  expect(await scroller.evaluate(el => el.scrollTop)).toBe(0);
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowDown');
  await expect.poll(() => scroller.evaluate(el => el.scrollTop), { message: 'the list scrolled down with the arrow key' }).toBeGreaterThan(0);
});

test('the map has the focus when the page opens, the search and the ways to the list and to the map are the stops before it, and the shortcuts say where the keys act', async ({ page, who, tr }) => {
  await signIn(page, who('Ada'));
  // Signed in already: the page opens anew, with the focus on the map. Before it: the search, and before that the ways to the list and to the map.
  await page.reload();
  await expect(tool(page, 'busy')).toBeVisible();
  await expect(map(page)).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByTestId('search')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByTestId('skip-map')).toBeFocused();
  await expect(page.getByTestId('skip-map')).toBeVisible();
  await expect(page.getByTestId('skip-map')).toHaveText(tr('app.skipToMap'));
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByTestId('skip')).toBeFocused();
  await expect(page.getByTestId('skip')).toHaveText(tr('app.skipToList'));
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('skip-map')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(map(page)).toBeFocused();

  // From the map the question mark opens the shortcuts, which say it.
  // (Asked again if the first press came before the page listened: it had only just been loaded.)
  await expect(async () => {
    if (!await dialog(page).getByTestId('keys-focus').isVisible()) await page.keyboard.press('?');
    await expect(dialog(page).getByTestId('keys-focus')).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 10_000 });
  await expect(dialog(page).getByTestId('keys-focus')).toHaveText(tr('keys.focus'));
  await expect(dialog(page).getByText(tr('keys.toMap'), { exact: true })).toHaveCount(1);
  await page.keyboard.press('Escape');
  // Opened from the map, the dialog gives the focus back to the map.
  await expect(map(page)).toBeFocused();
});

test('a question on top of the list of members keeps the list where it was, and cancelling gives the focus back to the line that asked', async ({ page, join, tr }) => {
  await signInOwner(page);
  const bo = await join('Bo');
  const body = await manage(page, 'members');
  const list = body.getByTestId('manage-members');
  const totalOf = async () => Number(await list.getAttribute('data-total'));
  // Every line says where it stands in the whole list, for a screen reader: only the lines in view
  // are on the page, so the length said is the one of the list, not the number of lines drawn.
  await expect(body.getByTestId('manage-member').first()).toBeVisible();
  const all = await totalOf();
  expect(all).toBeGreaterThan(1);
  await expect(body.getByTestId('manage-member').first()).toHaveAttribute('aria-setsize', String(all));
  await expect(body.getByTestId('manage-member').first()).toHaveAttribute('aria-posinset', '1');
  // Found by searching, as a person would (a long list has not drawn a line further down): the length is then the one of what was found.
  const line = await manageMember(page, bo.name);
  await expect(page.getByTestId('manage-count')).toHaveText(tr('manage.members.count', { count: 1 }));
  const total = await totalOf();
  expect(total).toBe(1);
  await expect(line).toHaveAttribute('aria-setsize', String(total));
  await expect(line).toHaveAttribute('aria-posinset', '1');
  await expect(body.getByTestId('manage-member')).toHaveCount(total);

  const remove = line.getByTestId('member-remove');
  await remove.scrollIntoViewIfNeeded();
  const scrolled = await body.evaluate(el => el.scrollTop);
  // The three questions of a line: removing, blocking, and changing what the person may do.
  for (const [button, title] of [[remove, tr('manage.remove.title', { name: bo.name })], [line.getByTestId('member-block'), tr('manage.block.title', { name: bo.name })], [line.getByTestId('member-role-change'), tr('card.role.owner.title', { name: bo.name })]] as const) {
    await button.focus();
    await page.keyboard.press('Enter');
    // The question is a dialog of its own on top: the list is still there underneath, out of reach.
    const question = page.getByRole('dialog').filter({ has: page.getByTestId('confirm-no') });
    await expect(question.getByRole('heading')).toHaveText(title);
    await expect(question).toBeFocused();
    await expect(line).toBeAttached();
    expect(await body.evaluate(el => !!el.closest('[inert]')), 'the dialog underneath is out of reach while the question is open').toBe(true);
    // Tab stays inside the question.
    for (let i = 0; i < 4; i++) { await page.keyboard.press('Tab'); expect(await question.evaluate(el => el.contains(document.activeElement))).toBe(true); }
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('confirm-no')).toHaveCount(0);
    await expect(button).toBeFocused();
    expect(await body.evaluate(el => el.scrollTop)).toBe(scrolled);
    expect(await body.evaluate(el => !!el.closest('[inert]'))).toBe(false);
  }
  // "Cancel" does the same as Escape.
  await remove.click();
  await page.getByTestId('confirm-no').click();
  await expect(remove).toBeFocused();
  // Nothing happened to the person.
  await expect(bo.page.getByTestId('ended')).toHaveCount(0);
  await expect(line).toHaveAttribute('data-blocked', 'false');
  await expect(line).toHaveAttribute('data-role', 'member');
});

test('the card of a person asks before it changes what they may do or removes them, inside the page', async ({ page, join, tr }) => {
  // A question of the browser itself (`confirm`) is not shown inside Teams: none may be needed.
  page.on('dialog', d => { void d.dismiss(); throw new Error(`the browser was asked: ${d.message()}`); });
  await signInOwner(page);
  const bo = await join('Bo');
  await (await lookUp(page, bo.name)).click();
  const card = memberCard(page);
  // What changes a person's rights or removes them is behind "more" on the Profil.
  const more = card.getByTestId('card-more');
  const entry = async (id: 'card-role' | 'card-remove') => { const item = page.getByTestId(id); if (!await item.isVisible()) await more.click(); await expect(item).toBeVisible(); return item; };
  const question = page.getByRole('dialog').filter({ has: page.getByTestId('confirm-no') });

  // One click changes nothing: it asks, with what follows said in full.
  await expect(await entry('card-role')).toHaveText(tr('card.makeOwner'));
  await (await entry('card-role')).click();
  await expect(question.getByRole('heading')).toHaveText(tr('card.role.owner.title', { name: bo.name }));
  await expect(question).toContainText(tr('card.role.owner.text', { name: bo.name }));
  await page.getByTestId('confirm-no').click();
  await expect(question).toHaveCount(0);
  // The entry that asked is gone with its menu: the card is still there, and the focus is on the map ("its opener or the map").
  await expect(card).toBeVisible();
  await expect(map(page)).toBeFocused();
  await expect(await entry('card-role')).toHaveText(tr('card.makeOwner'));
  await expectOwnerTools(bo.page, false);

  // Confirmed: done over HTTP, and said.
  await (await entry('card-role')).click();
  const answered = page.waitForResponse(r => /\/api\/admin\/members\/[^/]+\/role$/.test(new URL(r.url()).pathname) && r.request().method() === 'POST');
  await page.getByTestId('confirm-yes').click();
  expect((await answered).status()).toBe(200);
  await expectToast(page, tr('manage.done.role.owner', { name: bo.name }));
  await expect(await entry('card-role')).toHaveText(tr('card.makeMember'));
  await expectOwnerTools(bo.page, true);

  // A refusal of the office is said in its words, by its code.
  await page.route(/\/api\/admin\/members\/[^/]+\/role$/, route => route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ code: 'last_owner' }) }), { times: 1 });
  await (await entry('card-role')).click();
  await expect(question.getByRole('heading')).toHaveText(tr('card.role.member.title', { name: bo.name }));
  await page.getByTestId('confirm-yes').click();
  await expectToast(page, tr('manage.error.last_owner'));
  await expect(await entry('card-role')).toHaveText(tr('card.makeMember'));
  // And back to a member, for real.
  await (await entry('card-role')).click();
  await page.getByTestId('confirm-yes').click();
  await expectToast(page, tr('manage.done.role.member', { name: bo.name }));
  await expect(await entry('card-role')).toHaveText(tr('card.makeOwner'));

  // Removing: asked with everything it deletes, cancelled first, then done.
  await (await entry('card-remove')).click();
  await expect(question.getByRole('heading')).toHaveText(tr('manage.remove.title', { name: bo.name }));
  await expect(question).toContainText(tr('manage.remove.what.account'));
  await page.keyboard.press('Escape');
  await expect(question).toHaveCount(0);
  await expect(card).toBeVisible();
  await expect(map(page)).toBeFocused();
  await expect(bo.page.getByTestId('ended')).toHaveCount(0);
  await (await entry('card-remove')).click();
  await page.getByTestId('confirm-yes').click();
  await expectToast(page, tr('manage.done.removed', { name: bo.name }));
  await expect(card).toHaveCount(0);
  await expect(bo.page.getByTestId('ended')).toHaveAttribute('data-reason', 'kicked');
});

test('the people list is a list by the name of its heading, and every line says where it stands in it', async ({ page, who, join, tr }) => {
  await signIn(page, who('Ada'));
  await join('Bo');
  const present = (await openPeople(page)).getByRole('list', { name: tr('people.present'), exact: true });
  await expect(present.getByRole('listitem')).toHaveCount(2);
  const items = await present.getByRole('listitem').evaluateAll(els => els.map(el => [el.getAttribute('aria-posinset'), el.getAttribute('aria-setsize')]));
  expect(items).toEqual([['1', '2'], ['2', '2']]);
});

// ---- where the focus is after something closes, and what Escape puts away ----------------------------------------------

test('closed with the pointer the focus is on the map, closed with the keyboard it is back on what opened it, or on the map where that gave way: pane and palette', async ({ page, who }) => {
  // Under 1024 px, where the pane opens when asked for and closes again (the docked pane: docked.spec.ts).
  await page.setViewportSize(NARROW);
  await signIn(page, who('Ada'));
  const active = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.testid ?? document.activeElement?.tagName ?? '');
  const people = page.getByTestId('cluster-people');

  // The pane, with the pointer: opened by a click, closed by a click.
  await people.click();
  await afterClick(page);
  await expect(page.getByTestId('pane')).toBeVisible();
  await page.getByTestId('pane-close').click();
  await expect(page.getByTestId('pane')).toHaveCount(0);
  await expect(map(page)).toBeFocused();
  // The pane, with the keyboard: Enter on the button, Escape inside.
  await people.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('pane')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('pane')).toHaveCount(0);
  // Under 1024 px the cluster gave way to the open pane: what opened it was gone, so the focus is on the map ("its opener or the map").
  await expect(map(page)).toBeFocused();

  // The palette, with the pointer: a click on the button, a click beside it.
  const search = page.getByTestId('search');
  await search.click();
  await afterClick(page);
  await expect(page.getByTestId('palette')).toBeVisible();
  await page.mouse.click(640, 700);
  await expect(page.getByTestId('palette')).toHaveCount(0);
  await expect(map(page)).toBeFocused();
  // The palette, with the keyboard.
  await search.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('palette')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('palette')).toHaveCount(0);
  await expect(search).toBeFocused();
  expect(await active()).toBe('search');
});

test('Escape puts away what is on top, wherever the focus is: the palette, a dialog, the pane, then the conversation', async ({ page, who, join, tr }) => {
  // Under 1024 px, where the pane opens when asked for and closes again (the docked pane: docked.spec.ts).
  await page.setViewportSize(NARROW);
  const ada = who('Ada');
  await signIn(page, ada);
  const bo = await join('Bo');
  await walkOver(bo.page, ada, tr);
  const together = conversationCard(page).getByRole('button', { name: bo.name });
  await expect(together).toBeVisible();
  const blur = () => page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); return document.activeElement === document.body; });

  // The pane is open and the focus is on nothing (the page body): Escape closes the pane, and the conversation stays.
  await openPeople(page);
  expect(await blur(), 'the focus is on the page body').toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('pane')).toHaveCount(0);
  await expect(together).toBeVisible();

  // The pane open and the focus on the map: the first Escape closes the pane, the second leaves the conversation.
  await openPeople(page);
  await map(page).focus();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('pane')).toHaveCount(0);
  await expect(together).toBeVisible();

  // A dialog over an open pane, the focus on the body: the dialog goes first, the pane after it.
  await openPeople(page);
  await map(page).focus();
  await page.keyboard.press('?');
  await expect(page.getByTestId('keys-focus')).toBeVisible();
  await blur();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('keys-focus')).toHaveCount(0);
  await expect(page.getByTestId('pane')).toBeVisible();
  // The palette over the pane: the palette goes first.
  await page.getByTestId('search').click();
  await expect(page.getByTestId('palette')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('palette')).toHaveCount(0);
  await expect(page.getByTestId('pane')).toBeVisible();
  await blur();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('pane')).toHaveCount(0);
  await expect(together).toBeVisible();

  // Nothing is open any more: now Escape leaves the conversation.
  await map(page).focus();
  await page.keyboard.press('Escape');
  await expect(together).toHaveCount(0);
});

test('Escape in the settings: with a question on top it answers the question with "no", without one it closes the settings', async ({ page, who }) => {
  await signIn(page, who('Ada'));
  await openSettings(page, 'account');
  await page.getByTestId('delete-account').click();
  const asked = dialog(page);
  await expect(asked).toBeVisible();
  await page.keyboard.press('Escape');
  // The question is gone, the settings are still there, and the focus is back on the button that asked.
  await expect(asked).toHaveCount(0);
  await expect(fullView(page)).toBeVisible();
  await expect(page.getByTestId('delete-account')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(fullView(page)).toHaveCount(0);
});

test('opened with the pointer and closed with Escape from inside, the focus is back on what opened it, or on the map where that gave way: pane and palette', async ({ page, who }) => {
  // Under 1024 px, where the pane opens when asked for and closes again (the docked pane: docked.spec.ts).
  await page.setViewportSize(NARROW);
  await signIn(page, who('Ada'));
  const people = page.getByTestId('cluster-people');
  await people.click();
  await afterClick(page);
  await page.getByTestId('pane').getByRole('heading', { level: 2 }).focus();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('pane')).toHaveCount(0);
  // Under 1024 px the cluster gave way to the open pane: what opened it was gone, so the focus is on the map.
  await expect(map(page)).toBeFocused();

  const search = page.getByTestId('search');
  await search.click();
  await afterClick(page);
  await expect(page.getByTestId('palette')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('palette')).toHaveCount(0);
  await expect(search).toBeFocused();
});
