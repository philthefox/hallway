import { coloursOf, conversationCard, dismissFirstVisit, expect, expectFirstVisit, expectInOffice, expectNoFirstVisit, expectToast, floorCanvas, lookUp, openSettings, shell, signIn, signInField, signOut, talkAction, test, tool, walkOver } from './office.ts';
import { ROOM } from './rooms.ts';

test('the development login leads into the office, with the floor drawn, in the language of the browser', async ({ page, who, tr, lang }) => {
  const name = who('Ada');
  await page.goto('/');
  await expect(signInField(page)).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', lang);
  await expect(page).toHaveTitle(tr('app.title'));
  await expect(page.getByRole('heading', { level: 1, name: tr('app.title') })).toBeVisible();
  await expect(page.getByRole('heading', { name: tr('signin.dev') })).toBeVisible();
  await expect(page.getByLabel(tr('signin.name'))).toBeVisible();
  // No Microsoft sign-in is configured for these tests, so it must not be offered.
  await expect(page.getByTestId('signin-microsoft')).toHaveCount(0);

  await signInField(page).fill(name);
  await page.getByRole('button', { name: tr('signin.enter'), exact: true }).click();
  await expectInOffice(page);
  await expectFirstVisit(page);
  await dismissFirstVisit(page);
  await lookUp(page, name);
  // The tab says the product and what it is, before and after signing in alike; the page's name for a screen reader is the product's.
  await expect(page).toHaveTitle(tr('app.title'));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(tr('app.name'));

  // The floor has walls, furniture and at least one person on it: far more than one colour.
  await expect.poll(() => coloursOf(page, floorCanvas(page)), { message: 'colours on the floor canvas' }).toBeGreaterThan(8);
  const box = await floorCanvas(page).boundingBox();
  expect(box!.width).toBeGreaterThan(600);
  expect(box!.height).toBeGreaterThan(400);
});

