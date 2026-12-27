# 01 · Overview and goals

[Back to index](README.md)

## What Hallway is

Hallway puts a whole team on one shared floor plan in the browser, in Microsoft Teams, or in a small
desktop wrapper. Every member is a figure. You walk with the keyboard, or by clicking and
double-clicking. Walk up to a colleague and you are in a conversation with them. Step into a room
and you share that room's conversation. When people want to talk, the office gives them a Teams
meeting link for exactly that room or group. The call itself runs in Teams.

## Design goals (as visible in the code)

- **The server is the authority.** All state lives in one Node process. Clients predict a few
  simple actions (a step, a turn, sitting down, a status) and replay them on top of what the server
  confirmed. See [02](02-runtime.md).
- **No media of its own.** No WebRTC, no audio, no video. The HTTP layer even tells the browser
  that camera, microphone and screen capture are not used (`Permissions-Policy`). Calls are Teams
  meetings ([05](05-microsoft.md)).
- **Microsoft 365 native, but optional.** With Entra ID settings the office signs people in with
  Microsoft and can use Graph for presence, calendars, meetings, notifications and the directory.
  Without them the development login is available outside production. The demo mode
  (`DEMO_MODE=1`, [14](14-demo-mode.md)) lets visitors in by name only and contacts no Microsoft
  service.
- **Privacy by default.** Little is stored, and much of it only in memory. Guests see less than
  members. The audit log leaves out "who was online when". See [10](10-privacy-security.md).
- **One small deployable.** One container serves both the API and the built client, with SQLite
  on a volume ([11](11-deployment.md)).
- **Owners decide for the office.** Office-wide switches (`OFFICE_SWITCHES` in
  `packages/shared/src/records.ts`) turn each integration on or off for everyone at once.

## System diagram

```mermaid
flowchart LR
  subgraph Clients
    WEB["Browser page<br/>apps/client (React + Pixi)"]
    TEAMSTAB["Same page inside a Teams tab<br/>(Teams JS SDK)"]
    DESK["Desktop wrapper<br/>apps/desktop (Electron)"]
  end

  subgraph Server["Hallway server · apps/server (Fastify + ws)"]
    HTTP["HTTP API /api/*<br/>pages /privacy /terms<br/>/healthz /readyz /metrics"]
    WS["State socket /ws<br/>(msgpack)"]
    RT["SpaceRuntime<br/>(authoritative state, 50 ms loop)"]
    INT["Integrations:<br/>teams.ts, bookings.ts,<br/>meeting-events.ts, notify.ts,<br/>directory.ts, aya.ts, busy.ts,<br/>weather.ts, pet.ts"]
    DB[("SQLite<br/>node:sqlite, WAL")]
  end

  SHARED["packages/shared<br/>protocol, records, actions,<br/>grid + pathing, groups, catalogue"]
  MAPT["packages/map-tools<br/>layout check + floor-plan importer"]
  MAPS[["maps/demo.layout.json<br/>(default map, LAYOUT_PATH)"]]

  WEB -- "HTTPS + WSS" --> HTTP
  WEB --> WS
  TEAMSTAB --> HTTP
  TEAMSTAB --> WS
  DESK -- "loads the same page" --> HTTP
  HTTP --> RT
  WS <--> RT
  RT --> DB
  INT <--> RT
  INT --> DB

  SHARED -. "imported by" .-> WEB
  SHARED -. "imported by" .-> RT
  MAPT -- "validates" --> MAPS
  MAPS -- "read at start" --> RT

  subgraph Microsoft
    ENTRA["Entra ID<br/>(OIDC sign-in, Teams SSO tokens)"]
    GRAPH["Microsoft Graph<br/>(presence, calendars, online meetings,<br/>subscriptions, activity feed, users)"]
    TEAMS["Microsoft Teams<br/>(meetings, tab host)"]
  end
  AYA["Aya REST API<br/>(work location, busy-office lists)"]
  MET["MET Norway Locationforecast<br/>(weather)"]

  HTTP <--> ENTRA
  INT <--> GRAPH
  GRAPH -- "change notifications<br/>/api/graph/*" --> HTTP
  TEAMSTAB <--> TEAMS
  INT --> AYA
  INT --> MET

  TEAMSAPP["apps/teams-app<br/>(builds the Teams app package)"] -. "manifest points at PUBLIC_URL" .-> TEAMS
  E2E["apps/e2e (Playwright)"] -. "drives" .-> WEB
  BOTS["apps/bots (load + demo clients)"] -. "connect to" .-> WS
```

