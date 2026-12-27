/**
 * The arithmetic of the camera, apart from the stage so that it runs in a test: the part of the map
 * area that chrome leaves clear, where the camera may be, where the world lands on the device's
 * pixels, and the path of a camera that travels.
 */
import type { Insets } from './contract.ts';

export interface Rect { x: number; y: number; w: number; h: number }
export interface Clear extends Rect { cx: number; cy: number }
export interface Cam { x: number; y: number }

export const NO_INSETS: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
/** The clear area is never taken to be smaller than this, however much chrome says it covers. */
export const CLEAR_MIN = 80;

/** The part of the map area that no chrome covers, in CSS px, with its middle. */
export function clearArea(viewW: number, viewH: number, i: Insets): Clear {
  const w = Math.max(Math.min(CLEAR_MIN, viewW), viewW - i.left - i.right), h = Math.max(Math.min(CLEAR_MIN, viewH), viewH - i.top - i.bottom);
  // Where the insets ask for more than there is, the area keeps its least size from the side they leave free.
  const x = Math.min(i.left, Math.max(0, viewW - w)), y = Math.min(i.top, Math.max(0, viewH - h));
  return { x, y, w, h, cx: x + w / 2, cy: y + h / 2 };
}

/** A length of the screen on the device's pixel grid. */
export const snap = (v: number, dpr: number): number => Math.round(v * dpr) / dpr;

/** Where the origin of the world goes so that the camera's point sits in the middle of the clear area, in whole device pixels. */
export function worldOffset(cam: Cam, zoom: number, clear: Clear, dpr: number): { x: number; y: number } {
  return { x: snap(clear.cx - cam.x * zoom, dpr), y: snap(clear.cy - cam.y * zoom, dpr) };
}

/**
 * Keeps the map in the clear area. A map that fits is centred; a larger one may be moved until
 * `margin` px of nothing show beyond its edge, so a figure at the edge of the office can still be
 * brought well into the clear area.
 */
export function clampCam(cam: Cam, zoom: number, mapW: number, mapH: number, clear: Rect, margin: number): Cam {
  const hw = clear.w / 2 / zoom, hh = clear.h / 2 / zoom;
  const one = (v: number, size: number, half: number): number => (size + 2 * margin <= 2 * half ? size / 2 : Math.max(half - margin, Math.min(size + margin - half, v)));
  return { x: one(cam.x, mapW, hw), y: one(cam.y, mapH, hh) };
}

/**
 * The smallest tile of the overview, in device px. It is only a floor for an office far larger than
 * any there is: the overview shows the whole building in every window, small rather than cut off.
 */
export const OVERVIEW_MIN_TILE = 2;
/**
 * The tile of the overview: the largest whole number of device px at which the office fits the
 * clear area in its width and in its height, with a little air. In every window, a narrow one too:
 * the overview is never moved sideways to see the rest.
 */
export function overviewTile(tilesW: number, tilesH: number, clear: Rect, dpr: number, o: { air?: number; max?: number } = {}): number {
  if (!(tilesW > 0 && tilesH > 0 && clear.w > 0 && clear.h > 0)) return OVERVIEW_MIN_TILE;
  const air = o.air ?? 12;
  const byW = Math.floor((clear.w - air) * dpr / tilesW), byH = Math.floor((clear.h - air) * dpr / tilesH);
  return Math.max(OVERVIEW_MIN_TILE, Math.min(byW, byH, o.max ?? Infinity));
}

/** Map areas narrower than this are a phone's: the dock is a bar there, and the zoom has no buttons. */
export const NARROW_MAP = 640;
/**
 * How many tiles the overview fits into the width of the map area: the building with half a tile
 * of its quay on either side. In a narrow map area it is the whole map from edge to edge, so that
 * "the whole office" leaves nothing of it outside the window.
 */
export const overviewWidth = (buildingW: number, mapW: number, areaW: number): number => (areaW < NARROW_MAP ? Math.max(buildingW + 1, mapW) : buildingW + 1);

export function mixInsets(a: Insets, b: Insets, t: number): Insets {
  const m = (x: number, y: number): number => x + (y - x) * t;
  return { top: m(a.top, b.top), right: m(a.right, b.right), bottom: m(a.bottom, b.bottom), left: m(a.left, b.left) };
}
export const sameInsets = (a: Insets, b: Insets): boolean => a.top === b.top && a.right === b.right && a.bottom === b.bottom && a.left === b.left;

/** How chrome eases: fast at first, settling at the end. */
export const easeOut = (t: number): number => { const u = 1 - Math.max(0, Math.min(1, t)); return 1 - u * u * u; };

export interface Shot { x: number; y: number; zoom: number }
/**
 * A camera on its way from one shot to another, `t` from 0 to 1 (already eased). The zoom changes
 * evenly to the eye (by its logarithm). Zooming in, the place closes in on its target faster than
 * the zoom does, so the target is in view long before the travel ends; zooming out it follows the zoom.
 */
export function travel(from: Shot, to: Shot, t: number): Shot {
  if (t <= 0) return { ...from };
  if (t >= 1) return { ...to };
  const zoom = Math.exp(Math.log(from.zoom) + (Math.log(to.zoom) - Math.log(from.zoom)) * t);
  const k = to.zoom > from.zoom ? 1 - (1 - t) * (from.zoom / zoom) : to.zoom === from.zoom ? t : (zoom - from.zoom) / (to.zoom - from.zoom);
  return { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k, zoom };
}

/** Whether two rectangles overlap, and by how much (0 when they do not). */
export function overlap(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}
