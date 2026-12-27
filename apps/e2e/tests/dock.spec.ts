import { placeTool, closeManage, conversationCard, expect, manage, openMessages, OWNER, expectNoSidewaysScroll, expectOwnerTools, floorCanvas, leaveConversation, lodOf, lookUp, map, memberCard, signIn, signInOwner, talkAction, test, toast, tool, walkOver, zoomButton, zoomControl, zoomOf } from './office.ts';
import { controlsAtRest, deck, dock, dockControls, filledButtons, ich, more, missing, needs, openIch, openMore } from './redesign.ts';

/**
 * RELEASE A · the dock, the deck above it, the two menus, the messages and the zoom control
 * . Skipped until P3 is merged.
 */
test.skip(...needs('dock'));

test('at rest the dock holds at most four controls (three without a seat or a desk to act on), in a conversation six', async ({ page, who, join, tr }) => {
  const ada = who('Ada');
  await signIn(page, ada);
  await expect(dock(page)).toBeVisible();
  // The person, "do not disturb" and "more". The fourth is one thing about a seat or a desk, and whoever stands
  // in the open without a desk has none ("No desk and nothing to take: the slot is absent").
  // (In these tests everyone new arrives clear of chairs, desks and people: ARRIVE_IN_ORDER, apps/server/src/arrival.ts.)
  await expect(deck(page)).toHaveCount(0);
  await expect.poll(() => dockControls(page), { message: 'controls in the dock at rest' }).toBe(3);
  // What the dock says of itself is what a person can press.
  await expect(dock(page).getByRole('button')).toHaveCount(3);
  for (const id of ['dock-ich', 'tool-busy', 'dock-more']) await expect(dock(page).getByTestId(id), id).toBeVisible();
  await expect(deck(page)).toHaveCount(0);

  const bo = await join('Bo');
  await walkOver(bo.page, ada, tr);
  await expect(deck(page)).toBeVisible();
  await expect.poll(() => dockControls(page), { message: 'controls in the dock in a conversation' }).toBe(6);
  await expect(dock(page).getByRole('button')).toHaveCount(6);
  await expect(tool(page, 'leave')).toBeVisible();

  await leaveConversation(page);
  await expect(deck(page)).toHaveCount(0);
  await expect.poll(() => dockControls(page)).toBe(3);
});

test('with a desk of one\'s own the fourth control of the dock is the way to it', async ({ page }) => {
  await signInOwner(page);
  const body = await manage(page, 'desks');
  await page.getByTestId('desk-member').selectOption({ label: OWNER });
  const free = body.locator('[data-testid="manage-desk"][data-owner=""]').first();
  const id = await free.getAttribute('data-desk');
  await free.getByTestId('desk-assign').click();
  const mine = body.locator(`[data-desk="${id}"]`);
  await expect(mine).toContainText(OWNER);
  await closeManage(page);
  try {
    await expect.poll(() => dockControls(page), { message: 'controls in the dock at rest, with a desk' }).toBe(4);
    // The fourth is the way to the desk, unless the figure happens to stand at a chair: then it is "sit", and the desk is one step further, under "more".
    if (await dock(page).getByTestId('tool-sit').count() === 0) await expect(dock(page).getByTestId('tool-desk')).toBeVisible();
    else { await expect(await placeTool(page, 'desk')).toBeVisible(); await page.keyboard.press('Escape'); }
    await expect(dock(page).getByRole('button')).toHaveCount(4);
  } finally {
    // The owner is one account for all tests: the desk is given back.
    await manage(page, 'desks');
    await mine.getByTestId('desk-unassign').click();
    await expect(mine).toHaveAttribute('data-owner', '');
    await closeManage(page);
  }
});

test('at 1280 by 800 the map area holds at most eleven controls at rest', async ({ page, who }) => {
  test.skip(...missing('dock', 'pane'));
  await signIn(page, who('Ada'));
  const n = await controlsAtRest(page);
  expect(n.total, `controls at rest: ${JSON.stringify(n)}`).toBeLessThanOrEqual(11);
  expect(n.dock).toBeLessThanOrEqual(4);
  expect(n.search).toBe(1);
  expect(n.zoom).toBe(3);
});

test('there is exactly one filled button, at rest and in every state of the deck', async ({ page, who, join, tr }) => {
  test.slow();
  const ada = who('Ada');
  await signIn(page, ada);
  // At rest nothing asks to be pressed first.
  expect((await filledButtons(page)).length, 'filled buttons at rest').toBeLessThanOrEqual(1);

  const bo = await join('Bo');
  await walkOver(bo.page, ada, tr);
  await expect(talkAction(page)).toBeVisible();
  // In a conversation the one filled button is what the deck offers.
  await expect.poll(() => filledButtons(page), { message: 'filled buttons in a conversation' }).toEqual(['talk-action']);
  const state = await conversationCard(page).getAttribute('data-state');
  // Locked: still one.
  await tool(page, 'lock').click();
  await expect(tool(page, 'lock')).toHaveAttribute('aria-pressed', 'true');
  expect((await filledButtons(page)).length, `filled buttons with the conversation locked (deck was "${state}")`).toBe(1);
  await tool(page, 'lock').click();
  // With a menu open the count does not grow.
  await openIch(page);
  expect((await filledButtons(page)).length, 'filled buttons with the Ich menu open').toBe(1);
  await page.keyboard.press('Escape');
  await openMore(page);
  expect((await filledButtons(page)).length, 'filled buttons with the "more" menu open').toBe(1);
  await page.keyboard.press('Escape');
});

