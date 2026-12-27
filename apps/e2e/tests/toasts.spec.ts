import type { Page } from '@playwright/test';
import { fakeTeams } from './teams.ts';
import { closeSettings, conversationCard, expect, lookUp, memberCard, openInvite, openSettings, signIn, signInField, signInOwner, talkAction, test, toast, toastAction, tool, walkOver } from './office.ts';
import { ROOM } from './rooms.ts';
import { missing, needs, palette } from './redesign.ts';

/**
 * RELEASE A · what a message offers to do, and that it is done: waving back, unlocking for someone
 * who knocks, letting a guest in from the message, and a message that stays when what it offers
 * could not be sent. And the one key for the search, which does nothing under the settings.
 * (ui/dock/state.ts.)
 */
test.skip(...needs('dock'));

/** A guest follows an invitation of `host` and waits to be let in. Returns the guest's page and name; the caller closes the context. */
async function guestWaits(host: Page, o: { browser: import('@playwright/test').Browser; baseURL: string | undefined; locale: string | undefined; name: string }): Promise<{ guest: Page; close: () => Promise<void> }> {
  await openInvite(host);
  await host.getByTestId('invite-create').click();
  const link = await host.getByTestId('invite-link').inputValue();
  await closeSettings(host);
  const context = await o.browser.newContext({ baseURL: o.baseURL, locale: o.locale, viewport: { width: 1280, height: 800 } });
  const guest = await context.newPage();
  await guest.goto(link);
  await signInField(guest).fill(o.name);
  await guest.getByTestId('signin-enter').click();
  await expect(guest.getByTestId('lobby')).toBeVisible();
  return { guest, close: () => context.close() };
}

test('a wave is answered from its message: "wave back" waves, "walk over" walks', async ({ page, who, join, tr }) => {
  const ada = who('Ada');
  await signIn(page, ada);
  const bo = await join('Bo');
  const wave = async () => {
    await (await lookUp(bo.page, ada)).click();
    await memberCard(bo.page).getByRole('button', { name: tr('card.wave'), exact: true }).click();
    await bo.page.keyboard.press('Escape');
  };
  await wave();
  await expect(toast(page, tr('toast.wave', { name: bo.name }))).toBeVisible();
  // Two things to do, named as they are in the catalogue.
  await expect(toastAction(page, 'wave-back')).toHaveText(tr('toast.act.waveBack'));
  await expect(toastAction(page, 'walk')).toHaveText(tr('toast.act.walk'));
  await toastAction(page, 'wave-back').click();
  // Answered, the message is gone, and the other person is waved at.
  await expect(toast(page, tr('toast.wave', { name: bo.name }))).toHaveCount(0);
  await expect(toast(bo.page, tr('toast.wave', { name: ada }))).toBeVisible();

  // Once more, and this time over to them.
  await wave();
  await expect(toastAction(page, 'walk')).toBeVisible();
  await toastAction(page, 'walk').click();
  await expect(toast(page, tr('toast.wave', { name: bo.name }))).toHaveCount(0);
  await expect(conversationCard(page).getByRole('button', { name: bo.name })).toBeVisible({ timeout: 30_000 });
});

test('a knock is answered from its message: "unlock" opens the conversation for whoever knocked', async ({ page, who, join, tr }) => {
  test.slow();
  const ada = who('Ada');
  // In a room: two talk and lock, a third comes into the room and is kept out of their conversation.
  await signIn(page, ada);
  await page.goto('/?to=room:41');
  await expect(conversationCard(page).getByRole('heading', { name: ROOM.library })).toBeVisible({ timeout: 30_000 });
  const bo = await join('Bo');
  await bo.page.goto('/?to=room:41');
  await expect(conversationCard(bo.page).getByRole('heading', { name: ROOM.library })).toBeVisible({ timeout: 30_000 });
  await walkOver(bo.page, ada, tr);
  await tool(page, 'lock').click();
  await expect(tool(page, 'lock')).toHaveAttribute('aria-pressed', 'true');
  const cy = await join('Cy');
  await cy.page.goto('/?to=room:41');
  await expect(talkAction(cy.page)).toHaveAttribute('data-action', 'knock', { timeout: 30_000 });
  await talkAction(cy.page).click();
  // Both inside read it; whoever may unlock is offered to.
  await expect(toast(page, tr('toast.knock', { name: cy.name }))).toBeVisible();
  await expect(toast(bo.page, tr('toast.knock', { name: cy.name }))).toBeVisible();
  await expect(toastAction(page, 'unlock')).toHaveText(tr('toast.act.unlock'));
  await toastAction(page, 'unlock').click();
  await expect(toast(page, tr('toast.knock', { name: cy.name }))).toHaveCount(0);
  await expect(tool(page, 'lock')).toHaveAttribute('aria-pressed', 'false');
  await expect(talkAction(cy.page)).toHaveAttribute('data-action', 'talk');
});

