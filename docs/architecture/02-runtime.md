# 02 · Runtime model

[Back to index](README.md)

This page explains how state flows between the server and the pages. Main files:

- `packages/shared/src/protocol.ts`, `constants.ts`, `actions.ts`, `mirror.ts`, `records.ts`,
  `grid.ts`, `groups.ts`
- `apps/server/src/runtime.ts` (`SpaceRuntime`)
- `apps/server/src/app.ts` (the `/ws` handler)
- `apps/client/src/net/office.ts`

## One authoritative process

The server holds the whole office in memory in a `RecordStore`: a map from record type to id to
record. The record types are:

| Type | What it is |
|------|------------|
| `member` | A person in the office: position, facing, outfit, desk, statuses, Teams notes, Aya status, online/visible flags |
| `space` | The office itself: name, layout version, office switches, ambience (time zone, sun times, weather), Aya availability |
| `group` | A conversation: its members, its zone (`roomId`), lock state, meeting state |
| `booking` | A room booking read from Outlook ([05](05-microsoft.md)) |
| `meeting` | A meeting a member is in, as far as the office knows it |
| `visitor` | Someone inside a room's Teams meeting who is not in the office |
| `pet` | The office pet ([07](07-ambience.md)) |
| `busy` | Busy-office state ([06](06-aya-busy-office.md)) |

Every change is expressed as a **patch**:

```ts
['add', type, id, record]
['set', type, id, field, value]
['remove', type, id]
```

Patches are applied to the store and appended to a log. Each connection remembers how far into the
log it has been sent. There is exactly one server process per office. Rate limiters, one-time
socket tokens and the live state are all in memory, so the design does not scale out to several
replicas ([11](11-deployment.md)).

## The server loop

`SpaceRuntime` runs a timer every `FLUSH_MS` (50 ms). Each tick, in this order:

1. **autoWalk**: advances server-driven walks ("go to my desk", "walk to Ada", meeting walks). A
   walking member takes one step every `STEP_MS` (140 ms), or every `RUN_STEP_MS` (70 ms) when
   running.
2. **follow**: every 150 ms, followers re-plan towards whoever they follow. Following stops
   beyond `FOLLOW_MAX_TILES` (12).
