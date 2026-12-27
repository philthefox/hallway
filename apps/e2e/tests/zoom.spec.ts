import type { Page } from '@playwright/test';
import { EMBEDDED_LAUNCH, expectInOfficeEmbedded, openInTeams, teamsPerson } from './embedded.ts';
import { centerOf, openMoreMenu, closePane, dialog, expect, floorCanvas, lodOf, map, openPeople, openShortcuts, peopleScroller, showAbsent, roomDetails, showWholeOffice, signIn, test, zoomButton, zoomControl, zoomMin, zoomOf, type Scope, petAway } from './office.ts';
import { clearCentre } from './redesign.ts';

// Clicks here mean the floor: the office pet stays at home (office.ts, `petAway`).
test.beforeEach(async ({ baseURL }) => { await petAway(baseURL!); });

/**
 * Zooming and moving the map, the way the events arrive in a Chromium browser: a pinch on a
 * trackpad as a wheel event with the control key, two fingers and a mouse wheel as plain wheel
 * events. Once with the office as the page itself and once inside Microsoft Teams: in a frame of a
 * page of another site, with the office that runs as a Teams app (embedded.ts). What only happens
 * inside Teams (two fingers zoom there) is in embedded.spec.ts.
 *
 * What a test cannot send is the gesture itself. Whether a host hands a pinch on to a frame at all
 * is up to the host: where it does not, the buttons and the keys below are the way that is left.
 */

// The frame test hands a page to the browser itself: see EMBEDDED_LAUNCH.
test.use({ launchOptions: EMBEDDED_LAUNCH });

const group = zoomControl;
/** Scrolling and zoom of a page itself: none of it may move when the map is zoomed. */
const pageState = (scope: Scope) => scope.evaluate(() => ({ x: scrollX, y: scrollY, scale: visualViewport?.scale ?? 1, ratio: devicePixelRatio, inner: innerWidth }));

/**
 * Every way to zoom, with the pointer over the map. `page` owns mouse and keyboard, `scope` is where
 * the office is. `inTeams`: two fingers zoom there instead of moving the map, and the map is dragged.
 */
