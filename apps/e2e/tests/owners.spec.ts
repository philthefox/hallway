import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { clearCentre } from './redesign.ts';
import { closeManage, map, closeSettings, dialog, expect, expectNoPlaceTool, placeTool, expectFirstVisit, expectInOffice, expectNoFirstVisit, expectOwnerTools, expectToast, floorCanvas, lookUp, manage, manageMember, manageOpener, manageView, openManageByKeyboard, openPeople, openSettings, OWNER, question, searchField, settingsView, signIn, signInField, signInOwner, tabTo, test, toast, tool, petAway } from './office.ts';

// Clicks here mean the floor: the office pet stays at home (office.ts, `petAway`).
test.beforeEach(async ({ baseURL }) => { await petAway(baseURL!); });

/** The sentence of the activity log for what was just done, looked for among the newest entries. */
async function expectLogged(page: Page, action: string, text: string): Promise<void> {
  const body = await manage(page, 'log');
  await expect(body.getByTestId('log-entry').filter({ hasText: text }).first()).toBeVisible();
  await expect(body.locator(`[data-testid="log-entry"][data-action="${action}"]`).first()).toBeVisible();
}


/** Types the name into the sign-in card of a page that is signed out, and enters. */
async function enter(page: Page, name: string): Promise<void> {
  await page.goto('/');
  await signInField(page).fill(name);
  await page.getByTestId('signin-enter').click();
}

test('only owners see "manage the office", and it lists the members with what the office knows of them', async ({ page, join, tr }) => {
  const bo = await join('Bo');
  await expectOwnerTools(bo.page, false);

  await signInOwner(page);
  await manage(page, 'members');
  await expect(manageView(page)).toHaveAccessibleName(tr('settings.title'));
  // One view for the person's own settings and for the office: its list of sections has a group named "Manage the office".
  await expect(manageView(page).getByRole('group', { name: tr('manage.title'), exact: true })).toBeVisible();

  // The owner's own line comes first, marked, without the buttons to block or remove oneself.
  const first = page.getByTestId('manage-member').first();
  await expect(first).toContainText(OWNER);
  await expect(first).toContainText(tr('manage.member.you'));
  await expect(first.getByTestId('member-role')).toHaveText(tr('role.owner'));
  await expect(first.getByTestId('member-block')).toHaveCount(0);
  await expect(first.getByTestId('member-remove')).toHaveCount(0);

  // Searching finds one person, with role, presence and desk.
  const row = await manageMember(page, bo.name);
  await expect(page.getByTestId('manage-count')).toHaveText(tr('manage.members.count', { count: 1 }));
  await expect(row.getByTestId('member-role')).toHaveText(tr('role.member'));
  await expect(row).toHaveAttribute('data-connection', 'online');
  await expect(row).toContainText(tr('manage.member.online'));
  await expect(row).toContainText(tr('manage.member.noDesk'));
  await page.getByTestId('manage-search').fill('nobody is called this');
  await expect(page.getByTestId('manage-body')).toContainText(tr('manage.members.none', { query: 'nobody is called this' }));
});

test('a long list of members draws only the lines in view', async ({ page }) => {
  await signInOwner(page);
  const members = Array.from({ length: 400 }, (_, i) => ({
    id: `fake-${i}`, name: `Person ${String(i).padStart(3, '0')}`, email: `p${i}@example.test`, role: 'member', provider: 'dev', connection: 'never', status: 'offline',
    lastSeenAt: null, blocked: false, blockId: null, deskId: null, teamsConnected: false, ownerByConfig: false,
  }));
  await page.route('**/api/admin/members', route => route.fulfill({ json: { members } }));
  await manage(page, 'members');
  await expect(page.getByTestId('manage-members')).toHaveAttribute('data-total', '400');
  expect(await page.getByTestId('manage-member').count()).toBeLessThan(40);
  await expect(page.getByTestId('manage-member').first()).toContainText('Person 000');
  // Scrolled to the end, the last one is there and the first is not.
  await page.getByTestId('manage-body').evaluate(el => { el.scrollTop = el.scrollHeight; });
  await expect(page.getByTestId('manage-member').last()).toContainText('Person 399');
  await expect(page.getByTestId('manage-member').filter({ hasText: 'Person 000' })).toHaveCount(0);
  expect(await page.getByTestId('manage-member').count()).toBeLessThan(40);
});

