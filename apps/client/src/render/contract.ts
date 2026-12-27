/**
 * What the rest of the page may ask of the map: the stage, its camera and the world on it. Types
 * only. The implementation is `Stage` in render/stage.ts, which belongs to the stage package;
 * everybody else reaches it through `stage()` of ui/shell and codes against `StageApi`
 *.
 */
import type { CompiledFloor, Layout } from '@vo/shared';
import type { WalkAct } from '../input/taps.ts';

/** How much of the map area chrome covers on each side, in CSS px. The stage centres its subject in what is left. */
export interface Insets { top: number; right: number; bottom: number; left: number }

/** The level of detail, by the size of a tile in CSS px: `overview` under 24, `near` from 24, `close` from 64 (plan 1.6). */
export type Lod = 'overview' | 'near' | 'close';
export const LOD_NEAR_PX = 24, LOD_CLOSE_PX = 64;

/** The three themes of the page. The stage picks the world that goes with each: Day, Evening, Plan. */
export type ThemeName = 'light' | 'dark' | 'contrast';
/** The worlds painted on the map. render/palette.ts of the art package owns the tables and `worldThemeFor(theme)`. */
export type WorldThemeName = 'day' | 'evening' | 'plan';

/** Something on the map the camera can go to, or the page can point at. Areas by their id in the layout, tiles in tiles. */
export type Target =
  | { kind: 'member'; id: string }
  | { kind: 'room'; areaId: number }
  | { kind: 'desk'; areaId: number }
  | { kind: 'tile'; x: number; y: number };

/**
 * The view of the map. `zoom` is the zoom aimed at (screen px per px of the map), `min` how far out
 * it goes, `x` and `y` the point of the map in the middle of the clear area (px of the map),
 * `tile` the size of a tile on screen in CSS px, `k` device px per px of the art, `lod` what follows from `tile`.
 */
export interface View { zoom: number; k: number; tile: number; lod: Lod; x: number; y: number; min: number }

/** The map as the room picker of a booking: which rooms are free at the chosen time (and until when a taken one is), and the one chosen. */
export interface PickerState { rooms: ReadonlyMap<number, { free: boolean; until?: number }>; chosen: number | null }

/** The tone of a ripple above a person. The stage chooses the colour from its tokens. */
export type RippleTone = 'wave' | 'knock' | 'self';

export interface StageApi {
  // ---- as before ----------------------------------------------------------------------------
  /** Brings the map up inside `host`. Rejects where the browser has no WebGL. */
  init(host: HTMLElement): Promise<void>;
  destroy(): void;
  build(layout: Layout, floor: CompiledFloor): void;
  /** Sets the zoom to ease towards. With an anchor (CSS px inside the canvas), the point of the map under it stays where it is. */
  setZoom(z: number, anchor?: { x: number; y: number } | null): void;
  /** One stop in or out. */
  zoomBy(dir: 1 | -1): void;
  /** The whole office in view. The same as `goOverview`. */
  fit(): void;
  /** Where a person's figure stands, in px of the map. Null for someone not on the map. */
  positionOf(id: string): { x: number; y: number } | null;
  /** The same in px of the window, for pointing at it from outside the map. */
  pagePointOf(id: string): { x: number; y: number } | null;
  ripple(id: string, tone: RippleTone): void;
  /** Told whenever the view changed. */
  onView: ((v: View) => void) | null;
  /** A single click on a room: on its name, or anywhere inside it. Nobody walks. */
  onRoom: ((areaId: number) => void) | null;
  /**
   * A single click on a tile (in tiles), and the person standing there, if any, asked first. True when it took the click (an owner
   * choosing a desk): nothing else happens then. Otherwise a click on a person selects them, one in a room opens it (`onRoom`), and
   * one on the open floor closes what was open (`onFloor`). A single click never walks.
   */
  onTile: ((x: number, y: number, memberId: string | null) => boolean | void) | null;
  /** A single click on the open floor, on nobody and in no room: the card is closed already, details of a room should close too. */
  onFloor: (() => void) | null;
  /** A double click (or tap): walk there, running while `run` (Shift held). On what the first click of the two hit. */
  onWalk: ((to: WalkAct, run: boolean) => void) | null;
  /**
   * Asked at a single click that would open something: true when that waits until no second click came (DOUBLE_TAP_MS), because
   * what opens lies over the map (a pane that is not docked, a sheet) where the second click of a double click would land.
   */
  lookWaits: (() => boolean) | null;
  /** Once per frame of the map, with the time of `performance.now()`. */
  onFrame: ((now: number) => void) | null;

  // ---- new ----------------------------------------------------------------------------------
  /** What chrome covers. The stage eases to the new centre (`--vo-duration-pane`), or jumps with `animate: false` and with reduced motion. */
  setInsets(i: Insets, o?: { animate?: boolean }): void;
  /** Picks the world that goes with the theme and reads the overlay tokens again. */
  setTheme(theme: ThemeName): void;
  view(): View;
  lod(): Lod;
  onLod: ((lod: Lod) => void) | null;
  goOverview(): void;
  /** Back to the near view: of the target, or of the person's own figure. */
  goNear(target?: Target): void;
  toggleOverview(): void;
  /** Centres the target in the clear area. `zoom: 'near'` also leaves the overview. */
  focusOn(target: Target, o?: { zoom?: 'keep' | 'near' }): void;
  /** Where the target is on screen, in CSS px of the map area. Null when it is not on the map or out of view. */
  screenOf(target: Target): { x: number; y: number; w: number; h: number } | null;
  setPicker(p: PickerState | null): void;
  /** A click on a room while the picker is on. */
  onPick: ((areaId: number) => void) | null;
  /** A single click on the office pet: its card opens. A second one walks there, as anywhere. */
  onPet: (() => void) | null;
  /** A single click on the entrance door: what it offers, "Feierabend machen?" (docs/architecture/08-presence-end-of-day.md). A second one walks there, as anywhere. */
  onDoor: (() => void) | null;
  /** Where the office pet is on screen, in CSS px of the map area. Null without a pet, or out of view. */
  petScreen(): { x: number; y: number; w: number; h: number } | null;
  /** The look of the map without a connection. */
  setDisconnected(on: boolean): void;
  /** The lights of the first visit, desk by desk in this order of member ids. Resolves when it ended, or was cut short by any input. */
  playLightsOn(order: readonly string[]): Promise<'done' | 'skipped'>;
  /** What the pointer is over, or what has the focus of the map. Null when nothing. */
  onHover: ((t: Target | null) => void) | null;

  // ---- the busy office (docs/architecture/06-aya-busy-office.md) ---------------------------------------------------------------
  /** Something happened: its thing on the map plays. */
  busyPlay(line: import('@vo/shared').BusyLine): void;
  /** The things of the busy office and their texts, in CSS px of the map area. Empty in the overview. */
  busyBoxes(): { id: string; key: string; x: number; y: number; w: number; h: number; text?: string; item?: import('@vo/shared').BusyItem; memberId?: string; fresh?: number; zoom?: number }[];
  /** Where they stand, in tiles. */
  busySites(): Partial<Record<string, { x: number; y: number }>>;
  /** The life of the office (round two), for tests: where its things stand and where each beetle crawls. */
  busyLife(): { sites: Record<string, unknown>; beetles: Record<string, { x: number; y: number }> };
  /** Told after every picture: the boxes may have moved. */
  onBusy: (() => void) | null;
}
