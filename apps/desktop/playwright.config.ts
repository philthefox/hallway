import { defineConfig } from '@playwright/test';

/**
 * The desktop app from source (main.cjs) driven by Playwright's Electron support, against an office
 * on this machine with Microsoft sign-in through a stand-in (test/office.ts, started once in
 * test/global-setup.ts). A packaged build cannot be driven like this: its fuses turn off the
 * debugging ports Playwright needs. docs/desktop.md has the checklist for an installed build.
 */
export default defineConfig({
  testDir: './test',
  testMatch: /.*\.spec\.ts$/,
  outputDir: './test-results',
  globalSetup: './test/global-setup.ts',
  workers: 1,
  fullyParallel: false,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: { trace: 'retain-on-failure' },
});
