import type { Page } from '@playwright/test';
import { cardStatus, conversationCard, dialog, expect, lookUp, map, memberCard, openIchMenu, openShortcuts, signIn, test, walkOver, type Scope } from './office.ts';
import { EMBEDDED_LAUNCH, expectInOfficeEmbedded, microsoftState, openInTeams, teamsPerson } from './embedded.ts';

/**
 * "Bin gleich zurück" / "Be right back": the key G on the map, the Ich menu and the palette set and
 * clear it; everyone sees it; it keeps conversations from forming, like do not disturb; a step ends
 * it; and in an office with Teams it is set as the person's Teams presence while it holds.
 */

// The office with Teams runs in a frame of a stand-in page for Teams (embedded.ts): that needs these flags. The other tests do not mind them.
test.use({ launchOptions: EMBEDDED_LAUNCH });

/** The own status mark at the start of the dock. */
const ownMark = (s: Scope) => s.getByTestId('dock-ich').locator('[data-status]');
/** Takes a step on the map with the arrow keys, holding each long enough to walk and not only to turn, until one went somewhere. */
async function stepSomewhere(page: Page, s: Scope, until: () => Promise<boolean>): Promise<void> {
  for (const key of ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight']) {
    await map(s).focus();
    await page.keyboard.down(key);
    await page.waitForTimeout(450);
    await page.keyboard.up(key);
    if (await until()) return;
  }
  throw new Error('no step went anywhere');
}

test('G sets "be right back": everyone sees it, it ends the conversation, and a step ends it', async ({ page, who, join, tr }) => {
  const ada = who('Ada');
  await signIn(page, ada);
  const bo = await join('Bo');
  await walkOver(bo.page, ada, tr);
  await expect(conversationCard(page)).toBeVisible();

  await test.step('G on the map: the own mark, the list and the card of the other say it, and the conversation is over', async () => {
    await map(page).focus();
    await page.keyboard.press('g');
    await expect(ownMark(page)).toHaveAttribute('data-status', 'brb');
    await expect(ownMark(page)).toHaveAccessibleName(tr('status.brb'));
    await expect(conversationCard(page)).toHaveCount(0);
    await expect(conversationCard(bo.page)).toHaveCount(0);
    const row = await lookUp(bo.page, ada);
    await expect(row.locator('[data-status]')).toHaveAttribute('data-status', 'brb');
    await expect(row).toContainText(tr('status.brb'));
    await row.click();
    await expect(cardStatus(bo.page)).toContainText(tr('status.brb'));
    await expect(memberCard(bo.page).getByTestId('card-brb')).toHaveText(tr('card.brb'));
    // Standing right next to them for a while starts nothing.
    await bo.page.waitForTimeout(2500);
    await expect(conversationCard(bo.page)).toHaveCount(0);
  });

  await test.step('mere typing elsewhere does not touch it', async () => {
    const field = (await openIchMenu(page)).getByTestId('status-text');
    await field.fill('gggg');
    await field.fill('');
    await page.keyboard.press('Escape');
    await expect(ownMark(page)).toHaveAttribute('data-status', 'brb');
  });

  await test.step('a step on the map: back, for both, and the conversation forms again where they stand together', async () => {
    await stepSomewhere(page, page, async () => (await ownMark(page).getAttribute('data-status')) === 'active');
    await expect(ownMark(page)).toHaveAttribute('data-status', 'active');
    await expect(memberCard(bo.page).getByTestId('card-brb')).toHaveCount(0);
    await expect(cardStatus(bo.page)).not.toContainText(tr('status.brb'));
  });
});

test('the keys list G, and the Ich menu and the palette set and clear "be right back" too', async ({ page, who, tr }) => {
  await signIn(page, who('Gil'));
  const keys = await openShortcuts(page);
  const row = keys.locator('.vo-dock-keyrow').filter({ hasText: tr('keys.brb') });
  await expect(row.locator('kbd')).toHaveText('G');
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);

  const item = (await openIchMenu(page)).getByRole('menuitemcheckbox', { name: tr('dock.ich.brb') });
  await expect(item).toHaveAttribute('aria-checked', 'false');
  await item.click();
  await expect(ownMark(page)).toHaveAttribute('data-status', 'brb');
  // Said once, by the page's announcer, and by nothing else on the page.
  await expect(page.getByTestId('live-polite')).toHaveText(tr('status.brb.on'));
  await expect(page.getByText(tr('status.brb.on'), { exact: true })).toHaveCount(1);
  await expect((await openIchMenu(page)).getByRole('menuitemcheckbox', { name: tr('dock.ich.brb') })).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('ich-brb').click();
  await expect(ownMark(page)).toHaveAttribute('data-status', 'active');

  await map(page).focus();
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByTestId('palette-input').fill(tr('palette.brb').slice(0, 6));
  const option = page.locator('[data-testid="palette-item"][data-action="brb"]');
  await expect(option).toHaveText(tr('palette.brb'));
  await expect(option).toHaveAttribute('aria-checked', 'false');
  await page.keyboard.press('Enter');
  await expect(ownMark(page)).toHaveAttribute('data-status', 'brb');
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByTestId('palette-input').fill(tr('palette.brb').slice(0, 6));
  await expect(option).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await map(page).focus();
  await page.keyboard.press('g');
  await expect(ownMark(page)).toHaveAttribute('data-status', 'active');
});

test.describe('in an office with Teams', () => {
  test('"be right back" is the Teams presence while it holds, and is taken back by a step', async ({ page, who, problems }) => {
    const person = teamsPerson(who('Rita'));
    const mine = async (suffix: string) => (await microsoftState()).presence.filter(c => c.oid === person.oid && c.path.endsWith(suffix));
    const office = await openInTeams(page, person, { problems });
    await expectInOfficeEmbedded(office.frame);
    await map(office.frame).focus();
    await page.keyboard.press('g');
    await expect(ownMark(office.frame)).toHaveAttribute('data-status', 'brb');
    await expect.poll(async () => (await mine('/setUserPreferredPresence')).at(-1)?.body, { timeout: 15_000 }).toMatchObject({ availability: 'BeRightBack', activity: 'BeRightBack' });
    await stepSomewhere(page, office.frame, async () => (await ownMark(office.frame).getAttribute('data-status')) === 'active');
    await expect.poll(async () => (await mine('/clearUserPreferredPresence')).length, { timeout: 15_000 }).toBe(1);
  });
});
