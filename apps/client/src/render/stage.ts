// Before Pixi makes its first shader: without it Pixi builds functions with `new Function`, which the office's
// Content-Security-Policy (no 'unsafe-eval', app.ts APP_CSP) refuses.
import 'pixi.js/unsafe-eval';
import { Application, Container, Graphics, Rectangle, Sprite, Texture } from 'pixi.js';
import { CATALOGUE, DEFAULT_TIME_ZONE, entranceDoor, officeFriday, RUN_STEP_MS, STEP_MS, TILE, areaAt, type CompiledFloor, type DeskChair, type DeskKit, type Layout, type LayoutArea, type MemberRecord, type Outfit } from '@vo/shared';
import { formatTime, language, t } from '../i18n/index.ts';
import { DOUBLE_TAP_MS, Taps, lookAct, walkAct, type LookAct, type MapHit, type WalkAct } from '../input/taps.ts';
import { plainWheel, readPinch, readWheel, restStops, restZoom, stepZoom, zoomAbout, DEFAULT_ZOOM, MAX_ZOOM, type Point, type WheelLike, type WheelMemory } from '../input/zoom.ts';
import { shortName, visitorName } from '../model/people.ts';
import { office } from '../net/office.ts';
import { inMeetingOf, roomHasMeeting, teamsCallOf } from '../net/talk.ts';
import { inTeams } from '../net/teamsHost.ts';
import { ui, useUi } from '../store.ts';
import { reducedMotion } from '../ui/kit/motion.ts';
import { deskLight, plateState, type DeskLight, type PlateState } from '../model/world.ts';
import { COL_IDLE, COL_SIT, COL_WALK, FRAME_H, FRAME_W, FURNITURE_TOP, SHEET_COLS, SHEET_SCALE, avatarSheet, hasFront, outfitKey, variantImage } from './art.ts';
import { AmbientLayer } from './ambient/layer.ts';
import { Beats } from './beats.ts';
import { NO_INSETS, clampCam, clearArea, easeOut, mixInsets, overviewTile, overviewWidth, sameInsets, snap, travel, worldOffset, type Clear, type Rect, type Shot } from './camera.ts';
import type { Insets, Lod, PickerState, RippleTone, StageApi, Target, ThemeName, View, WorldThemeName } from './contract.ts';
import { lightsAt, type LightsPhase } from './firstOpen.ts';
import { ContextWatch, figureDirt, LAYOUT_PASSES, atlasSize, beatDraws, moverDirt, nearScreen, openingStep, settleView, themeWork, type OpeningEvent } from './stageState.ts';
import { LABEL_STEP, LabelStack, collapseLabels, type LabelBox, type Obstacle } from './labels.ts';
import { LOD_LOOK, OVERVIEW_SLACK, PLAN_PAD, PLAN_PAWN, PLAN_PAWN_SMALL, lodAt, paintPlan, planFace, planGround, planModel, planPawn, planSize, type DoorLook, type PlanModel, type PlanPad } from './overview.ts';
import { MARK, worldThemeFor } from './palette.ts';
import { BusyLayer, type BusyBox } from './busyLayer.ts';
import type { BusyLine } from '@vo/shared';
import type { SiteId } from '../model/busySites.ts';
import { pickable, pickerKey, pickerLooks, pickerWord } from './picker.ts';
import { PAWN_STILL_MS, ROOM_LABEL_AIR, inTopBand, pawnStands, plateChoice, plateClear, plateFits, plateForms, plateInWindow, plateUnder, platesApart, roomLine, tagInWindow, roomLineText, roomMarks, roomNameShown, roomStateTime, roomWordShown } from './roomLabel.ts';
import { bracketRects, dashRects, groupBox, grow, steppedPath, type Box } from './signals.ts';
import { Shelves, TAG_H, TAG_PAD, TAG_TIP, TagAtlas, measureTag, paintTag, tagKey, type MarkName, type TagSpec } from './tags.ts';
import { defaultMapTokens, readMapTokens, type Colour, type MapTokens } from './tokens.ts';
import {
  CHAIR_IN, HEADSET_SIT_DY, LIGHT_TILE, WALL_OUTER_H, chairFabric, deskImages, doorImage, stickyNoteImage, floorImage, headsetImage, isQuiet, lampOn, lightImage, plateImage,
  roomAnchors, shadowImage, wallImages, type Fabric, type RoomAnchors,
} from './world/index.ts';
import { KIT_RAISE } from './world/desk-kits.ts';

/**
 * People who asked their system for less motion get none that is only for looks: the camera, the
 * zoom and the name tags are where they belong at once instead of gliding there. Walking itself
 * stays, it is what the map shows. Asked every frame, since the setting can change while the page is open.
 */
const still = (): boolean => reducedMotion();

/** A texture of pixel art: scaled without smoothing. One for a canvas, shared by everything that shows it and kept by the renderer. */
function pixelTexture(canvas: HTMLCanvasElement): Texture {
  const tx = Texture.from(canvas);
  tx.source.scaleMode = 'nearest';
  return tx;
}
/** The same for one sprite alone: nobody else has it, so whoever shows it lets it go again (`drop`). */
function ownTexture(canvas: HTMLCanvasElement): Texture {
  const tx = Texture.from(canvas, true);
  tx.source.scaleMode = 'nearest';
  return tx;
}
/** Lets a texture go. With its image on the graphics card when `source` is set: for what belongs to one sprite, or is as large as the map. */
function drop(tx: Texture | null | undefined, source: boolean): void { if (tx && tx !== Texture.EMPTY && !tx.destroyed) tx.destroy(source); }
function fillRects(g: Graphics, rects: readonly Box[], c: Colour, alpha = 1): void {
  if (!rects.length) return;
  for (const r of rects) g.rect(r.x, r.y, r.w, r.h);
  g.fill({ color: c.rgb, alpha: c.alpha * alpha });
}

/** The world beats four times a second (docs/architecture/03-rendering.md): desks, dashes and the idle redraw go by it. */
const BEAT = 250;
/** How far beyond the office the map may be moved, in px of the map. */
const MARGIN = 3 * TILE;
/** The pawn of the overview: its image is 11 by 13 CSS px, and it stands on the middle of its lower edge. */
const PAWN_W = PLAN_PAWN.w, PAWN_H = PLAN_PAWN.h;
/** Below this many CSS px a tile the pawn of 13 by 15 covers its neighbours: the small one stands in. */
const PAWN_MIN_TILE = 9;
const STATUS_MARK: Record<string, MarkName> = { active: 'available', away: 'away', busy: 'dnd', brb: 'brb', offline: 'offline' };
/** The mark for where someone works today, from Aya (tags.ts). */
const AYA_MARK: Record<'office' | 'home' | 'away', MarkName> = { office: 'ayaOffice', home: 'ayaHome', away: 'ayaAway' };

/** A piece of the atlas on the map: a name tag, a room's name. `w` and `h` in CSS px. */
interface Label { sprite: Sprite; key: string; gen: number; w: number; h: number }

interface AvatarView {
  id: string;
  /** The figure of the detail level, the pawn of the overview, the name tag. */
  body: Container; sprite: Sprite; headset: Sprite; pawn: Sprite; pawnKey: string; tag: Label;
  /** The "+n" after the tag, for the tags that were folded into this one. Made when first needed. */
  more: Label | null; folded: number;
  spec: TagSpec; lift: number; step: number;
  /** Where the tag is on screen, when it is shown. */
  tagBox: Rect | null;
  self: boolean; away: boolean; grouped: boolean; outfit: Outfit;
  /** A visitor of a meeting (not a member): drawn, badged, never pointed at. */
  visitor?: boolean;
  /** In a conversation that has an outline on the floor: when this figure moves, the outline does. */
  outlined: boolean;
  px: number; py: number;
  fromX: number; fromY: number; toX: number; toY: number;
  t: number; moving: boolean; running: boolean;
  /** When it last walked or had a step waiting (the time of a frame): the plates make room for it only once it has stood still a while. */
  busyAt: number;
  queue: [number, number][];
  last: [number, number];
  steps: number;
  key: string;
  frames: Texture[][];
}

/** A piece of furniture in a desk area: what it is, so it can be given the look of the desk's light. */
interface DeskThing { sprite: Sprite; v: string; seed: number; seedId: number; layer: 'base' | 'front'; kind: 'desk' | 'chair' | 'thing'; fabric?: Fabric; tucks: boolean; y: number; kit?: DeskKit; chair?: DeskChair }

interface RoomView {
  area: LayoutArea;
  label: Label; line: Label;
  state: PlateState; shown: string;
  /** The label with and without the state as a word, and the booking line. Null: none. */
  plain: TagSpec; bare: TagSpec; worded: TagSpec | null; wordedW: number; lineSpec: TagSpec | null;
  /** What stands in the plan where it is not the room's own label: the bare name of a bay, the name of the lobby as a room's. */
  over: TagSpec | null;
  /** The forms its plate can take in the plan (one line, two, set tight), how wide each is, and which it has now (-1: not chosen yet). */
  forms: { of: string; specs: TagSpec[]; widths: number[] } | null; form: number;
  /** Where the label is on screen, for clicks and for the name tags to keep clear of. */
  box: Rect | null;
  /** In the plan the name does not fit the room and is left out: the room says it when it is pointed at or tapped. */
  nameHidden: boolean;
}

interface Opening {
  /** When the sequence began (`performance.now()`), 0 while the dark plan waits for it. */
  started: number; armedAt: number;
  order: string[]; lit: Set<string>; phase: LightsPhase;
  resolve: ((r: 'done' | 'skipped') => void) | null;
}

declare global { interface Window { __voProbe?: { frames: number; redraws: number; tags: number; texts: number; lod: Lod; zoom: number; figures: number; cam?: unknown; self?: { x: number; y: number } | null; at?: { x: number; y: number } | null; origin?: { x: number; y: number }; world?: WorldThemeName; plans?: number; planMs?: number; builds?: number[]; themeMs?: number; plates?: { id: number; x: number; y: number; w: number; h: number }[]; pet?: { x: number; y: number } | null; hearts?: number; petDraws?: number; windows?: boolean; marks?: Record<string, string[]>; busy?: readonly string[]; life?: { sites: Record<string, unknown>; beetles: Record<string, { x: number; y: number }> } } } }
/** `?probe=1` counts frames and redraws on `window.__voProbe`, for the performance tests. Read when the page loads: the address is tidied up later. */
const PROBE = typeof location !== 'undefined' && /[?&]probe=1/.test(location.search);

export class Stage implements StageApi {
  private app = new Application();
  private host: HTMLElement | null = null;
  private world = new Container();
  /** The detail level: floor, things and figures sorted by depth, the thin walls on top. */
  private floorLayer = new Container();
  private entities = new Container();
  /** What lies on top of everything that stands: the caps of the walls. */
  private caps = new Container();
  /** The light on the floor, between the floor and the furniture: one image for the office, painted again when a lamp goes on or off. */
  private lightSprite: Sprite | null = null;
  private lightOf = '';
  /** The overview: the plan as one image. Its pawns stand in the screen layer, so they keep their size. */
  private planSprite = new Sprite();
  private planCanvas: HTMLCanvasElement | null = null;
  private planOf = '';
  private planPad: PlanPad = { x: PLAN_PAD, y: PLAN_PAD };
  private fitKey = '';
  /** Signals on the floor (outlines of conversations) and around things (brackets, ripples). */
  private underG = new Graphics();
  private overG = new Graphics();
  /** Everything that keeps its size on screen: pawns, names of rooms, name tags. In CSS px of the map area. */
  private hud = new Container();
  private pawnLayer = new Container();
  private roomLayer = new Container();
  private tagLayer = new Container();
  /** The light of the time of day, the weather, the pet (ambient/layer.ts). */
  /** The dog and cat of the plan, hidden while the office pet is out; and whether they are hidden now. */
  private petDecor: Sprite[] = [];
  private petDecorHidden: boolean | null = null;
  private ambient = new AmbientLayer();

  private avatars = new Map<string, AvatarView>();
  private frameCache = new Map<string, Texture[][]>();
  private rooms = new Map<number, RoomView>();
  private statics: Container[] = [];
  /** The textures of the static world that are as large as the map, and the strips cut from one of them: let go when the world is built again. */
  private mapTextures: Texture[] = [];
  private stripTextures: Texture[] = [];
  /** The furniture standing in each desk area, to show the desk's light on. */
  private deskSprites = new Map<number, DeskThing[]>();
  /** What hangs on the walls of each room: the plate beside its door, the leaves that close it while it is locked. */
  private roomDress = new Map<number, { plate: Sprite | null; doors: Sprite[]; shown: string }>();
  private anchors = new Map<number, RoomAnchors>();
  private deskAreas: LayoutArea[] = [];
  private lights = new Map<number, DeskLight>();
  /** The sticky notes of "Feierabend" on the desks of who left today (docs/architecture/08-presence-end-of-day.md), by desk area, with the desk sprite each sits on and the theme it was drawn in. */
  private notes = new Map<number, { sprite: Sprite; on: Sprite; theme: WorldThemeName }>();
  /** Whose desk has the note, by desk area: the desk's tooltip says it. */
  private noteOwners = new Map<number, string>();
  private layout: Layout | null = null;
  private floor: CompiledFloor | null = null;
  private plan: PlanModel | null = null;

  private tok: MapTokens = defaultMapTokens();
  private theme: WorldThemeName = 'day';
  private dpr = 1;
  private atlasCanvas: HTMLCanvasElement | null = null;
  private atlasCtx: CanvasRenderingContext2D | null = null;
  private atlasSource: Texture['source'] | null = null;
  private atlasStale = false;
  private atlasPx = 0;
  private atlas: TagAtlas<TagSpec> | null = null;

  private labelViews: AvatarView[] = [];
  private askedViews: AvatarView[] = [];
  private askedBoxes: LabelBox[] = [];
  private askedKeep: boolean[] = [];
  /** The desks that belong to someone, and the name that stands there while that person is not on the map. */
  private deskNames = new Map<number, { area: LayoutArea; label: Label; spec: TagSpec | null }>();
  private labelStack = new LabelStack();
  private labelsSettling = false;
  private roomBoxes: Obstacle[] = [];

  /** The zoom on screen right now, in CSS px per px of the map. It eases towards `targetZoom`. */
  zoom = DEFAULT_ZOOM;
  targetZoom = DEFAULT_ZOOM;
  /** The zoom of the overview in this window, and the zoom the detail level was at last. */
  private overZoom = 0.3;
  private nearZoom = DEFAULT_ZOOM;
  /** Which of the two views the person asked for. A zoom by hand settles on one of them. */
  private mode: 'over' | 'near' = 'near';
  /** The point of the map in the middle of the clear area. */
  private camX = 0;
  private camY = 0;
  private camReady = false;
  /** The camera follows the own figure until the user moves the map, and again once the figure walks. */
  private follow = true;
  private lastSelf = '';
  private zoomAnchor: Point | null = null;
  /** A zoom set by hand comes to rest on a stop once no more input came for a moment. */
  private zoomIdleAt = 0;
  /** The zoom the map rested at before the movement by hand that is going on. */
  private zoomFrom = DEFAULT_ZOOM;
  /** The opening was cut short on the dark plan, before its sequence began. */
  private openingCut = false;
  /** The room whose name the plan left out and that is pointed at or was tapped: its name shows. */
  private namedRoom: number | null = null;
  /** Which conversations have an outline, and who is in them: another answer draws the signals again. */
  private groupSig = '';
  /** The dashes of the person's own open conversation are on screen: they walk with the beat. */
  private dashes = false;
  /** The graphics context is gone for now: nothing is drawn until it is back. */
  private context = new ContextWatch({ restore: () => this.restored(), fail: () => this.onLost?.() });
  private themeAt = 0;
  private drag: { x: number; y: number; moved: boolean } | null = null;
  private touches = new Map<number, Point>();
  private wheelMemory: WheelMemory = { at: -1e9, pad: false };
  /** A place the camera is on its way to by itself. Any movement of the map by hand ends it. */
  private glide: Point | null = null;
  /** A camera that travels from one shot to another: the two views, the opening. */
  private trip: { from: Shot; to: Shot; t0: number; dur: number; self: boolean } | null = null;
  private insetsNow: Insets = { ...NO_INSETS };
  private insetsTo: Insets = { ...NO_INSETS };
  private insetAnim: { from: Insets; t0: number; dur: number } | null = null;
  private clear: Clear = clearArea(1, 1, NO_INSETS);
  private lastView = '';
  private lastPlace = '';
  private lastLod: Lod = 'close';
  private lodNow: Lod = 'close';

