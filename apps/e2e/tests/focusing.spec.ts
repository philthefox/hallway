import type { Page } from '@playwright/test';
import { cardStatus, conversationCard, expect, expectNoSidewaysScroll, lookUp, map, memberCard, signIn, test, toast, toastAction, tool, type Scope } from './office.ts';
import { dock, more, openMore } from './redesign.ts';

/**
 * The bar at rest holds how one is ("Bin gleich zurück", "Bin konzentriert", "Nicht stören") and "Feierabend", which turns into
 * "Zurück" while out; it fits the narrow Teams side pane. "Bin konzentriert": everyone sees it, and who walks up asks first.
 */

/** The own status mark at the start of the dock. */
const ownMark = (s: Scope) => s.getByTestId('dock-ich').locator('[data-status]');
/** The one tooltip of the bar. */
const tip = (s: Scope) => s.getByTestId('dock-tip');
/** Points at a control of the bar and checks its tooltip: its words and key, above the bar, inside the window. */
async function tipSays(page: Page, id: string, text: string): Promise<void> {
  await tool(page, id).hover();
  await expect(tip(page)).toHaveText(text);
  const [t, b, w] = await Promise.all([tip(page).boundingBox(), dock(page).boundingBox(), page.evaluate(() => window.innerWidth)]);
  expect(t!.y + t!.height, 'the tooltip stands above the bar').toBeLessThanOrEqual(b!.y);
  expect(t!.x, 'inside the window on the left').toBeGreaterThanOrEqual(0);
  expect(t!.x + t!.width, 'inside the window on the right').toBeLessThanOrEqual(w);
}

test('the bar switches "be right back" and focusing, says their keys, and takes one out for the day and back', async ({ page, who, tr }) => {
  await signIn(page, who('Ada'));
  for (const id of ['brb', 'focus', 'busy', 'feierabend']) await expect(tool(page, id), id).toBeVisible();
  // Icons only: no word on a button. Each is named, and says its words and its key in a tooltip, on hover and on keyboard focus.
  for (const id of ['brb', 'focus', 'busy', 'feierabend']) await expect(tool(page, id), id).toHaveText('');
  await expect(tool(page, 'focus')).toHaveAccessibleName(tr('tools.focus'));
  await expect(tip(page)).toHaveCount(0);
  await tipSays(page, 'brb', `${tr('tools.brb')} · G`);
  await tipSays(page, 'focus', `${tr('tools.focus')} · C`);
  await tipSays(page, 'busy', `${tr('tools.busy')} · B`);
  await tipSays(page, 'feierabend', `${tr('tools.feierabend')} · F`);
  await page.mouse.move(5, 5);
  await expect(tip(page)).toHaveCount(0);
  // Moving with the arrow keys inside the bar shows the tooltip of the control reached.
  await tool(page, 'brb').focus();
  await page.keyboard.press('ArrowRight');
  await expect(tool(page, 'focus')).toBeFocused();
  await expect(tip(page)).toHaveText(`${tr('tools.focus')} · C`);
  await page.keyboard.press('ArrowLeft');
  await expect(tip(page)).toHaveText(`${tr('tools.brb')} · G`);
  await map(page).focus();
  await expect(tip(page)).toHaveCount(0);

  await test.step('"be right back" and focusing: switches, one replacing the other', async () => {
    await tool(page, 'brb').click();
    await expect(tool(page, 'brb')).toHaveAttribute('aria-pressed', 'true');
    await expect(ownMark(page)).toHaveAttribute('data-status', 'brb');
    await tool(page, 'focus').click();
    await expect(tool(page, 'focus')).toHaveAttribute('aria-pressed', 'true');
    await expect(tool(page, 'brb')).toHaveAttribute('aria-pressed', 'false');
    await expect(ownMark(page)).toHaveAttribute('data-status', 'focus');
    await expect(ownMark(page)).toHaveAccessibleName(tr('status.focus'));
    // Walking does not end focusing.
    await map(page).focus();
    await page.keyboard.down('ArrowDown'); await page.waitForTimeout(450); await page.keyboard.up('ArrowDown');
    await expect(ownMark(page)).toHaveAttribute('data-status', 'focus');
    // C ends it, and sets it again.
    await map(page).focus();
    await page.keyboard.press('c');
    await expect(tool(page, 'focus')).toHaveAttribute('aria-pressed', 'false');
    await expect(ownMark(page)).toHaveAttribute('data-status', 'active');
  });

  await test.step('"Feierabend" from the bar: out, the same place says "Zurück", and brings one back', async () => {
    await tool(page, 'feierabend').click();
    await expect(page.getByTestId('feierabend-card')).toBeVisible({ timeout: 15_000 });
    await expect(tool(page, 'back')).toBeVisible();
    await expect(tool(page, 'back')).toHaveAccessibleName(tr('tools.back'));
    // Shown as on, so that it reads without words.
    await expect(tool(page, 'back')).toHaveAttribute('aria-pressed', 'true');
    await tipSays(page, 'back', `${tr('tools.back')} · F`);
    await expect(tool(page, 'feierabend')).toHaveCount(0);
    await tool(page, 'back').click();
    await expect(page.getByTestId('feierabend-card')).toHaveCount(0);
    await expect(tool(page, 'feierabend')).toBeVisible();
  });
});

