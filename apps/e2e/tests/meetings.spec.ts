import type { Browser, Frame, Page } from '@playwright/test';
import { conversationCard, expect, lookUp, meetingMark, openRoomDetails, openRooms, roomEntry, roomsPane, searchField, talkAction, test, type Tr } from './office.ts';
import { EMBEDDED_LAUNCH, MEETINGS_BASE, TEAMS_BASE, expectInOfficeEmbedded, listenedTo, openInTeams, teamsOwner, teamsPerson, toMicrosoft, tradeAs, type TeamsPerson } from './embedded.ts';

/**
 * Talking in Teams through the real offices that run as a Teams app (global-setup.ts) and the
 * stand-in for Microsoft: preparing a meeting ahead, pressing "Sprechen", and meetings of members'
 * calendars that Microsoft reports someone inside, with the room taken for it and a visitor figure
 * for who is not a member. Nothing of `/api` is answered by the test.
 */
test.use({ launchOptions: EMBEDDED_LAUNCH });

const LIBRARY = 41;
const TENANT = process.env.VO_E2E_TENANT ?? '';

/** Opens the office inside the stand-in for Teams for one more person, in a browser context of their own. */
async function another(browser: Browser, person: TeamsPerson, o: { locale: string; problems: string[]; base?: string; viewport?: { width: number; height: number } }): Promise<{ frame: Frame; close: () => Promise<void> }> {
  const context = await browser.newContext({ locale: o.locale, viewport: o.viewport ?? { width: 1280, height: 800 } });
  const page = await context.newPage();
  const office = await openInTeams(page, person, { problems: o.problems, locale: o.locale.toLowerCase(), base: o.base });
  await expectInOfficeEmbedded(office.frame);
  return { frame: office.frame, close: () => context.close() };
}

/** Walks to a room with "Go there" of the list of rooms, and ends when the person stands in it. */
async function goTo(frame: Frame, areaId: number, tr: Tr): Promise<void> {
  await openRooms(frame);
  await roomEntry(frame, areaId).getByTestId('place-go').click();
  await expect(roomEntry(frame, areaId)).toContainText(tr('places.room.here'), { timeout: 30_000 });
}

test('a meeting is prepared while one stands still, the office prepares none without Microsoft\'s reports, and "Sprechen" opens it all the same; who comes in joins', async ({ page, browser, who, tr, lang, problems }) => {
  const locale = lang === 'de' ? 'de-DE' : 'en-US';
  // The room's meeting of an earlier run is thrown away by an owner: this starts one.
  await (await tradeAs(teamsOwner())).call('POST', '/api/teams/zone/reset', { areaId: LIBRARY });
  const tessa = teamsPerson(who('Tessa'));
  const office = await openInTeams(page, tessa, { problems, locale: locale.toLowerCase() });
  const frame = office.frame;
  await expectInOfficeEmbedded(frame);
  await expect.poll(async () => (await tradeAs(tessa)).body.teamsConnected).toBe(true);
  const prepared = page.waitForResponse(r => r.url().startsWith(TEAMS_BASE) && new URL(r.url()).pathname === '/api/teams/meeting/prepare', { timeout: 30_000 });
  await goTo(frame, LIBRARY, tr);
  await expect(conversationCard(frame)).toHaveAttribute('data-state', 'start');
  await expect(talkAction(frame)).toHaveText(tr('talk.action.talk'));
  await expect(talkAction(frame)).toHaveAccessibleName(tr('talk.action.talk.name'));
  // This office hears nothing from Microsoft about who is in its meetings, so it prepares none: an answer, not a failure.
  const answer = await prepared;
  expect(answer.status()).toBe(200);
  expect(await answer.json()).toEqual({ url: null, code: 'no_events' });
  await expect(talkAction(frame)).toBeEnabled();

  // Pressed: the office makes the meeting at Microsoft now, and Teams is asked to open it.
  const made = page.waitForResponse(r => r.url().startsWith(TEAMS_BASE) && new URL(r.url()).pathname === '/api/teams/meeting' && r.request().method() === 'POST');
  await talkAction(frame).click();
  const meeting = await made;
  expect(meeting.status()).toBe(200);
  expect((await meeting.json()).url).toMatch(/^https:\/\/teams\.example\.test\/l\/meeting-\d+$/);
  await expect.poll(() => office.asked()).toContain('executeDeepLink');
  await expect(conversationCard(frame)).toHaveAttribute('data-code', 'opened');
  await expect(conversationCard(frame).getByRole('alert')).toHaveCount(0);

  // Someone who comes into the room joins that meeting, with the same word on the button.
  const uwe = await another(browser, teamsPerson(who('Uwe')), { locale, problems });
  try {
    await goTo(uwe.frame, LIBRARY, tr);
    await expect(conversationCard(uwe.frame)).toHaveAttribute('data-code', 'join');
    await expect(talkAction(uwe.frame)).toHaveText(tr('talk.action.join.short'));
    await expect(talkAction(uwe.frame)).toHaveAccessibleName(tr('talk.action.join'));
  } finally { await uwe.close(); }
});

