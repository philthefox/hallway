import type { Page } from '@playwright/test';
import { coloursOf, closePane, closeSettings, expect, expectInOffice, expectFirstVisit, dismissFirstVisit, floorCanvas, map, openSettings, signIn, signInField, test } from './office.ts';
import { needs, probe } from './redesign.ts';

/**
 * RELEASE A · themes and hosts: light, dark and contrast in a browser, light and dark inside
 * Teams; the world on the map follows as Day, Evening and Plan; forced colours give Plan; less
 * motion is named on the root (docs/architecture/03-rendering.md).
 *
 * What the root element says is there since the foundation (P0a) and is tested now. What the map
 * does with it waits for the stage (P2); the choice in the settings waits for P5.
 */
const root = (page: Page) => page.locator('html');
/** A token of the page, as the browser resolved it. */
const token = (page: Page, name: string) => page.evaluate(n => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);

/** Comes in the way the Teams app opens the office. No Teams answers here, so the page offers the sign-in of the tests. */
async function signInInTeams(page: Page, name: string, query = ''): Promise<void> {
  await page.goto(`/?inTeams=1${query}`);
  await expect(signInField(page)).toBeVisible({ timeout: 30_000 });
  await signInField(page).fill(name);
  await page.getByTestId('signin-enter').click();
  await expectInOffice(page);
  await expectFirstVisit(page);
  await dismissFirstVisit(page);
}

test.describe('what the root element says', () => {
  test('in a browser the theme follows the system: light, dark, and contrast for "more contrast"', async ({ page, who }) => {
    await page.emulateMedia({ colorScheme: 'light', contrast: 'no-preference' });
    await signIn(page, who('Ada'));
    await expect(root(page)).toHaveAttribute('data-theme', 'light');
    expect(await root(page).getAttribute('data-host'), 'no host is named in a browser').toBeNull();
    const light = await token(page, '--vo-color-bg-surface');
    // It follows while the page is open, without a reload.
    await page.emulateMedia({ colorScheme: 'dark', contrast: 'no-preference' });
    await expect(root(page)).toHaveAttribute('data-theme', 'dark');
    const dark = await token(page, '--vo-color-bg-surface');
    expect(dark, 'the surface colour changes with the theme').not.toBe(light);
    await page.emulateMedia({ colorScheme: 'dark', contrast: 'more' });
    await expect(root(page)).toHaveAttribute('data-theme', 'contrast');
    expect(await token(page, '--vo-color-bg-surface')).not.toBe(dark);
    await page.emulateMedia({ colorScheme: 'light', contrast: 'no-preference' });
    await expect(root(page)).toHaveAttribute('data-theme', 'light');
    expect(await token(page, '--vo-color-bg-surface')).toBe(light);
  });

  test('forced colours give the contrast theme, whatever else is asked for', async ({ page, who }) => {
    await page.emulateMedia({ colorScheme: 'dark', forcedColors: 'active' });
    await signIn(page, who('Ada'));
    await expect(root(page)).toHaveAttribute('data-theme', 'contrast');
    await page.emulateMedia({ colorScheme: 'dark', forcedColors: 'none' });
    await expect(root(page)).toHaveAttribute('data-theme', 'dark');
  });

  for (const scheme of ['light', 'dark'] as const) {
    test(`inside Teams the host is named, ${scheme}`, async ({ page, who }) => {
      test.slow();
      await page.emulateMedia({ colorScheme: scheme });
      await signInInTeams(page, who('Ada'));
      await expect(root(page)).toHaveAttribute('data-host', 'teams');
      // Before Teams has named its theme, the system's stands in.
      await expect(root(page)).toHaveAttribute('data-theme', scheme);
      await expect(floorCanvas(page)).toBeVisible();
    });
  }

  test('less motion is named on the root, and taken back when the system takes it back', async ({ page, who }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await signIn(page, who('Ada'));
    await expect(root(page)).toHaveAttribute('data-motion', 'reduced');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect(root(page)).not.toHaveAttribute('data-motion', 'reduced');
  });
});

test.describe('the world on the map follows', () => {
  test.skip(...needs('stage'));

  const WORLD = { light: 'day', dark: 'evening', contrast: 'plan' } as const;
  for (const host of ['web', 'teams'] as const) for (const theme of host === 'web' ? ['light', 'dark', 'contrast'] as const : ['light', 'dark'] as const) {
    test(`${host === 'teams' ? 'inside Teams, ' : ''}${theme}: the map is drawn as ${WORLD[theme]}`, async ({ page, who }) => {
      test.slow();
      await page.emulateMedia({ colorScheme: theme === 'dark' ? 'dark' : 'light', contrast: theme === 'contrast' ? 'more' : 'no-preference' });
      if (host === 'teams') await signInInTeams(page, who('Ada'), '&probe=1');
      else await signIn(page, who('Ada'), { query: '?probe=1' });
      await expect(root(page)).toHaveAttribute('data-theme', theme);
      await expect.poll(async () => (await probe(page))?.world, { message: 'the world the stage draws (window.__voProbe.world)' }).toBe(WORLD[theme]);
    });
  }

  test('forced colours give Plan', async ({ page, who }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await signIn(page, who('Ada'), { query: '?probe=1' });
    await expect.poll(async () => (await probe(page))?.world).toBe('plan');
  });

  test('a change of theme is complete within a quarter of a second, and the map looks different after it', async ({ page, who }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await signIn(page, who('Ada'), { query: '?probe=1' });
    await closePane(page);
    await expect.poll(async () => (await probe(page))?.world).toBe('day');
    const day = await floorCanvas(page).screenshot();
    // Measured in the page, from the moment the system changes to the frame in which the stage draws the new world.
    await page.evaluate(() => {
      const w = window as unknown as { __voSwitch?: number; __voProbe?: { world?: string } };
      matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
        const from = performance.now();
        const look = () => { if (w.__voProbe?.world === 'evening' && document.documentElement.dataset.theme === 'dark') w.__voSwitch = performance.now() - from; else requestAnimationFrame(look); };
        look();
      }, { once: true });
    });
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect.poll(() => page.evaluate(() => (window as unknown as { __voSwitch?: number }).__voSwitch ?? null), { message: 'milliseconds the switch took' }).not.toBeNull();
    expect(await page.evaluate(() => (window as unknown as { __voSwitch?: number }).__voSwitch)).toBeLessThanOrEqual(250);
    expect(Buffer.compare(day, await floorCanvas(page).screenshot()), 'the picture of the map changed').not.toBe(0);
    // Plan has few colours: flat fills and lines.
    await page.emulateMedia({ colorScheme: 'light', contrast: 'more' });
    await expect.poll(async () => (await probe(page))?.world).toBe('plan');
    expect(await coloursOf(page, map(page))).toBeGreaterThan(2);
  });
});

test.describe('the choice in the settings', () => {
  test.skip(...needs('settings'));

  test('a theme chosen in "Darstellung" wins over the system, is kept in this browser, and "system" gives it back', async ({ page, who }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await signIn(page, who('Ada'));
    const view = await openSettings(page, 'display');
    await view.getByTestId('theme-dark').click();
    await expect(root(page)).toHaveAttribute('data-theme', 'dark');
    await view.getByTestId('theme-contrast').click();
    await expect(root(page)).toHaveAttribute('data-theme', 'contrast');
    await closeSettings(page);
    await page.reload();
    await expectInOffice(page);
    await expect(root(page)).toHaveAttribute('data-theme', 'contrast');
    await (await openSettings(page, 'display')).getByTestId('theme-system').click();
    await expect(root(page)).toHaveAttribute('data-theme', 'light');
  });
});