async function zoomEveryWay(page: Page, scope: Scope, inTeams = false): Promise<void> {
  const box = (await floorCanvas(scope).boundingBox())!;
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  const before = { page: await pageState(page), scope: await pageState(scope) };
  const wheel = async (dx: number, dy: number, control = false) => {
    await page.mouse.move(x, y);
    if (control) await page.keyboard.down('Control');
    await page.mouse.wheel(dx, dy);
    if (control) await page.keyboard.up('Control');
  };
  await expect(group(scope)).toBeVisible();
  const start = await zoomOf(scope);
  expect(start).toBe(200);

  await test.step('a pinch (wheel with the control key) zooms in and out again', async () => {
    await wheel(0, -30, true);
    await expect.poll(() => zoomOf(scope)).toBeGreaterThan(start);
    const zoomedIn = await zoomOf(scope);
    await wheel(0, 30, true);
    await expect.poll(() => zoomOf(scope)).toBeLessThan(zoomedIn);
    // Many small steps, as a real pinch sends them.
    const from = await zoomOf(scope);
    for (let i = 0; i < 10; i++) await wheel(0, -2, true);
    await expect.poll(() => zoomOf(scope)).toBeGreaterThan(from);
  });
  expect(await pageState(page), `the page on top after step ${1}`).toEqual(before.page);

  await test.step('a mouse wheel zooms a step a notch', async () => {
    const from = await zoomOf(scope);
    await wheel(0, -120);
    await expect.poll(() => zoomOf(scope)).toBe(Math.round(from * 1.2));
    await wheel(0, 120);
    await expect.poll(() => zoomOf(scope)).toBe(from);
  });
  expect(await pageState(page), `the page on top after step ${2}`).toEqual(before.page);

  await test.step(inTeams ? 'two fingers zoom, and dragging moves the map' : 'two fingers move the map and do not zoom', async () => {
    // Close enough that the office is larger than the window: a map that is in view as a whole stays in the middle.
    for (let i = 0; i < 6; i++) await wheel(0, -30, true);
    await expect.poll(() => zoomOf(scope)).toBe(400);
    const from = await zoomOf(scope), at = await centerOf(scope);
    if (inTeams) {
      for (let i = 0; i < 6; i++) await wheel(0, 17);
      await expect.poll(() => zoomOf(scope)).toBeLessThan(from);
      for (let i = 0; i < 12; i++) await wheel(0, -17);
      await expect.poll(() => zoomOf(scope)).toBe(400);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x - 120, y - 90, { steps: 6 });
      await page.mouse.up();
      await expect.poll(() => centerOf(scope)).not.toBe(at);
      expect(await zoomOf(scope)).toBe(from);
      return;
    }
    // At an edge of the office the map moves one way only.
    await wheel(60, 60);
    await page.waitForTimeout(150);
    if (await centerOf(scope) === at) await wheel(-60, -60);
    await expect.poll(() => centerOf(scope)).not.toBe(at);
    expect(await zoomOf(scope)).toBe(from);
  });
  expect(await pageState(page), `the page on top after step ${3}`).toEqual(before.page);

  /** Presses a button until the zoom is at its limit, one step at a time: at the limit the button is off. */
  const toLimit = async (id: 'in' | 'out', limit: number) => {
    for (let z = await zoomOf(scope); z !== limit; z = await zoomOf(scope)) {
      await zoomButton(scope, id).click();
      await expect.poll(() => zoomOf(scope)).not.toBe(z);
    }
  };
  await test.step('the buttons step, show everything, and stop at the limits', async () => {
    await showWholeOffice(scope);
    await expect.poll(() => zoomOf(scope)).toBeLessThan(400);
    const all = await zoomOf(scope);
    await zoomButton(scope, 'in').click();
    await expect.poll(() => zoomOf(scope)).toBeGreaterThan(all);
    const stepped = await zoomOf(scope);
    await zoomButton(scope, 'out').click();
    await expect.poll(() => zoomOf(scope)).toBeLessThan(stepped);
    await toLimit('in', 400);
    await expect.poll(() => zoomOf(scope)).toBe(400);
    await expect(zoomButton(scope, 'in')).toHaveAttribute('aria-disabled', 'true');
    // As far out as it takes to see the whole office: half size, or less where the office is larger than that.
    const least = await zoomMin(scope);
    expect(least).toBeLessThanOrEqual(50);
    expect(least).toBeLessThanOrEqual(all);
    await toLimit('out', least);
    await expect.poll(() => zoomOf(scope)).toBe(least);
    await expect(zoomButton(scope, 'out')).toHaveAttribute('aria-disabled', 'true');
    await expect(zoomButton(scope, 'in')).not.toHaveAttribute('aria-disabled', 'true');
    for (const id of ['out', 'fit', 'in'] as const) {
      const size = (await zoomButton(scope, id).boundingBox())!;
      expect(Math.min(size.width, size.height), `size of ${id}`).toBeGreaterThanOrEqual(24);
      expect(await zoomButton(scope, id).getAttribute('aria-label'), `name of ${id}`).toBeTruthy();
    }
  });
  expect(await pageState(page), `the page on top after step ${4}`).toEqual(before.page);

  await test.step('the keys + - and 0 do the same', async () => {
    // The click before left the focus on a button of the office, inside the frame where there is one.
    // There the keys belong to the button: Escape leads to the map, where they zoom.
    await page.keyboard.press('Escape');
    await expect(map(scope)).toBeFocused();
    // From the overview onto the stops: at each of them a pixel of the drawing is a whole number of pixels of the screen (100, 200, 300, 400 per cent).
    expect(await lodOf(scope)).toBe('overview');
    await page.keyboard.press('+');
    await expect.poll(() => zoomOf(scope)).toBe(100);
    await page.keyboard.press('+');
    await expect.poll(() => zoomOf(scope)).toBe(200);
    await page.keyboard.press('-');
    await expect.poll(() => zoomOf(scope)).toBe(100);
    await zoomButton(scope, 'in').focus();
    for (let i = 0; i < 6; i++) await page.keyboard.press('+');
    await expect.poll(() => zoomOf(scope)).toBe(400);
    // 0 shows the whole office, and once more leads back to where the person was.
    await page.keyboard.press('0');
    await expect.poll(() => lodOf(scope)).toBe('overview');
    await expect(zoomButton(scope, 'fit')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('0');
    await expect.poll(() => zoomOf(scope)).toBe(400);
    await expect(zoomButton(scope, 'fit')).toHaveAttribute('aria-pressed', 'false');
  });
  expect(await pageState(page), `the page on top after step ${5}`).toEqual(before.page);

  await test.step('a wheel over the list scrolls the list, not the map', async () => {
    await openPeople(scope);
    expect(await pageState(page), 'the page on top after opening the list').toEqual(before.page);
    // The list of the test office is longer than its panel: there is something to scroll.
    await showAbsent(scope);
    expect(await pageState(page), 'the page on top after unfolding who is away').toEqual(before.page);
    const list = peopleScroller(scope);
    const scrolled = () => list.evaluate(el => el.scrollTop);
    expect(await list.evaluate(el => el.scrollHeight - el.clientHeight), 'pixels the list is longer than its panel').toBeGreaterThan(200);
    expect(await scrolled()).toBe(0);
    const panel = (await list.boundingBox())!;
    // (The pane took a part of the map, and the camera moved the person into the middle of what is left: that has to be over.)
    await expect.poll(async () => { const a = `${await zoomOf(scope)}|${await centerOf(scope)}`; await new Promise(r => setTimeout(r, 400)); return `${await zoomOf(scope)}|${await centerOf(scope)}` === a; }, { message: 'the map has come to rest' }).toBe(true);
    const from = await zoomOf(scope), at = await centerOf(scope);
    await page.mouse.move(panel.x + panel.width / 2, panel.y + panel.height / 2);
    // A notch of a mouse wheel, then two fingers: both would have changed the map (zoomed it, moved or zoomed it).
    await page.mouse.wheel(0, 120);
    await expect.poll(scrolled, { message: 'the list scrolled by the wheel' }).toBeGreaterThan(0);
    const afterWheel = await scrolled();
    await page.mouse.wheel(30, 30);
    await expect.poll(scrolled, { message: 'the list scrolled by two fingers' }).toBeGreaterThan(afterWheel);
    // Both events arrived, at the list. The map is as it was.
    expect(await zoomOf(scope)).toBe(from);
    expect(await centerOf(scope)).toBe(at);
    await list.evaluate(el => { el.scrollTop = 0; });
  });
  expect(await pageState(page), `the page on top after step ${6}`).toEqual(before.page);

  // Neither the office's page nor, in a frame, the page around it scrolled or was zoomed by the browser.
  expect(await pageState(scope), 'the page of the office').toEqual(before.scope);
  expect(await pageState(page), 'the page on top').toEqual(before.page);
}

