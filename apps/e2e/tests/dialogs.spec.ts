import type { Page } from '@playwright/test';
import { closeSettings, coloursOf, dialog, expect, expectInOffice, expectToast, isChosen, lookUp, map, openMessages, openOutfit, openSettings, openShortcuts, settingsOpener, settingsView, signIn, leaveStatusField, statusField, test, toast, tool, petAway } from './office.ts';

// Clicks here mean the floor: the office pet stays at home (office.ts, `petAway`).
test.beforeEach(async ({ baseURL }) => { await petAway(baseURL!); });

/**
 * The choices of one row of the outfit dialog (`hat`, `glasses`) that the person does not wear
 * right now, by the name of the option in the code. Everyone starts with an outfit of their own,
 * so what is free to pick has to be read.
 */
async function notWorn(page: Page, part: string): Promise<string[]> {
  const options = page.locator(`[data-part="${part}"]`).getByRole('button');
  await expect(options.first()).toBeVisible();
  const free: string[] = [];
  for (const option of await options.all()) {
    const name = (await option.getAttribute('data-option'))!;
    if (name !== 'None' && !await isChosen(option)) free.push(name);
  }
  return free;
}

test('an outfit change is saved and survives a reload', async ({ page, who, tr }) => {
  await signIn(page, who('Ada'));
  const outfit = await openOutfit(page);
  // A section of the settings: the view is named "Settings", the section by its own name.
  await expect(outfit).toHaveAccessibleName(tr('settings.title'));
  await expect(outfit.getByRole('region', { name: tr('outfit.title'), exact: true })).toBeVisible();
  // Every row of choices is a group with the name of the row.
  await expect(outfit.getByRole('group', { name: tr('outfit.hat'), exact: true })).toBeVisible();

  const option = (name: string) => page.locator(`[data-option="${name}"]`);
  // A hat and glasses the person does not wear yet, and a second hat for later.
  const [hat, otherHat] = await notWorn(page, 'hat');
  const [glasses] = await notWorn(page, 'glasses');
  expect(await isChosen(option(hat))).toBe(false);
  expect(await isChosen(option(glasses))).toBe(false);
  await option(hat).click();
  await option(glasses).click();
  expect(await isChosen(option(hat))).toBe(true);
  // Saving puts it on and says so; the view stays, for the next change.
  await outfit.getByTestId('outfit-save').click();
  await expectToast(page, tr('outfit.saved'));
  await expect(outfit).toBeVisible();
  await expect(outfit.getByTestId('outfit-save')).toBeDisabled();

  await page.reload();
  await expectInOffice(page);
  await openOutfit(page);
  await expect(option(hat)).toBeVisible();
  await expect.poll(() => isChosen(option(hat))).toBe(true);
  expect(await isChosen(option(glasses))).toBe(true);
  expect(await isChosen(option(otherHat))).toBe(false);

  // "Reset" throws a change away, and so does leaving without saving.
  await option(otherHat).click();
  expect(await isChosen(option(otherHat))).toBe(true);
  await page.getByRole('button', { name: tr('outfit.reset'), exact: true }).click();
  expect(await isChosen(option(hat))).toBe(true);
  expect(await isChosen(option(otherHat))).toBe(false);
  await option(otherHat).click();
  await closeSettings(page);
  await openOutfit(page);
  await expect(option(hat)).toBeVisible();
  expect(await isChosen(option(hat))).toBe(true);
  expect(await isChosen(option(otherHat))).toBe(false);
});

test('the settings open and close, and a dialog keeps the keyboard inside and gives the focus back', async ({ page, who, tr }) => {
  const name = who('Ada');
  await signIn(page, name);
  // Opened with the keyboard: the focus on the Ich button, Enter, the arrow keys to the entry of its menu, Enter.
  const settings = settingsOpener(page);
  await settings.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('ich-menu')).toBeVisible();
  for (let i = 0; i < 12 && !await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.testid === 'open-settings'); i++) await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('open-settings')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(settingsView(page)).toHaveAccessibleName(tr('settings.title'));
  await expect(settingsView(page)).toBeFocused();
  await expect(page.getByTestId('signed-in-as')).toContainText(name);
  // Teams is not configured in these tests, so it is not offered.
  await expect(page.getByRole('heading', { name: tr('settings.teams') })).toHaveCount(0);

  // Tab goes round inside the dialog, in both directions.
  const inside = () => settingsView(page).evaluate(el => el.contains(document.activeElement));
  for (let i = 0; i < 14; i++) { await page.keyboard.press('Tab'); expect(await inside(), `after ${i + 1} times Tab`).toBe(true); }
  for (let i = 0; i < 16; i++) { await page.keyboard.press('Shift+Tab'); expect(await inside(), `after ${i + 1} times Shift+Tab`).toBe(true); }

  // A key that is a shortcut on the map does nothing while a dialog is open.
  await page.keyboard.press('b');
  await page.keyboard.press('Escape');
  await expect(settingsView(page)).toHaveCount(0);
  // The entry that opened them went with its menu: the focus is on the map, where the keys act ("focus returns to its opener or the map").
  await expect(map(page)).toBeFocused();
  await expect(tool(page, 'busy')).toHaveAttribute('aria-pressed', 'false');

  await openSettings(page);
  await closeSettings(page);
});

