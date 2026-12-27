/**
 * The drawings of the world, as the stage asks for them.
 * Everything is painted by code, once, and kept; a theme is a recolour.
 */
export type { DeskLight, PlateState } from '../../model/world.ts';
export { deskLight, plateState, PLATE_PRIORITY, SOON_MS } from '../../model/world.ts';
export { CHAIR_IN, DESK_LOOKS, FABRICS, deskImages, isQuiet, lampOn, overviewDeskImage, screenOf, stickyNoteImage, type DeskImages, type Fabric, type ScreenState } from './desks.ts';
export {
  BUSY, BUSY_NAMES, DAYLIGHT, EVENT_SLOTS, PHASES, SCOREBOARD_LINES, STAGE_COLOURS, TICKER_ICONS, TICKER_WINDOW, WEATHERS, WEATHER_TINT,
  busyFrameAt, busyImage, busyStrip, phaseOf, pipelineColumns, restState,
  type BusyArt, type BusyLayer, type BusyName, type BusyOptions, type BusyState, type Phase, type TickerIcon, type Weather,
} from './busy.ts';
export { floorBase, floorImage } from './floors.ts';
export { HEADSET_SIT_DY, headsetImage } from './headset.ts';
export { LIGHT_STEPS, LIGHT_TILE, lightImage, type LightOptions } from './light.ts';
export { MARKS, MARK_NAMES, freeDeskTicks, hatchImage, markImage, pipImage, type MarkName } from './marks.ts';
export { PAWN, pawnImage } from './pawns.ts';
export { PLATES, PLATE_DOT, PLATE_STATES, plateImage } from './plates.ts';
export { SLOTS, chairFabric, planOf, styleOf, type Gap, type Material, type Plan, type Style, type WallLook } from './rooms.ts';
export { SHADOWS, SHADOW_FIGURE_ALPHA, shadowImage, type ShadowKind } from './shadows.ts';
export { CAP_H, NAME_FRAME, PLATE, WALL_H, WALL_OUTER_H, doorImage, nameFrame, roomAnchors, wallImages, type RoomAnchors, type WallImages } from './walls.ts';
export { forgetSprites, keptSprites } from './themed.ts';
