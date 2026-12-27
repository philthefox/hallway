import type { Page } from '@playwright/test';
import { openPeople, closePane, closeSettings, conversationCard, dismissFirstVisit, expect, expectFirstVisit, expectInOffice, expectNoFirstVisit, expectNoSidewaysScroll, lookUp, map, memberCard, openInvite, replayFirstVisit, signIn, signInField, test, walkOver } from './office.ts';
import { firstStage, hint, hintSkip, needs, probe, search } from './redesign.ts';

/**
 * RELEASE A · the first visit: the lights of the office go on once per person, then three hints
 * that go away by doing what they say (two for a guest). Replaces the tour dialog
 * (onboarding.spec.ts), which is removed by design. 
 * section 5. Skipped until P2 is merged.
 */
test.skip(...needs('stage'));

/** A step with the keyboard, in whichever direction there is room for one: the hint about moving goes when the person stands somewhere else. */
async function takeAStep(page: Page): Promise<void> {
  await map(page).focus();
  for (const key of ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp']) {
    await page.keyboard.down(key);
    await page.waitForTimeout(500);
    await page.keyboard.up(key);
    if (await hint(page, 'move').count() === 0) return;
    await page.waitForTimeout(600);
    if (await hint(page, 'move').count() === 0) return;
  }
}

/** Ends the lights the way a person does who does not wait for them: any input does it. */
async function endLights(page: Page): Promise<void> {
  await expect.poll(() => firstStage(page)).not.toBe('done');
  // Cut short with a key that does nothing else. (A press on the map would also do, and would walk the person there: two people sent to
  // the same spot of the lobby that way stand next to each other, in a conversation no test asked for.)
  if (await firstStage(page) === 'lights') await page.keyboard.press('Shift');
  await expect(map(page)).toHaveAttribute('data-first', 'hints');
}

test('the lights go on once: a second visit of the same person starts in the lit office', async ({ page, who }) => {
  const ada = who('Ada');
  await signIn(page, ada, { firstVisit: 'keep' });
  expect(['lights', 'hints']).toContain(await firstStage(page));
  // Nothing takes the focus and nothing covers the office: it is not a dialog.
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await endLights(page);
  await dismissFirstVisit(page);
  await expect(map(page)).toHaveAttribute('data-first', 'done');

  // Seen is kept at the office, not in this browser: a fresh page of the same person does not get it again.
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.reload();
  await expectInOffice(page);
  await expectNoFirstVisit(page);
  await expect(map(page)).toHaveAttribute('data-first', 'done');
});

test('the lights end on any input and are over by themselves after a few seconds', async ({ page, who, join, tr }) => {
  await signIn(page, who('Ada'), { firstVisit: 'keep' });
  // By themselves: no key, no click.
  await expect(map(page)).toHaveAttribute('data-first', 'hints', { timeout: 8000 });
  // A key ends them for the next person at once. (Pressed once the lights have begun, which the page says aloud; a key before that is the test below.)
  const bo = await join('Bo', { firstVisit: 'keep' });
  await expect(bo.page.getByTestId('live-polite')).toContainText(tr('first.lights', { count: 7 }).split('7')[0]!);
  await expect(map(bo.page)).toHaveAttribute('data-first', 'lights');
  await bo.page.keyboard.press('ArrowRight');
  await expect(map(bo.page)).toHaveAttribute('data-first', 'hints', { timeout: 1500 });
});

test('a key pressed before the lights have begun ends the first picture too, and it does not start over', async ({ page, who }) => {
  await page.goto('/');
  await signInField(page).fill(who('Ada'));
  await page.getByTestId('signin-enter').click();
  await expectFirstVisit(page);
  await page.keyboard.press('ArrowRight');
  await expect(map(page)).toHaveAttribute('data-first', 'hints', { timeout: 1500 });
});

test('three hints, one at a time, each gone by doing what it says', async ({ page, who, join, tr }) => {
  test.slow();
  const ada = who('Ada');
  const bo = await join('Bo');
  await signIn(page, ada, { firstVisit: 'keep' });
  await endLights(page);

  // 1 · moving: a step with the keyboard is enough.
  await expect(hint(page)).toHaveCount(1);
  await expect(hint(page, 'move')).toBeVisible();
  await takeAStep(page);
  await expect(hint(page, 'move')).toHaveCount(0);

  // 2 · talking: standing with someone is enough.
  await expect(hint(page)).toHaveCount(1);
  await expect(hint(page, 'talk')).toBeVisible();
  await walkOver(bo.page, ada, tr);
  await expect(conversationCard(page)).toBeVisible();
  await expect(hint(page, 'talk')).toHaveCount(0);

  // 3 · finding: opening the search or looking someone up is enough.
  await expect(hint(page)).toHaveCount(1);
  await expect(hint(page, 'find')).toBeVisible();
  if (await search(page).isVisible()) { await search(page).click(); await page.keyboard.press('Escape'); } else await lookUp(page, bo.name);
  await expect(hint(page)).toHaveCount(0);
  await expect(map(page)).toHaveAttribute('data-first', 'done');

  // Done is kept: not again after a reload.
  await page.reload();
  await expectInOffice(page);
  await expectNoFirstVisit(page);
});

