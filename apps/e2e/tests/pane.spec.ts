import type { Page } from '@playwright/test';
import { afterClick, closePane, expect, expectNoSidewaysScroll, expectPaneToggle, lookUp, map, memberCard, openPeople, openRoomDetails, openRooms, openToday, paneToggle, peopleList, personRow, roomEntry, roomsPane, signIn, test, walkOver, zoomOf } from './office.ts';
import { fakeTeams } from './teams.ts';
import { clearCentre, cluster, missing, needs, palette, paletteItems, pane, paneLayout, paneView, probe, search, sheetHandle } from './redesign.ts';

/**
 * RELEASE A · the pane at the right: people, rooms, today; the cluster that opens it; search and
 * the palette . Skipped until P4 is merged.
 */
test.skip(...needs('pane'));

/** A window under 1024 px: the pane is not docked there, it opens when asked for and closes again. */
const NARROW = { width: 1000, height: 800 };

test('under 1024 pixels the map is all there is at the start: no pane is open', async ({ page, who }) => {
  // From 1024 px the pane is docked and there from the start (docked.spec.ts).
  await page.setViewportSize(NARROW);
  await signIn(page, who('Ada'));
  await expect(pane(page)).toHaveCount(0);
  await expect(cluster(page)).toBeVisible();
  for (const view of ['people', 'rooms'] as const) await expectPaneToggle(page, view, false);
});

test('under 1024 pixels the cluster at the top right opens and closes the people pane', async ({ page, who }) => {
  // Docked, the cluster is the view switch of the pane and closes nothing (docked.spec.ts).
  await page.setViewportSize(NARROW);
  await fakeTeams(page);
  await signIn(page, who('Ada'));
  await expect(pane(page)).toHaveCount(0);
  await expect(cluster(page)).toBeVisible();
  for (const view of ['people', 'rooms', 'today'] as const) await expectPaneToggle(page, view, false);

  await paneToggle(page, 'people').click();
  await expect(pane(page)).toHaveAttribute('data-view', 'people');
  await expect(pane(page)).not.toHaveAttribute('data-docked', /.*/);
  // The open pane lies over the corner of the cluster, which gives way; the pane has its own way out, and tabs for the other views.
  await expect(cluster(page)).toBeHidden();
  await expect(page.getByTestId('pane-close')).toBeVisible();
  await page.getByTestId('pane-close').click();
  await expect(pane(page)).toHaveCount(0);
  await expect(cluster(page)).toBeVisible();
  await expectPaneToggle(page, 'people', false);

  // A tab changes the view instead of opening a second pane.
  await paneToggle(page, 'rooms').click();
  await page.getByTestId('pane-tab-today').click();
  await expect(pane(page)).toHaveCount(1);
  expect(await paneView(page)).toBe('today');
  // With the focus outside the pane, Escape puts away what is on top, the pane (one thing per key, wherever the focus is).
  await afterClick(page);
  await map(page).focus();
  await page.keyboard.press('Escape');
  await expect(pane(page)).toHaveCount(0);
  await expect(map(page)).toBeFocused();
  await expectPaneToggle(page, 'today', false);
  await paneToggle(page, 'today').click();
  await expect(pane(page)).toHaveCount(1);
  // With the focus inside, Escape closes the pane, and the focus is not lost: the cluster gave way, so it is on the map.
  await pane(page).getByRole('heading', { level: 2 }).focus();
  await page.keyboard.press('Escape');
  await expect(pane(page)).toHaveCount(0);
  await expect(map(page)).toBeFocused();
});