test('the Ich menu leads to everything about oneself, and to the owner tools only for an owner', async ({ page, who }) => {
  await signIn(page, who('Ada'));
  await expect(ich(page)).toHaveAttribute('aria-haspopup', /menu|true/);
  await expect(ich(page)).toHaveAttribute('aria-expanded', 'false');
  const menu = await openIch(page);
  await expect(ich(page)).toHaveAttribute('aria-expanded', 'true');
  for (const id of ['open-settings', 'open-shortcuts', 'open-invite']) await expect(menu.getByTestId(id), id).toBeVisible();
  await expect(menu.getByTestId('open-manage')).toHaveCount(0);
  // Escape closes it and the focus is back on the button that opened it.
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(ich(page)).toBeFocused();
  await expectOwnerTools(page, false);
});

test('an owner finds "Manage the office" in the Ich menu', async ({ page }) => {
  await signInOwner(page);
  await expect((await openIch(page)).getByTestId('open-manage')).toBeVisible();
});

test('a click on the dock or on the zoom control gives the focus back to the map', async ({ page, who }) => {
  await signIn(page, who('Ada'));
  await tool(page, 'busy').click();
  await expect(tool(page, 'busy')).toHaveAttribute('aria-pressed', 'true');
  await expect(map(page)).toBeFocused();
  await tool(page, 'busy').click();
  await zoomButton(page, 'in').click();
  await expect(map(page)).toBeFocused();
});

test('Enter presses the button of the deck once it has been there for a moment', async ({ page, who, join, tr }) => {
  const ada = who('Ada');
  await signIn(page, ada);
  const bo = await join('Bo');
  await walkOver(bo.page, ada, tr);
  await map(page).focus();
  await talkAction(page).waitFor();
  const before = await conversationCard(page).getAttribute('data-state');
  // Later it is the button's key: the same as a click on it.
  await page.waitForTimeout(700);
  const action = await talkAction(page).getAttribute('data-action');
  const opened = action === 'talk' || action === 'start' || action === 'join' ? page.context().waitForEvent('page', { timeout: 5000 }).catch(() => null) : null;
  await page.keyboard.press('Enter');
  if (opened) await (await opened)?.close();
  await expect.poll(async () => `${await conversationCard(page).getAttribute('data-state')}/${await talkAction(page).getAttribute('data-action')}`, { message: 'the deck moved on after Enter' }).not.toBe(`${before}/${action}`);
});