  private picker: PickerState | null = null;
  private pickerBack: 'over' | 'near' = 'near';
  private hover: Target | null = null;
  private opening: Opening | null = null;
  private jumpOver = false;
  private swallowClick = false;
  /** The clicks on the map, to tell a single one (look) from a double one (walk). */
  private taps = new Taps<MapHit>();
  /** A look that waits to see whether the click becomes a double one (`lookWaits`). */
  private lookTimer = 0;
  private frozen = false;
  private effects: { id: string; tone: RippleTone; t0: number }[] = [];
  /** The busy office (docs/architecture/06-aya-busy-office.md): its things among the furniture, what flies, and the boxes the page lays its texts on. */
  private busy: BusyLayer | null = null;
  /** Told after every picture while the busy office is there: the page moves its texts and buttons over the map (`busyBoxes`). */
  onBusy: (() => void) | null = null;
  private beats = new Beats();
  private clock = 0;
  private clockAcc = 0;
  private raf = 0;
  private lastFrame = 0;
  private up = false;
  /** What has to be looked at again before the next picture. */
  private dirty = true;
  private peopleStale = true;
  private overlayStale = true;
  private hudStale = true;
  /** The time of the frame being made. */
  private frameNow = 0;
  /** When a figure that stopped counts as standing, so that a plate makes room for it: the layout is done once more then. Infinity: nobody to wait for. */
  private settleAt = Infinity;
  private planStale = true;
  private roomsStale = true;
  private stops: (() => void)[] = [];
  private probe = PROBE;

  onView: ((v: View) => void) | null = null;
  onRoom: ((areaId: number) => void) | null = null;
  onTile: ((x: number, y: number, memberId: string | null) => boolean | void) | null = null;
  onFloor: (() => void) | null = null;
  onWalk: ((to: WalkAct, run: boolean) => void) | null = null;
  lookWaits: (() => boolean) | null = null;
  onFrame: ((now: number) => void) | null = null;
  onLod: ((lod: Lod) => void) | null = null;
  onPick: ((areaId: number) => void) | null = null;
  /** A single click on the office pet: its card. */
  onPet: (() => void) | null = null;
  onDoor: (() => void) | null = null;
  onHover: ((t: Target | null) => void) | null = null;
  /** The graphics context was lost and did not come back: the map cannot go on. */
  onLost: (() => void) | null = null;

  // ---- coming up and going ----------------------------------------------------------------------

  /** The pixel ratio the map is drawn at: the screen's, at most 3, and at most 2 where the map area is narrow (docs/architecture/03-rendering.md). */
  private resolutionFor(width: number): number { return Math.max(1, Math.min(window.devicePixelRatio || 1, width < 640 ? 2 : 3)); }

  async init(host: HTMLElement): Promise<void> {
    this.host = host;
    this.dpr = this.resolutionFor(host.clientWidth || window.innerWidth);
    // The stage draws on demand: the renderer's own ticker never runs.
    await this.app.init({ resizeTo: host, background: MARK.day.ground, antialias: false, resolution: this.dpr, autoDensity: true, autoStart: false, sharedTicker: false });
    this.app.ticker.stop();
    this.up = true;
    host.appendChild(this.app.canvas);
    this.tok = readMapTokens();
    this.entities.sortableChildren = true;
    this.planSprite.visible = false;
    this.world.addChild(this.floorLayer, this.planSprite, this.underG, this.entities, this.ambient.outdoors, this.caps, this.ambient.light, this.ambient.over, this.overG);
    this.ambient.attach(this.entities);
    // A busy thing at a desk takes the quiet palette while the desk's light is off, like the furniture there.
    this.busy = new BusyLayer(this.entities, still, (x, y) => {
      const area = this.floor ? areaAt(this.floor, x, y) : null;
      return area?.kind === 'desk' && isQuiet(this.lights.get(area.id) ?? 'free');
    }, {
      deskOf: id => office.mirror.member(id)?.deskId ?? null,
      figureOf: id => { const v = this.avatars.get(id); return v ? { x: v.px, y: v.py } : null; },
      peopleIn: areaId => { let n = 0; for (const m of office.mirror.members()) if (m.online && this.floor && areaAt(this.floor, m.x, m.y)?.id === areaId) n++; return n; },
      onSteam: () => window.dispatchEvent(new Event('vo:steam')),
      beat: () => this.clock,
      inView: (x, y) => { const z = this.zoom, wp = this.world.position, sc = this.app.screen; return nearScreen(wp.x + x * z, wp.y + y * z, sc.width, sc.height, 60, 60); },
    });
    this.hud.addChild(this.pawnLayer, this.roomLayer, this.tagLayer);
    this.app.stage.addChild(this.world, this.hud);
    this.makeAtlas();
    this.nearZoom = this.zoom = this.targetZoom = restZoom(DEFAULT_ZOOM, this.dpr);

    const canvas = this.app.canvas;
    canvas.style.touchAction = 'none';
    canvas.addEventListener('pointerdown', ev => {
      if (ev.button !== 0) return;
      if (this.endOpening('skipped')) this.swallowClick = true;
      this.touches.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      canvas.setPointerCapture(ev.pointerId);
      // A second finger makes it a pinch: what the first one began is no click any more.
      this.drag = this.touches.size === 1 ? { x: ev.clientX, y: ev.clientY, moved: false } : this.drag && { ...this.drag, moved: true };
      if (this.touches.size > 1) this.forgetTaps();
    });
    // The second press of a double click would select text on the page beside the map (or the map's own element). It walks instead.
    // Nor does Shift with the first one (Shift runs) extend a selection. The map takes the focus all the same, as a press gives it.
    canvas.addEventListener('mousedown', ev => {
      if (ev.detail <= 1 && !ev.shiftKey) return;
      ev.preventDefault();
      if (this.host && document.activeElement !== this.host) this.host.focus({ preventScroll: true });
    });
    canvas.addEventListener('dblclick', ev => ev.preventDefault());
    canvas.addEventListener('pointermove', ev => {
      const at = this.touches.get(ev.pointerId);
      if (at && this.touches.size === 2) {
        // Two fingers on a touch screen: spreading zooms about the point between them, moving both moves the map.
        const [other] = [...this.touches].filter(([id]) => id !== ev.pointerId).map(([, p]) => p);
        const now = { x: ev.clientX, y: ev.clientY };
        const pinch = readPinch(at, other, now, other);
        at.x = now.x; at.y = now.y;
        this.letGo();
        this.camX -= pinch.dx / this.zoom; this.camY -= pinch.dy / this.zoom;
        this.zoomAt(this.targetZoom * pinch.factor, pinch.x, pinch.y);
        return;
      }
      const d = this.drag;
      if (!d || !at || this.touches.size !== 1) { if (!this.touches.size) this.point(ev); return; }
      at.x = ev.clientX; at.y = ev.clientY;
      const dx = ev.clientX - d.x, dy = ev.clientY - d.y;
      if (!d.moved && Math.hypot(dx, dy) < 5) return;
      // Dragging moves the map and lets go of the figure. A click before it begins no double click with one after.
      d.moved = true; d.x = ev.clientX; d.y = ev.clientY;
      this.forgetTaps();
      this.letGo();
      this.camX -= dx / this.zoom; this.camY -= dy / this.zoom;
      canvas.style.cursor = 'grabbing';
      this.dirty = true;
    });
    const release = (ev: PointerEvent) => {
      if (!this.touches.delete(ev.pointerId)) return;
      const d = this.drag;
      if (this.touches.size) {
        // One finger of a pinch stays down: it goes on moving the map from where it is.
        const [rest] = this.touches.values();
        if (this.touches.size === 1) this.drag = { x: rest.x, y: rest.y, moved: true };
        return;
      }
      this.drag = null;
      canvas.style.cursor = '';
      const swallow = this.swallowClick;
      this.swallowClick = false;
      if (d && !d.moved && ev.type === 'pointerup' && !swallow) this.pointer(ev);
    };
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', release);
    // A release that never arrives (the pointer was taken away by the system, the window lost the focus with a
    // button held) must not leave a finger on the map for ever: it would turn every later touch into a pinch.
    const forget = (id?: number) => {
      if (id === undefined) this.touches.clear(); else if (!this.touches.delete(id)) return;
      if (this.touches.size === 1) { const [rest] = this.touches.values(); this.drag = { x: rest.x, y: rest.y, moved: true }; return; }
      this.drag = null; this.swallowClick = false;
      canvas.style.cursor = '';
      this.dirty = true;
    };
    canvas.addEventListener('lostpointercapture', ev => forget(ev.pointerId));
    const blurred = () => forget();
    window.addEventListener('blur', blurred);
    canvas.addEventListener('pointerleave', () => { this.setHover(null); this.nameRoom(null); });
    // The graphics context can be taken away. The browser is asked to give it back; the renderer takes it up
    // again by itself, and the map then builds anew what it had drawn. Not back in time: the office goes on as a list.
    const lost = (ev: Event) => { ev.preventDefault(); this.context.lose(); };
    const back = () => this.context.restore();
    canvas.addEventListener('webglcontextlost', lost);
    canvas.addEventListener('webglcontextrestored', back);
    // The wait for a lost context counts only while the page is visible: a hidden tab gets nothing back.
    const seen = () => this.context.visible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', seen);
    seen();
    this.stops.push(() => document.removeEventListener('visibilitychange', seen));
    canvas.addEventListener('wheel', ev => {
      // Always, and in a listener that is not passive: otherwise a pinch zooms the whole page (or, in a
      // frame, does nothing at all), and two fingers scroll the page or go back in the history.
      ev.preventDefault();
      this.endOpening('skipped');
      // Inside Teams two fingers zoom: a pinch does not get through to the page there.
      const asked = readWheel(ev as WheelLike, this.wheelMemory, this.app.screen.height, plainWheel(inTeams));
      if (asked.kind === 'zoom') this.zoomAt(this.targetZoom * asked.factor, ev.clientX, ev.clientY);
      else if (asked.dx || asked.dy) {
        // Two fingers on a trackpad move the map.
        this.letGo();
        this.camX += asked.dx / this.zoom; this.camY += asked.dy / this.zoom;
        this.dirty = true;
      }
    }, { passive: false });
    // Safari, and every web view built on it, reports a pinch on a trackpad as a gesture of its own
    // with a scale, and sends no wheel event for it. Without these the page itself is magnified.
    let gestureFrom = 0;
    const gesture = (ev: Event) => {
      ev.preventDefault();
      const g = ev as Event & { scale?: number; clientX?: number; clientY?: number };
      // On a touch screen the same fingers arrive as pointers too, and are read there.
      if (this.touches.size >= 2) { gestureFrom = 0; return; }
      if (ev.type === 'gesturestart') gestureFrom = this.targetZoom;
      else if (gestureFrom && typeof g.scale === 'number' && g.scale > 0) {
        const rect = canvas.getBoundingClientRect();
        this.zoomAt(gestureFrom * g.scale, g.clientX ?? rect.left + rect.width / 2, g.clientY ?? rect.top + rect.height / 2);
      }
      if (ev.type === 'gestureend') gestureFrom = 0;
    };
    for (const type of ['gesturestart', 'gesturechange', 'gestureend']) canvas.addEventListener(type, gesture, { passive: false });

    // Any key ends the opening. What the key means besides is for the controls.
    const key = () => { this.endOpening('skipped'); };
    window.addEventListener('keydown', key, true);
    const resized = () => this.resized();
    this.app.renderer.on('resize', resized);
    window.addEventListener('resize', resized);
    // What the office says changed: people came, went, walked, changed their status.
    const offStore = useUi.subscribe((s, prev) => {
      // The office said something: it is read again, and drawn only if what is read changed the picture.
      if (s.tick !== prev.tick) this.peopleStale = true;
      if (s.selected !== prev.selected) this.peopleStale = this.overlayStale = this.hudStale = this.dirty = true;
      // The first visit begins again or is over: an opening cut short before says nothing about the next one.
      if (s.first !== prev.first) this.openingEvent('replay');
    });
    this.stops.push(() => window.removeEventListener('keydown', key, true), () => window.removeEventListener('resize', resized), () => window.removeEventListener('blur', blurred), () => this.context.stop(), offStore);
    if (this.probe) window.__voProbe = { frames: 0, redraws: 0, tags: 0, texts: 0, lod: this.lodNow, zoom: this.zoom, figures: 0 };
    const loop = (now: number) => {
      if (!this.up) return;
      this.raf = requestAnimationFrame(loop);
      // Put away by Teams: nothing is drawn until it shows the page again.
      if (office.suspended) { this.lastFrame = 0; return; }
      const dt = this.lastFrame ? Math.min(64, now - this.lastFrame) : 16;
      this.lastFrame = now;
      this.frame(dt, now);
    };
    this.raf = requestAnimationFrame(loop);
  }

  /** Safe to call for a map that never came up (no WebGL): there is nothing to take down then. */
  destroy(): void {
    if (!this.up) return;
    this.up = false;
    cancelAnimationFrame(this.raf);
    this.forgetTaps();
    this.ambient.destroy();
    for (const stop of this.stops) stop();
    this.endOpening('skipped');
    // What the map made for itself alone goes with it; what it shares with the renderer's store stays there.
    const lit = this.lightSprite?.texture, pawns = [...this.avatars.values()].map(v => v.pawn.texture), atlas = this.atlasSource;
    this.app.destroy(true, { children: true });
    drop(lit, true);
    for (const tx of pawns) drop(tx, true);
    for (const tx of this.stripTextures) drop(tx, false);
    for (const tx of this.mapTextures) drop(tx, true);
    this.stripTextures = []; this.mapTextures = [];
    this.dropFrames();
    if (atlas && !atlas.destroyed) atlas.destroy();
  }

  /** The window or the screen changed: the pixel ratio may be another one, and everything is laid out again. */
  private resized(): void {
    if (!this.up || !this.host) return;
    const want = this.resolutionFor(this.host.clientWidth);
    if (want !== this.dpr) {
      this.dpr = want;
      this.app.renderer.resize(this.host.clientWidth, this.host.clientHeight, want);
      this.makeAtlas();
      this.nearZoom = restZoom(this.nearZoom, want);
      if (this.mode === 'near') this.targetZoom = this.nearZoom;
    }
    this.dirty = this.hudStale = this.overlayStale = true;
  }

  // ---- the atlas of the tags ---------------------------------------------------------------------

