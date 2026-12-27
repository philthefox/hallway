import { fakeTeams, morning, sampleDay } from './teams.ts';
import { afterClick, agendaRows, bookingForm, conversationCard, expect, lookUp, map, memberCard, openBooking, openRoomDetails, roomDetails, roomEntry, showWholeOffice, signIn, test, tool, walkOver } from './office.ts';
import { cluster, hint, missing, needs, palette, pane, probe, search } from './redesign.ts';
import { ALL_ROOMS } from './rooms.ts';

/**
 * RELEASE A · the docked pane: from 1024 px of map area the pane stands beside the map, on the right,
 * and is always there. It has no close button; the cluster is its top row and the only view switch;
 * Escape at a first-level view never closes it. Below 1024 px the pane opens when asked for and
 * closes again, as before (pane.spec.ts, focus.spec.ts at narrow sizes).
 */
test.skip(...needs('pane'));

const WIDE = { width: 1280, height: 800 }, EDGE = { width: 1024, height: 768 }, UNDER = { width: 1023, height: 768 };
const active = (page: import('@playwright/test').Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.testid ?? document.activeElement?.tagName ?? '');
/** The name of the view the pane shows: where the focus goes when the view changes from inside the pane. */
const title = (page: import('@playwright/test').Page) => pane(page).locator('[data-pane-title]');
const pressed = (page: import('@playwright/test').Page) => cluster(page).locator('button').evaluateAll(els => Object.fromEntries(els.map(el => [(el as HTMLElement).dataset.testid, el.getAttribute('aria-pressed')])));

test('from 1024 pixels the pane is there from the start: the people, beside the map, with no way to close it', async ({ page, who }) => {
  await signIn(page, who('Ada'));
  const p = pane(page);
  await expect(p).toHaveCount(1);
  await expect(p).toHaveAttribute('data-view', 'people');
  await expect(p).toHaveAttribute('data-layout', 'beside');
  await expect(p).toHaveAttribute('data-docked', '');
  await expect(page.getByTestId('pane-close')).toHaveCount(0);
  // It stands at the right edge, over the whole height, 320 wide (360 from 1440).
  const box = (await p.boundingBox())!;
  expect(Math.round(box.x + box.width)).toBe(1280);
  expect(Math.round(box.width)).toBe(320);
  expect(Math.round(box.height)).toBe(800);
  // One cluster, and it is the top row of the pane: nothing of it floats on the map. No tabs of the pane besides.
  await expect(cluster(page)).toHaveCount(1);
  await expect(p.getByTestId('cluster')).toHaveCount(1);
  for (const view of ['people', 'rooms', 'today']) await expect(page.getByTestId(`pane-tab-${view}`)).toHaveCount(0);
  const top = (await cluster(page).boundingBox())!;
  expect(top.x).toBeGreaterThanOrEqual(box.x);
  expect(top.y).toBeLessThan(box.y + 80);
  // Exactly at 1024 it is docked too, one pixel under it is not.
  await page.setViewportSize(EDGE);
  await expect(p).toHaveAttribute('data-docked', '');
  await page.setViewportSize(UNDER);
  await expect(p).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(p).toHaveAttribute('data-docked', '');
  expect(Math.round((await p.boundingBox())!.width)).toBe(360);
});