test('an owner blocks a member: they land on the blocked screen and cannot sign in again, until the block is lifted', async ({ page, join, tr }) => {
  const bo = await join('Bo');
  await signInOwner(page);
  const row = await manageMember(page, bo.name);
  await row.getByTestId('member-block').click();

  // A question first, which says what happens. "Cancel" leaves everything as it was.
  await expect(question(page)).toHaveAccessibleName(tr('manage.block.title', { name: bo.name }));
  await expect(question(page)).toContainText(tr('manage.block.text'));
  await page.getByTestId('confirm-no').click();
  await expect(manageView(page)).toHaveAccessibleName(tr('settings.title'));
  await expect(bo.page.getByTestId('ended')).toHaveCount(0);

  await (await manageMember(page, bo.name)).getByTestId('member-block').click();
  await page.getByTestId('confirm-yes').click();
  await expectToast(page, tr('manage.done.blocked', { name: bo.name }));

  // The member is out at once, and told why.
  await expect(bo.page.getByTestId('ended')).toHaveAttribute('data-reason', 'blocked');
  await expect(bo.page.getByTestId('ended')).toContainText(tr('ended.blocked'));
  // Signing in again is refused, in a sentence of the page.
  await enter(bo.page, bo.name);
  await expect(bo.page.getByTestId('signin-error')).toHaveAttribute('data-problem', 'blocked');
  await expect(floorCanvas(bo.page)).toHaveCount(0);

  // The owner sees the account as blocked, in the list of members and in the list of blocks.
  await expect(await manageMember(page, bo.name)).toHaveAttribute('data-blocked', 'true');
  const blocked = await manage(page, 'blocked');
  const entry = blocked.getByTestId('manage-block').filter({ hasText: bo.name });
  await expect(entry).toContainText(OWNER);
  await expectLogged(page, 'member.block', tr('audit.member.block', { actor: OWNER, target: bo.name }));

  // Lifted: the person can come in again.
  await manage(page, 'blocked');
  await entry.getByTestId('block-lift').click();
  await expectToast(page, tr('manage.done.unblocked', { name: bo.name }));
  await expect(entry).toHaveCount(0);
  await enter(bo.page, bo.name);
  await expectInOffice(bo.page);
  await expectLogged(page, 'member.unblock', tr('audit.member.unblock', { actor: OWNER, target: bo.name }));
});

test('a change of role takes effect at once, and the last owner cannot stop being one', async ({ page, join, tr }) => {
  const bo = await join('Bo');
  await signInOwner(page);
  await expectOwnerTools(bo.page, false);

  // One click changes nothing: it asks, with what follows said in full. "Cancel" leaves the role as it was.
  let row = await manageMember(page, bo.name);
  await expect(row.getByTestId('member-role-change')).toHaveAttribute('aria-haspopup', 'dialog');
  await row.getByTestId('member-role-change').click();
  await expect(question(page)).toHaveAccessibleName(tr('card.role.owner.title', { name: bo.name }));
  await expect(question(page)).toContainText(tr('card.role.owner.text', { name: bo.name }));
  await page.getByTestId('confirm-no').click();
  await expect(manageView(page)).toHaveAccessibleName(tr('settings.title'));
  await expect(row.getByTestId('member-role-change')).toBeFocused();
  await expect(row.getByTestId('member-role')).toHaveText(tr('role.member'));
  await expectOwnerTools(bo.page, false);

  await row.getByTestId('member-role-change').click();
  await page.getByTestId('confirm-yes').click();
  await expectToast(page, tr('manage.done.role.owner', { name: bo.name }));
  await expect(row.getByTestId('member-role')).toHaveText(tr('role.owner'));
  // No reload on the other side: the entry for owners is simply there.
  await expectOwnerTools(bo.page, true);
  await manage(bo.page, 'members');
  await expect(manageView(bo.page)).toHaveAccessibleName(tr('settings.title'));

  // And back: the dialog the other person has open closes, and the entry goes.
  row = await manageMember(page, bo.name);
  await row.getByTestId('member-role-change').click();
  await expect(question(page)).toHaveAccessibleName(tr('card.role.member.title', { name: bo.name }));
  await expect(question(page)).toContainText(tr('card.role.member.text', { name: bo.name }));
  await page.getByTestId('confirm-yes').click();
  await expectToast(page, tr('manage.done.role.member', { name: bo.name }));
  // (The view itself stays: it is their own settings too. What belongs to the office is gone from it.)
  await expect(bo.page.getByTestId('manage-body')).toHaveCount(0);
  await expect(bo.page.getByTestId('manage-tab-members')).toHaveCount(0);
  await expect(manageView(bo.page)).toHaveAttribute('data-section', 'me');
  await closeSettings(bo.page);
  await expectOwnerTools(bo.page, false);

  // The only owner left: the office refuses, and the page says why in its own words.
  const self = await manageMember(page, OWNER);
  await self.getByTestId('member-role-change').click();
  await page.getByTestId('confirm-yes').click();
  await expectToast(page, tr('manage.error.last_owner'));
  await expect(self.getByTestId('member-role')).toHaveText(tr('role.owner'));

  await expectLogged(page, 'member.setRole', tr('audit.member.setRole.owner', { actor: OWNER, target: bo.name }));
  await expect(page.getByTestId('log-entry').filter({ hasText: tr('audit.member.setRole.member', { actor: OWNER, target: bo.name }) }).first()).toBeVisible();
});