  private makeAtlas(): void {
    // As large as the pixel ratio needs: a screen of ratio 3 would fill the atlas of ratio 2 and empty it over and over.
    const ATLAS = atlasSize(this.dpr);
    if (!this.atlasCanvas || this.atlasPx !== ATLAS) {
      const old = this.atlasSource;
      this.atlasCanvas = document.createElement('canvas');
      this.atlasCanvas.width = this.atlasCanvas.height = this.atlasPx = ATLAS;
      this.atlasCtx = this.atlasCanvas.getContext('2d');
      this.atlasSource = Texture.from(this.atlasCanvas, true).source;
      this.atlasSource.scaleMode = 'nearest';
      // Every label asks again (a new generation) before the next picture; the image of the old atlas is let go.
      old?.destroy();
    }
    const c = this.atlasCtx!, s = this.dpr;
    const before = this.atlas?.generation ?? 0;
    this.atlas = new TagAtlas<TagSpec>(
      new Shelves(ATLAS, ATLAS),
      spec => { const b = measureTag(c, spec, this.tok); return { w: Math.ceil(b.w * s), h: Math.ceil(b.h * s) }; },
      (spec, slot) => { paintTag(c, spec, slot.x, slot.y, s, this.tok); this.atlasStale = true; },
      () => { c.clearRect(0, 0, ATLAS, ATLAS); this.atlasStale = true; },
    );
    // Whoever shows a piece of the old atlas sees a new generation and asks again.
    this.atlas.generation = before + 1;
    c.clearRect(0, 0, ATLAS, ATLAS);
    this.atlasStale = this.hudStale = this.dirty = true;
  }

  private newLabel(parent: Container): Label {
    const sprite = new Sprite();
    sprite.visible = false;
    parent.addChild(sprite);
    return { sprite, key: '', gen: 0, w: 0, h: 0 };
  }
  /** Shows a tag in a label. Asks the atlas only when the tag is another one, or the atlas was emptied since. */
  private setLabel(l: Label, spec: TagSpec): void {
    const atlas = this.atlas!, key = tagKey(spec);
    if (l.key === key && l.gen === atlas.generation) return;
    const before = atlas.generation, slot = atlas.get(key, spec);
    // The atlas was full and has been emptied: every other label has to ask again.
    if (atlas.generation !== before) this.hudStale = true;
    const old = l.sprite.texture;
    l.sprite.texture = new Texture({ source: this.atlasSource!, frame: new Rectangle(slot.x, slot.y, slot.w, slot.h) });
    drop(old, false);
    l.sprite.scale.set(1 / this.dpr);
    l.key = key; l.gen = atlas.generation; l.w = slot.w / this.dpr; l.h = slot.h / this.dpr;
    this.dirty = true;
  }
  private place(l: Label, x: number, y: number): void { l.sprite.visible = true; l.sprite.position.set(snap(x, this.dpr), snap(y, this.dpr)); }

  // ---- the view: zoom, the two levels, the camera -------------------------------------------------

  /** The stops of the detail level in this window: those of the screen that lie clearly above the overview. */
  private detailStops(): number[] {
    const stops = restStops(this.dpr).filter(s => s > this.overZoom * OVERVIEW_SLACK);
    return stops.length ? stops : [MAX_ZOOM];
  }
  private nearStop(): number {
    const stops = this.detailStops();
    return stops.reduce((a, b) => (Math.abs(Math.log(b / this.nearZoom)) < Math.abs(Math.log(a / this.nearZoom)) ? b : a), stops[0]);
  }
  private selfPoint(): Point | null {
    const v = this.avatars.get(office.selfId);
    if (v) return { x: v.px + TILE / 2, y: v.py };
    const me = office.me;
    return me ? { x: me.x * TILE + TILE / 2, y: me.y * TILE } : null;
  }
  /** The middle of the overview: the middle of the building, which the overview shows whole in every window. */
  private overCentre(): Point {
    const h = this.hull();
    return { x: (h.x + h.w / 2) * TILE, y: (h.y + h.h / 2) * TILE };
  }
  /** The building on the map, in tiles: what the overview shows whole. */
  private hull(): { x: number; y: number; w: number; h: number } {
    return this.plan?.hull ?? { x: 0, y: 0, w: this.floor?.width ?? 1, h: this.floor?.height ?? 1 };
  }

  /** Sets the zoom to ease towards. With an anchor, the point of the map under it stays where it is. */
  setZoom(z: number, anchor: { x: number; y: number } | null = null): void {
    this.endOpening('skipped', false);
    this.trip = null; this.jumpOver = false;
    // Where the zoom rested before this movement began: what it comes to rest on depends on which way it went from there.
    if (!this.zoomIdleAt) this.zoomFrom = this.targetZoom;
    this.targetZoom = Math.max(this.overZoom, Math.min(MAX_ZOOM, Number.isFinite(z) ? z : this.nearZoom));
    this.zoomAnchor = anchor;
    this.zoomIdleAt = performance.now() + 100;
    this.dirty = true;
    this.tellView();
  }

  /** The map was moved by hand: the camera lets go of the figure and of where it was going. */
  private letGo(): void { this.follow = false; this.glide = null; this.trip = null; }

  /** Zooms about a point of the window, the pointer or the middle of two fingers: what is under it stays under it. */
  private zoomAt(z: number, clientX: number, clientY: number): void {
    // While the map is the room picker it stays the plan.
    if (this.picker) return;
    const rect = this.app.canvas.getBoundingClientRect();
    this.letGo();
    this.setZoom(z, { x: clientX - rect.left, y: clientY - rect.top });
  }

  /** One stop in or out, for the buttons and the keys. Below the lowest stop of the detail level is the overview. */
  zoomBy(dir: 1 | -1): void {
    if (this.picker || !this.floor) return;
    if (this.mode === 'over') { if (dir > 0) this.goNear(); return; }
    const stops = this.detailStops();
    if (dir < 0 && this.targetZoom <= stops[0] + 0.01) { this.goOverview(); return; }
    this.endOpening('skipped', false);
    this.trip = null; this.jumpOver = false;
    this.nearZoom = this.targetZoom = stepZoom(this.targetZoom, dir, stops[0], stops);
    this.zoomAnchor = null; this.zoomIdleAt = 0; this.dirty = true;
    this.tellView();
  }

  fit(): void { this.goOverview(); }
  goOverview(): void {
    if (!this.floor) return;
    // Asked for while the lights still go on: the opening is over, and the map goes where it was asked to go.
    this.endOpening('skipped', false);
    this.mode = 'over'; this.follow = false; this.glide = null; this.zoomIdleAt = 0;
    this.travelTo({ ...this.overCentre(), zoom: this.overZoom }, this.tok.view, false);
    this.tellView();
  }
  /** Back to the detail level: at the target, or at the person's own figure, which the camera then follows again. */
  goNear(target?: Target): void {
    if (!this.floor || this.picker) return;
    const at = target ? this.pointOf(target) : null, own = !target || (target.kind === 'member' && target.id === office.selfId);
    const to = at ?? this.selfPoint() ?? this.overCentre();
    this.endOpening('skipped', false);
    this.mode = 'near'; this.follow = own; this.glide = null; this.zoomIdleAt = 0;
    this.nearZoom = this.nearStop();
    this.travelTo({ ...to, zoom: this.nearZoom }, this.tok.view, own);
    this.tellView();
  }
  toggleOverview(): void { if (this.mode === 'over') this.goNear(); else this.goOverview(); }

  /** Sends the camera to a shot. With reduced motion, or no time given, it is there at once. */
  private travelTo(to: Shot, dur: number, self: boolean): void {
    this.dirty = true;
    // A jump to the plan that was asked for and not yet made is overtaken by this.
    this.jumpOver = false;
    if (still() || dur <= 1) { this.trip = null; this.camX = to.x; this.camY = to.y; this.zoom = this.targetZoom = to.zoom; this.camReady = true; return; }
    this.trip = { from: { x: this.camX, y: this.camY, zoom: this.zoom }, to, t0: performance.now(), dur, self };
    this.targetZoom = to.zoom;
  }

  focusOn(target: Target, o?: { zoom?: 'keep' | 'near' }): void {
    if (!this.floor) return;
    if (o?.zoom === 'near' && this.mode === 'over' && !this.picker) { this.goNear(target); return; }
    const at = this.pointOf(target);
    if (!at) return;
    this.trip = null;
    if (target.kind === 'member' && target.id === office.selfId && this.mode === 'near') { this.follow = true; this.glide = null; }
    else { this.follow = false; this.glide = at; }
    this.dirty = true;
  }

  setInsets(i: Insets, o?: { animate?: boolean }): void {
    const to = { top: Math.max(0, i.top), right: Math.max(0, i.right), bottom: Math.max(0, i.bottom), left: Math.max(0, i.left) };
    if (sameInsets(to, this.insetsTo)) return;
    this.insetsTo = to;
    if (o?.animate === false || still() || !this.camReady) { this.insetsNow = { ...to }; this.insetAnim = null; }
    else this.insetAnim = { from: { ...this.insetsNow }, t0: performance.now(), dur: this.tok.pane };
    this.dirty = true;
  }

  view(): View {
    const tile = this.targetZoom * TILE;
    return { zoom: this.targetZoom, k: this.targetZoom * this.dpr, tile, lod: this.lod(), x: this.camX, y: this.camY, min: this.overZoom };
  }
  lod(): Lod { return this.mode === 'over' && !this.zoomIdleAt ? 'overview' : lodAt(this.targetZoom * TILE, this.overZoom * TILE); }
  /**
   * Says what the view is now to whoever listens, if it changed. With every frame, and at once when
   * the map is sent somewhere: what stands on the page (the zoom, the level) is never a frame behind
   * what the map was told, so nothing that reads it in between acts on the view of a moment ago.
   */
  private tellView(): void {
    const view = `${Math.round(this.targetZoom * 1000)}|${Math.round(this.camX)}|${Math.round(this.camY)}|${Math.round(this.overZoom * 1000)}|${this.mode}|${this.zoomIdleAt ? 1 : 0}`;
    if (view === this.lastView) return;
    this.lastView = view;
    const v = this.view();
    this.onView?.(v);
    if (v.lod !== this.lastLod) { this.lastLod = v.lod; this.onLod?.(v.lod); }
  }

  /** The point of the map a target is at: the middle of an area, the feet of a figure. */
  private pointOf(target: Target): Point | null {
    if (target.kind === 'member') {
      if (target.id === office.selfId) return this.selfPoint();
      const v = this.avatars.get(target.id);
      return v ? { x: v.px + TILE / 2, y: v.py } : null;
    }
    if (target.kind === 'tile') return { x: (target.x + 0.5) * TILE, y: (target.y + 0.5) * TILE };
    const a = this.floor?.areas.find(x => x.id === target.areaId);
    return a ? { x: (a.x + a.w / 2) * TILE, y: (a.y + a.h / 2) * TILE } : null;
  }
  /** A box of the map on screen, in CSS px of the map area. */
  private boxOnScreen(x: number, y: number, w: number, h: number): Rect {
    return { x: this.world.position.x + x * this.zoom, y: this.world.position.y + y * this.zoom, w: w * this.zoom, h: h * this.zoom };
  }
  /** The figure of a person on screen: the pawn in the overview, the drawn figure otherwise. */
  private figureBox(v: AvatarView): Rect {
    if (this.lodNow === 'overview') { const p = this.pawnAt(v); return { x: p.x - PAWN_W / 2, y: p.y - PAWN_H + 1, w: PAWN_W, h: PAWN_H }; }
    return this.boxOnScreen(v.px + 4, v.py - TILE + 8, TILE - 8, 2 * TILE - 8);
  }
  /** Where a pawn stands on screen: the middle of its lower edge. */
  private pawnAt(v: AvatarView): Point {
    return { x: this.world.position.x + (v.px + TILE / 2) * this.zoom, y: this.world.position.y + (v.py + TILE / 2) * this.zoom + 6 };
  }

  screenOf(target: Target): Rect | null {
    if (!this.floor) return null;
    let box: Rect | null = null;
    if (target.kind === 'member') {
      const v = this.avatars.get(target.id);
      if (!v) return null;
      box = this.figureBox(v);
      // With its name tag, so that what is placed next to a person covers neither.
      if (v.tagBox) { const b = v.tagBox, x0 = Math.min(box.x, b.x), y0 = Math.min(box.y, b.y); box = { x: x0, y: y0, w: Math.max(box.x + box.w, b.x + b.w) - x0, h: Math.max(box.y + box.h, b.y + b.h) - y0 }; }
    } else if (target.kind === 'tile') box = this.boxOnScreen(target.x * TILE, target.y * TILE, TILE, TILE);
    else { const a = this.floor.areas.find(x => x.id === target.areaId); if (a) box = this.boxOnScreen(a.x * TILE, a.y * TILE, a.w * TILE, a.h * TILE); }
    if (!box) return null;
    const s = this.app.screen;
    return box.x + box.w < 0 || box.y + box.h < 0 || box.x > s.width || box.y > s.height ? null : box;
  }

  /** Where the office pet is on screen, in px of the map area. Null without a pet, or out of sight. */
  petScreen(): Rect | null {
    const b = this.ambient.petBox();
    if (!b || this.lodNow === 'overview') return null;
    const box = this.boxOnScreen(b.x, b.y, b.w, b.h), s = this.app.screen;
    return box.x + box.w < 0 || box.y + box.h < 0 || box.x > s.width || box.y > s.height ? null : box;
  }

  /** Where a member's figure stands, in px of the map. */
  positionOf(id: string): { x: number; y: number } | null {
    const v = this.avatars.get(id);
    return v ? { x: v.px + TILE / 2, y: v.py } : null;
  }
  /** The same in px of the window, for pointing at it from outside the map. */
  pagePointOf(id: string): { x: number; y: number } | null {
    const at = this.positionOf(id);
    if (!at) return null;
    const rect = this.app.canvas.getBoundingClientRect();
    return { x: rect.left + this.world.position.x + at.x * this.zoom, y: rect.top + this.world.position.y + at.y * this.zoom };
  }

  // ---- theme, picker, connection -------------------------------------------------------------------

  setTheme(theme: ThemeName): void {
    const was = this.theme, work = themeWork(was, worldThemeFor(theme), !!(this.layout && this.floor));
    this.theme = worldThemeFor(theme);
    this.ambient.setTheme(this.theme);
    this.tok = readMapTokens();
    if (!this.up) return;
    if (this.probe) this.themeAt = performance.now();
    // Every tag is drawn with the tokens of the theme.
    this.makeAtlas();
    // Every sprite comes from the world of the theme: built again only when the world is another one.
    if (was !== this.theme) {
      this.dropFrames();
      for (const v of this.avatars.values()) { v.key = ''; v.pawnKey = ''; }
    }
    if (work.statics) this.buildStatics();
    this.busy?.setTheme(this.theme);
    if (!LOD_LOOK[this.lodNow].plan) this.app.renderer.background.color = MARK[this.theme].ground;
    this.planOf = '';
    this.dirty = this.planStale = this.peopleStale = this.overlayStale = this.hudStale = this.roomsStale = true;
  }

  /** The graphics context is back: the renderer has taken it up again, and everything the map drew into images of its own is made anew. */
  private restored(): void {
    if (!this.up) return;
    this.atlasPx = 0;
    this.makeAtlas();
    this.dropFrames();
    for (const v of this.avatars.values()) { v.key = ''; v.pawnKey = ''; }
    if (this.layout && this.floor) this.buildStatics();
    this.planOf = ''; this.lastPlace = '';
    this.dirty = this.planStale = this.peopleStale = this.overlayStale = this.hudStale = this.roomsStale = true;
  }

