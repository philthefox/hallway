/**
 * The arithmetic of zooming the map, apart from the map itself so that it can be tested: how far
 * one event of a wheel, a trackpad or two fingers zooms or moves, where the camera has to be for the
 * point under the pointer to stay put, and the limits.
 */
export const MIN_ZOOM = 0.5, MAX_ZOOM = 4, DEFAULT_ZOOM = 2;
/** A tile of the art is this many px, and one px of the art is `zoom × devicePixelRatio` px of the device. */
const ART_TILE = 32;
/** The whole numbers of device px a px of the art may rest at (docs/architecture/03-rendering.md). */
export const REST_K = [1, 2, 3, 4, 6, 8] as const;
/** At rest in the detail level a tile is at least this many CSS px; below it the map is the overview. */
export const REST_MIN_TILE = 24;

/**
 * The zooms the detail level rests at on a screen of this pixel ratio: those at which one px of the
 * art is a whole number of device px, a tile is at least 24 CSS px, and the zoom is within its limit.
 */
export function restStops(dpr: number): number[] {
  const d = dpr > 0 && Number.isFinite(dpr) ? dpr : 1;
  return REST_K.map(k => k / d).filter(z => z * ART_TILE >= REST_MIN_TILE - 1e-9 && z <= MAX_ZOOM + 1e-9);
}
/** The resting zoom nearest to a zoom, to the eye (by ratio, not by difference). */
export function restZoom(zoom: number, dpr: number): number {
  const stops = restStops(dpr), z = zoom > 0 && Number.isFinite(zoom) ? zoom : DEFAULT_ZOOM;
  return stops.reduce((a, b) => (Math.abs(Math.log(b / z)) < Math.abs(Math.log(a / z)) - 1e-9 ? b : a), stops[0]);
}
/** A zoom moved at least this far from where it rested was meant: it does not fall back to where it came from. One notch of a mouse wheel is 1.2. */
export const SETTLE_MEANT = 1.1;
/**
 * Where a zoom that was set freely (a pinch, a wheel) comes to rest: on the overview (`overview` is
 * its zoom) or on the nearest stop of the detail level. Between the two there is no resting place.
 * `from` is the zoom it rested at before: a movement that was meant but ends nearest to where it
 * began (one notch of a wheel, a short pinch) goes one resting place on in its direction instead
 * of falling back.
 */
export function settleZoom(zoom: number, overview: number, dpr: number, from?: number): { level: 'overview' | 'detail'; zoom: number } {
  const stops = restStops(dpr), first = stops.find(s => s > overview * 1.15) ?? MAX_ZOOM;
  const rest = (z: number): { level: 'overview' | 'detail'; zoom: number } =>
    z < Math.sqrt(overview * first) ? { level: 'overview', zoom: overview } : { level: 'detail', zoom: Math.max(first, restZoom(z, dpr)) };
  const to = rest(zoom);
  if (from === undefined || !(from > 0) || !Number.isFinite(from)) return to;
  const was = rest(from);
  if (to.level !== was.level || Math.abs(to.zoom - was.zoom) > 1e-6) return to;
  if (zoom >= from * SETTLE_MEANT) {
    if (was.level === 'overview') return { level: 'detail', zoom: first };
    const up = stops.find(s => s > was.zoom + 1e-6);
    return up === undefined ? to : { level: 'detail', zoom: up };
  }
  if (zoom <= from / SETTLE_MEANT && was.level === 'detail') {
    const down = [...stops].reverse().find(s => s < was.zoom - 1e-6 && s >= first - 1e-6);
    return down === undefined ? { level: 'overview', zoom: overview } : { level: 'detail', zoom: down };
  }
  return to;
}
/** Where the buttons and the keys stop on a screen of pixel ratio 1. The stage steps through `restStops` of its own screen. */
export const ZOOM_STOPS = restStops(1);

/** The lowest zoom there is, however large the office: below it nothing on the map could be told apart. */
export const FLOOR_ZOOM = 0.1;

export const clampZoom = (z: number, min = MIN_ZOOM): number => Math.max(min, Math.min(MAX_ZOOM, Number.isFinite(z) ? z : DEFAULT_ZOOM));

/** The next stop above (`dir` 1) or below (-1) a zoom. A zoom that sits on a stop moves on to its neighbour. */
export function stepZoom(z: number, dir: 1 | -1, min = MIN_ZOOM, stops: readonly number[] = ZOOM_STOPS): number {
  const near = 0.01;
  if (dir > 0) return stops.find(s => s > z + near) ?? MAX_ZOOM;
  // Below the last stop there is one more step: down to where all of the office is in view.
  return [...stops].reverse().find(s => s < z - near && s >= min) ?? Math.min(min, z);
}

/**
 * The zoom at which a map of this size is in view as a whole, with a little air around it. A large
 * office in a small window needs less than the lowest stop of the buttons: then it is as low as it
 * has to be.
 */
export function fitZoom(mapW: number, mapH: number, viewW: number, viewH: number, air = 0): number {
  if (!(mapW > 0 && mapH > 0 && viewW > 0 && viewH > 0)) return DEFAULT_ZOOM;
  return clampZoom(Math.min(viewW / (mapW + 2 * air), viewH / (mapH + 2 * air)), FLOOR_ZOOM);
}

/**
 * What two fingers on a trackpad do without a key held. In a browser they move the map and a pinch
 * zooms. Inside the Teams desktop app a pinch never reaches a page in a frame of another site, so
 * there two fingers zoom, about the pointer, and the map is moved by dragging it.
 */
