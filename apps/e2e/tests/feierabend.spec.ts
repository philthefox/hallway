import type { Page } from '@playwright/test';
import { officeMinutes } from '../../../packages/shared/src/feierabend.ts';
import { asOwner, cardStatus, expect, floorCanvas, lookUp, map, memberCard, openIchMenu, openSettings, signIn, signInOwner, test, type Scope } from './office.ts';

/**
 * "Feierabend" (docs/architecture/08-presence-end-of-day.md): leaving the office for the day by the key F, the Ich menu and the
 * palette; the undo within ten seconds (also Ctrl/⌘+Z); the self card, "Umsehen" and "Ich bin
 * wieder da"; what others see (Personen, the card, the sticky note on the desk); the owners' settings.
 */

/** Where pictures of the main states go when asked for (`VO_E2E_SHOTS`): for people to look at, not compared. */
const SHOTS = process.env.VO_E2E_SHOTS ?? '';
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

const card = (s: Scope) => s.getByTestId('feierabend-card');
const bar = (s: Scope) => s.getByTestId('feierabend-bar');

/** The person's own member id, as the office knows it. */
async function memberId(page: Page): Promise<string> { return (await (await page.request.get('/api/me')).json()).memberId as string; }

test('F leaves for the day: the self card, "Umsehen", and "Ich bin wieder da"; others see "Feierabend"', async ({ page, who, join, tr }) => {
  const ada = who('Ada');
  await signIn(page, ada);
  const bo = await join('Bo');

  await test.step('F on the map: a toast that can undo, then the self card', async () => {
    await map(page).focus();
    await page.keyboard.press('f');
    await expect(page.getByRole('button', { name: tr('feierabend.undo') })).toBeVisible();
    await shot(page, '01-toast-undo');
    await expect(card(page)).toBeVisible({ timeout: 15_000 });
    await expect(card(page)).toHaveAttribute('data-reason', 'hand');
    await expect(card(page).getByTestId('feierabend-back')).toBeFocused();
    await expect(page.getByTestId('feierabend-scrim')).toBeVisible();
  });

  await test.step('others see her under "Feierabend", with the sunset mark, and her card says so', async () => {
    // The walk out takes at most six seconds; the row moves once it is over.
    const row = await lookUp(bo.page, ada);
    await expect(row.locator('[data-status]')).toHaveAttribute('data-status', 'feierabend', { timeout: 15_000 });
    await expect(row).toContainText(tr('status.feierabend'));
    await bo.page.getByTestId('people-search').fill('');
    await expect(bo.page.getByTestId('feierabend-toggle')).toBeVisible();
    await expect(bo.page.getByTestId('feierabend-toggle')).toHaveAttribute('aria-expanded', 'false');
    await bo.page.getByTestId('feierabend-toggle').dispatchEvent('click');
    await shot(bo.page, '04-personen-feierabend');
    await (await lookUp(bo.page, ada)).click();
    await expect(cardStatus(bo.page)).toContainText(tr('status.feierabend'));
    await expect(memberCard(bo.page).getByTestId('card-feierabend')).toBeVisible();
    await expect(memberCard(bo.page).getByTestId('card-walk')).toHaveCount(0);
    await expect(memberCard(bo.page).getByTestId('card-wave')).toHaveCount(0);
    await shot(bo.page, '05-card-of-someone-out');
    await bo.page.keyboard.press('Escape');
  });

  await shot(page, '02-self-card');

  await test.step('"Umsehen": a slim bar; walking does not bring her in', async () => {
    await card(page).getByTestId('feierabend-look').click();
    await expect(card(page)).toHaveCount(0);
    await expect(bar(page)).toBeVisible();
    await map(page).focus();
    await page.keyboard.down('ArrowUp'); await page.waitForTimeout(400); await page.keyboard.up('ArrowUp');
    await expect(bar(page)).toBeVisible();
    await shot(page, '03-umsehen-bar');
  });

  await test.step('"Ich bin wieder da": in again, for everyone', async () => {
    await bar(page).getByTestId('feierabend-back').click();
    await expect(bar(page)).toHaveCount(0);
    await expect(page.getByTestId('feierabend-scrim')).toHaveCount(0);
    const row = await lookUp(bo.page, ada);
    await expect(row.locator('[data-status]')).not.toHaveAttribute('data-status', /feierabend|offline/, { timeout: 15_000 });
  });
});

