import type { Page } from '@playwright/test';
import { ROOM } from './rooms.ts';
import { agendaRows, bookPick, bookingForm, closeRoomDetails, conversationCard, dismissFirstVisit, expect, expectBookingClosed, expectFirstVisit, expectInOffice, expectNoFirstVisit, expectToast, lookUp, manage, meetingMark, openBooking, openRoomDetails, openRooms, openSettings, openToday, paneToggle, question, roomDetails, roomEntry, roomsPane, settingsView, signIn, signInField, signInOwner, talkAction, test, toast, walkOver } from './office.ts';
import { fakeTeams, morning, todayAt, type BookingItem } from './teams.ts';

/**
 * What the organisation decides about Teams for everyone, rooms without a limit, rooms that also
 * exist on site, and meetings booked in a room. The test office has no Microsoft Teams: what Teams
 * would add is put in by `fakeTeams` (teams.ts), and everything else is the real test office.
 */

const BLUE = 5, BOARD = 40, HH = 50;
const room = roomEntry;
const memberIdOf = (page: Page): Promise<string> => page.evaluate(async () => (await (await fetch('/api/me')).json()).memberId);
const clock = (lang: string, h: number, m: number) => (lang === 'de' ? `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}` : `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`);
const booking = (id: string, subject: string, start: string, end: string, more: Partial<BookingItem> = {}): BookingItem => ({ id, subject, start, end, organiserName: 'Greta Muster', organiserMemberId: null, online: true, ...more });
const dateOf = (day = 0) => { const d = new Date(); d.setDate(d.getDate() + day); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

test.describe('the organisation decides about Teams for everyone', () => {
  test('nobody is asked, and nothing can be disconnected', async ({ page, who, tr }) => {
    await fakeTeams(page, { consent: 'organisation' });
    await signIn(page, who('Ada'));
    await expect(page.getByTestId('teams-offer')).toHaveCount(0);
    const settings = await openSettings(page, 'teams');
    const org = settings.getByTestId('settings-teams-org');
    await expect(org).toContainText(tr('settings.teams.org'));
    await expect(org.locator('[data-covers]')).toHaveCount(8);
    await expect(org).toContainText(tr('settings.teams.covers.teamsCalendar'));
    await expect(settings.getByRole('button', { name: tr('settings.teams.disconnect'), exact: true })).toHaveCount(0);
    await expect(settings.getByTestId('teams-connect')).toHaveCount(0);
  });

  test('where each person decides, the settings still connect and disconnect', async ({ page, who, tr }) => {
    await fakeTeams(page, { consent: 'personal' });
    await signIn(page, who('Ada'));
    const settings = await openSettings(page, 'teams');
    await expect(settings.getByTestId('settings-teams-org')).toHaveCount(0);
    await expect(settings.getByRole('button', { name: tr('settings.teams.disconnect'), exact: true })).toBeVisible();
  });

  test('inside Teams the card that asks does not come, and the first visit starts at once', async ({ page, who }) => {
    test.slow();
    await fakeTeams(page, { consent: 'organisation', connected: false, choice: 'unset' });
    // "?inTeams=1" is how the Teams app opens the office. No Teams answers here, so the page offers the sign-in of the tests.
    await page.goto('/?inTeams=1');
    await expect(signInField(page)).toBeVisible({ timeout: 30_000 });
    await signInField(page).fill(who('Ada'));
    await page.getByTestId('signin-enter').click();
    await expectInOffice(page);
    await expectFirstVisit(page);
    await expect(page.getByTestId('teams-offer')).toHaveCount(0);
    await dismissFirstVisit(page);
    await expect(page.getByTestId('teams-offer')).toHaveCount(0);
  });

  test('inside Teams, where each person decides, the card still asks first', async ({ page, who }) => {
    test.slow();
    await fakeTeams(page, { consent: 'personal', connected: false, choice: 'unset' });
    await page.goto('/?inTeams=1');
    await expect(signInField(page)).toBeVisible({ timeout: 30_000 });
    await signInField(page).fill(who('Ada'));
    await page.getByTestId('signin-enter').click();
    await expectInOffice(page);
    await expect(page.getByTestId('teams-offer')).toBeVisible();
    await expectNoFirstVisit(page);
  });
});

test.describe('what the owners switch off is gone for everyone, at once', () => {
  test('the Teams status next to a name', async ({ page, who, join, tr }) => {
    const fake = await fakeTeams(page);
    await signIn(page, who('Ada'));
    const bo = await join('Bo');
    fake.member(await memberIdOf(bo.page), 'teamsNote', 'call');
    const row = await lookUp(page, bo.name);
    await expect(row).toContainText(tr('status.teams.call'));
    fake.space('teamsPresence', false);
    await expect(row).not.toContainText(tr('status.teams.call'));
    fake.space('teamsPresence', true);
    await expect(row).toContainText(tr('status.teams.call'));
  });

  test('the calendar and the bookings of rooms', async ({ page, who, tr }) => {
    await morning(page);
    const fake = await fakeTeams(page, { bookable: [BLUE], bookings: { [BLUE]: [booking('b1', 'Sprint planning', todayAt(14), todayAt(15))] } });
    await signIn(page, who('Ada'));
    await openToday(page);
    await expect(page.getByTestId('calendar-plan')).toHaveText(tr('cal.plan'));
    fake.space('teamsCalendar', false);
    // The open panel goes, and so does the way to it.
    await expect(page.getByTestId('calendar-plan')).toHaveCount(0);
    await expect(paneToggle(page, 'today')).toHaveCount(0);
    await openRooms(page);
    await expect(room(page, BLUE)).toBeVisible();
    await expect(room(page, BLUE).getByTestId('place-book')).toHaveCount(0);
    await expect(room(page, BLUE).getByTestId('place-booking')).toHaveCount(0);
    fake.space('teamsCalendar', true);
    await expect(paneToggle(page, 'today')).toBeVisible();
    await expect(room(page, BLUE).getByTestId('place-book')).toBeVisible();
    await expect(room(page, BLUE).getByTestId('place-booking')).toContainText('Sprint planning');
  });

  test('talking in Teams', async ({ page, who, join, tr }) => {
    const fake = await fakeTeams(page);
    const ada = who('Ada');
    await signIn(page, ada);
    const bo = await join('Bo');
    await walkOver(bo.page, ada, tr);
    await expect(talkAction(page)).toBeVisible();
    fake.space('teamsMeetings', false);
    await expect(talkAction(page)).toHaveCount(0);
    await expect(conversationCard(page).locator('[data-notice="off"]')).toHaveText(tr('talk.notice.off'));
    fake.space('teamsMeetings', true);
    await expect(talkAction(page)).toBeVisible();
    await expect(conversationCard(page).locator('[data-notice="off"]')).toHaveCount(0);
  });

  test('who is in a meeting', async ({ page, who, join }) => {
    const fake = await fakeTeams(page);
    await signIn(page, who('Ada'));
    const bo = await join('Bo');
    fake.member(await memberIdOf(bo.page), 'inMeeting', `room:${BOARD}`);
    const row = await lookUp(page, bo.name);
    await expect(meetingMark(row)).toBeVisible();
    fake.space('meetingDisplay', false);
    await expect(meetingMark(row)).toHaveCount(0);
    fake.space('meetingDisplay', true);
    await expect(meetingMark(row)).toBeVisible();
  });

  test('notifications in Teams', async ({ page, who }) => {
    const fake = await fakeTeams(page);
    await signIn(page, who('Ada'));
    // The switch and the sentence about what the organisation switched on: one page in the old dialog, two sections of the full view.
    await expect((await openSettings(page, 'notifications')).getByTestId('notifications')).toBeVisible();
    await expect((await openSettings(page, 'teams')).locator('[data-covers="teamsNotifications"]')).toHaveCount(1);
    fake.space('teamsNotifications', false);
    // The sentence follows, and so does the switch.
    await expect(settingsView(page).locator('[data-covers="teamsNotifications"]')).toHaveCount(0);
    await expect(settingsView(page).locator('[data-covers]')).toHaveCount(7);
    await expect(settingsView(page).getByTestId('full-nav-notifications')).toHaveCount(0);
    await expect(settingsView(page).getByTestId('notifications')).toHaveCount(0);
  });

  test('owners switch it in "Manage the office", and are asked both ways', async ({ page, tr }) => {
    await signInOwner(page);
    const body = await manage(page, 'office');
    const line = body.locator('[data-switch="teamsMeetings"]');
    await expect(body.getByTestId('office-switch')).toHaveCount(8);
    await expect(line).toContainText(tr('office.switch.teamsMeetings.text'));
    await expect(line).toHaveAttribute('data-on', 'true');
    try {
      await line.getByRole('switch').click();
      // Asked first: nothing changed yet.
      await expect(question(page)).toContainText(tr('office.switch.teamsMeetings.off.title'));
      await expect(question(page)).toContainText(tr('office.switch.teamsMeetings.off.text'));
      await page.getByTestId('confirm-no').click();
      await expect(line).toHaveAttribute('data-on', 'true');
      await line.getByRole('switch').click();
      await page.getByTestId('confirm-yes').click();
      await expectToast(page, tr('office.switch.done.off', { what: tr('office.switch.teamsMeetings') }));
      await expect(line).toHaveAttribute('data-on', 'false');
      // Switching on is asked about as well.
      await line.getByRole('switch').click();
      await expect(question(page)).toContainText(tr('office.switch.teamsMeetings.on.title'));
      await page.getByTestId('confirm-yes').click();
      await expectToast(page, tr('office.switch.done.on', { what: tr('office.switch.teamsMeetings') }));
      await expect(line).toHaveAttribute('data-on', 'true');
    } finally {
      // Whatever happened, the test office is left as it was.
      await page.evaluate(() => fetch('/api/admin/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ teamsMeetings: true }) }));
    }
  });
});

test.describe('rooms', () => {
  test('have no limit: a number of people, and never "of"', async ({ page, who, join, tr }) => {
    await signIn(page, who('Ada'));
    await openRooms(page);
    await expect(room(page, BOARD).getByTestId('place-count')).toHaveText(tr('places.room.empty'));
    const bo = await join('Bo');
    await openRooms(bo.page);
    await room(bo.page, BOARD).getByTestId('place-go').click();
    await expect(room(page, BOARD).getByTestId('place-count')).toHaveText(tr('places.room.count', { count: 1 }), { timeout: 30_000 });
    for (const count of await roomsPane(page).getByTestId('place-count').allTextContents()) expect(count).not.toMatch(/\d\s*(\/|of|von)\s*\d/);
    // Nor where the room is looked at.
    await openRoomDetails(page, BOARD);
    await expect(roomDetails(page).getByTestId('room-detail')).toContainText(tr('places.room.count', { count: 1 }));
    await expect(roomDetails(page)).not.toContainText(/\d\s*(\/|of|von)\s*\d/);
  });

  test('a room that also exists on site is marked, in the list and where it is looked at', async ({ page, who, tr }) => {
    await signIn(page, who('Ada'));
    await openRooms(page);
    await expect(room(page, HH)).toContainText(ROOM.hh);
    await expect(room(page, HH).getByRole('img', { name: tr('room.real'), exact: true })).toBeVisible();
    await expect(room(page, BLUE).getByRole('img', { name: tr('room.real'), exact: true })).toHaveCount(0);
    await openRoomDetails(page, HH);
    await expect(roomDetails(page).getByTestId('room-real')).toHaveText(tr('room.real'));
    await expect(roomDetails(page)).toContainText(tr('room.real.text'));
    await closeRoomDetails(page);
    await openRoomDetails(page, BLUE);
    await expect(roomDetails(page).getByTestId('room-detail')).toBeVisible();
    await expect(roomDetails(page).getByTestId('room-real')).toHaveCount(0);
  });

  test('show what is booked: now and next in the list, the day where the room is looked at', async ({ page, who, tr, lang }) => {
    await morning(page);
    await fakeTeams(page, {
      bookable: [BLUE, HH],
      bookings: {
        [BLUE]: [booking('b1', 'Standup', todayAt(9, 45), todayAt(10, 30)), booking('b2', 'Sprint planning', todayAt(14), todayAt(15)), booking('b3', 'Retro', todayAt(9, 0, 1), todayAt(10, 0, 1))],
        [HH]: [booking('h1', 'Board', todayAt(16), todayAt(17, 30))],
      },
    });
    await signIn(page, who('Ada'));
    await openRooms(page);
    const now = room(page, BLUE).getByTestId('place-booking');
    await expect(now).toHaveAttribute('data-current', 'true');
    await expect(now).toHaveText(tr('room.line.now', { subject: 'Standup', time: clock(lang, 10, 30) }));
    const next = room(page, HH).getByTestId('place-booking');
    await expect(next).toHaveAttribute('data-current', 'false');
    await expect(next).toHaveText(tr('room.line.next', { subject: 'Board', time: clock(lang, 16, 0) }));
    // A room nothing is booked in says nothing.
    await expect(room(page, BOARD).getByTestId('place-booking')).toHaveCount(0);

    await openRoomDetails(page, BLUE);
    const rows = roomDetails(page).getByTestId('room-booking');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toHaveAttribute('data-running', 'true');
    await expect(rows.nth(0)).toContainText(tr('cal.now'));
    await expect(rows.nth(1)).toContainText('Sprint planning');
    await expect(rows.nth(1)).toContainText(tr('cal.range', { start: clock(lang, 14, 0), end: clock(lang, 15, 0) }));
    await expect(rows.nth(1)).toContainText(tr('room.by', { name: 'Greta Muster' }));
    // Tomorrow's stands apart, with its day.
    await expect(roomDetails(page)).toContainText(tr('room.later'));
    await expect(rows.nth(2)).toContainText('Retro');
    // Joining is for who stands in the room, cancelling for who booked it: neither here.
    await expect(roomDetails(page).getByTestId('room-join')).toHaveCount(0);
    await expect(roomDetails(page).getByTestId('room-cancel')).toHaveCount(0);
  });

  test('the calendar names the room of an entry and leads there', async ({ page, who, tr }) => {
    await morning(page);
    await fakeTeams(page, {
      bookable: [BLUE],
      calendar: [
        { subject: 'Sprint planning', start: todayAt(14), end: todayAt(15), allDay: false, joinUrl: null, location: `${ROOM.blue} (room mailbox)`, roomAreaId: BLUE },
        { subject: 'Lunch', start: todayAt(12), end: todayAt(13), allDay: false, joinUrl: null, location: 'Canteen', roomAreaId: null },
      ],
    });
    await signIn(page, who('Ada'));
    await openToday(page);
    const rows = agendaRows(page);
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText('Canteen');
    await expect(rows.nth(0).getByTestId('calendar-go')).toHaveCount(0);
    await expect(rows.nth(1).getByTestId('calendar-room')).toHaveText(tr('cal.inRoom', { room: ROOM.blue }));
    await rows.nth(1).getByTestId('calendar-go').click();
    await expectToast(page, tr('places.going', { room: ROOM.blue }));
    // "Plan a meeting" opens the dialog with no room chosen yet.
    await page.getByTestId('calendar-plan').click();
    await expect(bookingForm(page).getByTestId('book-room')).toHaveAttribute('data-room', '');
    await expect(bookPick(page).and(page.locator('[aria-checked="true"]'))).toHaveCount(0);
    await bookingForm(page).getByTestId('book-subject').fill('x');
    await bookingForm(page).getByTestId('book-submit').click();
    await expect(bookingForm(page).locator('[data-testid="book-error"][data-problem="room"]')).toHaveText(tr('book.error.room'));
  });
});

test.describe('booking a room', () => {
  async function fillIn(page: Page, subject: string, start: string) {
    const d = bookingForm(page);
    await d.getByTestId('book-subject').fill(subject);
    await d.getByTestId('book-date').fill(dateOf());
    await d.getByTestId('book-start').fill(start);
    return d;
  }

  test('with day, times, subject and people, and the booking shows on the room', async ({ page, who, join, tr, lang }) => {
    await morning(page);
    const fake = await fakeTeams(page, { bookable: [BLUE, HH], bookings: { [BLUE]: [booking('b1', 'Standup', todayAt(9, 45), todayAt(10, 30))] } });
    await signIn(page, who('Ada'));
    const bo = await join('Bo');
    const d = await openBooking(page, BLUE);
    await expect(d).toContainText(tr('book.title'));
    // The room it was opened for, the next half hour, for half an hour.
    await expect(d.getByTestId('book-room')).toHaveAttribute('data-room', String(BLUE));
    await expect(bookPick(page, BLUE)).toHaveAttribute('aria-checked', 'true');
    await expect(d.getByTestId('book-date')).toHaveValue(dateOf());
    await expect(d.getByTestId('book-start')).toHaveValue('10:30');
    await expect(d.getByTestId('book-end')).toHaveValue('11:00');
    await expect(d.getByTestId('book-length-30')).toHaveAttribute('aria-pressed', 'true');
    // Every room is on the list, and only those that are linked can be chosen.
    await expect(bookPick(page)).toHaveCount(9);
    await expect(d.locator('[data-testid="book-pick"][data-free="true"]')).toHaveCount(2);
    await expect(d.locator('[data-testid="book-pick"][data-free="false"]').first()).toHaveAttribute('aria-disabled', 'true');
    // What is booked that day stands there before anything is sent.
    await expect(d.getByTestId('book-taken')).toContainText('Standup');

    await fillIn(page, 'Sprint planning', '14:00');
    await expect(d.getByTestId('book-end')).toHaveValue('14:30');
    await d.getByTestId('book-length-45').click();
    await expect(d.getByTestId('book-end')).toHaveValue('14:45');
    await expect(d.getByTestId('book-length-45')).toHaveAttribute('aria-pressed', 'true');
    await d.getByTestId('book-invite').fill(bo.name);
    await d.getByTestId('book-match').first().click();
    await expect(d.getByTestId('book-invited')).toContainText(bo.name);
    await d.getByTestId('book-submit').click();

    await expectToast(page, tr('book.done', { room: ROOM.blue, subject: 'Sprint planning', time: clock(lang, 14, 0) }));
    await expectBookingClosed(page);
    // Sent as moments in time, not as times of day: the office and Outlook are in no zone of the page.
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0]).toEqual({ areaId: BLUE, body: { start: todayAt(14), end: todayAt(14, 45), subject: 'Sprint planning', attendees: [await memberIdOf(bo.page)] } });
    // The room has it: in what is booked there, to cancel for who booked it.
    await openRoomDetails(page, BLUE);
    const mine = roomDetails(page).getByTestId('room-booking').filter({ hasText: 'Sprint planning' });
    await expect(mine).toContainText(tr('cal.range', { start: clock(lang, 14, 0), end: clock(lang, 14, 45) }));
    await mine.getByTestId('room-cancel').click();
    await expect(question(page)).toContainText(tr('room.cancel.title', { subject: 'Sprint planning' }));
    await page.getByTestId('confirm-yes').click();
    await expectToast(page, tr('room.cancelled', { subject: 'Sprint planning' }));
    await expect(roomDetails(page).getByTestId('room-booking').filter({ hasText: 'Sprint planning' })).toHaveCount(0);
    expect(fake.booked(BLUE).map(b => b.subject)).toEqual(['Standup']);
  });

  test('a time the room is taken at is said before sending, and again by the office', async ({ page, who, tr, lang }) => {
    await morning(page);
    const fake = await fakeTeams(page, { bookable: [BLUE], bookings: { [BLUE]: [booking('b2', 'Sprint planning', todayAt(14), todayAt(15))] } });
    await signIn(page, who('Ada'));
    const d = await openBooking(page, BLUE);
    await fillIn(page, 'Design review', '14:30');
    await expect(d.getByTestId('book-clash')).toHaveText(tr('book.clash', { start: clock(lang, 14, 0), end: clock(lang, 15, 0), subject: 'Sprint planning' }));
    await expect(d.getByTestId('book-strip-mine')).toHaveAttribute('data-clash', 'true');
    await expect(d.getByTestId('book-taken').locator('[data-clash="true"]')).toContainText('Sprint planning');
    // Sent all the same (the page may know less than the office), the office says no, with the time.
    await d.getByTestId('book-submit').click();
    await expect(d.locator('[data-testid="book-error"][data-problem="room_taken"]')).toHaveText(tr('book.error.room_taken.at', { start: clock(lang, 14, 0), end: clock(lang, 15, 0) }));
    await expect(d.getByTestId('book-form')).toBeVisible();
    // Another time, and it goes through.
    await d.getByTestId('book-start').fill('15:00');
    await expect(d.getByTestId('book-clash')).toBeEmpty();
    await expect(d.locator('[data-testid="book-error"]')).toHaveCount(0);
    await d.getByTestId('book-submit').click();
    await expectToast(page, tr('book.done', { room: ROOM.blue, subject: 'Design review', time: clock(lang, 15, 0) }));
    expect(fake.sent).toHaveLength(2);
  });

  test('a room that is not linked to Outlook cannot be chosen in the form, and what the form lacks is said at the field', async ({ page, who, tr }) => {
    await morning(page);
    const fake = await fakeTeams(page, { bookable: [HH] });
    await signIn(page, who('Ada'));
    // (A room that is not linked offers no "Book room": the form is opened from one that is.)
    const d = await openBooking(page, HH);
    // Known beforehand: the office names the rooms that are linked. The other one stands in the list, and cannot be chosen.
    await expect(bookPick(page, BLUE)).toHaveAttribute('data-free', 'false');
    await expect(bookPick(page, BLUE)).toContainText(tr('book.pick.unbookable'));
    await expect(bookPick(page, BLUE)).toHaveAttribute('aria-disabled', 'true');
    // (A press on it all the same, as a person can do: `force`, because the test tool does not press what says it is off.)
    await bookPick(page, BLUE).click({ force: true });
    await expect(d.getByTestId('book-room')).toHaveAttribute('data-room', String(HH));
    await expect(d.locator('[data-testid="book-error"]')).toHaveCount(0);
    // Nothing without a subject (the name of the room stands there until it is taken out), and the focus is on what is missing.
    await expect(d.getByTestId('book-subject')).not.toHaveValue('');
    await d.getByTestId('book-subject').fill('');
    await d.getByTestId('book-submit').click();
    await expect(d.locator('[data-testid="book-error"][data-problem="subject"]')).toHaveText(tr('book.error.subject'));
    await expect(d.getByTestId('book-subject')).toBeFocused();
    await expect(d.getByTestId('book-subject')).toHaveAttribute('aria-invalid', 'true');
    expect(fake.sent).toHaveLength(0);
    // A time that has passed.
    await d.getByTestId('book-subject').fill('Too late');
    await d.getByTestId('book-start').fill('08:00');
    await d.getByTestId('book-submit').click();
    await expect(d.locator('[data-testid="book-error"][data-problem="past"]')).toHaveText(tr('book.error.past'));
    expect(fake.sent).toHaveLength(0);
    // A time that is still to come whenever the tests run: by the clock of the page it is ten past ten (`morning`), and the form judges by that clock alone.
    await d.getByTestId('book-start').fill('16:00');
    await d.getByTestId('book-submit').click();
    await expectBookingClosed(page);
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0].areaId).toBe(HH);
  });

  test('a meeting across midnight is booked into the next day', async ({ page, who, tr }) => {
    await morning(page);
    const fake = await fakeTeams(page, { bookable: [BLUE] });
    await signIn(page, who('Ada'));
    const d = await openBooking(page, BLUE);
    await fillIn(page, 'Night shift', '23:30');
    await d.getByTestId('book-end').fill('00:15');
    // An end before the beginning is a mistake until someone says it is meant: nothing is sent.
    await d.getByTestId('book-submit').click();
    await expect(d.locator('[data-testid="book-error"][data-problem="end"]')).toHaveText(tr('book.error.end'));
    expect(fake.sent).toHaveLength(0);
    await d.getByTestId('book-overnight-check').check();
    await expect(d.locator('[data-testid="book-error"]')).toHaveCount(0);
    await expect(d.getByTestId('book-overnight')).toBeVisible();
    await d.getByTestId('book-submit').click();
    await expectBookingClosed(page);
    expect(fake.sent[0].body).toMatchObject({ start: todayAt(23, 30), end: todayAt(0, 15, 1) });
    expect(tr('book.overnight', { day: 'x' })).toContain('x');
  });

  test('the length stays when the beginning moves, midnight ends the day, and a long meeting is asked about once', async ({ page, who, tr }) => {
    await morning(page);
    const fake = await fakeTeams(page, { bookable: [BLUE] });
    await signIn(page, who('Ada'));
    const d = await openBooking(page, BLUE);
    await fillIn(page, 'Workshop', '14:00');
    await d.getByTestId('book-end').fill('15:30');
    // Ninety minutes: they move with the beginning.
    await d.getByTestId('book-start').fill('16:00');
    await expect(d.getByTestId('book-end')).toHaveValue('17:30');
    // Until midnight is today, not a night.
    await d.getByTestId('book-end').fill('00:00');
    await expect(d.getByTestId('book-overnight')).toHaveCount(0);
    await expect(d.locator('[data-testid="book-error"]')).toHaveCount(0);
    // More than eight hours: asked once, sent at the second press.
    await d.getByTestId('book-start').fill('11:00');
    await d.getByTestId('book-end').fill('00:00');
    await d.getByTestId('book-submit').click();
    await expect(d.getByTestId('book-long')).toHaveText(tr('book.long', { hours: 8 }));
    await expect(d.getByTestId('book-submit')).toHaveText(tr('book.submit.long'));
    expect(fake.sent).toHaveLength(0);
    await d.getByTestId('book-submit').click();
    await expectBookingClosed(page);
    expect(fake.sent[0].body).toMatchObject({ start: todayAt(11), end: todayAt(0, 0, 1) });
  });

  test('a booking made in Outlook is cancelled there, one the room has not answered is asked for, one it declined is struck', async ({ page, who, tr }) => {
    await morning(page);
    await fakeTeams(page, { bookable: [BLUE], bookings: { [BLUE]: [
      { ...booking('o1', 'From Outlook', todayAt(11), todayAt(12)), organiserMemberId: 'self', createdHere: false },
      { ...booking('o2', 'Asked for', todayAt(13), todayAt(14)), organiserMemberId: 'self', room: 'pending' },
      { ...booking('o3', 'Turned down', todayAt(15), todayAt(16)), organiserMemberId: 'self', room: 'declined' },
      { ...booking('o4', '', todayAt(17), todayAt(18)), private: true },
    ] } });
    await signIn(page, who('Ada'));
    await openRooms(page);
    await openRoomDetails(page, BLUE);
    const rows = roomDetails(page).getByTestId('room-booking');
    await expect(rows).toHaveCount(4);
    const outlook = rows.filter({ hasText: 'From Outlook' });
    await expect(outlook.getByTestId('room-outlook')).toHaveText(tr('room.outlook'));
    await expect(outlook.getByTestId('room-cancel')).toHaveCount(0);
    const asked = rows.filter({ hasText: 'Asked for' });
    await expect(asked.getByTestId('room-asked')).toHaveText(tr('room.asked'));
    await expect(asked.getByTestId('room-cancel')).toBeVisible();
    const declined = rows.filter({ hasText: 'Turned down' });
    await expect(declined.getByTestId('room-declined')).toHaveText(tr('room.declined.mine'));
    await expect(declined.locator('s')).toHaveText('Turned down');
    await expect(declined).toHaveAttribute('data-running', 'false');
    // An entry marked private says so, not that it has no title.
    await expect(rows.nth(3)).toContainText(tr('cal.private'));
    await expect(rows.nth(3)).not.toContainText(tr('cal.noTitle'));
  });

  test('a day the office has not read shows when the room is taken at Microsoft, without details', async ({ page, who, tr, lang }) => {
    await morning(page);
    const far = (h: number) => todayAt(h, 0, 30);
    await fakeTeams(page, { bookable: [BLUE, HH], busy: [{ start: far(9), end: far(10) }] });
    await signIn(page, who('Ada'));
    const d = await openBooking(page, BLUE);
    const date = await page.evaluate(() => { const d = new Date(); d.setDate(d.getDate() + 30); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
    await d.getByTestId('book-date').fill(date);
    const taken = d.getByTestId('book-taken');
    await expect(taken.locator('[data-busy-only="true"]')).toHaveCount(1);
    await expect(taken).toContainText(tr('book.day.busy', { range: tr('cal.range', { start: clock(lang, 9, 0), end: clock(lang, 10, 0) }) }));
    await expect(d.getByTestId('book-free')).toHaveCount(0);
    // The date cannot be set beyond what the office takes.
    const max = await d.getByTestId('book-date').getAttribute('max');
    expect(Math.round((Date.parse(max!) - Date.parse(await page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }))) / 86400000)).toBe(180);
  });

  test('with the keyboard alone', async ({ page, who, tr, lang }) => {
    await morning(page);
    const fake = await fakeTeams(page, { bookable: [BLUE] });
    await signIn(page, who('Ada'));
    await openRooms(page);
    await room(page, BLUE).getByTestId('place-book').focus();
    await page.keyboard.press('Enter');
    const d = bookingForm(page);
    // The focus is on the name of the view. The subject is filled in with the name of the room, and typing in it replaces that.
    await expect(d.getByRole('heading', { level: 2 })).toBeFocused();
    for (let i = 0; i < 40 && !await d.getByTestId('book-subject').evaluate(el => el === document.activeElement); i++) await page.keyboard.press('Tab');
    await expect(d.getByTestId('book-subject')).toBeFocused();
    await expect(d.getByTestId('book-subject')).toHaveValue(ROOM.blue);
    await page.keyboard.type('Keyboard meeting');
    await expect(d.getByTestId('book-subject')).toHaveValue('Keyboard meeting');
    // Back through the rooms to the lengths, and an hour is chosen with the space bar.
    for (let i = 0; i < 40 && !await d.getByTestId('book-length-60').evaluate(el => el === document.activeElement); i++) await page.keyboard.press('Shift+Tab');
    await expect(d.getByTestId('book-length-60')).toBeFocused();
    await page.keyboard.press('Space');
    await expect(d.getByTestId('book-end')).toHaveValue('11:30');
    await expect(d.getByTestId('book-length-60')).toHaveAttribute('aria-pressed', 'true');
    // Enter in a field of the form sends it.
    await d.getByTestId('book-subject').focus();
    await page.keyboard.press('Enter');
    await expectToast(page, tr('book.done', { room: ROOM.blue, subject: 'Keyboard meeting', time: clock(lang, 10, 30) }));
    expect(fake.sent[0].body).toMatchObject({ start: todayAt(10, 30), end: todayAt(11, 30), subject: 'Keyboard meeting', attendees: [] });
    // Escape leaves the form without booking: back to the list it was opened from, with the focus inside it.
    await expectBookingClosed(page);
    await room(page, BLUE).getByTestId('place-book').focus();
    await page.keyboard.press('Enter');
    await expect(bookingForm(page).getByTestId('book-form')).toBeVisible();
    await page.keyboard.press('Escape');
    await expectBookingClosed(page);
    await expect(roomsPane(page)).toBeVisible();
    expect(await roomsPane(page).evaluate(el => el.contains(document.activeElement)), 'the focus is in the list of rooms').toBe(true);
    expect(fake.sent).toHaveLength(1);
  });

  test('in the room where a booked meeting runs, the card says so and joins it', async ({ page, who, tr, lang }) => {
    await morning(page);
    await fakeTeams(page, { bookable: [BOARD], bookings: { [BOARD]: [booking('b1', 'Sprint planning', todayAt(9, 45), todayAt(11), { invited: true })] } });
    await signIn(page, who('Ada'));
    await openRooms(page);
    await room(page, BOARD).getByTestId('place-go').click();
    await expect(conversationCard(page).getByTestId('talk-booking')).toHaveText(tr('talk.booking.now', { subject: 'Sprint planning', time: clock(lang, 11, 0) }), { timeout: 30_000 });
    await expect(talkAction(page)).toHaveAttribute('data-action', 'join');
    await expect(conversationCard(page).getByTestId('talk-uninvited')).toHaveCount(0);
    // And from the card to booking the room for later.
    await page.getByTestId('deck-more').click();
    await page.getByTestId('talk-book').click();
    await expect(bookingForm(page).getByTestId('book-room')).toHaveAttribute('data-room', String(BOARD));
    await expect(bookingForm(page).getByTestId('book-taken')).toContainText('Sprint planning');
  });
});