test('the pane is the list of everything on the map: people and rooms, complete without the map', async ({ page, who, join, tr }) => {
  const ada = who('Ada');
  await signIn(page, ada);
  const bo = await join('Bo');
  // "l" on the map opens it, with the focus inside.
  await map(page).focus();
  await page.keyboard.press('l');
  await expect(pane(page)).toBeVisible();
  expect(await pane(page).evaluate(el => el.contains(document.activeElement)), 'the focus is in the pane').toBe(true);

  await openPeople(page);
  await expect(peopleList(page)).toBeVisible();
  await expect(personRow(page, bo.name)).toBeVisible();
  await expect(personRow(page, ada)).toBeVisible();
  // Every room of the office is in the list, with who is in it and a way to go there.
  const rooms = await openRooms(page);
  expect(await rooms.getByTestId('place-room').count()).toBeGreaterThan(3);
  await expect(roomEntry(page, 5).getByTestId('place-walk').or(roomEntry(page, 5).getByTestId('place-go')).first()).toBeVisible();
  // A person can be reached from the list alone.
  await walkOver(page, bo.name, tr);
});

test('under 1024 pixels the details of a room open in the pane, and "back" returns to the list', async ({ page, who }) => {
  // Docked, the focus goes to the name of the new view only for whoever was in the pane with the keyboard (docked.spec.ts).
  await page.setViewportSize(NARROW);
  await signIn(page, who('Ada'));
  await openRoomDetails(page, 5);
  expect(await paneView(page)).toBe('room');
  await page.getByTestId('pane-back').click();
  expect(await paneView(page)).toBe('rooms');
  await expect(roomsPane(page)).toBeVisible();
  // The focus is not lost on the way: it is on the name of the list, and the list is where it was left.
  await expect(roomsPane(page).getByRole('heading', { level: 2 })).toBeFocused();
  await expect(roomEntry(page, 5)).toBeVisible();
});

const WIDTHS: { width: number; layout: 'beside' | 'overlay' | 'sheet' }[] = [
  { width: 1440, layout: 'beside' }, { width: 1280, layout: 'beside' }, { width: 1024, layout: 'beside' },
  { width: 800, layout: 'overlay' }, { width: 640, layout: 'overlay' }, { width: 380, layout: 'sheet' }, { width: 320, layout: 'sheet' },
];
for (const { width, layout } of WIDTHS) {
  test(`at ${width} pixels the pane lies ${layout === 'beside' ? 'beside the map' : layout === 'overlay' ? 'over the map' : 'as a sheet from below'}, and nothing scrolls sideways`, async ({ page, who }) => {
    await page.setViewportSize({ width, height: 800 });
    // With a calendar, so that all three lists are there.
    await fakeTeams(page);
    await signIn(page, who('Ada'));
    await expectNoSidewaysScroll(page);
    for (const open of [openPeople, openRooms, openToday]) {
      await open(page);
      expect(await paneLayout(page)).toBe(layout);
      await expectNoSidewaysScroll(page);
      // It slides in over a few pixels: measured where it comes to rest.
      await expect.poll(async () => { const b = (await pane(page).boundingBox())!; return Math.round(b.x + b.width); }, { message: 'the pane ends inside the window' }).toBeLessThanOrEqual(width);
      const box = (await pane(page).boundingBox())!;
      expect(box.x, 'the pane starts inside the window').toBeGreaterThanOrEqual(0);
      if (layout === 'beside') expect([320, 360, 440], 'the width of the pane').toContain(Math.round(box.width));
      // Under 1024 the cluster gives way while the pane is open.
      if (layout !== 'beside') await expect(cluster(page)).toBeHidden();
    }
    await closePane(page);
    await expectNoSidewaysScroll(page);
    await expect(cluster(page)).toBeVisible();
  });
}

