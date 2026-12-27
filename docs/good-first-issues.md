# Good first issues

Starter tasks, ready to be opened as GitHub issues. Each one is small, well-bounded and has tests to
copy from. Read [CONTRIBUTING.md](../CONTRIBUTING.md) first (the CLA applies) and
[docs/architecture](architecture/README.md) for the big picture. Comment on an issue before you start
so two people do not do the same work.

---

## 1. Add a French UI catalogue

**Context.** The UI ships in German and English (`apps/client/src/i18n/de`, `.../en`). The catalogue
test checks that every language has every key with the same parameters.

**Acceptance criteria.**
- `apps/client/src/i18n/fr/*.ts` with every key of `en`, natural French, same `{params}`.
- `fr` added to `LANGS` and the language picker; `catalogue.test.ts` passes.
- Plural forms handled through the existing `pluralForms` helper.

**Files.** `apps/client/src/i18n/`, `apps/client/src/i18n/catalogue.test.ts`.
**Labels.** `good first issue`, `i18n`, `help wanted`.

## 2. Write the docker-compose demo into CI

**Context.** `deploy/docker-compose.demo.yml` starts Hallway with the development login. Nothing
checks that the image still builds and answers.

**Acceptance criteria.**
- A CI job (separate workflow, on pull requests touching `deploy/` or `package.json`) builds the
  image and waits for `GET /readyz` to return 200.
- Runs in under 10 minutes; uses only `GITHUB_TOKEN`.

**Files.** `.github/workflows/`, `deploy/Dockerfile`, `deploy/docker-compose.demo.yml`.
**Labels.** `good first issue`, `ci`, `deployment`.

## 3. Record the README hero GIF

**Context.** The README has a placeholder for `docs/media/hero.gif` (see `docs/media/README.md`).

**Acceptance criteria.**
- A loop of 10 to 15 seconds, under 5 MB, recorded on the example office with made-up names.
- Shows walking up to someone and a conversation forming.
- No real names, calendars or company data visible.

**Files.** `docs/media/`, `README.md`.
**Labels.** `good first issue`, `docs`, `design`.

## 4. Document `pnpm dummy` and `pnpm load` options

**Context.** The bots in `apps/bots/src` (`dummy.ts`, `load.ts`, `visitors.ts`) accept arguments and
environment variables that are only described in code comments.

**Acceptance criteria.**
- A short `apps/bots/README.md` with every option, defaults and an example.
- `--help` output for `dummy` and `load` that matches the README.

**Files.** `apps/bots/src/*.ts`, `package.json`.
**Labels.** `good first issue`, `docs`, `dx`.

## 5. Keyboard shortcut cheat sheet

**Context.** Hallway is fully keyboard-operable (`apps/client/src/input`), but the shortcuts are
spread over hints and settings.

**Acceptance criteria.**
- `?` opens a dialog listing all shortcuts, grouped (move, talk, rooms, panels), in `de` and `en`.
- The dialog uses the existing `Modal` component, traps focus and closes with Escape.
- A Playwright test opens it with the keyboard and runs `axe` on it.

**Files.** `apps/client/src/input/`, `apps/client/src/ui/Modal.tsx`, `apps/e2e/tests/`.
**Labels.** `good first issue`, `accessibility`, `ui`.

## 6. Validate `maps/rooms.json` with a clear error message

**Context.** Rooms can be linked to room mailboxes with a file like `maps/rooms.example.json`
(`ROOMS_PATH`). A typo in a room name is reported, but the message does not suggest the closest name.

**Acceptance criteria.**
- When a name in the file matches no room, the start-up warning lists the closest existing room
  names (simple edit distance is enough).
- Unit test next to the existing ones in `apps/server/src/bookings.test.ts`.

**Files.** `apps/server/src/rooms.ts`, `apps/server/src/bookings.test.ts`.
**Labels.** `good first issue`, `server`, `dx`.

## 7. `pnpm map:check`: report unreachable desks with coordinates

**Context.** `packages/map-tools/src/check.ts` fails when an area is unreachable. The message names
the area but not where it is.

**Acceptance criteria.**
- The error includes the tile coordinates of the area and the nearest walkable tile.
- Test in `packages/map-tools` with a small broken layout.

