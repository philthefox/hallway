import { conversationCard, escapeToMap, expect, expectInOffice, expectPaneToggle, expectPresent, firstVisitByKeyboard, listen, roomsGoing, roomsPane, signIn, signInField, talkAction, test, walkOver } from './office.ts';
import { ROOM } from './rooms.ts';
import type { Page } from '@playwright/test';

/** What has the focus, as a test id or a tag. */
const focused = (page: Page) => page.evaluate(() => { const el = document.activeElement as HTMLElement | null; return el?.dataset.testid ?? el?.tagName.toLowerCase() ?? ''; });

/** Presses Tab until the focus is on an element the page function accepts. Fails after `limit` stops. */
async function tabTo(page: Page, accept: (el: Element, arg: string) => boolean, arg: string, limit = 80): Promise<void> {
  for (let i = 0; i < limit; i++) {
    if (await page.evaluate(([fn, a]) => !!document.activeElement && (new Function('el', 'arg', `return (${fn})(el, arg)`) as (el: Element, arg: string) => boolean)(document.activeElement, a), [accept.toString(), arg] as const)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Tab did not reach the element within ${limit} stops`);
}

test('with the keyboard alone: sign in, get past the first visit, open the list, walk to a person, and the card appears', async ({ page, who, join, tr }) => {
  const bo = await join('Bo');
  const name = who('Kay');

  // Sign in: the field for the name has the focus when the page opens.
  await page.goto('/');
  await expect(signInField(page)).toBeFocused();
  await page.keyboard.type(name);
  await page.keyboard.press('Enter');
  await expectInOffice(page);
  const said = await listen(page);

  // The first visit is got through with the keyboard as well.
  await firstVisitByKeyboard(page);
  await expectPresent(page, 2, tr);

  // To the map, where the keys act, by the way the page offers to the keyboard: "Skip to the map".
  // (That the focus is there by itself after the first visit is first-visit.spec.ts.)
  if (await focused(page) !== 'map') {
    await tabTo(page, el => (el as HTMLElement).dataset.testid === 'skip-map', '');
    await page.keyboard.press('Enter');
  }
  await expect.poll(() => focused(page)).toBe('map');
  // L opens the list of rooms and people from there.
  await page.keyboard.press('l');

  // The list opens with the focus on its heading.
  await expect(roomsPane(page)).toBeVisible();
  await expect(roomsPane(page).getByRole('heading', { level: 2 })).toBeFocused();
  await expect(roomsPane(page).getByRole('heading', { level: 2 })).toHaveText(tr('pane.rooms'));
  const person = roomsPane(page).getByTestId('place-person').filter({ hasText: bo.name });
  await expect(person).toBeVisible();
  // Their status is there as words.
  await expect(person).toContainText(tr('status.active'));

  // Tab to "Walk over" of that person, by its name for a screen reader, and press Enter.
  await tabTo(page, (el, label) => el.getAttribute('aria-label') === label, tr('places.walk.label', { name: bo.name }));
  await expect(page.getByRole('button', { name: tr('places.walk.label', { name: bo.name }), exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(roomsPane(page).getByRole('status')).toHaveText(tr('places.goingTo', { name: bo.name }));

  // The card of the conversation appears, with the other person and the button to talk.
  await expect(conversationCard(page).getByRole('button', { name: bo.name })).toBeVisible();
  await expect(talkAction(page)).toHaveText(tr('talk.action.talk'));
  // And what happened is said for a screen reader.
  const talking = tr('announce.talking', { names: 'NAMES' }).split('NAMES')[0];
  await expect.poll(async () => (await said()).some(s => s.startsWith(talking) && s.includes(bo.name)), { message: 'said aloud: now in a conversation with the other person' }).toBe(true);

  // The button to talk can be reached and pressed with the keyboard as well.
  await tabTo(page, el => (el as HTMLElement).dataset.testid === 'talk-action', '');
  const tab = page.context().waitForEvent('page');
  await page.keyboard.press('Enter');
  await expect(conversationCard(page).getByRole('alert')).toHaveAttribute('data-notice', 'unavailable');
  await expect.poll(async () => (await tab).isClosed()).toBe(true);
});

test('the list of rooms says where everyone is, walks to a room, and says aloud where the person arrived', async ({ page, who, tr }) => {
  await signIn(page, who('Ada'));
  await page.goto('/?to=room:41');
  await expect(conversationCard(page).getByRole('heading', { name: ROOM.library })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('announcer')).toContainText(tr('announce.room', { room: ROOM.library }));

  // The key L opens the list, with the focus on its heading.
  await page.locator('body').press('l');
  await expect(roomsPane(page).getByRole('heading', { level: 2 })).toBeFocused();
  await expectPaneToggle(page, 'rooms', true);
  const library = roomsPane(page).getByTestId('place-room').filter({ hasText: ROOM.library });
  await expect(library).toContainText(tr('places.room.here'));
  await expect(library).toContainText(tr('places.you'));
  await expect(library).toContainText(tr('places.room.count', { count: 1 }));
  // No button to go where one already is.
  await expect(library.getByTestId('place-go')).toHaveCount(0);
  // Every room of the floor is listed, by name.
  await expect(roomsPane(page).getByTestId('place-room')).toHaveCount(9);

  // "Go there" walks to another room, and arriving is said aloud.
  const boardroom = roomsPane(page).getByTestId('place-room').filter({ hasText: ROOM.board });
  await expect(boardroom).toContainText(tr('places.room.empty'));
  await boardroom.getByRole('button', { name: tr('places.go.label', { room: ROOM.board }), exact: true }).click();
  await expect(roomsGoing(page)).toHaveText(tr('places.going', { room: ROOM.board }));
  await expect(boardroom).toContainText(tr('places.room.here'), { timeout: 30_000 });
  await expect(page.getByTestId('announcer')).toContainText(tr('announce.room', { room: ROOM.board }));
  await expect(library).toContainText(tr('places.room.empty'));
  await expect(roomsGoing(page)).toHaveText('');
});

test('the arrow keys walk: stepping away from someone ends the conversation, which is said aloud', async ({ page, who, join, tr }) => {
  const ada = who('Ada');
  await signIn(page, ada);
  const said = await listen(page);
  const bo = await join('Bo');
  await expectPresent(page, 2, tr);
  await walkOver(bo.page, ada, tr);
  await expect(conversationCard(page).getByRole('button', { name: bo.name })).toBeVisible();
  const talking = tr('announce.talking', { names: 'NAMES' }).split('NAMES')[0];
  await expect.poll(async () => (await said()).some(s => s.startsWith(talking) && s.includes(bo.name)), { message: 'said aloud: now in a conversation with the other person' }).toBe(true);

  // The focus is still on the line of the list that was clicked to walk over, where the arrow keys belong to the list. Escape leads back to the map.
  await escapeToMap(page);
  // Held for a moment in each direction in turn, until the two no longer stand together.
  const apart = async () => (await conversationCard(page).getByRole('button', { name: bo.name }).count()) === 0;
  for (const key of ['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown', 'a', 'w']) {
    await page.keyboard.down(key);
    await page.waitForTimeout(1500);
    await page.keyboard.up(key);
    await page.waitForTimeout(400);
    if (await apart()) break;
  }
  expect(await apart(), 'walked away from the other person with the keyboard').toBe(true);
  // Said aloud: the conversation is over, or (when someone else still stood there) that this person left it.
  await expect.poll(async () => (await said()).some(s => s.includes(tr('announce.alone')) || s.includes(tr('announce.left', { name: bo.name }))), { message: 'said aloud: the conversation ended' }).toBe(true);
});
