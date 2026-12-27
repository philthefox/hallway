# The desktop app

`apps/desktop` wraps the office in an Electron window: a tray icon with the status, global
shortcut ⌘⇧D / Ctrl+Shift+D for do not disturb, sign-in through the system browser, and, only with
consent, the idle time of the machine (away when nobody touches mouse or keyboard).

| File | What |
| --- | --- |
| `main.cjs` | The app: window, tray, sign-in, setup page, permissions, updates |
| `preload.cjs` | What pages may call: `voDesktop` for the office, `hallwaySetup` for the setup page |
| `lib/policy.cjs` | Rules without Electron: office address, navigation, sign-in link, permissions |
| `lib/pending.cjs` | The sign-in under way (PKCE secret), kept for ten minutes |
| `lib/updates.cjs` | Auto-update through electron-updater, off unless signed and a feed exists |
| `setup/` | The setup page (office address), served from the app's own `hallway-app://` scheme |
| `electron-builder.config.cjs` | Packaging, signing, notarisation, update feed: all from the environment |
| `build/` | App icons (made by `art/logo/generate.mjs`) and the macOS entitlements |
| `test/` | Unit tests (`policy.test.ts`, run by `pnpm test`) and the Playwright tests of the app (`desktop.spec.ts`) |

## Run it from source

```sh
pnpm install
pnpm desktop                                # the setup page asks for the office address
OFFICE_URL=http://localhost:5173 pnpm desktop  # or name it
```

From source the app keeps its data in `~/Library/Application Support/Hallway (dev)` (Windows:
`%APPDATA%\Hallway (dev)`), apart from an installed Hallway, and accepts plain `http://` to this
machine (`localhost`, `127.0.0.1`, `[::1]`). An installed build accepts only `https://`, unless it is
started with `HALLWAY_ALLOW_LOCALHOST=1` (for testing it against a local office, see below).

## Settings

The office address is asked for on the first start and can be changed with **Change office
address…** in the tray menu. The setup page checks that it is `https://` (no name or password in
it) and that an office answers there (`/healthz`); an office that is down for the moment can be
taken anyway. When the office cannot be loaded later, the same page comes up with **Try again**.

`settings.json` in the user data folder (`~/Library/Application Support/Hallway`, Windows
`%APPDATA%\Hallway`) holds:

| Key | Meaning |
| --- | --- |
| `officeUrl` | The office. `OFFICE_URL` in the environment wins over it |
| `idleConsent` | Whether the idle time may be used. Asked once, changed in the tray menu |
| `updates` | `false` turns auto-update off |
| `updateUrl` | A generic update feed (https) instead of the one the build names |

## Sign-in

The app never shows the Microsoft sign-in itself. **Sign in with Microsoft** opens the system
browser (RFC 8252), where single sign-on, passkeys and conditional access work as everywhere:

1. The app makes a secret (PKCE verifier, 32 random bytes) and opens
   `<office>/api/auth/start?desktop=1&challenge=<SHA-256 of it>`. The secret is kept in memory and in
   `signin-pending.json` (readable by the user only, void after ten minutes, used once), so that a
   sign-in also finishes when the app was quit while the browser was open.
2. Microsoft signs the person in; the office answers the browser with
   `virtualoffice://auth?code=<one-time code>` (valid two minutes) and keeps no session in the browser.
3. The operating system hands the link to the app: macOS `open-url`, Windows and Linux start the
   app with the link as an argument. One app at a time: a second start hands the link to the first
   one and ends. A link that arrives before the app is ready (macOS cold start) waits for it.
4. The app loads `<office>/?desktop_code=<code>#desktop_verifier=<secret>`; the page trades both at
   `POST /api/auth/desktop-exchange` (the secret travels in the fragment, so it is in no request
   line or server log) and gets its session cookie. The office compares the hash of the secret in
   constant time.

What is refused:

