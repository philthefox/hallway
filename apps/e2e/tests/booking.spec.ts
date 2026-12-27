import { fakeTeams, morning, sampleDay, todayAt } from './teams.ts';
import { ROOM } from './rooms.ts';
import { toast, expect, expectBookingClosed, map, openBooking, openRoomDetails, roomDetails, signIn, test, toastAction } from './office.ts';
import { bookNow, bookPick, filledButtons, needs, pane, paneView } from './redesign.ts';

/**
 * RELEASE A · booking in the pane: the time first and the map as the picker, and "Jetzt buchen"
 * with its undo .
 * Skipped until P4 is merged. The office of these tests is the sample day at 10:07: the North Star
 * (5) is taken until 10:30, the rooms 41 and 50 are free now, 40 is taken from 11:00.
 */
test.skip(...needs('pane'));
const BLUE = 5, FREE = 41, BOARD = 40;

test('booking starts with the time: the rooms say whether they are free then, and one is picked', async ({ page, who }) => {
  await morning(page);
  const fake = await fakeTeams(page, sampleDay());
  await signIn(page, who('Ada'));
  const form = await openBooking(page, BLUE);
  expect(await paneView(page)).toBe('book');
  // The time comes first and has a sensible start: the next half hour.
  await expect(form.getByTestId('book-start')).toHaveValue('10:30');
  await expect(form.getByTestId('book-end')).toHaveValue('11:00');
  // Every room is on the list, with whether it is free at that time; the four that can be booked are free at half past ten.
  await expect(bookPick(page)).toHaveCount(9);
  await expect(form.locator('[data-testid="book-pick"][data-free="true"]')).toHaveCount(4);
  await expect(bookPick(page, BLUE)).toHaveAttribute('data-free', 'true');
  await expect(bookPick(page, BLUE)).toHaveAttribute('aria-checked', 'true');
  await expect(bookPick(page, BOARD)).toHaveAttribute('data-free', 'true');
  await form.getByTestId('book-start').fill('11:00');
  await expect(bookPick(page, BOARD)).toHaveAttribute('data-free', 'false');
  await expect(bookPick(page, FREE)).toHaveAttribute('data-free', 'true');
  // While the form is open the map is the picker and says so; the form has exactly one filled button.
  await expect(page.getByTestId('mode')).toHaveAttribute('data-mode', 'pickRoom');
  expect((await filledButtons(page, pane(page))).length, 'filled buttons in the form').toBe(1);

  await bookPick(page, FREE).click();
  await expect(bookPick(page, FREE)).toHaveAttribute('aria-checked', 'true');
  await expect(bookPick(page, BLUE)).toHaveAttribute('aria-checked', 'false');
  await form.getByTestId('book-subject').fill('Review');
  await form.getByTestId('book-submit').click();
  await expectBookingClosed(page);
  expect(fake.sent.at(-1)).toMatchObject({ areaId: FREE, body: { subject: 'Review' } });
  expect(new Date(fake.sent.at(-1)!.body.start).toISOString()).toBe(todayAt(11));
  expect(fake.booked(FREE)).toHaveLength(1);
});

test('from a room the form opens with that room chosen, and Escape from inside it goes back without booking', async ({ page, who }) => {
  await morning(page);
  const fake = await fakeTeams(page, sampleDay());
  await signIn(page, who('Ada'));
  const form = await openBooking(page, FREE);
  await expect(bookPick(page, FREE)).toHaveAttribute('aria-checked', 'true');
  await expect(form.getByTestId('book-start')).toHaveValue('10:30');
  // With the focus on the map, Escape passes the docked pane by: the form stays as it is.
  await map(page).focus();
  await page.keyboard.press('Escape');
  await expect(form.getByTestId('book-form')).toBeVisible();
  // From inside the form it goes back one level.
  await form.getByRole('heading', { level: 2 }).focus();
  await page.keyboard.press('Escape');
  await expectBookingClosed(page);
  // Back where the person came from: the list of rooms.
  expect(await paneView(page)).toBe('rooms');
  expect(fake.sent).toHaveLength(0);
});

