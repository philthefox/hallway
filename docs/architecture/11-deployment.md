# 11 · Deployment

[Back to index](README.md)

Hallway runs as **one container**: a Node 24 process that serves the API, the WebSocket and the
built client, and keeps SQLite on a mounted volume. It must run as a **single instance**, because
the live state, rate limits and socket tokens are in memory ([02](02-runtime.md#one-authoritative-process)).

```mermaid
flowchart LR
  U[Browsers / Teams / desktop] -- https / wss --> P["TLS-terminating proxy<br/>(Caddy, or a platform proxy)"]
  P -- http :8787 --> O["Hallway container<br/>node --import tsx apps/server/src/main.ts"]
  O --- V[("volume /data<br/>office.sqlite (+ -wal, -shm)<br/>optional seating/rooms files<br/>optional backups")]
  O -- https --> MS[Microsoft Entra / Graph]
  O -- https --> AYA[Aya API, optional]
  O -- https --> MET[MET Norway, optional]
  MS -- "change notifications<br/>(TEAMS_MEETING_EVENTS=1)" --> P
```

## Docker image

`deploy/Dockerfile` has two stages on `node:24-slim`:

1. **build:** `corepack enable`, copy the workspace (packages, server, client, maps), then
   `pnpm install --frozen-lockfile` filtered to the server and client dependency trees, then
   `pnpm --filter @vo/client build`.
2. **runtime:** copy the result. The server runs TypeScript directly through `tsx`, so there is no
   separate server build step.

Runtime environment baked into the image:

```
NODE_ENV=production  HOST=0.0.0.0  PORT=8787
STATIC_DIR=/app/apps/client/dist  DB_PATH=/data/office.sqlite
TZ=<a default zone>   # override with your office's zone
```

- **No `VOLUME` and no `USER` line, on purpose.** The entrypoint (`deploy/entrypoint.sh`):
  - requires `DB_PATH` to be an absolute path whose folder is not `/`, `.` or `/app`;
  - when started as root, creates the folder, hands it and the database files to the user `node`,
    and drops privileges with `setpriv`;
  - when started as non-root, checks the folder is writable and explains what to do if it is not.
- **Health check:** `GET /readyz` every 30 s. It fails while the database cannot be written.
- **Entrypoint and command:** `office-entrypoint node --import tsx apps/server/src/main.ts`.

`.dockerignore` keeps tests, the Microsoft/Aya stand-ins and the test guard, the desktop app,
bots, design and concept material, `.env` files and seating files out of the build context. A test
(`hardening.test.ts`) checks that production code never imports the stand-ins.

## Docker Compose with Caddy

`deploy/docker-compose.yml` runs two services:

- **`office`**: built from the Dockerfile, with a named volume on `/data`, `restart: unless-stopped`,
  and `TRUST_PROXY: 1`. The environment is passed through from your shell or a `.env` next to the
  compose file (`OFFICE_HOST`, the Entra settings, `SESSION_SECRET`, `OWNER_EMAILS` and so on).
- **`caddy`**: `caddy:2` on ports 80 and 443 with automatic TLS for `OFFICE_HOST`. The
  `deploy/Caddyfile` compresses responses, answers `/metrics` with 404 so it is never reachable from
  outside, proxies to `office:8787`, and adds security headers.

```sh
cd deploy
OFFICE_HOST=office.example.com \
ENTRA_TENANT_ID=... ENTRA_CLIENT_ID=... ENTRA_CLIENT_SECRET=... \
SESSION_SECRET=$(openssl rand -hex 32) OWNER_EMAILS=ada@example.com \
docker compose up -d
```

## Demo with Docker Compose

`deploy/docker-compose.demo.yml` runs only the `office` service in demo mode (`DEMO_MODE=1`), with
`NODE_ENV=development`, `PUBLIC_URL=http://localhost:8787`, a named volume `demo-data`, and the port
bound to `127.0.0.1:8787`, so it is reachable from this machine only. No Microsoft settings are
needed. See [14](14-demo-mode.md#running-it).

```sh
docker compose -f deploy/docker-compose.demo.yml up --build
```

## Generic PaaS

`railway.json` at the repository root is a build/deploy descriptor for one container PaaS: build
from `deploy/Dockerfile`, **1 replica**, health check `/readyz` with a 120 s timeout, always
restart. Any platform that can build a Dockerfile, mount a persistent volume and route https to a
port works the same way:

- Mount a volume and point `DB_PATH` at a file inside it.
- Run exactly one replica.
- Set `PUBLIC_URL` to the public https address.
- Set `TRUST_PROXY` to the number of proxies in front (below).
- If you use `TEAMS_MEETING_EVENTS=1`, Graph must be able to reach `/api/graph/*` from the
  internet.

On `SIGTERM`, the server tells pages to come back after `RESTART_RETRY_MS` and writes positions
before it exits ([02](02-runtime.md#shutdown)). With `restorePresent`, a rolling deploy looks like a
short reconnect to users.

## Reverse proxies and `TRUST_PROXY`

`TRUST_PROXY` is the **number of proxies** in front of the server that append to
`X-Forwarded-For`. The server trusts only the last that many entries (`clientIp` in `limits.ts`).

- `0`: use the socket address. Correct only when nothing is in front.
- `1`: one proxy, as in the Caddy compose file.
- `2`: for example, a platform edge plus an internal router. Some PaaS setups need this.

If the value is wrong, either everyone shares one address for rate limiting, or clients can choose
their own address. To check, look at the `ip` field of a sign-in line in the log: it should be the
real client address. The right value for a specific platform is **not verified here**.

In production, `TRUST_PROXY=0` logs a warning. Combined with `TEAMS_APP=1` or `DEMO_MODE=1` it
stops the start unless `ALLOW_UNTRUSTED_PROXY=1`.

## Start-up checks

`startErrors` and `startWarnings` in `apps/server/src/config.ts` run before anything is opened. All
errors are reported in one message.

**Refuses to start (production):**

- `PUBLIC_URL` not set, or not https
- `SESSION_SECRET` not set
- Test settings (`ENTRA_ISSUER`, `GRAPH_URL`, `RATE_LIMIT_FACTOR`) set without `ALLOW_TEST_ENDPOINTS=1`
- `TEAMS_MEETING_EVENTS=1` without an https `PUBLIC_URL`
- `TEAMS_APP=1` with `TRUST_PROXY=0`, unless `ALLOW_UNTRUSTED_PROXY=1`
- `DEMO_MODE=1` with `TRUST_PROXY=0`, unless `ALLOW_UNTRUSTED_PROXY=1`

**Refuses to start (any environment):** an invalid `TEAMS_CONSENT`. With `DEMO_MODE=1`, also a
`DB_PATH` that holds a real office ([14](14-demo-mode.md#reset-at-night-and-database-wiping)); this
is checked when the app starts, not by `startErrors`.

**Warnings:**

- `TRUST_PROXY=0` in production
- Teams app or meeting events without https
- only one of `GRAPH_CERT`/`GRAPH_KEY` set
- `TEAMS_NOTIFICATIONS=1` without what it needs
- `TEAMS_REQUIRE_ACCT=0`
- `DEMO_MODE=1` together with Microsoft sign-in settings, `TEAMS_APP=1` or `DEV_LOGIN=1` (they are ignored)

## Environment variables

Names only, with neutral example values. `.env.example` at the root lists them with comments.

### Core

| Variable | Default | Meaning |
|----------|---------|---------|
| `NODE_ENV` | | `production` enables the strict checks and disables the development login |
| `PUBLIC_URL` | `http://localhost:5173` | Public address, e.g. `https://office.example.com` |
| `HOST`, `PORT` | `127.0.0.1`, `8787` | Listen address |
| `SESSION_SECRET` | | Long random value. Signs cookies and seals Aya keys. Keep it stable. |
| `OWNER_EMAILS` | | Comma-separated owner addresses, e.g. `ada@example.com` |
| `DB_PATH` | `data/office.sqlite` | SQLite file |
| `STATIC_DIR` | | Built client to serve |
| `LAYOUT_PATH` | `maps/demo.layout.json` | Floor plan ([03](03-rendering.md#map-format)) |
| `SEATING_PATH` | `maps/office.seating.json` | Optional: desk-owner name to e-mail map |
| `ROOMS_PATH` | `maps/rooms.json` | Optional: rooms to mailboxes (see `maps/rooms.example.json`) |
| `TRUST_PROXY` | `0` | Proxies in front |
| `DEFAULT_LANG` | `en` | Language of texts the server writes when it does not know the reader, such as the subject of a Teams meeting (`de` or `en`). Pages choose their own language. |
| `TZ` | | Office time zone for "today" computations (also settable by owners for ambience) |
| `LOG` | on in production | `1`/`0` |
| `METRICS_TOKEN` | | Enables `/metrics` with this bearer token |
| `RESTART_RETRY_MS` | `5000` | Told to pages on shutdown |
| `BACKUP_DIR`, `BACKUP_KEEP` | none, `7` | Daily backups |
| `AUDIT_RETENTION_DAYS` | `90` | Audit retention in days. `0` keeps entries indefinitely (still capped by row count). |

### Microsoft

| Variable | Default | Meaning |
|----------|---------|---------|
| `ENTRA_TENANT_ID`, `ENTRA_CLIENT_ID`, `ENTRA_CLIENT_SECRET` | | Enable Microsoft sign-in and Graph |
| `TEAMS_INTEGRATION` | on | `0` keeps sign-in but turns off Graph features |
| `TEAMS_CONSENT` | `personal` | `personal` or `organisation` |
| `TEAMS_APP` | `0` | `1` offers the office as a Teams app (SSO, framing) |
| `TEAMS_REQUIRE_ACCT` | `1` | Require the `acct` claim |
| `TEAMS_CLIENT_IDS`, `TEAMS_FRAME_HOSTS` | built-in lists | Override the Teams client ids and frame hosts |
| `TEAMS_POLL_MS`, `TEAMS_BOOKINGS_POLL_MS` | `15000`, `300000` | Presence and booking polling |
| `TEAMS_MEETING_EVENTS` | `0` | Live meeting membership via change notifications |
| `GRAPH_SUBSCRIPTIONS_BASE` | Graph v1.0 | `v1.0`, `beta`, or a full URL for subscriptions |
| `GRAPH_CERT`, `GRAPH_KEY` | | Supply your own notification certificate |
| `TEAMS_NOTIFICATIONS`, `TEAMS_NOTIFY_PATH`, `TEAMS_APP_NAME` | `0` | Activity-feed notifications |
| `DIRECTORY_SYNC`, `DIRECTORY_SYNC_HOURS` | on, `6` | Directory sync |

### Aya, busy office, ambience

| Variable | Default | Meaning |
|----------|---------|---------|
| `AYA_POLL_MS` | `600000` | Work-location polling |
| `BUSY_POLL_MS` | `180000` | Busy-office hot interval |
| `BUSY_HOURS` | `1-5 07-20` | Weekdays and hours to read feeds, or `always` |
| `BUSY_BUDGET` | `150` | Requests per connection per hour |
| `WEATHER` | on | `0` disables weather |
| `WEATHER_URL` | MET Norway | Alternative endpoint (tests) |
| `PET_TICK_MS` | `100` | Pet tick |

### Demo mode

| Variable | Default | Meaning |
|----------|---------|---------|
| `DEMO_MODE` | off | `1` runs the public demo: no Microsoft, visitors by name, simulated colleagues |
| `DEMO_MAX_VISITORS` | `50` | Visitors at once |
| `DEMO_IDLE_MINUTES` | `120` | Idle visitors are removed with their rows |
| `DEMO_SESSION_HOURS` | `8` | Longest visitor session |
| `DEMO_SIGNUPS_PER_HOUR` | `5` | Sign-up attempts per address and hour |
| `DEMO_PER_ADDRESS` | `3` | Visitors at once from one address (IPv6: per /64) |
| `DEMO_OFFLINE_MINUTES` | `10` | A visitor without a connected page is removed after this long |
| `DEMO_BOTS` | `10` | Simulated colleagues (at most 12) |
| `DEMO_RESET_HOUR` | `4` | Hour in `TZ` of the nightly reset |
| `DEMO_FEED_SECONDS` | `45` | About how often the made-up feeds change |
| `DEMO_KEEP_DB` | off | `1` keeps the database at start |

Details in [14](14-demo-mode.md#environment-variables).

### Legal pages

`OPERATOR_NAME`, `OPERATOR_CONTACT`, `OPERATOR_RETENTION`, `OPERATOR_TERMS`, `OPERATOR_IMPRINT`, `OPERATOR_HOST_LOG_DAYS`, `LEGAL_TEXT_REVIEWED`
([10](10-privacy-security.md#legal-pages)).

### Test-only

`DEV_LOGIN`, `ARRIVE_IN_ORDER`, `ENTRA_ISSUER`, `GRAPH_URL`, `RATE_LIMIT_FACTOR`,
`ALLOW_TEST_ENDPOINTS`, `ALLOW_UNTRUSTED_PROXY` ([12](12-testing.md)).

## Operations

- **Health:** `/healthz` reports that the process is up. `/readyz` reports that the database is
  writable (200/503).
- **Metrics:** `/metrics` with `METRICS_TOKEN` returns plain-text `name value` lines
  (`vo_connections`, `vo_members_online`, `vo_groups`, flush time, deltas, actions).
- **Backups:** set `BACKUP_DIR` on a different volume if you can, or run `pnpm backup` from a cron
  job next to the database ([09](09-data-model.md#backups)).
- **Teams app:** after deploying, build the package with `pnpm teams:package` and upload it in the
  Teams admin center ([05](05-microsoft.md#teams-app-package)).
- **Load test:** `pnpm load -- 50 30 https://office.example.com` with `METRICS_TOKEN` set prints
  server metrics at the end ([12](12-testing.md#bots)). It uses the development login, so it only
  works against a non-production server.

Next: [12 · Testing](12-testing.md)