test('the sheet at 380 pixels opens half, can be pulled to full, and closes', async ({ page, who }) => {
  await page.setViewportSize({ width: 380, height: 760 });
  await signIn(page, who('Ada'));
  await openPeople(page);
  const sheet = pane(page);
  await expect(sheet).toHaveAttribute('data-layout', 'sheet');
  await expect(sheet).toHaveAttribute('data-detent', 'half');
  // The handle is a button: it works with the keyboard as well as with a finger.
  await sheetHandle(page).focus();
  await page.keyboard.press('Enter');
  await expect(sheet).toHaveAttribute('data-detent', 'full');
  await page.keyboard.press('Enter');
  await expect(sheet).toHaveAttribute('data-detent', 'half');
  // At half height the map above it is still there to be seen.
  const box = (await sheet.boundingBox())!;
  expect(box.y, 'the sheet leaves the upper part of the map free').toBeGreaterThan(760 * 0.3);
  await closePane(page);
});

/** How far the own figure is from the middle of what the chrome leaves free, in CSS pixels. */
async function offCentre(page: Page): Promise<number> {
  const self = (await probe(page))?.self, centre = await clearCentre(page);
  // (Not said yet in the first frames of a page: asked again by whoever polls this.)
  if (!self) return Number.POSITIVE_INFINITY;
  return Math.hypot(self.x - centre.x, self.y - centre.y);
}
for (const width of [1440, 1280, 1024, 380]) {
  test(`at ${width} pixels the own figure stays in the middle of the free part of the map, ${width >= 1024 ? 'beside the docked pane' : 'pane open and closed'}`, async ({ page, who }) => {
    test.skip(...missing('pane', 'stage'));
    await page.setViewportSize({ width, height: 800 });
    await signIn(page, who('Ada'), { query: '?probe=1' });
    // From 1024 px the pane is docked and never closes: there "closed" is the docked pane at its first level, and the free part is beside it.
    if (width >= 1024) await expect(pane(page)).toHaveAttribute('data-docked', ''); else await expect(pane(page)).toHaveCount(0);
    await closePane(page);
    // One step closer than the office opens at: the person of these tests stands near the left edge of the office, and
    // where the map ends the camera stops, so in a wide window the figure is left of the middle at the first size.
    await map(page).focus();
    await page.keyboard.press('+');
    await expect.poll(() => zoomOf(page)).toBe(300);
    await expect.poll(() => offCentre(page), { message: 'pane closed' }).toBeLessThanOrEqual(8);
    await openPeople(page);
    await expect.poll(() => offCentre(page), { message: 'pane open' }).toBeLessThanOrEqual(8);
    await closePane(page);
    await expect.poll(() => offCentre(page), { message: 'pane closed again' }).toBeLessThanOrEqual(8);
  });
}

test('search opens the palette: a person or a room, found by typing, reached with Enter', async ({ page, who, join }) => {
  await signIn(page, who('Ada'));
  const bo = await join('Bo');
  await search(page).click();
  await expect(palette(page)).toBeVisible();
  await page.keyboard.type(bo.name);
  await expect(paletteItems(page, 'person')).toHaveCount(1);
  await expect(paletteItems(page, 'person')).toContainText(bo.name);
  await page.keyboard.press('Enter');
  await expect(palette(page)).toHaveCount(0);
  await expect(memberCard(page)).toContainText(bo.name);
  await page.keyboard.press('Escape');

  // Ctrl+K (or the slash) opens it from the map; Escape closes it and the focus is on the map again.
  await map(page).focus();
  await page.keyboard.press('Control+k');
  await expect(palette(page)).toBeVisible();
  // Nothing typed: only going somewhere, booking and the fixed commands are offered: Feierabend, be right back, the overview,
  // the settings and the shortcuts, and "Verwaltung" too for whoever looks after the office (model/palette.ts).
  const commands = await paletteItems(page, 'command').evaluateAll(els => els.map(el => el.getAttribute('data-action')));
  expect(commands.filter(action => action !== 'manage')).toEqual(['feierabend', 'brb', 'overview', 'settings', 'shortcuts']);
  await page.keyboard.press('Escape');
  await expect(palette(page)).toHaveCount(0);
  await expect(map(page)).toBeFocused();
  // The old way still finds a person: the search of the people list.
  await lookUp(page, bo.name);
});
