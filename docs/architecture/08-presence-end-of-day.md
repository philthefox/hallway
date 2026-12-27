# 08 · Presence and end of day

[Back to index](README.md)

This page covers how the office decides who is "in", what happens when a page closes, and how a
working day ends. The code comments call ending your day ***Feierabend***, the German word for
the end of the working day. The English interface says "Done for the day". The action is
`presence.feierabend`.

Main files:

- Server: `apps/server/src/runtime.ts` (`holdOf`, `takeOut`, `undoFeierabend`, `arrives`,
  `comeIn`, `sweepDay`, `restorePresent`).
- Shared: `packages/shared/src/feierabend.ts` (the office clock, the evening threshold, the entrance
  door, the time constants) and `packages/shared/src/presence.ts`.
- Page: `apps/client/src/input/feierabend.ts` (leave, undo, come back),
  `apps/client/src/model/feierabend.ts` (the evening hint, the door check, the undo key),
  `apps/client/src/ui/feierabend/Feierabend.tsx` (the out card, the door bubble, the evening hint,
  the morning greeting), `apps/client/src/ui/settings/Feierabend.tsx` (the owners' settings).
- Tests: `apps/server/src/feierabend.test.ts`, `apps/server/src/presence-hold.test.ts`,
  `apps/client/src/model/feierabend.test.ts`.

## Principle: a closed page is not a status

Teams hides and unloads the office tab whenever someone looks at a chat. A browser tab gets closed
while its owner keeps working. So **closing, hiding or suspending the page does not change what
others see**. The member stays in the office with their figure, status and conversation. Who
actually left is decided by explicit signals.

## Statuses a member can have

| Field / state | Set by | Effect |
|---------------|--------|--------|
| `busy` | `presence.setBusy`, or a busy Teams note (call, meeting, presenting, DND) | Keeps others out of the member's conversation |
| `brb` (be right back) | `presence.setBrb` | Keeps them apart too. Ends with their next step. |
| `status` `focus` ("Bin konzentriert") | `presence.setFocus`, the bar, the Ich menu or the key C | Between available and do not disturb. Whoever walks up asks first and talks once let in; the office's own sounds and Teams notifications stay quiet. Ends by hand or after the 30, 60 or 90 minutes chosen; walking does not end it. A timed focus survives a restart. |
| `status` `active`/`away` | `presence.report`, sent only by the desktop wrapper when the machine has been idle more than `IDLE_MINUTES` (5) and the user allowed reading idle time | Informational. Never ends a busy or be-right-back choice. |
| `statusText` | `presence.setText` | Free text, at most 80 characters, hidden from guests |
| Teams note | Polled Teams presence ([05](05-microsoft.md#presence-teams-to-office)) | Shown next to the name |
| `off` | The server, when a member is out ([below](#what-others-see)) | `feierabend` or `null` |

A page in a browser or in Teams only knows whether it is touched itself. Someone typing in a chat
in another tab is not away, so the web page never reports idle.

## Holding a member without a page

When the last connection of a member closes, `holdOf` decides what happens:

```mermaid
flowchart TD
  C[last connection closed] --> G{guest, signed out,<br/>or development login?}
  G -- yes --> O1[go offline after<br/>OFFLINE_GRACE_MS = 10 s]
  G -- no --> P{first Teams presence<br/>poll still pending<br/>after a start?}
  P -- yes --> H[hold: nobody is let go<br/>during a deploy]
  P -- no --> T{Teams availability<br/>= Offline?}
  T -- yes --> O2[after 10 s:<br/>takeOut reason 'teams']
  T -- no --> H2[hold: stays in the office<br/>as they were]
```

- Holding means the member stays online on the map with no page connected.
- After a start, the runtime waits at most `PRESENCE_WAIT_MS` (3 min) for the first Teams presence
  answer before the normal rules apply. A deploy therefore announces no departures.
- Without the Teams integration there is no availability, so a non-guest member is held until they
  end their day, the night reset, or the safety cap.

## Ending the day by hand

Guests cannot end their day this way (the server refuses `presence.feierabend` for them, and the
page offers it only to members and owners). A member can end their day in four ways:

| Way | Where in the code |
|-----|-------------------|
| The **Ich** menu in the dock: "Done for the day (F)". If the member is in a conversation or a Teams meeting, the entry notes "You leave the conversation." or "The Teams meeting goes on in Teams." | `apps/client/src/ui/dock/IchMenu.tsx` |
| The key **F**. When already out, F is "I'm back". | `apps/client/src/input/controls.ts`, `toggleFeierabend` |
| The command palette: "Done for the day" | `apps/client/src/ui/pane/Palette.tsx` |
| The **entrance door**: pressing **E** on or next to the door tile, or clicking the door, opens a bubble "Done for the day?" with "Leave" and "Not yet". The door asks, it never decides. Walking away closes the bubble. | `standsAtDoor`, `atDoor`, `DoorBubble`, `stage.onDoor` |

The entrance door is found by `entranceDoor(areas)`: the area with role `entrance` (or else the
spawn area), at its first doorway on the south side, else its first doorway, else its middle. A
floor plan without an entrance or spawn area has no door.

### Walking out

```mermaid
sequenceDiagram
  participant P as Page
  participant S as SpaceRuntime
  participant O as Other pages
  P->>S: presence.feierabend { still }
  S->>S: setOff(id, 'hand'), remember position for undo
  S-->>P: event out { reason: 'hand' } (page becomes a viewer)
  S->>O: figure walks to the entrance door
  Note over S: at most WALK_OUT_MS = 6 s
  S->>O: member offline at the door, off = 'feierabend'
```

1. The reason is stored at once, so the member is already "out" while the figure walks.
2. Following stops, and anyone following them stops too. Busy and be-right-back are reset to active
   for the walk.
3. The figure walks to the entrance door. The walk is capped at `WALK_OUT_MS` (6 s). If it takes
   longer, the figure is put at the door. Then the member goes offline. Walking away from the
   group ends their part in the conversation.
4. With **`still`** (the page asked for reduced motion), or with no reachable door, there is no
   walk: the member goes offline at once.

The page shows a toast, "Have a good evening. You're now shown as not in." (on a Friday at the
office: "Have a good weekend."), with an **Undo** button, and a screen-reader announcement.

### Undo

For `FEIERABEND_UNDO_MS` (10 s) the member can take it back: the Undo button on the toast, or
**Ctrl/⌘+Z** (not while typing). The page sends `presence.undo`. `undoFeierabend` accepts it only
from the same connection, within the 10 s, and only after an exit by hand. It puts the member back
on the tile they left (or the nearest free tile, if someone stands there now), with the same
direction, seated if they were, and with their status of before. Busy is kept. Be-right-back is not
restored. After 10 s the server answers `failed`.

## Ways out

`takeOut(id, reason)` removes a member from the office for everyone at once:

| Reason | Trigger |
|--------|---------|
| `hand` | The member chose "Done for the day" (`presence.feierabend`) |
| `teams` | Teams reports them `Offline` while no page of theirs is open (after the 10 s grace) |
| `away` | The **evening away rule**: after the evening threshold, Teams has said away for `EVENING_AWAY_MS` (1 h) and no page is in front of them ([below](#evening-threshold-hint-and-away-rule)) |
| `night` | The **night reset**: the office day changes at `NIGHT_RESET_HOUR` (04:00) in the office time zone, and everyone still in leaves |
| `cap` | The **safety cap**: no signal for `SIGNAL_CAP_MS` (12 h) |

A *signal* is a visible page that is open, any input, or a Teams availability other than `Away`,
`Offline`, `PresenceUnknown`, `AvailableIdle` or `BusyIdle`. Guests and guests waiting at the door
are never taken out this way. They simply go offline after the grace period.

An exit by hand replaces any earlier reason of the same day. An automatic exit does not overwrite
an exit by hand.

What happens on `takeOut`:

1. The reason is stored for **today only** in the setting `runtime.off` as `{day, reason, late}`.
   `late` says whether it happened at or after the evening threshold. There are no times and no
   history. Yesterday's entries are dropped by the next sweep.
2. Any open page becomes a **viewer**. It keeps showing the office but the member is not in it,
   and it receives an `out` event with the reason so the page can explain how to come back.
3. The member goes offline (after the walk, for an exit by hand). Whatever the office had written
   to Teams presence is cleared, because nobody who is out has a "want"
   ([05](05-microsoft.md#presence-office-to-teams)). Nothing else is written to Teams.

## What others see

`labelOf` decides the member's `off` field, which every page receives:

| Reason | Before the evening threshold | At or after it |
|--------|------------------------------|----------------|
| `hand` | `feierabend` | `feierabend` |
| `teams`, `away` | `null` | `feierabend` |
| `night`, `cap` | `null` | `null` |

`null` looks like anyone who is not in. No time and no reason is shown to others. With
`off = 'feierabend'`:

- the People pane lists them in a collapsible section "Done for the day", and the presence mark and
  the profile card say "Done for the day";
- their own desk, while its light is quiet, gets a sticky note. Hovering it shows "Ada: done for
  the day, see you tomorrow" ("see you Monday" on a Friday at the office).

## Protection while out

While a member is out and offline (`isOff`):

- knocks, waves and guest-at-the-door alerts are not passed on to them as Teams notifications
  (`nudge` filters them out);
- the office writes nothing to their Teams presence.

## What the member sees while out

The page dims the map and shows a card (`OutCard`), not a dialog: "Have a good evening, Ada." and
a sentence by reason, for example "To everyone else you're out of the office now. You can leave
Hallway open." for `hand`, or "Teams shows you as offline, so you're out of the office." for
`teams`. It has two buttons: **I'm back** and **Look around**. Look around (or Escape) replaces
the card with a slim bar "Done for the day · I'm back" and lets them look at the map. After an exit
by hand, arrow keys or E only make the I'm back button nudge.

## Coming back

`arrives(id, visible)` decides whether a page brings someone back by itself:

- After an **exit by hand** (`hand`) on the same office day, only an explicit `presence.back`
  ("I'm back", or F) brings them in. Opening the page is not enough. Every other action from the
  viewer page except `presence.undo` is refused with `denied`.
- After `night`, `teams`, `away` or `cap`, a page that **becomes visible** brings them back, and so
  does any action from the page.
- On the next office day, the old entry is gone and everyone arrives normally.
- "I'm back" during the walk out ends the walk where the figure is.

Where they appear is decided by the arrival rules in [02](02-runtime.md#arrival-and-restore). For
example, after more than 10 minutes away a member with a desk appears at their desk. On the
**first arrival of an office day**, a member with a desk appears at the entrance door and walks to
their desk (capped at `WALK_OUT_MS`), unless the page asked for reduced motion. Once a day before
noon (office time) the page greets them with "Good morning, Ada." for four seconds. It does not do
this on the very first visit on a device.

## Evening threshold, hint and away rule

The **evening threshold** is an office time, default `FEIERABEND_FROM_DEFAULT` (`18:00`). Owners set
it in the settings ("Done for the day" section, `GET`/`POST /api/admin/feierabend` with
`{ from: "HH:MM" }`). It is stored in the setting `feierabend.from` and sent to pages as
`space.feierabendFrom`. A change is written to the audit log. `afterThreshold` is true from the
threshold until `NIGHT_RESET_HOUR` (04:00). The office time zone is the time zone of the ambience
settings, default `Europe/Berlin` ([07](07-ambience.md)).

The threshold drives three things:

| What | Rule | Office switch |
|------|------|---------------|
| Label | An automatic exit (`teams`, `away`) at or after the threshold is shown as "Done for the day" (table above) | none |
| **Evening hint** | Once per office day, at least `HINT_AFTER_MS` (1 h) after the threshold and before the night reset, a small hint appears over the Ich button: "Done for the day? Press F to leave the office." with "Leave the office" and "Not yet". Only when the member is in, the page is visible, they are in no conversation, meeting or call, and they are not typing. No sound, no focus taken. The day it was shown is kept in local storage, so it is per device. Not for guests, not in the demo. The page checks every 30 s (`hintDue`). | `feierabendHint` |
| **Away rule** | After the threshold, a member whose Teams availability has been `Away`, `AvailableIdle` or `BusyIdle` for `EVENING_AWAY_MS` (1 h), and who has no visible page open, is taken out with reason `away`. It needs Teams presence: with the `teamsPresence` switch off there is no availability to read. | `feierabendAway` |

Both switches are in `OFFICE_SWITCHES` and are on by default ([05](05-microsoft.md#office-switches)).

**Hallway never sets anyone Offline in Teams.** The away rule only reads Teams presence. The only
presence the office ever writes is in a call, do not disturb, be right back or busy (for focusing)
([05](05-microsoft.md#presence-office-to-teams)), and that is cleared when the member leaves.

## The night reset

`sweepDay` runs every second as part of the sweep. When the office day (`officeDay`, which changes
at `NIGHT_RESET_HOUR`, 04:00 office time) is different from the one it saw last:

1. everyone still in the office, except guests, is taken out with reason `night` (shown as not in,
   not as "Done for the day");
2. entries in `runtime.off` from earlier days are dropped, so people who ended their day by hand
   come in normally the next morning.

A page that is open over night brings its member back as soon as it is visible again, or with the
next input ("A new day has begun. Your next input brings you back into the office.").

## Meetings of people who left

`inMeeting` is kept for `ABSENT_MEETING_MS` (15 min) after a member goes offline. They may only have
closed the page while staying in the call.

## Restore after a restart

Two settings let a deploy pass unnoticed:

- `runtime.present`: who was in the office. `restorePresent` brings back everyone present within
  the last 30 minutes (`RESTORE_PRESENT_MS`), with busy and be-right-back states.
- `runtime.off`: who is out today and why, so that a restart does not bring anybody back in. The
  undo window is held in memory only and does not survive a restart.

## Constants

| Constant | Value | File |
|----------|-------|------|
| `FEIERABEND_FROM_DEFAULT` | `'18:00'` | `packages/shared/src/feierabend.ts` |
| `NIGHT_RESET_HOUR` | `4` | `packages/shared/src/feierabend.ts` |
| `WALK_OUT_MS` | 6 s | `packages/shared/src/feierabend.ts` |
| `FEIERABEND_UNDO_MS` | 10 s | `packages/shared/src/feierabend.ts` |
| `EVENING_AWAY_MS` | 1 h | `packages/shared/src/feierabend.ts` |
| `HINT_AFTER_MS` | 1 h | `packages/shared/src/feierabend.ts` |
| `SIGNAL_CAP_MS` | 12 h | `apps/server/src/runtime.ts` |
| `PRESENCE_WAIT_MS` | 3 min | `apps/server/src/runtime.ts` |
| `RESTORE_PRESENT_MS` | 30 min | `apps/server/src/runtime.ts` |
| `ABSENT_MEETING_MS` | 15 min | `apps/server/src/runtime.ts` |

Next: [09 · Data model](09-data-model.md)
