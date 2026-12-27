import type { Page, TestInfo } from '@playwright/test';
import { check, KNOWN } from './axe.ts';
import { fakeTeams, morning, sampleDay } from './teams.ts';
import { closePane, dismissFirstVisit, expect, lookUp, manage, map, memberCard, openBooking, openPeople, openRoomDetails, openRooms, openSettings, openToday, roomDetails, signIn, signInOwner, talkAction, test, toastAction, tool, walkOver, type Section } from './office.ts';
import { bookNow, deck, dock, firstStage, hint, missing, needs, openIch, openMore, palette, pane, search } from './redesign.ts';

/**
 * RELEASE A · axe on every surface of the redesign: zero findings in the three themes, wide and
 * at 380 pixels, in both languages (the two projects). The rules and what counts as a finding are
 * those of accessibility.spec.ts (axe.ts). Each group is skipped until its package is merged.
 *
 * The themes are asked for the way a person's system asks for them, so the map is in the picture
 * as Day, Evening and Plan too.
 */
const THEMES = [
  { name: 'light', media: { colorScheme: 'light', contrast: 'no-preference' } },
  { name: 'dark', media: { colorScheme: 'dark', contrast: 'no-preference' } },
  { name: 'contrast', media: { colorScheme: 'light', contrast: 'more' } },
] as const;
const WIDE = { width: 1280, height: 800 }, NARROW = { width: 380, height: 760 };

/** The screen as it is, in the three themes. */
async function checkThemes(page: Page, testInfo: TestInfo, screen: string): Promise<void> {
  for (const theme of THEMES) {
    await page.emulateMedia(theme.media);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme.name);
    await check(page, testInfo, `${screen}, ${theme.name}`);
  }
  await page.emulateMedia(THEMES[0].media);
}
/** Runs once wide and once at 380 pixels; `show` brings the surface up and returns how to put it away. */
function everywhere(title: string, show: (page: Page, f: { who: (first: string) => string; join: (first: string) => Promise<{ name: string; page: Page }>; tr: (key: any, params?: any) => string }) => Promise<void>): void {
  for (const [size, label] of [[WIDE, 'wide'], [NARROW, 'at 380 pixels']] as const) {
    test(`${title}, ${label}`, async ({ page, who, join, tr }, testInfo) => {
      test.slow();
      await page.setViewportSize(size);
      await morning(page);
      await fakeTeams(page, sampleDay());
      await show(page, { who, join, tr });
      await checkThemes(page, testInfo, `${title}, ${label}`);
    });
  }
}

test.describe('the dock, the deck, the menus and the messages', () => {
  test.skip(...needs('dock'));

  everywhere('the office at rest', async (page, { who }) => {
    await signIn(page, who('Ada'));
    await expect(dock(page)).toBeVisible();
  });
  everywhere('in a conversation: the deck', async (page, { who, join, tr }) => {
    const ada = who('Ada');
    await signIn(page, ada);
    await walkOver((await join('Bo')).page, ada, tr);
    await expect(deck(page)).toBeVisible();
    await expect(talkAction(page)).toBeVisible();
  });
  everywhere('in a conversation that is locked, with the hand up', async (page, { who, join, tr }) => {
    const ada = who('Ada');
    await signIn(page, ada);
    await walkOver((await join('Bo')).page, ada, tr);
    await tool(page, 'lock').click();
    await tool(page, 'hand').click();
    await expect(tool(page, 'hand')).toHaveAttribute('aria-pressed', 'true');
  });
  everywhere('the Ich menu', async (page, { who }) => { await signIn(page, who('Ada')); await openIch(page); });
  everywhere('the Ich menu of an owner', async page => { await signInOwner(page); await openIch(page); });
  everywhere('the "more" menu', async (page, { who }) => { await signIn(page, who('Ada')); await openMore(page); });
  everywhere('picking a desk for someone: the mode line', async (page, { join }) => {
    const bo = await join('Bo');
    await signInOwner(page);
    await manage(page, 'desks');
    await page.getByTestId('desk-member').selectOption({ label: bo.name });
    await page.getByTestId('desk-pick').click();
    await expect(page.getByTestId('mode')).toHaveAttribute('data-mode', 'pickDesk');
    await expect(page.getByTestId('picking-cancel')).toBeVisible();
  });
});