test('an owner removes a member after a question that says what is deleted', async ({ page, join, tr }) => {
  const bo = await join('Bo');
  await signInOwner(page);
  await (await manageMember(page, bo.name)).getByTestId('member-remove').click();
  await expect(question(page)).toHaveAccessibleName(tr('manage.remove.title', { name: bo.name }));
  for (const key of ['manage.remove.what.account', 'manage.remove.what.sessions', 'manage.remove.what.invites', 'manage.remove.stays'] as const) await expect(question(page)).toContainText(tr(key));
  await page.getByTestId('confirm-yes').click();
  await expectToast(page, tr('manage.done.removed', { name: bo.name }));
  await expect(bo.page.getByTestId('ended')).toHaveAttribute('data-reason', 'kicked');
  await manage(page, 'members');
  await page.getByTestId('manage-search').fill(bo.name);
  await expect(page.getByTestId('manage-member')).toHaveCount(0);
  // The entry stays, without the name: the account it belonged to is gone.
  await expectLogged(page, 'member.kick', tr('audit.member.kick', { actor: OWNER, target: tr('audit.someoneTarget') }));
});

test('invitations: made with an expiry and a number of uses, shown once, listed and revoked', async ({ page, browser, baseURL, locale, tr, problems }) => {
  await signInOwner(page);
  const body = await manage(page, 'guests');
  await page.getByTestId('invite-hours').selectOption('1');
  await page.getByTestId('invite-uses').fill('3');
  await page.getByTestId('manage-invite-create').click();
  await expect(page.getByTestId('invite-made')).toContainText(tr('manage.invites.once'));
  const link = await page.getByTestId('manage-invite-link').inputValue();
  expect(link).toContain('invite=');

  // Listed with its state, but never again with its link.
  const listed = body.getByTestId('manage-invite').first();
  await expect(listed).toContainText(OWNER);
  await expect(listed).toContainText(tr('manage.invites.state', { uses: 0, max: 3, until: 'UNTIL' }).split('UNTIL')[0]);
  await page.getByTestId('invite-another').click();
  await expect(page.getByTestId('manage-invite-link')).toHaveCount(0);
  await expect(body).not.toContainText(new URL(link).searchParams.get('invite')!);

  // Revoked: gone from the list, and the link lets nobody in.
  const id = await listed.getAttribute('data-invite');
  await listed.getByTestId('invite-revoke').click();
  await expectToast(page, tr('manage.done.revoked'));
  await expect(body.locator(`[data-invite="${id}"]`)).toHaveCount(0);
  const context = await browser.newContext({ baseURL, locale });
  try {
    const guest = await context.newPage();
    guest.on('pageerror', err => problems.push(`uncaught error (guest): ${err.message}`));
    await guest.goto(link);
    await signInField(guest).fill('Gus Guest');
    await guest.getByTestId('signin-enter').click();
    await expect(guest.getByTestId('signin-error')).toHaveAttribute('data-problem', 'invite');
  } finally { await context.close(); }

  await expectLogged(page, 'invite.create', tr('audit.invite.create', { actor: OWNER }));
  await expectLogged(page, 'invite.revoke', tr('audit.invite.revoke', { actor: OWNER }));
});