  /** Lets the figures of the last world go: their frames, and the sheets they were cut from. */
  private dropFrames(): void {
    for (const frames of this.frameCache.values()) {
      const sheet = frames[0]?.[0]?.source;
      for (const row of frames) for (const tx of row) drop(tx, false);
      if (sheet && !sheet.destroyed) sheet.destroy();
    }
    this.frameCache.clear();
  }

  setPicker(p: PickerState | null): void {
    const was = this.picker, changed = pickerKey(was) !== pickerKey(p) || !!was !== !!p;
    this.picker = p;
    if (p && !was) {
      // The map answers the booking as the plan. Where it came from is where it goes back to.
      this.pickerBack = this.mode;
      if (this.mode !== 'over') this.goOverview();
    } else if (!p && was && this.pickerBack === 'near') this.goNear();
    if (changed) this.planStale = true;
    this.roomsStale = this.overlayStale = this.hudStale = this.dirty = true;
  }

  setDisconnected(on: boolean): void {
    this.frozen = on;
    // The colour goes in three steps: the style sheet does it, on the class (shell.css).
    this.host?.closest('.vo-map')?.classList.toggle('is-disconnected', on);
    this.overlayStale = this.dirty = true;
  }

  // ---- the lights of the first visit -----------------------------------------------------------------

  /** The dark plan, before the sequence: shown from the first picture on, so nothing else flashes up before it. */
  private arm(): void {
    this.opening = { started: 0, armedAt: performance.now(), order: [], lit: new Set(), phase: 'dark', resolve: null };
    this.openingEvent('arm');
    this.mode = 'over'; this.follow = false; this.trip = null; this.glide = null; this.jumpOver = true;
    this.zoomIdleAt = 0; this.targetZoom = this.overZoom;
    this.dirty = this.planStale = this.peopleStale = this.hudStale = this.overlayStale = true;
    this.tellView();
  }

  playLightsOn(order: readonly string[]): Promise<'done' | 'skipped'> {
    if (!this.up || !this.floor) return Promise.resolve('skipped');
    if (this.opening?.started) this.endOpening('skipped');
    // Cut short on the dark plan, before the sequence began: it is over, and does not begin after all.
    if (!this.openingEvent('play').plays) return Promise.resolve('skipped');
    if (still()) {
      // Less motion: the lit plan, standing still. No beats, no travel.
      this.opening = null;
      this.mode = 'over'; this.follow = false; this.trip = null; this.jumpOver = true;
      this.zoomIdleAt = 0; this.targetZoom = this.overZoom;
      this.dirty = this.planStale = this.peopleStale = this.hudStale = this.overlayStale = true;
      this.tellView();
      return Promise.resolve('done');
    }
    if (!this.opening) this.arm();
    const o = this.opening!;
    const here = new Set(office.mirror.members().filter(m => m.online && !m.waiting).map(m => m.id));
    o.order = order.filter(id => here.has(id));
    o.started = performance.now();
    return new Promise(resolve => { o.resolve = resolve; });
  }

  private stepOpening(now: number): void {
    const o = this.opening;
    if (!o) return;
    if (!o.started) {
      // Nobody began the sequence (a dialog was in the way): the plan does not stay dark for ever.
      if (now - o.armedAt > 6000 && ui().first !== 'lights') { this.endOpening('skipped'); this.openingEvent('expire'); }
      return;
    }
    const step = lightsAt(now - o.started, o.order.length, { travelMs: this.tok.camera });
    if (step.on !== o.lit.size) { o.lit = new Set(o.order.slice(0, step.on)); this.planStale = this.peopleStale = this.dirty = true; }
    if (step.phase === o.phase) return;
    o.phase = step.phase;
    this.planStale = this.peopleStale = this.hudStale = this.overlayStale = this.dirty = true;
    if (step.phase === 'travel') {
      const to = this.selfPoint() ?? this.overCentre();
      this.mode = 'near'; this.follow = true; this.nearZoom = this.nearStop();
      this.travelTo({ ...to, zoom: this.nearZoom }, this.tok.camera, true);
      this.tellView();
    } else if (step.phase === 'done') this.endOpening('done');
  }

  /**
   * Ends the opening where it stands and shows the final state. Says whether there was one to end.
   * Cut short, the map goes to the person's own figure, unless whoever ends it sends the map
   * somewhere else (`travel` false).
   */
  private endOpening(result: 'done' | 'skipped', travel = true): boolean {
    const o = this.opening;
    if (!o) return false;
    // Ended on the dark plan, before the sequence was begun: whoever comes to begin it is told that it is over.
    this.openingEvent(result === 'skipped' ? 'cut' : 'end');
    this.opening = null;
    if (result === 'skipped' && travel && this.floor) {
      // Cut short: the map is where the sequence was going, at the person's own figure.
      const to = this.selfPoint() ?? this.overCentre();
      this.mode = 'near'; this.follow = true; this.nearZoom = this.nearStop();
      this.travelTo({ ...to, zoom: this.nearZoom }, 0, true);
    }
    this.dirty = this.planStale = this.peopleStale = this.hudStale = this.overlayStale = true;
    if (travel) this.tellView();
    o.resolve?.(result);
    return true;
  }
  /** What happens to the opening, told to its state (`openingStep`): the stage keeps of it only whether it was cut on the dark plan. */
  private openingEvent(e: OpeningEvent): { plays: boolean } {
    const step = openingStep({ armed: !!this.opening, started: !!this.opening?.started, cut: this.openingCut }, e);
    this.openingCut = step.state.cut;
    return step;
  }
  /** Before the building is lit, only the people whose desk is on already are there. */
  private unlit(): boolean { return !!this.opening && (this.opening.phase === 'dark' || this.opening.phase === 'beats'); }

  // ---- the static world ------------------------------------------------------------------------------

  build(layout: Layout, floor: CompiledFloor): void {
    this.layout = layout; this.floor = floor;
    this.plan = planModel(layout, floor);
    this.deskAreas = floor.areas.filter(a => a.kind === 'desk');
    for (const r of this.rooms.values()) { r.label.sprite.destroy(); r.line.sprite.destroy(); }
    this.rooms.clear();
    for (const d of this.deskNames.values()) d.label.sprite.destroy();
    this.deskNames.clear();
    for (const a of layout.areas) {
      const name = a.name;
      if (!name || !(a.kind === 'room' || a.label === 'team' || a.kind === 'spawn')) continue;
      const kind = a.kind === 'room' ? 'room' : 'team';
      this.rooms.set(a.id, { area: a, label: this.newLabel(this.roomLayer), line: this.newLabel(this.roomLayer), state: 'free', shown: '', plain: { kind, text: name }, bare: { kind, text: name }, worded: null, wordedW: 0, lineSpec: null, box: null, nameHidden: false, forms: null, form: -1, over: a.label === 'team' ? { kind: 'bay', text: name.toLocaleUpperCase() } : a.kind === 'room' ? null : { kind: 'room', text: name } });
    }
    this.buildStatics();
    this.ambient.build(layout, floor);
    this.busy?.build(layout, floor, this.theme);
    // The first visit begins on the dark plan (ui/hints decides that it is one, before the map is up).
    if (ui().first === 'lights' && !still()) this.arm();
    this.planOf = '';
    this.dirty = this.planStale = this.peopleStale = this.overlayStale = this.hudStale = this.roomsStale = true;
  }

  /** The floor, the walls and the furniture of the detail level, in the world of the theme. Figures are left as they are. */
  private buildStatics(): void {
    const layout = this.layout!, floor = this.floor!, theme = this.theme;
    const t0 = this.probe ? performance.now() : 0;
    // The light belongs to this world alone; the floor and the walls of the last world are as large as the map. Their
    // images leave the graphics card with them (the painted canvases are kept: going back to a world paints nothing).
    const lit = this.lightSprite?.texture;
    for (const s of this.statics) s.destroy();
    this.statics = [];
    drop(lit, true);
    this.lightSprite = null;
    for (const tx of this.stripTextures) drop(tx, false);
    for (const tx of this.mapTextures) drop(tx, true);
    this.stripTextures = []; this.mapTextures = [];
    // Not from the renderer's shared store: these are let go with the world, and a texture let go must not be handed out again.
    const map = (canvas: HTMLCanvasElement): Texture => { const tx = ownTexture(canvas); this.mapTextures.push(tx); return tx; };
    this.deskSprites.clear();
    this.roomDress.clear();
    this.anchors.clear();
    const keep = <T extends Container>(c: T, parent: Container): T => { parent.addChild(c); this.statics.push(c); return c; };
    keep(new Sprite(map(floorImage(layout, floor, theme))), this.floorLayer);
    // The light lies on the floor and under everything that stands. Its image has half the resolution of the art.
    const light = this.lightSprite = keep(new Sprite(), this.floorLayer);
    light.scale.set(TILE / LIGHT_TILE);
    this.lightOf = '';

    // The walls: their faces stand on their line and take part in the depth sorting, row by row; the caps lie on top.
    const walls = wallImages(layout, theme), face = map(walls.face).source, fw = walls.face.width, fh = walls.face.height;
    for (let y = 1; y <= floor.height; y++) {
      const top = Math.max(0, y * TILE - WALL_OUTER_H), h = Math.min(fh, y * TILE) - top;
      if (h <= 0) continue;
      const piece = new Texture({ source: face, frame: new Rectangle(0, top, fw, h) });
      this.stripTextures.push(piece);
      const strip = keep(new Sprite(piece), this.entities);
      strip.position.set(0, top);
      strip.zIndex = y * TILE;
    }
    keep(new Sprite(map(walls.cap)), this.caps);

    // On the walls of a room: the plate beside its door, and the leaves that stand in the doorway while it is locked.
    for (const r of roomAnchors(layout)) {
      this.anchors.set(r.areaId, r);
      if (!this.rooms.has(r.areaId) || this.rooms.get(r.areaId)!.area.kind !== 'room') continue;
      let plate: Sprite | null = null;
      if (r.plate) {
        plate = keep(new Sprite(), this.entities);
        plate.position.set(r.plate.x, r.plate.y);
        // Just in front of the wall it hangs on, and behind whoever stands before it.
        plate.zIndex = Math.ceil((r.plate.y + 12) / TILE) * TILE + 0.5;
      }
      const doors: Sprite[] = [];
      for (const d of r.doors) {
        if (!d.horizontal) continue;
        for (let dx = 0; dx < d.w; dx += TILE) {
          const leaf = keep(new Sprite(pixelTexture(doorImage(theme))), this.entities);
          leaf.position.set(d.x + dx, d.y);
          leaf.zIndex = d.y + d.h + 0.5;
          leaf.visible = false;
          doors.push(leaf);
        }
      }
      this.roomDress.set(r.areaId, { plate, doors, shown: '' });
    }

    const desks = floor.objects.filter(o => o.v === 'desk' || o.v === 'standing-desk');
    this.petDecor = [];
    this.petDecorHidden = null;
    for (const o of floor.objects) {
      const v = CATALOGUE[o.v];
      if (!v) continue;
      const seat = (v.seats?.length ?? 0) > 0, chair = o.v.startsWith('chair-'), desk = o.v === 'desk' || o.v === 'standing-desk';
      const at = areaAt(floor, o.x, o.y), area = at?.kind === 'desk' ? at : null;
      const fabric = chair ? chairFabric(layout, o.x, o.y) : undefined;
      // A chair right under a desk is pushed in while nobody is there.
      const tucks = o.v === 'chair-up' && !!area && desks.some(d => d.y === o.y - 1 && o.x >= d.x && o.x < d.x + (CATALOGUE[d.v]?.w ?? 3));
      // The desk of a person is put together as in the Gather space, and the chair at it is the chair of its kit.
      const kit = desk ? o.kit : tucks ? desks.find(d => d.y === o.y - 1 && o.x >= d.x && o.x < d.x + (CATALOGUE[d.v]?.w ?? 3))?.kit : undefined;
      const add = (layer: 'base' | 'front', z: number) => {
        const s = keep(new Sprite(), this.entities);
        s.scale.set(1 / SHEET_SCALE);
        // A desk of a kit stands on a taller canvas, for what rises above its rear edge (desk-kits.ts).
        const top = o.y * TILE - FURNITURE_TOP - (desk && o.v === 'desk' && kit ? KIT_RAISE : 0);
        s.position.set(o.x * TILE, top);
        s.zIndex = z;
        const thing: DeskThing = { sprite: s, v: o.v, seed: o.id >>> 0, seedId: o.id, layer, kind: desk ? 'desk' : chair ? 'chair' : 'thing', fabric, tucks, y: top, ...(desk && kit ? { kit } : {}), ...(chair && kit ? { chair: kit.chair } : {}) };
        if (area) { const list = this.deskSprites.get(area.id) ?? []; list.push(thing); this.deskSprites.set(area.id, list); }
        // The dog and the cat of the plan stand for the office pet: while it is out they are not drawn, it has its bed there.
        if (o.v === 'dog' || o.v === 'cat') this.petDecor.push(s);
        // A desk that is nobody's place, and everything outside a desk: as it stands when nobody is there, in the colours of the day's work.
        this.dress(thing, area ? 'quiet' : desk ? 'free' : 'lit');
      };
      add('base', v.flat ? -1 : seat ? o.y * TILE + 2 : (o.y + v.h) * TILE - 6);
      if (hasFront(o.v)) add('front', (o.y + 1) * TILE + 1);
    }
    this.lights.clear();
    for (const r of this.rooms.values()) r.shown = '';
    this.roomsStale = true;
    // How long each build of the static world took, for the performance tests: one on load, one for every change of theme.
    if (this.probe && window.__voProbe) (window.__voProbe.builds ??= []).push(Math.round((performance.now() - t0) * 10) / 10);
  }

  /** Gives a thing at a desk the look that goes with the desk's light: the desk its screen and lamp, the chair its place and its colours. */
  private dress(t: DeskThing, light: DeskLight): void {
    const theme = this.theme, quiet = isQuiet(light);
    if (t.kind === 'desk' && t.layer === 'base') t.sprite.texture = pixelTexture(deskImages(t.v, t.seed, light, theme, t.kit).back);
    else t.sprite.texture = pixelTexture(variantImage(t.v, t.layer, t.seed, theme, { fabric: t.fabric, quiet: t.kind !== 'thing' && quiet, chair: t.chair }));
    t.sprite.y = t.y + (t.tucks && quiet ? CHAIR_IN : 0);
  }

  /**
   * The sticky note on the desk of someone who left today ("Feierabend"), or none. It comes with the
   * last beat of "Licht aus" (the desk is quiet by then) and goes when they come back or at the night.
   */
  private stickyNote(areaId: number, owner: string | null): void {
    const desk = (this.deskSprites.get(areaId) ?? []).find(t => t.kind === 'desk' && t.layer === 'base');
    let note = this.notes.get(areaId);
    if (note && (!owner || !desk || note.on !== desk.sprite || note.on.destroyed || note.theme !== this.theme)) {
      if (!note.sprite.destroyed) note.sprite.destroy();
      this.notes.delete(areaId); note = undefined; this.dirty = true;
      this.countNotes();
    }
    if ((this.noteOwners.get(areaId) ?? null) !== owner) this.planStale = true;
    if (owner) this.noteOwners.set(areaId, owner); else this.noteOwners.delete(areaId);
    if (!owner || !desk || note) return;
    const sprite = new Sprite(pixelTexture(stickyNoteImage(desk.v, this.theme, desk.kit)));
    sprite.scale.set(1 / SHEET_SCALE);
    sprite.position.set(desk.sprite.x, desk.sprite.y);
    sprite.zIndex = desk.sprite.zIndex + 0.01;
    sprite.label = 'desk-note';
    this.entities.addChild(sprite);
    this.notes.set(areaId, { sprite, on: desk.sprite, theme: this.theme });
    this.dirty = true;
    this.countNotes();
  }
  /** The number of notes on the map as an attribute of the canvas: what a test of the page can read. */
  private countNotes(): void { const n = String(this.notes.size); if (this.app.canvas.dataset.notes !== n) this.app.canvas.dataset.notes = n; }
  /** What the desk under the pointer says, if it has the note: "{name}: Feierabend, bis morgen". */
  private deskTip(tx: number, ty: number): string {
    const floor = this.floor;
    const a = floor ? areaAt(floor, tx, ty) : null;
    const name = a?.kind === 'desk' ? this.noteOwners.get(a.id) : undefined;
    if (!name) return '';
    const friday = officeFriday(office.space?.timeZone || DEFAULT_TIME_ZONE);
    return t(friday ? 'desk.feierabend.monday' : 'desk.feierabend', { name });
  }

