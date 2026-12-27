import { expect, openPeople, openToday, test } from './office.ts';
import { EMBEDDED_LAUNCH_NO_COOKIES, TEAMS_BASE, expectInOfficeEmbedded, openInTeams, teamsPerson, tradeAs } from './embedded.ts';

/**
 * The office inside Teams (embedded.ts) in a browser that keeps no cookie for a page in a frame of
 * another site. A file of its own, because that is a way of starting the browser.
 */
test.use({ launchOptions: EMBEDDED_LAUNCH_NO_COOKIES });

test.describe('inside Microsoft Teams, in a client that keeps no cookie of the office', () => {
  test('a Teams client that keeps no cookie: the key is renewed through Teams when it runs out', async ({ page, context, who, problems }) => {
    const tessa = teamsPerson(who('Tessa'));
    const office = await openInTeams(page, tessa, { problems, clock: true, expected: [{ method: 'GET', path: '/api/teams/calendar', status: 401, why: 'asked with a key the office no longer takes, before the page renewed it' }] });
    await expectInOfficeEmbedded(office.frame);
    // The office sent its cookie with the session, and the browser did not keep it.
    expect(office.sentCookie, 'the office sent a cookie with the session').toBe(true);
    expect(await context.cookies(TEAMS_BASE), 'cookies of the office in the browser').toEqual([]);
    expect(office.trades).toHaveLength(1);
    const first = office.trades[0].key!;
    expect(first).toBeTruthy();

    // The calendar asks the office each time it is opened. Once now, with the first key: Teams is connected by then.
    const calendar = () => office.requests.filter(r => r.path === '/api/teams/calendar');
    await openToday(office.frame);
    // (The chip at the top right reads today's entries when Teams is connected, and the view reads them when it opens: one request or two, by which came first.)
    await expect.poll(() => calendar().map(r => ({ status: r.status, first: r.key === first }))).toContainEqual({ status: 200, first: true });
    expect(calendar().every(r => r.status === 200 && r.key === first), 'every request for the calendar so far went out with the first key and was answered').toBe(true);
    expect(calendar().length, 'requests for the calendar on opening it').toBeLessThanOrEqual(2);
    // Away from the calendar (the pane is docked and does not close): opened again, it asks the office again.
    await openPeople(office.frame);

    // An hour and a minute later the key of the page has run out (it is good for an hour): the page
    // asks Teams for a token and trades it for a new key before it asks the office anything.
    await page.clock.setSystemTime(new Date(Date.now() + 61 * 60000));
    await openToday(office.frame);
    await expect.poll(() => office.trades.length).toBe(2);
    const second = office.trades[1];
    expect(second.status).toBe(200);
    expect(second.key).toBeTruthy();
    expect(second.key).not.toBe(first);
    // What was asked went out with the new key and was answered, and the person noticed nothing.
    await expect.poll(() => calendar().map(r => ({ status: r.status, fresh: r.key === second.key }))).toContainEqual({ status: 200, fresh: true });
    expect((await office.asked()).filter(f => f === 'authentication.getAuthToken')).toHaveLength(2);
    // Away from the calendar (the pane is docked and does not close): opened again, it asks the office again.
    await openPeople(office.frame);

    // And a key the office itself no longer takes: a person keeps a handful of them, and the oldest go
    // (MAX_SESSIONS in db.ts: ten). The page is told "not signed in", asks Teams again, and repeats what it asked.
    for (let i = 0; i < 10; i++) expect((await tradeAs(tessa)).status).toBe(200);
    await openToday(office.frame);
    await expect.poll(() => office.trades.length).toBe(3);
    const third = office.trades[2];
    expect(third).toMatchObject({ status: 200, code: null });
    expect([first, second.key]).not.toContain(third.key);
    await expect.poll(() => calendar().slice(-2).map(r => ({ status: r.status, key: r.key === third.key ? 'third' : r.key === second.key ? 'second' : 'other' }))).toEqual([{ status: 401, key: 'second' }, { status: 200, key: 'third' }]);
    await expect(office.frame.getByTestId('teams-gate')).toHaveCount(0);
    await expect(office.frame.getByRole('toolbar').first()).toBeVisible();
    // Nothing on the way was carried by a cookie.
    expect(office.requests.filter(r => r.cookie)).toEqual([]);
    expect(await context.cookies(TEAMS_BASE)).toEqual([]);
  });
});