test('whoever is not invited to the booked meeting is told so, and is offered the room\'s own meeting, not the booked one', async ({ page, who, tr }) => {
  await morning(page);
  await fakeTeams(page, { bookable: [BOARD], bookings: { [BOARD]: [booking('b1', 'Sprint planning', todayAt(9, 45), todayAt(11))] } });
  await signIn(page, who('Ada'));
  await openRooms(page);
  await room(page, BOARD).getByTestId('place-go').click();
  await expect(conversationCard(page).getByTestId('talk-uninvited')).toHaveText(tr('talk.booking.uninvited', { subject: 'Sprint planning' }), { timeout: 30_000 });
  await expect(talkAction(page)).not.toHaveAttribute('data-action', 'join');
  // In the room's dialog the booking is there, without a button to join it.
  await openRoomDetails(page, BOARD);
  await expect(roomDetails(page).getByTestId('room-booking')).toHaveCount(1);
  await expect(roomDetails(page).getByTestId('room-join')).toHaveCount(0);
});

test.describe('owners link rooms to their mailboxes', () => {
  const tidy = (page: Page, areaId: number) => page.evaluate(id => fetch('/api/admin/rooms', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rooms: [{ areaId: id, mailbox: null, real: false }] }) }), areaId);

  test('every room of the map with its mailbox, checked, saved, and cleared again', async ({ page, join, tr }) => {
    await signInOwner(page);
    const bo = await join('Bo');
    await openRooms(bo.page);
    const body = await manage(page, 'rooms');
    try {
      await expect(body.getByTestId('manage-room')).toHaveCount(9);
      await expect(body.getByTestId('rooms-open')).toContainText(ROOM.blue);
      const line = body.locator(`[data-testid="manage-room"][data-room="${BLUE}"]`);
      await expect(line).toHaveAttribute('data-linked', 'false');
      await expect(line.getByTestId('room-save')).toBeDisabled();
      // An address that is none is said at the field, and nothing is sent.
      await line.getByTestId('room-mailbox').fill('blue room at example');
      await line.getByTestId('room-save').click();
      await expect(line.getByTestId('room-mailbox-wrong')).toHaveText(tr('rooms.mailbox.wrong'));
      await expect(line.getByTestId('room-mailbox')).toHaveAttribute('aria-invalid', 'true');
      // A proper one, and the room marked as a real one.
      await line.getByTestId('room-mailbox').fill('blue.room@example.com');
      await line.getByTestId('room-real-flag').check();
      await line.getByTestId('room-save').click();
      await expectToast(page, tr('rooms.done.saved', { room: ROOM.blue }));
      await expect(line).toHaveAttribute('data-linked', 'true');
      await expect(line).toContainText(tr('rooms.linked'));
      await expect(body.getByTestId('rooms-open')).not.toContainText(ROOM.blue);
      // The mark of a real room reaches a member who has the office open, without a reload.
      await expect(room(bo.page, BLUE).getByRole('img', { name: tr('room.real'), exact: true })).toBeVisible();
      // The same mailbox cannot be given to a second room.
      const other = body.locator(`[data-testid="manage-room"][data-room="${BOARD}"]`);
      await other.getByTestId('room-mailbox').fill('blue.room@example.com');
      await other.getByTestId('room-save').click();
      await expectToast(page, tr('manage.error.mailbox_in_use'));
      await expect(other).toHaveAttribute('data-linked', 'false');
      // Unlinked again.
      await line.getByTestId('room-clear').click();
      await expectToast(page, tr('rooms.done.cleared', { room: ROOM.blue }));
      await expect(line).toHaveAttribute('data-linked', 'false');
      await expect(line.getByTestId('room-mailbox')).toHaveValue('');
    } finally {
      await tidy(page, BLUE);
    }
    await expect(room(bo.page, BLUE).getByRole('img', { name: tr('room.real'), exact: true })).toHaveCount(0);
  });

  test('an owner is led from a room that cannot be booked to where it is linked', async ({ page, tr }) => {
    await fakeTeams(page, { bookable: [HH] });
    await signInOwner(page);
    // (No "Book room" for a room that is not linked: its own view says why, and leads to where it is linked.)
    await openRoomDetails(page, BLUE);
    await expect(roomDetails(page).getByTestId('room-book')).toHaveCount(0);
    await expect(roomDetails(page).getByTestId('room-not-linked')).toContainText(tr('book.error.room_not_linked.owner'));
    await roomDetails(page).getByTestId('room-to-rooms').click();
    await expect(page.getByTestId('manage-body')).toHaveAttribute('data-tab', 'rooms');
    await expect(page.getByTestId('manage-rooms')).toBeVisible();
  });
});

test('a room that is not linked to Outlook offers no "Book room", and says that it cannot be booked', async ({ page, who, tr }) => {
  await morning(page);
  await fakeTeams(page, { bookable: [HH] });
  await signIn(page, who('Ada'));
  await openRooms(page);
  await expect(room(page, HH).getByTestId('place-book')).toBeVisible();
  await expect(room(page, BLUE).getByTestId('place-book')).toHaveCount(0);
  await openRoomDetails(page, BLUE);
  await expect(roomDetails(page).getByTestId('room-book')).toHaveCount(0);
  await expect(roomDetails(page)).toContainText(tr('book.error.room_not_linked'));
});