- A code without the matching secret (another program that registered `virtualoffice:` and caught
  it, or a link pushed at the app from someone else's sign-in): `code_expired`, the page says the
  sign-in took too long, and the code is used up.
- A link when no sign-in is under way (forged, replayed, ran out, or started for another office):
  the app does not use it and says so.
- Links of another shape (`virtualoffice://other`, a code that is not 16 to 64 of `[A-Za-z0-9_-]`).

Versions:

- **New office, app from before PKCE**: the app opens `/api/auth/start?desktop=1` without a
  challenge. The office sends the browser to its own page with `code=desktop_outdated`, which says
  that the desktop app is too old and has to be updated.
- **Office from before PKCE, new app**: that office ignores the challenge and the secret, so
  sign-in works as it did, without the protection PKCE adds. Update the office.

## Security settings

- Window: `contextIsolation`, `sandbox`, no `nodeIntegration`, `webSecurity`, no insecure content,
  no drag-and-drop navigation, no `<webview>`, DevTools only from source. A packaged build exits when
  started with `--remote-debugging-*` or `--inspect*`.
- Navigation: the window shows only the office (its origin) and, for consent to Teams
  (`/api/teams/connect`), the Microsoft sign-in hosts (`login.microsoftonline.com`,
  `login.microsoft.com`, `login.live.com`, `account.live.com`). Other `https`, `http`, `mailto` and
  `msteams` links go to the operating system; anything else (`file:`, `javascript:`, `smb:` …) nowhere.
  New windows are never opened in the app (`setWindowOpenHandler`); the office's way of opening an
  empty tab first and naming the address afterwards ends in the browser too. A redirect away from
  the office mid-way is held to the same rules. A sign-in at a federated identity provider other than
  Microsoft (ADFS, Okta) during consent for Teams therefore opens in the browser; connect Teams in
  the browser then.
- Permissions: only `notifications` and `clipboard-sanitized-write`, only for the office. No
  microphone, camera, screen, devices (HID, USB, serial), location. Calls are Teams meetings.
- IPC: every call from a page is answered only when it comes from the page it belongs to (the
  office, or the setup page).
- CSP: the office sends its own; the setup page has `default-src 'none'` with its own script and style.
- Electron fuses (packaged builds): `runAsNode` off, `enableNodeOptionsEnvironmentVariable` off,
  `enableNodeCliInspectArguments` off, `onlyLoadAppFromAsar` on, `enableEmbeddedAsarIntegrityValidation`
  on, `enableCookieEncryption` on, `grantFileProtocolExtraPrivileges` off,
  `loadBrowserProcessSpecificV8Snapshot` off.
- macOS: hardened runtime with `com.apple.security.cs.allow-jit` as the only entitlement
  (`build/entitlements.mac.plist`), for signed builds. An unsigned build is signed ad hoc without the
  hardened runtime: under an ad-hoc signature the hardened runtime would refuse Electron's own
  frameworks unless library validation were turned off. No usage descriptions (microphone, camera)
  in `Info.plist`, because nothing asks for them.

## Build

```sh
pnpm --filter @vo/desktop dist:mac   # dist/Hallway-<version>-universal.dmg and .zip (Apple silicon + Intel)
pnpm --filter @vo/desktop dist:win   # dist/Hallway-Setup-<version>.exe (x64 + arm64 in one installer)
```

Both pass `--publish never`: nothing is uploaded. The Windows installer can also be built on a Mac
(electron-builder fetches NSIS); signing it needs Windows or a signing service, so release builds
come from the workflow below. The app id defaults to `io.github.philthefox.hallway`; set
`HALLWAY_APP_ID` to change it. A changed id is a new app to macOS and
Windows: settings, sign-in and the login item start fresh.

`Info.plist` gets `CFBundleName` Hallway, `LSMinimumSystemVersion` 12.0 (Electron 39 needs macOS 12),
`LSApplicationCategoryType` business, `CFBundleURLTypes` with the scheme `virtualoffice`, and
`LSMultipleInstancesProhibited`.

### Signing and notarisation (optional)

electron-builder reads everything from the environment; without it the build is unsigned.

| Variable | For |
| --- | --- |
| `CSC_LINK`, `CSC_KEY_PASSWORD` | Developer ID Application certificate (.p12; path, URL or base64) — also signs Windows unless `WIN_CSC_*` is set |
| `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD` | Windows code signing certificate (.pfx) |
| `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | Notarisation with an Apple ID |
| `APPLE_API_KEY` (path to the .p8), `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` | Notarisation with an App Store Connect API key, instead |

Notarisation runs only for a signed macOS build with one of the two sets.

### Unsigned builds: what people see

- **macOS**: the app is signed ad hoc, not by a known developer. Opened from a download, macOS says
  that it "cannot verify that Hallway is free of malware" and offers only **Done** / **Move to Trash**.
  To open it anyway: in Finder, right-click (or Control-click) Hallway in Applications → **Open** →
  **Open**; on macOS 15 and later: try to open it once, then **System Settings → Privacy & Security**,
  scroll to "Hallway was blocked…", **Open Anyway**, confirm with the password. Or remove the
  quarantine flag in Terminal: `xattr -dr com.apple.quarantine /Applications/Hallway.app`.
  macOS asks only once.
- **Windows**: SmartScreen shows "Windows protected your PC". **More info** → **Run anyway**.
- Auto-update is off in unsigned builds.

### Releases and auto-update

The workflow `.github/workflows/desktop.yml` builds macOS and Windows on GitHub's runners when run
by hand (**Actions → Desktop app → Run workflow**) or for a tag `desktop-v*`, signs and notarises when
the secrets named at its top are set, and keeps the files as artifacts of the run for 14 days. It
publishes nothing and needs only read access. Its actions are pinned by commit.

To release (by hand, after checking the artifacts):

1. Raise `version` in `apps/desktop/package.json`, commit, tag `desktop-v<version>`, push the tag.
2. Download both artifacts of the run.
3. Make a GitHub release `v<version>` in `philthefox/hallway` (or the repository in
   `HALLWAY_UPDATE_REPO`) and attach **all** files: `.dmg`, `.zip`, `.exe`, the `.blockmap`s and
   `latest-mac.yml` / `latest.yml` (the updater reads those).

A signed build looks at the latest release of that repository at start and every six hours,
downloads a newer version in the background, installs it when the app quits, and offers **Restart
to update** in the tray. macOS installs updates only from the `.zip` and only when the new version
is signed by the same developer. The repository has to be public for this (a private one would need
a token in the app). Instead of GitHub, any https folder with the same files works as a feed: build
with `HALLWAY_UPDATE_FEED=https://…`, or point an installed app at it with `HALLWAY_UPDATE_URL` or
`updateUrl` in `settings.json`. `HALLWAY_UPDATES=0` or `"updates": false` turns updates off.

## Tests

```sh
pnpm test                                  # includes apps/desktop/test/policy.test.ts
pnpm --filter @vo/desktop test             # Playwright: the app from source against a local office
```

The Playwright tests build the client, start the server of the checkout with Microsoft sign-in
through the stand-in of the server's tests (`apps/server/src/mock-microsoft-cli.ts`; its sign-in page
signs anyone in at once) and no development login, and start the app from source with a fresh user
data folder each time. The system browser is replaced by a recorder plus `test/office.ts`
`browserSignIn`, which follows the redirects as a browser would. Covered: first start and the setup
page, an office that does not answer, sign-in with the link back by `open-url`, by a second start, and
on a cold start after the app was quit, a replayed link, a forged code, a code from somebody else's
sign-in, the navigation rules, permissions, and the message for an app from before PKCE.

