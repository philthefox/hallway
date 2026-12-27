import { cardStatus, expect, lookUp, memberCard, peoplePane, personRow, searchField, signIn, statusField, test, tool } from './office.ts';

test('the search in the people list filters by name, and says so when it finds nobody', async ({ page, who, join, tr }) => {
  const me = who('Ada');
  await signIn(page, me);
  const bo = await join('Bo');
  await lookUp(page, me);
  await expect(personRow(page, bo.name)).toHaveCount(0);

  await searchField(page).fill(bo.name.toUpperCase());
  await expect(personRow(page, bo.name)).toBeVisible();
  await expect(personRow(page, me)).toHaveCount(0);

  await searchField(page).fill('nobody is called this');
  await expect(peoplePane(page).getByTestId('person-row')).toHaveCount(0);
  const empty = peoplePane(page).getByTestId('search-empty');
  await expect(empty).toContainText(tr('people.search.none', { query: 'nobody is called this' }));
  await expect(empty).toContainText(tr('people.search.hint'));

  // The way out is in the empty state itself.
  await empty.getByRole('button', { name: tr('people.search.clear') }).click();
  await expect(searchField(page)).toHaveValue('');
  await expect(searchField(page)).toBeFocused();
  await expect(peoplePane(page).getByTestId('person-row').first()).toBeVisible();
  await expect(empty).toHaveCount(0);
});

test('a second person appears in the people list and is shown as gone after leaving', async ({ page, who, join, tr }) => {
  const me = who('Ada');
  await signIn(page, me);
  const bo = await join('Bo');

  await lookUp(page, bo.name);
  // The status is on the line as words, not only as a coloured mark.
  await expect(personRow(page, bo.name)).toContainText(tr('people.statusOf', { status: tr('status.active') }));
  await lookUp(bo.page, me);

  await bo.context.close();
  // The server waits ten seconds (OFFLINE_GRACE_MS) before it takes someone for gone. A member stays
  // in the list as offline, a guest would be taken out of it. Looked up by name: in a long list
  // the people who are out are further down than what is drawn.
  await searchField(page).fill(bo.name);
  // The row has to be there and say so: a row that vanished fails this too.
  await expect(personRow(page, bo.name)).toContainText(tr('people.statusOf', { status: tr('status.offline') }), { timeout: 25_000 });
  // Their card says it as well, and offers nothing that needs them to be there.
  await personRow(page, bo.name).click();
  await expect(memberCard(page)).toContainText(tr('card.offline'));
  await expect(memberCard(page).getByRole('button', { name: tr('card.walk'), exact: true })).toHaveCount(0);
});

test('do not disturb and the status text show for the other person', async ({ page, who, join, tr }) => {
  await signIn(page, who('Ada'));
  const bo = await join('Bo');

  // The card of the other person, open while their status changes.
  await (await lookUp(page, bo.name)).click();
  const card = memberCard(page);
  await expect(card).toHaveAccessibleName(tr('card.label', { name: bo.name }));
  await expect(cardStatus(page)).toHaveText(tr('status.active'));

  const busy = tool(bo.page, 'busy');
  await expect(busy).toHaveAttribute('aria-pressed', 'false');
  await busy.click();
  await expect(busy).toHaveAttribute('aria-pressed', 'true');
  await expect(cardStatus(page)).toHaveText(tr('status.busy'));
  await expect(personRow(page, bo.name)).toContainText(tr('people.statusOf', { status: tr('status.busy') }));

  await busy.click();
  await expect(cardStatus(page)).toHaveText(tr('status.active'));

  const status = await statusField(bo.page);
  await status.fill('Reviewing the floor plan');
  await status.press('Enter');
  await expect(personRow(page, bo.name)).toContainText('Reviewing the floor plan');
});