3. **recomputeGroups**: when something moved, and again within the settle window (see
   [Conversations](#conversations-groups)).
4. **trackTeamsWants**: once a second. It works out what the office wants Teams presence to show
   for each member ([05](05-microsoft.md#presence-office-to-teams)).
5. **flush**: every connection gets one `delta` containing the patches since its last flush,
   filtered for that viewer, together with the acks and events queued for it.

Other timers:

- Positions are persisted every `PERSIST_POSITION_MS` (2 s), all in one transaction. Everyone's
  "last seen" is rewritten every 60 s.
- A sweep runs every second. It closes sockets silent for `TIMEOUT_MS` (15 s), expires meeting
  state of people who are gone, and runs the day sweep ([08](08-presence-end-of-day.md)).

## Wire protocol

The state socket is `GET /ws`. Frames are binary and encoded with **msgpackr**. Text frames are
refused, and `maxPayload` is 4096 bytes. `PROTOCOL_VERSION` is currently 8.

```mermaid
sequenceDiagram
  autonumber
  participant P as Page
  participant H as HTTP API
  participant W as /ws
  participant R as SpaceRuntime
  P->>H: POST /api/socket-token (session cookie or bearer)
  H-->>P: one-time token (60 s)
  P->>H: GET /api/layout (ETag)
  H-->>P: layout JSON (filtered per role)
  P->>W: WebSocket upgrade
  P->>W: hello {token, spaceId, clientVersion, visible, embedded}
  W->>R: enter(member)
  R-->>P: welcome {memberId, serverTime, protocolVersion, permissions}
  R-->>P: snapshot {part, last, seq, records} (one or more parts)
  loop every 50 ms while something changed
    R-->>P: delta {seq, patches, acks, events}
  end
  P->>W: act {tx, name, args}
  R-->>P: delta {..., acks: [[tx, ok, error?]]}
  P->>W: ping {t, lastSeq} every 5 s
  R-->>P: ping
```

### Client to server

| Message | Fields | Meaning |
|---------|--------|---------|
| `hello` | `token, spaceId, clientVersion, visible?, embedded?` | Must arrive within `HELLO_TIMEOUT_MS` (5 s). The token comes from `POST /api/socket-token`. It is single use and valid for `SOCKET_TOKEN_MS` (60 s). |
| `visible` | `visible` | The page became visible or hidden (`visibilitychange`). |
| `act` | `tx, name, args` | Run an action. `tx` is a client transaction number. |
| `ping` | `t, lastSeq` | Heartbeat every `PING_MS` (5 s). |

### Server to client

| Message | Fields | Meaning |
|---------|--------|---------|
| `welcome` | `memberId, serverTime, protocolVersion, permissions` | The connection is accepted. |
| `snapshot` | `part, last, seq, records` | The full filtered state, possibly split into parts. |
| `delta` | `seq, patches, acks, events?` | Changes since the last delta. `acks` are `[tx, ok, error?]`, with errors `rate`, `unknown`, `args`, `denied` or `failed`. |
| `ping` | | The heartbeat answer. |
| `bye` | `reason, retryInMs?` | The server ends the connection. Reasons: `restart`, `kicked`, `version`, `replaced`, `auth`, `timeout`, `denied`, `blocked`, `deleted`. |

### Events

Deltas can carry one-off events that are not state:

| Event | Fields | Meaning |
|-------|--------|---------|
| `wave` | `from` | Somebody waved at you. |
| `knock` | `from` | Somebody knocked on your locked conversation. |
| `notice` | `code`, `params` | `not_saved` (the database refused a write), `booking_declined`, `booking_adopted`. The protocol also declares `room_full`, but the server code does not appear to send it. |
| `out` | `reason` | You were taken out of the office: `hand` (you ended your day), `teams`, `away`, `night` or `cap`. See [08](08-presence-end-of-day.md). |
| `meeting` | `from, scope, id` | Someone opened the Teams meeting of your room or group. |
| `meetingGone` | `key, unopened` | That meeting ended. |
| `teams` | `connected?, meetingEvents?` | Your Teams connection changed. |
| `busy` | `line` | A busy-office ticker line ([06](06-aya-busy-office.md)). |

## Actions

Actions are named commands with argument parsers. There are two kinds.

### Predictable actions

These live in `packages/shared/src/actions.ts` (`ACTIONS`). Each one has `parse` and `predict`,
and the same code runs on both sides. The page applies the prediction at once. The server runs the
action for real.

| Action | Args | Notes |
|--------|------|-------|
| `move.step` | `dir, run?` | One tile, wall-aware (`canStep`). Ends "be right back" and cancels server walks and following. |
| `move.face` | `dir` | Turn on the spot. |
| `presence.setBusy` | `busy` | Busy: keeps others out of the conversation. |
| `presence.setBrb` | `brb` | Be right back. |
| `presence.setFocus` | `focus, minutes?` | "Bin konzentriert" (focusing), until ended or for 30, 60 or 90 minutes (`FOCUS_MINUTES`). Replaces any other own status. |
| `presence.setText` | `text` | Status text, at most 80 characters. |
| `social.raiseHand` | `raised` | Raise or lower a hand. |
| `social.admit` | `memberId` | Someone focusing lets in the person who asked to talk to them by walking up (rule 5b below). |

There is no action to sit down. Sitting follows from the position: a figure that comes to a stop
on a chair sits down after `SIT_DWELL_MS` (500 ms), facing the chair's way (`seatFor` in
`actions.ts`, `runAutoSit` in the runtime), unless someone already sits there. The next step stands
it up again.

### Server-only actions

`SERVER_ACTIONS` maps each action to a permission. The page only sends these and waits for the
patches.

- **Movement:** `move.toDesk`, `move.toMember`
- **Presence:** `presence.report` (active/away, sent only by the desktop wrapper, which knows the
  machine's idle time), `presence.feierabend` (end the day), `presence.undo` (take that back within 10 s),
  `presence.back`
- **Social:** `social.wave`, `social.follow`, `social.unfollow`, `group.lock`, `group.unlock`,
  `group.knock`
- **Self:** `outfit.save`
- **Desks:** `desk.claim`, `desk.release`, `desk.assign`, `desk.unassign`
- **Admin:** `guest.admit`, `guest.deny`, `member.setRole`, `member.kick`
- **Fun:** `pet.pat`

### Roles and permissions

`packages/shared/src/permissions.ts`:

| Role | Permissions |
|------|-------------|
| `guest` | move, presence, social, interact |
| `member` | guest permissions plus outfit, desk.claim, group.lock, admin.guests |
| `owner` | member permissions plus admin.desks, admin.members |

The `welcome` message carries the permission list, so the page can hide controls the member may
not use. The server checks every action again.

### Rate limiting of actions

Every connection has two token buckets:

- `STEP_BUCKET`: capacity 8, one token back every 70 ms. A walking step costs 2 tokens, a running
  step costs 1. Running steps come twice as often, so both rates use the bucket the same way.
- `ACTION_BUCKET`: capacity 20, one token back every 100 ms, for everything else.

An empty bucket answers the ack with `rate`. When the database refuses a write the action fails
with `failed`, and the member gets a `not_saved` notice instead of a crash
([09](09-data-model.md#degraded-mode)).

## The client mirror

`packages/shared/src/mirror.ts` (`Mirror`) keeps two layers:

- `confirmed`: the `RecordStore` exactly as the server last described it.
- `pending`: a list of predicted actions the server has not acknowledged yet.

When a delta arrives, the mirror:

1. applies the patches to `confirmed`,
2. removes every pending entry whose `tx` is in `acks`,
3. replays the remaining predictions on a copy as an overlay.

If the member's own position after reconciling differs from the prediction, the mirror counts a
rollback. The load test reports this number. The same `Mirror` class is used by the page, the
server test client (`testkit.ts`) and the load bots, so all three see state the same way.

## The page's connection

`apps/client/src/net/office.ts` owns the socket.

- **Connect:** `POST /api/socket-token`, then `GET /api/layout`, which the page compiles locally
  with `compileFloor`. Then it opens the socket and sends `hello`.
- **Sequence gaps:** every delta carries `seq`. If one is missing, the page closes the socket and
  reconnects, which gives a fresh snapshot.
- **Reconnect:** exponential backoff (`RECONNECT`: start 500 ms, factor 1.5, cap 30 s, jitter
  20 %). A `bye restart` sets the first delay from `retryInMs`, at most 60 s.
- **Version:** `bye version` reloads the page. A new `layoutVersion` in the `space` record also
  reloads the page, or only re-reads the layout when nothing but room "real" marks changed.
- **Auth:** `bye auth` renews the session through Teams when running inside Teams
  ([04](04-auth-sessions.md)). Otherwise the page shows the sign-in screen.
- **Heartbeat:** a ping every 5 s. The page closes the socket if it has heard nothing for 15 s.
- **Teams suspend/resume:** inside Teams the host can suspend the tab, and `net/teamsHost.ts`
  registers for those lifecycle callbacks. On suspend, the map stops drawing, sounds stop, and the
  page tells the server it is not visible. That way a knock reaches the person as a Teams
  notification instead. The socket stays open as long as Teams allows. On resume
  (`net/resume.ts`), the page reconnects at once if the socket was lost or silent, and otherwise
  re-checks the session in the background.
- **Dev aids:** `?lag=<ms>` adds artificial latency, and `?probe=1` exposes a performance probe
  (`window.__voProbe`) for the browser tests.

## Per-viewer filtering

The server never sends the raw store. `filterFor` and `snapshotFor` in `runtime.ts` build each
viewer's view.

- **Guests:**
  - see only members who are online, admitted and joined;
  - do not get `msName`, `deskId`, `statusText`, `teams`, `teamsNote`, `teamsActivity`,
    `inMeeting`, `teamsCall` or `aya`;
  - get no `booking`, `visitor`, `meeting` or `busy` records;
  - get `space.aya` as null.
- **Guests still waiting at the door** also see no groups and no pet.
- **`teamsActivity`** (the raw Teams activity) goes only to the member it belongs to.
- **Private calendar meetings** are shown to viewers who are not invited under an opaque key
  (`cal:p<hash>`), with no subject.
- **`GET /api/layout`** applies the same idea to the floor plan. Guests get desk owners nulled, and
  internal fields (`capacity`, `real`) are stripped for everyone.

## Movement and pathing

- `findPath` (in `packages/shared/src/grid.ts`) is a breadth-first search over the compiled floor.
  It respects walls between tiles (`wallN` and `wallW` edge bitmaps) and blocked furniture tiles.
- The search is capped at `PATH_MAX_NODES` (10 000) on the page. The server uses four times that
  for its own walks.
- Clicking a far tile on the page plans the path locally and sends a series of `move.step`
  actions. If the server moved the figure in between (for example a walk home after a call), the
  page re-plans up to `WALK_RETRIES` (3) times from where the server says it is
  (`apps/client/src/input/walk.ts`).
- `move.toDesk` and `move.toMember` are planned and walked by the server.

## Conversations (groups)

`computeGroups` in `packages/shared/src/groups.ts` runs a union-find over the online members. These
rules decide who is in a conversation together:

1. Two members on adjacent tiles (8-neighbourhood) join, unless a wall separates them.
2. Everyone inside the same walled zone (a meeting room or a walled desk area) joins.
3. A follower within 2.9 tiles of the member they follow joins.
4. Members in different zones never join.
5. Busy or "be right back" members stay apart.
   5b. Someone focusing ("Bin konzentriert") who is walked up to is asked first: the one who came
   gets a quiet request through (`ask` / `asked` notices) and joins only once let in with
   `social.admit`, within `FOCUS_ADMIT_MS`. A focusing member who walks up to others talks.
6. A locked group stays separate. Others can only knock.
7. Nobody is pulled into a conversation while still walking. A member counts as settled after
   `SETTLE_MS` (300 ms) without a step. People who were already together stay together.

The group ids, and any lock, carry over from the previous group with the largest overlap. That
keeps a conversation's Teams meeting stable when people come and go. `roomId` is the zone of the
group. It decides whether the conversation's meeting is the room's meeting (`room:<areaId>`) or a
group meeting (`group:<id>`) ([05](05-microsoft.md#teams-meetings)).

## Arrival and restore

When a member connects, `enter` decides where they appear (`apps/server/src/arrival.ts`):

- A guest still waiting at the door, or someone with no desk and no saved position, appears on a
  spawn tile in the lobby.
- Someone with a desk who was away longer than `DESK_RETURN_MS` (10 min) appears at their desk.
- Otherwise they appear where they left. If that tile is taken, the code looks for a free tile
  nearby. If they left less than 5 min ago, they rejoin the people they stood with.
- `ARRIVE_IN_ORDER=1` puts new arrivals on fixed tiles, for deterministic tests.

After a restart (a deploy), `restorePresent` puts back everyone seen within the last 30 minutes, with
their busy and be-right-back states, so a deploy does not empty the office.

## Shutdown

On `SIGTERM` the server:

1. sends every connection `bye restart` with `retryInMs` (`RESTART_RETRY_MS`, default 5 s),
2. persists positions,
3. stops the integrations in order.

`main.ts` exits on an uncaught exception so that the platform restarts a clean process.

Next: [03 · Rendering and maps](03-rendering.md)