  /** Paints the light on the floor again when another set of lamps is on. */
  private lightFloor(): void {
    const sprite = this.lightSprite, layout = this.layout, floor = this.floor;
    if (!sprite || !layout || !floor) return;
    const on: number[] = [];
    for (const [id, list] of this.deskSprites) if (lampOn(this.lights.get(id) ?? 'free')) for (const t of list) if (t.kind === 'desk') on.push(t.seedId);
    const key = `${this.theme}|${on.join()}`;
    if (key === this.lightOf) return;
    this.lightOf = key;
    const old = sprite.texture;
    sprite.texture = ownTexture(lightImage(layout, floor, { theme: this.theme, on }));
    sprite.visible = this.theme !== 'plan';
    drop(old, true);
  }

  // ---- people ---------------------------------------------------------------------------------------

  private framesFor(outfit: Outfit, away: boolean): Texture[][] {
    const key = `${outfitKey(outfit)}|${away ? 1 : 0}`;
    let frames = this.frameCache.get(key);
    if (frames) return frames;
    // Somebody who is away is the same figure from the quiet palette.
    const source = ownTexture(avatarSheet(outfit, this.theme, { quiet: away })).source;
    frames = [];
    for (let dir = 0; dir < 4; dir++) {
      frames.push(Array.from({ length: SHEET_COLS }, (_, col) => new Texture({
        source, frame: new Rectangle(col * FRAME_W * SHEET_SCALE, dir * FRAME_H * SHEET_SCALE, FRAME_W * SHEET_SCALE, FRAME_H * SHEET_SCALE),
      })));
    }
    this.frameCache.set(key, frames);
    return frames;
  }

  private createAvatar(m: MemberRecord): AvatarView {
    const body = new Container();
    const shadow = new Sprite(pixelTexture(shadowImage('figure')));
    shadow.label = 'shadow'; shadow.position.set(10, 58);
    const sprite = new Sprite(), headset = new Sprite();
    sprite.scale.set(1 / SHEET_SCALE);
    headset.visible = false;
    body.addChild(shadow, sprite, headset);
    this.entities.addChild(body);
    const pawn = new Sprite();
    pawn.visible = false;
    this.pawnLayer.addChild(pawn);
    const px = m.x * TILE, py = m.y * TILE;
    return {
      id: m.id, body, sprite, headset, pawn, pawnKey: '', tag: this.newLabel(this.tagLayer), more: null, folded: 0, spec: { kind: 'person', text: '' }, lift: 0, step: 0, tagBox: null,
      self: false, away: false, grouped: false, outfit: m.outfit, outlined: false,
      px, py, fromX: px, fromY: py, toX: px, toY: py, t: 0, moving: false, running: false, busyAt: -Infinity,
      queue: [], last: [m.x, m.y], steps: 0, key: '', frames: [],
    };
  }
  private dropAvatar(v: AvatarView): void {
    const pawn = v.pawn.texture;
    v.body.destroy({ children: true }); v.pawn.destroy();
    // The pawn's image is this person's alone.
    drop(pawn, true);
    for (const l of [v.tag, v.more]) {
      if (!l) continue;
      const tx = l.sprite.texture;
      l.sprite.destroy();
      drop(tx, false);
    }
    this.avatars.delete(v.id);
  }

  /**
   * Reads the office again: who is on the map, what their tags say, which desks are lit. Done when
   * the office said something changed and on the beats of the world clock, not every frame.
   */
  private readPeople(): void {
    const floor = this.floor;
    if (!floor) return;
    const selfId = office.selfId, shown = office.shown(), meetingMarks = shown.meetingMarks, callMarks = shown.callMarks;
    const mine = new Set(office.myGroup()?.memberIds ?? []);
    const unlit = this.unlit(), lit = this.opening?.lit, reduced = still();
    const seen = new Set<string>(), known = new Set<string>(), owners = new Map<number, MemberRecord>();
    // The conversations that have an outline on the floor, and who is in them: the signals are drawn again when that changed.
    const outlined = new Set<string>();
    let sig = '';
    for (const g of office.groups) {
      if (g.roomId != null) continue;
      sig += `${g.memberIds.join()}|${g.locked ? 1 : 0}${g.meeting ? 1 : 0};`;
      for (const id of g.memberIds) outlined.add(id);
    }
    if (sig !== this.groupSig) { this.groupSig = sig; this.overlayStale = true; }
    for (const m of office.mirror.members()) {
      known.add(m.id);
      if (m.waiting && m.id !== selfId) continue;
      if (m.deskId != null) owners.set(m.deskId, m);
      this.beats.note(m.id, m.online, this.clock);
      // An offline person is the state of their desk and nothing else. Someone who just came is a lamp first, then a figure.
      const there = unlit ? m.online && !!lit?.has(m.id) : this.beats.of(m.id, this.clock, reduced).figure;
      if (!there) continue;
      seen.add(m.id);
      let v = this.avatars.get(m.id);
      if (!v) { v = this.createAvatar(m); this.avatars.set(m.id, v); this.hudStale = this.overlayStale = true; }
      if (m.x !== v.last[0] || m.y !== v.last[1]) {
        const jump = Math.abs(m.x - v.last[0]) + Math.abs(m.y - v.last[1]) > 2;
        if (jump) { v.queue = []; v.moving = false; v.px = m.x * TILE; v.py = m.y * TILE; v.key = ''; }
        else v.queue.push([m.x, m.y]);
        v.last = [m.x, m.y];
      }
      // Too far behind: jump.
      if (v.queue.length > 6) { const [x, y] = v.queue[v.queue.length - 1]; v.queue = []; v.moving = false; v.px = x * TILE; v.py = y * TILE; v.key = ''; }
      v.running = m.running;
      v.self = m.id === selfId; v.away = m.status === 'away'; v.grouped = mine.has(m.id); v.outfit = m.outfit; v.outlined = outlined.has(m.id);
      const col = v.moving ? COL_WALK + (v.steps % 4) : m.seated ? COL_SIT : COL_IDLE;
      // Who is in a Teams call wears the headset: everybody Microsoft reports, where the office is told; the person themselves always;
      // and whoever Teams says is on a call, where the office shows calls.
      const call = (!!inMeetingOf(m) && (meetingMarks || v.self)) || (callMarks && !!teamsCallOf(m));
      const key = `${outfitKey(m.outfit)}:${m.dir}:${col}:${v.away ? 1 : 0}:${call ? 1 : 0}`;
      if (key !== v.key) {
        v.key = key; v.frames = this.framesFor(m.outfit, v.away); v.sprite.texture = v.frames[m.dir][col];
        v.headset.visible = call;
        if (call) { v.headset.texture = pixelTexture(headsetImage(m.dir, this.theme)); v.headset.y = m.seated && !v.moving ? HEADSET_SIT_DY : 0; }
        // The plan has no shadows.
        v.body.getChildAt(0).visible = this.theme !== 'plan';
        // Out of sight it is not drawn: the picture is made when the map is moved there. In the plan the picture is the pawn.
        const d = figureDirt({ onScreen: this.inSight(v), overview: this.lodNow === 'overview' });
        if (d.draw) this.dirty = true;
        if (d.hud) this.hudStale = true;
      }
      // A very long name is cut on the map. The lists carry it whole.
      const name = shortName(m.name);
      const trail: MarkName[] = [];
      // Only where the office is told who is inside which meeting. Elsewhere nobody is marked.
      if (meetingMarks && inMeetingOf(m)) trail.push('camera');
      if (m.handRaised) trail.push('hand');
      // Where Aya says the person works today, on every tag that has a status, the own one too. At the overview
      // only the own tag is drawn (LOD_LOOK), so the marks of others go with their tags there.
      if (m.aya) trail.push(AYA_MARK[m.aya.kind]);
      const s = v.spec;
      const text = v.self ? t('people.you', { name }) : name, kind = v.self ? 'self' : 'person', lead = STATUS_MARK[m.status] ?? 'offline';
      if (s.text !== text || s.kind !== kind || s.lead !== lead || (s.trail?.join() ?? '') !== trail.join()) { v.spec = { kind, text, lead, trail }; this.hudStale = true; }
    }
    // Visitors of meetings: a figure with a look of its own for that meeting, a badge and the headset, never a name.
    for (const g of meetingMarks ? office.visitors() : []) {
      const id = `~${g.id}`;
      seen.add(id);
      let v = this.avatars.get(id);
      if (!v) { v = this.createAvatar({ id, x: g.x, y: g.y, outfit: g.outfit } as MemberRecord); v.visitor = true; this.avatars.set(id, v); this.hudStale = this.overlayStale = true; }
      if (g.x !== v.last[0] || g.y !== v.last[1]) { v.queue = []; v.moving = false; v.px = g.x * TILE; v.py = g.y * TILE; v.key = ''; v.last = [g.x, g.y]; }
      v.outfit = g.outfit;
      const col = g.seated ? COL_SIT : COL_IDLE;
      const key = `${outfitKey(g.outfit)}:${g.dir}:${col}:visitor`;
      if (key !== v.key) {
        v.key = key; v.frames = this.framesFor(g.outfit, false); v.sprite.texture = v.frames[g.dir][col];
        v.headset.visible = true;
        v.headset.texture = pixelTexture(headsetImage(g.dir, this.theme)); v.headset.y = g.seated ? HEADSET_SIT_DY : 0;
        v.body.getChildAt(0).visible = this.theme !== 'plan';
        const d = figureDirt({ onScreen: this.inSight(v), overview: this.lodNow === 'overview' });
        if (d.draw) this.dirty = true;
        if (d.hud) this.hudStale = true;
      }
      const text = visitorName(g.n, t as (key: string, params?: Record<string, string | number>) => string);
      if (v.spec.text !== text || v.spec.lead !== 'visitor') { v.spec = { kind: 'person', text, lead: 'visitor', trail: [] }; this.hudStale = true; }
    }
    for (const v of [...this.avatars.values()]) if (!seen.has(v.id)) { this.dropAvatar(v); this.hudStale = this.overlayStale = this.dirty = true; }
    this.beats.keep(known);

    // The light of every desk: from who owns it and where they are.
    let changed = false;
    for (const a of this.deskAreas) {
      const owner = owners.get(a.id) ?? null;
      let light: DeskLight = 'free';
      if (owner) {
        const stage = unlit ? (owner.online && lit?.has(owner.id) ? 2 : 0) : this.beats.of(owner.id, this.clock, reduced).desk;
        light = stage === 2 ? deskLight(a, owner) : stage === 1 ? 'standby' : 'quiet';
        if (light === 'free') light = 'quiet';
      }
      // The desk of someone who is not on the map carries their name.
      const absent = owner && !seen.has(owner.id) ? shortName(owner.name, 16) : '';
      let d = this.deskNames.get(a.id);
      if (absent || d) {
        if (!d) { d = { area: a, label: this.newLabel(this.roomLayer), spec: null }; this.deskNames.set(a.id, d); }
        if ((d.spec?.text ?? '') !== absent) { d.spec = absent ? { kind: 'desk', text: absent } : null; this.hudStale = true; }
      }
      this.stickyNote(a.id, owner && !owner.online && owner.off === 'feierabend' && light === 'quiet' ? owner.name : null);
      if (this.lights.get(a.id) === light) continue;
      this.lights.set(a.id, light); changed = true;
      for (const thing of this.deskSprites.get(a.id) ?? []) this.dress(thing, light);
    }
    this.lightFloor();
    if (changed) this.planStale = this.dirty = true;
  }

  /** Moves a figure along the steps it still has to take. True when it moved. */
  private walk(v: AvatarView, dt: number): boolean {
    if (!v.moving && !v.queue.length) return false;
    let budget = dt;
    while (budget > 0) {
      if (!v.moving) {
        const next = v.queue.shift();
        if (!next) break;
        v.fromX = v.px; v.fromY = v.py; v.toX = next[0] * TILE; v.toY = next[1] * TILE; v.t = 0; v.moving = true;
        // The frame of the walk follows the steps: the figure is looked at again when it sets off and with every step done.
        this.peopleStale = true;
      }
      // A little behind: hurry.
      const duration = (v.running ? RUN_STEP_MS : STEP_MS) / (v.queue.length > 2 ? 2 : 1);
      const need = (1 - v.t) * duration;
      const use = Math.min(budget, need);
      v.t += use / duration;
      budget -= use;
      if (v.t >= 0.999) { v.px = v.toX; v.py = v.toY; v.moving = false; v.steps++; this.peopleStale = true; }
      // Between two tiles a figure stands on whole px of the art.
      else { v.px = Math.round(v.fromX + (v.toX - v.fromX) * v.t); v.py = Math.round(v.fromY + (v.toY - v.fromY) * v.t); }
    }
    return true;
  }
  /** Whether a figure is in the window, or so close to it that its tag still shows. */
  private inSight(v: AvatarView): boolean {
    const z = this.zoom, wp = this.world.position, s = this.app.screen;
    return nearScreen(wp.x + (v.px + TILE / 2) * z, wp.y + v.py * z, s.width, s.height, TILE * z + 120, 2 * TILE * z + 60);
  }

  // ---- rooms ----------------------------------------------------------------------------------------

  /** What stands at each room: its name, its state as a mark and maybe a word, the booking that runs. */
  private readRooms(): void {
    const shown = office.shown(), now = Date.now(), groups = office.groups, c = this.atlasCtx!;
    const words = { noTitle: t('cal.noTitle'), private: t('cal.private'), asked: t('room.asked') };
    for (const [id, r] of this.rooms) {
      const a = r.area;
      let trail: MarkName[] = [], word = '', line = '';
      if (a.kind === 'room') {
        const items = shown.bookings ? office.bookings(id) : [], was = r.state;
        r.state = plateState({ locked: groups.some(g => g.roomId === id && g.locked), meeting: shown.meetingMarks && roomHasMeeting(id, office.space, groups), bookings: items, now });
        if (r.state !== was) this.planStale = true;
        const dress = this.roomDress.get(id);
        if (dress && dress.shown !== r.state) {
          dress.shown = r.state;
          if (dress.plate) dress.plate.texture = pixelTexture(plateImage(r.state, this.theme));
          for (const leaf of dress.doors) leaf.visible = r.state === 'locked';
          this.dirty = true;
        }
        const pick = this.picker ? pickerWord(this.picker, id) : null;
        if (this.picker) {
          // While booking, the room says what it is at the chosen time, and nothing about now.
          if (pick) { word = pick.free ? t('plate.free') : pick.until !== null ? t('plate.booked', { time: formatTime(pick.until) }) : ''; if (!pick.free) trail = ['calendar']; }
        } else {
          trail = roomMarks(r.state, a.real === true);
          const time = roomStateTime(r.state, items, now);
          word = r.state === 'free' ? '' : r.state === 'locked' ? t('plate.locked') : r.state === 'live' ? t('plate.live')
            : time === null ? '' : r.state === 'booked' ? t('plate.booked', { time: formatTime(time) }) : t('plate.soon', { time: formatTime(time) });
          const about = roomLine(items, now, MAX_ZOOM);
          if (about?.current) line = roomLineText(about, formatTime, words, Math.max(6, Math.floor((a.w * TILE - 40) / 6)));
        }
      }
      const key = `${a.name}|${trail.join()}|${word}|${line}|${language()}`;
      if (key === r.shown) continue;
      r.shown = key;
      const kind = a.kind === 'room' ? 'room' : 'team';
      r.plain = { kind, text: a.name ?? '', trail };
      r.worded = word ? { kind, text: a.name ?? '', trail, word } : null;
      r.wordedW = r.worded ? measureTag(c, r.worded, this.tok).w : 0;
      r.lineSpec = line ? { kind: 'line', text: line, trail: r.state === 'live' ? ['camera'] : [] } : null;
      this.hudStale = true;
    }
  }

