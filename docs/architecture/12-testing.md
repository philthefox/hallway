# 12 · Testing

[Back to index](README.md)

There are two test suites. The unit and server tests run in CI on every push. The browser tests
run in a separate workflow that is started by hand ([CI](#ci)).

| Suite | Tool | Command | Where |
|-------|------|---------|-------|
| Unit and server tests | Vitest | `pnpm test` | `*.test.ts` next to the code in `packages/` and `apps/`. At the time of writing: about 66 in the client, 36 in the server, 8 in shared, 1 in the Teams app. |
| Browser tests | Playwright | `pnpm e2e` | `apps/e2e/tests/*.spec.ts` (38 specs) |

Also run in CI: `pnpm check:tenant`, `pnpm typecheck` (each package runs `tsc --noEmit`) and
`pnpm map:check`.

## Vitest

`vitest.config.ts` at the root:

- includes `packages/**/*.test.ts` and `apps/**/*.test.ts`, and excludes `apps/e2e`;
- sets test and hook timeouts to 30 s, because a test figure may walk across the whole floor plan;
- uses `apps/server/src/test-guard.ts` as the setup file. It fails a test that causes an uncaught
  exception or an unhandled rejection, because in production either would end the process
  ([02](02-runtime.md#shutdown)). It also fails a test if any JSON error answer of the test server
  lacked a `code`.

### Kinds of tests

- **Pure logic:** grid, pathing, groups, mirror, protocol, presence mapping, busy-feed detection,
  arrival, layout migration, the overview painter, colourise, labels and so on. Some use
  **fast-check** for property-based tests (`packages/shared/src/grid.test.ts`, `mirror.test.ts`,
  `apps/client/src/model/firstVisit.test.ts`).
- **Server tests:** start a real server on a random port with a temporary database
  (`startServer` in `apps/server/src/testkit.ts`) and drive it over HTTP and WebSocket with a
  `TestClient`. The test client uses the same `Mirror` as the page.
- **Hardening tests (`hardening.test.ts`):**
  - sessions and bearer keys;
  - rate limits and `X-Forwarded-For` handling;
  - health and metrics;
  - start-up checks;
  - framing and cookies;
  - the legal pages in both languages;
  - that the Docker image excludes test code and that production code never imports it.
- **Contract tests:**
  - `codes.test.ts` checks that every refusal carries a `code` the page can translate.
  - `manifest.test.ts` checks the Teams app manifest.
  - `entra-script.test.ts` checks the app-registration script.

### Test defaults

`startServer` sets defaults so that tests are deterministic and isolated:

- development login on, no Entra, no meeting events, no directory sync, no owner e-mails;
- `teamsConsent: 'personal'`;
- no rooms file;
- no weather (`weather: null`);
- the pet does not tick;
- `arriveInOrder: true`, so new arrivals take fixed tiles;
- the test floor plan `maps/fixtures/test-office.layout.json` (`TEST_LAYOUT_PATH`): the building of
  the default map, with made-up room names and desk owners.

Each test overrides what it needs.

## Stand-ins for external services

Nothing in the tests contacts a real external service.

| Stand-in | File | Simulates |
|----------|------|-----------|
| Microsoft | `apps/server/src/mock-microsoft.ts` | An OpenID Connect issuer with its own keys (ID tokens and Teams SSO tokens), and the Graph endpoints the office uses: presence (own and application), calendars and events, `getSchedule`, online meetings, subscriptions, activity notifications, users |
| Microsoft as a process | `apps/server/src/mock-microsoft-cli.ts`, `apps/e2e/microsoft/cli.ts` | The same as a separate process for browser tests, with a control port to mint Teams tokens, add calendar events, set presence, set the directory, send encrypted call-event notifications as Graph would, and inspect what the office requested |
| Aya | `apps/server/src/mock-aya.ts` | The records endpoint with filtering, sorting, paging, forbidden workspaces and forced error statuses. It records every request, so a test can check what the office asked for. |
| Weather | inline in `apps/e2e/global-setup.ts` | A fixed Locationforecast answer |

The server is pointed at these with `ENTRA_ISSUER`, `GRAPH_URL` and `WEATHER_URL`. In production
those settings are refused unless `ALLOW_TEST_ENDPOINTS=1` ([11](11-deployment.md#start-up-checks)).

Names and addresses in tests are made up. The browser tests start from the test floor plan and
give its desk owners further made-up names before starting.

## Playwright

`apps/e2e/playwright.config.ts` and `global-setup.ts`:

1. **Build:** builds the client into a temporary folder.
2. **Start four servers,** each with its own database and a fully specified environment (nothing
   from the developer's `.env` or shell leaks in):
   - the **main office**: development login, busy-office feeds polled every 300 ms at any hour, and
     the local weather stand-in;
   - a **Teams office**: `TEAMS_APP=1`, `TEAMS_CONSENT=organisation`, pointed at the Microsoft
     stand-in;
   - a **meetings office**: like the Teams office, plus `TEAMS_MEETING_EVENTS=1`;
   - a **demo office**: `DEMO_MODE=1` on `maps/demo.layout.json`, with `DEMO_SIGNUPS_PER_HOUR=1000`
     because every test visitor comes from the same address ([14](14-demo-mode.md)).
3. **Prepare:** creates a fixed owner account, turns the evening hint off (it would otherwise show
   in every run after the evening threshold; its own test turns it on), and records the office's
   starting settings, so tests can restore them.
4. **Run:** one worker, sequentially, so that "first user is owner" stays stable.

Further settings:

- Every test runs in **English and German** (two projects, by browser locale). `E2E_LANG=de` or
  `en` limits the run to one.
- Locally the installed Chrome is used. The `e2e.yml` workflow sets `E2E_BROWSER_CHANNEL=chromium`
  after `playwright install chromium`. WebGL runs on software rendering (`--enable-unsafe-swiftshader`).
- Traces and screenshots are kept on failure. When `CI` is set (as in GitHub Actions), a failed
  test is retried once. The workflow uploads the report on failure.

The specs cover, among others:

- accessibility (axe) and keyboard use;
- first visit, session and sign-in states, failures;
- movement, clicks, zoom, focus, the dock and panes, dialogs and toasts, themes;
- rooms and room aliases, booking, meetings and calls, be-right-back, ending the day;
- the demo mode;
- owners' tools, directory and avatars;
- Aya and the busy office, ambience;
- running embedded in Teams, including cookie behaviour;
- the stage's redraw budget, measured through `?probe=1` (`window.__voProbe`).

## Bots

`apps/bots`:

| Script | Command | Purpose |
|--------|---------|---------|
| `load.ts` | `pnpm load -- [count=50] [seconds=30] [base]` | Headless clients sign in with the development login and walk at random. Reports deltas, bytes, steps, sequence gaps, rollbacks, acks and refusals, plus `/metrics` from the server if `METRICS_TOKEN` is set. |
| `dummy.ts` | `pnpm dummy [name] [part of your name]` | A "colleague" that walks up to you and follows you, and reconnects after server restarts. Useful for trying conversations alone. |
| `visitors.ts` | `tsx src/visitors.ts <x> <y> <seconds>` | Three demo figures walk to a spot and stay |

All three need a server with the development login, so they do not work against production.

## CI

Two GitHub Actions workflows run the tests, both on Ubuntu with Node 24 and pnpm, with
`ELECTRON_SKIP_BINARY_DOWNLOAD=1` because the desktop app is not built there.

**`.github/workflows/ci.yml`**, on every push and pull request:

1. `pnpm install --frozen-lockfile`;
2. `pnpm check:tenant` (`scripts/check-no-tenant-data.mjs`: no ids, addresses or names of a real
   deployment in the repository);
3. `pnpm typecheck`;
4. `pnpm test`;
5. `pnpm map:check`.

**`.github/workflows/e2e.yml`**, the Playwright browser tests. They take a while, so they run only
when started by hand (`workflow_dispatch`, "Run workflow" in the Actions tab). An optional `grep`
input limits the run to tests whose title matches (Playwright `--grep`). Steps:

1. `pnpm install --frozen-lockfile`;
2. `playwright install --with-deps chromium`;
3. `pnpm e2e` with `E2E_BROWSER_CHANNEL=chromium`.

When the run fails, the Playwright report and test results are uploaded as an artifact (kept for
7 days).

Next: [13 · Repository layout](13-repo-layout.md)