A packaged build cannot be driven by Playwright (its fuses turn off the debugging ports), so an
installed build is checked by hand:

### Checklist for an installed build

Start a local office with Microsoft sign-in through the stand-in (it prints its address):

```sh
PORT=47811 node --import tsx apps/desktop/test/office.ts
```

Then, with the app installed (dmg → drag to Applications, or unzip):

- [ ] First start without settings: the setup page with the Hallway logo. `http://example.com` is
      refused ("has to start with https://"); `http://127.0.0.1:47811` is refused unless started with
      `HALLWAY_ALLOW_LOCALHOST=1` (`open -a Hallway --env HALLWAY_ALLOW_LOCALHOST=1`).
- [ ] With the office address: the office loads, the question about idle time comes once.
- [ ] Tray: status line, do not disturb, be right back, **Change office address…** (setup page with
      **Cancel**), start at login, idle consent, version, Quit. Closing the window keeps the app in the tray.
- [ ] **Sign in with Microsoft** opens the default browser; after the sign-in the browser asks to open
      Hallway; the app comes to the front signed in. The browser keeps no session.
- [ ] Quit the app after clicking **Sign in with Microsoft**, finish in the browser: the link starts
      the app, and it is signed in.
- [ ] Open the same `virtualoffice://auth?code=…` link again (`open 'virtualoffice://…'`): "This
      sign-in link was not used."
- [ ] A made-up link while a sign-in is under way: the sign-in page says the sign-in took too long.
- [ ] Start a second copy (`open -n -a Hallway` on macOS, the shortcut again on Windows): the first
      window comes to the front, no second app.
- [ ] Windows: the link back from the browser reaches the running app (second-instance), and starts
      it when it is not running.
- [ ] A link in the office to another site opens in the browser; a Teams meeting opens in Teams.
- [ ] Stop the office: the app shows "Hallway cannot reach your office" with **Try again**.
- [ ] `codesign -dv --verbose=4 /Applications/Hallway.app` shows the identity (signed) or `adhoc`;
      `npx @electron/fuses read --app /Applications/Hallway.app` shows the fuses above.
- [ ] Signed build only: `spctl -a -vv /Applications/Hallway.app` says "Notarized Developer ID";
      an update published as a release is offered in the tray.

Last run by hand (2026-12-27, unsigned universal build 0.1.0, macOS 26 on Apple silicon, installed
outside /Applications): first start shows the setup page; `http://127.0.0.1` refused without
`HALLWAY_ALLOW_LOCALHOST=1`, office loaded with it; sign-in link delivered by macOS (`open -a Hallway
<link>`, i.e. the `open-url` Apple Event) to the running app and on a cold start, both signed in
(`signin method desktop` in the office's audit log); the same link again refused by the app; a
forged code refused by the office (`code unknown or expired`); `open -n -a Hallway` left one app.
`codesign --verify --deep --strict` passes (ad hoc), fuses as listed, `Info.plist` without usage
descriptions. Not done: the real default browser and its "Open Hallway?" prompt (an app bundle under
/private/tmp is registered by LaunchServices but not offered for the scheme by `open <link>`, so the
link was handed to the app with `open -a`), and screenshots of the installed build (this session had
no screen recording permission; the screenshots were taken of the same code from source by Playwright).