test('the Ich menu and the palette: Ctrl/⌘+Z undoes within ten seconds; the palette brings her back', async ({ page, who, join, tr }) => {
  const ada = who('Ada');
  await signIn(page, ada);
  const bo = await join('Bo');

  await test.step('the Ich menu has "Feierabend machen (F)", a menu item with its key', async () => {
    const menu = await openIchMenu(page);
    const item = menu.getByTestId('ich-feierabend');
    await expect(item).toHaveText(tr('dock.ich.feierabend'));
    await expect(item).toHaveAttribute('role', 'menuitem');
    await expect(item).toHaveAttribute('aria-keyshortcuts', 'F');
    await shot(page, '00-ich-menu');
    await item.click();
    await expect(page.getByRole('button', { name: tr('feierabend.undo') })).toBeVisible();
  });

  await test.step('Ctrl/⌘+Z while the toast is up: back, nobody saw her go', async () => {
    await map(page).focus();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(page.getByRole('button', { name: tr('feierabend.undo') })).toHaveCount(0);
    await expect(card(page)).toHaveCount(0);
    await page.waitForTimeout(7000);
    await expect(card(page)).toHaveCount(0);
    const row = await lookUp(bo.page, ada);
    await expect(row.locator('[data-status]')).not.toHaveAttribute('data-status', /feierabend|offline/);
  });

  await test.step('the palette: "tschüss" finds "Feierabend machen"; while out it offers "Ich bin wieder da"', async () => {
    await map(page).focus();
    await page.keyboard.press('ControlOrMeta+k');
    await page.getByTestId('palette-input').fill('tschüss');
    await expect(page.locator('[data-testid="palette-item"][data-action="feierabend"]')).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(card(page)).toBeVisible({ timeout: 15_000 });
    // After the ten seconds there is nothing to undo.
    await page.waitForTimeout(10_500);
    await map(page).focus();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(card(page)).toBeVisible();
    await card(page).getByTestId('feierabend-look').click();
    await page.keyboard.press('ControlOrMeta+k');
    await expect(page.locator('[data-testid="palette-item"][data-action="back"]')).toBeVisible();
    await page.locator('[data-testid="palette-item"][data-action="back"]').click();
    await expect(bar(page)).toHaveCount(0);
    await expect(card(page)).toHaveCount(0);
  });
});

test('her desk: after Feierabend the sticky note is on it, and it says so as a tooltip', async ({ page, who, join, baseURL }) => {
  const ada = who('Ada');
  await signIn(page, ada);
  const id = await memberId(page);
  const desks = (await asOwner(baseURL!, 'GET', '/api/desks')).json.desks as { areaId: number; memberId: string | null }[];
  const desk = desks.find(d => !d.memberId)!;
  expect(desk, 'a free desk').toBeTruthy();
  await asOwner(baseURL!, 'POST', `/api/desks/${desk.areaId}/assign`, { memberId: id });
  try {
    const bo = await join('Bo');
    await expect(floorCanvas(bo.page)).not.toHaveAttribute('data-notes', /[1-9]/);
    await map(page).focus();
    await page.keyboard.press('f');
    await expect(card(page)).toBeVisible({ timeout: 15_000 });
    await expect(floorCanvas(bo.page)).toHaveAttribute('data-notes', /[1-9]/, { timeout: 20_000 });
    await shot(bo.page, '06-desk-sticky-note');
    await card(page).getByTestId('feierabend-back').click();
    await expect(floorCanvas(bo.page)).not.toHaveAttribute('data-notes', /[1-9]/, { timeout: 20_000 });
  } finally {
    await asOwner(baseURL!, 'POST', `/api/desks/${desk.areaId}/unassign`);
  }
});

test('owners set when the evening begins and the two switches of Feierabend', async ({ page, tr }) => {
  await signInOwner(page);
  const view = await openSettings(page, 'feierabend');
  const section = view.getByTestId('feierabend-settings');
  await expect(section).toBeVisible();
  await expect(section.getByTestId('feierabend-from')).toHaveValue('18:00');
  await expect(section.getByTestId('feierabend-switches')).toBeVisible();
  await expect(section).toContainText(tr('office.switch.feierabendHint'));
  await expect(section).toContainText(tr('office.switch.feierabendAway'));
  await shot(page, '07-owner-settings');
  await section.getByTestId('feierabend-from').fill('19:30');
  await section.getByTestId('feierabend-from-save').click();
  await expect.poll(async () => (await asOwner(process.env.VO_E2E_BASE!, 'GET', '/api/admin/feierabend')).json.from).toBe('19:30');
  // The office tells every page: the field and its button agree with what is kept.
  await expect(section.getByTestId('feierabend-from')).toBeEnabled();
  await expect(section.getByTestId('feierabend-from')).toHaveValue('19:30');
  await section.getByTestId('feierabend-from').fill('18:00');
  await expect(section.getByTestId('feierabend-from-save')).toBeEnabled();
  await section.getByTestId('feierabend-from-save').click();
  await expect.poll(async () => (await asOwner(process.env.VO_E2E_BASE!, 'GET', '/api/admin/feierabend')).json.from).toBe('18:00');
});

test('the evening hint: once a day, an hour after the threshold, over the Ich button; "Noch nicht" puts it away for the day', async ({ page, who, tr, baseURL }) => {
  await asOwner(baseURL!, 'POST', '/api/admin/settings', { feierabendHint: true });
  const zone = ((await asOwner(baseURL!, 'GET', '/api/admin/ambience')).json.timeZone as string) || 'Europe/Berlin';
  // 19:30 at the office on a Monday: an hour and a half after the threshold of 18:00.
  let at = Date.parse('2027-01-04T12:00:00Z');
  while (officeMinutes(zone, at) !== 19 * 60 + 30) at += 30 * 60_000;
  await signIn(page, who('Ada'));
  await page.clock.setFixedTime(at);
  const hint = page.getByTestId('evening-hint');
  await expect(hint).toBeVisible({ timeout: 45_000 });
  await expect(hint).toContainText(tr('feierabend.hint'));
  await shot(page, '08-evening-hint');
  await hint.getByTestId('evening-hint-later').click();
  await expect(hint).toHaveCount(0);
  await page.reload();
  await expect(map(page)).toBeVisible();
  await page.clock.setFixedTime(at + 60_000);
  await page.waitForTimeout(8000);
  await expect(hint).toHaveCount(0);
});
