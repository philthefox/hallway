import type { Frame, Page } from '@playwright/test';
import { conversationCard, escapeToMap, expect, map, openRooms, placeTool, roomEntry, talkAction, test, type Tr } from './office.ts';
import { ROOM } from './rooms.ts';
import { EMBEDDED_LAUNCH, MEETINGS_BASE, expectInOfficeEmbedded, lifecycleOf, listenedTo, openInTeams, subscriptionOf, teamsOwner, teamsPerson, toMicrosoft, tradeAs, type TeamsPerson } from './embedded.ts';

/**
 * Walking out of a room while still in its Teams meeting, and hanging up while still in the room,
 * through the office that hears from Microsoft who is inside which meeting (global-setup.ts,
 * TEAMS_MEETING_EVENTS=1) and the stand-in for Microsoft. The room is the Zelkova with its own
 * meeting ('room:41'): who is inside it is only what the test has Microsoft report.
 */
test.use({ launchOptions: EMBEDDED_LAUNCH });

const LIBRARY = 41, BOARD = 40;
const TENANT = process.env.VO_E2E_TENANT ?? '';

const participant = (id: string, oid: string) => ({ id, info: { identity: { user: { id: oid, tenantId: TENANT, displayName: id } } }, isInLobby: false });
const callEvent = (eventType: string, people: unknown[]) => ({ eventType, eventDateTime: new Date().toISOString(), 'participants@delta': people });
/** Microsoft reports the person inside the meeting with this device, or that device out of it. */
const reportIn = (joinUrl: string, device: string, p: TeamsPerson) => toMicrosoft('/call', { joinUrl, office: MEETINGS_BASE, event: callEvent('rosterUpdated', [participant(device, p.oid)]) });
const reportOut = (joinUrl: string, device: string, p: TeamsPerson) => toMicrosoft('/call', { joinUrl, office: MEETINGS_BASE, event: callEvent('rosterUpdated', [{ ...participant(device, p.oid), removedState: { reason: 'Removed' } }]) });

/** Walks to a room with "Go there" of the list of rooms, and ends when the person stands in it. */
async function goTo(frame: Frame, areaId: number, tr: Tr): Promise<void> {
  await openRooms(frame);
  await roomEntry(frame, areaId).getByTestId('place-go').click();
  await expect(roomEntry(frame, areaId)).toContainText(tr('places.room.here'), { timeout: 30_000 });
}
const inRoom = async (frame: Frame, areaId: number, tr: Tr) => { await openRooms(frame); return expect(roomEntry(frame, areaId)); };

const notice = (frame: Frame) => frame.getByTestId('leave-notice');

/** Everything the office says aloud from now on, in order, through either of the page's live regions (the `listen` of office.ts, for a frame). */
async function listenIn(frame: Frame): Promise<() => Promise<string[]>> {
  await frame.evaluate(() => {
    const said: string[] = (window as any).__said = [];
    for (const id of ['announcer', 'live-polite', 'live-assertive']) {
      const el = document.querySelector(`[data-testid="${id}"]`);
      if (el) new MutationObserver(() => { const text = el.textContent ?? ''; if (text && said[said.length - 1] !== text) said.push(text); }).observe(el, { childList: true, characterData: true, subtree: true });
    }
  });
  return () => frame.evaluate(() => [...(window as any).__said as string[]]);
}

/**
 * Opens the office inside Teams for a person and walks them into the Zelkova. The room's meeting is
 * made in the background while they stand there; the join link and the call Microsoft reports on are
 * that meeting's. `press`: "Sprechen" is pressed too, so the page itself opened the meeting.
 */