test('the language can be chosen on the sign-in card and in the settings, without a reload, and the choice stays', async ({ page, who, tr, lang }) => {
  const other = lang === 'de' ? 'en' : 'de';
  const { translate } = await import('../../client/src/i18n/index.ts');
  await page.goto('/');
  await expect(page.getByTestId(`lang-${lang}`)).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId(`lang-${other}`).click();
  await expect(page.locator('html')).toHaveAttribute('lang', other);
  await expect(page.getByRole('heading', { name: translate(other, 'signin.dev') })).toBeVisible();
  await expect(page).toHaveTitle(translate(other, 'app.title'));

  await signIn(page, who('Ada'));
  // Still the chosen language after signing in, whatever the browser says.
  await expect(page.locator('html')).toHaveAttribute('lang', other);
  await expect(tool(page, 'busy')).toHaveAccessibleName(translate(other, 'tools.busy'));

  // Back to what the browser asks for, in the settings: everything changes on the spot.
  await openSettings(page, 'language');
  await expect(page.getByRole('heading', { name: translate(other, 'settings.title'), exact: true })).toBeVisible();
  await page.getByTestId('language-auto').click();
  await expect(page.getByRole('heading', { name: tr('settings.title'), exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', lang);
  await expect(tool(page, 'busy')).toHaveAccessibleName(tr('tools.busy'));
  // The office was not loaded again: the dialog is still open.
  await page.getByTestId(`language-${other}`).click();
  await expect(page.getByRole('heading', { name: translate(other, 'settings.title'), exact: true })).toBeVisible();
  await page.reload();
  await expectInOffice(page);
  await expect(page.locator('html')).toHaveAttribute('lang', other);
  await expect(tool(page, 'busy')).toHaveAccessibleName(translate(other, 'tools.busy'));
});

test('walking up to someone offers to talk in Teams, and says why not in an office without Teams', async ({ page, who, join, tr }) => {
  const mia = who('Mia');
  await signIn(page, mia);
  const bo = await join('Bo');
  await walkOver(bo.page, mia, tr);

  // Both see the card of the conversation, with the other one in it.
  const card = conversationCard(page);
  await expect(card.getByRole('button', { name: bo.name })).toBeVisible();
  await expect(card).toHaveAttribute('data-scope', 'group');
  await expect(card).toHaveAccessibleName(tr('talk.region.group'));
  const talk = talkAction(page);
  await expect(talk).toHaveAttribute('data-action', 'talk');
  await expect(talk).toHaveText(tr('talk.action.talk'));
  await expect(talkAction(bo.page)).toHaveText(tr('talk.action.talk'));

  // The tab for the meeting is opened with the click and closed again when there is no meeting to show in it.
  const tab = page.context().waitForEvent('page');
  await talk.click();
  await expect(card.getByRole('alert')).toHaveAttribute('data-notice', 'unavailable');
  // The short line for the eye, the whole sentence for a screen reader and on hover.
  await expect(card.getByRole('alert')).toContainText(tr('talk.line.unavailable'));
  await expect(card.getByRole('alert')).toContainText(tr('talk.notice.unavailable'));
  await expect(card.getByRole('alert')).toHaveAttribute('title', tr('talk.notice.unavailable'));
  await expect.poll(async () => (await tab).isClosed(), { message: 'the tab opened for the meeting is closed again' }).toBe(true);
  expect(page.context().pages()).toHaveLength(1);

  // The office itself goes on as before.
  await expectInOffice(page);
  await expect(card.getByRole('button', { name: bo.name })).toBeVisible();
  await expect(page.getByTestId('banner')).toHaveCount(0);
});

test('a reload keeps the session, and the first visit does not come again', async ({ page, who }) => {
  const name = who('Rae');
  await signIn(page, name);
  await page.reload();
  await expectInOffice(page);
  await expect(signInField(page)).toHaveCount(0);
  await lookUp(page, name);
  await expectNoFirstVisit(page);
});

test('signing out leads back to the sign-in card, and stays there', async ({ page, who }) => {
  await signIn(page, who('Lou'));
  await signOut(page);
  await expect(signInField(page)).toBeVisible();
  await expect(shell(page)).toHaveCount(0);
  await page.reload();
  await expect(signInField(page)).toBeVisible();
});

test('signing out elsewhere leads to the sign-in card, which says so', async ({ page, who, tr }) => {
  await signIn(page, who('Noa'));
  // Another tab of the same browser signs out: the same cookies, and no word to this page.
  expect((await page.context().request.post('/api/auth/logout')).status()).toBe(200);

  await expect(page.getByTestId('signed-out')).toHaveText(tr('signin.signedOut'));
  await expect(signInField(page)).toBeVisible();
  await expect(shell(page)).toHaveCount(0);
  // Nobody is signed in again behind their back.
  await page.reload();
  await expect(signInField(page)).toBeVisible();
});

test('a locked conversation in a room keeps its meeting to itself, and whoever walks in can knock', async ({ page, who, join, tr }) => {
  test.slow();
  const mia = who('Mia');
  await signIn(page, mia);
  // A link to a room walks there: both into the Zelkova, then next to each other.
  await page.goto('/?to=room:41');
  await expect(conversationCard(page).getByRole('heading', { name: ROOM.library })).toBeVisible({ timeout: 30_000 });
  await expect(conversationCard(page)).toHaveAccessibleName(tr('talk.region.room'));
  const bo = await join('Bo');
  await bo.page.goto('/?to=room:41');
  await expect(conversationCard(bo.page).getByRole('heading', { name: ROOM.library })).toBeVisible({ timeout: 30_000 });
  await walkOver(bo.page, mia, tr);
  await expect(talkAction(page)).toHaveAttribute('data-action', 'talk');
  await expect(tool(page, 'lock')).toHaveAttribute('aria-pressed', 'false');
  await tool(page, 'lock').click();
  await expect(tool(page, 'lock')).toHaveAttribute('aria-pressed', 'true');
  await expect(conversationCard(page).getByTestId('locked')).toHaveText(tr('talk.locked'));

  // Cy walks into the room. The card of the room offers no meeting: it says why, and offers to knock.
  const cy = await join('Cy');
  await cy.page.goto('/?to=room:41');
  const card = conversationCard(cy.page);
  // The Zelkova is a long walk from the lobby, across the office.
  await expect(card.getByRole('heading', { name: tr('talk.title.locked') })).toBeVisible({ timeout: 30_000 });
  await expect(card).toHaveAttribute('data-scope', 'room');
  await expect(card.getByRole('alert')).toContainText(tr('talk.line.locked'));
  await expect(card.getByRole('alert')).toContainText(tr('talk.notice.locked'));
  await expect(talkAction(cy.page)).toHaveAttribute('data-action', 'knock');
  await expect(talkAction(cy.page)).toHaveCount(1);
  // The two inside still have theirs.
  await expect(talkAction(bo.page)).toHaveAttribute('data-action', 'talk');

  await talkAction(cy.page).click();
  // Whoever knocked reads it on the deck, where the button counts down to the next knock; the people inside are told.
  await expect(card.getByRole('alert')).toContainText(tr('toast.knocked'));
  await expect(talkAction(cy.page)).toBeDisabled();
  await expect(talkAction(cy.page)).toHaveText(tr('talk.action.knocked'));
  await expectToast(page, tr('toast.knock', { name: cy.name }));

  // They unlock: now the room's meeting is offered to Cy like to everyone in the room.
  await tool(page, 'lock').click();
  await expect(talkAction(cy.page)).toHaveAttribute('data-action', 'talk');
  await expect(talkAction(cy.page)).toHaveText(tr('talk.action.talk'));
  await expect(card.getByRole('alert')).toHaveCount(0);
  await expect(card.getByRole('heading')).toContainText(ROOM.library);
});
