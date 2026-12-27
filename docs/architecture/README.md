# Hallway architecture

Hallway is a self-hostable virtual office. It shows a 2D pixel-art floor plan with a figure for
every member. Standing next to someone starts a conversation. Calls run in Microsoft Teams
meetings that the office creates and hands out. Hallway itself carries no audio or video.

This folder describes how the code works. Everything here was written from the code in `apps/`,
`packages/` and `deploy/`. Where a statement could not be verified against the code, the page says
so.

## Pages

| # | Page | What it covers |
|---|------|----------------|
| 01 | [Overview and goals](01-overview.md) | What Hallway is for, the system diagram, the main parts |
| 02 | [Runtime model](02-runtime.md) | Server authority, the WebSocket protocol, deltas and acks, the client mirror, rate limits, movement and pathing, conversations |
| 03 | [Rendering and maps](03-rendering.md) | Pixi stage and layers, the redraw budget, code-painted sprites, the furniture catalogue, the map format, the floor-plan importer |
| 04 | [Authentication and sessions](04-auth-sessions.md) | Entra ID sign-in, Teams single sign-on, session cookies and bearer keys, guests and invitations, development login, test stand-ins |
| 05 | [Microsoft integrations](05-microsoft.md) | Graph permissions, presence sync, Teams meetings, live meeting membership, notifications, room booking, directory sync |
| 06 | [Aya and the busy office](06-aya-busy-office.md) | Work-location status from Aya, the busy-office feeds, request budgets, baselines, privacy |
| 07 | [Ambience](07-ambience.md) | Daylight, weather from MET Norway, the office pet |
| 08 | [Presence and end of day](08-presence-end-of-day.md) | Who counts as "in the office", hold rules, ending the day (walk-out, undo, labels), the evening threshold, hint and away rule, the night reset |
| 09 | [Data model](09-data-model.md) | SQLite schema, in-place migrations, settings keys, backups, floor-plan migrations |
| 10 | [Privacy and security](10-privacy-security.md) | What is stored and what is not, cookies, HTTP hardening, the audit log, secret sealing |
| 11 | [Deployment](11-deployment.md) | Docker image, Compose with Caddy, generic PaaS hosting, reverse proxies and `TRUST_PROXY`, environment variables |
| 12 | [Testing](12-testing.md) | Vitest unit and server tests, Playwright browser tests, Microsoft/Aya/weather stand-ins, bots, CI workflows |
| 13 | [Repository layout](13-repo-layout.md) | Where everything lives, scripts, pointers to `CONTRIBUTING.md` and `LICENSE` |
| 14 | [Demo mode](14-demo-mode.md) | The public demo (`DEMO_MODE=1`): visitors, the name filter, simulated colleagues, made-up feeds, nightly reset, `DEMO_*` variables |

## Reading order

New to the code? Read [01](01-overview.md) and [02](02-runtime.md) first. They explain the server
loop and the record/patch model that everything else builds on. For a deployment, read
[11](11-deployment.md), then [04](04-auth-sessions.md) and [05](05-microsoft.md).

## Conventions used in these pages

- File paths are relative to the repository root.
- Constants are named as they appear in the code (for example `STEP_MS`), with their current value.
  If a page and the code ever disagree, the code is right.
- The code comments use a few German words for product concepts. The main one is *Feierabend*
  ("end of the working day"). These pages give the English meaning next to the original term.
- Example names are neutral: rooms "Cedar", "Maple", "Willow"; teams "Garnet", "Opal", "Lapis";
  people "Ada", "Ben", "Olga"; addresses under `example.com`.
