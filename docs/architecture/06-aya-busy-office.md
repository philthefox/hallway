# 06 · Aya and the busy office

[Back to index](README.md)

Aya is a third-party no-code platform for business records. A Hallway
office can optionally read two kinds of information from it:

1. **Where each member works today** (in an office, at home, or away), shown next to their figure.
2. **The busy office**: events from business lists (a deal won, a new lead, a sign-up, an event
   coming up) turned into things that happen on the map and lines on a news ticker.

Both are **off until an owner turns them on**, and both only read. Nothing is ever written to Aya.

Main files: `apps/server/src/aya.ts`, `busy.ts`, `busy-feeds.ts`, `busy-life.ts`,
`packages/shared/src/aya.ts` (link builders), `packages/shared/src/busy.ts` (the `busy` record),
`apps/client/src/render/busyLayer.ts` and `apps/client/src/ui/busy/`.

## Connections

- An owner adds up to **20 connections** (`AYA_MAX_CONNECTIONS`), one per Aya organisation, in the
  admin UI (`/api/admin/aya`, `/api/admin/aya/connections`).
- A connection is an API base URL and an API key. A default API URL is configured in code.
- In production only https URLs are accepted, and redirects are refused.
- Each connection can enable the feature `presence`, pointing at one workspace.
- "Test connection" (`/api/admin/aya/connections/:id/test`) can run at most once every 10 s for
  the whole office, because a test asks Aya several things at once.
- **Key storage:**
  - The API key is sealed with AES-256-GCM.
  - The key is derived as `sha256("vo-aya-key:" + secret)`. The secret is `SESSION_SECRET`, or else
    the Entra client secret, or else a random secret generated once and kept in the database.
  - The additional authenticated data is `aya-connection:<id>`, so a sealed key cannot be moved to
    another connection.

## The Aya API as used here

```
GET <api>/api/workspaces/<workspace>/records/<list>?query=<JSON Query>
Authorization: Bearer <key>
```

- The query carries a filter tree, a sort order and paging. The code always sorts by record id, so
  paging is stable.
- The page size is 200, with at most 100 pages per list (a safety net).
- Timeout is 10 s. Failures that may pass are retried after 1 s and again after 3 s.

## Work location (presence)

```mermaid
flowchart LR
  T[every AYA_POLL_MS<br/>default 10 min] --> Q1[read today's entries<br/>from the presence list]
  T --> Q2[read active members<br/>from the members list]
  Q1 --> J[match entry to member<br/>by e-mail address]
  Q2 --> J
  J --> R["member.aya = {location, kind, note, color, link}"]
```

- **What is read:** one presence list and one members list in the configured workspace. Only
  entries that cover **today** in the office's time zone (`TZ`) are read. The members list is
  used only to match entries to people by e-mail. Locations, desks and desk assignments in Aya are
  not read.
- **What is kept, per member, in memory:**
  - the location name as text;
  - its colour, if Aya gives a plain hex colour;
  - the note (at most 140 characters);
  - a `kind` (`office`, `home` or `away`);
  - a link back to the entry in Aya.
- **When Aya cannot be reached:** the last good answer is shown for at most 1 h (`AYA_KEEP_MS`),
  then nothing.