  // ---- frame ----------------------------------------------------------------------------------------

  private frame(dt: number, now: number): void {
    this.onFrame?.(now);
    // Without a graphics context nothing can be drawn: the office goes on, the map waits.
    if (!this.floor || this.context.lost) return;
    this.clockAcc += dt;
    if (this.clockAcc >= BEAT) {
      this.clockAcc = this.clockAcc % BEAT;
      if (!this.frozen) this.clock++;
      // The idle rate: at rest the office is looked at four times a second. It is drawn only when what was read
      // changed the picture, or when the beat itself moves something (the dashes of the own conversation).
      this.peopleStale = this.roomsStale = true;
      if (beatDraws({ dashes: this.dashes, frozen: this.frozen, still: still() })) this.overlayStale = true;
    }
    this.stepOpening(now);
    this.frameNow = now;
    if (now >= this.settleAt) { this.settleAt = Infinity; this.hudStale = true; }
    if (this.peopleStale) { this.peopleStale = false; this.readPeople(); }
    if (this.roomsStale) { this.roomsStale = false; this.readRooms(); }
    // Figures walk wherever they are; only one in sight, or one that carries a signal, makes a new picture.
    let marks: { selected: string | null; hovered: string | null } | null = null;
    for (const v of this.avatars.values()) {
      let moved = this.walk(v, dt);
      if (moved) v.busyAt = now;
      const y = v.py - TILE;
      if (v.body.x !== v.px || v.body.y !== y) { v.body.position.set(v.px, y); v.body.zIndex = v.py + TILE - 4; moved = true; }
      if (!moved) continue;
      marks ??= { selected: ui().selected, hovered: this.hover?.kind === 'member' ? this.hover.id : null };
      const d = moverDirt({ onScreen: this.inSight(v), marked: v.outlined || v.id === marks.selected || v.id === marks.hovered });
      if (d.draw) this.dirty = true;
      if (d.hud) this.hudStale = true;
      if (d.overlay) this.overlayStale = true;
    }
    if (this.effects.length) this.dirty = this.overlayStale = true;
    // The light of the hour, the weather and the pet: drawn when they changed the picture.
    const space = office.space;
    const petOut = space?.officePet !== false;
    if (this.petDecorHidden !== petOut) { this.petDecorHidden = petOut; for (const d of this.petDecor) d.visible = !petOut; this.dirty = true; }
    if (this.ambient.frame({ ambience: space?.ambience !== false, pet: office.pet(), weather: space?.weather, place: { timeZone: space?.timeZone ?? DEFAULT_TIME_ZONE, sun: space?.sun }, now: Date.now(), frameNow: now, dt, lod: this.lodNow, still: still(), view: { x: -this.world.position.x / this.zoom, y: -this.world.position.y / this.zoom, w: this.app.screen.width / this.zoom, h: this.app.screen.height / this.zoom } })) this.dirty = true;
    if (this.busy) {
      this.busy.setRecord(office.mirror.confirmed.get('busy', 'main') ?? null);
      if (this.busy.step(now)) this.dirty = true;
    }
    this.camera(dt, now);
    this.level();
    // Whatever was found stale is a reason for a picture.
    if (this.hudStale || this.overlayStale || this.atlasStale || (this.planStale && this.lodNow === 'overview')) this.dirty = true;
    if (!this.dirty && !this.labelsSettling) { if (this.probe) window.__voProbe!.frames++; return; }
    if (this.planStale && this.lodNow === 'overview') this.paintPlan();
    if (this.overlayStale) { this.overlayStale = false; this.drawSignals(now); }
    if (this.hudStale || this.labelsSettling) {
      this.hudStale = false;
      // The atlas ran full and was emptied in the middle of the layout: the labels placed before that show
      // pieces that are gone. The layout is done once more at once, not a picture later.
      for (let pass = 0; pass < LAYOUT_PASSES; pass++) {
        const gen = this.atlas!.generation;
        this.layoutHud(pass ? 0 : dt);
        if (this.atlas!.generation === gen) break;
      }
    }
    if (this.atlasStale) { this.atlasStale = false; this.atlasSource!.update(); }
    this.dirty = false;
    this.app.render();
    this.onBusy?.();
    if (this.probe && window.__voProbe && this.busy) { window.__voProbe.busy = [...this.busy.played()]; window.__voProbe.life = this.busyLife(); }
    // How long a change of theme took until its first picture stood, for the performance tests.
    if (this.themeAt) { window.__voProbe!.themeMs = Math.round((performance.now() - this.themeAt) * 10) / 10; this.themeAt = 0; }
    if (this.probe) { const p = window.__voProbe!; p.frames++; p.redraws++; p.tags = this.atlas!.draws; p.lod = this.lodNow; p.zoom = this.zoom; p.figures = this.avatars.size; p.self = this.pagePointOf(office.selfId); const me = office.me; p.at = me ? { x: me.x, y: me.y } : null; p.world = this.theme; p.cam = { x: this.camX, y: this.camY, target: this.targetZoom, over: this.overZoom, near: this.nearZoom, mode: this.mode, clear: this.clear, insets: this.insetsTo, dpr: this.dpr, follow: this.follow }; const at = this.app.canvas.getBoundingClientRect(); p.origin = { x: at.left + this.world.position.x, y: at.top + this.world.position.y }; const pb = this.ambient.petBox(); p.pet = pb ? { x: pb.x + pb.w / 2, y: pb.y + pb.h / 2 } : null; p.hearts = this.ambient.heartCount; p.petDraws = this.ambient.petDraws; p.windows = this.ambient.windowsShown; p.marks = Object.fromEntries([...this.avatars].map(([id, v]) => [id, [...(v.spec.trail ?? [])]])); p.plates = [...this.rooms.values()].filter(r => r.area.kind === 'room' && r.label.sprite.visible).map(r => ({ id: r.area.id, x: at.left + r.label.sprite.x, y: at.top + r.label.sprite.y, w: r.label.w, h: r.label.h })); }
  }

  /** Eases the insets and the zoom, follows the own figure unless the user moved the map, and keeps the office in the clear area. */
  private camera(dt: number, now: number): void {
    const floor = this.floor!;
    const sw = this.app.screen.width, sh = this.app.screen.height;
    if (this.insetAnim) {
      const a = this.insetAnim, p = still() ? 1 : (now - a.t0) / Math.max(1, a.dur);
      this.insetsNow = p >= 1 ? { ...this.insetsTo } : mixInsets(a.from, this.insetsTo, easeOut(p));
      if (p >= 1) this.insetAnim = null;
    }
    const clear = this.clear = clearArea(sw, sh, this.insetsNow);
    // The overview is fitted to where the chrome will be, so its size does not waver while a pane slides in.
    const fit = clearArea(sw, sh, this.insetsTo);
    // What is fitted is the building, with half a tile of its quay on every side: the garden and the water may lie under the chrome.
    const hull = this.hull();
    // Fitted in its width and in its height, in every window: the overview is never cut off and never moved sideways.
    const T = overviewTile(overviewWidth(hull.w, floor.width, sw), hull.h + 1, fit, this.dpr, { air: 8, max: Math.floor(2 * TILE * this.dpr) });
    const overZoom = T / (TILE * this.dpr);
    const fitKey = `${sw}|${sh}|${fit.cx}|${fit.cy}`;
    if (fitKey !== this.fitKey) { this.fitKey = fitKey; this.planStale = true; }
    if (overZoom !== this.overZoom) {
      this.overZoom = overZoom;
      this.planStale = true;
      if (this.mode === 'over' && !this.zoomIdleAt) { if (this.trip) this.trip.to.zoom = overZoom; this.targetZoom = overZoom; }
      else if (this.targetZoom < overZoom) this.targetZoom = overZoom;
    }
    const self = this.selfPoint();
    if (this.jumpOver) {
      // The plan at once, without a way there: the opening, and its end with reduced motion.
      this.jumpOver = false;
      this.zoom = this.targetZoom = overZoom;
      ({ x: this.camX, y: this.camY } = this.overCentre());
      this.camReady = true;
    }

    if (this.trip) {
      const tr = this.trip, p = (now - tr.t0) / tr.dur;
      if (tr.self && self) { tr.to.x = self.x; tr.to.y = self.y; }
      const shot = travel(tr.from, tr.to, easeOut(p));
      this.camX = shot.x; this.camY = shot.y; this.zoom = shot.zoom;
      if (p >= 1) this.trip = null;
    } else {
      // Zoom eases towards its target. Without following, the point under the pointer stays in place.
      if (Math.abs(this.targetZoom - this.zoom) > 0.0005) {
        const next = still() ? this.targetZoom : this.zoom + (this.targetZoom - this.zoom) * (1 - Math.exp(-dt / 70));
        const a = this.follow ? null : this.zoomAnchor;
        if (a) ({ x: this.camX, y: this.camY } = zoomAbout({ x: this.camX, y: this.camY }, this.zoom, next, a.x - clear.cx, a.y - clear.cy));
        this.zoom = next;
      } else this.zoom = this.targetZoom;
      // A zoom set by hand comes to rest: on the plan, or on a whole number of device px per px of the art.
      if (this.zoomIdleAt && now >= this.zoomIdleAt && !this.touches.size) {
        this.zoomIdleAt = 0;
        const to = settleView(this.targetZoom, overZoom, this.dpr, this.zoomFrom, this.mode);
        if (to.entered) { this.follow = false; this.glide = this.overCentre(); }
        this.mode = to.mode; this.targetZoom = to.zoom;
        if (to.mode === 'near') this.nearZoom = to.zoom;
      }
      if (self) {
        const at = `${self.x},${self.y}`;
        // Walking brings the camera back to the figure, in the detail level. The plan stays where it is.
        if (at !== this.lastSelf) { if (this.lastSelf && !this.drag && this.mode === 'near' && !this.opening) this.follow = true; this.lastSelf = at; }
        if (!this.camReady) { this.camX = self.x; this.camY = self.y; this.camReady = true; }
        else if (this.follow && this.mode === 'near') {
          const k = still() ? 1 : 1 - Math.exp(-dt / 110);
          this.camX += (self.x - this.camX) * k; this.camY += (self.y - this.camY) * k;
          if (Math.abs(self.x - this.camX) < 0.05 && Math.abs(self.y - this.camY) < 0.05) { this.camX = self.x; this.camY = self.y; }
        }
      }
      if (this.glide && !this.follow) {
        const k = still() ? 1 : 1 - Math.exp(-dt / 110), g = this.glide;
        this.camX += (g.x - this.camX) * k; this.camY += (g.y - this.camY) * k;
        if (Math.hypot(g.x - this.camX, g.y - this.camY) < 0.5) { this.camX = g.x; this.camY = g.y; this.glide = null; }
      } else this.glide = null;
    }

    const mw = floor.width * TILE, mh = floor.height * TILE, z = this.zoom;
    if (this.mode === 'over' && !this.trip) {
      // The plan is kept by its building: centred where it fits, moved along it where it does not.
      const h = this.hull(), hx = (h.x - 0.5) * TILE, hy = (h.y - 0.5) * TILE;
      const c = clampCam({ x: this.camX - hx, y: this.camY - hy }, z, (h.w + 1) * TILE, (h.h + 1) * TILE, clear, 0);
      this.camX = c.x + hx; this.camY = c.y + hy;
    } else ({ x: this.camX, y: this.camY } = clampCam({ x: this.camX, y: this.camY }, z, mw, mh, clear, MARGIN));
    const off = worldOffset({ x: this.camX, y: this.camY }, z, clear, this.dpr);
    const place = `${z}|${off.x}|${off.y}|${sw}|${sh}`;
    if (place !== this.lastPlace) {
      this.lastPlace = place;
      this.world.scale.set(z);
      this.world.position.set(off.x, off.y);
      // In the overview the lines of the signals are measured in px of the screen: another zoom, another width.
      // In the detail level the walking dashes count only while they are in the window: looked at again where the window is now.
      this.dirty = this.hudStale = this.overlayStale = true;
    }
    this.tellView();
  }

  /** Shows the level that goes with the zoom on screen: the plan or the detailed world, never both, and no fade between them. */
  private level(): void {
    const lod = lodAt(this.zoom * TILE, this.overZoom * TILE);
    const plan = LOD_LOOK[lod].plan;
    if (lod === this.lodNow && this.planSprite.visible === plan) return;
    this.lodNow = lod;
    this.planSprite.visible = plan;
    this.floorLayer.visible = this.entities.visible = this.caps.visible = !plan;
    this.pawnLayer.visible = plan;
    // The ground around the building: the plan's quiet water, the world's own in the detail level.
    this.app.renderer.background.color = plan ? planGround(this.planTheme()) : MARK[this.theme].ground;
    this.dirty = this.hudStale = this.overlayStale = true;
    if (plan) this.planStale = true;
  }

  /** The world the plan is painted in. The opening always begins in the Evening, whatever the theme: the building is dark, then its lights come on. */
  private planTheme(): WorldThemeName { return this.unlit() ? 'evening' : this.theme; }

  private paintPlan(): void {
    const m = this.plan;
    if (!m) return;
    this.planStale = false;
    const T = Math.round(this.overZoom * TILE * this.dpr), u = Math.max(1, Math.round(this.dpr)), theme = this.planTheme();
    const pad = this.planPad = this.padOf(m, T);
    const size = planSize(m, T, pad);
    if (!this.planCanvas) this.planCanvas = document.createElement('canvas');
    const cv = this.planCanvas;
    const sized = `${size.w}x${size.h}`;
    if (sized !== this.planOf) {
      this.planOf = sized;
      cv.width = size.w; cv.height = size.h;
      const old = this.planSprite.texture;
      // A canvas of another size is another texture: the old one is let go.
      if (old && old !== Texture.EMPTY) old.destroy(true);
      this.planSprite.texture = Texture.from(cv, true);
      this.planSprite.texture.source.scaleMode = 'nearest';
    }
    const doors = new Map<number, DoorLook>();
    for (const [id, r] of this.rooms) if (r.area.kind === 'room') doors.set(id, r.state === 'locked' ? 'locked' : r.state === 'soon' ? 'soon' : r.state === 'free' ? 'free' : 'busy');
    const t0 = this.probe ? performance.now() : 0;
    paintPlan(cv.getContext('2d')!, m, T, u, theme, { lights: this.lights, veil: this.unlit() ? 1 : 0, picker: pickerLooks(this.picker), doors, pad, notes: new Set(this.noteOwners.keys()) });
    // How often the plan was painted and how long the last time took, for the performance tests.
    if (this.probe) { const p = window.__voProbe!; p.plans = (p.plans ?? 0) + 1; p.planMs = Math.round((performance.now() - t0) * 10) / 10; }
    this.planSprite.texture.source.update();
    // One px of the plan is one px of the device while the map rests in the overview.
    this.planSprite.scale.set(TILE / T);
    this.planSprite.position.set(-pad.x * TILE, -pad.y * TILE);
    this.app.renderer.background.color = planGround(theme);
    this.dirty = true;
  }

