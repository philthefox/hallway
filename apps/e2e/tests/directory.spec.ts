import { expect, memberCard, openPeople, personRow, searchField, test } from './office.ts';
import { EMBEDDED_LAUNCH, expectInOfficeEmbedded, openInTeams, teamsOwner, teamsPerson, toMicrosoft, tradeAs, type TeamsPerson } from './embedded.ts';

/**
 * Everyone of the tenant in the office (apps/server/src/directory.ts), in the office that runs as a
 * Teams app: an owner has the directory read, a colleague who never came is in the people list as
 * "not in Hallway yet" with a way to write to them in Teams, and their first sign-in takes over
 * that place. The directory is the stand-in's (`POST /directory`).
 */
test.use({ launchOptions: EMBEDDED_LAUNCH });

const entry = (p: TeamsPerson, more: Record<string, unknown> = {}) => ({ id: p.oid, displayName: p.name, userPrincipalName: p.email, mail: p.email, accountEnabled: true, userType: 'Member', assignedLicenses: [{ skuId: 'sku' }], ...more });

test('people of the directory who never came are in the list, can be written to in Teams, and their first sign-in takes their place', async ({ page, who, tr, lang, problems }) => {
  const owner = await tradeAs(teamsOwner());
  expect(owner.status).toBe(200);
  const nora = teamsPerson(who('Nora')), tessa = teamsPerson(who('Tessa'));
  const room = teamsPerson(who('Room'));
  await toMicrosoft('/directory', [entry(teamsOwner()), entry(nora), entry(room, { assignedLicenses: [] })]);
  try {
    // A Probelauf first: what a reading would do, with nothing changed.
    const tried = await owner.call('POST', '/api/admin/directory/try');
    expect(tried.status).toBe(200);
    expect(tried.json.result).toMatchObject({ ok: true, problem: null });
    expect(tried.json.result.added).toBeGreaterThanOrEqual(1);
    expect(((await owner.call('GET', '/api/admin/members')).json.members as any[]).some(m => m.email === nora.email)).toBe(false);
    const read = await owner.call('POST', '/api/admin/directory');
    expect(read.status).toBe(200);
    expect(read.json.result).toMatchObject({ ok: true, problem: null });
    const listed = ((await owner.call('GET', '/api/admin/members')).json.members as any[]);
    const placed = listed.find(m => m.email === nora.email);
    expect(placed).toMatchObject({ name: nora.name, joined: false, connection: 'never', directory: 'listed' });
    expect(listed.some(m => m.email === room.email), 'a room mailbox is nobody').toBe(false);

    // A colleague sees Nora under "not in", as not in Hallway yet, and can write to her in Teams.
    const office = await openInTeams(page, tessa, { problems, locale: lang === 'de' ? 'de-de' : 'en-us' });
    await expectInOfficeEmbedded(office.frame);
    await openPeople(office.frame);
    await searchField(office.frame).fill(nora.name);
    // (A search shows everyone it finds, those not in unfolded.)
    const row = personRow(office.frame, nora.name);
    await expect(row).toContainText(tr('people.notJoined'));
    await row.dispatchEvent('click');
    await expect(memberCard(office.frame).getByTestId('card-not-joined')).toHaveText(tr('card.notJoined'));
    await expect(memberCard(office.frame).getByTestId('card-chat')).toBeVisible();

    // Her first sign-in takes over that place, and the list says she has been here.
    const herself = await tradeAs(nora);
    expect(herself.status).toBe(200);
    expect((await herself.call('GET', '/api/me')).json.memberId).toBe(placed.id);
    await expect(row).not.toContainText(tr('people.notJoined'));
    expect(((await owner.call('GET', '/api/admin/members')).json.members as any[]).find(m => m.id === placed.id)).toMatchObject({ joined: true });
    // Tidied up for the tests after this one: Nora goes, and stays out of later readings.
    expect((await owner.call('DELETE', `/api/admin/members/${encodeURIComponent(placed.id)}`)).status).toBe(200);
  } finally {
    await toMicrosoft('/directory', []);
  }
});