test('guests: one is let in and later removed, one is turned away', async ({ page, browser, baseURL, locale, tr, who, problems }) => {
  await signInOwner(page);
  const body = await manage(page, 'guests');
  await page.getByTestId('invite-uses').fill('2');
  await page.getByTestId('manage-invite-create').click();
  const link = await page.getByTestId('manage-invite-link').inputValue();

  const contexts: import('@playwright/test').BrowserContext[] = [];
  try {
    const arrive = async (first: string) => {
      const context = await browser.newContext({ baseURL, locale });
      contexts.push(context);
      const guest = await context.newPage();
      guest.on('pageerror', err => problems.push(`uncaught error (guest): ${err.message}`));
      const name = who(first);
      await guest.goto(link);
      await signInField(guest).fill(name);
      await guest.getByTestId('signin-enter').click();
      await expect(guest.getByTestId('lobby')).toBeVisible();
      return { guest, name };
    };

    const gia = await arrive('Gia');
    const waiting = body.getByTestId('manage-waiting').filter({ hasText: gia.name });
    await waiting.getByTestId('guest-admit').click();
    await expectToast(page, tr('manage.done.admitted', { name: gia.name }));
    await expect(gia.guest.getByTestId('lobby')).toHaveCount(0);
    await expectInOffice(gia.guest);
    await expectFirstVisit(gia.guest);
    // Now among the guests who are in, and from there shown the door.
    const present = body.getByTestId('manage-guest').filter({ hasText: gia.name });
    await expect(present).toBeVisible();
    await expect(waiting).toHaveCount(0);

    const gil = await arrive('Gil');
    await body.getByTestId('manage-waiting').filter({ hasText: gil.name }).getByTestId('guest-deny').click();
    await expectToast(page, tr('manage.done.denied', { name: gil.name }));
    await expect(gil.guest.getByTestId('ended')).toHaveAttribute('data-reason', 'denied');

    await present.getByTestId('guest-remove').click();
    await expectToast(page, tr('manage.done.removed', { name: gia.name }));
    await expect(gia.guest.getByTestId('ended')).toBeVisible();
    await expect(present).toHaveCount(0);
  } finally { for (const c of contexts) await c.close(); }

  await expectLogged(page, 'guest.admit', tr('audit.guest.admit', { actor: OWNER, target: tr('audit.someoneTarget') }));
  await expect(page.locator('[data-testid="log-entry"][data-action="guest.deny"]').first()).toBeVisible();
  await expect(page.locator('[data-testid="log-entry"][data-action="guest.remove"]').first()).toBeVisible();
});

/** Opens the desks of the owner's dialog, with the office as it starts: members may take a free desk. */
async function desks(page: Page): Promise<import('@playwright/test').Locator> {
  const body = await manage(page, 'desks');
  if (!await page.getByTestId('desk-claim').isChecked()) await page.getByTestId('desk-claim').check();
  return body;
}

/** The first desk on the owner's list that nobody has. */
const freeDesk = (page: Page) => page.locator('[data-testid="manage-desk"][data-owner=""]').first();

