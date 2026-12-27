# 13 · Repository layout

[Back to index](README.md)

A pnpm workspace (`pnpm-workspace.yaml`: `packages/*` and `apps/*`). It needs Node 24 or later
(the server uses `node:sqlite`) and pnpm 11. All packages are named `@vo/*`.

```
.
├── apps/
│   ├── server/        @vo/server     Fastify + ws server, runtime, integrations, SQLite
│   ├── client/        @vo/client     React + Pixi page (Vite)
│   ├── desktop/       @vo/desktop    Electron wrapper
│   ├── teams-app/     @vo/teams-app  Builds the Teams app package
│   ├── bots/          @vo/bots       Load test, dummy colleague, visitor demo
│   └── e2e/           @vo/e2e        Playwright browser tests
├── packages/
│   ├── shared/        @vo/shared     Code shared by server and client
│   └── map-tools/     @vo/map-tools  Layout checker and floor-plan importer
├── maps/              demo.layout.json (default map), fixtures/test-office.layout.json (tests), rooms.example.json
├── deploy/            Dockerfile, entrypoint.sh, docker-compose.yml, docker-compose.demo.yml, Caddyfile, Entra script
├── design/            Design notes, tokens and prototypes (background, not documentation of the code)
├── art/               Logo sources and art licences
├── docs/architecture/ These pages
├── .github/workflows/ CI (ci.yml), browser tests (e2e.yml, started by hand), CLA
├── .env.example       Every environment variable, with comments
├── railway.json       Example PaaS descriptor (see page 11)
├── vitest.config.ts   Unit/server test configuration
├── tsconfig.base.json Shared TypeScript settings
├── LICENSE            Elastic License 2.0
└── CONTRIBUTING.md    How to contribute (see the repository root)
```

## Root scripts