export type PlainWheel = 'pan' | 'zoom';
export const plainWheel = (inTeams: boolean): PlainWheel => (inTeams ? 'zoom' : 'pan');

/**
 * Where the middle of the view has to be in the world after a change of zoom, so that the world
 * point under the anchor stays under it. `ax`, `ay` is the anchor in pixels from the middle of the view.
 */
export function zoomAbout(cam: { x: number; y: number }, from: number, to: number, ax: number, ay: number): { x: number; y: number } {
  const k = 1 / from - 1 / to;
  return { x: cam.x + ax * k, y: cam.y + ay * k };
}

/** What of a wheel event is read here. `wheelDeltaY` is the old count of notches (120 each) that Chromium and Safari still give. */
export interface WheelLike {
  deltaX: number; deltaY: number; deltaMode: number;
  ctrlKey: boolean; metaKey: boolean; timeStamp: number;
  wheelDeltaY?: number;
}
export type WheelIntent = { kind: 'zoom'; factor: number } | { kind: 'pan'; dx: number; dy: number };
/** What the last wheel event was, to read the next one by. One per map. */
export interface WheelMemory { at: number; pad: boolean }

const LINE_PX = 16;
/** One notch of a mouse wheel. */
export const NOTCH_ZOOM = 1.2;
/** How much one pixel of a pinch zooms. Chromium sends about 100 × ln(scale) pixels for a pinch. */
const PINCH_RATE = 0.012;
/** The most one event zooms: a mouse wheel turned with the control key held sends a whole notch of 100 pixels at once. */
const PINCH_MAX_PX = 24;
/** How much one pixel of two fingers zooms where they zoom (`plainWheel`): slower than a pinch, since two fingers travel much further. */
const SCROLL_RATE = 0.0035;
/** The most one such event zooms: a flick sends hundreds of pixels at once. */
const SCROLL_MAX_PX = 60;
/** Events closer together than this are one movement of the fingers. */
const STREAM_MS = 150;

/**
 * What one wheel event asks for.
 *
 * - With the control key: a pinch on a trackpad, which Chromium and Firefox report this way, or a
 *   mouse wheel turned with the key held. Zooms by the size of the movement. The command key on a
 *   Mac counts the same, so that there is a way to zoom with two fingers where the pinch itself
 *   never reaches the page.
 * - A mouse wheel: zooms one step a notch.
 * - Two fingers on a trackpad: moves the map, as maps do. Where a host keeps the pinch to itself
 *   (`plain` is 'zoom', see `plainWheel`) they zoom instead: up zooms in, down zooms out.
 *
 * A wheel and two fingers send the same kind of event. A wheel is known by counting in lines, or
 * by whole notches straight up or down. Two fingers send such a number too now and then in the
 * middle of a movement, so an event that follows trackpad events closely stays with them.
 */
export function readWheel(ev: WheelLike, memory: WheelMemory, viewH = 800, plain: PlainWheel = 'pan'): WheelIntent {
  const unit = ev.deltaMode === 1 ? LINE_PX : ev.deltaMode === 2 ? viewH : 1;
  const dx = ev.deltaX * unit, dy = ev.deltaY * unit;
  const inStream = ev.timeStamp - memory.at < STREAM_MS;
  if (ev.ctrlKey || ev.metaKey) {
    memory.at = ev.timeStamp;
    return { kind: 'zoom', factor: Math.exp(-Math.max(-PINCH_MAX_PX, Math.min(PINCH_MAX_PX, dy)) * PINCH_RATE) };
  }
  const notch = ev.wheelDeltaY;
  const notched = ev.deltaX === 0 && notch !== undefined && notch !== 0 && notch % 120 === 0;
  const mouse = ev.deltaMode !== 0 || (notched && !(inStream && memory.pad));
  memory.at = ev.timeStamp; memory.pad = !mouse;
  if (mouse) return dy === 0 ? { kind: 'pan', dx: 0, dy: 0 } : { kind: 'zoom', factor: dy < 0 ? NOTCH_ZOOM : 1 / NOTCH_ZOOM };
  if (plain === 'zoom') {
    // Sideways alone is no zoom, and moves nothing either: the map is dragged where two fingers zoom.
    if (Math.abs(dy) < Math.abs(dx) || dy === 0) return { kind: 'pan', dx: 0, dy: 0 };
    return { kind: 'zoom', factor: Math.exp(-Math.max(-SCROLL_MAX_PX, Math.min(SCROLL_MAX_PX, dy)) * SCROLL_RATE) };
  }
  return { kind: 'pan', dx, dy };
}

export interface Point { x: number; y: number }
/**
 * Two fingers on a touch screen, from where they were to where they are: how much they spread or
 * closed, the point between them, and how far that point moved.
 */
export function readPinch(a0: Point, b0: Point, a1: Point, b1: Point): { factor: number; x: number; y: number; dx: number; dy: number } {
  const before = Math.hypot(a0.x - b0.x, a0.y - b0.y), after = Math.hypot(a1.x - b1.x, a1.y - b1.y);
  const x = (a1.x + b1.x) / 2, y = (a1.y + b1.y) / 2;
  // Fingers that touch each other give no distance to compare with.
  return { factor: before > 1 && after > 1 ? after / before : 1, x, y, dx: x - (a0.x + b0.x) / 2, dy: y - (a0.y + b0.y) / 2 };
}