test.describe('the pane, the Profil, the search', () => {
  test.skip(...needs('pane'));

  everywhere('the pane: people', async (page, { who, join }) => { await signIn(page, who('Ada')); await join('Bo'); await openPeople(page); await expect(pane(page)).toBeVisible(); });
  everywhere('the pane: people, searched with no match', async (page, { who }) => {
    await signIn(page, who('Ada'));
    await openPeople(page);
    await pane(page).getByRole('searchbox').fill('zzzz');
    await expect(page.getByTestId('search-empty')).toBeVisible();
  });
  everywhere('the pane: rooms', async (page, { who }) => { await signIn(page, who('Ada')); await openRooms(page); });
  everywhere('the pane: today', async (page, { who }) => { await signIn(page, who('Ada')); await openToday(page); });
  everywhere('the pane: a room, with "Jetzt buchen"', async (page, { who }) => {
    await signIn(page, who('Ada'));
    await openRoomDetails(page, 41);
    await expect(bookNow(roomDetails(page))).toBeVisible();
  });
  everywhere('the pane: a room that is taken', async (page, { who }) => { await signIn(page, who('Ada')); await openRoomDetails(page, 5); });
  everywhere('the pane: booking, the time first', async (page, { who }) => { await signIn(page, who('Ada')); await openBooking(page, 5); });
  everywhere('the pane: booking, with what is wrong', async (page, { who }) => {
    await signIn(page, who('Ada'));
    const form = await openBooking(page, 5);
    // No subject, and a time the room is taken at.
    await form.getByTestId('book-subject').fill('');
    await form.getByTestId('book-start').fill('10:15');
    await form.getByTestId('book-submit').click();
    await expect(form.locator('[data-testid="book-error"][data-problem="subject"]')).toBeVisible();
  });
  everywhere('the Profil of someone else', async (page, { who, join }) => {
    await signIn(page, who('Ada'));
    const bo = await join('Bo');
    await (await lookUp(page, bo.name)).click();
    await expect(memberCard(page)).toBeVisible();
  });
  everywhere('the palette, empty and with matches', async (page, { who, join }) => {
    await signIn(page, who('Ada'));
    const bo = await join('Bo');
    await search(page).click();
    await expect(palette(page)).toBeVisible();
    await page.keyboard.type(bo.name.slice(0, 2));
    await expect(page.getByTestId('palette-item').first()).toBeVisible();
  });
  everywhere('a message that offers to undo', async (page, { who }) => {
    test.skip(...missing('pane', 'dock'));
    await signIn(page, who('Ada'));
    await openRoomDetails(page, 41);
    await bookNow(roomDetails(page)).click();
    // The clock of the page stands still (morning), so the message stays while it is looked at.
    await expect(toastAction(page, 'undo')).toBeVisible();
  });
});

test.describe('the first visit', () => {
  test.skip(...needs('stage'));

  test('the first visit: lights-on and each hint, wide and narrow', async ({ page, who, join, tr }, testInfo) => {
    test.slow();
    const ada = who('Ada');
    await signIn(page, ada, { firstVisit: 'keep' });
    if (await firstStage(page) === 'lights') await checkThemes(page, testInfo, 'the first visit, the lights going on');
    await expect(map(page)).toHaveAttribute('data-first', 'hints', { timeout: 10_000 });
    for (const which of ['move', 'talk', 'find'] as const) {
      await expect(hint(page, which)).toBeVisible();
      await checkThemes(page, testInfo, `the first visit, hint "${which}"`);
      await page.setViewportSize(NARROW);
      await expect(hint(page, which)).toBeVisible();
      await checkThemes(page, testInfo, `the first visit, hint "${which}", at 380 pixels`);
      await page.setViewportSize(WIDE);
      // On to the next by doing what it says.
      // (One step, by taps: the first turns, the next walks, and where a wall is in the way the next direction is tried. Not far: whoever closed the page a moment ago still stands in the lobby, and next to them the hint about talking would end by itself.)
      if (which === 'move') for (const key of ['ArrowRight', 'ArrowRight', 'ArrowLeft', 'ArrowLeft', 'ArrowDown', 'ArrowDown', 'ArrowUp', 'ArrowUp']) { if (await hint(page, 'move').count() === 0) break; await map(page).focus(); await page.keyboard.press(key); await expect(hint(page, 'move')).toHaveCount(0, { timeout: 1500 }).catch(() => {}); }
      if (which === 'talk') await walkOver((await join('Bo')).page, ada, tr);
    }
    await dismissFirstVisit(page);
  });
});

