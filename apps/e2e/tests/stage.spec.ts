import { closePane, expect, floorCanvas, lodOf, map, petAway, signIn, test, zoomButton, zoomOf } from './office.ts';
import { missing, needs } from './redesign.ts';
import { probe, redrawsPerSecond } from './probe.ts';

/**
 * RELEASE A · what the stage does and a browser can measure: drawing on demand, name tags from the
 * atlas, the overview and the snapped zoom.
 * Frame times with 150 figures are measured on the reference machine, not here.
 * Skipped until P2 is merged.
 */
test.skip(...needs('stage'));
// The office at rest: the pet stays at home here; its own budget is measured in ambience.spec.ts.
test.beforeEach(async ({ baseURL }) => { await petAway(baseURL!); });

test('at rest the map is drawn at most four times a second', async ({ page, who }) => {
  await signIn(page, who('Ada'), { query: '?probe=1' });
  await closePane(page);
  expect(await probe(page), 'window.__voProbe is there with ?probe=1').not.toBeNull();
  // Let the camera and the arrival settle first.
  await page.waitForTimeout(2500);
  // (17 in four seconds is still four a second: a window of four seconds can hold a beat more than sixteen.)
  const rate = await redrawsPerSecond(page, 4000);
  expect(rate, 'redraws per second with nothing going on').toBeLessThanOrEqual(17 / 4);
});

test('without ?probe=1 the page keeps no counters', async ({ page, who }) => {
  await signIn(page, who('Ada'));
  expect(await probe(page)).toBeNull();
});

test('name tags come from the atlas: no text object per person', async ({ page, who, join }) => {
  test.slow();
  await signIn(page, who('Ada'), { query: '?probe=1' });
  // One step out, so that everyone who comes in is in the picture wherever the office puts them: a tag is drawn when its figure is.
  await closePane(page);
  await map(page).focus();
  await page.keyboard.press('-');
  await expect.poll(() => zoomOf(page)).toBe(100);
  const alone = (await probe(page))!;
  expect(alone.tags, 'tags drawn for one person').toBeGreaterThanOrEqual(1);
  for (const first of ['Bo', 'Cy', 'Di']) await join(first);
  await expect.poll(async () => (await probe(page))!.tags, { message: 'tags with four people' }).toBeGreaterThanOrEqual(alone.tags + 3);
  const full = (await probe(page))!;
  if (alone.texts === undefined || full.texts === undefined) throw new Error('the probe does not count text objects (window.__voProbe.texts)');
  expect(full.texts, 'text objects did not grow with the people').toBe(alone.texts);
});

test('walking draws, standing still stops drawing again', async ({ page, who }) => {
  await signIn(page, who('Ada'), { query: '?probe=1' });
  await closePane(page);
  await map(page).focus();
  await page.waitForTimeout(2000);
  const before = (await probe(page))!.redraws;
  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(600);
  await page.keyboard.up('ArrowRight');
  expect((await probe(page))!.redraws - before, 'redraws while walking').toBeGreaterThan(10);
  // Back at the idle rate of four a second. (13 in three seconds is still that rate: a window of three seconds can hold a beat more than twelve.)
  await expect.poll(() => redrawsPerSecond(page, 3000), { message: 'redraws per second once the figure stands', timeout: 20_000 }).toBeLessThanOrEqual(13 / 3);
});

test('the overview is a level of its own below the detail; the office opens at 64 pixels a tile, and every stop is a whole number of pixels', async ({ page, who }) => {
  test.skip(...missing('stage', 'dock'));
  await signIn(page, who('Ada'));
  await expect(floorCanvas(page)).toBeVisible();
  // The office opens at twice the size of the art: 64 pixels a tile, which is the level "close" (docs/architecture/03-rendering.md: overview under 24, near 24 to under 64, close from 64).
  expect(await zoomOf(page)).toBe(200);
  expect(await lodOf(page)).toBe('close');
  await zoomButton(page, 'fit').click();
  await expect.poll(() => lodOf(page)).toBe('overview');
  const overview = await zoomOf(page);
  // The plan: fewer than 24 pixels a tile.
  expect(overview * 32 / 100, 'pixels a tile in the overview').toBeLessThan(24);
  await zoomButton(page, 'fit').click();
  await expect.poll(() => lodOf(page)).toBe('close');
  expect(await zoomOf(page)).toBe(200);
  // One step out is the level between, at 32 pixels a tile.
  await zoomButton(page, 'out').click();
  await expect.poll(() => zoomOf(page)).toBe(100);
  expect(await lodOf(page)).toBe('near');
  // Every stop of the detail is a whole number of screen pixels for a pixel of the art: 100, 200, 300, 400 per cent.
  for (const stop of [200, 300, 400]) { await zoomButton(page, 'in').click(); await expect.poll(() => zoomOf(page)).toBe(stop); }
  expect(await lodOf(page)).toBe('close');
});
