import type { Page } from '@playwright/test';
import { closeManage, expect, expectToast, manage, openRoomDetails, signInOwner, test } from './office.ts';
import { ROOM } from './rooms.ts';
import { EMBEDDED_LAUNCH, TEAMS_BASE, expectInOfficeEmbedded, openInTeams, teamsOwner, teamsPerson, toMicrosoft, tradeAs } from './embedded.ts';

/**
 * Former addresses of a room mailbox ("Frühere E-Mail-Adressen"): Exchange keeps the old address of
 * a renamed room mailbox, and meetings made before still name it. Owners give them in the settings
 * and through `POST /api/admin/rooms`; a meeting that names one is a booking of that room.
 */

// The browser of the tests inside Teams for all of them (a setting of a whole file): the first one needs none of it, and minds none.
test.use({ launchOptions: EMBEDDED_LAUNCH });

const BLUE = 5, BOARD = 40;
const tidy = (page: Page, areaId: number) => page.evaluate(id => fetch('/api/admin/rooms', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rooms: [{ areaId: id, mailbox: null, real: false }] }) }), areaId);
const adminRoom = (page: Page, areaId: number) => page.evaluate(async id => ((await (await fetch('/api/admin/rooms')).json()).rooms as any[]).find(r => r.areaId === id), areaId);

test('owners give a room the addresses its mailbox had before, checked, kept, shown again, and gone with the mailbox', async ({ page, tr }) => {
  await signInOwner(page);
  let body = await manage(page, 'rooms');
  const line = () => body.locator(`[data-testid="manage-room"][data-room="${BLUE}"]`);
  try {
    // Without a mailbox there is nothing for former addresses to belong to: no field.
    await expect(line().getByTestId('room-aliases')).toHaveCount(0);
    await line().getByTestId('room-mailbox').fill('juniper@example.com');
    const field = line().getByTestId('room-aliases');
    await expect(field).toBeVisible();
    await expect(field).toHaveAccessibleName(tr('rooms.aliases.label'));
    await expect(field).toHaveAccessibleDescription(tr('rooms.aliases.hint'));
    await expect(line()).toContainText(tr('rooms.aliases.label'));
    // One that is no address is said at the field, by name, and nothing is sent. (Commas, semicolons and spaces all separate.)
    await field.fill('old.blue@example.com; old-blue-at-example');
    await line().getByTestId('room-save').click();
    await expect(line().getByTestId('room-aliases-wrong')).toHaveText(tr('rooms.aliases.wrong', { addresses: 'old-blue-at-example' }));
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    expect((await adminRoom(page, BLUE)).mailbox).toBeNull();
    // Two proper ones, separated by commas.
    await field.fill('old.blue@example.com, Older.Blue@example.com');
    await line().getByTestId('room-save').click();
    await expectToast(page, tr('rooms.done.saved', { room: ROOM.blue }));
    await expect(line()).toHaveAttribute('data-linked', 'true');
    await expect(line().getByTestId('room-save')).toBeDisabled();
    expect(await adminRoom(page, BLUE)).toMatchObject({ mailbox: 'juniper@example.com', aliases: ['old.blue@example.com', expect.stringMatching(/^older\.blue@example\.com$/i)] });

    // Shown again when the settings open anew.
    await closeManage(page);
    body = await manage(page, 'rooms');
    await expect(line().getByTestId('room-mailbox')).toHaveValue('juniper@example.com');
    await expect(line().getByTestId('room-aliases')).toHaveValue(/^old\.blue@example\.com, older\.blue@example\.com$/i);

    // A former address belongs to its room: another room cannot have it as its mailbox.
    const other = body.locator(`[data-testid="manage-room"][data-room="${BOARD}"]`);
    await other.getByTestId('room-mailbox').fill('old.blue@example.com');
    await other.getByTestId('room-save').click();
    await expectToast(page, tr('manage.error.mailbox_in_use'));
    await expect(other).toHaveAttribute('data-linked', 'false');
    await other.getByTestId('room-mailbox').fill('');

    // Unlinked: the former addresses go with the mailbox, and the field with them.
    await line().getByTestId('room-clear').click();
    await expectToast(page, tr('rooms.done.cleared', { room: ROOM.blue }));
    await expect(line()).toHaveAttribute('data-linked', 'false');
    await expect(line().getByTestId('room-aliases')).toHaveCount(0);
    expect(await adminRoom(page, BLUE)).toMatchObject({ mailbox: null, aliases: [] });
  } finally {
    await tidy(page, BLUE);
  }
});

test.describe('through Microsoft', () => {
  test('an entry of a calendar that names a former address of the room mailbox is a booking of that room', async ({ page, who, problems, lang }) => {
    // Magnolia in the office that runs as a Teams app: an address of this run only, and one it had before.
    const PLANET = 42;
    const run = who('x').split(' ')[1];
    const mailbox = `planet.${run}@example.test`, former = `vo-planet.${run}@example.test`;
    const owner = await tradeAs(teamsOwner(), TEAMS_BASE);
    const linked = await owner.call('POST', '/api/admin/rooms', { rooms: [{ areaId: PLANET, mailbox, aliases: [former] }] });
    expect(linked.status).toBe(200);
    expect((linked.json.rooms as any[]).find(r => r.areaId === PLANET)).toMatchObject({ mailbox, aliases: [former] });
    try {
      const rosa = teamsPerson(who('Rosa'));
      const office = await openInTeams(page, rosa, { problems, locale: lang === 'de' ? 'de-de' : 'en-us' });
      await expectInOfficeEmbedded(office.frame);
      await expect.poll(async () => (await tradeAs(rosa)).body.teamsConnected).toBe(true);

      // Made in Outlook before the rename: it names the old address, as attendee and as location.
      const subject = `Retro ${rosa.name}`;
      const start = new Date(); start.setDate(start.getDate() + 1); start.setUTCHours(lang === 'de' ? 9 : 11, 0, 0, 0);
      const at = (ms: number) => ({ dateTime: new Date(ms).toISOString().slice(0, 19), timeZone: 'UTC' });
      await toMicrosoft('/event', { organiser: rosa.oid, event: {
        subject, start: at(start.getTime()), end: at(start.getTime() + 30 * 60000), isOnlineMeeting: true,
        attendees: [{ type: 'resource', emailAddress: { name: 'Magnolia', address: former } }],
        location: { displayName: 'Magnolia', locationEmailAddress: former },
      } });
      // The office reads the calendars again when the owners switch bookings on: off and on, instead of waiting for its next round.
      expect((await owner.call('POST', '/api/admin/settings', { teamsCalendar: false })).status).toBe(200);
      expect((await owner.call('POST', '/api/admin/settings', { teamsCalendar: true })).status).toBe(200);

      const session = await tradeAs(rosa);
      await expect.poll(async () => ((await session.call('GET', `/api/rooms/${PLANET}/bookings`)).json.bookings as any[]).filter(b => b.subject === subject).length, { timeout: 20_000 }).toBe(1);
      const details = await openRoomDetails(office.frame, PLANET);
      await expect(details.getByTestId('room-booking').filter({ hasText: subject })).toHaveCount(1);
    } finally {
      await owner.call('POST', '/api/admin/rooms', { rooms: [{ areaId: PLANET, mailbox: null }] });
    }
  });
});