test('the cluster row switches the views of the docked pane: pressed, never expanded, and nothing closes the pane', async ({ page, who }) => {
  await morning(page);
  await fakeTeams(page, sampleDay());
  await signIn(page, who('Ada'));
  const p = pane(page);
  await expect(page.getByTestId('cluster-today')).toBeVisible();
  expect(await pressed(page)).toEqual({ 'cluster-people': 'true', 'cluster-rooms': 'false', 'cluster-today': 'false' });
  for (const id of ['cluster-people', 'cluster-rooms', 'cluster-today']) await expect(page.getByTestId(id)).not.toHaveAttribute('aria-expanded', /.*/);

  // With the pointer: the view changes, and the focus goes back to the map, where the keys walk.
  await page.getByTestId('cluster-rooms').click();
  await expect(p).toHaveAttribute('data-view', 'rooms');
  expect(await pressed(page)).toEqual({ 'cluster-people': 'false', 'cluster-rooms': 'true', 'cluster-today': 'false' });
  await expect(map(page)).toBeFocused();
  // The one that is shown, pressed again: nothing changes, and the pane stays.
  await page.getByTestId('cluster-rooms').click();
  await afterClick(page);
  await expect(p).toHaveAttribute('data-view', 'rooms');
  await expect(p).toHaveAttribute('data-docked', '');
  // With the keyboard: the view changes and the focus stays on the button.
  await page.getByTestId('cluster-today').focus();
  await page.keyboard.press('Enter');
  await expect(p).toHaveAttribute('data-view', 'today');
  await expect(page.getByTestId('cluster-today')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(p).toHaveAttribute('data-view', 'today');
  await expect(page.getByTestId('cluster-today')).toBeFocused();

  // One level down the row is still there, above the way back.
  const details = await openRoomDetails(page, 5);
  await expect(details.getByTestId('cluster')).toHaveCount(1);
  await expect(details.getByTestId('pane-back')).toBeVisible();
  const row = (await details.getByTestId('cluster').boundingBox())!, back = (await details.getByTestId('pane-back').boundingBox())!;
  expect(row.y + row.height).toBeLessThanOrEqual(back.y + 1);
  await expect(page.getByTestId('cluster-rooms')).toHaveAttribute('aria-pressed', 'true');
  const form = await openBooking(page, 5);
  await expect(form.getByTestId('cluster')).toHaveCount(1);
  await expect(form.getByTestId('pane-back')).toBeVisible();
  await expect(page.getByTestId('pane-close')).toHaveCount(0);
  // From there a button of the row leads straight to its view.
  await page.getByTestId('cluster-people').click();
  await expect(p).toHaveAttribute('data-view', 'people');
  await expect(page.getByTestId('pane-back')).toHaveCount(0);
});

test('Escape with the docked pane: it never closes at its first level, and goes on to a card, the conversation, a hint', async ({ page, who, join, tr }) => {
  const ada = who('Ada');
  await signIn(page, ada, { firstVisit: 'keep' });
  const p = pane(page);
  // A hint of the first visit, with the pane open beside it: Escape on the map skips it.
  await expect(map(page)).toHaveAttribute('data-first', 'hints', { timeout: 15_000 });
  await expect(hint(page)).toHaveCount(1);
  await expect(p).toHaveAttribute('data-docked', '');
  await map(page).focus();
  await page.keyboard.press('Escape');
  await expect(hint(page)).toHaveCount(0);
  await expect(map(page)).toHaveAttribute('data-first', 'done');
  await expect(p).toHaveAttribute('data-view', 'people');

  const bo = await join('Bo');
  await walkOver(bo.page, ada, tr);
  const together = conversationCard(page).getByRole('button', { name: bo.name });
  await expect(together).toBeVisible();
  // With the focus inside the pane, Escape leads to the map and changes nothing else.
  const row = await lookUp(page, bo.name);
  await row.focus();
  await page.keyboard.press('Escape');
  await expect(map(page)).toBeFocused();
  await expect(p).toHaveAttribute('data-view', 'people');
  await expect(together).toBeVisible();
  // A card of a person: Escape on the map closes it first, the conversation after it. The pane is there all along.
  await row.click();
  await expect(memberCard(page)).toBeVisible();
  await map(page).focus();
  await page.keyboard.press('Escape');
  await expect(memberCard(page)).toHaveCount(0);
  await expect(together).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(together).toHaveCount(0);
  await expect(p).toHaveAttribute('data-docked', '');
  await page.keyboard.press('Escape');
  await expect(p).toHaveAttribute('data-view', 'people');
});

test('inside the docked pane Escape and the way back go one level up, and the focus lands on the name of the view it arrives at', async ({ page, who }) => {
  await morning(page);
  await fakeTeams(page, sampleDay());
  await signIn(page, who('Ada'));
  const p = pane(page);
  // The rooms, with the keyboard: Enter on the details of a room drills in, and the focus is on the name of the room.
  await page.getByTestId('cluster-rooms').focus();
  await page.keyboard.press('Enter');
  await expect(p).toHaveAttribute('data-view', 'rooms');
  await roomEntry(page, 5).getByTestId('place-details').focus();
  await page.keyboard.press('Enter');
  await expect(p).toHaveAttribute('data-view', 'room');
  await expect(title(page)).toBeFocused();
  // On to its booking form, with the keyboard: the focus on the name of the form.
  await roomDetails(page).getByTestId('room-book').focus();
  await page.keyboard.press('Enter');
  await expect(p).toHaveAttribute('data-view', 'book');
  await expect(title(page)).toBeFocused();
  // Escape from inside goes back one level each time, and the focus lands on the name of the view arrived at.
  await page.keyboard.press('Escape');
  await expect(p).toHaveAttribute('data-view', 'room');
  await expect(title(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(p).toHaveAttribute('data-view', 'rooms');
  await expect(title(page)).toBeFocused();
  // At the first level Escape changes no view: it hands the focus to the map.
  await page.keyboard.press('Escape');
  await expect(p).toHaveAttribute('data-view', 'rooms');
  await expect(map(page)).toBeFocused();

  // The way back, pressed with the keyboard, does the same.
  await roomEntry(page, 5).getByTestId('place-details').focus();
  await page.keyboard.press('Enter');
  await expect(title(page)).toBeFocused();
  await page.getByTestId('pane-back').focus();
  await page.keyboard.press('Enter');
  await expect(p).toHaveAttribute('data-view', 'rooms');
  await expect(title(page)).toBeFocused();

  // Cancel in the booking form: back to the view it came from, the focus on its name.
  await roomEntry(page, 41).getByTestId('place-book').focus();
  await page.keyboard.press('Enter');
  await expect(p).toHaveAttribute('data-view', 'book');
  await expect(title(page)).toBeFocused();
  await bookingForm(page).getByTestId('book-cancel').focus();
  await page.keyboard.press('Enter');
  await expect(p).toHaveAttribute('data-view', /^(rooms|room|people|today)$/);
  await expect(title(page)).toBeFocused();
});

test('with the pointer the way back of the docked pane hands the focus to the map, and the keys of the map act', async ({ page, who }) => {
  await signIn(page, who('Ada'));
  const p = pane(page);
  await openRoomDetails(page, 5);
  await page.getByTestId('pane-back').click();
  await expect(p).toHaveAttribute('data-view', 'rooms');
  await afterClick(page);
  // The button that was clicked is gone with its view: the focus is not taken into the pane, it is on the map, as after a click on the cluster.
  await expect(map(page)).toBeFocused();
  await expect(tool(page, 'busy')).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('b');
  await expect(tool(page, 'busy')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('b');
  await expect(tool(page, 'busy')).toHaveAttribute('aria-pressed', 'false');
});

test('a view opened from elsewhere has a way back to the first-level view that was shown last', async ({ page, who }) => {
  await morning(page);
  await fakeTeams(page, sampleDay());
  await signIn(page, who('Ada'));
  const p = pane(page);
  // The people are shown; the booking form comes from the palette, not from a list: its way back leads to the people.
  await expect(p).toHaveAttribute('data-view', 'people');
  await search(page).click();
  await expect(palette(page)).toBeVisible();
  await page.locator('[data-testid="palette-item"][data-action="book"]').first().click();
  await expect(p).toHaveAttribute('data-view', 'book');
  await expect(page.getByTestId('pane-back')).toBeVisible();
  await expect(page.getByTestId('pane-close')).toHaveCount(0);
  await page.getByTestId('pane-back').click();
  await expect(p).toHaveAttribute('data-view', 'people');
  // The calendar of today is the last first level: a booking form planned from there goes back to it.
  await page.getByTestId('cluster-today').click();
  await page.getByTestId('calendar-plan').click();
  await expect(p).toHaveAttribute('data-view', 'book');
  await page.getByTestId('pane-back').click();
  await expect(p).toHaveAttribute('data-view', 'today');
});

test('with the focus on the map Escape passes the docked pane by, also while it shows a view one level down', async ({ page, who, join, tr }) => {
  const ada = who('Ada');
  await signIn(page, ada);
  const bo = await join('Bo');
  await walkOver(bo.page, ada, tr);
  const together = conversationCard(page).getByRole('button', { name: bo.name });
  await expect(together).toBeVisible();
  const p = pane(page);
  await openRoomDetails(page, 5);
  await map(page).focus();
  // The first Escape leaves the conversation: the room stays in the pane.
  await page.keyboard.press('Escape');
  await expect(together).toHaveCount(0);
  await expect(p).toHaveAttribute('data-view', 'room');
  await expect(map(page)).toBeFocused();
  // On the page body the same: the pane keeps its view.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Escape');
  await expect(p).toHaveAttribute('data-view', 'room');
  await expect(p).toHaveAttribute('data-docked', '');
});

test('after a booking is made the docked pane shows a first-level view, with the focus on its name', async ({ page, who }) => {
  await morning(page);
  const fake = await fakeTeams(page, sampleDay());
  await signIn(page, who('Ada'));
  const form = await openBooking(page, 41);
  await form.getByTestId('book-subject').fill('Review');
  await form.getByTestId('book-submit').focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => fake.sent.length).toBe(1);
  await expect(pane(page)).toHaveAttribute('data-view', /^(rooms|room|people|today)$/);
  await expect(pane(page)).toHaveAttribute('data-docked', '');
  await expect(title(page)).toBeFocused();
});

test('while docked the calendar of today is read once when the office comes up, and once more when the view opens', async ({ page, who }) => {
  await morning(page);
  await fakeTeams(page, sampleDay());
  const asked: string[] = [];
  page.on('request', r => { if (new URL(r.url()).pathname === '/api/teams/calendar') asked.push(r.url()); });
  await signIn(page, who('Ada'));
  await expect(pane(page)).toHaveAttribute('data-docked', '');
  // One cluster on the whole page, at the top of the pane: the chip of the next entry reads the day once.
  await expect(page.getByTestId('cluster-today')).toBeVisible();
  await expect(page.getByTestId('cluster')).toHaveCount(1);
  await page.waitForTimeout(1500);
  expect(asked, 'reads of the calendar when the office came up').toHaveLength(1);
  // The view of the day reads it when it opens (embedded-cookies.spec.ts counts on that).
  await page.getByTestId('cluster-today').click();
  await expect(agendaRows(page).first()).toBeVisible();
  await page.waitForTimeout(1500);
  expect(asked, 'reads of the calendar after the view opened').toHaveLength(2);
});

test('crossing 1024 pixels: shrinking closes the pane and keeps a booking form, growing docks it again; the page lives through it', async ({ page, who, problems }) => {
  await morning(page);
  await fakeTeams(page, sampleDay());
  await signIn(page, who('Ada'));
  const p = pane(page);
  await page.getByTestId('cluster-rooms').click();
  await expect(p).toHaveAttribute('data-view', 'rooms');
  // Under 1024: no pane, and the cluster floats on the map again, with buttons that say "expanded".
  await page.setViewportSize(UNDER);
  await expect(p).toHaveCount(0);
  await expect(page.getByTestId('map-failed')).toHaveCount(0);
  await expect(cluster(page)).toHaveCount(1);
  await expect(page.getByTestId('cluster-rooms')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('cluster-rooms')).not.toHaveAttribute('aria-pressed', /.*/);
  // Back over it: docked, at the view of the first level that was shown last.
  await page.setViewportSize(WIDE);
  await expect(p).toHaveAttribute('data-docked', '');
  await expect(p).toHaveAttribute('data-view', 'rooms');
  await expect(page.getByTestId('pane-close')).toHaveCount(0);

  // A booking form that is being filled in stays when the window shrinks, as a pane that can be closed, and what was typed is still there.
  const form = await openBooking(page, 41);
  await form.getByTestId('book-subject').fill('Quarterly numbers');
  await page.setViewportSize(UNDER);
  await expect(p).toHaveAttribute('data-view', 'book');
  await expect(p).not.toHaveAttribute('data-docked', /.*/);
  await expect(page.getByTestId('pane-close')).toBeVisible();
  await expect(bookingForm(page).getByTestId('book-subject')).toHaveValue('Quarterly numbers');
  await expect(bookingForm(page).getByTestId('book-room')).toHaveAttribute('data-room', '41');
  // And when it grows again.
  await page.setViewportSize(WIDE);
  await expect(p).toHaveAttribute('data-docked', '');
  await expect(p).toHaveAttribute('data-view', 'book');
  await expect(bookingForm(page).getByTestId('book-subject')).toHaveValue('Quarterly numbers');
  await expect(page.getByTestId('pane-close')).toHaveCount(0);

  // Many times across, quickly: the office is still there, with its map, and nothing was written to the console (`problems`).
  for (let i = 0; i < 6; i++) { await page.setViewportSize(i % 2 ? WIDE : UNDER); await page.waitForTimeout(60); }
  await page.setViewportSize(UNDER);
  await expect(map(page)).toBeVisible();
  await expect(page.getByTestId('map-failed')).toHaveCount(0);
  await expect(page.getByTestId('dock')).toBeVisible();
  expect(problems).toEqual([]);
});

test('the map has the keys from the start: the arrows walk right after the office comes up, without a click', async ({ page, who, join, tr }) => {
  const ada = who('Ada');
  await signIn(page, ada);
  const bo = await join('Bo');
  await walkOver(bo.page, ada, tr);
  await expect(conversationCard(page).getByRole('button', { name: bo.name })).toBeVisible();
  // The page is loaded once more, as by someone who has been here: no first visit, nothing is clicked, nothing is focused by the test.
  await page.reload();
  await expect(map(page)).toBeVisible({ timeout: 30_000 });
  await expect(pane(page)).toHaveAttribute('data-docked', '');
  const together = conversationCard(page).getByRole('button', { name: bo.name });
  await expect(together).toBeVisible();
  await expect.poll(() => active(page)).toBe('map');
  // The arrow keys walk: away from the one they stood with.
  const apart = async () => (await together.count()) === 0;
  for (const key of ['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown']) {
    await page.keyboard.down(key); await page.waitForTimeout(1500); await page.keyboard.up(key);
    await page.waitForTimeout(400);
    if (await apart()) break;
  }
  expect(await apart(), 'walked away with the arrow keys, with nothing clicked since the page came up').toBe(true);
  expect(await active(page)).toBe('map');
});

for (const size of [WIDE, { width: 1440, height: 900 }]) {
  test(`at ${size.width}×${size.height} the overview names the rooms beside the docked pane: every plate drawn, none under the pane`, async ({ page, who }) => {
    test.skip(...missing('pane', 'stage'));
    await page.setViewportSize(size);
    await signIn(page, who('Ada'), { query: '?probe=1' });
    const p = pane(page);
    await expect(p).toHaveAttribute('data-docked', '');
    await showWholeOffice(page);
    // The pointer rests on the pane: a room pointed at would say its name whether its plate fits or not.
    const box = (await p.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const area = (await map(page).boundingBox())!;
    // Konferenzpavillon, one word of 19 letters in a room of ten tiles, has its plate too: broken with a hyphen (roomLabel.test.ts).
    const ids = Object.keys(ALL_ROOMS).map(Number);
    // Measured once the camera has come to rest on the whole office.
    let last = '';
    await expect.poll(async () => { const now = JSON.stringify((await probe(page))?.plates ?? []); const same = now === last; last = now; return same; }, { message: 'the plates have come to rest', intervals: [400] }).toBe(true);
    const plates = (await probe(page))!.plates!;
    const named = Object.fromEntries(plates.map(pl => [pl.id, pl]));
    for (const id of ids) {
      const pl = named[id];
      expect(pl, `the plate of ${ALL_ROOMS[id]}`).toBeDefined();
      expect(pl.x, `${ALL_ROOMS[id]} starts inside the map`).toBeGreaterThanOrEqual(area.x);
      expect(pl.y, `${ALL_ROOMS[id]} starts inside the map`).toBeGreaterThanOrEqual(area.y);
      expect(pl.x + pl.w, `${ALL_ROOMS[id]} ends left of the pane`).toBeLessThanOrEqual(box.x);
      expect(pl.y + pl.h, `${ALL_ROOMS[id]} ends inside the map`).toBeLessThanOrEqual(area.y + area.height);
    }
  });
}
