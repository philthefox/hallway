# Art

All graphics in this repository are drawn by code in this repository:

- avatars and furniture: `apps/client/src/render/art.ts` (painted on a canvas at start)
- floor, walls, labels: `apps/client/src/render/stage.ts`
- the logo of Hallway (a lowercase h whose arch is an open doorway, white on Ink `#1b2030`): original
  work made for this project, in `art/logo/`. `art/logo/generate.mjs` draws it and every icon made
  from it: the favicon and apple-touch icon (`apps/client/public`), the Teams icons
  (`apps/teams-app/assets`), the desktop app icon (`apps/desktop/build`) and the tray icons
  (`apps/desktop/tray*.png`). The state pages of the client draw the same h inline
  (`apps/client/src/ui/states/pages.tsx`).

No sprites, tiles, fonts or sounds from third parties are included. Text uses the fonts of the operating system.
The floor plans are plain JSON with made-up names: `maps/demo.layout.json` (the default map and the
map of the demo mode) and `maps/fixtures/test-office.layout.json` (the same building, used by the
tests). Both are validated by `packages/map-tools` (`pnpm map:check`) and contain no third-party artwork.

## Third-party typeface in the logo

- The wordmark "Hallway" (`art/logo/wordmark-*.svg`) is set in **Geist SemiBold**, © 2023 Vercel, in
  collaboration with basement.studio, licensed under the SIL Open Font License, Version 1.1
  (https://openfontlicense.org). The letters are converted to outlines (paths) in the SVG files; no
  font file is included or shipped. `generate.mjs` reads the font from the `geist` package at the
  time it runs.