- **Who sees it:** only members. Guests never get `aya` ([02](02-runtime.md#per-viewer-filtering)).
- **Who decides:** the owners decide for the whole office. Members do not opt in or out
  individually. While Aya is in use, the privacy page says so ([10](10-privacy-security.md)).

## The busy office

The busy office turns business events into visible life on the map. It sits on top of the same
connections.

### Features

Each feature has an office-wide switch `busy.switch.<feature>`. Once Aya is on, all are on by
default.

| Feature | What it shows |
|---------|---------------|
| `gong` | A gong strikes when a deal is won |
| `pipeline` | A pipeline wall with notes for open deals by stage |
| `mailbox` | Leads drop into a mailbox |
| `planes` | Paper planes fly for campaigns |
| `rocket` | A rocket launches for a new customer organisation |
| `bell` | The reception bell rings for a sign-up |
| `ticker` | A news ticker with today's last 20 lines |
| `darts` | A darts board with a voluntary leaderboard |
| `foosball` | Foosball results |
| `coffee` | Coffee machine life, driven by the people in the kitchen. It needs no feed. |
| `events` | Posters for upcoming internal events |
| `okr` | Thermometers for key-result progress |
| `bugs` | Beetles for open bugs |
| `sprint` | A sprint board |
| `streak` | A team plant that grows with time-tracking streaks |
| `welcome` | Balloons for a new colleague's first sign-in. It needs no feed. |
| `birthday` | A cake on someone's birthday |

### Feeds

A **feed** is a mapping from one Aya list to busy-office items (`FeedMapping` in
`busy-feeds.ts`). The feeds are `deals`, `leads`, `campaigns`, `orgs`, `signups`, `darts`,
`foosball`, `foosballPlayers`, `events`, `okr`, `bugs`, `sprints`, `tasks` and `people`.

Each mapping names a workspace, a list, filters, a title column and a **mode**:

| Mode | News is... |
|------|------------|
| `transition` | a status field moving into one of the "done" values (a deal won, a campaign live). The open values, in order, are the pipeline stages. |
| `created` | a record whose time field is after the last look (a lead, a sign-up) |
| `snapshot` | a difference from the last full read of a filtered, sorted, limited list (a bug closed, a task done, progress changed). It can read the whole list once a day and only updated records in between (`deltaDaily`). |

Filters allow only a fixed set of comparators (`equal`, `notEqual`, `inList`, `greaterThanEqual`,
`lessThanEqual`) and tokens (`$now`, `$today`, `$activeSprint`). The server works out the actual
moments in the office's time zone, so a query always means the same thing. Owner input is checked
against strict patterns before it is used.

The code ships presets for the organisations it was developed against. They are starting points
for the admin form, not something a new installation needs.

### Scheduling and budgets

- **Tiers:** multiples of the hot interval (`BUSY_POLL_MS`, default 3 min).
  - `hot` (deals, sign-ups): every 3 min.
  - `warm` (leads, campaigns, organisations, darts, OKRs, bugs, tasks): every 10 min.
  - `cold` (foosball, events, sprints, people): every 60 min. Transition feeds also re-read their
    whole open list in this tier.
- **Office hours:** feeds are read only within `BUSY_HOURS`, by default `1-5 07-20` (Monday to
  Friday, 07:00 to 20:00). `always` turns this off.
- **Budget:** at most `BUSY_BUDGET` (150) requests per connection per hour.
- **When a feed is read at all:** only while the Aya master switch, its connection, its mapping and
  at least one feature that needs it are all on. Otherwise nothing is requested.

### Change detection

- What the office knows of each record is kept in the table `busy_known`, and how far each feed has
  read is kept in the settings `busy.cursor.<connection>.<feed>`. That way each thing is news only
  once, even across restarts.
- **Baseline:** the first read after a feed is enabled is taken as it is, and nothing is announced.
- At most 5 lines are announced per read.
- An empty answer for a list that had 3 or more known items is treated as suspicious and ignored.
- After a 401, 403 or 404 a feed pauses for 6 h.

### The event bus

`emit(line)` puts a line on the ticker (setting `busy.ticker`, today's 20 lines) and sends every
**member** a `busy` event. Guests get nothing. Pages draw the busy office from the single record
`busy/main`.

### Privacy rules in the busy office

- No amounts of money are shown.
- For a sign-up, only the **domain** of the e-mail address is shown, and free-mail domains are
  hidden entirely.
- **Birthdays:**
  - only month and day are compared, on the server, in one function (`monthDay`);
  - the year never leaves that function, and no age is computed;
  - nothing of it is logged or written to the database;
  - members can hide their own birthday (`/api/me/busy`).
- The `people` feed (names, birthdays, first days, streaks) is held **in memory only**.
- Names appear only on the voluntary darts leaderboard.

Next: [07 · Ambience](07-ambience.md)