test('a guest who waits is said to everyone who may let them in, and one answer takes the message from all of them', async ({ page, who, join, browser, baseURL, locale, tr }) => {
  test.slow();
  await signInOwner(page);
  const bo = await join('Bo');
  const name = who('Gil');
  const { guest, close } = await guestWaits(bo.page, { browser, baseURL, locale, name });
  try {
    const said = tr('toast.guestWaits', { name });
    // The owner and the member both read it, with both answers, and it stays: someone waits.
    for (const p of [page, bo.page]) {
      await expect(toast(p, said)).toBeVisible();
      await expect(toastAction(p, 'admit')).toHaveText(tr('toast.act.admit'));
      await expect(toastAction(p, 'decline')).toHaveText(tr('toast.act.decline'));
    }
    await page.waitForTimeout(9000);
    await expect(toast(page, said), 'still there after the eight seconds of a message with something to do').toBeVisible();
    // The owner lets the guest in: the guest is in, and the member's message is taken back without a press.
    await toastAction(page, 'admit').click();
    await expect(guest.getByTestId('lobby')).toHaveCount(0);
    await expect(toast(page, said)).toHaveCount(0);
    await expect(toast(bo.page, said)).toHaveCount(0);
    await expect(toastAction(bo.page, 'admit')).toHaveCount(0);
  } finally { await close(); }
});

test('what a message offers could not be sent: that is said, and the message stays with its offer', async ({ page, who, browser, baseURL, locale, tr, problems }) => {
  test.slow();
  const fake = await fakeTeams(page);
  await signIn(page, who('Ada'));
  const name = who('Gil');
  const { guest, close } = await guestWaits(page, { browser, baseURL, locale, name });
  try {
    const said = tr('toast.guestWaits', { name });
    await expect(toastAction(page, 'admit')).toBeVisible();
    // The connection to the office goes, and "let in" is pressed all the same.
    const back = fake.cut();
    await expect(page.getByTestId('banner')).toBeVisible({ timeout: 15_000 });
    await toastAction(page, 'admit').click();
    await expect(toast(page, tr('toast.notSent'))).toBeVisible();
    await expect(guest.getByTestId('lobby')).toBeVisible();
    // The warning is closed by the person; behind it the first message is still there, offer and all.
    await page.getByTestId('toast-close').click();
    await expect(toast(page, said)).toBeVisible();
    await expect(toastAction(page, 'admit')).toBeVisible();
    // With the office back the same button lets the guest in.
    back();
    await expect(page.getByTestId('banner')).toHaveCount(0, { timeout: 30_000 });
    await toastAction(page, 'admit').click();
    await expect(guest.getByTestId('lobby')).toHaveCount(0, { timeout: 15_000 });
    await expect(toast(page, said)).toHaveCount(0);
  } finally { await close(); }
  problems.length = 0;
});

test('the key for the search opens and closes the palette, and does nothing under the settings or a dialog', async ({ page, who }) => {
  test.skip(...missing('pane', 'settings'));
  await signIn(page, who('Ada'));
  const key = process.platform === 'darwin' ? 'Meta+k' : 'Control+k';
  await page.keyboard.press(key);
  await expect(palette(page)).toBeVisible();
  // The same key puts it away again.
  await page.keyboard.press(key);
  await expect(palette(page)).toHaveCount(0);
  // Under the settings: nothing, with either of the two keys.
  await openSettings(page, 'me');
  for (const k of ['Control+k', 'Meta+k']) { await page.keyboard.press(k); await page.waitForTimeout(300); await expect(palette(page)).toHaveCount(0); }
  await closeSettings(page);
  // Under a dialog: nothing.
  await page.keyboard.press('?');
  await expect(page.getByTestId('keys-focus')).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.waitForTimeout(300);
  await expect(palette(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('keys-focus')).toHaveCount(0);
  await page.keyboard.press('Control+k');
  await expect(palette(page)).toBeVisible();
});
