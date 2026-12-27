# Contributing to Hallway

Thanks for helping. Hallway is source-available under the [Elastic License 2.0](LICENSE); the
licensor is Philip Zirfaß (philip.zirfass@univelop.de).

## Contributor License Agreement (required)

Before a pull request can be merged, you sign the [Hallway Individual CLA](CLA.md) once. It lets
the licensor distribute your contribution under the Elastic License 2.0 and under other licenses
later (including commercial licenses), while you keep the copyright of your work. The CLA bot
comments on your first pull request and tells you the one sentence to reply with. If you contribute
on behalf of your employer, make sure you are allowed to (see section 5 of the CLA).

## Ways to help

- Look at issues labelled `good first issue` (a list of candidates is in
  [docs/good-first-issues.md](docs/good-first-issues.md)) or `help wanted`.
- Report bugs with the bug template; propose features in GitHub Discussions first.
- Improve the docs in [docs/architecture](docs/architecture/README.md), translations
  (`apps/client/src/i18n`), or the floor plan and furniture catalogue.

## Getting started

```sh
corepack enable
pnpm install
pnpm dev                   # http://localhost:5173, development login with any name
```

Read [docs/architecture/README.md](docs/architecture/README.md) first: it explains the
server-authoritative runtime, the protocol, the renderer and the integrations.

## Before you open a pull request

```sh
pnpm typecheck
pnpm test
pnpm check:tenant          # no ids, addresses or names of a real deployment
pnpm map:check             # if you changed maps/
pnpm e2e                   # if you changed the UI (needs Chrome or `E2E_BROWSER_CHANNEL=chromium`)
```

`pnpm check:tenant` looks for ids that look like real tenant or workspace ids, e-mail addresses
outside the example domains, and the licensor's details outside the licensing files. To run it on
every commit, enable the hook once: `git config core.hooksPath .githooks`. Maintainers can add a
private word list that is kept outside the repository by setting `TENANT_DENYLIST` to its path
(format in the header of `scripts/check-no-tenant-data.mjs`).

- Keep pull requests focused; one topic each. Explain the why in the description.
- Add or update tests with every behaviour change. Server behaviour has tests next to the code
  (`*.test.ts`); UI flows have Playwright tests in `apps/e2e/tests`.
- UI text goes through the i18n catalogues in both German and English (`apps/client/src/i18n/{de,en}`).
- Accessibility is a requirement: keyboard paths, focus handling, labels, contrast (`axe` runs in e2e).
- Art is drawn by code (`apps/client/src/render`). Do not add third-party sprites, icons, fonts or
  sounds, and never Microsoft, Teams, Gather or other brands' artwork.
- Never commit real names, e-mail addresses, tenant/workspace ids, keys or `.env` files. Use
  `example.com` / `example.test` addresses and made-up names in tests and fixtures.
- Do not copy code from projects under incompatible licenses (for example AGPL or "Commons Clause"
  projects). If you reuse code under a permissive license, say so in the pull request and keep its notice.

## Commit messages

Short summary line in the imperative or as a plain statement, then a blank line and the reasoning
if it is not obvious.

## Code of Conduct

Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).
