import type { Page } from '@playwright/test';
import { memberCard, closeSettings, expect, expectToast, lookUp, openSettings, question, signInOwner, test } from './office.ts';
import { probe } from './redesign.ts';
import { memberRecord, mockAya, presenceRecord, type MockAya } from '../../server/src/mock-aya.ts';

/**
 * Aya: an owner connects two organisations, tests them, and everyone sees where colleagues work
 * today, on the card, in the list and on the map; switched off, all of it goes. Aya is a stand-in
 * on this machine (apps/server/src/mock-aya.ts); names, addresses and keys are made up.
 */

const KEY_ONE = 'aya-e2e-key-one-not-real';
const KEY_TWO = 'aya-e2e-key-two-not-real';
const PRESENCE_WS = '01e2epresence0000000000000a';
const PEOPLE_WS = '01e2emasterdata00000000000a';
const OTHER_WS = '01e2esoftware00000000000000';
/** Today where the office counts days (TZ of its server, Europe/Berlin by default). */
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const emailOf = (name: string) => `${name.toLowerCase().replace(/[^a-z0-9]+/g, '.')}@example.test`;

let one: MockAya, two: MockAya;
test.beforeEach(async () => {
  // One organisation keeps its office presence in one workspace and its members in another; the second has no presence list at all.
  one = await mockAya({ workspace: PRESENCE_WS, key: KEY_ONE });
  two = await mockAya({ workspace: OTHER_WS, key: KEY_TWO });
});
test.afterEach(async () => { await one.close(); await two.close(); });

/** Fills the form of a connection and saves it. */
async function addConnection(page: Page, c: { label: string; url: string; people: string; presence: string | null; key: string }, done: string): Promise<void> {
  await page.getByTestId('aya-add').click();
  const form = page.getByTestId('aya-form');
  await form.getByTestId('aya-field-label').fill(c.label);
  await form.getByTestId('aya-field-baseUrl').fill(c.url);
  await form.getByTestId('aya-field-people').fill(c.people);
  if (c.presence) await form.getByTestId('aya-field-presence').fill(c.presence);
  await form.getByTestId('aya-field-key').fill(c.key);
  await form.getByTestId('aya-save').click();
  await expectToast(page, done);
  await expect(form).toHaveCount(0);
}

test('an owner connects Aya: everyone sees where colleagues work today, on the card, in the list and on the map; off, it is gone', async ({ page, join, tr, baseURL }) => {
  const ada = await join('Ada', { email: emailOf });
  const ben = await join('Ben', { email: emailOf, query: '?probe=1' });
  const day = today();
  one.workspaces[PEOPLE_WS] = { staff: [memberRecord('p1', emailOf(ada.name)), memberRecord('p2', emailOf(ben.name))] };
  one.records.officePresence = [
    presenceRecord('01e2eadaentry00000000000a', 'p1', 'Homeoffice', day, null, { remark__value: 'ab 10 Uhr' }),
    presenceRecord('01e2ebenentry00000000000a', 'p2', 'Berlin', day, null),
  ];
  two.records.staff = [memberRecord('q1', emailOf(ben.name))];

  // Nothing of Aya before an owner switches it on.
  await lookUp(ben.page, ada.name);
  await expect(ben.page.getByTestId('row-aya')).toHaveCount(0);

  await signInOwner(page);
  const view = await openSettings(page, 'aya');
  await expect(view.getByTestId('aya-none')).toHaveText(tr('aya.connections.none'));
  // The master switch first, asked once more.
  await view.getByTestId('aya-master-switch').click();
  await expect(question(page)).toHaveAccessibleName(tr('aya.master.on.title'));
  await page.getByTestId('confirm-yes').click();
  await expectToast(page, tr('aya.master.done.on'));
  await expect(view.getByTestId('aya-master')).toHaveAttribute('data-on', 'true');

  await addConnection(page, { label: 'Northwind', url: one.url, people: PEOPLE_WS, presence: PRESENCE_WS, key: KEY_ONE }, tr('aya.done.added', { label: 'Northwind' }));
  await addConnection(page, { label: 'Contoso', url: two.url, people: OTHER_WS, presence: OTHER_WS, key: KEY_TWO }, tr('aya.done.added', { label: 'Contoso' }));

  // The test of the first: both lists readable, two entries for today, both people found.
  const first = view.locator('[data-testid="aya-connection"][data-label="Northwind"]');
  await first.getByTestId('aya-test').click();
  const result = first.getByTestId('aya-test-result');
  await expect(result).toHaveAttribute('data-ok', 'true');
  await expect(result).toContainText(tr('aya.test.ok'));
  await expect(result.getByTestId('aya-test-people')).toHaveText(tr('aya.test.people', { state: tr('aya.check.ok') }));
  await expect(result.getByTestId('aya-test-today')).toHaveText(tr('aya.test.today', { count: 2, matched: 2 }));
  // The second has no office presence list: said plainly.
  const second = view.locator('[data-testid="aya-connection"][data-label="Contoso"]');
  await second.getByTestId('aya-test').click();
  await expect(second.getByTestId('aya-test-result')).toHaveAttribute('data-problem', 'no_presence_list');
  await expect(second.getByTestId('aya-test-result')).toContainText(tr('aya.problem.no_presence_list'));
  // The key is never handed back: the form only says it is saved.
  await first.getByTestId('aya-edit').click();
  await expect(view.getByTestId('aya-key-state')).toHaveText(tr('aya.field.key.saved'));
  await expect(view.getByTestId('aya-field-key')).toHaveValue('');
  await view.getByTestId('aya-cancel').click();
  const settings = await page.request.get(`${baseURL}/api/admin/aya`);
  expect(await settings.text()).not.toContain(KEY_ONE);
  await closeSettings(page);

  // The card: where Ada works today, the note, and the way into Aya to her entry.
  const row = await lookUp(ben.page, ada.name);
  await expect(row.getByTestId('row-aya')).toHaveAttribute('data-kind', 'home');
  await expect(row.getByTestId('row-aya')).toHaveAttribute('title', tr('aya.today', { location: 'Homeoffice' }));
  await row.click();
  const line = memberCard(ben.page).getByTestId('card-aya');
  await expect(line).toContainText(tr('aya.today', { location: 'Homeoffice' }));
  await expect(line).toContainText(tr('aya.note', { note: 'ab 10 Uhr' }));
  const link = line.getByTestId('card-aya-link');
  await expect(link).toHaveText(tr('aya.open'));
  await expect(link).toHaveAttribute('href', `${one.url}/workspace/${PRESENCE_WS}/record/officePresence/01e2eadaentry00000000000a`);
  await expect(link).toHaveAttribute('target', '_blank');
  await ben.page.keyboard.press('Escape');

  // The map: a mark after the names, a house for Ada and a tower for Ben.
  await expect.poll(async () => Object.values((await probe(ben.page))?.marks ?? {}).flat().filter(m => m.startsWith('aya')).sort()).toEqual(['ayaHome', 'ayaOffice']);

  // Switched off: gone everywhere, at once.
  await openSettings(page, 'aya');
  await view.getByTestId('aya-master-switch').click();
  await page.getByTestId('confirm-yes').click();
  await expectToast(page, tr('aya.master.done.off'));
  await expect(personRowAya(ben.page)).toHaveCount(0);
  await expect.poll(async () => Object.values((await probe(ben.page))?.marks ?? {}).flat().filter(m => m.startsWith('aya'))).toEqual([]);
  await expect(ada.page.getByTestId('card-aya')).toHaveCount(0);
});

const personRowAya = (page: Page) => page.getByTestId('row-aya');
