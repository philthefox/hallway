# Roadmap

This is an honest list of what is planned next, not a promise of dates. Hallway is maintained in
spare time; priorities move with feedback. Ideas and votes are welcome in GitHub Discussions.

## Now (next few weeks)

- **End-of-day polish ("Feierabend").** Ending your day, the evening hint and the owner setting for
  the evening threshold exist ([08 · Presence and end of day](architecture/08-presence-end-of-day.md)).
  Next: polish from the feedback of teams that use it every day.
- **Public demo.** The demo mode exists (`DEMO_MODE=1`, simulated colleagues, made-up feeds,
  nightly reset). Next: hosting it publicly so people can try Hallway without installing anything.
- **First-run experience for self-hosters.** A guided setup page for the first owner (office name,
  time zone, floor plan, integrations) instead of environment variables only.
- **Hero GIF and screenshots** for the README, made from the example office.

## Next (this quarter)

- **More map kits.** Furniture and room kits beyond the current catalogue (open-plan, small office,
  coworking), and a simple in-browser editor for desks and rooms on top of `maps/demo.layout.json`.
- **Translations.** The UI is German and English today (`apps/client/src/i18n`). The catalogue
  structure is ready for more languages; French, Spanish and Dutch are good candidates.
- **Desktop app releases.** Signed builds of the Electron wrapper (`apps/desktop`) for macOS and
  Windows, published from CI, with auto-update.
- **Integrations without Microsoft.** Hallway is built around Microsoft Teams for calls. Pluggable
  call providers (for example Jitsi or Google Meet links per room) would make it useful for teams
  that do not use Teams. Design discussion first.
- **Aya feeds as a generic plug-in API.** The "busy office" reads from the third-party platform Aya.
  A small, documented feed interface would let others connect their own sources (CRM, issue
  tracker, CI) without Aya.

## Later / ideas

- Postgres as an alternative to SQLite for larger offices.
- Several floors per office with lifts and stairs (floors exist in the data model; navigation
  between them is basic).
- Calendar view of rooms across the week.
- Mobile layout (view only).
- Accessibility audit by an external reviewer.

## Not planned

- Built-in audio/video. Calls stay in the tool your company already uses.
- Tracking or reporting of working hours. Hallway deliberately stores no history of who was in when
  ([10 · Privacy and security](architecture/10-privacy-security.md)).