test('the map zooms by pinch, wheel, buttons and keys, and the page stays put', async ({ page, who }) => {
  await signIn(page, who('Zoe'));
  await zoomEveryWay(page, page);
});

test('inside Microsoft Teams, in a frame of a page of another site: the map zooms, and the page around the frame stays put', async ({ page, who, problems }) => {
  // The office that runs as a Teams app, with its own header about who may frame it: nothing is taken off an answer.
  const office = await openInTeams(page, teamsPerson(who('Zoe')), { problems });
  await expectInOfficeEmbedded(office.frame);
  expect(await office.frame.evaluate(() => { try { return window.top!.location.href; } catch { return null; } }), 'the frame cannot see the page around it: another site').toBeNull();
  await zoomEveryWay(page, office.frame, true);
});

test('a small window still shows the whole office: the zoom goes as low as that takes', async ({ page, who }) => {
  await page.setViewportSize({ width: 380, height: 640 });
  await signIn(page, who('Zoe'));
  // No zoom buttons in a window this narrow: "the whole office" is in the "more" menu of the dock, and the keys and a pinch zoom.
  await expect(zoomControl(page)).toBeHidden();
  // (Once the camera has come to rest after the arrival. Asked for during the arrival is a test of its own below.)
  await expect.poll(async () => { const a = `${await zoomOf(page)}|${await centerOf(page)}`; await page.waitForTimeout(500); return a === `${await zoomOf(page)}|${await centerOf(page)}`; }).toBe(true);
  await showWholeOffice(page);
  await expect.poll(() => lodOf(page)).toBe('overview');
  // The office of the tests is far larger than this window at half size. (The camera travels there: asked until it has arrived.)
  await expect.poll(() => zoomOf(page)).toBeLessThan(50);
  // And until it stands still there: a key pressed in the moment of arriving is not what this test is about.
  await expect.poll(async () => { const a = `${await zoomOf(page)}|${await centerOf(page)}`; await page.waitForTimeout(500); return a === `${await zoomOf(page)}|${await centerOf(page)}`; }).toBe(true);
  const least = await zoomOf(page);
  // (Whether all of it is in view at that zoom is the test below.)
  // Further out there is nothing: the key does not go below it.
  await map(page).focus();
  await page.keyboard.press('-');
  await page.waitForTimeout(400);
  expect(await zoomOf(page)).toBe(least);
  // And in again: back to the size the person had before.
  await page.keyboard.press('+');
  await expect.poll(() => zoomOf(page)).toBe(200);
  expect(await lodOf(page)).toBe('close');
});

