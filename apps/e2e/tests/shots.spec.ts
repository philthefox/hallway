import { mkdirSync } from 'node:fs';
import { join as path } from 'node:path';
import type { Page } from '@playwright/test';
import { fakeTeams, morning, sampleDay, todayAt } from './teams.ts';
import { map, closeManage, expectBookingClosed, manage, signInOwner, toastAction, closePane, closeSettings, conversationCard, lodOf, openIchMenu, expect, expectFirstVisit, dismissFirstVisit, expectInOffice, lookUp, memberCard, openBooking, openPeople, openToday, bookPick, openRoomDetails, openRooms, openSettings, signIn, signInField, showWholeOffice, talkAction, test, walkOver, zoomControl } from './office.ts';

/**
 * THE RELEASE-A SET: pictures of the office for people to look at, not checks. Skipped unless
 * E2E_SHOTS names a folder: `E2E_SHOTS=/some/folder pnpm e2e` writes them there, in the language of
 * each project (de and en).
 *
 * Every scene is taken in the five looks of the release and at two widths:
 *   day (light) · evening (dark) · plan (high contrast) · teams-light · teams-dark   ×   1280 and 380
 * The look is asked for the way a person's system or Teams asks for it (colour scheme, "more
 * contrast", `?inTeams=1`), never by writing the attribute: so the world on the map follows as
 * Day, Evening and Plan once the stage does (P2), and until then the old world is in the picture.
 * Files: `<scene>-<look>-<width>-<lang>.png`.
 */
const dir = process.env.E2E_SHOTS ?? '';
test.skip(!dir, 'set E2E_SHOTS to a folder to take the pictures');
test.describe.configure({ mode: 'serial' });

const LOOKS = [
  { name: 'day', media: { colorScheme: 'light', contrast: 'no-preference' }, teams: false },
  { name: 'evening', media: { colorScheme: 'dark', contrast: 'no-preference' }, teams: false },
  { name: 'plan', media: { colorScheme: 'light', contrast: 'more' }, teams: false },
  { name: 'teams-light', media: { colorScheme: 'light', contrast: 'no-preference' }, teams: true },
  { name: 'teams-dark', media: { colorScheme: 'dark', contrast: 'no-preference' }, teams: true },
] as const;
const WIDTHS = [{ width: 1280, height: 800 }, { width: 380, height: 760 }] as const;

for (const look of LOOKS) for (const size of WIDTHS) {
  test(`release A: ${look.name} at ${size.width}`, async ({ page, who, join, tr, lang }) => {
    test.slow();
    const shot = async (scene: string) => {
      mkdirSync(dir, { recursive: true });
      // A moment for the map to settle: the camera glides, the world repaints after a change of theme.
      await page.waitForTimeout(900);
      await page.screenshot({ path: path(dir, `${scene}-${look.name}-${size.width}-${lang}.png`) });
    };
    await page.setViewportSize(size);
    await page.emulateMedia(look.media);
    await morning(page);
    const fake = await fakeTeams(page, sampleDay());
    const ada = who('Ada');
    await enter(page, ada, look.teams);
    await expect(page.locator('html')).toHaveAttribute('data-theme', look.name === 'plan' ? 'contrast' : look.media.colorScheme);
    if (look.teams) await expect(page.locator('html')).toHaveAttribute('data-host', 'teams');

    await closePane(page);
    await shot('01-office-at-rest');
    // The whole office: the third button of the zoom control, or the entry of the "more" menu where the window is narrow. And back.
    await showWholeOffice(page);
    await expect.poll(() => lodOf(page)).toBe('overview');
    await shot('02-whole-office');
    await map(page).focus();
    await page.keyboard.press('0');
    await expect.poll(() => lodOf(page)).not.toBe('overview');

    const bo = await join('Bo');
    await walkOver(bo.page, ada, tr);
    await expect(talkAction(page)).toBeVisible();
    await closePane(page);
    await shot('03-conversation');

    await openPeople(page);
    await shot('04-people');
    await (await lookUp(page, bo.name)).click();
    await expect(memberCard(page)).toBeVisible();
    await shot('05-profil');
    // Escape closes the Profil when the focus is in it; from the list it first leads to the map.
    for (let i = 0; i < 3 && await memberCard(page).count(); i++) { await page.keyboard.press('Escape'); await page.waitForTimeout(300); }
    await expect(memberCard(page)).toHaveCount(0);

    await openRooms(page);
    await shot('06-rooms');
    await openRoomDetails(page, 5);
    await shot('07-room-details');
    const form = await openBooking(page, 5);
    await expect(form.getByTestId('book-taken')).toBeVisible();
    await shot('08-booking');
    // Microsoft takes its time: after five seconds the form says that the booking is on its way.
    await form.getByTestId('book-subject').fill('Review');
    const answer = fake.hold();
    await form.getByTestId('book-submit').click();
    await expect(form.getByTestId('book-slow')).not.toBeEmpty({ timeout: 9000 });
    await shot('08b-booking-waiting');
    // Answered: the form closes, and the message that says so stands next to the pane, not on it.
    answer();
    await expectBookingClosed(page);
    await expect(toastAction(page, 'open')).toBeVisible();
    await shot('08c-toast-with-pane');

    await closePane(page);
    await openIchMenu(page);
    await shot('09-ich-menu');
    await openSettings(page);
    await shot('10-settings');
    await closeSettings(page);
    await expect(conversationCard(page)).toBeVisible();
  });
}