test('"Jetzt buchen" books until the next half hour that is at least 15 minutes away, and says until when', async ({ page, who, lang }) => {
  await morning(page);
  const fake = await fakeTeams(page, sampleDay());
  await signIn(page, who('Ada'));
  await openRoomDetails(page, FREE);
  const now = bookNow(roomDetails(page));
  // 10:07: until 10:30 it is 23 minutes.
  const until = new Date(/^\d+$/.test((await now.getAttribute('data-until'))!) ? Number(await now.getAttribute('data-until')) : (await now.getAttribute('data-until'))!);
  expect(until.toISOString(), 'the end the button carries').toBe(todayAt(10, 30));
  const minutes = (until.getTime() - new Date(todayAt(10, 7)).getTime()) / 60_000;
  expect(minutes).toBeGreaterThanOrEqual(15);
  expect(minutes).toBeLessThanOrEqual(44);
  // The button shows the real end, in the way the language writes a time.
  await expect(now).toContainText(lang === 'de' ? '10:30' : /10:30/);
  // The view has one filled button, and from outside the room that is the way there ("Hingehen is the filled one unless you are inside").
  await expect.poll(() => filledButtons(page, pane(page))).toEqual(['room-go']);

  await now.click();
  expect(fake.sent).toHaveLength(1);
  expect(fake.sent[0]!.areaId).toBe(FREE);
  expect(new Date(fake.sent[0]!.body.end).toISOString()).toBe(todayAt(10, 30));
  expect(fake.booked(FREE)).toHaveLength(1);
  // The room is taken now, so the offer is gone.
  await expect(bookNow(roomDetails(page))).toHaveCount(0);
});

test('at 10:20 "Jetzt buchen" goes to 11:00, not to 10:30', async ({ page, who }) => {
  const at = new Date(); at.setHours(10, 20, 0, 0);
  await page.clock.setFixedTime(at);
  await fakeTeams(page, sampleDay());
  await signIn(page, who('Ada'));
  await openRoomDetails(page, FREE);
  const raw = (await bookNow(roomDetails(page)).getAttribute('data-until'))!;
  expect(new Date(/^\d+$/.test(raw) ? Number(raw) : raw).toISOString()).toBe(todayAt(11));
});

test('a room that is taken now, or taken within 15 minutes, does not offer "Jetzt buchen"', async ({ page, who }) => {
  await morning(page);
  await fakeTeams(page, sampleDay());
  await signIn(page, who('Ada'));
  await openRoomDetails(page, BLUE);
  await expect(roomDetails(page).getByTestId('room-detail')).toBeVisible();
  await expect(bookNow(roomDetails(page))).toHaveCount(0);
});