/** A participant of a call as Graph names one of the tenant. */
const participant = (id: string, oid: string, tenantId = TENANT) => ({ id, info: { identity: { user: { id: oid, tenantId, displayName: id } } }, isInLobby: false });
const callEvent = (eventType: string, people: unknown[]) => ({ eventType, eventDateTime: new Date().toISOString(), 'participants@delta': people });
const graphTime = (ms: number) => ({ dateTime: new Date(ms).toISOString().slice(0, 19), timeZone: 'UTC' });

test('a member Microsoft reports inside a meeting of their calendar walks to a free room, which shows the meeting, with a visitor for who is no member, and leaving ends it', async ({ page, browser, who, tr, lang, problems }) => {
  test.setTimeout(240_000);
  if (!MEETINGS_BASE || !TENANT) throw new Error('global-setup.ts did not start the office with Microsoft\'s reports');
  const locale = lang === 'de' ? 'de-DE' : 'en-US';
  const owner = await tradeAs(teamsOwner(), MEETINGS_BASE);
  expect(owner.status).toBe(200);
  expect((await owner.call('GET', '/api/admin/settings')).json).toMatchObject({ scheduledMeetings: true, meetingWalk: true, meetingDisplay: true });

  const ada = teamsPerson(who('Ada')), ben = teamsPerson(who('Ben'));
  const a = await openInTeams(page, ada, { problems, locale: locale.toLowerCase(), base: MEETINGS_BASE });
  await expectInOfficeEmbedded(a.frame);
  const b = await another(browser, ben, { locale, problems, base: MEETINGS_BASE });
  const subject = `Quarterly ${ada.name}`;
  let joinUrl = '';
  try {
    await expect.poll(async () => (await tradeAs(ada, MEETINGS_BASE)).body.teamsConnected).toBe(true);
    await expect.poll(async () => (await tradeAs(ben, MEETINGS_BASE)).body.teamsConnected).toBe(true);

    await test.step('Ada has a Teams meeting in her calendar, now; Ben is not invited', async () => {
      const event = await toMicrosoft('/event', { organiser: ada.oid, event: { subject, start: graphTime(Date.now() - 5 * 60000), end: graphTime(Date.now() + 55 * 60000), isOnlineMeeting: true, attendees: [] } });
      joinUrl = event.onlineMeeting.joinUrl;
      // The office reads the calendars again when the owners switch the meetings of calendars on: off and on, instead of waiting for its next round.
      expect((await owner.call('POST', '/api/admin/settings', { scheduledMeetings: false })).status).toBe(200);
      expect((await owner.call('POST', '/api/admin/settings', { scheduledMeetings: true })).status).toBe(200);
      // A meeting that runs now: the office asks Microsoft to report who is inside its call.
      const resource = `communications/onlineMeetings(joinWebUrl='${encodeURIComponent(joinUrl)}')/meetingCallEvents`;
      await expect.poll(listenedTo, { timeout: 20_000, message: 'the office listens to the call of the meeting' }).toContain(resource);
    });

    let room = 0;
    await test.step('Microsoft reports Ada and someone of another organisation inside: Ada walks to a free room, the outsider is a visitor there', async () => {
      expect((await toMicrosoft('/call', { joinUrl, office: MEETINGS_BASE, event: callEvent('callStarted', [participant('p-ada', ada.oid), participant('p-ext', 'ext-oid', 'other-tenant')]) })).status).toBe(202);
      // Ben sees a room with one person and one visitor: the room the meeting took.
      await openRooms(b.frame);
      const taken = roomsPane(b.frame).getByTestId('place-room').filter({ has: b.frame.getByTestId('place-visitors') });
      await expect(taken).toHaveCount(1, { timeout: 30_000 });
      room = Number(await taken.getAttribute('data-room'));
      await expect(taken.getByTestId('place-visitors')).toHaveText(tr('places.room.visitors', { count: 1 }));
      await expect(taken.getByTestId('place-count')).toHaveText(tr('places.room.count', { count: 1 }), { timeout: 30_000 });
      // Ada arrived there herself, by walking.
      await openRooms(a.frame);
      await expect(roomEntry(a.frame, room)).toContainText(tr('places.room.here'), { timeout: 30_000 });
    });

    await test.step('the invited see the subject, everyone else only that there is a meeting', async () => {
      const own = (await openRoomDetails(a.frame, room)).locator('[data-testid="room-booking"][data-running="true"]');
      await expect(own).toContainText(tr('meeting.scheduled.subject', { subject }));
      const others = (await openRoomDetails(b.frame, room)).locator('[data-testid="room-booking"][data-running="true"]');
      await expect(others).toContainText(tr('meeting.scheduled.room'));
      await expect(others).not.toContainText(subject);
      // Next to her name: in a meeting, and its subject only for the invited.
      await expect(meetingMark(await lookUp(b.frame, ada.name))).toHaveText(tr('meeting.inOne'));
      await searchField(b.frame).fill('');
      await expect(meetingMark(await lookUp(a.frame, ada.name))).toHaveText(tr('meeting.scheduled', { subject }));
      await searchField(a.frame).fill('');
    });

    // While the meeting holds the room, no page prepares the room's own meeting in the background:
    // not Ben's, who is not invited, and not Ada's once she has left the call and still stands there.
    const prepares: string[] = [];
    const watchPrepare = (p: Page, name: string) => p.on('request', r => { if (new URL(r.url()).pathname === '/api/teams/meeting/prepare') prepares.push(name); });
    watchPrepare(page, 'Ada'); watchPrepare(b.frame.page(), 'Ben');

    await test.step('Ben walks into the room: taken by a meeting he is not invited to, with nothing to press', async () => {
      await goTo(b.frame, room, tr);
      await expect(conversationCard(b.frame)).toHaveAttribute('data-code', 'room-booked-uninvited');
      await expect(talkAction(b.frame)).toHaveCount(0);
      await expect(conversationCard(b.frame).getByTestId('talk-uninvited')).toHaveText(tr('talk.booking.uninvited.plain'));
    });

    await test.step('Ada leaves the call: the line next to her name goes, the visitor stays while the call goes on', async () => {
      expect((await toMicrosoft('/call', { joinUrl, office: MEETINGS_BASE, event: callEvent('rosterUpdated', [{ ...participant('p-ada', ada.oid), removedState: { reason: 'Removed' } }]) })).status).toBe(202);
      await expect(meetingMark(await lookUp(b.frame, ada.name))).toHaveCount(0);
      await searchField(b.frame).fill('');
      await openRooms(b.frame);
      await expect(roomEntry(b.frame, room).getByTestId('place-visitors')).toHaveText(tr('places.room.visitors', { count: 1 }));
      // Both stood still in the held room for longer than the page waits before it prepares (two seconds).
      await page.waitForTimeout(3000);
      expect(prepares, 'nothing is prepared for a room a meeting of a calendar holds').toEqual([]);
    });

    await test.step('the call ends: the visitor goes, and Ada walks back', async () => {
      expect((await toMicrosoft('/call', { joinUrl, office: MEETINGS_BASE, event: callEvent('callEnded', []) })).status).toBe(202);
      // Only the visitors change here, nobody of the office: the list follows all the same.
      await expect(roomEntry(b.frame, room).getByTestId('place-visitors')).toHaveCount(0);
      await expect(roomEntry(b.frame, room)).toContainText(tr('places.room.count', { count: 2 }));
      // Not sooner than a minute after she set out.
      await openRooms(a.frame);
      await expect(roomEntry(a.frame, room)).not.toContainText(tr('places.room.here'), { timeout: 90_000 });
    });

    await test.step('once the room is let go, Ben, still standing in it, has the room\'s own meeting prepared', async () => {
      // The room stays held for a while after the call ended; the owners switching walking off lets it go at once.
      expect(prepares, 'nothing was prepared while the room was held').toEqual([]);
      const prepared = b.frame.page().waitForResponse(r => new URL(r.url()).pathname === '/api/teams/meeting/prepare', { timeout: 30_000 });
      expect((await owner.call('POST', '/api/admin/settings', { meetingWalk: false })).status).toBe(200);
      const answer = await prepared;
      expect(answer.status()).toBe(200);
      expect((await answer.json()).url, 'the room\'s own meeting, made in the background').toBeTruthy();
      expect(prepares).toEqual(['Ben']);
    });
  } finally {
    await b.close();
    // The room is let go at once and the meeting forgotten, whatever happened: the office is one for all tests.
    await owner.call('POST', '/api/admin/settings', { meetingWalk: false });
    await owner.call('POST', '/api/admin/settings', { meetingWalk: true });
    if (joinUrl) await toMicrosoft('/call', { joinUrl, office: MEETINGS_BASE, event: callEvent('callEnded', []) }).catch(() => {});
  }
});