**Files.** `packages/map-tools/src/check.ts`.
**Labels.** `good first issue`, `maps`, `dx`.

## 8. Add a "small office" example layout

**Context.** The default floor plan, `maps/demo.layout.json`, is a large example office (83 x 77
tiles). New self-hosters with five people would like something smaller to start from.

**Acceptance criteria.**
- `maps/examples/small-office.layout.json`: about 30 x 20 tiles, 6 desks, one meeting room, a kitchen,
  neutral names, no desk owners.
- Passes the map check (extend `check-map` in `packages/map-tools/package.json` to check every file
  in `maps/examples/`).
- Mentioned in the README section "Your own floor plan", with how to select it (`LAYOUT_PATH`).

**Files.** `maps/`, `packages/map-tools/src/check.ts`, `packages/map-tools/package.json`, `README.md`.
**Labels.** `good first issue`, `maps`.

## 9. Health endpoint: report the version

**Context.** `GET /readyz` answers whether the server is ready. Operators would like to see which
commit runs.

**Acceptance criteria.**
- `GET /healthz` (or a field in an existing endpoint, discuss first) returns the version from
  `package.json` and the commit if the build provides one; no other internals.
- Server test in `apps/server/src/server.test.ts`.

**Files.** `apps/server/src/app.ts`, `apps/server/src/config.ts`, `apps/server/src/server.test.ts`.
**Labels.** `good first issue`, `server`, `operations`.

## 10. Dark/light preview page for design tokens

**Context.** `design/tokens.css` and `design/tokens-preview.html` show the colours. The preview does
not show the dark theme side by side.

**Acceptance criteria.**
- The preview shows light and dark next to each other, with contrast ratios for text tokens.
- No new dependencies.

**Files.** `design/tokens.css`, `design/tokens-preview.html`, `apps/client/src/ui/theme.ts`.
**Labels.** `good first issue`, `design`, `accessibility`.

## 11. Explain each owner setting with a "learn more" link

**Context.** Owner settings (`apps/client/src/ui/settings`) have short hints. The longer explanation
lives in `docs/architecture`.

**Acceptance criteria.**
- Each settings section gets an optional "learn more" link to the matching docs page (a constant
  base URL, configurable for forks).
- Links open in a new tab with `rel="noopener"`; texts in `de` and `en`.

**Files.** `apps/client/src/ui/settings/`, `apps/client/src/i18n/{de,en}/settings.ts`.
**Labels.** `good first issue`, `docs`, `ui`.

## 12. Make the default office time zone and place configurable by environment

**Context.** When owners have not set a place, ambience uses `DEFAULT_PLACE` and `DEFAULT_TIME_ZONE`
from `packages/shared/src/ambient.ts`. Self-hosters elsewhere have to set it in the UI first.

**Acceptance criteria.**
- `OFFICE_LAT`, `OFFICE_LON`, `OFFICE_CITY` environment variables (validated) override the default.
- Documented in `.env.example` and `docs/architecture/11-deployment.md`.
- Tests in `apps/server/src/ambience.test.ts`.

**Files.** `packages/shared/src/ambient.ts`, `apps/server/src/config.ts`, `apps/server/src/ambience.ts`.
**Labels.** `good first issue`, `server`, `configuration`.

## 13. Add an OpenSSF Scorecard workflow

**Context.** The workflows pin every action to a commit SHA and Dependabot keeps them current
(`.github/dependabot.yml`). A Scorecard run would show what else to harden.

**Acceptance criteria.**
- `.github/workflows/scorecard.yml` (weekly and on pushes to `main`), actions pinned by SHA with a
  version comment, permissions at job level, results uploaded as code-scanning alerts.
- A Scorecard badge in the README.

**Files.** `.github/workflows/`, `README.md`.
**Labels.** `good first issue`, `ci`, `security`.

## 14. Spell-check the English docs

**Context.** `docs/architecture` is long and was written quickly.

**Acceptance criteria.**
- A `cspell` (or similar) configuration with a project word list, run in CI on `docs/**/*.md` and
  `README.md` only.
- Typos it finds are fixed in the same pull request.

**Files.** `docs/`, `.github/workflows/ci.yml`.
**Labels.** `good first issue`, `docs`, `ci`.
