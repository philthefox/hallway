# 10 · Privacy and security

[Back to index](README.md)

Hallway shows where colleagues are, which is sensitive. The code follows a few rules throughout:
store as little as possible, keep presence history out of the database, show guests less than
members, and let owners turn integrations off for everyone.

This page collects the measures. Details live on the topic pages linked from each section.

## Data inventory

| Data | Where | How long |
|------|-------|----------|
| Name, e-mail, provider identity (tenant, object id) | `users` | Until the account is deleted (by the person, or by an owner) |
| Role, desk, outfit, status text, last position, last seen | `memberships` | Same |
| Session and invite tokens | `sessions`, `invites`, as SHA-256 hashes | Until they expire |
| Microsoft refresh token | `graph_tokens`, AES-256-GCM | Until disconnect, deletion, or client-secret rotation |
| Audit trail of owner and member actions | `audit` | `AUDIT_RETENTION_DAYS` (default 90), at most `AUDIT_MAX_ROWS` (200 000) rows, pruned hourly |
| Office-made room bookings (ids and times only) | `office_bookings` | Until the booking is over |
| Busy-office known items (title, stage, time) | `busy_known` | A record that is no longer in an open stage is forgotten 2 days after it was last seen |
| Teams presence, calendar contents, meeting membership | Memory only | While the process runs |
| Aya work location and note, the busy-office `people` feed, birthdays | Memory only | While the process runs |
| Positions in real time, conversations | Memory (positions persisted every 2 s for restart) | As above |

**Self-service:**

- `GET /api/me/export` returns a JSON file of the person's own data, including up to 5000 audit
  entries about them. Other people appear in it by name at most, never by id.
- `DELETE /api/me?confirm=delete` deletes the account.

## Presence is not history

- Sign-ins, sign-outs, meeting creation and exports are **presence-like** events. They go to the
  process log only, never into the `audit` table. Older rows of this kind are deleted at every
  start (`dropPresenceAudit`) and are filtered out of every audit page as a safety net.
- "Who is out today" (`runtime.off`) stores a day, a reason and whether it was after the evening
  threshold, no times, and is dropped the next day.
- There is no table of online sessions or of conversations.

## Guests see less

Guests:

- see only admitted, online members;
- see no desks, no status texts, no Teams or Aya information, no bookings, no meetings, no visitors
  and no busy office;
- get desk owners nulled in the layout.

Guests still waiting at the door also see no conversations and no pet. A guest's name is never sent
in a Teams notification. Contact addresses (`/api/members/:id/contact`) are given only to members
of the same Entra tenant, one at a time, and are rate-limited.

