# 14 · Demo mode

[Back to index](README.md)

With `DEMO_MODE=1` the server runs as a **public demo**. Visitors come in with a name and an
outfit, without any account, into a made-up office. Simulated colleagues walk around, sit at their
desks, go into meetings and end their day. The busy office plays from made-up feeds, and the
weather is fixed. Nothing is asked of Microsoft, Aya or the weather service. Visits are removed
when they go idle, and everything is reset every night and at every start.

Any other value than `1` (for example `yes`) leaves the demo off. Without it, nothing of the demo
is created or started.

Main files:

- Server: `apps/server/src/demo.ts` (`demoName`, `demoTextOk`, `DemoVisitors`, `DemoBots`,
  `DemoFeeds`, `demoWeatherFetch`, `prepareDemoDatabase`, `DemoOffice`),
  `apps/server/src/config.ts` (`DemoConfig`, `withDemo`, the `DEMO_*` variables, start checks),
  `apps/server/src/app.ts` (wiring, `/api/demo/join`, closed routes).
- Page: `apps/client/src/model/demo.ts` (outfits to pick from, first name check, translation of the
  made-up words), `apps/client/src/ui/pane/DemoBadge.tsx` (the badge on the map).
- Map: `maps/demo.layout.json`.
- Tests: `apps/server/src/demo.test.ts`, `apps/e2e/tests/demo.spec.ts`.

```mermaid
flowchart LR
  V[Visitor's browser] -- "POST /api/demo/join<br/>name + outfit" --> APP[app.ts]
  APP --> DV[DemoVisitors]
  DV --> RT[SpaceRuntime]
  BOTS[DemoBots<br/>simulated colleagues] -- "same actions as a page" --> RT
  FEEDS[DemoFeeds<br/>made-up busy office] -- "setBusy / busy events" --> RT
  WX[demoWeatherFetch<br/>fixed weather] --> AMB[ambience / weather.ts]
  DO[DemoOffice<br/>every minute: idle sweep,<br/>reset at DEMO_RESET_HOUR] --> DV
  DO --> BOTS
  DO --> FEEDS
```

## What the demo turns off

`withDemo(config)` runs on every configuration, so these are off whatever else is set:

