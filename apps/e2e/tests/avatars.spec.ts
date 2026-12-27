import type { Page } from '@playwright/test';
import { checkBoth } from './axe.ts';
import { expect, expectToast, openSettings, question, signInOwner, test } from './office.ts';

/** What the office keeps as one's own outfit, from one's own export. */
const outfitOf = async (page: Page) => {
  const r = await page.request.get('/api/me/export', { headers: { origin: new URL(page.url()).origin } });
  expect(r.status()).toBe(200);
  const json = await r.json();
  return { outfit: json.membership.outfit, chosen: json.membership.outfitChosen as boolean };
};
const upload = (page: Page, json: unknown) => page.getByTestId('avatars-file').setInputFiles({ name: 'avatars.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(json)) });

test('an owner imports avatars: a preview first, then everyone who has not chosen an outfit gets the look, and who comes later gets theirs on arrival', async ({ page, join, tr }, testInfo) => {
  const bo = await join('Bo');
  const later = `later-${Date.now().toString(36)}-${testInfo.workerIndex}-${testInfo.project.name}@example.test`;
  const look = { skin: 'dark', hair: { style: 'afro', color: 'blonde' }, top: { type: 'hoodie', color: 'orange' }, hat: 'beanie', glasses: 'sunglasses' };
  const worn = { body: 4, hair: 9, hairColor: 3, topStyle: 1, top: 1, hat: 2, glasses: 2 };

  await signInOwner(page);
  await openSettings(page, 'avatars');
  await expect(page.getByTestId('avatars-kept-count')).toBeVisible();

  // A file with a mistake: refused as a whole, and said where.
  await upload(page, { format: 'hallway-avatars', version: 1, people: [{ name: bo.name, avatar: { hat: 'sombrero' } }] });
  await expect(page.getByTestId('avatars-errors')).toContainText('$.people[0].avatar.hat');
  await expect(page.getByTestId('avatars-import')).toHaveCount(0);

  await upload(page, { format: 'hallway-avatars', version: 1, people: [{ name: bo.name, avatar: look }, { email: later, avatar: look }] });
  const outcome = page.getByTestId('avatars-outcome');
  await expect(outcome).toHaveAttribute('data-dry', 'true');
  await expect(outcome).toContainText(tr('avatars.preview', { count: 2 }));
  await expect(page.getByTestId('avatars-applied')).toHaveText(tr('avatars.applied', { count: 1 }));
  await expect(page.getByTestId('avatars-pending')).toHaveText(tr('avatars.pendingNew', { count: 1 }));
  // Nothing changed yet.
  expect((await outfitOf(bo.page)).outfit).not.toMatchObject(worn);
  await checkBoth(page, testInfo, 'the avatar import with a preview');

  await page.getByTestId('avatars-import').click();
  await expectToast(page, tr('avatars.done', { count: 1 }));
  await expect(outcome).toHaveAttribute('data-dry', 'false');
  expect(await outfitOf(bo.page)).toMatchObject({ outfit: worn, chosen: false });

  // Someone who was not in the office yet gets the kept look when they first come.
  const cara = await join('Cara', { email: () => later });
  expect((await outfitOf(cara.page)).outfit).toMatchObject(worn);

  // What is kept for someone who has not come yet can be forgotten.
  await upload(page, { format: 'hallway-avatars', version: 1, people: [{ email: `nobody-${later}`, avatar: look }] });
  await page.getByTestId('avatars-import').click();
  await expect(page.getByTestId('avatars-forget')).toBeVisible();
  await page.getByTestId('avatars-forget').click();
  await expect(question(page)).toHaveAccessibleName(tr('avatars.forget.title'));
  await page.getByTestId('confirm-yes').click();
  await expectToast(page, tr('avatars.forget.done'));
  await expect(page.getByTestId('avatars-kept-count')).toHaveText(tr('avatars.kept.none'));
});