See [02](02-runtime.md#per-viewer-filtering).

## Secrets at rest

| Secret | Protection |
|--------|------------|
| Session and invite tokens | Only SHA-256 hashes are stored |
| Graph refresh tokens | AES-256-GCM, key `sha256("vo-graph-tokens:" + client secret)` |
| Graph notification certificate key | AES-256-GCM, key derived from the client secret, or supplied as `GRAPH_CERT`/`GRAPH_KEY` |
| Aya API keys | AES-256-GCM, key derived from `SESSION_SECRET`, or else the client secret, or else a random stored secret. AAD binds each key to its connection. |
| Meeting join URLs in `graph_subscriptions` | Stored as hashes |

Rotating the Entra client secret makes stored Graph tokens and the stored certificate unreadable.
The server drops them and starts over.

## HTTP hardening

Set in `apps/server/src/app.ts`:

- **Response headers:**
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: same-origin`
  - `Permissions-Policy: camera=(), microphone=(), display-capture=()`. The office uses none of them.
  - `Strict-Transport-Security` when `PUBLIC_URL` is https
  - `Cache-Control: no-store` on `/api/*`, except answers that carry an `ETag`, such as the layout
- **Framing:** with `TEAMS_APP=1`, `Content-Security-Policy: frame-ancestors 'self'` plus the Teams
  hosts (`teams.microsoft.com`, `*.teams.microsoft.com`, `teams.cloud.microsoft`; change them with
  `TEAMS_FRAME_HOSTS`). Without it, `X-Frame-Options: DENY`. Outlook and the Microsoft 365 app are
  deliberately not on the list.
- **CSRF guard** on every non-GET request ([04](04-auth-sessions.md#csrf-and-origin-checks)).
- **Legal pages** `/privacy` and `/terms` have their own strict CSP.
- **WebSocket:**
  - binary frames only, at most 4096 bytes;
  - `hello` must arrive within 5 s with a valid one-time token;
  - connection attempts are limited per IP, and failed or silent sockets count against the IP.
- **Client error reports** (`/api/client-error`): rate-limited, at most 8 KB, with links and
  control characters stripped before logging.
- **`/metrics`** exists only when `METRICS_TOKEN` is set. The bearer token is compared with
  SHA-256 and `timingSafeEqual`. The Caddy example blocks `/metrics` from outside entirely.
- **`/healthz` and `/readyz`** say whether the process is up or ready, and nothing about how it is
  configured.

## Logging

- pino with redaction of `cookie`, `authorization`, `set-cookie`, `token` and `session` fields.
- Query strings are stripped from logged URLs, so tokens in links never reach the log.
- Graph error details are logged with links removed (`withoutLinks`).
- The log is on by default in production (`LOG=0` turns it off) and off elsewhere unless `LOG=1`.

## Audit log

- `audit()` writes to the database and to the log. `logAudit()` writes to the log only.
- Detail keys matching `token`, `secret`, `cookie`, `session`, `password`, `url` or `link` are
  dropped, and links in values are removed.
- Entries without a person as actor (the office noting something itself) have their own budget:
  20 per hour, 100 per day and at most 1000 rows. They can never push out entries about what people
  did.
- While the database is busy, up to 500 entries wait in memory.
- Owners read the trail with `GET /api/admin/audit`.

## Rate limits

Per minute, from `DEFAULT_RATE_LIMITS` in `config.ts`. They are in memory, one counter per key per
minute (`limits.ts`).

| Key | Limit | Counted per |
|-----|-------|-------------|
| `signIn` | 120 | Address, failures only |
| `guest` (accept invitation) | 10 | Address |
| `invite` (create) | 20 | Member |
| `avatars` | 20 | Member |
| `directory` | 10 | Member |
| `teamsConnect` | 10 | Member |
| `meeting` | 10 | Member |
| `contact` | 60 | Member |
| `teamsTrade` | 30 | Person |
| `socketUser` | 30 | Member |
| `socketIp` | 600 | Address, sockets without a valid token |
| `socketRawIp` | 6000 | Address, every attempt |
| `graphHook` | 1200 | Address |
| `booking` | 20 | Member |
| `availability` | 30 | Member |
| `clientError` | 20 | Address |
| `rename` | 5 | Member |

- `RATE_LIMIT_FACTOR` scales them all, and 0 disables them. It is a test setting, and production
  refuses to start with it unless `ALLOW_TEST_ENDPOINTS=1`.
- In-socket actions have their own token buckets ([02](02-runtime.md#rate-limiting-of-actions)).
- **Client address:** only the last `TRUST_PROXY` entries of `X-Forwarded-For` are trusted
  (`clientIp` in `limits.ts`). If it is set wrong, every client shares one address, or clients can
  pick their own ([11](11-deployment.md#reverse-proxies-and-trust_proxy)).

## Legal pages

`/privacy` and `/terms` (German and English, chosen by `Accept-Language`) are generated from the
actual code constants: session lifetimes, retention, which integrations are active (Aya and the
weather service appear only when in use), and so on. The operator's details come from
`OPERATOR_NAME`, `OPERATOR_CONTACT`, `OPERATOR_RETENTION` and `OPERATOR_TERMS`.

The pages carry a visible **draft** notice until `LEGAL_TEXT_REVIEWED=1`. The generated text is a
starting point and **not legal advice**. Operators must review it for their jurisdiction.

## External calls

The server talks only to Microsoft (Entra, Graph), Aya (if enabled), and MET Norway (if weather is
on). It sends:

- **Microsoft:** what the integrations described in [05](05-microsoft.md) need.
- **Aya:** read queries only ([06](06-aya-busy-office.md)).
- **MET Norway:** rounded coordinates and a User-Agent ([07](07-ambience.md)).

The client loads no third-party resources.

## Production start-up checks

The server refuses to start in production with unsafe settings (no `SESSION_SECRET`, a non-https
`PUBLIC_URL`, test endpoints, and others). See [11](11-deployment.md#start-up-checks).

## Reporting vulnerabilities

See `CONTRIBUTING.md` at the repository root. At the time of writing that file was not yet in the
tree, so whether it describes a private reporting channel is not verified.

Next: [11 · Deployment](11-deployment.md)
