import type { Page } from '@playwright/test';
import { conversationCard, expect, expectToast, lookUp, manage, meetingMark, openShortcuts, OWNER, question, signIn, signInOwner, talkAction, test } from './office.ts';
import { ROOM } from './rooms.ts';
import { fakeTeams } from './teams.ts';

/**
 * Talking and calls as the office words them since "Sprechen": the button of a conversation, what
 * owners switch for meetings of calendars and Teams calls, and the line about someone on a call.
 * Teams here is the stand-in of teams.ts: the office of these tests has no Microsoft.
 */

const memberIdOf = async (page: Page): Promise<string> => page.evaluate(async () => (await (await fetch('/api/me')).json()).memberId);

test('the button of a conversation says "Sprechen", is named as talking in Teams, and the list of keys says what Enter presses', async ({ page, who, tr }) => {
  // Teams connected: the button is the one that starts or joins the meeting of the place.
  await fakeTeams(page);
  await signIn(page, who('Ada'));
  const prepared = page.waitForResponse(r => new URL(r.url()).pathname === '/api/teams/meeting/prepare', { timeout: 20_000 });
  await page.goto('/?to=room:41');
  await expect(conversationCard(page).getByRole('heading', { name: ROOM.library })).toBeVisible({ timeout: 30_000 });
  await expect(conversationCard(page)).toHaveAttribute('data-state', 'start');
  await expect(talkAction(page)).toHaveText(tr('talk.action.talk'));
  // For a screen reader the short word says where the talking happens.
  await expect(talkAction(page)).toHaveAccessibleName(tr('talk.action.talk.name'));
  expect(tr('talk.action.talk.name')).toContain(tr('talk.action.talk'));
  // The page asks the office to prepare the meeting while the person stands still. This office has no
  // Teams and prepares none: it says so, as an answer and not as a failure.
  const answer = await prepared;
  expect(answer.status()).toBe(200);
  expect(await answer.json()).toMatchObject({ url: null, code: 'teams_unavailable' });
  await expect(talkAction(page)).toBeEnabled();
  const keys = await openShortcuts(page);
  await expect(keys).toContainText(tr('keys.enter'));
});

test('owners switch who is in a scheduled meeting, Teams calls and walking to a room, are asked both ways, and each is logged', async ({ page, tr, lang }) => {
  await signInOwner(page);
  const body = await manage(page, 'office');
  await expect(body.getByTestId('office-switch')).toHaveCount(8);
  // Walking to rooms says that it walks back too: the switch carries the name the README gives it.
  const walking = lang === 'de' ? 'Für Besprechungen in Räume und zurück gehen' : 'Walk to rooms for meetings and back';
  await expect(body.locator('[data-switch="meetingWalk"]').getByRole('switch', { name: walking, exact: true })).toBeVisible();
  await expect(body.locator('[data-switch="meetingWalk"]')).toContainText(lang === 'de' ? 'zurück an den Schreibtisch' : 'back to their desk');
  for (const name of ['scheduledMeetings', 'callGuess', 'meetingWalk'] as const) {
    const line = body.locator(`[data-switch="${name}"]`);
    // On from the start, with a sentence on what it means.
    await expect(line).toHaveAttribute('data-on', 'true');
    await expect(line).toContainText(tr(`office.switch.${name}`));
    await expect(line).toContainText(tr(`office.switch.${name}.text`));
    await line.getByRole('switch', { name: tr(`office.switch.${name}`), exact: true }).click();
    await expect(question(page)).toContainText(tr(`office.switch.${name}.off.title`));
    await expect(question(page)).toContainText(tr(`office.switch.${name}.off.text`));
    await page.getByTestId('confirm-yes').click();
    await expectToast(page, tr('office.switch.done.off', { what: tr(`office.switch.${name}`) }));
    await expect(line).toHaveAttribute('data-on', 'false');
    await line.getByRole('switch').click();
    await expect(question(page)).toContainText(tr(`office.switch.${name}.on.title`));
    await page.getByTestId('confirm-yes').click();
    await expectToast(page, tr('office.switch.done.on', { what: tr(`office.switch.${name}`) }));
    await expect(line).toHaveAttribute('data-on', 'true');
  }
  expect((await page.evaluate(async () => (await fetch('/api/admin/settings')).json())) as Record<string, boolean>).toMatchObject({ scheduledMeetings: true, callGuess: true, meetingWalk: true });
  // Every change in the activity log, with its own sentence, newest first: meetingWalk on is the last.
  const log = await manage(page, 'log');
  await expect(log.getByTestId('log-entry').nth(0)).toContainText(tr('audit.space.meetingWalk.on', { actor: OWNER }));
  for (const name of ['scheduledMeetings', 'callGuess', 'meetingWalk'] as const) {
    for (const state of ['on', 'off'] as const) await expect(log.getByTestId('log-entry').filter({ hasText: tr(`audit.space.${name}.${state}`, { actor: OWNER }) }).first()).toBeVisible();
  }
});

test('who Teams says is on a call is "on a Teams call since …", two who started together say so, and the owners switch it off for everyone', async ({ page, who, join, tr }) => {
  const fake = await fakeTeams(page);
  const ada = who('Ada');
  await signIn(page, ada);
  const adaId = await memberIdOf(page);
  const bo = await join('Bo');
  const boId = await memberIdOf(bo.page);
  const row = await lookUp(page, bo.name);
  await expect(meetingMark(row)).toHaveCount(0);
  // What the office sends when Teams says InACall: since when, and nobody who switched at the same moment.
  const since = new Date(Date.now() - 4 * 60000).toISOString();
  fake.member(boId, 'teamsNote', 'call');
  fake.member(boId, 'teamsCall', { since, with: null });
  const [before] = tr('call.since', { time: '\u0000' }).split('\u0000');
  await expect(meetingMark(row)).toContainText(before);
  await expect(meetingMark(row)).toHaveText(new RegExp(`^${escape(before)}\\d{1,2}[:.]\\d{2}`));
  // The same in the Profil.
  await row.click();
  await expect(page.getByTestId('member-card').getByTestId('row-meeting')).toContainText(before);
  await page.keyboard.press('Escape');
  // Ada switched to a call at the same moment: said, as a fact about the time.
  fake.member(boId, 'teamsCall', { since, with: adaId });
  const [pairBefore, pairAfter] = tr('call.pair', { time: '\u0000', name: ada }).split('\u0000');
  await expect(meetingMark(row)).toContainText(pairBefore);
  await expect(meetingMark(row)).toContainText(pairAfter);
  // Switched off by the owners: gone for everyone, and back when switched on.
  fake.space('callGuess', false);
  await expect(meetingMark(row)).toHaveCount(0);
  fake.space('callGuess', true);
  await expect(meetingMark(row)).toContainText(pairBefore);
  // Off the call: nothing.
  fake.member(boId, 'teamsCall', null);
  await expect(meetingMark(row)).toHaveCount(0);
});

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
