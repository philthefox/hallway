import { closeSettings, expect, expectToast, lookUp, manageMember, openSettings, personRow, question, searchField, signIn, signInOwner, test } from './office.ts';

test('a member chooses their own name in the Profil: everyone sees it, the old one still finds them, and the name from Microsoft comes back', async ({ page, who, join, tr }) => {
  const me = who('Ada');
  await signIn(page, me);
  const bo = await join('Bo');
  const chosen = `Ace ${me.split(' ')[1]}`;

  await openSettings(page, 'me');
  const field = page.getByTestId('me-name-input');
  await expect(field).toHaveValue(me);
  await expect(page.getByTestId('me-name-reset')).toHaveCount(0);

  // Someone else's name is refused, in a sentence next to the field.
  await field.fill(bo.name.toUpperCase());
  await page.getByTestId('me-name-save').click();
  await expect(page.getByTestId('me-name-wrong')).toHaveText(tr('full.me.name.taken'));

  await field.fill(`  ${chosen}  `);
  await page.getByTestId('me-name-save').click();
  await expectToast(page, tr('full.me.name.done'));
  await expect(page.getByTestId('me-name')).toHaveText(chosen);
  await expect(page.getByTestId('me-name-reset')).toBeVisible();
  await closeSettings(page);

  // The other person sees the new name, and finds it by the old one as well.
  await lookUp(bo.page, chosen);
  await searchField(bo.page).fill(me);
  await expect(personRow(bo.page, chosen)).toBeVisible();

  // Back to the name from Microsoft (here: the one of the sign-in).
  await openSettings(page, 'me');
  await page.getByTestId('me-name-reset').click();
  await expectToast(page, tr('full.me.name.reset.done', { name: me }));
  await expect(page.getByTestId('me-name')).toHaveText(me);
  await searchField(bo.page).fill(me);
  await expect(personRow(bo.page, me)).toBeVisible();
  await expect(personRow(bo.page, chosen)).toHaveCount(0);
});

test('an owner sees the name from Microsoft next to a chosen one, and takes the chosen one back', async ({ page, join, tr }) => {
  const bo = await join('Bo');
  const chosen = `Boss ${bo.name.split(' ')[1]}`;
  await openSettings(bo.page, 'me');
  await bo.page.getByTestId('me-name-input').fill(chosen);
  await bo.page.getByTestId('me-name-save').click();
  await expect(bo.page.getByTestId('me-name')).toHaveText(chosen);
  await closeSettings(bo.page);

  await signInOwner(page);
  // Found by the name from Microsoft, shown by the chosen one with the other next to it.
  const row = await manageMember(page, bo.name);
  await expect(row).toContainText(chosen);
  await expect(row).toContainText(tr('manage.member.msName', { name: bo.name }));
  await row.getByTestId('member-name-reset').click();
  await expect(question(page)).toHaveAccessibleName(tr('manage.resetName.title', { name: chosen }));
  await page.getByTestId('confirm-yes').click();
  await expectToast(page, tr('manage.done.nameReset', { name: bo.name }));
  await expect((await manageMember(page, bo.name)).getByTestId('member-name-reset')).toHaveCount(0);

  // The member sees it at once, without a reload.
  await openSettings(bo.page, 'me');
  await expect(bo.page.getByTestId('me-name')).toHaveText(bo.name);
});
