import type { Page } from '@playwright/test';
import { check, checkBoth, summary } from './axe.ts';
import { fakeTeams, morning, sampleDay } from './teams.ts';
import { bookingForm, closeRoomDetails, conversationCard, dialog, expect, forceTheme, lookUp, manage, manageMember, memberCard, openBooking, openInvite, openMessages, openOutfit, openPeople, openRoomDetails, openRooms, openSettings, openShortcuts, openToday, peoplePane, replayFirstVisit, roomDetails, roomEntry, roomsPane, settingsView, signIn, signInField, signInOwner, talkAction, test, walkOver } from './office.ts';

test.afterAll(() => { console.log(summary()); });

test.describe('accessibility: no findings', () => {
  test('sign-in card', async ({ page }, testInfo) => {
    await page.goto('/');
    await expect(signInField(page)).toBeVisible();
    await checkBoth(page, testInfo, 'the sign-in card');
  });

  test('office with the people panel and the card of a person', async ({ page, who, join }, testInfo) => {
    await signIn(page, who('Ada'));
    const bo = await join('Bo');
    const row = await lookUp(page, bo.name);
    await checkBoth(page, testInfo, 'the office with the people panel');
    await row.click();
    await expect(memberCard(page)).toBeVisible();
    await checkBoth(page, testInfo, 'the card of a person');
  });

  test('list of rooms and people', async ({ page, who, join }, testInfo) => {
    await signIn(page, who('Ada'));
    const bo = await join('Bo');
    await openRooms(page);
    await expect(roomsPane(page).getByTestId('place-person').filter({ hasText: bo.name })).toBeVisible();
    await checkBoth(page, testInfo, 'the list of rooms and people');
    await page.setViewportSize({ width: 380, height: 720 });
    await checkBoth(page, testInfo, 'the list of rooms and people, narrow');
  });

  test('conversation card', async ({ page, who, join, tr }, testInfo) => {
    const ada = who('Ada');
    await signIn(page, ada);
    const bo = await join('Bo');
    await walkOver(bo.page, ada, tr);
    const card = conversationCard(page);
    await expect(talkAction(page)).toBeVisible();
    await checkBoth(page, testInfo, 'the conversation card');

    // And with the notice it shows when the meeting could not be opened.
    await talkAction(page).click();
    await expect(card.getByRole('alert')).toBeVisible();
    await checkBoth(page, testInfo, 'the conversation card with a notice');
  });

  test('the high contrast theme of Teams', async ({ page, who, join, tr }, testInfo) => {
    const ada = who('Ada');
    await signIn(page, ada);
    const bo = await join('Bo');
    await walkOver(bo.page, ada, tr);
    await expect(talkAction(page)).toBeVisible();
    // The theme Teams asks for is named on the root element. Set here the way the page sets it inside Teams.
    await forceTheme(page, 'contrast');
    await check(page, testInfo, 'the office with a conversation, high contrast');
    await openRooms(page);
    await check(page, testInfo, 'the list of rooms and people, high contrast');
    await openSettings(page);
    await check(page, testInfo, 'the settings, high contrast');
    await page.keyboard.press('Escape');
    await expect(settingsView(page)).toHaveCount(0);
    await replayFirstVisit(page);
    await check(page, testInfo, 'the first visit, high contrast');
  });

  for (const [name, open] of [
    ['outfit', (page: Page) => openOutfit(page)],
    ['settings', (page: Page) => openSettings(page)],
    ['catalogue, figures', async (page: Page) => { await (await openSettings(page, 'help')).getByTestId('open-catalogue').click(); await expect(page.locator('[data-tab="avatars"]')).toBeVisible(); return dialog(page); }],
    ['catalogue, furniture', async (page: Page) => { await (await openSettings(page, 'help')).getByTestId('open-catalogue').click(); await page.locator('[data-tab="Desks"]').click(); await expect(page.getByTestId('piece').first()).toBeVisible(); return dialog(page); }],
    ['keyboard shortcuts', (page: Page) => openShortcuts(page)],
    ['recent messages', (page: Page) => openMessages(page)],
    ['invite a guest', async (page: Page) => { const view = await openInvite(page); await page.getByTestId('invite-create').click(); await expect(page.getByTestId('invite-link')).toBeVisible(); return view; }],
  ] as const) {
    test(`dialog: ${name}`, async ({ page, who }, testInfo) => {
      await signIn(page, who('Ada'));
      await expect(await open(page)).toBeVisible();
      await checkBoth(page, testInfo, `the dialog "${name}"`);
    });
  }

  test('what owners look after: every part of the dialog, its questions, wide, narrow and in high contrast', async ({ page, join }, testInfo) => {
    const bo = await join('Bo');
    await signInOwner(page);
    // Something in every list: an invitation, and its link while it is shown.
    await manage(page, 'guests');
    await page.getByTestId('manage-invite-create').click();
    await expect(page.getByTestId('manage-invite-link')).toBeVisible();
    await expect(page.getByTestId('manage-invite').first()).toBeVisible();
    await checkBoth(page, testInfo, 'manage the office: guests and invitations, with a new link');
    await page.getByTestId('invite-another').click();
    await checkBoth(page, testInfo, 'manage the office: guests and invitations');

    await manage(page, 'desks');
    await page.getByTestId('desk-member').selectOption({ label: bo.name });
    await expect(page.getByTestId('desk-assign').first()).toBeVisible();
    await checkBoth(page, testInfo, 'manage the office: desks');
    await page.getByTestId('desk-pick').click();
    await expect(page.getByTestId('picking')).toBeVisible();
    await checkBoth(page, testInfo, 'choosing a desk on the map');
    await page.getByTestId('picking-cancel').click();

    const log = await manage(page, 'log');
    await expect(log.getByTestId('log-entry').first()).toBeVisible();
    await checkBoth(page, testInfo, 'manage the office: activity log');

    const row = await manageMember(page, bo.name);
    await checkBoth(page, testInfo, 'manage the office: members');
    await page.setViewportSize({ width: 380, height: 720 });
    await checkBoth(page, testInfo, 'manage the office: members, narrow');
    await page.setViewportSize({ width: 1280, height: 800 });

    await row.getByTestId('member-remove').click();
    await expect(page.getByTestId('confirm-yes')).toBeVisible();
    await checkBoth(page, testInfo, 'the question before removing a member');
    await page.getByTestId('confirm-no').click();
    await (await manageMember(page, bo.name)).getByTestId('member-block').click();
    await checkBoth(page, testInfo, 'the question before blocking a member');
    await page.getByTestId('confirm-yes').click();
    await expect(bo.page.getByTestId('ended')).toHaveAttribute('data-reason', 'blocked');
    await checkBoth(bo.page, testInfo, 'the end screen of someone who was blocked');

    const blocked = await manage(page, 'blocked');
    await expect(blocked.getByTestId('manage-block').filter({ hasText: bo.name })).toBeVisible();
    await checkBoth(page, testInfo, 'manage the office: blocked');
    await forceTheme(page, 'contrast');
    await check(page, testInfo, 'manage the office: blocked, high contrast');
    await manage(page, 'members');
    await check(page, testInfo, 'manage the office: members, high contrast');
    await manage(page, 'desks');
    await check(page, testInfo, 'manage the office: desks, high contrast');
    await forceTheme(page, null);

    // Put back: the block is lifted.
    await manage(page, 'blocked');
    await blocked.getByTestId('manage-block').filter({ hasText: bo.name }).getByTestId('block-lift').click();
    await expect(blocked.getByTestId('manage-block').filter({ hasText: bo.name })).toHaveCount(0);
    await checkBoth(page, testInfo, 'manage the office: blocked, with or without others');
  });

  test('one\'s own account: the settings with everything in them, deleting the account, and the end of it', async ({ page, who, tr }, testInfo) => {
    // No Teams in this office. The page is told that it sends notifications, to see the switch.
    await page.route('**/api/me', async route => {
      if (route.request().method() !== 'GET') return route.fallback();
      const res = await route.fetch();
      if (res.status() !== 200) return route.fulfill({ response: res });
      return route.fulfill({ response: res, json: { ...await res.json(), notifications: { available: true, enabled: true } } });
    });
    await signIn(page, who('Ada'));
    await openSettings(page, 'notifications');
    await expect(page.getByTestId('notifications')).toBeVisible();
    await checkBoth(page, testInfo, 'the settings with notifications and the account');
    await page.setViewportSize({ width: 380, height: 720 });
    await checkBoth(page, testInfo, 'the settings, narrow');
    await openSettings(page, 'account');
    await page.getByTestId('delete-account').click();
    await expect(page.getByTestId('delete-word')).toBeVisible();
    await checkBoth(page, testInfo, 'deleting the account, narrow');
    await page.setViewportSize({ width: 1280, height: 800 });
    await checkBoth(page, testInfo, 'deleting the account');
    await page.getByTestId('delete-word').fill(tr('account.delete.word'));
    await page.getByTestId('delete-confirm').click();
    await expect(page.getByTestId('ended')).toHaveAttribute('data-reason', 'deleted');
    await checkBoth(page, testInfo, 'the end screen after deleting the account');
  });

  test('the people list, by presence and by team', async ({ page, who, join }, testInfo) => {
    await signIn(page, who('Ada'));
    await join('Bo');
    await expect((await openPeople(page)).locator('[data-section="present"]')).toBeVisible();
    await checkBoth(page, testInfo, 'the people list by presence');
    await page.getByTestId('roster-by-team').click();
    await expect(peoplePane(page).locator('[data-section="team"]').first()).toBeVisible();
    await checkBoth(page, testInfo, 'the people list by team');
  });

  test('rooms with their bookings: the list, a room, booking one, the calendar, the card of a room', async ({ page, who }, testInfo) => {
    await morning(page);
    const fake = await fakeTeams(page, sampleDay());
    await signIn(page, who('Ada'));
    await openRooms(page);
    const blue = roomEntry(page, 5);
    await expect(blue.getByTestId('place-booking')).toBeVisible();
    await checkBoth(page, testInfo, 'the list of rooms with bookings and a real room');

    await openRoomDetails(page, 5);
    await expect(roomDetails(page).getByTestId('room-booking').first()).toBeVisible();
    await checkBoth(page, testInfo, 'a room with its bookings');
    await closeRoomDetails(page);
    await openRoomDetails(page, 50);
    await expect(roomDetails(page).getByTestId('room-real')).toBeVisible();
    await checkBoth(page, testInfo, 'a room that also exists on site');
    await closeRoomDetails(page);

    const d = await openBooking(page, 5);
    await expect(d.getByTestId('book-taken')).toBeVisible();
    await checkBoth(page, testInfo, 'booking a room');
    // With everything it can say at once: a clash, someone invited, what is missing.
    await d.getByTestId('book-start').fill('14:30');
    await expect(d.getByTestId('book-clash')).not.toBeEmpty();
    await d.getByTestId('book-invite').fill('zzz nobody');
    // (The form proposes the name of the room as the subject: taken out, so that something is missing.)
    await d.getByTestId('book-subject').fill('');
    await d.getByTestId('book-submit').click();
    await expect(d.locator('[data-testid="book-error"][data-problem="subject"]')).toBeVisible();
    await checkBoth(page, testInfo, 'booking a room, with a clash and a missing subject');
    await d.getByTestId('book-subject').fill('Design-Review');
    await d.getByTestId('book-submit').click();
    await expect(d.locator('[data-testid="book-error"][data-problem="room_taken"]')).toBeVisible();
    await checkBoth(page, testInfo, 'booking a room, refused by the office');
    await page.setViewportSize({ width: 380, height: 720 });
    await checkBoth(page, testInfo, 'booking a room, narrow');
    await page.setViewportSize({ width: 320, height: 640 });
    await checkBoth(page, testInfo, 'booking a room, at 320 pixels');
    await page.setViewportSize({ width: 1280, height: 800 });
    // The theme Teams asks for is named on the root element. Set here the way the page sets it inside Teams.
    await forceTheme(page, 'contrast');
    await check(page, testInfo, 'booking a room, high contrast');
    await forceTheme(page, null);
    await d.getByTestId('book-cancel').click();

    // A room that is not linked offers no "Book room" (room 6 here), so the form cannot be opened with it.
    await expect(roomEntry(page, 6).getByTestId('place-book')).toHaveCount(0);
    // The sentence is still said when the office refuses a room as not linked: a linked room, and the office answers so.
    fake.refuse = { status: 409, body: { code: 'room_not_linked' } };
    const unlinked = await openBooking(page, 41);
    await unlinked.getByTestId('book-submit').click();
    await expect(unlinked.locator('[data-testid="book-error"][data-problem="room_not_linked"]')).toBeVisible();
    await checkBoth(page, testInfo, 'booking a room that is not linked');
    fake.refuse = null;
    await unlinked.getByTestId('book-cancel').click();

    await openToday(page);
    await expect(page.getByTestId('calendar-room')).toBeVisible();
    await checkBoth(page, testInfo, 'the calendar with a room and "plan a meeting"');

    // In the room where a booked meeting runs, and then with talking switched off for the office.
    await openRooms(page);
    await blue.getByTestId('place-go').click();
    // The deck says that the room is booked; the person of this test is not among the invited, and it says that too.
    await expect(conversationCard(page).getByRole('status').filter({ hasText: /\d/ })).toBeVisible({ timeout: 30_000 });
    await checkBoth(page, testInfo, 'the card of a room with a booked meeting running');
    fake.space('teamsMeetings', false);
    await expect(conversationCard(page).locator('[data-notice="off"]')).toBeVisible();
    await checkBoth(page, testInfo, 'the card of a room with talking in Teams switched off');
    await page.setViewportSize({ width: 380, height: 720 });
    await checkBoth(page, testInfo, 'the card of a room with a booking, narrow');
    await page.setViewportSize({ width: 1280, height: 800 });
    await forceTheme(page, 'contrast');
    await openRooms(page);
    await expect(blue).toBeVisible();
    await check(page, testInfo, 'the list of rooms with bookings and the card of a room, high contrast');
    await openRoomDetails(page, 5);
    await check(page, testInfo, 'a room with its bookings, high contrast');
  });

  test('settings where the organisation decides about Teams', async ({ page, who }, testInfo) => {
    await fakeTeams(page, { consent: 'organisation' });
    await signIn(page, who('Ada'));
    await expect((await openSettings(page, 'teams')).getByTestId('settings-teams-org')).toBeVisible();
    await checkBoth(page, testInfo, 'the settings, Teams decided by the organisation');
    await page.setViewportSize({ width: 380, height: 720 });
    await checkBoth(page, testInfo, 'the settings, Teams decided by the organisation, narrow');
  });

  test('what owners decide for everyone, and the rooms with their mailboxes', async ({ page }, testInfo) => {
    await signInOwner(page);
    const body = await manage(page, 'office');
    await expect(body.getByTestId('office-switch')).toHaveCount(8);
    await checkBoth(page, testInfo, 'manage the office: Teams for everyone');
    await body.locator('[data-switch="teamsCalendar"]').getByRole('switch').click();
    await expect(page.getByTestId('confirm-yes')).toBeVisible();
    await checkBoth(page, testInfo, 'the question before switching something off for everyone');
    await page.getByTestId('confirm-no').click();
    await page.setViewportSize({ width: 380, height: 720 });
    await checkBoth(page, testInfo, 'manage the office: Teams for everyone, narrow');
    await page.setViewportSize({ width: 1280, height: 800 });

    const rooms = await manage(page, 'rooms');
    await expect(rooms.getByTestId('manage-room').first()).toBeVisible();
    const line = rooms.locator('[data-testid="manage-room"][data-room="5"]');
    await line.getByTestId('room-mailbox').fill('no address');
    await line.getByTestId('room-save').click();
    await expect(line.getByTestId('room-mailbox-wrong')).toBeVisible();
    await checkBoth(page, testInfo, 'manage the office: rooms, with an address that is none');
    await page.setViewportSize({ width: 380, height: 720 });
    await checkBoth(page, testInfo, 'manage the office: rooms, narrow');
    await page.setViewportSize({ width: 320, height: 640 });
    await checkBoth(page, testInfo, 'manage the office: rooms, at 320 pixels');
    await page.setViewportSize({ width: 1280, height: 800 });
    await forceTheme(page, 'contrast');
    await check(page, testInfo, 'manage the office: rooms, high contrast');
    await manage(page, 'office');
    await check(page, testInfo, 'manage the office: Teams for everyone, high contrast');
  });
});
