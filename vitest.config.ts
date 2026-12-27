import { configDefaults, defineConfig } from 'vitest/config';
// The browser tests in apps/e2e belong to Playwright (`pnpm e2e`), not to this run.
export default defineConfig({ test: {
  include: ['packages/**/*.test.ts', 'apps/**/*.test.ts'],
  exclude: [...configDefaults.exclude, 'apps/e2e/**'],
  // The office is 83 x 77 tiles: a test figure runs some seconds from the lobby to a room and back.
  testTimeout: 30000,
  hookTimeout: 30000,
  // Fails a test for an error nobody caught, which would end the real process.
  setupFiles: ['apps/server/src/test-guard.ts'],
} });