test('in the narrow Teams side pane the bar fits: square buttons of 44 px for a finger, tooltips inside the window', async ({ page, who, tr }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await signIn(page, who('Ada'));
  for (const id of ['brb', 'focus', 'busy', 'feierabend']) {
    await expect(tool(page, id), id).toBeVisible();
    const box = (await tool(page, id).boundingBox())!;
    expect(box.width, id).toBeGreaterThanOrEqual(44);
    expect(Math.abs(box.width - box.height), `${id} is square`).toBeLessThanOrEqual(1);
  }
  // The control furthest to the right: its tooltip moves in rather than reach past the window.
  await tipSays(page, 'feierabend', `${tr('tools.feierabend')} · F`);
  await page.mouse.move(5, 5);
  const bar = await dock(page).evaluate(el => ({ scroll: el.scrollWidth, width: el.clientWidth, right: el.getBoundingClientRect().right }));
  expect(bar.scroll, 'the bar is not wider than its room').toBeLessThanOrEqual(bar.width);
  expect(bar.right).toBeLessThanOrEqual(320);
  await expectNoSidewaysScroll(page);
  // Everything is still reachable: "more" opens.
  await openMore(page);
  await page.keyboard.press('Escape');
  await expect(more(page)).toBeVisible();
});

test('focusing: everyone sees it, who walks up asks first, and "Accept" lets them in', async ({ page, who, join, tr }) => {
  const ada = who('Ada');
  await signIn(page, ada);
  await tool(page, 'focus').click();
  await expect(ownMark(page)).toHaveAttribute('data-status', 'focus');
  const bo = await join('Bo');

  await test.step('the list and the card show the mark of its own and say what it means', async () => {
    const row = await lookUp(bo.page, ada);
    await expect(row.locator('[data-status]')).toHaveAttribute('data-status', 'focus');
    await expect(row).toContainText(tr('status.focus'));
    await row.click();
    await expect(cardStatus(bo.page)).toContainText(tr('status.focus'));
    await expect(memberCard(bo.page).getByTestId('card-focus')).toHaveText(tr('card.focus'));
  });

  await test.step('walking up asks: no conversation yet, a word for each', async () => {
    await memberCard(bo.page).getByRole('button', { name: tr('card.walk'), exact: true }).click();
    // Both are said in the same moment, once Bo stands still next to Ada; a request lives as long as a toast that offers something.
    const ask = toast(page, tr('toast.ask', { name: bo.name }));
    await expect(ask).toBeVisible({ timeout: 30_000 });
    await expect(toast(bo.page, tr('toast.asked', { name: ada }))).toBeVisible();
    await expect(conversationCard(page)).toHaveCount(0);
    await expect(conversationCard(bo.page)).toHaveCount(0);
    await expect(toastAction(page, 'admit')).toHaveText(tr('toast.act.accept'));
    await toastAction(page, 'admit').click();
  });

  await test.step('accepted: the two talk, and the one focused still is', async () => {
    await expect(conversationCard(page)).toBeVisible();
    await expect(conversationCard(bo.page)).toBeVisible();
    await expect(ownMark(page)).toHaveAttribute('data-status', 'focus');
  });
});