| Script | What it runs |
|--------|--------------|
| `pnpm dev` | Every package's `dev` in parallel: the server under `tsx watch` (reading a root `.env` if present), and Vite on port 5173 proxying `/api`, `/ws`, `/privacy`, `/terms`, `/healthz` and `/readyz` to the server on 8787 (`VO_SERVER_PORT` overrides the port) |
| `pnpm test` | Vitest across the workspace |
| `pnpm e2e` | Playwright browser tests (locally, or in the manually started `e2e.yml` workflow) |
| `pnpm typecheck` | `tsc --noEmit` in every package |
| `pnpm build` | Builds the client |
| `pnpm map:check` | Validates `maps/demo.layout.json` and `maps/fixtures/test-office.layout.json`, prints an ASCII plan of each, and checks the importer output is up to date. The importer check is skipped when no floor-plan export exists. |
| `pnpm map:build` | Generates a layout from a floor-plan export of your own ([03](03-rendering.md#floor-plan-importer)) |
| `pnpm check:tenant` | `scripts/check-no-tenant-data.mjs`: fails if ids, addresses or names of a real deployment are in the repository |
| `pnpm load` / `pnpm dummy` | Bots ([12](12-testing.md#bots)) |
| `pnpm desktop` | Starts the Electron wrapper |
| `pnpm teams:package` | Builds the Teams app zip ([05](05-microsoft.md#teams-app-package)) |
| `pnpm backup` | Makes a database backup ([09](09-data-model.md#backups)) |

## `apps/server/src`

| File | Role |
|------|------|
| `main.ts` | Process entry: loads config, starts the app, handles signals and fatal errors |
| `config.ts` | Environment parsing, defaults, start-up errors and warnings, rate-limit table |
| `app.ts` | Fastify app: every HTTP route, security headers, CSRF guard, cookies, `/ws` upgrade, legal pages, audit, shutdown order |
| `runtime.ts` | `SpaceRuntime`: the authoritative state, loop, actions, filtering, presence holding, end of day ([08](08-presence-end-of-day.md)) |
| `demo.ts` | The public demo: visitors, name filter, simulated colleagues, made-up feeds, fixed weather, reset ([14](14-demo-mode.md)) |
| `arrival.ts` | Where people appear |
| `auth.ts` | Entra OIDC, Teams token verification, provisioning |
| `db.ts` | SQLite schema, migrations, queries |
| `limits.ts` | Rate limiter, budgets, client address from `X-Forwarded-For` |
| `teams.ts`, `teams-error.ts` | Graph presence, calendar, meetings |
| `meeting-events.ts`, `calendar-meetings.ts`, `call-pairs.ts`, `meeting-walks.ts`, `home-walks.ts` | Meeting awareness ([05](05-microsoft.md)) |
| `bookings.ts`, `rooms.ts` | Room mailboxes and booking |
| `notify.ts` | Teams activity notifications |
| `directory.ts` | Directory sync |
| `aya.ts`, `busy.ts`, `busy-feeds.ts`, `busy-life.ts` | Aya and the busy office ([06](06-aya-busy-office.md)) |
| `ambience.ts`, `weather.ts`, `pet.ts` | Ambience ([07](07-ambience.md)) |
| `avatars.ts` | Avatar import |
| `layout-migration.ts`, `layout-legacy.ts` | Floor-plan migrations. The legacy area list is only used with the test floor plan. |
| `backup.ts`, `backup-cli.ts` | Backups |
| `legal.ts` | Generated privacy and terms pages |
| `testkit.ts`, `testkit-spots.ts`, `test-guard.ts`, `mock-*.ts` | Test infrastructure, not in the image ([12](12-testing.md)) |
| `teams-clients.json` | Known Teams client application ids |

## `apps/client/src`

| Folder | Role |
|--------|------|
| `main.tsx` | Entry: language, error boundary, `office.boot()` |
| `net/` | `office.ts` (socket, mirror, actions), `session.ts` (requests and Teams token trading), `teamsHost.ts` (Teams SDK), `resume.ts`, `report.ts` (client error reports), `talk.ts`/`prepare.ts` (meeting links) |
| `store.ts` | zustand stores (`useUi`, `useOffice`) |
| `model/` | Pure view models: people lists, bookings, room plates, busy office, toasts, leaving a meeting, first visit, end of day (`feierabend.ts`), demo (`demo.ts`) |
| `render/` | `stage.ts` (Pixi), `art.ts` and `world/` (code-painted sprites), `overview.ts`, `tags.ts`, `labels.ts`, `colourise.ts`, `palette.ts`, `camera.ts`, `ambient/`, `busyLayer.ts` |
| `input/` | Keyboard and pointer controls, walking, focus and zoom keys, idle detection |
| `ui/` | React: `shell/` (layout and map area), `dock/`, `pane/` (people, rooms, booking, today, search, the demo badge), `settings/` (personal and owner settings), `states/` (sign-in, waiting, ended, crash pages), `feierabend/` (end-of-day card, door bubble, evening hint), `busy/`, `kit/` (UI primitives), `styles/` |
| `i18n/` | German and English catalogues, chosen by browser or Teams locale |

## `packages/shared/src`

| File | Role |
|------|------|
| `protocol.ts` | Wire messages, events, msgpack encode/decode |
| `constants.ts` | Timing and limit constants |
| `records.ts` | Record types (member, space, group, booking, ...), office switches, outfits |
| `actions.ts` | Predictable actions, server action list |
| `mirror.ts` | `RecordStore` and the client `Mirror` |
| `grid.ts` | Layout types, `compileFloor`, `validateLayout`, `findPath`, `canStep` |
| `groups.ts` | Conversation grouping |
| `areas.ts` | Which room a tile belongs to, for everything kept per room (walls first, then Teams zones) |
| `catalogue.ts` | Furniture variants and desk kits |
| `permissions.ts` | Roles and permissions |
| `presence.ts` | Reading Teams presence |
| `ambient.ts` | Sun times, weather mapping |
| `busy.ts` | Busy-office features, feeds and record |
| `aya.ts` | Links into Aya |
| `avatars.ts` | Avatar import format and mapping |
| `names.ts` | Rules for self-chosen display names, checked by both page and server |
| `feierabend.ts` | End of day: the office clock and day, the evening threshold, the entrance door, its time constants ([08](08-presence-end-of-day.md)) |

## Licence and contributing

- **Licence:** [`LICENSE`](../../LICENSE) at the repository root, the Elastic License 2.0. Read it
  before using the code. In short, it allows self-hosting and modification, but not offering the
  software to third parties as a hosted or managed service, among other limits. The licence text
  is authoritative, not this summary.
- **Art:** `art/LICENCES.md` covers the logo and art sources.
- **Contributing:** see [`CONTRIBUTING.md`](../../CONTRIBUTING.md) at the repository root for how
  to set up, test and submit changes.

Next: [14 · Demo mode](14-demo-mode.md)
