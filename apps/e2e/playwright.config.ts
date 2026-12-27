import { defineConfig } from '@playwright/test';

const ci = !!process.env.CI;

/**
 * Browser tests of the office. `global-setup.ts` builds the client and starts a server of its own
 * on a free port with a temporary database, so nothing here touches the development server, the
 * `data` folder or `.env`.
 *
 * Locally the installed Google Chrome is used and nothing is downloaded. Set E2E_BROWSER_CHANNEL
 * to use another browser, for example `chromium` after `playwright install chromium` (CI does that).
 */
export default defineConfig({
  testDir: './tests',
  outputDir: './test-results',
  globalSetup: './global-setup.ts',
  // One server and one office for all tests: one after the other keeps who is first (the owner) fixed.
  workers: 1,
  fullyParallel: false,
  forbidOnly: ci,
  retries: ci ? 1 : 0,
  timeout: 45_000,
  // A walk across the office (83 x 77 tiles, drawn after the Gather space) takes longer: the assertion after it waits 30 s.
  expect: { timeout: 10_000 },
  reporter: ci ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]] : [['list']],
  // Every test runs in English and in German: the language of the browser decides what the office speaks.
  // E2E_LANG=de (or en) runs one of them only.
  projects: [
    { name: 'en', use: { locale: 'en-US' } },
    { name: 'de', use: { locale: 'de-DE' } },
  ].filter(p => !process.env.E2E_LANG || p.name === process.env.E2E_LANG),
  use: {
    channel: process.env.E2E_BROWSER_CHANNEL ?? 'chrome',
    viewport: { width: 1280, height: 800 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: {
      // The floor is drawn with WebGL. Without a graphics card (CI) Chrome needs to be told that software rendering is fine.
      args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
    },
  },
});
