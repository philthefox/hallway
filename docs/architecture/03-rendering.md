# 03 · Rendering and maps

[Back to index](README.md)

## Overview

The map is drawn with **Pixi.js 8** on a WebGL canvas, which is owned by one class: `Stage` in
`apps/client/src/render/stage.ts`. Everything around it (dock, panes, dialogs, settings, name
lists) is React. The two talk through `StageApi` (`render/contract.ts`), so the React side never
touches Pixi objects.

There are **no bitmap assets for the world**. Floors, walls, furniture, avatars, room name plates
and the busy-office props are all painted by code onto canvases at runtime, as pixel art. The only
image files the client ships are favicons and app icons.

## Frame loop and redraw budget

- The Pixi `Application` is created with `autoStart: false` and its own ticker. The stage runs one
  `requestAnimationFrame` loop and calls `frame(dt)` itself.
- Drawing is **on demand**. Dirty flags (`peopleStale`, `roomsStale`, `hudStale`, `overlayStale`,
  `planStale`, `atlasStale`) mark what changed. A frame with nothing dirty draws nothing.
- A slower clock (`BEAT` = 250 ms) re-reads things that change with time (clocks, "booking soon"
  states, animation frames). That gives about four idle redraws a second, at most.
- A moving figure only causes a redraw if it is on screen or marked.
- Animation follows the frame rate of the art, not of the display. A rainy office is redrawn a few
  times a second, not 60.
