# 04 · Authentication and sessions

[Back to index](README.md)

Main files: `apps/server/src/auth.ts`, `apps/server/src/app.ts` (the `/api/auth/*` routes,
cookies and the CSRF guard), `apps/server/src/db.ts` (sessions, invites, blocks),
`apps/client/src/net/session.ts` and `net/teamsHost.ts`.

## Ways in

| Way | Who | Route(s) | Result |
|-----|-----|----------|--------|
| Entra ID web sign-in | Members of the configured tenant | `GET /api/auth/start`, then `GET /api/auth/callback` | `vo_session` cookie (7 days) |
| Teams single sign-on | Members, inside the Teams tab | `POST /api/auth/teams` | `vo_session_teams` cookie (24 h) and a bearer key (1 h) |
| Desktop app | Members, in the Electron wrapper | `GET /api/auth/start?desktop=1`, then a custom-scheme redirect, then `POST /api/auth/desktop-exchange` | `vo_session` cookie inside the wrapper |
| Invitation | Guests | `POST /api/invites/accept` | `vo_session` cookie. The guest waits at the door until admitted. |
| Development login | Anyone, outside production only | `POST /api/auth/dev` | `vo_session` cookie |

## Entra ID web sign-in

`EntraSignIn` in `auth.ts` uses `openid-client` for an OpenID Connect **authorization code flow
with PKCE**. The scope is `openid profile email`.

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as Hallway
  participant E as Entra ID
  B->>S: GET /api/auth/start
  S-->>B: 302 to Entra + signed cookie vo_signin {state, nonce, verifier} (10 min)
  B->>E: authorize (code + PKCE)
  E-->>B: 302 /api/auth/callback?code=...
  B->>S: GET /api/auth/callback
  S->>E: token request (code + verifier)
  E-->>S: ID token
  S->>S: identityOf(claims): tenant, acct, oid, email
  S->>S: provision(): find or create user + membership
  S-->>B: Set-Cookie vo_session, 302 /
```

- `GET /api/auth/start?silent=1` sends `prompt=none` for a renewal without any screen. If Entra
  answers `login_required` or `interaction_required`, the user lands on the normal sign-in page.
- `identityOf` accepts a token only if:
  - `tid` equals the configured tenant (`ENTRA_TENANT_ID`);
  - `acct` is present and is not `1` (1 means an external guest account of the tenant). A missing
    `acct` usually means the app registration lacks the optional claim. It is refused with the code
    `teams_not_set_up`, unless `TEAMS_REQUIRE_ACCT=0`;
  - `oid` is present.
- The e-mail address is taken from `preferred_username`, then `upn`, `unique_name` or `email`.
- When `TEAMS_CONSENT=organisation`, a successful web sign-in goes straight on to a silent Teams
  connect ([05](05-microsoft.md#consent-modes)). If the tenant has not actually consented, that
  step fails and the person is still signed in.

## Teams single sign-on

Inside the Teams tab nobody sees a sign-in screen:

1. The page asks the Teams JS SDK for a token (`authentication.getAuthToken`).
2. It posts the token to `POST /api/auth/teams`.
3. `verifyTeamsToken` checks it with `jose`:
   - the issuer is the tenant's v2 issuer or `https://sts.windows.net/<tid>/`;
   - the audience is `api://<host>/<clientId>` or the client id;
   - the algorithm is RS256, and `exp` is required;
   - `scp` contains `access_as_user`;
   - `azp`/`appid` is one of the known Teams client applications. The list comes from
     `teams-clients.json`, and `TEAMS_CLIENT_IDS` replaces it;
   - the same tenant, `acct` and `oid` rules apply as for web sign-in.
4. If Microsoft's signing keys cannot be fetched, the server answers **503** with `Retry-After`
   and counts no failed sign-in. The page keeps its current session and asks again later.
5. The answer sets the embedded cookie and also returns a **bearer key** (valid 1 h) in the body.

Why both? Some Teams clients do not keep third-party cookies inside the frame. The page keeps the
bearer key in memory and sends it as `Authorization: Bearer`. `net/session.ts` swaps a fresh Teams
token for a new key `RENEW_EARLY_MS` (30 s) before the old one runs out. Failed trades back off
from 2 s, doubling up to 60 s, and the page gives up after 5 attempts in a row.

The token decides who is signed in. If the request still carries a session cookie or key for a
different person (a shared machine, or a switched account), that session is deleted.

The `/api/auth/teams` route and the bearer path exist only when `TEAMS_APP=1`.

## Desktop wrapper

The Electron app (`apps/desktop/main.cjs`) cannot easily do the OIDC redirect inside its own
window, so:

1. It opens `/api/auth/start?desktop=1` in the **system browser**.
2. After the callback, the server creates a one-time code (valid 120 s) and redirects to the
   custom scheme `virtualoffice://auth?code=...`.
3. The operating system hands that URL to the wrapper. The wrapper loads the office with
   `?desktop_code=...`, and the page posts the code to `/api/auth/desktop-exchange`, which sets
   the session cookie inside the wrapper.

