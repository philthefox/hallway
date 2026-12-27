# 09 · Data model

[Back to index](README.md)

Persistent state lives in one **SQLite** file, opened with Node's built-in `node:sqlite`
(`DatabaseSync`) in `apps/server/src/db.ts`. The default path is `data/office.sqlite`, and
`DB_PATH` changes it (the Docker image uses `/data/office.sqlite`).

Most live state, such as who stands where right now, who is in which conversation, Teams notes, Aya
statuses and busy-office items, is held **in memory** in the runtime ([02](02-runtime.md)). Only
what must survive a restart is written to disk.

## Connection settings

- `PRAGMA journal_mode = WAL`
- `PRAGMA busy_timeout = 1500`. If another process holds the database (a backup, or someone using
  the sqlite3 shell), a statement waits up to 1.5 s before failing.

## Tables

```mermaid
erDiagram
  users ||--o| memberships : "has"
  users ||--o{ sessions : "has"
  users ||--o| graph_tokens : "has"
  memberships ||--o{ invites : "created_by"
  memberships ||--o{ audit : "actor_id"
  users ||--o{ office_bookings : "organiser"

  users {
    text id PK
    text provider "entra | dev | guest | seed | demo | demo-bot"
    text tenant_id
    text subject
    text email
    text name
    int created_at
    int notify
    int tour_seen
    text lang
    text mail
    text display_name
    int signed_in_at
    int directory
    int from_seed
    text teams_choice "unset | on | off"
  }
  memberships {
    text id PK
    text user_id UK
    text role "guest | member | owner"
    int desk_area_id UK
    text outfit_json
    int outfit_custom
    text status_text
    int last_x
    int last_y
    int last_dir
    int last_seen_at
    int admitted
  }
  sessions {
    text token_hash PK "sha256"
    text user_id
    int expires_at
    text kind "web | embedded | bearer"
  }
  invites {
    text token_hash PK "sha256"
    text role
    int expires_at
    int max_uses
    int uses
    text created_by
    int created_at
  }
  graph_tokens {
    text user_id PK
    text refresh "AES-256-GCM"
    int updated_at
  }
  audit {
    int id PK
    text actor_id
    text action
    text target
    text detail
    int at
  }
  office_bookings {
    text id PK
    text key
    int area_id
    text user_id
    text graph_id
    text room
    int start_at
    int end_at
  }
```

