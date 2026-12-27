import type { Locator, Page } from '@playwright/test';
import { asOwner, expect, expectToast, manage, map, openSettings, question, signIn, signInOwner, test, watch, type Tr } from './office.ts';
import { probe, redrawsPerSecond } from './redesign.ts';

/**
 * The look of the office (docs/architecture/06-aya-busy-office.md): the weather at the office in a chip on the map, and
 * the office pet. The test office reads its weather from a stand-in on this machine that always says
 * cloudy, 4.2 degrees (global-setup.ts). The pet is out, as in every office. At night it sleeps in its
 * bed, so the pet tests first put the office where it is midday now (the owners' place settings); the
 * office is put back afterwards (`restoreOffice`).
 */

/** Puts the office where the sun stands highest now: on the equator, at the longitude of noon. Day there, whatever the hour here. */
async function middayOffice(base: string): Promise<void> {
  const now = new Date(), hours = now.getUTCHours() + now.getUTCMinutes() / 60;
  const lon = Math.round(((((12 - hours) * 15 + 540) % 360) - 180) * 100) / 100;
  await asOwner(base, 'POST', '/api/admin/ambience', { lat: 0, lon, city: 'Mittag', timeZone: 'UTC' });
}

/** Flips one of the switches of the look of the office in the owners' section, answering the question. */
async function flip(page: Page, body: Locator, name: 'ambience' | 'officePet', on: boolean, tr: Tr): Promise<void> {
  const line = body.locator(`[data-testid="ambient-switch"][data-switch="${name}"]`);
  await expect(line).toHaveAttribute('data-on', String(!on));
  await line.getByRole('switch', { name: tr(`office.switch.${name}`), exact: true }).click();
  await expect(question(page)).toContainText(tr(`office.switch.${name}.${on ? 'on' : 'off'}.title`));
  await page.getByTestId('confirm-yes').click();
  await expectToast(page, tr(on ? 'office.switch.done.on' : 'office.switch.done.off', { what: tr(`office.switch.${name}`) }));
  await expect(line).toHaveAttribute('data-on', String(on));
}

/** Where the pet is on the page, and whether the map is what lies there (so: in view). Null without a pet on the map. */
async function petPoint(page: Page): Promise<{ x: number; y: number; free: boolean } | null> {
  const p = await probe(page) as (Awaited<ReturnType<typeof probe>> & { pet?: { x: number; y: number } | null }) | null;
  if (!p?.pet || !p.origin || !p.zoom) return null;
  const x = p.origin.x + p.pet.x * p.zoom, y = p.origin.y + p.pet.y * p.zoom;
  const free = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.tagName === 'CANVAS', [x, y] as const);
  return { x, y, free };
}
/** Whether the pet is off the map in view: more than two tiles beyond the edges of the map (the stage keeps a tile of slack). */
async function petOutOfView(page: Page): Promise<boolean> {
  const at = await petPoint(page), zoom = (await probe(page))?.zoom ?? 1;
  if (!at) return false;
  const box = await map(page).boundingBox(), m = 3 * 32 * zoom;
  return !!box && (at.x < box.x - m || at.y < box.y - m || at.x > box.x + box.width + m || at.y > box.y + box.height + m);
}
const hearts = async (page: Page) => ((await probe(page)) as { hearts?: number } | null)?.hearts ?? 0;

test('the weather at the office is a chip on the map, and owners find the look of the office in their section', async ({ page, tr }) => {
  await signInOwner(page);
  const chip = page.getByTestId('weather-chip');
  await expect(chip).toBeVisible();
  await expect(chip).toHaveAttribute('data-kind', 'cloudy');
  await expect(page.getByTestId('weather-temp')).toHaveText(tr('weather.temp', { temp: '4' }));
  await expect(chip).toHaveAttribute('aria-label', tr('weather.label.city', { city: 'Berlin', weather: tr('weather.kind.cloudy'), temp: tr('weather.temp', { temp: '4' }) }));

  // The switches about Teams stay where they were; the look of the office is in "Lebendiges Büro", with Aya.
  await expect((await manage(page, 'office')).getByTestId('office-switch')).toHaveCount(8);
  await expect(page.getByTestId('ambient-switch')).toHaveCount(0);
  // "Lebendiges Büro" has a place of its own in the navigation; with Aya off (as in the test office) it says so, and the look of the office is there all the same.
  const busy = await openSettings(page, 'busy');
  await expect(busy.getByTestId('busy-aya-off')).toBeVisible();
  const body = busy.getByTestId('ambience');
  await expect(body.getByTestId('ambient-switch')).toHaveCount(2);
  await expect(body.getByTestId('ambience-city')).toHaveValue('Berlin');
  await expect(body.getByTestId('ambience-zone')).toHaveValue('Europe/Berlin');
  await expect(body.getByTestId('ambience-dog')).toHaveAttribute('aria-checked', 'true');
  await expect(body.getByTestId('ambience-name')).toHaveValue('Bit');
  // A time zone nobody knows is not taken.
  await body.getByTestId('ambience-zone').fill('Mars/Olympus');
  await body.getByTestId('ambience-save').click();
  await expect(body.getByText(tr('ambience.error.zone'))).toBeVisible();
  await body.getByTestId('ambience-zone').fill('Europe/Berlin');

  // Daylight and weather off: the chip goes for everyone.
  await flip(page, body, 'ambience', false, tr);
  await expect(chip).toHaveCount(0);
  await flip(page, body, 'ambience', true, tr);
});