test('desks: an owner assigns one from the list, the member walks there and gives it up', async ({ page, join, tr }) => {
  const bo = await join('Bo');
  await signInOwner(page);
  const body = await desks(page);
  // Nothing to assign before a member is chosen.
  await expect(body.getByTestId('desk-assign')).toHaveCount(0);
  await expect(page.getByTestId('desk-pick')).toBeDisabled();
  await page.getByTestId('desk-member').selectOption({ label: bo.name });
  const desk = freeDesk(page);
  const id = await desk.getAttribute('data-desk');
  const mine = body.locator(`[data-desk="${id}"]`);
  await desk.getByTestId('desk-assign').click();
  await expect(mine).toContainText(bo.name);
  await expectToast(page, bo.name);
  // The member is told, without asking.
  await expect(toast(bo.page, tr('toast.deskYours')).last()).toBeVisible();
  await expectLogged(page, 'desk.assign', tr('audit.desk.assign', { actor: OWNER, target: bo.name }));

  // At their desk, the member can give it up.
  // (Giving a desk up is never on the dock itself, where it is too easily pressed: it is in the "more" menu.)
  await expectNoPlaceTool(bo.page, 'release-desk');
  await (await placeTool(bo.page, 'desk')).click();
  const release = await placeTool(bo.page, 'release-desk', 30_000);
  await expect(release).toHaveAccessibleName(tr('tools.releaseDesk'));
  await release.click();
  await expectToast(bo.page, tr('toast.deskGone'));
  await expectNoPlaceTool(bo.page, 'release-desk');
  // Free again: standing on it, the member may take it, as long as the office allows that.
  await expect(await placeTool(bo.page, 'take-desk')).toHaveAccessibleName(tr('tools.takeDesk'));
  await bo.page.keyboard.press('Escape');
  await manage(page, 'desks');
  await expect(mine).toHaveAttribute('data-owner', '');

  // The owner switches that off: the offer goes, for everyone, at once. And on again.
  await page.getByTestId('desk-claim').uncheck();
  await expectToast(page, tr('manage.done.claim.off'));
  await expectNoPlaceTool(bo.page, 'take-desk');
  await page.getByTestId('desk-claim').check();
  await expectToast(page, tr('manage.done.claim.on'));
  await (await placeTool(bo.page, 'take-desk')).click();
  await expectToast(bo.page, tr('toast.deskYours'));
  await expect(mine).toContainText(bo.name);

  // The owner takes it back.
  await mine.getByTestId('desk-unassign').click();
  await expect(mine).toHaveAttribute('data-owner', '');
  await expect(toast(bo.page, tr('toast.deskGone')).last()).toBeVisible();
  await expectLogged(page, 'desk.unassign', tr('audit.desk.unassign', { actor: OWNER }));
  await expect(page.getByTestId('log-entry').filter({ hasText: tr('audit.space.deskClaim.off', { actor: OWNER }) }).first()).toBeVisible();
});

test('desks: an owner picks one on the map for a member, and can leave that mode', async ({ page, join, tr }) => {
  const bo = await join('Bo');
  await signInOwner(page);
  let body = await desks(page);

  // The owner needs a place on the map that is certainly a desk: their own, where "go to my desk" takes them.
  await page.getByTestId('desk-member').selectOption({ label: OWNER });
  const desk = freeDesk(page);
  const id = await desk.getAttribute('data-desk');
  await desk.getByTestId('desk-assign').click();
  const row = body.locator(`[data-desk="${id}"]`);
  await expect(row).toContainText(OWNER);
  await closeManage(page);
  await (await placeTool(page, 'desk')).click();
  await (await placeTool(page, 'release-desk', 30_000)).click();
  await placeTool(page, 'take-desk');
  await page.keyboard.press('Escape');

  // Picking for the member: the dialog steps aside, a note says what to do, Escape goes back.
  body = await manage(page, 'desks');
  await page.getByTestId('desk-member').selectOption({ label: bo.name });
  await page.getByTestId('desk-pick').click();
  await expect(manageView(page)).toHaveCount(0);
  await expect(page.getByTestId('picking')).toContainText(tr('pick.text', { name: bo.name }));
  await expect(page.getByTestId('picking-cancel')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('picking')).toHaveCount(0);
  await expect(page.getByTestId('manage-body')).toHaveAttribute('data-tab', 'desks');
  // The member chosen before is still chosen.
  await expect(page.getByTestId('desk-member').locator('option:checked')).toHaveText(bo.name);

  // Again, and this time a click on the desk the owner stands on: the figure is where the camera looks.
  await page.getByTestId('desk-pick').click();
  await page.waitForTimeout(900);
  // (The middle of what the lists and bars leave free of the map, which is where the camera keeps the figure.)
  const middle = await clearCentre(page);
  await page.mouse.click(middle.x, middle.y);
  await expectToast(page, bo.name);
  await expect(toast(bo.page, tr('toast.deskYours')).last()).toBeVisible();
  // Back in the dialog, where the desk now shows its new owner. Nobody walked anywhere.
  await expect(page.getByTestId('manage-body')).toHaveAttribute('data-tab', 'desks');
  await expect(page.locator(`[data-testid="manage-desk"][data-desk="${id}"]`)).toContainText(bo.name);

  await page.locator(`[data-testid="manage-desk"][data-desk="${id}"]`).getByTestId('desk-unassign').click();
  await expect(page.locator(`[data-testid="manage-desk"][data-desk="${id}"]`)).toHaveAttribute('data-owner', '');
});