  /**
   * How much water the plan carries around the map, in tiles: enough to fill the window wherever the
   * chrome puts the building, and a window's width where the plan is moved sideways.
   */
  private padOf(m: PlanModel, T: number): PlanPad {
    const sw = this.app.screen.width, sh = this.app.screen.height, t = T / this.dpr, h = this.hull();
    const cx = h.x + h.w / 2, cy = h.y + h.h / 2;
    let x = PLAN_PAD, y = PLAN_PAD;
    for (const c of [this.clear, clearArea(sw, sh, this.insetsTo)]) {
      x = Math.max(x, Math.ceil(c.cx / t - cx) + 1, Math.ceil((sw - c.cx) / t - (m.w - cx)) + 1);
      y = Math.max(y, Math.ceil(c.cy / t - cy) + 1, Math.ceil((sh - c.cy) / t - (m.h - cy)) + 1);
    }
    if ((h.w + 1) * t > this.clear.w) x = Math.max(x, Math.ceil(sw / t));
    // Never a canvas a device could refuse.
    const most = (len: number): number => Math.max(PLAN_PAD, Math.floor((8192 / T - len) / 2));
    return { x: Math.min(x, most(m.w)), y: Math.min(y, most(m.h)) };
  }

  // ---- signals: outlines, brackets, ripples ------------------------------------------------------------

  private drawSignals(now: number): void {
    const tok = this.tok, over = this.lodNow === 'overview';
    // A px of the art in the detail level; a px of the screen in the overview.
    const q = over ? 1 / this.zoom : 1;
    const under = this.underG.clear(), top = this.overG.clear();
    this.dashes = false;
    if (!this.unlit() && !this.picker) {
      const selfId = office.selfId;
      for (const g of office.groups) {
        // Rooms need no outline: the walls say it.
        if (g.roomId != null) continue;
        const tiles: Point[] = [];
        for (const id of g.memberIds) { const v = this.avatars.get(id); if (v) tiles.push({ x: v.px, y: v.py }); }
        const box = groupBox(tiles, TILE);
        if (!box) continue;
        const own = g.memberIds.includes(selfId), solid = g.locked || g.meeting;
        const colour = g.meeting ? tok.meeting : own ? tok.signal : tok.other;
        if (over) {
          const th = 2 * q, b = grow(box, 2 * q);
          const sides = (bx: Box, w: number): Box[] => [{ x: bx.x, y: bx.y, w: bx.w, h: w }, { x: bx.x, y: bx.y + bx.h - w, w: bx.w, h: w }, { x: bx.x, y: bx.y, w, h: bx.h }, { x: bx.x + bx.w - w, y: bx.y, w, h: bx.h }];
          if (own) fillRects(under, sides(grow(b, q), th + 2 * q), tok.signalKey);
          fillRects(under, sides(b, th), colour);
          continue;
        }
        const path = steppedPath(box, 4), th = own ? 2 : 1;
        if (own) {
          if (!solid) under.rect(box.x + 4, box.y + 4, box.w - 8, box.h - 8).fill({ color: tok.signal.rgb, alpha: 0.08 });
          // The dashes of the own outline walk, one px a beat. Other people's stand still.
          const phase = solid || this.frozen || still() ? 0 : -(this.clock % 8);
          // They are a reason for a picture on every beat only while some of the outline is in the window.
          if (!solid) { const z = this.zoom, wp = this.world.position, sc = this.app.screen; const x0 = wp.x + box.x * z, y0 = wp.y + box.y * z; if (x0 < sc.width && y0 < sc.height && x0 + box.w * z > 0 && y0 + box.h * z > 0) this.dashes = true; }
          fillRects(under, dashRects(steppedPath(grow(box, 1), 4), th + 2, 4, solid ? 0 : 4, phase), tok.signalKey);
          fillRects(under, dashRects(path, th, 4, solid ? 0 : 4, phase), colour);
        } else fillRects(under, dashRects(path, th, 4, solid ? 0 : 4), colour);
      }
    }
    const brackets = (b: Box, len: number, th: number, colour: Colour): void => {
      fillRects(top, bracketRects(grow(b, q), len + 2 * q, th + 2 * q), tok.signalKey);
      fillRects(top, bracketRects(b, len, th, ), colour);
    };
    const around = (target: Target, th: number, colour: Colour): void => {
      if (target.kind === 'member') {
        const v = this.avatars.get(target.id);
        if (!v) return;
        if (over) { const p = { x: v.px + TILE / 2, y: v.py + TILE / 2 + 6 * q }; brackets({ x: p.x - 9 * q, y: p.y - 16 * q, w: 18 * q, h: 19 * q }, 5 * q, th * q, colour); }
        else brackets({ x: v.px + 5, y: v.py - 26, w: 22, h: 56 }, 6, th, colour);
        return;
      }
      const a = target.kind === 'tile' ? { x: target.x, y: target.y, w: 1, h: 1 } : this.floor!.areas.find(x => x.id === target.areaId);
      if (a) brackets({ x: a.x * TILE + 3 * q, y: a.y * TILE + 3 * q, w: a.w * TILE - 6 * q, h: a.h * TILE - 6 * q }, 7 * q, th * q, colour);
    };
    if (this.picker) {
      if (this.hover?.kind === 'room' && this.hover.areaId !== this.picker.chosen) around(this.hover, 1, tok.other);
      if (this.picker.chosen !== null) around({ kind: 'room', areaId: this.picker.chosen }, 2, tok.signal);
    } else if (!this.unlit()) {
      const selected = ui().selected;
      if (this.hover && !(this.hover.kind === 'member' && this.hover.id === selected)) around(this.hover, 2, tok.signal);
      if (selected) around({ kind: 'member', id: selected }, 2, tok.signal);
    }
    // A wave or a knock: brackets around the figure that step outwards. With less motion they stand still.
    const calm = still();
    this.effects = this.effects.filter(e => now - e.t0 < (calm ? 1200 : 600));
    for (const e of this.effects) {
      const v = this.avatars.get(e.id);
      if (!v) continue;
      const stepOut = calm ? 1 : Math.floor((now - e.t0) / 150) % 4, r = (4 + 4 * stepOut) * (over ? q : 1);
      const base = over ? { x: v.px + TILE / 2 - 9 * q, y: v.py + TILE / 2 - 10 * q, w: 18 * q, h: 19 * q } : { x: v.px + 5, y: v.py - 26, w: 22, h: 56 };
      brackets(grow(base, r), 6 * q, 2 * q, e.tone === 'knock' ? tok.away : tok.signal);
    }
  }

  /** Something happened in the busy office: its thing on the map plays (the gong strikes, confetti falls, the bell rings). */
  busyPlay(line: BusyLine): void { this.busy?.play(line); this.dirty = true; }
  /** The boxes of the busy office in CSS px of the map area, with the text each carries. Empty in the overview, where the busy office is not shown. */
  busyBoxes(): BusyBox[] {
    if (!this.busy || this.lodNow === 'overview') return [];
    return this.busy.boxes().map(b => { const on = this.boxOnScreen(b.x, b.y, b.w, b.h); return { ...b, ...on, zoom: b.w ? on.w / b.w : 1 }; });
  }
  /** The life of the office for tests: where its things stand (tiles) and where each beetle crawls (px of the map). */
  busyLife(): { sites: Record<string, unknown>; beetles: Record<string, { x: number; y: number }> } {
    const l = this.busy?.siteMap()?.life;
    return { sites: l ? { ...l, desks: Object.fromEntries(l.desks) } : {}, beetles: this.busy?.beetleHomes() ?? {} };
  }
  /** Where the things of the busy office stand, in tiles (for tests and the list view). */
  busySites(): Partial<Record<SiteId, { x: number; y: number }>> {
    const s = this.busy?.siteMap()?.sites ?? {};
    return Object.fromEntries(Object.entries(s).map(([k, v]) => [k, { x: v!.x, y: v!.y }]));
  }

  /** A short signal around a member, for waves and knocks. */
  ripple(id: string, tone: RippleTone): void {
    if (!this.avatars.has(id)) return;
    this.effects.push({ id, tone, t0: performance.now() });
    this.dirty = this.overlayStale = true;
  }

  // ---- the screen layer: pawns, names of rooms, name tags -------------------------------------------------