test.describe('two fingers on a trackpad', () => {
  const slide = async (page: Page, dx: number, dy: number) => {
    const box = (await floorCanvas(page).boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    // Small steps with a pixel count no mouse wheel sends, as a trackpad does.
    for (let i = 0; i < 6; i++) await page.mouse.wheel(dx, dy);
  };

  // Inside Teams they zoom, because a pinch never arrives there: embedded.spec.ts, in the frame of a page of Teams.
  test('move the map in a browser', async ({ page, who, tr }) => {
    await signIn(page, who('Zoe'));
    // Close enough that the office is larger than the window.
    for (let z = await zoomOf(page); z < 400; z = await zoomOf(page)) { await zoomButton(page, 'in').click(); await expect.poll(() => zoomOf(page)).not.toBe(z); }
    await page.waitForTimeout(400);
    const zoom = await zoomOf(page), at = await centerOf(page);
    await slide(page, 17, 17);
    await page.waitForTimeout(150);
    if (await centerOf(page) === at) await slide(page, -17, -17);
    await expect.poll(() => centerOf(page)).not.toBe(at);
    expect(await zoomOf(page)).toBe(zoom);
    await openShortcuts(page);
    await expect(dialog(page).getByTestId('keys-trackpad')).toHaveAttribute('data-hosted', 'false');
    await expect(dialog(page).getByTestId('keys-trackpad')).not.toHaveText(tr('keys.trackpadTeams'));
  });
});

test('the name of a room on the map opens what there is to know about it', async ({ page, who }) => {
  await signIn(page, who('Zoe'));
  const layout = await page.evaluate(async () => (await (await fetch('/api/layout')).json()) as { areas: { id: number; kind: string; x: number; y: number; w: number; name?: string }[] });
  // The widest rooms first: in the plan a room carries its name where the room is wide enough for it.
  const rooms = layout.areas.filter(a => a.kind === 'room' && a.name).sort((a, b) => b.w - a.w);
  // The whole office in view, with no list over the map.
  await closePane(page);
  await showWholeOffice(page);
  await expect.poll(() => lodOf(page)).toBe('overview');
  await expect.poll(async () => { const a = `${await zoomOf(page)}|${await centerOf(page)}`; await new Promise(r => setTimeout(r, 400)); return `${await zoomOf(page)}|${await centerOf(page)}` === a; }, { message: 'the map has come to rest' }).toBe(true);
  const zoom = await zoomOf(page) / 100, [cx, cy] = (await centerOf(page))!.split(',').map(Number);
  // The middle of the view is the middle of what the dock and the other controls leave free of the map.
  const middle = await clearCentre(page);
  // In the plan the name stands in the upper left corner of its room (32 pixels a tile), a few pixels in.
  // Over a name the pointer says that it can be pressed.
  const pointer = () => floorCanvas(page).evaluate(el => (el as HTMLElement).style.cursor);
  let room: (typeof rooms)[number] | undefined, at = { x: 0, y: 0 };
  for (const r of rooms) {
    at = { x: middle.x + (r.x * 32 - cx) * zoom + 16, y: middle.y + (r.y * 32 - cy) * zoom + 12 };
    await page.mouse.move(at.x, at.y);
    await page.waitForTimeout(150);
    if (await pointer() === 'pointer') { room = r; break; }
  }
  expect(room, 'a room whose name can be pressed on the map').toBeDefined();
  await page.mouse.click(at.x, at.y);
  await expect(roomDetails(page).getByTestId('room-detail')).toHaveAttribute('data-room', String(room!.id));
  await expect(roomDetails(page)).toContainText(room!.name!);
});

test('one notch of a mouse wheel zooms, and the zoom stays changed when the map has come to rest', async ({ page, who }) => {
  await signIn(page, who('Zoe'));
  await closePane(page);
  const box = (await floorCanvas(page).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const from = await zoomOf(page);
  await page.mouse.wheel(0, -120);
  await expect.poll(() => zoomOf(page)).toBeGreaterThan(from);
  await page.waitForTimeout(800);
  expect(await zoomOf(page), 'the zoom at rest after one notch in').toBeGreaterThan(from);
  const zoomedIn = await zoomOf(page);
  await page.mouse.wheel(0, 120);
  await page.waitForTimeout(800);
  expect(await zoomOf(page), 'the zoom at rest after one notch out').toBeLessThan(zoomedIn);
});

test('in a narrow window "the whole office" shows the whole office', async ({ page, who }) => {
  await page.setViewportSize({ width: 380, height: 640 });
  await signIn(page, who('Zoe'));
  await showWholeOffice(page);
  await expect.poll(() => lodOf(page)).toBe('overview');
  const least = await zoomOf(page);
  const layout = await page.evaluate(async () => (await (await fetch('/api/layout')).json()) as { width: number; height: number });
  const box = (await floorCanvas(page).boundingBox())!;
  expect(layout.width * 32 * least / 100, 'width of the office on screen').toBeLessThanOrEqual(box.width + 1);
  expect(layout.height * 32 * least / 100, 'height of the office on screen').toBeLessThanOrEqual(box.height + 1);
});

test('"the whole office" asked for in the moment of arriving is shown too', async ({ page, who }) => {
  await page.setViewportSize({ width: 380, height: 640 });
  await signIn(page, who('Zoe'));
  await showWholeOffice(page);
  await expect.poll(() => zoomOf(page)).toBeLessThan(50);
});

test('"the whole office" chosen while the whole office is shown leaves it shown', async ({ page, who }) => {
  await page.setViewportSize({ width: 380, height: 640 });
  await signIn(page, who('Zoe'));
  await showWholeOffice(page);
  await expect.poll(() => zoomOf(page)).toBeLessThan(50);
  const whole = await zoomOf(page);
  // The entry of the "more" menu says what it shows, not "the other view": chosen again, nothing changes.
  await (await openMoreMenu(page)).getByTestId('more-overview').click();
  await page.waitForTimeout(1200);
  expect(await lodOf(page), 'still the overview').toBe('overview');
  expect(await zoomOf(page)).toBe(whole);
});