| Table | Purpose |
|-------|---------|
| `users` | One row per identity. `(provider, tenant_id, subject)` is unique. `provider` is `entra`, `dev`, `guest`, or `seed` (a placeholder created from a desk owner in the floor plan, waiting for its person to sign in). In demo mode also `demo` (a visitor) and `demo-bot` (a simulated colleague) ([14](14-demo-mode.md)). |
| `memberships` | The person's place in the office: role, desk (`desk_area_id`, unique, so one person per desk), outfit, status text, last position and facing, last seen, and `admitted` (0 for a guest still waiting) |
| `sessions` | Session token hashes, with expiry and kind ([04](04-auth-sessions.md#sessions)) |
| `invites` | Guest invitations, stored as token hashes. The API refers to them by `rowid`. |
| `graph_tokens` | Encrypted Microsoft refresh tokens ([05](05-microsoft.md#token-storage)) |
| `settings` | A key/value store for everything else (below) |
| `audit` | The owner-visible audit trail ([10](10-privacy-security.md#audit-log)) |
| `blocks` | Blocked identities: provider, tenant, subject, plus the name and e-mail at the time, and who blocked them and when |
| `office_bookings` | Only what is needed to find office-made room bookings again after a restart. Nothing about what they are for. |
| `busy_known` | Busy office: per connection, feed and record, the last known state and item, so each thing is news once ([06](06-aya-busy-office.md#change-detection)). No amounts, addresses or people. |
| `directory_left_out` | People an owner removed, or who removed themselves, so directory sync does not bring them back |
| `pending_avatars` | Imported outfits waiting for their person to sign in |
| `graph_subscriptions` | Created by `meeting-events.ts`: subscription id, meeting reference, hashes of the join URL and client state, expiry |

## Settings keys

`settings` is a flat key/value table. These are the key families in use:

| Key / prefix | Owner | Content |
|--------------|-------|---------|
| `space.<switch>` | runtime | Office switches, `1` or `0` ([05](05-microsoft.md#office-switches)) |
| `runtime.present` | runtime | Who was in the office, for restore after a deploy |
| `runtime.off` | runtime | Who is out today, why, and whether it was after the evening threshold ([08](08-presence-end-of-day.md)) |
| `feierabend.from` | runtime | The evening threshold, `HH:MM` office time ([08](08-presence-end-of-day.md#evening-threshold-hint-and-away-rule)) |
| `demo.database` | demo | `1` marks a database the demo made, the only kind it deletes ([14](14-demo-mode.md)) |
| `layout.areas` | layout-migration | The areas of the plan last seen, for migrating positions and desks |
| `room.link.<areaId>` | rooms | Room-to-mailbox link set in the admin UI |
| `teams.meeting.room.<areaId>` | teams | The room's current Teams meeting (link, Graph id, creation time) |
| `graph.events.certificate`, `graph.events.ok` | meeting-events | The notification certificate (private key encrypted), and whether subscriptions work |
| `directory.*` | directory | First listing and backup bookkeeping |
| `ambience.*`, `pet.*` | ambience | Place, time zone and pet settings ([07](07-ambience.md)) |
| `aya.enabled`, `aya.connections`, `aya.key.<id>`, `aya.seal` | aya | Aya on/off, connections, sealed API keys, and the fallback sealing secret |
| `busy.switch.<feature>`, `busy.feeds.<conn>`, `busy.cursor.<conn>.<feed>`, `busy.ticker`, `busy.birthday.hidden`, `busy.told.*`, `busy.joined`, `busy.streak`, `busy.welcomed` | busy | Busy-office switches, mappings, cursors and ticker. `busy.birthday.hidden` holds member ids only, no dates. |

## Migrations

There is no migration framework. `Db`'s constructor:

1. runs `CREATE TABLE IF NOT EXISTS` for every table;
2. checks columns with `PRAGMA table_info` and adds missing ones with `ALTER TABLE ... ADD COLUMN`,
   each with a default that means "what was true before";
3. backfills where needed. For example, `signed_in_at` is set from `created_at` for non-seed users,
   `outfit_custom` is set for outfits that differ from the generated one, and `teams_choice` is
   derived from the last connect/disconnect in the audit log, inside a transaction.

Migrations are additive only. A database from an older version opens in a newer one.

## Degraded mode

`isDbError` recognises SQLite failures that can pass or need an operator: busy, locked, read-only,
I/O error, disk full, cannot open. When one happens:

- an action fails with `failed`, and the member gets a `not_saved` notice;
- HTTP routes answer 503 with a code rather than crashing;
- `/readyz` reports not ready (it does a real write in a rolled-back transaction, cached for 1 s);
- audit entries are queued in memory (up to 500) until the database accepts writes again.

The office keeps running from memory meanwhile.

## Backups

`apps/server/src/backup.ts`:

1. `VACUUM INTO` writes a consistent copy while the office runs, under a temporary name
   (`*.sqlite.tmp`).
2. The copy is opened and checked with `PRAGMA integrity_check`.
3. Only then is it renamed to `office-<date>-<time>.sqlite`.

Failed copies are removed. The newest `BACKUP_KEEP` (7) copies are kept, and free space is checked
first. A good copy is never deleted before the new one is in place.

- **Daily:** when `BACKUP_DIR` is set, `DailyBackup` checks hourly and makes a copy if the last one
  is a day old.
- **By hand:** `pnpm backup` (`backup-cli.ts`) does the same from a shell next to the database.
- **Before risky changes:** the floor-plan migration ([03](03-rendering.md#changing-the-plan-safely))
  and the first directory sync ([05](05-microsoft.md#directory-sync)) each take a copy first.

A backup contains everything in the database, including accounts, encrypted Teams connections and
the audit log. Keep backups somewhere only the operator can reach. A copy on the same volume helps
against mistakes, not against losing the volume.

## What is deliberately not stored

- Who was online when. Presence-like audit events are written only to the process log, and old ones
  are deleted from the table at start.
- Calendar contents, meeting subjects, call membership. These are in memory only.
- Aya work locations, notes, the busy-office `people` feed, and birthdays.
- Socket tokens and rate-limit counters.
- Plain session or invitation tokens. Only hashes are stored.

See [10](10-privacy-security.md) for the full picture.

Next: [10 · Privacy and security](10-privacy-security.md)