The wrapper exposes only a small `window.voDesktop` bridge (`preload.cjs`): `idleSeconds`
(machine idle time, only if the user allowed it), `onShortcut`, `setStatus` (tray state) and
`signIn`. A packaged build refuses remote-debugging and inspect flags.

## Guests and invitations

- A member creates an invitation with `POST /api/invites`: valid for 1 to 168 hours, and usable
  1 to 20 times.
- The link is shown **once**. Only a SHA-256 hash of the token is stored.
- `POST /api/invites/accept` with the token and a display name creates a user with provider `guest`
  and a random subject. The membership has `admitted = 0`.
- The guest appears on a spawn tile and waits. The inviting member and the online owners are told,
  and get a Teams notification if they are not looking at the office ([05](05-microsoft.md#notifications)).
- Members with `admin.guests` admit or deny the guest (`guest.admit` / `guest.deny`, or the
  `/api/guests/*` routes).
- What guests can see is limited ([02](02-runtime.md#per-viewer-filtering)).

## Provisioning

`provision(db, config, identity)`:

1. finds the user by `(provider, tenant, subject)`;
2. otherwise tries to claim a **seeded desk**. At first start the runtime creates placeholder users
   with provider `seed` for every desk `owner` in the layout. An optional seating file
   (`SEATING_PATH`, a JSON map from desk-owner name to e-mail) lets a real sign-in claim the right
   desk by e-mail. Otherwise the claim is by name;
3. makes the person an **owner** if their e-mail address is in `OWNER_EMAILS`. With the development
   login, the first user becomes owner;
4. applies a pending avatar from an earlier avatar import.

Directory sync can also create users ahead of their first sign-in ([05](05-microsoft.md#directory-sync)).

## Sessions

| Kind | Cookie / transport | Lifetime | Attributes | Max per person |
|------|--------------------|----------|------------|----------------|
| `web` | `vo_session` | 7 days (`SESSION_DAYS`) | `HttpOnly`, `SameSite=Lax`, `Secure` on https | 20 |
| `embedded` | `vo_session_teams` | 24 h | `HttpOnly`, `SameSite=None; Partitioned; Secure` on https | 5 |
| `bearer` | `Authorization: Bearer` | 1 h | Kept in page memory only | 10 |

- Session tokens are random, and only their **SHA-256 hash** is stored (`sessions.token_hash`).
- When a person has more sessions of one kind than allowed, the ones closest to expiry are deleted.
- Short-lived signed cookies carry flow state: `vo_signin` for OIDC and `vo_teams` for the Teams
  connect flow, 10 minutes each. They are signed with `@fastify/cookie` using `SESSION_SECRET`.
  Without that variable a random secret is made at every start, which is acceptable only in
  development: production refuses to start without one.
- **Logout** (`POST /api/auth/logout`) deletes every session of the person on every device, closes
  their state socket, and invalidates socket tokens issued a moment earlier.
- **Socket tokens** (`POST /api/socket-token`) are one-time, valid 60 s, held in memory, and
  rate-limited per member.

## Blocking

Owners can block an account (`POST /api/admin/members/:id/block`, listed with
`GET /api/admin/blocks` and lifted with `DELETE /api/admin/blocks/:id`). Blocks are keyed by provider, tenant and subject,
so they also apply to Teams SSO and to a desktop code that is exchanged after the block. People
listed in `OWNER_EMAILS` cannot be blocked.

## CSRF and origin checks

Every request that is not a GET must show it comes from the same site:

- If the browser sends `Sec-Fetch-Site`, it must be `same-origin` or `none`.
- Otherwise, if an `Origin` header is present, it must match the origin of `PUBLIC_URL`. This is
  the fallback for older browsers.
- Requests with neither header are not from a browser (a script, Microsoft Graph, the desktop
  exchange) and pass.

Requests that authenticate with a valid bearer key skip this check, because a key in a header
cannot be sent by a foreign site. Together with `SameSite=Lax` on the web cookie, this blocks
cross-site writes. The embedded cookie has `SameSite=None`, so the check also covers it.

## Sign-in rate limits

- `signIn` counts **failed** sign-ins only, per address. That way one person guessing cannot lock
  out colleagues behind the same NAT.
- Teams token trades are counted per person (`teamsTrade`), because each successful trade writes a
  session.
- See [10](10-privacy-security.md#rate-limits) for the full table.

## Development login and test stand-ins

- `POST /api/auth/dev` takes a name, and optionally an e-mail address. It is **enabled by default
  outside production** (`DEV_LOGIN` defaults on) and is never available when
  `NODE_ENV=production`.
- Tests point the server at a local stand-in for Entra and Graph with `ENTRA_ISSUER` and
  `GRAPH_URL` ([12](12-testing.md)). In production the server refuses to start with these set,
  unless `ALLOW_TEST_ENDPOINTS=1` is also set ([11](11-deployment.md#start-up-checks)).

Next: [05 · Microsoft integrations](05-microsoft.md)
