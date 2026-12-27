# Hallway

[![CI](https://github.com/philthefox/hallway/actions/workflows/ci.yml/badge.svg)](https://github.com/philthefox/hallway/actions/workflows/ci.yml)
[![License: Elastic-2.0](https://img.shields.io/badge/license-Elastic--2.0-blue.svg)](LICENSE)

**A 2D office in the browser for teams that work remotely.** Walk over to a colleague and you are one
click from talking to them. Calls happen in Microsoft Teams: Hallway opens a meeting for the people
standing together, shows who is in which room, and mirrors Teams presence and calendars into the map.

Hallway is **source-available and self-hostable** under the [Elastic License 2.0](LICENSE).

![Hallway: a visitor in the public demo walks over to a colleague's meeting](docs/media/hero.gif)

**Try it:** [public demo](https://demo-production-acf80b75.up.railway.app) (anonymous: pick a name, no account; a simulated team; reset
nightly), or run the demo on your own machine in one command (see [Demo mode](#demo-mode)).

## What it does

- **A shared floor plan** with desks, team areas, meeting rooms, a kitchen and a garden, drawn with
  Hallway's own pixel art (no third-party sprites).
- **Conversations by walking**: stand next to someone and talk, lock a conversation, knock on a room.
- **Statuses on the bar**: be right back, focusing (whoever walks up asks first), do not disturb and
  end of day, each one key away. Stop on a chair and your figure sits down.
- **Microsoft Teams integration** (optional): sign-in with Microsoft Entra ID, Teams meetings for
  rooms and groups, Teams presence in both directions, room booking against Exchange room mailboxes,
  activity notifications, and Hallway as a tab inside Teams.
- **Guests** by invitation, with an admission step.
- **End of day ("Feierabend")**: say you are done for the day and your figure walks out; nobody
  knocks after that. Closing the window changes nothing others see.
- **Ambience**: daylight and weather outside the windows (MET Norway), an office pet.
- **Optional data feeds** from the third-party no-code platform Aya: where people work today, and a
  "busy office" (pipeline wall, ticker, bug beetles, birthdays and more), all configured by owners.
- **German and English** UI, keyboard navigation and screen-reader support throughout.
- A **desktop app** (Electron) for macOS and Windows, built and signed by a workflow ([docs/desktop.md](docs/desktop.md)).

Hallway carries no audio or video itself. Without Microsoft Teams, people can still meet on the map,
chat by standing together and use the rest of the office; calls need Teams.

## Quick start

### Try it locally (no Microsoft account needed)

Needs Node.js 24+ and pnpm (the exact version is pinned in `package.json`; `corepack enable` picks it up).

```sh
pnpm install
pnpm dev            # server on 127.0.0.1:8787, client on http://localhost:5173
```

Open http://localhost:5173 and use the **development login** with any name. The first person to
sign in becomes an owner. Run `pnpm dummy` in a second terminal to get a test colleague who walks
up to you.

### Self-host with Docker

**Demo mode on your own machine** (no accounts, simulated colleagues, only reachable from localhost):

```sh
docker compose -f deploy/docker-compose.demo.yml up --build
# then open http://localhost:8787
```

**Production** (behind Caddy with automatic HTTPS, Microsoft sign-in):

```sh
cp deploy/.env.example deploy/.env     # fill in OFFICE_HOST, ENTRA_*, SESSION_SECRET, OWNER_EMAILS
docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d --build
```

The production server refuses to start without an `https` `PUBLIC_URL` and a `SESSION_SECRET`, and
the development login is off in production. See [deployment](docs/architecture/11-deployment.md)
for every setting, reverse proxies (`TRUST_PROXY`) and backups.

### Configuration at a glance

All settings are environment variables; [`.env.example`](.env.example) documents each one. The most
important:

| Variable | Example | What it is for |
| --- | --- | --- |
| `PUBLIC_URL` | `https://office.example.com` | The address people open. Must be `https` in production |
| `SESSION_SECRET` | output of `openssl rand -hex 32` | Signs cookies and encrypts stored secrets. Required in production |
| `OWNER_EMAILS` | `ada@example.com,ben@example.com` | Who is an owner (administrator) of the office |
| `ENTRA_TENANT_ID`, `ENTRA_CLIENT_ID`, `ENTRA_CLIENT_SECRET` | from your own app registration | Microsoft sign-in and Teams features. Leave empty for the development login only |
| `TEAMS_APP` | `0` / `1` | Offer Hallway as a tab inside Microsoft Teams |
| `TRUST_PROXY` | `1` | Number of reverse proxies in front of the server |
| `DB_PATH` | `/data/office.sqlite` | Where the SQLite database lives |
| `TZ` | `Europe/Berlin` | Time zone of the office (daylight, "today") |

`deploy/teams-app-entra.sh` helps prepare an Entra app registration for your own tenant;
`pnpm teams:package` builds the Teams app package.

### Demo mode

With `DEMO_MODE=1` Hallway runs as a public demo: visitors come in with a name and an outfit, no
account needed. About ten simulated colleagues walk around, sit at their desks, meet and end their
day; the busy office plays from made-up feeds; the weather is fixed. Microsoft sign-in, Teams and the
development login are off, nothing is asked of the network, and visitors who are idle for two hours
are removed with everything the office kept of them. The office is reset every night and at every
start.

```sh
DEMO_MODE=1 pnpm dev                                        # from source
docker compose -f deploy/docker-compose.demo.yml up --build  # with Docker, on http://localhost:8787
```

Limits (visitors at once, sign-ups per hour, number of bots, reset hour) are `DEMO_*` variables,
listed in [`.env.example`](.env.example) and [14 · Demo mode](docs/architecture/14-demo-mode.md).
Only a sign-up that lets someone in counts against the sign-up limits: refused names and sign-ups a
limit turned away do not, and a browser that comes back while its visit is still there goes on with
the same visit. When a limit is reached, the form says in how many minutes to try again. The
defaults suit a company network where many colleagues share one public address: 8 visitors at once
and 20 visits begun an hour per address.
For a demo on the internet, run it behind HTTPS with `NODE_ENV=production`, a `SESSION_SECRET` and
`TRUST_PROXY` set to the number of proxies in front.

The public demo runs exactly this: [demo-production-acf80b75.up.railway.app](https://demo-production-acf80b75.up.railway.app). It is anonymous, the team is
simulated, and it is reset every night.

### Your own floor plan

The default floor plan is [`maps/demo.layout.json`](maps/demo.layout.json): an example office with
neutral room and team names and nobody at the desks. To use your own, copy it, edit it, point
`LAYOUT_PATH` at your file and check it with
`pnpm --filter @vo/map-tools exec tsx src/check.ts /absolute/path/to/your.layout.json`, which validates
the file and checks that every desk and room is reachable (`pnpm map:check` does the same for the
maps in this repository). The format is described in [03 · Rendering and maps](docs/architecture/03-rendering.md).
If you come from Gather, `packages/map-tools/src/gather/` can turn a Gather space export into a layout
(adapt the example `overrides.ts` to your space).

Desks can be assigned to people by owners in the office, or seeded from a seating file
(`SEATING_PATH`). Rooms can be linked to Exchange room mailboxes in the owner settings or with a file
like [`maps/rooms.example.json`](maps/rooms.example.json).

## Development

| Command | What it does |
| --- | --- |
| `pnpm dev` | Server and client in watch mode |
| `pnpm typecheck` | Type check of every package |
| `pnpm test` | Unit and server tests (Vitest) |
| `pnpm e2e` | Browser tests (Playwright; in GitHub Actions they run by hand, workflow "E2E") |
| `pnpm map:check` | Validates the floor plans in `maps/` |
| `pnpm build` | Builds the client into `apps/client/dist` |
| `pnpm dummy` | A test colleague that follows you around |
| `pnpm load 50 30` | 50 walking bots for 30 seconds against a running server |
| `pnpm check:tenant` | Fails if ids, addresses or names of a real deployment slipped into the repository |

Architecture, protocol, data model, security model and testing strategy are described in
[`docs/architecture`](docs/architecture/README.md). Planned work is in [`docs/ROADMAP.md`](docs/ROADMAP.md).

## Contributing

Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). Every contributor signs the
[Contributor License Agreement](CLA.md) once (a bot asks on your first pull request). Please read the
[Code of Conduct](CODE_OF_CONDUCT.md). Security issues: see [SECURITY.md](SECURITY.md).

## License

Hallway is **source-available** under the [Elastic License 2.0 (ELv2)](LICENSE), licensor Philip Zirfaß.
In plain words (the license text is what counts):

- **You may** use, copy, modify and self-host Hallway, also inside a company for its own staff
  and guests, free of charge.
- **You may not** offer Hallway to third parties as a hosted or managed service (for example
  "Hallway as a service" or a virtual-office SaaS built on it).
- **You may not** remove or circumvent license-key functionality, or remove licensing, copyright or
  other notices.

For a commercial license (for example to offer Hallway as a hosted service), contact
**philip.zirfass@univelop.de**.

Hallway is an independent project. Microsoft, Teams, Entra and Exchange are trademarks of Microsoft;
Aya is a trademark of its owner; Gather is a trademark of its owner. Hallway is not affiliated with
or endorsed by any of them.