for (const look of [LOOKS[0], LOOKS[1], LOOKS[2]]) for (const size of WIDTHS) {
  test(`release A, what owners see: the log, ${look.name} at ${size.width}`, async ({ page, lang }) => {
    await page.setViewportSize(size);
    await page.emulateMedia(look.media);
    await signInOwner(page);
    await manage(page, 'log');
    mkdirSync(dir, { recursive: true });
    await page.waitForTimeout(900);
    await page.screenshot({ path: path(dir, `11-owner-log-${look.name}-${size.width}-${lang}.png`) });
    await closeManage(page);
  });
}

// The new names of the rooms where nobody has seen them yet: the rooms to choose from in the booking form, the room of an
// appointment in the calendar, and the whole office seen from inside a room.
for (const look of [LOOKS[0], LOOKS[1]]) for (const size of WIDTHS) {
  test(`release A, the names of the rooms: where to book, the calendar, the whole office from a room, ${look.name} at ${size.width}`, async ({ page, who, lang }) => {
    const shot = async (scene: string) => {
      mkdirSync(dir, { recursive: true });
      await page.waitForTimeout(900);
      await page.screenshot({ path: path(dir, `${scene}-${look.name}-${size.width}-${lang}.png`) });
    };
    await page.setViewportSize(size);
    await page.emulateMedia(look.media);
    await morning(page);
    const day = sampleDay();
    await fakeTeams(page, {
      ...day,
      bookable: [...(day.bookable ?? []), 39],
      calendar: [...(day.calendar ?? []),
        { subject: 'Kundentermin', start: todayAt(16), end: todayAt(17), allDay: false, joinUrl: null, location: 'Konferenzpavillon', roomAreaId: 39 },
        { subject: 'Jour fixe', start: todayAt(17), end: todayAt(17, 30), allDay: false, joinUrl: null, location: 'North Star', roomAreaId: 5 }],
    });
    await signIn(page, who('Ada'));
    await openToday(page);
    await expect(page.getByTestId('calendar-room').first()).toBeVisible();
    await page.getByTestId('calendar-room').last().scrollIntoViewIfNeeded();
    await shot('12-calendar-rooms');
    // "Plan a meeting": the form with no room chosen, all nine to choose from.
    await page.getByTestId('calendar-plan').click();
    await expect(bookPick(page)).toHaveCount(9);
    await bookPick(page).first().scrollIntoViewIfNeeded();
    await shot('13-booking-rooms');
    await closePane(page);
    // Into a room, and from there the whole office.
    await page.goto('/?to=room:39');
    await expect(conversationCard(page)).toBeVisible({ timeout: 30_000 });
    await closePane(page);
    await showWholeOffice(page);
    await expect.poll(() => lodOf(page)).toBe('overview');
    await shot('14-whole-office-from-a-room');
  });
}

/** Signs in with the development login, as the page itself or the way the Teams app opens the office (`?inTeams=1`). */
async function enter(page: Page, name: string, inTeams: boolean): Promise<void> {
  if (!inTeams) { await signIn(page, name); return; }
  // No Teams answers here, so the page offers the sign-in of the tests after it has asked.
  await page.goto('/?inTeams=1');
  await expect(signInField(page)).toBeVisible({ timeout: 30_000 });
  await signInField(page).fill(name);
  await page.getByTestId('signin-enter').click();
  await expectInOffice(page);
  await expectFirstVisit(page);
  await dismissFirstVisit(page);
}