test('a hint never takes the focus, is read out, and "skip" or Escape ends them all', async ({ page, who, join }) => {
  await signIn(page, who('Ada'), { firstVisit: 'keep' });
  await endLights(page);
  await expect(hint(page, 'move')).toBeVisible();
  expect(await hint(page).evaluate(el => el.contains(document.activeElement)), 'the focus is not in the hint').toBe(false);
  // What it says is also said to a screen reader, without interrupting.
  const text = (await hint(page).innerText()).split('\n')[0]!.trim();
  await expect(page.getByTestId('live-polite')).toContainText(text.slice(0, 20));
  await hintSkip(page).click();
  await expect(hint(page)).toHaveCount(0);
  await expect(map(page)).toHaveAttribute('data-first', 'done');
  await expect(map(page)).toBeFocused();

  // Escape does the same, once nothing else is open that Escape closes first (a card, a list).
  const bo = await join('Bo', { firstVisit: 'keep' });
  await endLights(bo.page);
  await closePane(bo.page);
  await expect(hint(bo.page)).toHaveCount(1);
  await map(bo.page).focus();
  await bo.page.keyboard.press('Escape');
  await expect(hint(bo.page)).toHaveCount(0);
  await expect(map(bo.page)).toHaveAttribute('data-first', 'done');
});

test('Escape skips the hints for someone who has just come in and touched nothing', async ({ page, who }) => {
  await signIn(page, who('Ada'), { firstVisit: 'keep' });
  await endLights(page);
  await expect(hint(page, 'move')).toBeVisible();
  await map(page).focus();
  await page.keyboard.press('Escape');
  await expect(hint(page)).toHaveCount(0);
  await expect(map(page)).toHaveAttribute('data-first', 'done');
  await expect(map(page)).toBeFocused();
});

test('a guest gets two hints, after being let in: moving and talking', async ({ page, who, browser, baseURL, locale, tr, problems }) => {
  test.slow();
  const ada = who('Ada');
  await signIn(page, ada);
  await openInvite(page);
  await page.getByTestId('invite-create').click();
  const link = await page.getByTestId('invite-link').inputValue();
  await closeSettings(page);

  const context = await browser.newContext({ baseURL, locale, viewport: { width: 1280, height: 800 } });
  try {
    const guest = await context.newPage();
    guest.on('pageerror', err => problems.push(`uncaught error (guest): ${err.message}`));
    const name = who('Gil');
    await guest.goto(link);
    await signInField(guest).fill(name);
    await guest.getByTestId('signin-enter').click();
    // In the lobby there is nothing of a first visit: there is nothing to show yet.
    await expect(guest.getByTestId('lobby')).toBeVisible();
    await expect(hint(guest)).toHaveCount(0);

    await openPeople(page);
    await page.getByTestId('waiting-row').filter({ hasText: name }).getByRole('button', { name: tr('people.admit.label', { name }), exact: true }).click();
    await expect(guest.getByTestId('lobby')).toHaveCount(0);
    await expectFirstVisit(guest);
    await endLights(guest);
    await expect(hint(guest, 'move')).toBeVisible();
    await takeAStep(guest);
    await expect(hint(guest, 'talk')).toBeVisible();
    // Someone comes over: that was the last one. Nothing about finding people, which a guest cannot do.
    await (await lookUp(page, name)).click();
    await memberCard(page).getByRole('button', { name: tr('card.walk'), exact: true }).click();
    await expect(conversationCard(guest)).toBeVisible();
    await expect(hint(guest)).toHaveCount(0);
    await expect(hint(guest, 'find')).toHaveCount(0);
    await expect(map(guest)).toHaveAttribute('data-first', 'done');
  } finally {
    await context.close();
  }
});

test('the first visit can be seen again from the settings, under help', async ({ page, who }) => {
  await signIn(page, who('Ada'));
  await expect(map(page)).toHaveAttribute('data-first', 'done');
  await replayFirstVisit(page);
  await endLights(page);
  await expect(hint(page, 'move')).toBeVisible();
  await dismissFirstVisit(page);
});

for (const width of [380, 320]) {
  test(`at ${width} pixels every hint is on the screen and nothing scrolls sideways`, async ({ page, who }) => {
    await page.setViewportSize({ width, height: 700 });
    await signIn(page, who('Ada'), { firstVisit: 'keep' });
    await endLights(page);
    await expect(hint(page, 'move')).toBeVisible();
    const box = (await hint(page).boundingBox())!;
    expect(box.x, 'left edge of the hint').toBeGreaterThanOrEqual(0);
    expect(box.y, 'top edge of the hint').toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, 'right edge of the hint').toBeLessThanOrEqual(width);
    expect(box.y + box.height, 'bottom edge of the hint').toBeLessThanOrEqual(700);
    await expectNoSidewaysScroll(page);
    await expect(hintSkip(page)).toBeVisible();
    await dismissFirstVisit(page);
  });

  test(`at ${width} pixels "skip" on a hint is big enough for a finger`, async ({ page, who }) => {
    await page.setViewportSize({ width, height: 700 });
    await signIn(page, who('Ada'), { firstVisit: 'keep' });
    await endLights(page);
    const skip = (await hintSkip(page).boundingBox())!;
    expect(Math.min(skip.width, skip.height), 'size of "skip" for a finger').toBeGreaterThanOrEqual(44);
  });
}

test('with reduced motion there is no lights-on sequence: the office is lit at once and the hints come', async ({ page, who }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/?probe=1');
  await signInField(page).fill(who('Ada'));
  await page.getByTestId('signin-enter').click();
  await expectInOffice(page);
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduced');
  // Never "lights": the first thing the map says is the hints.
  await expect(map(page)).toHaveAttribute('data-first', 'hints', { timeout: 2000 });
  await expect(hint(page, 'move')).toBeVisible();
  // And nothing keeps drawing while the person only looks.
  // (The idle rate is four a second; two seconds can hold a beat more than eight. Asked again while the arrival settles.)
  await expect.poll(async () => { const before = (await probe(page))?.redraws ?? 0; await page.waitForTimeout(2000); return ((await probe(page))?.redraws ?? 0) - before; }, { message: 'redraws in two seconds at rest', timeout: 20_000 }).toBeLessThanOrEqual(9);
  await dismissFirstVisit(page);
});