async function intoTheLibrary(page: Page, person: TeamsPerson, o: { tr: Tr; locale: string; problems: string[]; press: boolean }): Promise<{ frame: Frame; asked: () => Promise<string[]>; joinUrl: string }> {
  const office = await openInTeams(page, person, { problems: o.problems, locale: o.locale.toLowerCase(), base: MEETINGS_BASE });
  const frame = office.frame;
  await expectInOfficeEmbedded(frame);
  await expect.poll(async () => (await tradeAs(person, MEETINGS_BASE)).body.teamsConnected).toBe(true);
  const prepared = page.waitForResponse(r => r.url().startsWith(MEETINGS_BASE) && new URL(r.url()).pathname === '/api/teams/meeting/prepare', { timeout: 30_000 });
  await goTo(frame, LIBRARY, o.tr);
  let joinUrl = (await (await prepared).json()).url as string | null;
  if (o.press) {
    const made = page.waitForResponse(r => r.url().startsWith(MEETINGS_BASE) && new URL(r.url()).pathname === '/api/teams/meeting' && r.request().method() === 'POST');
    await expect(talkAction(frame)).toBeEnabled();
    await talkAction(frame).click();
    const answer = await made;
    expect(answer.status()).toBe(200);
    joinUrl = (await answer.json()).url;
    await expect(conversationCard(frame)).toHaveAttribute('data-code', 'opened');
  }
  expect(joinUrl, 'the meeting of the room was made').toMatch(/^https:\/\/teams\.example\.test\//);
  const resource = `communications/onlineMeetings(joinWebUrl='${encodeURIComponent(joinUrl!)}')/meetingCallEvents`;
  await expect.poll(listenedTo, { timeout: 20_000, message: 'the office listens to the call of the room\'s meeting' }).toContain(resource);
  return { frame, asked: office.asked, joinUrl: joinUrl! };
}

/** The room's meeting of an earlier test is thrown away by an owner: each test starts one. */
async function freshLibrary(): Promise<void> {
  expect((await (await tradeAs(teamsOwner(), MEETINGS_BASE)).call('POST', '/api/teams/zone/reset', { areaId: LIBRARY })).status).toBe(200);
}

test.describe('walking out of a room while still in its meeting', () => {
  test('the dock says so after a few seconds outside, with the room named and said aloud; Escape closes it, "Open Teams" goes back in, and leaving the call takes it away', async ({ page, tr, who, lang, problems }) => {
    test.setTimeout(240_000);
    if (!MEETINGS_BASE || !TENANT) throw new Error('global-setup.ts did not start the office with Microsoft\'s reports');
    const locale = lang === 'de' ? 'de-DE' : 'en-US';
    await freshLibrary();
    const tessa = teamsPerson(who('Tessa'));
    const { frame, asked, joinUrl } = await intoTheLibrary(page, tessa, { tr, locale, problems, press: true });
    try {
      expect((await reportIn(joinUrl, 'p-1', tessa)).status).toBe(202);
      // In the room, inside its meeting: nothing to say.
      await page.waitForTimeout(1000);
      await expect(notice(frame)).toHaveCount(0);

      const said = await listenIn(frame);
      const text = tr('leave.still.room', { room: ROOM.library });
      await test.step('walked out and stayed out: the notice, a labelled region, said once', async () => {
        await goTo(frame, BOARD, tr);
        await expect(notice(frame)).toBeVisible({ timeout: 15_000 });
        await expect(notice(frame)).toHaveAttribute('data-meeting', 'room');
        await expect(frame.getByTestId('leave-text')).toHaveText(text);
        await expect(frame.getByRole('complementary', { name: tr('leave.region'), exact: true })).toBeVisible();
        await expect(frame.getByTestId('leave-open')).toHaveText(tr('leave.open'));
        await expect(frame.getByTestId('leave-close')).toHaveAccessibleName(tr('common.close'));
        await expect.poll(said).toContain(text);
        expect((await said()).filter(s => s === text)).toHaveLength(1);
      });

      await test.step('Escape in the notice closes it, the focus goes to the map, and it does not come back by itself', async () => {
        await frame.getByTestId('leave-open').focus();
        await page.keyboard.press('Escape');
        await expect(notice(frame)).toHaveCount(0);
        await expect(map(frame)).toBeFocused();
        await page.waitForTimeout(6000);
        await expect(notice(frame)).toHaveCount(0);
      });

      await test.step('back in and out once more: told again; "Open Teams" opens the meeting this page opened, in Teams', async () => {
        await goTo(frame, LIBRARY, tr);
        await expect(notice(frame)).toHaveCount(0);
        await goTo(frame, BOARD, tr);
        await expect(notice(frame)).toBeVisible({ timeout: 15_000 });
        const before = (await asked()).filter(f => f === 'executeDeepLink').length;
        const rejoins: string[] = [];
        page.on('request', r => { if (new URL(r.url()).pathname === '/api/teams/meeting/rejoin') rejoins.push(r.url()); });
        await frame.getByTestId('leave-open').click();
        await expect.poll(async () => (await asked()).filter(f => f === 'executeDeepLink').length).toBe(before + 1);
        // The page has the link itself: the office is not asked for it.
        expect(rejoins).toEqual([]);
        // Opening Teams does not leave the meeting: the notice stays.
        await expect(notice(frame)).toBeVisible();
      });

      await test.step('Microsoft reports the call left: the notice goes by itself', async () => {
        expect((await reportOut(joinUrl, 'p-1', tessa)).status).toBe(202);
        await expect(notice(frame)).toHaveCount(0);
      });

      await test.step('out of the call already: in and out of the room again, and nothing is said', async () => {
        await goTo(frame, LIBRARY, tr);
        await goTo(frame, BOARD, tr);
        await page.waitForTimeout(7000);
        await expect(notice(frame)).toHaveCount(0);
      });
    } finally {
      await toMicrosoft('/call', { joinUrl, office: MEETINGS_BASE, event: callEvent('callEnded', []) }).catch(() => {});
    }
  });

  test('a step out of the door and back is no leaving; who did not open the meeting on this page gets the link from the office with "Open Teams"', async ({ page, tr, who, lang, problems }) => {
    test.setTimeout(240_000);
    if (!MEETINGS_BASE || !TENANT) throw new Error('global-setup.ts did not start the office with Microsoft\'s reports');
    const locale = lang === 'de' ? 'de-DE' : 'en-US';
    await freshLibrary();
    const uwe = teamsPerson(who('Uwe'));
    // In the room and inside its meeting, joined some other way than with this page.
    const { frame, asked, joinUrl } = await intoTheLibrary(page, uwe, { tr, locale, problems, press: false });
    try {
      expect((await reportIn(joinUrl, 'p-1', uwe)).status).toBe(202);
      await page.waitForTimeout(1000);
      await test.step('out and straight back in: nothing', async () => {
        await goTo(frame, BOARD, tr);
        await goTo(frame, LIBRARY, tr);
        await page.waitForTimeout(6000);
        await expect(notice(frame)).toHaveCount(0);
      });
      await test.step('out for good: the notice; "Open Teams" asks the office for the link, and Teams opens it', async () => {
        await goTo(frame, BOARD, tr);
        await expect(notice(frame)).toBeVisible({ timeout: 15_000 });
        await expect(frame.getByTestId('leave-text')).toHaveText(tr('leave.still.room', { room: ROOM.library }));
        const before = (await asked()).filter(f => f === 'executeDeepLink').length;
        const rejoin = page.waitForResponse(r => new URL(r.url()).pathname === '/api/teams/meeting/rejoin');
        await frame.getByTestId('leave-open').click();
        const answer = await rejoin;
        expect(answer.request().postDataJSON()).toEqual({ meeting: `room:${LIBRARY}` });
        expect(answer.status()).toBe(200);
        expect((await answer.json()).url).toBe(joinUrl);
        await expect.poll(async () => (await asked()).filter(f => f === 'executeDeepLink').length).toBe(before + 1);
      });
      await test.step('closed with its button', async () => {
        await frame.getByTestId('leave-close').click();
        await expect(notice(frame)).toHaveCount(0);
      });
    } finally {
      await toMicrosoft('/call', { joinUrl, office: MEETINGS_BASE, event: callEvent('callEnded', []) }).catch(() => {});
    }
  });
});

test.describe('hanging up while still in the room', () => {
  test('the figure walks to its desk at once; a step by hand just before the report keeps it there; a subscription made anew walks nobody', async ({ page, tr, who, lang, problems }) => {
    test.setTimeout(240_000);
    if (!MEETINGS_BASE || !TENANT) throw new Error('global-setup.ts did not start the office with Microsoft\'s reports');
    const locale = lang === 'de' ? 'de-DE' : 'en-US';
    await freshLibrary();
    const owner = await tradeAs(teamsOwner(), MEETINGS_BASE);
    expect((await owner.call('GET', '/api/admin/settings')).json).toMatchObject({ meetingWalk: true, meetingDisplay: true });
    const ida = teamsPerson(who('Ida'));
    // Ida has a desk of her own, handed out by an owner.
    const me = await tradeAs(ida, MEETINGS_BASE);
    const memberId = (await me.call('GET', '/api/me')).json.memberId as string;
    const desks = (await owner.call('GET', '/api/desks')).json.desks as { areaId: number; memberId: string | null }[];
    const desk = desks.find(d => !d.memberId);
    if (!desk) throw new Error('no free desk in the office of the meetings');
    expect((await owner.call('POST', `/api/desks/${desk.areaId}/assign`, { memberId })).status).toBe(200);
    let joinUrl = '';
    // The steps the page sends the office (move.step, by name in the packed frame): watched from before the page opens.
    const steps: string[] = [];
    page.on('websocket', ws => ws.on('framesent', f => { if (Buffer.from(f.payload as any).toString('latin1').includes('move.step')) steps.push('step'); }));
    try {
      const inside = await intoTheLibrary(page, ida, { tr, locale, problems, press: true });
      const frame = inside.frame;
      joinUrl = inside.joinUrl;

      await test.step('Microsoft reports her out of the call while she stands in the room: she walks to her desk at once', async () => {
        expect((await reportIn(joinUrl, 'p-1', ida)).status).toBe(202);
        await page.waitForTimeout(3500);
        expect((await reportOut(joinUrl, 'p-1', ida)).status).toBe(202);
        await (await inRoom(frame, LIBRARY, tr)).not.toContainText(tr('places.room.here'), { timeout: 15_000 });
        // At her own desk: giving it up is offered there.
        await placeTool(frame, 'release-desk', 30_000);
        await page.keyboard.press('Escape');
      });

      await test.step('a step by hand just before Microsoft reports her out: she stays in the room', async () => {
        await goTo(frame, LIBRARY, tr);
        expect((await reportIn(joinUrl, 'p-2', ida)).status).toBe(202);
        await page.waitForTimeout(3500);
        await escapeToMap(frame);
        // A turn and a step, then the report: within the moment a step keeps her where she is.
        steps.length = 0;
        await page.keyboard.press('ArrowUp');
        await page.waitForTimeout(300);
        await page.keyboard.press('ArrowUp');
        await expect.poll(() => steps.length, { message: 'a step by hand was sent', timeout: 2000 }).toBeGreaterThan(0);
        expect((await reportOut(joinUrl, 'p-2', ida)).status).toBe(202);
        await page.waitForTimeout(6000);
        await (await inRoom(frame, LIBRARY, tr)).toContainText(tr('places.room.here'));
      });

      await test.step('Microsoft drops the subscription during the call: the office makes it anew, forgets who is inside, and walks nobody', async () => {
        expect((await reportIn(joinUrl, 'p-3', ida)).status).toBe(202);
        const was = await subscriptionOf(joinUrl);
        expect(was).toBeTruthy();
        expect((await lifecycleOf(joinUrl, 'subscriptionRemoved')).status).toBe(202);
        await expect.poll(() => subscriptionOf(joinUrl), { timeout: 20_000, message: 'a new subscription for the meeting' }).not.toBe(was);
        await expect.poll(() => subscriptionOf(joinUrl)).toBeTruthy();
        await page.waitForTimeout(6000);
        await (await inRoom(frame, LIBRARY, tr)).toContainText(tr('places.room.here'));
      });
    } finally {
      if (joinUrl) await toMicrosoft('/call', { joinUrl, office: MEETINGS_BASE, event: callEvent('callEnded', []) }).catch(() => {});
      await owner.call('POST', `/api/desks/${desk.areaId}/unassign`);
    }
  });
});

