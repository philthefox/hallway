# 05 · Microsoft integrations

[Back to index](README.md)

Everything Microsoft-related is optional. Without `ENTRA_TENANT_ID`, `ENTRA_CLIENT_ID` and
`ENTRA_CLIENT_SECRET` there is no Microsoft sign-in and no Graph access. Each integration below
also has an **office switch** that owners can turn off for everyone
([Office switches](#office-switches)).

Main files in `apps/server/src/`:

| File | Responsibility |
|------|----------------|
| `teams.ts` | Delegated Graph tokens, presence read/write, the calendar panel, Teams meetings for rooms and groups, the visitors in a room's meeting |
| `meeting-events.ts` | Change-notification subscriptions for call events of the office's meetings |
| `calendar-meetings.ts` | Finds the Teams meetings in members' calendars and subscribes shortly before they start |
| `call-pairs.ts` | Guesses that two members call each other directly |
| `meeting-walks.ts`, `home-walks.ts` | Walk people to a room for a scheduled meeting and back to their desk afterwards |
| `bookings.ts`, `rooms.ts` | Rooms linked to room mailboxes; reading, creating and cancelling bookings |
| `notify.ts` | Teams activity-feed notifications |
| `directory.ts` | Reads the tenant's user list so everyone has a place before their first visit |
| `teams-error.ts` | Turns Graph errors into the codes the page understands |
| `deploy/teams-app-entra.sh`, `.mjs` | Prepares the Entra app registration for the Teams app (az CLI) |

## Permissions

### Delegated (per person, with their consent or the admin's)

`GRAPH_SCOPES` in `teams.ts`:

| Scope | Used for |
|-------|----------|
| `Presence.Read` | Reading the person's own presence |
| `Presence.ReadWrite` | Setting a presence session ("in a call") and the preferred presence (DND, be right back, busy while focusing) |
| `Calendars.Read` | The calendar panel, and finding bookings and scheduled Teams meetings |
| `Calendars.ReadWrite` | Booking a room (an event in the organiser's calendar) and cancelling it |
| `OnlineMeetings.ReadWrite` | Creating and deleting the Teams meetings for rooms and groups |
| `openid`, `profile`, `offline_access` | Identity and a refresh token |

### Application (admin consent, client-credentials token)

| Permission | Used for | Needed when |
|------------|----------|-------------|
| `Presence.Read.All` | Reading everyone's presence in one batch (`getPresencesByUserId`, up to 650 ids per request) | `TEAMS_CONSENT=organisation` |
| `User.Read.All` | Directory sync | Directory sync on (default when Entra is configured, `DIRECTORY_SYNC=0` turns it off) |
| `OnlineMeetings.Read.All` (or the equivalent the subscription resource asks for) | Subscribing to meeting call events | `TEAMS_MEETING_EVENTS=1` |
| `TeamsActivity.Send` | Activity-feed notifications | `TEAMS_NOTIFICATIONS=1` |

The exact permission Microsoft requires for call-event subscriptions could not be verified here.
Check the current Graph documentation for the `meetingCallEvents` resource.

## Consent modes

`TEAMS_CONSENT` is `personal` (the default when empty) or `organisation`. Any other value stops the
server from starting.

- **personal:** every member connects Teams on their own (`/api/teams/connect`, or
  `/api/teams/connect-embedded` inside Teams). They can decline (`/api/teams/decline`) or
  disconnect (`/api/teams/disconnect`). Presence is polled per connected person (`/me/presence`).
- **organisation:** an admin has consented for the tenant. Members are connected silently at sign-in
  and cannot disconnect. Presence is read as the application for everyone at once.

## Token storage

- Refresh tokens are stored in `graph_tokens.refresh`, encrypted with **AES-256-GCM**.
- The key is `sha256("vo-graph-tokens:" + ENTRA_CLIENT_SECRET)`, and the stored layout is
  `base64(iv[12] | tag[16] | ciphertext)`.
- When the client secret is rotated, stored tokens can no longer be decrypted. The server notices at
  start (`dropUnreadable`) and drops them, and people connect again.
- Access tokens live only in memory.

## Presence: Teams to office

```mermaid
flowchart LR
  subgraph poll["every TEAMS_POLL_MS (15 s)"]
    A{consent mode}
    A -- organisation --> B[POST /communications/getPresencesByUserId<br/>as the app, batches of 650]
    A -- personal --> C["GET /me/presence<br/>per connected, online member"]
  end
  B --> M[map availability/activity<br/>to teamsNote]
  C --> M
  M --> R[member record:<br/>teams, teamsNote, teamsActivity, teamsCall]
  R --> H[holdOf / end-of-day rules<br/>see page 08]
```

- **Busy notes:** `InACall`, `InAConferenceCall` and `Presenting` give the note `call` or
  `presenting`. `InAMeeting` gives `meeting`, and `DoNotDisturb` gives `dnd`. These four notes
  make the member count as **busy in the office**, so others are not pulled into their
  conversation.
- **Soft notes:** `Away`, `BeRightBack` and `Offline` only show as a note.
- **Rate limiting by Microsoft:** a 429 pauses polling for the `Retry-After` time, clamped to
  between 1 s and 1 h.
- **No answer:** after 3 polls without an answer (`UNCONFIRMED_POLLS`) the note expires rather than
  showing stale data.
- **Echo:** for 20 s after the office wrote someone's presence (`QUIET_MS`), the polled value is
  ignored, so the office does not react to its own change.
- **Fallback:** if Graph refuses the application read, the office reads presence per person for 15
  minutes and then tries again.

## Presence: office to Teams

Once a second the runtime works out a "want" for each connected member:

| Office state | Want | Graph call |
|--------------|------|------------|
| In a conversation with at least one other person | `call` | `POST /users/{oid}/presence/setPresence` with `Busy` / `InACall`, `PT10M`, `sessionId` = the app's client id. Renewed every 4 min while still wanted. |
| Chose "busy" in the office | `dnd` | `setUserPreferredPresence` with `DoNotDisturb`, `PT8H` |
| Chose "be right back" | `brb` | `setUserPreferredPresence` with `BeRightBack`, `PT1H`. Renewed every 30 min while still wanted. |
| Chose "Bin konzentriert" (focusing) | `focus` | `setUserPreferredPresence` with `Busy` / `Busy`, `PT1H`. Renewed every 30 min while still wanted. Graph cannot set Teams' own "Focusing" (a Viva Insights activity under do not disturb, which would also silence Teams), so it shows as Busy. A Teams call or meeting meanwhile shows busy for its length, then focusing comes back unless its time ran out. |
| None of these | none | `clearPresence` / `clearUserPreferredPresence` |

Writes are queued per person, so only one runs at a time. The last answer is kept in memory for
the settings pane, which helps when diagnosing problems.

## Calendar panel

`GET /api/teams/calendar` reads `/me/calendarView` for one day in the person's name. The result is
not stored.

## Teams meetings

The office never joins a call and carries no media. It **creates Teams meetings and hands out the
links.**

```mermaid
sequenceDiagram
  participant P as Page (Ada)
  participant S as Hallway
  participant G as Graph
  P->>S: POST /api/teams/meeting/prepare (standing with Ben)
  S->>S: key = room:<areaId> or group:<id>
  alt no meeting for that key yet
    S->>G: POST /me/onlineMeetings (as Ada)
    G-->>S: joinWebUrl
  end
  S-->>P: link (kept ready, nobody told yet)
  P->>S: POST /api/teams/meeting (Ada clicks "Join")
  S-->>P: same link
  S-->>Ben: event meeting {from: Ada, scope, id}
```

- **Key:** where a member stands decides the meeting. `roomAt()` returns the walled zone, or the
  nearest parent area marked `teams`. Its meeting is `room:<areaId>`. On the open floor, the
  conversation's group gives `group:<id>`.
- **Creator:** the first connected member who asks creates the meeting **in their own name**.
  Everyone after gets the same link, including guests and people without Teams connected.
- **Settings:** the subject is `"<room name> (Hallway)"`, or `"Hallway conversation"` for a group.
  The meeting is created without an attendance report and without automatic recording, and only
  people of the organisation bypass the lobby.
- **Prepare:** `POST /api/teams/meeting/prepare` creates or finds the meeting while people stand
  together, so the link is ready when someone clicks (a browser opens a new tab only during the
  click itself). Nothing is announced until someone actually opens it.
- **Lifetimes:**
  - A room keeps its link for `ROOM_LINK_HOURS` (24 h), then gets a new meeting.
  - A group meeting survives its group by `GROUP_GRACE_MS` (5 min), in case the people come
    together again.
  - Dropped meetings are deleted at Microsoft.
  - Owners can reset a room's link (`POST /api/teams/zone/reset`).
- **Locked rooms:** a locked conversation in a room keeps others out of the room's meeting too
  (`lockedOut`).
- **Booked rooms:** while a booking with its own Teams meeting runs in a room, that meeting goes to
  the organiser and invitees only. Everyone else in the room still gets the room's own meeting.
- **Rejoin:** `POST /api/teams/meeting/rejoin` gives back the meeting a person was handed earlier.

### Live meeting membership (optional)

With `TEAMS_MEETING_EVENTS=1` (it needs an https `PUBLIC_URL` that Microsoft can reach),
`meeting-events.ts` subscribes to Graph change notifications on
`communications/onlineMeetings(joinWebUrl='...')/meetingCallEvents` for every meeting the office
made or prepared:

- **Endpoints:** notifications arrive at `POST /api/graph/notifications`, and lifecycle notices at
  `POST /api/graph/lifecycle`. The server echoes `validationToken` on the validation request and
  answers 202, or 503 if it cannot take the notification, within `answerMs` (2 s). Unknown or
  malformed requests get the same 202, so the answer reveals nothing.
- **Encryption:** Graph encrypts the resource data for a certificate of the receiver. The server
  creates a self-signed certificate on first use and stores the private key encrypted (AES-256-GCM,
  keyed from the client secret) in the `settings` table. `GRAPH_CERT` and `GRAPH_KEY` can supply
  your own instead.
- **Bookkeeping:**
  - Subscriptions are kept in the table `graph_subscriptions`, with the join URL and client state
    stored as hashes only.
  - They are checked every 5 min.
  - After a refusal they are retried after 15 min.
  - The first subscriptions after a start wait 20 s, so Graph's validation call reaches the new
    process and not the old one.
- **Effect:**
  - Members get `inMeeting` for the meetings they are in.
  - People in a room's meeting who are not in the office show as `visitor` records next to the room.
  - In-memory state is rebuilt from new events after a restart.
- **API version:** `GRAPH_SUBSCRIPTIONS_BASE` lets you choose `v1.0` or `beta` for subscriptions,
  because Microsoft's documentation is inconsistent about which version supports this resource.
  **Not verified** which one works for a given tenant.

`calendar-meetings.ts` extends this to meetings in members' calendars:

- It reads calendars from 2 h ago to 1 day ahead and finds Teams join links.
- It subscribes `LEAD_MS` (10 min) before each meeting starts.
- Meetings get the reference `cal:<hash of the join URL>`. Private meetings are hidden from viewers
  who are not invited ([02](02-runtime.md#per-viewer-filtering)).
- Nothing from the calendar is stored in the database.

### Call guess

`call-pairs.ts` (switch `callGuess`): when two connected members switch to `InACall` within one
poll interval plus `PAIR_WINDOW_MS` (15 s), the office shows them as probably in a call together.
This guess is **based only on timing**. The office does not know who calls whom.

### Meeting walks

`meeting-walks.ts` and `home-walks.ts` (switch `meetingWalk`):

- When a scheduled meeting of a member starts, the server walks their figure to a free room.
- When they hang up, it walks the figure back to their desk.
- A walk is not repeated within `RETURN_GUARD_MS` (1 min).
- Private meetings never cause a walk.

## Room booking

- **Linking rooms:** a meeting room in the plan is linked to a room mailbox, either in an optional
  file (`ROOMS_PATH`, see `maps/rooms.example.json`) or in the admin UI (`/api/admin/rooms`).
  The admin setting wins over the file. A room can have up to 10 aliases (other addresses for the
  same room), and a `real` flag.
- **Reading:**
  - Bookings are read from connected members' calendars, for the next `BOOKING_DAYS` (7) days.
  - This repeats every `TEAMS_BOOKINGS_POLL_MS` (default 5 min, minimum 30 s).
  - A room record carries at most 10 bookings.
- **Availability:** `getSchedule` checks whether a room is free.
- **Booking:**
  - `POST /api/rooms/:areaId/bookings` creates an Outlook event in the **organiser's** calendar,
    with the room mailbox as a resource attendee.
  - The event carries a hidden extended property that marks it as made by the office. Only such
    events can be cancelled from the office (`DELETE`).
  - Limits: at most 24 h long, at most 180 days ahead, at most 30 attendees.
- **The room's answer:**
  - The event is read again after 20 s and 90 s.
  - If the room declined, the organiser gets a `booking_declined` notice.
  - If a booking was reported as failed but Microsoft created it after all, the office takes it up
    and tells the organiser with `booking_adopted`.
- **Restart:** the `office_bookings` table keeps only what is needed to find office-made bookings
  again after a restart.

## Notifications

`notify.ts` sends Teams activity-feed notifications for three things: a **knock**, a **wave**, and
a **guest waiting** at the door.

- They go only to people who are not looking at the office right now (no visible page).
- They are sent as the application to `/users/{id}/teamwork/sendActivityNotification`. The
  notification opens the office tab (`entityId` `office`) of the Teams app.
- **Limits:**
  - 20 per recipient per hour, and 30 per sender per hour.
  - Repeated nudges between the same two people within 2 min count once.
  - A recipient who cannot be reached is skipped for 24 h.
- A guest's name is never sent. The notification says "A guest".
- The activity types and their texts are defined in the Teams app manifest
  (`apps/teams-app/src/manifest.ts`, `ACTIVITIES`).
- Requires `TEAMS_APP=1`, `TEAMS_NOTIFICATIONS=1` and admin consent for `TeamsActivity.Send`.

**Not verified end to end against Microsoft.** The tests run against a stand-in.

## Directory sync

`directory.ts` reads the tenant's users with `User.Read.All`:

- **When:** every `DIRECTORY_SYNC_HOURS` (6 h), 30 s after start, or when an owner asks. An owner
  can also do a dry run (`/api/admin/directory/try`).
- **Who counts:** only enabled, licensed, non-guest accounts.
- **What it does:**
  - creates users and memberships, and lets them claim seeded desks;
  - marks people no longer listed;
  - respects an owner-maintained "left out" list (`directory_left_out`).
- **Safety:**
  - It never removes more than half of the known people in one run, and does nothing on an empty
    result.
  - It backs up the database before the first run. Such copies are pruned after 30 days.
- The audit log records counts only, never names.

## Teams app package

`pnpm teams:package` (`apps/teams-app/src/build.ts`) builds `dist/hallway-teams.zip`:

- the manifest, plus English and German texts and two icons;
- built from `PUBLIC_URL` (must be https) and `ENTRA_CLIENT_ID`;
- optionally `TEAMS_APP_NAME`, `TEAMS_APP_COMPANY` and `TEAMS_APP_VERSION`.

`deploy/teams-app-entra.sh` configures the app registration with the az CLI:

- redirect URIs `/api/auth/callback` and `/api/teams/callback`;
- the application ID URI `api://<host>/<appId>`;
- the scope `access_as_user`, with the Teams client applications pre-authorized;
- v2 access tokens and the optional `acct` claim.

With `--notifications` it also adds `TeamsActivity.Send`. Admin consent still has to be granted by
hand.

## Office switches

`OFFICE_SWITCHES` (in `packages/shared/src/records.ts`) are on by default. Owners toggle them in
the admin UI (`/api/admin/settings`), and they are stored as `space.<name>` settings.

| Switch | Effect when off |
|--------|-----------------|
| `deskClaim` | Members cannot claim free desks themselves. Owners can still assign desks. |
| `teamsPresence` | No Teams status next to people, and the office sets no presence in Teams |
| `teamsCalendar` | No calendar panel and no room bookings |
| `teamsMeetings` | No Teams meetings for rooms and groups |
| `meetingDisplay` | Nobody is shown inside a meeting |
| `teamsNotifications` | No activity-feed notifications |
| `scheduledMeetings` | Membership of meetings from Outlook calendars is not shown. This also needs `meetingDisplay`. |
| `callGuess` | No "in a call" from presence, and no guessing of call pairs. This needs `teamsPresence`. |
| `meetingWalk` | No automatic walks to a room for a scheduled meeting, or back to the desk after hanging up |
| `ambience` | No daylight or weather ([07](07-ambience.md)) |
| `officePet` | No pet |
| `feierabendHint` | No evening hint on how to end the day ([08](08-presence-end-of-day.md#evening-threshold-hint-and-away-rule)) |
| `feierabendAway` | Nobody is taken out of the office for being away in Teams for an hour in the evening ([08](08-presence-end-of-day.md#evening-threshold-hint-and-away-rule)) |

A switch that is off also empties the state it feeds. For example, there are no `teamsNote`
values, no `booking` records and no `inMeeting`.

Next: [06 · Aya and the busy office](06-aya-busy-office.md)