test('the catalogue opens from the settings and shows furniture', async ({ page, who, tr }) => {
  await signIn(page, who('Ada'));
  await (await openSettings(page, 'help')).getByTestId('open-catalogue').click();
  await expect(dialog(page)).toHaveAccessibleName(tr('catalogue.title'));
  await expect(dialog(page)).toHaveCount(1);

  const total = page.getByTestId('catalogue-total');
  await expect(total).toBeVisible();
  const count = Number((await total.textContent())!.match(/\d+/)![0]);
  expect(count).toBeGreaterThan(0);
  await expect(total).toHaveText(tr('catalogue.total', { count }));

  await page.locator('[data-tab="Desks"]').click();
  await expect(page.locator('[data-tab="Desks"]')).toHaveAttribute('aria-pressed', 'true');
  const pieces = page.getByTestId('piece').locator('canvas');
  await expect(pieces.first()).toBeVisible();
  await expect.poll(() => coloursOf(page, pieces.first()), { message: 'colours of the first piece of furniture' }).toBeGreaterThan(2);

  await page.getByTestId('dialog-done').click();
  await expect(dialog(page)).toHaveCount(0);
  // The settings it was opened from are still there, and the focus is back on what opened it.
  await expect(settingsView(page)).toBeVisible();
  await expect(page.getByTestId('open-catalogue')).toBeFocused();
});

test('the shortcuts dialog opens with the question mark, but not while typing', async ({ page, who, tr }) => {
  await signIn(page, who('Ada'));
  // In a field, the key is a character like any other.
  const status = await statusField(page);
  await status.click();
  await page.keyboard.type('Why? b h z l');
  await expect(dialog(page)).toHaveCount(0);
  await expect(status).toHaveValue('Why? b h z l');
  await page.keyboard.press('Enter');
  // Put away with the mouse here; what the keyboard does after Enter is the test below.
  await map(page).click({ position: { x: 30, y: 300 } });
  await expect(page.getByTestId('ich-menu')).toHaveCount(0);
  await expect(tool(page, 'busy')).toHaveAttribute('aria-pressed', 'false');

  // On the map it opens the list of shortcuts.
  await page.locator('body').press('?');
  await expect(dialog(page)).toHaveAccessibleName(tr('keys.title'));
  await expect(dialog(page).getByText(tr('keys.list'), { exact: true })).toBeVisible();
  await expect(dialog(page).getByRole('term').first()).toContainText('W');
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);

  // And the single keys work again: B is "do not disturb", which the button shows. (H raises the hand only in a conversation: dock.spec.ts.)
  await map(page).press('b');
  await expect(tool(page, 'busy')).toHaveAttribute('aria-pressed', 'true');
  await map(page).press('b');
  await expect(tool(page, 'busy')).toHaveAttribute('aria-pressed', 'false');

  await expect(await openShortcuts(page)).toHaveAccessibleName(tr('keys.title'));
});

test('messages stay long enough to read and can be read again', async ({ page, who, join, tr }) => {
  const ada = who('Ada');
  await signIn(page, ada);
  await openMessages(page);
  await expect(page.getByTestId('messages-empty')).toHaveText(tr('toasts.log.empty'));
  await page.keyboard.press('Escape');

  const bo = await join('Bo');
  await (await lookUp(bo.page, ada)).click();
  await bo.page.getByTestId('member-card').getByRole('button', { name: tr('card.wave'), exact: true }).click();
  const said = tr('toast.wave', { name: bo.name });
  const message = toast(page, said);
  await expect(message).toBeVisible();
  // Read out without interrupting: it is said in the polite region the moment it comes, and the box itself is no live region.
  await expect(page.getByTestId('live-polite')).toHaveText(said);
  await expect(page.getByTestId('live-polite')).toHaveAttribute('aria-live', 'polite');
  expect(await message.evaluate(el => !!el.closest('[aria-live], [role="alert"], [role="status"]'))).toBe(false);
  // Still there four seconds later.
  await page.waitForTimeout(4000);
  await expect(message).toBeVisible();
  await expect(message).toHaveCount(0, { timeout: 15_000 });

  await expect(await openMessages(page)).toHaveAccessibleName(tr('toasts.log'));
  await expect(page.getByTestId('messages-log').getByRole('listitem').first()).toContainText(said);
});

test('after Enter in the status field the keyboard is not lost: Escape puts the Ich menu away', async ({ page, who }) => {
  await signIn(page, who('Ada'));
  const status = await statusField(page);
  await status.click();
  await page.keyboard.type('Review');
  await page.keyboard.press('Enter');
  expect(await page.evaluate(() => document.activeElement !== document.body), 'the focus is somewhere after Enter').toBe(true);
  await leaveStatusField(page);
  expect(['dock-ich', 'map']).toContain(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.testid ?? ''));
});