- While Teams suspends the tab, nothing is drawn ([02](02-runtime.md#the-pages-connection)).
- `prefers-reduced-motion` is honoured. Light changes in one step, no rain or snow falls, the pet
  stands still, and a single heart stands for the hearts of a petting.

The browser tests check the redraw budget through `?probe=1` ([12](12-testing.md)).

## Layers

```mermaid
flowchart TB
  subgraph world["world container (moves and scales with the camera)"]
    direction TB
    F[floorLayer: floor tiles]
    P[planSprite: one painted plan image, overview only]
    U[underG: conversation outlines]
    E["entities: furniture + figures,<br/>depth-sorted by zIndex (row)"]
    O[ambient.outdoors: rain/snow outside]
    C[caps: wall tops]
    L[ambient.light: time-of-day light]
    V[ambient.over: weather over windows, pet hearts]
    G[overG: overlays, path hints]
  end
  subgraph hud["hud container (constant screen size)"]
    PW[pawnLayer: figures as pawns when far out]
    RL[roomLayer: room name plates]
    TL[tagLayer: name tags]
  end
  world --> hud
```

Name tags and room plates are drawn in screen space, so they stay readable at any zoom. They come
from a texture atlas (`TagAtlas` in `render/tags.ts`), and `render/labels.ts` keeps labels from
overlapping.

## Levels of detail

`lodAt(tilePx, overviewPx)` in `render/overview.ts` picks one of three levels from the on-screen
size of a tile:

| Level | What is drawn |
|-------|---------------|
| `overview` | The whole office as one plan image, painted at exactly the size it is shown (`paintPlan`). Furniture comes from the detail sprites averaged down to the plan's tile (`render/pieces.ts`, `shrunk` in `world/sprite.ts`), so a piece keeps its colour and shape when you zoom out. People are pawns. Only some name tags are shown. |
| `near` | The detailed world, with names for the people who matter right now |
| `close` | Full detail: everyone's name tag, and names at empty desks |

`LOD_LOOK` lists what each level shows: name tags, desk names, room state as a word or a mark, and
the second line about a running booking.

## Resolution and scaling

- The device pixel ratio is capped at 3, or at 2 on viewports narrower than 640 px
  (`resolutionFor`).
- Antialiasing is off. Sprites are scaled nearest-neighbour, so pixel art stays crisp.

## Sprites

- `render/art.ts` paints avatars, one sheet per outfit, and furniture, one image per catalogue
  variant.
- `render/world/*` paints floors, walls and wall caps, doors, desk kits, plates, marks, shadows,
  light tiles, headsets and the busy-office props.
- Everything is painted once in the **Day** palette, keyed by named colours (`render/palette.ts`).
- **Themes are recolourings.** `render/colourise.ts` maps every pixel's palette key to another
  table: Evening, Plan, or a "quiet" variant of either. Clothing colours are not palette keys; they
  go through the Evening formula as they are.
- UI themes (`light`, `dark`, `contrast`) are separate from the world themes (`day`, `evening`,
  `plan`).
- An `Outfit` (`packages/shared/src/records.ts`) is a set of small integers: body, hair, hair
  colour, top, bottom, top and bottom styles, shoes, hat, glasses, beard.
- Owners can import outfits in bulk from a JSON file (`POST /api/admin/avatars`, format
  `hallway-avatars` version 1, in `packages/shared/src/avatars.ts`). The file describes each
  person's look in words and colours, and the code maps that onto the nearest parts. No picture is
  read or stored.

### Room plates

A room's name plate shows its state (`PlateState` in `apps/client/src/model/world.ts`):

| State | Meaning |
|-------|---------|
| `free` | Nothing booked, nobody inside |
| `soon` | A booking starts within 15 minutes |
| `booked` | A booking is running, but nobody is inside |
| `live` | A Teams meeting or a conversation is running |
| `locked` | The conversation inside is locked |

## Map format

The floor plan is a single JSON file, with the shape `Layout` from `packages/shared/src/grid.ts`.
Which file is read is set by `LAYOUT_PATH`. Two plans ship with the repository:

| File | Used for |
|------|----------|
| `maps/demo.layout.json` | The default map (`DEFAULT_LAYOUT_PATH` = `DEMO_LAYOUT_PATH` in `apps/server/src/config.ts`) and the map of the demo mode ([14](14-demo-mode.md)). An example office with neutral names and no desk owners. |
| `maps/fixtures/test-office.layout.json` | The plan the tests run on (`TEST_LAYOUT_PATH`): the same building, with made-up room names and desk owners, so that desk seeding can be tested |

The shape:

```jsonc
{
  "width": 40, "height": 30,
  "areas": [
    { "id": 1, "kind": "spawn", "x": 2, "y": 2, "w": 4, "h": 3, "role": "entrance" },
    { "id": 2, "kind": "room", "name": "Cedar", "x": 10, "y": 4, "w": 6, "h": 5, "walled": true,
      "doorways": [{ "side": "S", "at": 2, "width": 2 }], "capacity": 6 },
    { "id": 3, "kind": "open", "label": "team", "name": "Garnet", "x": 20, "y": 4, "w": 12, "h": 8 },
    { "id": 4, "kind": "desk", "parent": 3, "x": 21, "y": 5, "w": 2, "h": 2, "owner": "Ada" }
  ],
  "objects": [
    { "id": 1, "v": "desk-basic", "x": 21, "y": 5 }
  ]
}
```

(Illustrative only: the variant id above is made up. Use the ids defined in `catalogue.ts`.)

### Areas

| Field | Meaning |
|-------|---------|
| `id` | A stable numeric id. Saved positions, desks, room-to-mailbox links, bookings and room meetings are all keyed by it. |
| `kind` | `open` (a team space or zone), `room` (meeting room), `desk`, or `spawn` (where people enter) |
| `label` | For `open` areas: `team` or `zone` |
| `x, y, w, h` | Rectangle in tiles |
| `walled` | Draws walls round the area and makes it a **zone** for conversations ([02](02-runtime.md#conversations-groups)) |
| `doorways` | Gaps in the wall: `side` (N/S/E/W), `at` (offset), `width` (default 2) |
| `name`, `formerNames` | Display name, plus older names so that links and settings keyed by name keep working |
| `capacity` | How many people the room was drawn for. Plan data only, not enforced, and stripped from `/api/layout`. |
| `real` | The room also exists physically (a bookable conference room). Stripped from `/api/layout`. |
| `parent` | The enclosing area. Desks sit inside team areas. |
| `owner` | Desks only: a display name until members exist, then a member id |
| `teams` | Marks an open area as a Teams meeting zone, so people standing in it get one shared meeting |
| `role` | What the area is for: `entrance`, `kitchen`, `games`, `sales`, `dev`, `project`, `hallway`, `events`, `outdoor`, `desk`. Ambience and the busy office use roles to place things without hard-coded coordinates. |

### Objects

`{ id, v, x, y, kit? }`. `v` is a variant id from the furniture catalogue
(`packages/shared/src/catalogue.ts`). It has about a hundred variants in the categories Desks,
Seating, Tables, Meeting, Storage, Kitchen, Leisure, Plants, Decor, Outdoor, Seasonal and Office
life. A `Variant` defines:

- its size in tiles (`w`, `h`),
- a `footprint` of blocked tiles (by default the whole rectangle),
- `seats` with the direction a seated person faces,
- `fold`, the pixel row where the piece meets the floor (used for depth sorting),
- `flat` for rugs, which never block and are drawn under everything.

A desk object can carry a `kit` (a `DeskKit` of desktop, chair, tech and items) so that desks look
personal.

### Compiling and validating

`compileFloor(layout)` builds the runtime structure used by pathing, grouping and drawing:

- `wallN` and `wallW` edge bitmaps (one wall per tile edge),
- `blocked` tiles from furniture footprints,
- `zone`: the id of the innermost room or walled desk on each tile,
- spawn tiles, desk seats, and the facing direction of each seat.

`validateLayout` checks:

- unique ids, and areas and objects inside the grid,
- that each parent exists and contains its child,
- that doorways lie on the wall of a walled area,
- that walled areas do not overlap,
- that all object variants are known,
- that no doorway is blocked on its other side,
- that there is a spawn, and every area and every desk seat can be reached from it.

`pnpm map:check` runs `packages/map-tools/src/check.ts` on `maps/demo.layout.json` and on
`maps/fixtures/test-office.layout.json`. For each it validates the layout and prints an ASCII plan.
Then it runs the importer check (below), which is skipped when no floor-plan export exists. CI runs
`pnpm map:check` on every push ([12](12-testing.md#ci)).

### Changing the plan safely

Area ids are the contract. When the plan changes, `apps/server/src/layout-migration.ts` runs at
start:

1. It compares the new areas with the ones stored in the `layout.areas` setting.
2. It moves saved positions and desk assignments that pointed at changed areas.
3. Before writing anything, it takes a `VACUUM INTO` backup ([09](09-data-model.md#backups)).

`layout-legacy.ts` keeps the area list of an older plan so that the migration can map from it. It
is only used when the office runs on the test floor plan (`TEST_LAYOUT_PATH`). With any other map,
no legacy list applies.

## Floor-plan importer

`packages/map-tools/src/gather/` can generate a layout from a text export of a floor plan made in
another virtual-office product. No export is shipped in this repository, so this path is only
useful if you have one of your own. Treat the format as **not verified against any official
specification**: it is whatever the parser expects.

```mermaid
flowchart LR
  X[text export] --> PA[parse.ts]
  PA --> IM[import.ts]
  OV[overrides.ts<br/>hand-written] --> IM
  KI[kits.ts<br/>desk items to DeskKit] --> IM
  IM --> L[maps/office.layout.json<br/>not shipped]
  IM --> R[report: items left out / unknown]
```

- `parse.ts` reads sections for the dimensions (`DIMS`), areas (name, type, parent, rectangle,
  walled flag, doorways, floor and wall styles), names and objects.
- The importer maps area types to `kind`: meeting rooms to `room`, desks to `desk`, team, common
  and public spaces to `open`, and the lobby to `spawn`.
- `overrides.ts` is where a maintainer makes the result their own. The space-specific part
  (`CROP`, `AREAS`, `OWNERS`, `EXTRA_*`) ships as a **neutral example** to fill in for your own
  export. The furniture rules (`RULES`) map the other product's public catalogue and work for any
  space. It holds:
  - a mapping from foreign area names to stable ids (`AREAS`),
  - a crop rectangle (`CROP`),
  - extra areas, doorways and objects,
  - rules that map foreign furniture to catalogue variants,
  - tiles to keep free, and desk owners.
- The export is read from `maps/gather/gather-export.txt`, or from the file `GATHER_EXPORT` names.
- `pnpm map:build` writes the result to `maps/office.layout.json`. That file is not part of the
  repository: to run an office on it, set `LAYOUT_PATH` to it. `import.ts --check`, which is part
  of `pnpm map:check`, regenerates the layout in memory and fails if it differs from the file on
  disk. Without an export it prints a note and succeeds.

Next: [04 · Authentication and sessions](04-auth-sessions.md)