| Turned off | Config fields |
|------------|---------------|
| Microsoft sign-in, Teams, Graph, meeting events, the Teams app, Teams notifications, directory sync | `entra`, `teams`, `meetingEvents`, `teamsApp`, `notifications`, `directory` |
| The development login | `devLogin` |
| Owners from the environment | `ownerEmails` is emptied |
| The operator's people and rooms files | `seatingPath`, `roomsPath` |
| The real weather service | `weather.url` points at `https://weather.demo.invalid/compact`, which is never requested (see [Weather](#weather)) |

In addition, `app.ts` does not start Aya or the busy-office polling when the demo runs.

If `ENTRA_TENANT_ID`, `TEAMS_APP=1` or `DEV_LOGIN=1` is set together with `DEMO_MODE=1`, the start
warnings say that they are ignored.

What else is closed to everyone in the demo:

- The HTTP routes `/api/invites*`, `/api/guests*` and `/api/admin*`, and changing one's own name
  (`POST /api/me/name`), answer `403` with the code `demo_disabled`.
- On the state socket, the actions `guest.*`, `member.*` and `desk.assign` are refused, and the
  permissions `admin.guests`, `admin.members` and `admin.desks` are removed from what pages are
  told. There are no guests in the demo, and nobody runs it.

## Visitors

### Signing up

The sign-in page shows "Try the demo": a name field and six looks to pick from (`DEMO_OUTFITS`).
It says that the visit ends after `DEMO_IDLE_MINUTES` without activity and that nothing of it is
kept. The page sends `POST /api/demo/join` with `{ name, outfit }`.

`DemoVisitors.join` creates a user with provider `demo`, no e-mail address and the role `member`.
The session cookie lasts `DEMO_SESSION_HOURS`. The first-visit tour is shown, because it is part of
the demo.

| Refusal code | Status | Why |
|--------------|--------|-----|
| `rate_limited` | 429 | `DEMO_SIGNUPS_PER_HOUR` visits begun from one address in an hour, or `DEMO_SIGNUPS_PER_MINUTE` by everyone in a minute. The answer carries `retryAfter` in seconds and the form says in how many minutes to try again. Only a sign-up that lets someone in counts: refused names (they count as failed sign-ins instead) and sign-ups a limit turned away do not, and a browser whose visit is still there goes on with that visit (at most `DEMO_REJOINS_PER_HOUR`, 10, an hour). The address is the client address as `TRUST_PROXY` says ([11](11-deployment.md#reverse-proxies-and-trust_proxy)). |
| `bad_outfit` | 400 | The outfit is not a valid one |
| `bad_name` | 400 | Not a name by the office's rules, longer than `DEMO_NAME_MAX` (24) characters, or no letter in it |
| `name_blocked` | 400 | The name filter matched (below) |
| `name_taken` | 409 | Someone in the office, colleagues included, already has this name, also when it only looks the same (Cyrillic or Greek lookalike letters, full-width letters; `sameName` in `packages/shared/src/names.ts`) |
| `address_full` | 429 | `DEMO_PER_ADDRESS` visitors from this address are in already (an IPv6 address counts by its /48; never more than `DEMO_MAX_VISITORS`) |
| `demo_full` | 503 | `DEMO_MAX_VISITORS` visitors are in already. The answer carries `max`. |

A place is held only by someone who is there: a visitor whose page never connected, or whose last
page went, is removed after `DEMO_OFFLINE_MINUTES`, and only who is left counts against the limits.
A visitor waves at, follows or knocks at the same person or conversation at most once in
`NUDGE_COOLDOWN_MS` (30 s).

### Privacy page

In the demo `/privacy` (linked from the demo's sign-in) has its own text: the IP address is
processed for the sign-up limits and appears in the server log (the demo's sign-in line keeps it
only as a /24 or /48), the hosting provider keeps logs for `OPERATOR_HOST_LOG_DAYS` days, name, figure
and status are visible to strangers, and everything is deleted after the idle or offline time, on
sign-out and every night (`apps/server/src/legal.ts`). `OPERATOR_NAME`, `OPERATOR_CONTACT` and
`OPERATOR_IMPRINT` (a link to the imprint, shown on every legal page) fill it in; until
`LEGAL_TEXT_REVIEWED=1` the page says it is a draft.

### The name and text filter

`demoName` and `demoTextOk` compare a text after normalising it: lower case, accents removed, `ß`
as `ss`, and digits and some symbols read as the letters they stand for (`0`→o, `1`→i, `3`→e,
`@`→a, `$`→s and so on). Then:

- a list of slurs and swear words (English and German) is refused **anywhere** in the text, also
  inside other words and spaced out ("f u c k");
- a second list is refused only as a **whole word**, so that ordinary names that contain such a
  sequence pass;
- for names only, words that pose as the office are refused as whole words (`admin`, `owner`,
  `support`, `hallway`, `system`, `demo` and others);
- links, addresses and handles (`http:`, `www.`, `@`, `name.com` and similar) are refused.

A status text in the demo may be at most `DEMO_TEXT_MAX` (60) characters, with no control
characters, and passes the same filter (without the reserved names). An empty text is allowed: it
clears the status. The server checks each `presence.setText` through `runtime.allowAct`.

The page runs only the cheap part of the name check (`demoNameOf`) to save a round trip. The server
always checks again.

### Idle removal and data deletion

- A visitor's idle clock restarts on every action on the state socket and on every new socket
  connection (`DemoVisitors.touch`).
- Once a minute, `DemoOffice.minute` removes every visitor idle for longer than
  `DEMO_IDLE_MINUTES`. Removal goes through `runtime.expire`, which deletes the visitor's rows
  (account, membership, sessions). The page then says "Your demo visit has ended."
- A visitor who signs out is removed the same way at once.
- An idle sweep writes a `demo.idle` entry with the count to the log.

A visitor who ends their day ([08](08-presence-end-of-day.md)) stays in the demo while out. The out
card says that they can come back in, and that the visit ends like any idle visit.

### What visitors see

- A **Demo** badge on the map at all times: "Data is fictional and reset regularly"
  (`DemoBadge`).
- When two visitors stand together, the conversation card says that the demo has no audio or video
  and that in a real install the button opens a Microsoft Teams meeting.
- The evening hint of [08](08-presence-end-of-day.md) is not shown in the demo.
- The words the colleagues, the plan and the feeds write are sent in English and translated by the
  page (`fictional` in `apps/client/src/model/demo.ts`). Outside the demo this function changes
  nothing.

## Simulated colleagues

`DemoBots` seeds up to 12 made-up colleagues (`DEMO_COLLEAGUES`, `DEMO_BOTS` of them, default 10)
once, in a fresh database. They are users with provider `demo-bot`. Each gets an outfit derived
from its name and a desk: `colleagueDesks` takes the desks of the team areas of the plan in turns,
so every team has people.

Each colleague has a connection of its own that leads nowhere and acts through the **same actions
a page sends** (`runtime.handleAct`). Every `botTickMs` (2 s) the bots are kept connected, and a
colleague who is done with an activity picks the next one, weighted by its persona:

| Persona | Usual activities |
|---------|------------------|
| `focused` | focus time at the desk ("Bin konzentriert"), desk, coffee, meeting, be right back |
| `social` | coffee, games, wandering, desk, meeting |
| `meetings` | meetings, desk, coffee, be right back |
| `parttime` | desk, ending the day, coffee, be right back, focus |

| Activity | What happens | Lasts |
|----------|--------------|-------|
| `desk` | Walks to its desk and sits | 60–180 s |
| `focus` | At the desk, focusing ("Bin konzentriert"): a visitor who walks up asks first and is not let in | 90–240 s |
| `meeting` | Walks into a meeting room (colleagues starting a meeting in the same 5 minutes pick the same room), Teams-like presence "In a meeting" is set inside the runtime, status text "In a meeting" | 120–300 s |
| `coffee` | Walks to the kitchen, "Getting a coffee" | 40–90 s |
| `games` | Walks to the games area | 60–150 s |
| `wander` | Walks to an open zone or outdoor area | 40–100 s |
| `brb` | Be right back | 60–120 s |
| `feierabend` | Ends its day by hand, then comes back | 240–480 s |

The first activities are spread so that the first look shows a bit of everything. If the office
takes a colleague out by itself (the night reset, the safety cap), the colleague comes back with
`presence.back`. The "meeting" presence is a local stand-in: nothing is sent to Microsoft.

## Made-up busy office

`DemoFeeds` replaces Aya and the busy-office feeds ([06](06-aya-busy-office.md)). `build()` makes
a record as if the day had already started: won deals, a pipeline in four stages, leads, sign-ups,
campaigns, darts and foosball results among the colleagues, upcoming events, key results, open
bugs owned by colleagues, a sprint board, a streak, a welcome and a birthday. All feed features are
on. Customer and company names are invented, and sign-up addresses end in `.example`.

Then something happens about every `DEMO_FEED_SECONDS` (a random time between half and one and a
half times that value): a deal is won or moves a stage, a lead or sign-up arrives, a campaign goes
out, a match is recorded, a bug is fixed or found, a key result rises, a task is done. Each event is
published as the busy record and, except for a new bug, as a ticker line that the map plays. Key
results that reach 100 % and finished sprints start over, so the map keeps moving.

## Weather

`demoWeatherFetch` is handed to the weather watch instead of `fetch`. It always answers in the MET
Norway format with 17.5 °C and `partlycloudy_day`. No weather request leaves the server.
`WEATHER=0` still turns the weather off. A test (`demo.test.ts`, "no request leaves the demo") runs
the colleagues, feeds and weather without any call to `fetch`.

## Reset at night and database wiping

**At night.** `DemoOffice.minute` computes the demo day with `demoDay(TZ, DEMO_RESET_HOUR)`. When it
changes, `reset()`:

1. removes every visitor with their rows;
2. empties the audit log and deletes every session except those of the colleagues;
3. restarts the colleagues and the feeds;
4. logs `demo.reset` with the number of visitors removed.

The time zone is the one in `TZ` (default `Europe/Berlin`). The office's own night reset
([08](08-presence-end-of-day.md#the-night-reset)) still runs at 04:00 office time as well.

**At every start.** `prepareDemoDatabase` runs before the database is opened. Unless
`DEMO_KEEP_DB=1`, it deletes the database file and its `-wal` and `-shm` files, so the demo starts
empty. It deletes **only a database the demo made**:

```mermaid
flowchart TD
  S[start with DEMO_MODE=1] --> E{database file exists?}
  E -- no --> N[create a new one]
  E -- yes --> M{"setting demo.database = 1,<br/>or no users except demo,<br/>demo-bot or seed?"}
  M -- no --> X[throw: the server does not start]
  M -- yes --> K{DEMO_KEEP_DB=1?}
  K -- yes --> U[use it as it is]
  K -- no --> D[delete it and start fresh]
```

`DemoOffice` writes the setting `demo.database = 1` into every database it runs on. So setting
`DEMO_MODE=1` by mistake on a real office stops the start with an error ("Point DB_PATH at a file
of its own for the demo") instead of wiping that office. This also applies to a local development
database with development-login users in it.

## The map

The demo runs on `maps/demo.layout.json` unless `LAYOUT_PATH` names another file. It is an
example office with neutral names and nobody at the desks: 83 × 77 tiles, 59 areas, 9 meeting rooms
and 26 desks. The same file is the default map of every office (`DEFAULT_LAYOUT_PATH` in
`config.ts`), see [03](03-rendering.md#map-format).

## Environment variables

All of them are read only when `DEMO_MODE=1`.

| Variable | Default | Meaning |
|----------|---------|---------|
| `DEMO_MODE` | off | `1` turns the demo on. Any other value leaves it off. |
| `DEMO_MAX_VISITORS` | `50` | Visitors at once (at least 1) |
| `DEMO_IDLE_MINUTES` | `120` | A visitor idle this long is removed with their rows (at least 1) |
| `DEMO_SESSION_HOURS` | `8` | Longest a visitor's session lasts, active or not (at least 1) |
| `DEMO_SIGNUPS_PER_HOUR` | `20` | Visits begun per address and hour; refused and rate-limited sign-ups do not count (at least 1) |
| `DEMO_SIGNUPS_PER_MINUTE` | `20` | Visits begun by everyone together per minute (at least 1) |
| `DEMO_PER_ADDRESS` | `8` | Visitors at once from one address, an IPv6 address by its /48, at most `DEMO_MAX_VISITORS` (at least 1) |
| `DEMO_OFFLINE_MINUTES` | `10` | A visitor without a connected page is removed after this long (at least 1) |
| `OPERATOR_HOST_LOG_DAYS` | none | How long the hosting provider keeps logs, for the privacy page |
| `OPERATOR_IMPRINT` | none | Address (http or https) of the operator's imprint, linked from the legal pages |
| `DEMO_BOTS` | `10` | Simulated colleagues (at most 12) |
| `DEMO_RESET_HOUR` | `4` | Hour in `TZ` at which visitors go and the office is put back (at most 23) |
| `DEMO_FEED_SECONDS` | `45` | About how often something happens in the made-up feeds (at least 5) |
| `DEMO_KEEP_DB` | off | `1` keeps the database at start instead of deleting it |

Other variables that matter for the demo: `TZ`, `DB_PATH`, `LAYOUT_PATH`, `WEATHER`, `PUBLIC_URL`,
`SESSION_SECRET` and `TRUST_PROXY` ([11](11-deployment.md#environment-variables)).

**Start check (production):** with `NODE_ENV=production`, `DEMO_MODE=1` and `TRUST_PROXY=0`, the
server refuses to start unless `ALLOW_UNTRUSTED_PROXY=1`. Behind a proxy every visitor would seem
to come from the proxy's address, and a few sign-ups would close the demo for everyone. The usual
production checks (`PUBLIC_URL` with https, `SESSION_SECRET`) apply too.

## Running it

**With Docker, on your own machine:**

```sh
docker compose -f deploy/docker-compose.demo.yml up --build
```

`deploy/docker-compose.demo.yml` builds the normal image and sets `NODE_ENV=development`,
`DEMO_MODE=1`, `PUBLIC_URL=http://localhost:8787` and `HOST=0.0.0.0`. The port is bound to
`127.0.0.1:8787`, so the demo is only reachable from this machine. The database lives on the named
volume `demo-data` (`/data/office.sqlite` from the image), and is deleted at every start.

**From source:**

```sh
DEMO_MODE=1 pnpm dev
```

The page is then on Vite's port 5173. If `data/office.sqlite` already holds a development office,
the start is refused (see above). Point `DB_PATH` at a separate file, for example
`DB_PATH=data/demo.sqlite`.

**On the internet:** run the image as in [11](11-deployment.md) with `DEMO_MODE=1`,
`NODE_ENV=production`, an https `PUBLIC_URL`, `SESSION_SECRET`, `TRUST_PROXY` set to the number of
proxies in front, and a `DB_PATH` on a volume of its own. Run one instance only.

## Tests

- `apps/server/src/demo.test.ts`: the configuration and what it turns off, the production start
  check, the name and text filter, that a normal office has nothing of the demo, sign-up, limits,
  idle removal, no network requests, database deletion and refusal, restart, and how colleagues are
  seated.
- `apps/e2e/tests/demo.spec.ts`: a visitor tries the demo, two visitors meet, a visitor signs out,
  and a visitor ends their day with F. `apps/e2e/global-setup.ts` starts a separate demo server for
  it with `DEMO_SIGNUPS_PER_HOUR=1000`, because all test visitors come from one address.

Back to the [index](README.md).