## The parts

| Part | Path | Role |
|------|------|------|
| Server | `apps/server` | Fastify HTTP API, the WebSocket state socket, the authoritative `SpaceRuntime`, every integration, SQLite access. Runs TypeScript directly through `tsx` on Node 24. |
| Client | `apps/client` | React 19 UI (dock, panes, settings, dialogs), a Pixi.js 8 stage for the map, a zustand store, the network layer (`net/`), German and English strings (`i18n/`). Built with Vite. |
| Shared | `packages/shared` | Code that runs on both sides: the wire protocol, record types and patches, predictable actions, the client `Mirror`, the grid and BFS pathing, conversation grouping, the furniture catalogue, permissions, ambient/busy/avatar helpers. |
| Map tools | `packages/map-tools` | `check-map` validates `maps/demo.layout.json` and the test floor plan `maps/fixtures/test-office.layout.json`. `build-map` turns a floor-plan export of your own plus hand-written overrides (shipped as a neutral example) into a layout file. |
| Teams app | `apps/teams-app` | Builds the Teams app package (manifest, English and German texts, icons) from `PUBLIC_URL` and `ENTRA_CLIENT_ID`. |
| Desktop | `apps/desktop` | Electron wrapper: a window on the office, a tray icon, global shortcuts, sign-in through the system browser, and optional machine idle time. |
| Bots | `apps/bots` | A load test (headless walking clients), a "dummy colleague" that follows you, a few visitor figures. These are development tools, separate from the demo mode. |
| Demo mode | `apps/server/src/demo.ts` | With `DEMO_MODE=1`, a public demo without Microsoft: visitors by name, simulated colleagues, made-up feeds ([14](14-demo-mode.md)). |
| E2E | `apps/e2e` | Playwright browser tests against servers the test setup starts on its own, with stand-ins for Microsoft, Aya and the weather service. |
| Deploy | `deploy/` | Dockerfile, entrypoint, Docker Compose with Caddy, and a script that prepares the Entra app registration for Teams. |

## External services used by the code

| Service | Used for | Where |
|---------|----------|-------|
| Microsoft Entra ID | OpenID Connect sign-in (authorization code + PKCE). Verifies Teams SSO access tokens. Client-credentials tokens for application permissions. | `auth.ts`, `notify.ts` (`applicationToken`) |
| Microsoft Graph | Presence read/write, calendar view and events, `getSchedule`, online meetings, change-notification subscriptions for meeting call events, Teams activity notifications, `users` for directory sync | `teams.ts`, `bookings.ts`, `calendar-meetings.ts`, `meeting-events.ts`, `notify.ts`, `directory.ts` |
| Microsoft Teams | Hosts the office as a tab (Teams JS SDK). Runs the meetings. | `apps/client/src/net/teamsHost.ts`, `apps/teams-app` |
| Aya (third-party no-code records platform) | Optional: where people work today, and optional busy-office feeds | `aya.ts`, `busy.ts`, `busy-feeds.ts` |
| MET Norway Locationforecast | Optional: current weather at the office's coordinates | `weather.ts` |

Nothing else is contacted by the server. In demo mode none of these services is contacted
([14](14-demo-mode.md)). The client loads no third-party scripts at runtime. The
Teams JS SDK is bundled and only imported when the page runs inside Teams.

Next: [02 · Runtime model](02-runtime.md)