  private layoutHud(dt: number): void {
    const z = this.zoom, wp = this.world.position, look = LOD_LOOK[this.lodNow], over = look.plan, s = this.app.screen;
    const unlit = this.unlit(), u = Math.max(1, Math.round(this.dpr));

    // Rooms: at the corner in the plan, on the wall above the room otherwise.
    this.roomBoxes.length = 0;
    // The desks that are lit, on screen: in the plan no name lies on one.
    const litBoxes: Obstacle[] = [];
    if (over && this.plan) for (const d of this.plan.desks) { if (lampOn(this.lights.get(d.id) ?? 'free')) litBoxes.push({ x: wp.x + d.x * TILE * z, y: wp.y + d.y * TILE * z, w: d.w * TILE * z, h: TILE * z }); }
    const top = this.hull().y;
    if (!over) this.namedRoom = null;
    // The plates of the plan, in the order in which they win where two would lie on each other: the room pointed at first.
    const plates: RoomView[] = [];
    // The pawns of the people who stand (one that walks by does not push a plate about).
    // Only one that has stood still a while: someone walking stops for a moment between two steps. Who has just stopped is looked at again once that while is over.
    const pawnBoxes: Rect[] = [], now = this.frameNow;
    this.settleAt = Infinity;
    if (over && !unlit) for (const v of this.avatars.values()) {
      if (v.moving) continue;
      if (!pawnStands(v.busyAt, now)) { this.settleAt = Math.min(this.settleAt, v.busyAt + PAWN_STILL_MS); continue; }
      const p = this.pawnAt(v); pawnBoxes.push({ x: p.x - PAWN_W / 2, y: p.y - PAWN_H + 1, w: PAWN_W, h: PAWN_H });
    }
    for (const r of this.rooms.values()) {
      const a = r.area, roomPx = a.w * TILE * z, team = a.kind !== 'room', left = wp.x + a.x * TILE * z;
      let x: number, y: number, fits: boolean, second: TagSpec | null = null;
      r.nameHidden = false;
      if (over) {
        // The plan names a room where the name fits it: with the state as a word where both fit, else with its mark, else alone. A bay has its name small and bare.
        const bay = a.label === 'team', worded = !bay && !!r.worded && r.wordedW <= roomPx - ROOM_LABEL_AIR;
        const base = r.over ?? r.plain;
        let snug = false;
        if (worded || base.kind !== 'room') {
          this.setLabel(r.label, worded ? r.worded! : base);
          r.nameHidden = !plateFits(r.label.w, roomPx);
        } else {
          // A name wider than its room goes on two lines, then is set tight, then both: decided anew from the room as it is now.
          const of = tagKey(base);
          if (r.forms?.of !== of) { const specs = plateForms(base); r.forms = { of, specs, widths: specs.map(sp => measureTag(this.atlasCtx!, sp, this.tok).w) }; r.form = -1; }
          ({ form: r.form, snug } = plateChoice(r.forms.widths, roomPx));
          // In no form: left out. It would lie on the next room, or run out of the window. The room says its name, in full, when it is pointed at or tapped.
          r.nameHidden = r.form >= r.forms.specs.length;
          this.setLabel(r.label, r.nameHidden ? r.bare : r.forms.specs[r.form]);
        }
        const asked = r.nameHidden && this.namedRoom === a.id;
        // While booking, the word is the answer the person looks for: where it does not fit beside the name it stands under it.
        if (this.picker && !worded && !r.nameHidden && r.worded?.word) second = { kind: 'room', text: r.worded.word };
        // Under the face of the north wall, which is the room's flag and stays in sight.
        const face = Math.ceil(planFace(z * TILE * this.dpr, a.y === top) / this.dpr);
        // A bay's name stands above its rug like a caption, clear of the desks on it.
        x = snug ? left + Math.floor((roomPx - r.label.w) / 2) : left + (bay ? 1 : 4); y = wp.y + a.y * TILE * z + (bay ? -r.label.h : face + 3);
        // Not on a lit desk, and not on the table of the room: in a small room the plate stands on the wall above it.
        const tables = bay || !this.plan ? [] : this.plan.tables.filter(t => t.x >= a.x && t.y >= a.y && t.x + t.w <= a.x + a.w && t.y + t.h <= a.y + a.h)
          .map(t => ({ x: wp.x + t.x * TILE * z, y: wp.y + t.y * TILE * z, w: t.w * TILE * z, h: t.h * TILE * z }));
        // Nor on someone who stands right under the wall: the plate then stands on the wall, like above a table.
        const pawns = bay || !pawnBoxes.length ? pawnBoxes : inTopBand(pawnBoxes, { x: left, w: roomPx, top: wp.y + a.y * TILE * z - r.label.h - 1, bottom: y + r.label.h });
        y = plateClear({ x, y, w: r.label.w, h: r.label.h }, bay ? litBoxes : tables.concat(litBoxes, pawns));
        if (asked) x = plateInWindow(x, r.label.w, s.width);
        fits = !(team && unlit) && (!r.nameHidden || asked);
        if (fits) { if (asked) plates.unshift(r); else plates.push(r); }
      } else {
        const worded = !!r.worded && roomWordShown({ overview: false, withWord: r.wordedW, roomPx });
        this.setLabel(r.label, worded ? r.worded! : r.plain);
        // A room too narrow for its name and its marks keeps the name.
        if (!roomNameShown(r.label.w, roomPx) && r.plain.trail?.length) this.setLabel(r.label, r.bare);
        // In the detail level the name of a room hangs where the wall has its frame for it.
        const frame = team ? null : this.anchors.get(a.id)?.name ?? null;
        x = frame ? Math.max(left + 4, Math.min(wp.x + frame.x * z, left + roomPx - 4 - r.label.w)) : left + 8;
        y = team ? wp.y + a.y * TILE * z + 4 : frame ? wp.y + (frame.y + frame.h / 2) * z - r.label.h / 2 : wp.y + (a.y * TILE - 9) * z - r.label.h / 2;
        fits = roomNameShown(r.label.w, roomPx) && !(team && (unlit || this.picker));
      }
      const on = fits && x + r.label.w > 0 && y + r.label.h > 0 && x < s.width && y < s.height;
      r.label.sprite.visible = on; r.line.sprite.visible = false;
      r.box = null;
      if (!on) continue;
      this.place(r.label, x, y);
      // What a click on the name hits is at least 24 px high.
      r.box = { x, y: y - Math.max(0, (24 - r.label.h) / 2), w: r.label.w, h: Math.max(24, r.label.h) };
      let h = r.label.h;
      if (second) { this.setLabel(r.line, second); if (plateFits(r.line.w, roomPx)) { this.place(r.line, x, y + r.label.h - 1); h += r.line.h - 1; } }
      else if (r.lineSpec && look.bookingLine && !this.picker) {
        this.setLabel(r.line, r.lineSpec);
        if (r.line.w <= roomPx - 8) { this.place(r.line, x, y + r.label.h + 1); h += r.line.h + 1; }
      }
      this.roomBoxes.push({ x, y, w: Math.max(r.label.w, r.line.sprite.visible ? r.line.w : 0), h });
    }
    // No plate of the plan lies on another: the later one goes, and its room says its name when it is pointed at.
    if (over && plates.length > 1) {
      const shown = plates.filter(r => r.box), stay = platesApart(shown.map(r => ({ x: r.box!.x, y: r.label.sprite.y, w: r.label.w, h: r.label.h })));
      let gone = false;
      shown.forEach((r, i) => {
        if (stay[i]) return;
        r.label.sprite.visible = r.line.sprite.visible = false; r.box = null; r.nameHidden = gone = true;
      });
      // What the name tags keep clear of is what still shows.
      if (gone) { this.roomBoxes.length = 0; for (const r of this.rooms.values()) if (r.box) this.roomBoxes.push({ x: r.box.x, y: r.label.sprite.y, w: Math.max(r.label.w, r.line.sprite.visible ? r.line.w : 0), h: r.label.h + (r.line.sprite.visible ? r.line.h : 0) }); }
    }

    // People: the pawn in the plan, and the tag of whoever has one at this level.
    const views = this.labelViews, stack = this.labelStack, selected = ui().selected;
    const hovered = this.hover?.kind === 'member' ? this.hover.id : null;
    const own = this.avatars.get(office.selfId);
    const asked = this.askedViews, askedBoxes = this.askedBoxes, kept = this.askedKeep;
    asked.length = askedBoxes.length = kept.length = 0;
    const hide = (v: AvatarView): void => { v.tag.sprite.visible = false; if (v.more) v.more.sprite.visible = false; v.tagBox = null; v.lift = 0; v.folded = 0; };
    const small = z * TILE < PAWN_MIN_TILE, pawn = small ? PLAN_PAWN_SMALL : PLAN_PAWN;
    const each = (v: AvatarView): void => {
      const foot = this.pawnAt(v);
      if (over) {
        const key = `${v.outfit.body}.${v.outfit.top}.${v.outfit.hairColor}.${v.outfit.bottom}|${this.planTheme()}|${v.away}|${v.self}|${u}|${small}`;
        if (key !== v.pawnKey) {
          v.pawnKey = key;
          // The image is this pawn's alone, and goes with it: the painter keeps only so many, the renderer would keep them all.
          const old = v.pawn.texture;
          v.pawn.texture = ownTexture(planPawn(v.outfit, this.planTheme(), { self: v.self, away: v.away, scale: u, small }));
          drop(old, true);
          v.pawn.scale.set(1 / u);
        }
        v.pawn.visible = true;
        // The image has room for the keyline and the ring around the pawn.
        v.pawn.position.set(snap(foot.x - pawn.w / 2 - pawn.x, this.dpr), snap(foot.y - pawn.h - pawn.y, this.dpr));
        v.pawn.zIndex = v.py;
      } else v.pawn.visible = false;
      const special = v.self || v.grouped || v.id === hovered || v.id === selected;
      const wanted = !unlit && !this.picker && (look.tags === 'all' || special);
      const x = foot.x, y = over ? foot.y - pawn.h - TAG_TIP - TAG_H / 2 - 2 : wp.y + (v.py - 14) * z - TAG_TIP - TAG_H / 2 - 2;
      if (!wanted || x < -80 || y < -40 || x > s.width + 80 || y > s.height + 40) { hide(v); return; }
      this.setLabel(v.tag, { ...v.spec, tip: v.step === 0 });
      // The tag of a figure that stands in the window is in the window as a whole, also at its edge.
      asked.push(v); askedBoxes.push({ x: x >= 0 && x <= s.width ? tagInWindow(x, v.tag.w, s.width) : x, y, w: v.tag.w }); kept.push(special);
    };
    if (own) each(own);
    // Visitor figures last: where tags fold together, a colleague's leads, never a visitor's.
    for (const v of this.avatars.values()) if (v !== own && !v.visitor) each(v);
    for (const v of this.avatars.values()) if (v.visitor) each(v);
    // Tags that would lie on top of each other become one that counts the others; the rest are pushed apart.
    const fold = collapseLabels(askedBoxes, kept);
    let n = 0;
    for (let i = 0; i < asked.length; i++) {
      const v = asked[i];
      if (fold.lead[i] !== i) { hide(v); continue; }
      v.folded = fold.more[i];
      stack.set(n, askedBoxes[i].x, askedBoxes[i].y, v.tag.w);
      views[n++] = v;
    }
    views.length = n;
    // In the plan a tag keeps off the desks that are lit as well: they are what is counted.
    stack.avoid(over ? this.roomBoxes.concat(litBoxes) : this.roomBoxes);
    stack.place(n);
    const steps = stack.steps, boxes = stack.boxes;
    const ease = still() ? 1 : 1 - Math.exp(-dt / 80);
    this.labelsSettling = false;
    for (let i = 0; i < n; i++) {
      const v = views[i], want = steps[i] * LABEL_STEP;
      v.lift = Math.abs(want - v.lift) < 0.5 ? want : v.lift + (want - v.lift) * ease;
      if (v.lift !== want) this.labelsSettling = true;
      if (v.step !== steps[i]) { v.step = steps[i]; this.setLabel(v.tag, { ...v.spec, tip: v.step === 0 }); }
      const x = boxes[i].x - v.tag.w / 2, y = boxes[i].y - TAG_H / 2 - TAG_PAD - v.lift;
      this.place(v.tag, x, y);
      v.tag.sprite.zIndex = v.self ? 1 : 0;
      v.tagBox = { x, y, w: v.tag.w, h: v.tag.h };
      if (v.folded > 0) {
        v.more ??= this.newLabel(this.tagLayer);
        this.setLabel(v.more, { kind: 'more', text: t('tag.more', { n: v.folded }) });
        this.place(v.more, x + v.tag.w - 2 * TAG_PAD, y);
        v.tagBox.w += v.more.w - 2 * TAG_PAD;
      } else if (v.more) v.more.sprite.visible = false;
    }
    // The name of the room pointed at was asked for: no name tag lies on it. It moves under the tags that would.
    const named = over && this.namedRoom !== null ? this.rooms.get(this.namedRoom) : undefined;
    if (named?.box && named.label.sprite.visible) {
      const l = named.label, tags: Rect[] = [];
      for (let i = 0; i < n; i++) { const b = views[i].tagBox; if (b) tags.push(b); }
      const y = plateUnder({ x: named.box.x, y: l.sprite.y, w: l.w, h: l.h }, tags);
      if (y !== l.sprite.y) { this.place(l, named.box.x, y); named.box = { ...named.box, y: y - Math.max(0, (24 - l.h) / 2) }; }
    }

    // The names at the desks of people who are not there: close up always, never in the plan.
    const names = look.deskNames === 'always' && !unlit && !this.picker;
    for (const [id, d] of this.deskNames) {
      const a = d.area, x = wp.x + (a.x + a.w / 2) * TILE * z, y = wp.y + a.y * TILE * z;
      if (!names || !d.spec || x < -80 || y < -20 || x > s.width + 80 || y > s.height + 40) { d.label.sprite.visible = false; continue; }
      this.setLabel(d.label, d.spec);
      if (d.label.w > a.w * TILE * z + 24) { d.label.sprite.visible = false; continue; }
      this.place(d.label, x - d.label.w / 2, y - d.label.h + 2);
      void id;
    }
    if (this.labelsSettling) this.dirty = true;
  }

  // ---- the pointer ------------------------------------------------------------------------------------

  /** What of the map is at a point of the window: a person, the name of a room, a room (while picking), the tile. */
  private hit(ev: { clientX: number; clientY: number }): { sx: number; sy: number; tx: number; ty: number; member: string | null; label: number | null; room: number | null; pet: boolean } {
    const rect = this.app.canvas.getBoundingClientRect();
    const sx = ev.clientX - rect.left, sy = ev.clientY - rect.top;
    const wx = (sx - this.world.position.x) / this.zoom, wy = (sy - this.world.position.y) / this.zoom;
    const tx = Math.floor(wx / TILE), ty = Math.floor(wy / TILE);
    let member: string | null = null, label: number | null = null;
    // A figure covers its tile and the one above; a pawn is small, so a little more than itself counts.
    const over = this.lodNow === 'overview';
    for (const v of this.avatars.values()) {
      // Visitors of meetings are no one to point at: no profile, no chat, no following.
      if (v.self || v.visitor) continue;
      if (over) { const p = this.pawnAt(v); if (Math.abs(sx - p.x) <= 9 && sy >= p.y - PAWN_H - 3 && sy <= p.y + 4) member = v.id; }
      else if (wx >= v.px + 4 && wx <= v.px + TILE - 4 && wy >= v.py - TILE + 8 && wy <= v.py + TILE) member = v.id;
      if (v.tagBox && sx >= v.tagBox.x && sx <= v.tagBox.x + v.tagBox.w && sy >= v.tagBox.y && sy <= v.tagBox.y + v.tagBox.h) member = v.id;
    }
    for (const [id, r] of this.rooms) if (r.area.kind === 'room' && r.box && sx >= r.box.x - 4 && sx <= r.box.x + r.box.w + 4 && sy >= r.box.y && sy <= r.box.y + r.box.h) label = id;
    const area = this.floor && tx >= 0 && ty >= 0 && tx < this.floor.width && ty < this.floor.height ? this.floor.areas.filter(a => a.kind === 'room' && tx >= a.x && ty >= a.y && tx < a.x + a.w && ty < a.y + a.h)[0] : undefined;
    // The pet, where no person is: a person in front of it is who a click means.
    const pet = !member && !over && this.ambient.hits(wx, wy);
    return { sx, sy, tx, ty, member, label, room: area?.id ?? null, pet };
  }

  /** The room of the plan whose name was left out and is asked for now: pointed at with a mouse, tapped with a finger. Null: none. */
  private nameRoom(id: number | null): void {
    if (id === this.namedRoom) return;
    this.namedRoom = id;
    this.hudStale = this.dirty = true;
  }
  /** The room, bay or lobby under a tile whose name the plan left out. */
  private unnamedAt(tx: number, ty: number): number | null {
    if (this.lodNow !== 'overview') return null;
    for (const [id, r] of this.rooms) { const a = r.area; if ((r.nameHidden || id === this.namedRoom) && tx >= a.x && ty >= a.y && tx < a.x + a.w && ty < a.y + a.h) return id; }
    return null;
  }

  private setHover(target: Target | null): void {
    const same = (a: Target | null, b: Target | null): boolean => JSON.stringify(a) === JSON.stringify(b);
    if (same(target, this.hover)) return;
    this.hover = target;
    this.overlayStale = this.hudStale = this.dirty = true;
    this.onHover?.(target);
  }

  /** The pointer moved over the map without a button held: what it is over is marked. */
  private point(ev: PointerEvent): void {
    if (!this.floor || this.opening || ev.pointerType === 'touch') return;
    const h = this.hit(ev);
    // A room whose name the plan left out says it while it is pointed at, and while its name is.
    this.nameRoom(this.unnamedAt(h.tx, h.ty) ?? (h.label !== null && h.label === this.namedRoom ? h.label : null));
    let target: Target | null = null;
    if (this.picker) { const id = h.label ?? h.room; if (id !== null && pickable(this.picker, id)) target = { kind: 'room', areaId: id }; }
    else if (h.member) target = { kind: 'member', id: h.member };
    else if (h.label !== null) target = { kind: 'room', areaId: h.label };
    // A click anywhere in a room opens it: the pointer says so over all of it, not only over its name. And over the pet.
    const door = !this.picker && this.onDoor && this.layout ? entranceDoor(this.layout.areas) : null, onDoor = !!door && door[0] === h.tx && door[1] === h.ty;
    this.app.canvas.style.cursor = target || onDoor || (!this.picker && (h.room !== null || h.pet)) ? 'pointer' : '';
    // The desk of someone who left today says so as a tooltip; nothing of it is written in pixels.
    const tip = !target && !this.picker ? this.deskTip(h.tx, h.ty) : '';
    if (this.app.canvas.title !== tip) this.app.canvas.title = tip;
    this.setHover(target);
  }

  /**
   * A click or a tap on the map (input/taps.ts). One looks and never walks: a person's card, a room's details (anywhere in the
   * room, or on its name), on the open floor nothing open any more. A second one soon after on the same spot walks there, on
   * what the first one hit (the map may have moved in between), running while Shift is held.
   */
  private pointer(ev: PointerEvent): void {
    if (!this.floor) return;
    const h = this.hit(ev);
    // A tap on a room whose name the plan left out shows the name (a finger cannot point). It stays until another place is tapped.
    if (h.label === null || h.label !== this.namedRoom) this.nameRoom(this.unnamedAt(h.tx, h.ty));
    // While booking, a click on a room chooses it, and nobody walks: not on a second click either.
    if (this.picker) { this.forgetTaps(); const id = h.label ?? h.room; if (id !== null && pickable(this.picker, id)) this.onPick?.(id); return; }
    // The name of a room counts as the room, also where it stands beyond the room's walls.
    const at: MapHit = { member: h.member, room: h.member ? h.room : h.label ?? h.room, tx: h.tx, ty: h.ty };
    const taps = this.taps.tap({ at: performance.now(), x: ev.clientX, y: ev.clientY, touch: ev.pointerType === 'touch', what: at });
    if (taps.count === 2) { this.cancelLook(); this.onWalk?.(walkAct(taps.first.what), ev.shiftKey); return; }
    // Someone else took the click (an owner choosing a desk): it is no first half of a double click.
    if (this.onTile?.(h.tx, h.ty, h.member)) { this.forgetTaps(); return; }
    // A click on the pet itself opens its card; a second one walks there, as on anything else. Where the card would lie under
    // the second click (a pane that is not docked, a sheet), it waits for it, like every other look.
    if (h.pet && this.onPet) {
      this.cancelLook();
      const open = () => { ui().set({ selected: null }); this.onPet?.(); };
      if (this.lookWaits?.()) this.lookTimer = window.setTimeout(() => { this.lookTimer = 0; open(); }, DOUBLE_TAP_MS); else open();
      return;
    }
    // A click on the entrance door asks "Feierabend machen?"; a second one walks there, as on anything else.
    const door = !h.member && this.onDoor && this.layout ? entranceDoor(this.layout.areas) : null;
    if (door && door[0] === h.tx && door[1] === h.ty) {
      this.cancelLook();
      const open = () => { ui().set({ selected: null }); this.onDoor?.(); };
      if (this.lookWaits?.()) this.lookTimer = window.setTimeout(() => { this.lookTimer = 0; open(); }, DOUBLE_TAP_MS); else open();
      return;
    }
    const look = lookAct(at);
    this.cancelLook();
    // What opens over the map (a pane that is not docked, a sheet from the bottom) would lie under the second click of a double
    // click: there the look waits until no second click came. Closing never waits, and beside a docked pane nothing waits.
    if (look.kind !== 'nothing' && this.lookWaits?.()) this.lookTimer = window.setTimeout(() => { this.lookTimer = 0; this.look(look); }, DOUBLE_TAP_MS);
    else this.look(look);
  }

  private look(look: LookAct): void {
    if (look.kind === 'person') { ui().set({ selected: look.id }); return; }
    if (look.kind === 'room') { this.onRoom?.(look.areaId); return; }
    ui().set({ selected: null });
    this.onFloor?.();
  }
  private cancelLook(): void { if (this.lookTimer) { clearTimeout(this.lookTimer); this.lookTimer = 0; } }
  /** The clicks so far begin no double click (the map was dragged, a picker took the click), and a look that waited for one is dropped. */
  private forgetTaps(): void { this.taps.reset(); this.cancelLook(); }
}