test('the activity log is newest first, says how long entries are kept, and shows an unknown action by its code', async ({ page, tr }) => {
  await signInOwner(page);
  const real = await manage(page, 'log');
  await expect(real.getByTestId('log-retention')).toContainText(tr('manage.log.retention', { count: 90 }));
  await closeManage(page);
  // Two things the owner does, one after the other: the later one stands first. (Put back by the second.)
  for (const deskClaim of [false, true]) expect(await page.evaluate(async on => (await fetch('/api/admin/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ deskClaim: on }) })).status, deskClaim)).toBe(200);
  await manage(page, 'log');
  await expect(real.getByTestId('log-entry').nth(0)).toContainText(tr('audit.space.deskClaim.on', { actor: OWNER }));
  await expect(real.getByTestId('log-entry').nth(1)).toContainText(tr('audit.space.deskClaim.off', { actor: OWNER }));
  // The owner signed in a moment ago, as many did before in this office. That somebody opened the
  // office is no entry: the log is about what was done to the office.
  await expect(real.locator('[data-testid="log-entry"][data-action^="signin"], [data-testid="log-entry"][data-action="signout"]')).toHaveCount(0);
  await closeManage(page);

  // Pages: fifty at a time, more on request, and an end.
  const entry = (id: number, action = 'invite.create') => ({ id, at: 1_700_000_000_000 + id * 60_000, action, actor: { memberId: 'x', name: 'Ada Example' }, target: '', targetName: null, detail: {} });
  await page.route('**/api/admin/audit*', route => {
    const before = Number(new URL(route.request().url()).searchParams.get('before')) || 0;
    return route.fulfill({ json: before
      ? { entries: [entry(50, 'teams.meeting.kept'), entry(49, 'invite.revoke')], next: null, retentionDays: 30 }
      : { entries: Array.from({ length: 50 }, (_, i) => entry(100 - i)), next: 51, retentionDays: 30 } });
  });
  const body = await manage(page, 'log');
  await expect(body.getByTestId('log-entry')).toHaveCount(50);
  await expect(body.getByTestId('log-retention')).toContainText(tr('manage.log.retention', { count: 30 }));
  await body.getByTestId('log-more').click();
  await expect(body.getByTestId('log-entry')).toHaveCount(52);
  await expect(body.getByTestId('log-end')).toHaveText(tr('manage.log.end'));
  await expect(body.locator('[data-action="teams.meeting.kept"] code')).toHaveText('teams.meeting.kept');
  await expect(body.getByTestId('log-entry').last()).toContainText(tr('audit.invite.revoke', { actor: 'Ada Example' }));
});

test('settings: download my data gives a file with valid JSON about the person', async ({ page, who, tr }) => {
  const name = who('Dana');
  await signIn(page, name);
  await openSettings(page, 'account');
  await expect(page.getByTestId('export-data')).toHaveText(tr('settings.export'));
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-data').click()]);
  expect(download.suggestedFilename()).toMatch(/\.json$/);
  const data = JSON.parse(readFileSync(await download.path(), 'utf8'));
  expect(data.account.name).toBe(name);
  expect(data.account).toHaveProperty('tourSeen', true);
  await expectToast(page, tr('settings.export.done'));
  // No Teams in this office, so no switch for its notifications.
  await expect(page.getByTestId('notifications')).toHaveCount(0);
});

test('settings: Teams notifications can be switched off where the office sends them, and the choice is kept', async ({ page, who, tr }) => {
  // This office has no Teams. The page is told that it has, to see the switch: what it sends is checked.
  await page.route('**/api/me', async route => {
    if (route.request().method() !== 'GET') return route.fallback();
    const res = await route.fetch();
    if (res.status() !== 200) return route.fulfill({ response: res });
    return route.fulfill({ response: res, json: { ...await res.json(), notifications: { available: true, enabled: true } } });
  });
  await signIn(page, who('Nia'));
  await openSettings(page, 'notifications');
  const toggle = page.getByTestId('notifications');
  await expect(toggle).toBeChecked();
  await expect(page.getByRole('switch', { name: tr('settings.notifications.switch') })).toBeVisible();
  const [sent] = await Promise.all([page.waitForRequest(r => r.url().endsWith('/api/me/settings') && r.method() === 'POST'), toggle.uncheck()]);
  expect(sent.postDataJSON()).toEqual({ teamsNotifications: false });
  expect((await (await sent.response())!.json()).teamsNotifications).toBe(false);
  await expect(toggle).not.toBeChecked();
});

test('settings: deleting the account asks for a typed word, then the person is out and starts anew', async ({ page, who, tr }) => {
  const name = who('Del');
  await signIn(page, name);
  await openSettings(page, 'account');
  await page.getByTestId('delete-account').click();
  await expect(dialog(page)).toHaveAccessibleName(tr('account.delete.title'));
  for (const key of ['account.delete.what.account', 'account.delete.what.sessions', 'account.delete.what.invites', 'account.delete.stays'] as const) await expect(dialog(page)).toContainText(tr(key));

  // Not without the word. "Cancel" goes back to the settings.
  await expect(page.getByTestId('delete-confirm')).toBeDisabled();
  await page.getByTestId('delete-word').fill('yes');
  await expect(page.getByTestId('delete-confirm')).toBeDisabled();
  await page.getByTestId('delete-cancel').click();
  await expect(settingsView(page)).toHaveAccessibleName(tr('settings.title'));

  await page.getByTestId('delete-account').click();
  await page.getByTestId('delete-word').fill(tr('account.delete.word'));
  await page.getByTestId('delete-confirm').click();
  await expect(page.getByTestId('ended')).toHaveAttribute('data-reason', 'deleted');
  await expect(page.getByTestId('ended')).toContainText(tr('ended.deleted'));

  // Signing in with the same name is a first visit again: the office remembers nothing, so the tour comes.
  await page.evaluate(() => localStorage.clear());
  await enter(page, name);
  await expectInOffice(page);
  await expectFirstVisit(page);
});

test('settings: the only owner cannot delete their account, and is told what to do first', async ({ page, tr }) => {
  await signInOwner(page);
  await openSettings(page, 'account');
  await page.getByTestId('delete-account').click();
  await page.getByTestId('delete-word').fill(tr('account.delete.word').toUpperCase());
  await page.getByTestId('delete-word').press('Enter');
  await expect(page.getByTestId('delete-error')).toHaveText(tr('account.delete.lastOwner'));
  await expect(page.getByTestId('ended')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expectInOffice(page);
});

test('the first visit is remembered at the office: not again in a second browser, for a member', async ({ page, who, browser, baseURL, locale, problems }) => {
  const name = who('Tess');
  await signIn(page, name);
  const context = await browser.newContext({ baseURL, locale });
  try {
    const second = await context.newPage();
    second.on('pageerror', err => problems.push(`uncaught error (second browser): ${err.message}`));
    await enter(second, name);
    await expectInOffice(second);
    await expectNoFirstVisit(second);
  } finally { await context.close(); }
});

test('the people list puts oneself first, then who is in, then who is not, and can be grouped by team', async ({ page, who, join, tr }) => {
  const me = who('Zed');
  await signIn(page, me);
  const bo = await join('Bo');
  const gone = await join('Abe');
  await gone.context.close();
  const panel = await openPeople(page);
  // Whoever left is counted as gone after a moment, and then stands under "not in".
  await expect(panel.locator('[data-section="absent"]')).toBeVisible({ timeout: 30_000 });
  await expect(panel.locator('[data-section="present"]')).toContainText(tr('people.present'));
  await expect(panel.getByTestId('person-row').first()).toContainText(me);
  const order = async () => panel.locator('[data-section], [data-testid="person-row"]').evaluateAll(els => els.map(el => (el as HTMLElement).dataset.section ?? 'row'));
  const first = await order();
  expect(first[0]).toBe('present');
  expect(first.indexOf('absent')).toBeGreaterThan(2);
  expect(first.filter(x => x !== 'row')).toEqual(['present', 'absent']);
  await expect(panel.getByTestId('person-row').filter({ hasText: bo.name })).toBeVisible();

  // By team, as before, and back.
  const by = page.getByTestId('roster-by-team');
  await expect(by).toHaveAttribute('aria-pressed', 'false');
  await by.click();
  await expect(by).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.locator('[data-section="team"]').first()).toBeVisible();
  await expect(panel.locator('[data-section="present"]')).toHaveCount(0);
  // This heading comes after the teams, and a long list draws only what is in view: found with the search.
  await lookUp(page, bo.name);
  await expect(panel.getByRole('heading', { name: new RegExp(`^${tr('people.team.noDesk')}`) })).toBeVisible();
  await searchField(page).fill('');
  await by.click();
  await expect(panel.locator('[data-section="present"]')).toBeVisible();
});

test('with the keyboard alone: an owner opens the dialog, goes through its parts, blocks someone and lifts the block', async ({ page, join, tr }) => {
  const bo = await join('Bo');
  await signInOwner(page);
  await openManageByKeyboard(page);
  await expect(manageView(page)).toHaveAccessibleName(tr('settings.title'));

  // Every section is a button that says whether it is the one shown. The focus never leaves the view.
  for (const tab of ['guests', 'desks', 'log', 'members'] as const) {
    await tabTo(page, `manage-tab-${tab}`);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId(`manage-tab-${tab}`)).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('manage-body')).toHaveAttribute('data-tab', tab);
    expect(await manageView(page).evaluate(el => el.contains(document.activeElement))).toBe(true);
  }
  // Who is blocked is the other half of the members: a choice of two, moved with the arrow keys.
  const toBlocked = async () => {
    await tabTo(page, 'members-all');
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('manage-tab-blocked')).toBeFocused();
    await expect(page.getByTestId('manage-tab-blocked')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('manage-body')).toHaveAttribute('data-tab', 'blocked');
  };
  await toBlocked();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('members-all')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('manage-body')).toHaveAttribute('data-tab', 'members');
  expect(await manageView(page).evaluate(el => el.contains(document.activeElement))).toBe(true);

  // Search, then to the button that blocks, through the question, and the answer.
  await tabTo(page, 'manage-search');
  await page.keyboard.type(bo.name);
  await expect(page.getByTestId('manage-member')).toHaveCount(1);
  await tabTo(page, 'member-block');
  await expect(page.getByRole('button', { name: tr('manage.member.block.label', { name: bo.name }), exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(question(page)).toHaveAccessibleName(tr('manage.block.title', { name: bo.name }));
  // Escape is "no".
  await page.keyboard.press('Escape');
  await expect(manageView(page)).toHaveAccessibleName(tr('settings.title'));
  await tabTo(page, 'member-block');
  await page.keyboard.press('Enter');
  await tabTo(page, 'confirm-yes');
  await page.keyboard.press('Enter');
  await expect(bo.page.getByTestId('ended')).toHaveAttribute('data-reason', 'blocked');

  // Escape closes, and the focus is back where it came from.
  await expect(manageView(page)).toHaveAccessibleName(tr('settings.title'));
  await toBlocked();
  await expect(page.getByTestId('manage-block').filter({ hasText: bo.name })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(manageView(page)).toHaveCount(0);
  // What opened the view was an entry of the Ich menu, which is gone: so the focus is on the map (line 960: "its opener or the map").
  await expect(map(page)).toBeFocused();

  // Lifted again from the list of blocks, which is opened the same way once more.
  await openManageByKeyboard(page);
  await toBlocked();
  await expect(page.getByTestId('manage-block').filter({ hasText: bo.name })).toBeVisible();
  for (let i = 0; i < 80; i++) {
    if (await page.evaluate(name => { const el = document.activeElement as HTMLElement | null; return el?.dataset.testid === 'block-lift' && !!el.closest('li')?.textContent?.includes(name); }, bo.name)) break;
    await page.keyboard.press('Tab');
  }
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('manage-block').filter({ hasText: bo.name })).toHaveCount(0);
  // (The button that was pressed went with its line. Where the focus is after that is the test at the end of this file.)
});

test('after a block is lifted with the keyboard the focus is still in the view, and Escape closes it', async ({ page, join }) => {
  const bo = await join('Bo');
  await signInOwner(page);
  await manage(page, 'members');
  await page.getByTestId('manage-search').fill(bo.name);
  await page.getByTestId('member-block').click();
  await page.getByTestId('confirm-yes').click();
  await expect(bo.page.getByTestId('ended')).toHaveAttribute('data-reason', 'blocked');
  await page.getByTestId('manage-tab-blocked').click();
  const line = page.getByTestId('manage-block').filter({ hasText: bo.name });
  try {
    await line.getByTestId('block-lift').focus();
    await page.keyboard.press('Enter');
    await expect(line).toHaveCount(0);
    expect(await manageView(page).evaluate(el => el.contains(document.activeElement)), 'the focus is in the view').toBe(true);
    await page.keyboard.press('Escape');
    await expect(manageView(page)).toHaveCount(0);
  } finally {
    if (await line.count()) await line.getByTestId('block-lift').click();
  }
});