test('Enter does not press the button of the deck in the half second after it appeared', async ({ page, who, join, tr }) => {
  const ada = who('Ada');
  await signIn(page, ada);
  const bo = await join('Bo');
  // Everyone new arrives somewhere in the lobby, by chance, and now and then the two stand together at once: then the
  // button has been there for seconds and Enter rightly presses it. So first the two are apart.
  await page.waitForTimeout(800);
  await map(page).focus();
  for (const key of ['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight']) {
    if (await conversationCard(page).count() === 0) break;
    await page.keyboard.down(key);
    await page.waitForTimeout(1200);
    await page.keyboard.up(key);
    await page.waitForTimeout(600);
  }
  await expect(conversationCard(page), 'the two stand apart before one walks over').toHaveCount(0);
  // The button has only just come: an Enter meant for something else must not press it.
  // The key is sent from inside the page a tenth of a second after the button is there, so that the load of the
  // machine running the tests does not decide whether it falls into the half second.
  await page.evaluate(() => {
    // (Already there when the watching starts: then it did not just appear, and the test says so instead of sending the key.)
    if (document.querySelector('[data-testid="conversation"] [data-testid="talk-action"]')) { (window as unknown as { tooLate?: boolean }).tooLate = true; return; }
    const send = (): boolean => {
      if (!document.querySelector('[data-testid="conversation"] [data-testid="talk-action"]')) return false;
      setTimeout(() => {
        document.querySelector('[data-testid="map"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
        (window as unknown as { sentEnter?: boolean }).sentEnter = true;
      }, 100);
      return true;
    };
    if (!send()) { const seen = new MutationObserver(() => { if (send()) seen.disconnect(); }); seen.observe(document.body, { childList: true, subtree: true }); }
  });
  expect(await page.evaluate(() => (window as unknown as { tooLate?: boolean }).tooLate === true), 'the button was there before the test began to watch for it').toBe(false);
  await walkOver(bo.page, ada, tr);
  await talkAction(page).waitFor();
  await page.waitForFunction(() => (window as unknown as { sentEnter?: boolean }).sentEnter === true);
  const before = await conversationCard(page).getAttribute('data-state');
  expect(before).toBe('start');
  expect(await talkAction(page).getAttribute('data-action'), 'the button is still the one that starts').toBe('talk');
  await expect(conversationCard(page).getByRole('alert')).toHaveCount(0);
  expect(page.context().pages().length, 'no call window was opened by the guarded Enter').toBe(1);
});

test('one message at a time; the rest is counted and comes after', async ({ page, who, join, tr }) => {
  const ada = who('Ada');
  await signIn(page, ada);
  const bo = await join('Bo'), cy = await join('Cy');
  for (const other of [bo, cy]) {
    await (await lookUp(other.page, ada)).click();
    await memberCard(other.page).getByRole('button', { name: tr('card.wave'), exact: true }).click();
  }
  await expect(page.getByTestId('toast')).toHaveCount(1);
  await expect(page.getByTestId('toast-more')).toContainText('1');
  // The newest is the one in front.
  await expect(page.getByTestId('toast')).toHaveText(tr('toast.wave', { name: cy.name }));
  // Escape, with the focus on it, puts it away and brings the one that waited; the focus goes to the map.
  await page.getByTestId('toast-more').focus();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('toast')).toHaveCount(1);
  await expect(page.getByTestId('toast')).toHaveText(tr('toast.wave', { name: bo.name }));
  await expect(page.getByTestId('toast-more')).toHaveCount(0);
  await expect(map(page)).toBeFocused();
  // Both are kept in the list of recent messages.
  const log = (await openMessages(page)).getByTestId('messages-log');
  await expect(log).toContainText(tr('toast.wave', { name: cy.name }));
  await expect(log).toContainText(tr('toast.wave', { name: bo.name }));
});

test('the zoom control: the third button shows the whole office and brings one back', async ({ page, who }) => {
  test.skip(...missing('dock', 'stage'));
  await signIn(page, who('Ada'));
  const fit = zoomButton(page, 'fit');
  await expect(fit).toHaveAttribute('aria-pressed', 'false');
  const zoomBefore = await zoomOf(page);
  expect(await lodOf(page)).not.toBe('overview');
  await fit.click();
  await expect(fit).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => lodOf(page)).toBe('overview');
  await fit.click();
  await expect(fit).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => zoomOf(page)).toBe(zoomBefore);
  // Zoom steps are whole pixels per tile: 24 in the overview, 64 near.
  await zoomButton(page, 'out').click();
  expect(['overview', 'near', 'close']).toContain(await lodOf(page));
});

for (const width of [380, 320]) {
  test(`at ${width} pixels the dock fits, the zoom control is not there and "more" holds the whole office`, async ({ page, who }) => {
    await page.setViewportSize({ width, height: 720 });
    await signIn(page, who('Ada'));
    await expect(dock(page)).toBeVisible();
    await expect(zoomControl(page)).toBeHidden();
    await expectNoSidewaysScroll(page);
    const box = (await dock(page).boundingBox())!;
    expect(box.x, 'the dock starts inside the window').toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, 'the dock ends inside the window').toBeLessThanOrEqual(width);
    // Every control is big enough for a finger.
    for (const b of await dock(page).getByRole('button').all()) { const r = (await b.boundingBox())!; expect(Math.min(r.width, r.height), `size of ${await b.getAttribute('data-testid')}`).toBeGreaterThanOrEqual(44); }
    await expect((await openMore(page)).getByRole('menuitem').first()).toBeVisible();
    await expect(more(page)).toHaveAttribute('aria-expanded', 'true');
  });
}

// Replaces what dialogs.spec.ts said of the old toolbar ("H raises the hand, which the button shows", at rest):
// the hand belongs to a conversation, and so does its key.
test('the key H raises the hand in a conversation, and does nothing at rest', async ({ page, who, join, tr }) => {
  const ada = who('Ada');
  await signIn(page, ada);
  // At rest there is no hand to raise: no button, and the key changes nothing.
  await expect(tool(page, 'hand')).toHaveCount(0);
  await map(page).focus();
  await page.keyboard.press('h');
  await expect(tool(page, 'hand')).toHaveCount(0);
  expect(await dockControls(page)).toBe(3);

  const bo = await join('Bo');
  await walkOver(bo.page, ada, tr);
  await expect(tool(page, 'hand')).toHaveAttribute('aria-pressed', 'false');
  await map(page).focus();
  await page.keyboard.press('h');
  await expect(tool(page, 'hand')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('h');
  await expect(tool(page, 'hand')).toHaveAttribute('aria-pressed', 'false');
});