test('"Rückgängig" on the message takes the booking back at Microsoft', async ({ page, who }) => {
  await morning(page);
  const fake = await fakeTeams(page, sampleDay());
  await signIn(page, who('Ada'));
  await openRoomDetails(page, FREE);
  await bookNow(roomDetails(page)).click();
  await expect.poll(() => fake.booked(FREE).length).toBe(1);
  const undo = toastAction(page, 'undo');
  await expect(undo).toBeVisible();
  // The message with the undo stays for eight seconds: long enough to reach it with the keyboard.
  const cancelled = page.waitForRequest(r => r.method() === 'DELETE' && /\/api\/rooms\/41\/bookings\//.test(r.url()));
  await undo.click();
  await cancelled;
  await expect.poll(() => fake.booked(FREE).length, { message: 'bookings of the room after the undo' }).toBe(0);
  await expect(undo).toHaveCount(0);
  // The offer is back, and the focus is on the map.
  await expect(bookNow(roomDetails(page))).toBeVisible();
  await expect(page.getByTestId('toast').filter({ has: page.getByTestId('toast-action') })).toHaveCount(0);
  await expect(map(page)).toBeFocused();
});

test('without the undo the message goes after eight seconds and the booking stays', async ({ page, who }) => {
  await morning(page);
  const fake = await fakeTeams(page, sampleDay());
  await signIn(page, who('Ada'));
  await openRoomDetails(page, FREE);
  await bookNow(roomDetails(page)).click();
  await expect(toastAction(page, 'undo')).toBeVisible();
  await page.waitForTimeout(6500);
  await expect(toastAction(page, 'undo'), 'still there after six and a half seconds').toBeVisible();
  await expect(toastAction(page, 'undo')).toHaveCount(0, { timeout: 5000 });
  expect(fake.booked(FREE)).toHaveLength(1);
});

// ---- the long wait, and what the office answers instead of booking ---------------------------------------------------

test('while Microsoft takes long the form says so after five seconds, and a second press does not book twice', async ({ page, who, tr }) => {
  test.slow();
  await morning(page);
  const fake = await fakeTeams(page, sampleDay());
  await signIn(page, who('Ada'));
  const form = await openBooking(page, FREE);
  await form.getByTestId('book-subject').fill('Review');
  const answer = fake.hold();
  const sentAt = Date.now();
  await form.getByTestId('book-submit').click();
  await expect.poll(() => fake.sent.length).toBe(1);
  // At first nothing is said: most bookings are answered within a moment.
  await expect(form.getByTestId('book-slow')).toBeEmpty();
  // Pressed again, with the pointer and with the key: one booking is on its way, and it stays one.
  await form.getByTestId('book-submit').click({ force: true });
  await form.getByTestId('book-subject').press('Enter');
  // After five seconds the form says that it is still on its way; the place that says it is a status, so it is read out.
  await expect(form.getByTestId('book-slow')).toHaveText(tr('book.slow'), { timeout: 9000 });
  expect(Date.now() - sentAt, 'not said before five seconds are over').toBeGreaterThanOrEqual(5000);
  await expect(form.getByTestId('book-slow')).toHaveAttribute('role', 'status');
  await form.getByTestId('book-submit').click({ force: true });
  expect(fake.sent, 'bookings sent while the first was on its way').toHaveLength(1);
  // The form is still there, with what was typed.
  await expect(form.getByTestId('book-subject')).toHaveValue('Review');
  answer();
  await expectBookingClosed(page);
  expect(fake.sent).toHaveLength(1);
  expect(fake.booked(FREE)).toHaveLength(1);
});

test('an end less than five minutes after the start is said at the end field, and nothing is sent', async ({ page, who, tr }) => {
  await morning(page);
  const fake = await fakeTeams(page, sampleDay());
  await signIn(page, who('Ada'));
  const form = await openBooking(page, FREE);
  await form.getByTestId('book-start').fill('10:30');
  await form.getByTestId('book-end').fill('10:32');
  await form.getByTestId('book-submit').click();
  const said = form.locator('[data-testid="book-error"][data-problem="short"]');
  await expect(said).toHaveText(tr('book.error.too_short', { minutes: 5 }));
  // The sentence belongs to the end field: the field is marked, described by the sentence, and has the focus.
  const end = form.getByTestId('book-end');
  await expect(end).toHaveAttribute('aria-invalid', 'true');
  await expect(end).toBeFocused();
  expect(await end.getAttribute('aria-describedby')).toContain((await said.getAttribute('id'))!);
  expect(fake.sent).toHaveLength(0);
  // Put right, it books.
  await end.fill('10:45');
  await expect(said).toHaveCount(0);
  await form.getByTestId('book-submit').click();
  await expectBookingClosed(page);
  expect(fake.sent).toHaveLength(1);
});

for (const answer of [
  { code: 'availability_refused', status: 409, about: 'Microsoft does not say whether the room is free, for good' },
  { code: 'availability_unknown', status: 503, about: 'Microsoft could not be asked whether the room is free' },
] as const) {
  test(`${answer.about}: the form says the sentence for "${answer.code}" and keeps what was typed`, async ({ page, who, tr, problems }) => {
    await morning(page);
    const fake = await fakeTeams(page, { ...sampleDay(), refuse: { status: answer.status, body: { code: answer.code } } });
    await signIn(page, who('Ada'));
    const form = await openBooking(page, FREE);
    await form.getByTestId('book-subject').fill('Review');
    await form.getByTestId('book-submit').click();
    const said = form.locator(`[data-testid="book-error"][data-problem="${answer.code}"]`);
    await expect(said).toHaveText(tr(`book.error.${answer.code}`));
    await expect(said).toHaveAttribute('role', 'alert');
    // Nothing was booked, the form stays as it was, and the waiting line is empty again.
    expect(fake.booked(FREE)).toHaveLength(0);
    await expect(form.getByTestId('book-subject')).toHaveValue('Review');
    await expect(form.getByTestId('book-slow')).toBeEmpty();
    // The refusal is what this test asked for, not an error of the page.
    for (let i = problems.length - 1; i >= 0; i--) if (/POST \/api\/rooms\/\d+\/bookings answered (409|503)/.test(problems[i])) problems.splice(i, 1);
    // Once the office can look it up again the same form books.
    fake.refuse = null;
    await form.getByTestId('book-submit').click();
    await expectBookingClosed(page);
    expect(fake.sent).toHaveLength(2);
    expect(fake.booked(FREE)).toHaveLength(1);
  });
}

// ---- a room that declines, and a booking the office takes up after it said it had failed ------------------------------

test('a room declined a booking made here: the warning offers another room, and the form opens with the time and the subject', async ({ page, who, tr }) => {
  await morning(page);
  const fake = await fakeTeams(page, sampleDay());
  await signIn(page, who('Ada'));
  fake.notice('booking_declined', { room: ROOM.blue, areaId: BLUE, start: Date.parse(todayAt(15)), end: Date.parse(todayAt(15, 45)), madeHere: true, subject: 'Review' });
  const said = toast(page, tr('toast.booking.declined', { room: ROOM.blue }));
  await expect(said).toBeVisible();
  await expect(said).toHaveAttribute('data-tone', 'warn');
  // A warning stays until it is answered or closed.
  await page.waitForTimeout(9000);
  await expect(said).toBeVisible();
  await expect(toastAction(page, 'other-room')).toHaveText(tr('toast.act.otherRoom'));
  await toastAction(page, 'other-room').click();
  await expect(said).toHaveCount(0);
  // The form: the same time and subject, and no room chosen, so that the one that declined is not taken again by itself.
  expect(await paneView(page)).toBe('book');
  const form = pane(page);
  await expect(form.getByTestId('book-start')).toHaveValue('15:00');
  await expect(form.getByTestId('book-end')).toHaveValue('15:45');
  await expect(form.getByTestId('book-subject')).toHaveValue('Review');
  await expect(form.getByTestId('book-room')).toHaveAttribute('data-room', '');
  // Another room, and it is booked.
  await bookPick(page, FREE).click();
  await form.getByTestId('book-submit').click();
  await expectBookingClosed(page);
  expect(fake.sent.at(-1)).toMatchObject({ areaId: FREE, body: { subject: 'Review' } });
});

test('a booking made in Outlook that a room declined is said without the offer', async ({ page, who, tr }) => {
  await morning(page);
  const fake = await fakeTeams(page, sampleDay());
  await signIn(page, who('Ada'));
  fake.notice('booking_declined', { room: ROOM.blue, areaId: BLUE, start: Date.parse(todayAt(15)), end: Date.parse(todayAt(15, 45)), madeHere: false, subject: 'Review' });
  await expect(toast(page, tr('toast.booking.declined', { room: ROOM.blue }))).toBeVisible();
  await expect(toastAction(page, 'other-room')).toHaveCount(0);
});

for (const far of [false, true]) {
  test(`the office says a booking failed and takes it up after all, ${far ? 'on a day more than a week ahead (told by a notice)' : 'today (seen in the record of the room)'}: the form takes the failure back by itself`, async ({ page, who, tr, problems }) => {
    await morning(page);
    const fake = await fakeTeams(page, { ...sampleDay(), refuse: { status: 502, body: { code: 'booking_failed' } } });
    await signIn(page, who('Ada'));
    const form = await openBooking(page, FREE);
    const day = far ? 10 : 0;
    if (far) { const d = new Date(); d.setDate(d.getDate() + day); await form.getByTestId('book-date').fill(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`); }
    await form.getByTestId('book-start').fill('15:00');
    await form.getByTestId('book-end').fill('15:30');
    await form.getByTestId('book-subject').fill('Review');
    await form.getByTestId('book-submit').click();
    const failed = form.locator('[data-testid="book-error"][data-problem="booking_failed"]');
    await expect(failed).toHaveText(tr('book.error.booking_failed'));
    for (let i = problems.length - 1; i >= 0; i--) if (/POST \/api\/rooms\/\d+\/bookings answered 502/.test(problems[i])) problems.splice(i, 1);
    expect(fake.sent).toHaveLength(1);
    const start = todayAt(15, 0, day), end = todayAt(15, 30, day);
    // The office made it after all.
    if (far) fake.notice('booking_adopted', { room: ROOM.library, areaId: FREE, start: Date.parse(start), end: Date.parse(end), subject: 'Review' });
    else fake.book(FREE, { id: 'adopted-1', start, end, subject: 'Review', organiserName: '', organiserMemberId: 'self', online: true });
    // The sentence about the failure goes without a press, and the page says that the room is booked.
    await expect(failed).toHaveCount(0);
    await expect(toastAction(page, 'open')).toBeVisible();
    await expect(page.getByTestId('toast')).toContainText('Review');
    // Said once: the same news again says nothing again.
    if (far) fake.notice('booking_adopted', { room: ROOM.library, areaId: FREE, start: Date.parse(start), end: Date.parse(end), subject: 'Review' });
    await page.waitForTimeout(800);
    await expect(page.getByTestId('toast-more')).toHaveCount(0);
    expect(fake.sent, 'nothing was sent a second time').toHaveLength(1);
  });
}