test.describe('Einstellungen and Verwaltung as the full view', () => {
  test.skip(...needs('settings'));

  const OWN: Section[] = ['me', 'look', 'language', 'display', 'teams', 'notifications', 'help', 'account'];
  for (const section of OWN) everywhere(`the settings: ${section}`, async (page, { who }) => { await signIn(page, who('Ada')); await openSettings(page, section); });
  for (const tab of ['members', 'guests', 'desks', 'rooms', 'office', 'log'] as const) everywhere(`managing the office: ${tab}`, async page => {
    await signInOwner(page);
    await closePane(page);
    await manage(page, tab);
  });
});

/**
 * THE KNOWN FINDINGS (axe.ts, `KNOWN`): one test each, marked `fixme` with the place and the owner.
 * They are left out of the count on the screens above; here they count. When a finding is fixed,
 * its entry in `KNOWN` and the `fixme` line go, and the test stays.
 */
test.describe('accessibility findings that are known and reported', () => {
  const known = (id: string) => { const k = KNOWN.find(k => k.id === id)!; return `BUG ${k.owner} (axe: ${k.rule}): ${k.what}`; };
  const strict = (page: Page, testInfo: TestInfo, screen: string) => check(page, testInfo, screen, { known: 'count' });

  test('the search button is called what it shows', async ({ page, who }, testInfo) => {
    await signIn(page, who('Ada'));
    await closePane(page);
    await strict(page, testInfo, 'the office at rest');
  });
  test('at 380 pixels every button of the cluster has a name', async ({ page, who }, testInfo) => {
    await page.setViewportSize(NARROW);
    await signIn(page, who('Ada'));
    await strict(page, testInfo, 'the office at rest, at 380 pixels');
  });
  test('with the palette open the search button can be read in the high-contrast theme', async ({ page, who }, testInfo) => {
    await page.emulateMedia(THEMES[2].media);
    await signIn(page, who('Ada'));
    await search(page).click();
    await expect(palette(page)).toBeVisible();
    await strict(page, testInfo, 'the palette, high contrast');
  });
  test('in the list of rooms the word "here" can be read on the line of the room one is in', async ({ page, who }, testInfo) => {
    await page.emulateMedia(THEMES[0].media);
    await signIn(page, who('Ada'));
    const rooms = await openRooms(page);
    await rooms.locator('[data-testid="place-room"][data-room="5"]').getByTestId('place-go').click();
    await expect(rooms.locator('.vo-pane-here')).toBeVisible({ timeout: 30_000 });
    await strict(page, testInfo, 'the list of rooms, in a room');
  });
  test('with the settings open there is one banner, and what is behind the view is out of reach', async ({ page, who }, testInfo) => {
    await signIn(page, who('Ada'));
    await openSettings(page, 'me');
    await strict(page, testInfo, 'the settings');
  });
  test('a message stands inside a landmark', async ({ page, who }, testInfo) => {
    await morning(page);
    await fakeTeams(page, sampleDay());
    await signIn(page, who('Ada'));
    await openRoomDetails(page, 41);
    await bookNow(roomDetails(page)).click();
    await expect(toastAction(page, 'undo')).toBeVisible();
    await strict(page, testInfo, 'a message that offers to undo');
  });
  test('at 380 pixels the headings of the settings follow one another without a gap', async ({ page, who }, testInfo) => {
    await page.setViewportSize(NARROW);
    await signIn(page, who('Ada'));
    await openSettings(page, 'display');
    await strict(page, testInfo, 'the settings: display, at 380 pixels');
  });
});