test('the office pet is out, a click on it opens its card, petting it shows hearts, and it goes when switched off', async ({ page, browser, baseURL, problems, tr, locale }) => {
  test.setTimeout(150_000);
  // The owner switches, in a browser of their own; the person who pets looks through the probe of the stage.
  const ownerContext = await browser.newContext({ baseURL, locale });
  const owner = await ownerContext.newPage();
  watch(owner, baseURL!, problems);
  try {
    // Pia comes in, then it is day: the pet wakes and comes to her first (06, 3.15 `night`).
    await signIn(page, `Pia ${Date.now().toString(36).slice(-5)}`, { query: '?probe=1' });
    await middayOffice(baseURL!);
    await expect.poll(async () => !!(await petPoint(page)), { message: 'the pet is on the map', timeout: 15_000 }).toBe(true);

    // A single click on the pet opens its card. It walks about by itself: it is waited for until it is in
    // view (it comes to Pia), and clicked once more, a moment later (never a double click),
    // when it walked off between looking and clicking.
    const card = page.getByTestId('pet-card');
    for (const until = Date.now() + 75_000; Date.now() < until && !await card.isVisible();) {
      const at = await petPoint(page);
      if (at?.free) {
        await page.mouse.click(at.x, at.y);
        if (await card.waitFor({ state: 'visible', timeout: 1500 }).then(() => true, () => false)) break;
        await page.keyboard.press('Escape');
      }
      await page.waitForTimeout(700);
    }
    await expect(card).toBeVisible();
    await expect(page.getByTestId('pet-card-title')).toHaveText(tr('pet.title.dog', { name: 'Bit' }));
    await expect(page.getByTestId('pet-card-activity')).not.toBeEmpty();
    await expect(card).toHaveAttribute('aria-label', tr('pet.title.dog', { name: 'Bit' }));

    // Petting it: hearts over the pet, the button rests a moment, and only now is "petted" said.
    const pat = card.getByRole('button', { name: tr('pet.pat'), exact: true });
    await pat.click();
    await expect.poll(() => hearts(page), { message: 'hearts over the pet' }).toBeGreaterThan(0);
    await expect(pat).toBeDisabled();
    await expect(card.getByText(tr('pet.patted', { name: 'Bit' }))).toHaveCount(1);
    await expect.poll(() => hearts(page), { message: 'the hearts are gone again', timeout: 5000 }).toBe(0);

    // Sent home: off the map for everyone, and its card closes.
    await signInOwner(owner);
    const body = (await openSettings(owner, 'busy')).getByTestId('ambience');
    await flip(owner, body, 'officePet', false, tr);
    await expect.poll(() => petPoint(page), { message: 'the pet left the map' }).toBeNull();
    await expect(card).toHaveCount(0);
  } finally {
    await ownerContext.close();
  }
});

test('the office pet keeps to the redraw budget: on the beat while it walks in view, not at all out of view', async ({ page, baseURL }) => {
  test.setTimeout(300_000);
  // A small window: the pet is in view while it keeps Pia company, and out of it when it walks off.
  await page.setViewportSize({ width: 640, height: 420 });
  await signIn(page, `Pia ${Date.now().toString(36).slice(-5)}`, { query: '?probe=1' });
  await middayOffice(baseURL!);
  await expect.poll(async () => !!(await petPoint(page)), { message: 'the pet is on the map', timeout: 15_000 }).toBe(true);
  // In view: a walking pet is drawn on the 125 ms beat (eight a second) and a resting one now and then, besides
  // the office at rest (four a second). Never the sixty of a pet drawn every frame.
  await expect.poll(async () => (await petPoint(page))?.free ?? false, { message: 'the pet comes into view', timeout: 100_000, intervals: [500] }).toBe(true);
  expect(await redrawsPerSecond(page, 3000), 'redraws per second with the pet in view').toBeLessThanOrEqual(13);
  // Out of view: the pet asks for no redraw at all, and the office is at rest, as if there were no pet.
  await expect.poll(() => petOutOfView(page), { message: 'the pet walks out of view', timeout: 150_000, intervals: [500] }).toBe(true);
  const petDraws = async () => ((await probe(page)) as { petDraws?: number } | null)?.petDraws ?? 0;
  const before = await petDraws();
  const rate = await redrawsPerSecond(page, 2000);
  // Only counts where it stayed out of view all along.
  if (await petOutOfView(page)) {
    expect(await petDraws() - before, 'redraws the pet asked for out of view').toBe(0);
    expect(rate, 'redraws per second with the pet out of view').toBeLessThanOrEqual(9 / 2);
  }
});
