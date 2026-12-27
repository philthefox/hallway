/**
 * The art of the ambience and of the pet, as the stage asks for it: one function per sprite.
 *
 * A thin adapter over the designer's busy-office art (render/world/busy.ts, docs/architecture/06-aya-busy-office.md):
 * it names which sprite and state the ambient layer wants and maps the office's
 * weather onto the four weathers of the art. Only the pet's bed and bowl and the heart of a petting
 * have no drawing there yet; they are drawn here, in the same palette, until they do.
 */
import { CAP_H, DAYLIGHT, WEATHER_TINT, busyFrameAt, busyImage, type Phase, type Weather } from '../world/index.ts';
import { DAY, type WorldThemeName } from '../palette.ts';
import { canvasOf, ellipse, outline, p } from '../world/sprite.ts';
import { themed } from '../world/themed.ts';
import type { PetKind, WeatherKind } from '@vo/shared';

const K = DAY;

/** The weather of the office in the four weathers of the art: fog is grey like clouds, a storm is rain. */
export const ART_WEATHER: Record<WeatherKind, Weather> = { clear: 'sun', cloudy: 'clouds', fog: 'clouds', rain: 'rain', storm: 'rain', snow: 'snow' };

// ---- the pet ---------------------------------------------------------------------------------

/** Size and the point of the image that stands on the pet's feet (BUSY['pet-dog']). */
export const PET_ART = { w: 25, h: 21, anchor: [12, 19] as const };
export type PetPose = 'idle' | 'walk-right' | 'walk-left' | 'walk-down' | 'walk-up' | 'sit' | 'sleep' | 'stretch';

/** The frame of a pose that is due `ms` into it; under reduced motion its still frame. */
export const petFrameAt = (kind: PetKind, pose: PetPose, ms: number, still: boolean): number => Math.max(0, busyFrameAt(`pet-${kind}`, pose, ms, still));

/** One frame of the pet. */
export const petImage = (kind: PetKind, pose: PetPose, frame: number, theme: WorldThemeName): HTMLCanvasElement => busyImage(`pet-${kind}`, pose, frame, theme);

/** The bed and the bowl of the pet, 20 x 12 and 12 x 8, drawn on their tile (bottom middle). */
export function petBedImage(theme: WorldThemeName): HTMLCanvasElement {
  return themed('ambient:pet-bed', theme, {}, () => {
    const c = canvasOf(22, 12);
    ellipse(c, 11, 7, 10, 4, K.c2); ellipse(c, 11, 7, 7, 2, K.c3);
    outline(c);
    return c.canvas;
  });
}
export function petBowlImage(theme: WorldThemeName): HTMLCanvasElement {
  return themed('ambient:pet-bowl', theme, {}, () => {
    const c = canvasOf(12, 8);
    p(c, 1, 3, 10, 4, K.g2); p(c, 2, 3, 8, 1, K.w4); p(c, 3, 7, 6, 1, K.g1);
    outline(c);
    return c.canvas;
  });
}

/** A heart of the petting, 9 x 8: rises over the pet and fades. */
export function heartImage(theme: WorldThemeName): HTMLCanvasElement {
  return themed('ambient:heart', theme, { people: true }, () => {
    const c = canvasOf(9, 8);
    for (const [y, x0, x1] of [[0, 1, 3], [0, 5, 7], [1, 0, 8], [2, 0, 8], [3, 1, 7], [4, 2, 6], [5, 3, 5], [6, 4, 4]] as const) p(c, x0, y, x1 - x0 + 1, 1, K.r2);
    p(c, 2, 1, 1, 1, K.r3);
    outline(c);
    return c.canvas;
  });
}

// ---- windows, the weather and the light ---------------------------------------------------------

/** The panes of a steel window (walls.ts): where the `window` sprite goes, relative to the window tile's top left at `y * 32 - WALL_OUTER_H`. */
export const WINDOW_PANES = { dx: 3, dy: CAP_H + 3, w: 26, h: 12 };

/** The state of the window sprite for a weather and a phase of the day. */
export const windowState = (kind: WeatherKind, phase: Phase): string => `${ART_WEATHER[kind]}-${phase}`;
/** The frame of the window that is due at `ms`; the still one under reduced motion. */
export const windowFrameAt = (kind: WeatherKind, phase: Phase, ms: number, still: boolean): number => Math.max(0, busyFrameAt('window', windowState(kind, phase), ms, still));
/** The sky in the three panes of a window. */
export const windowImage = (kind: WeatherKind, phase: Phase, frame: number, theme: WorldThemeName): HTMLCanvasElement => busyImage('window', windowState(kind, phase), frame, theme);

/** Rain or snow outdoors: which tile sprite falls, or null for weather that does not. */
export const fallOf = (kind: WeatherKind): 'rain' | 'snow' | null => (ART_WEATHER[kind] === 'rain' ? 'rain' : ART_WEATHER[kind] === 'snow' ? 'snow' : null);
/**
 * The frame of the falling tile at `ms`. Rain goes on with the 250 ms world beat, one frame a beat,
 * not every 125 ms of the art: a map at rest is redrawn at most four times a second (03), and the
 * rain falls on the beat the desks blink on. Snow keeps its 500 ms.
 */
export const fallFrameAt = (what: 'rain' | 'snow', ms: number): number => (what === 'rain' ? Math.floor(ms / 250) % 4 : Math.max(0, busyFrameAt(what, 'fall', ms)));
/** One frame of the falling tile, 32 x 32, to repeat over the ground outside. */
export const fallTile = (what: 'rain' | 'snow', frame: number, theme: WorldThemeName): HTMLCanvasElement => busyImage(what, 'fall', frame, theme);

/** At most this much of the two layers of light together (06, 3.14). */
export const LIGHT_MAX = 0.2;
/**
 * The light over the Day world: the flat tint of the phase and the one of the weather, each a
 * colour with an alpha, normal blend. Empty where nothing lies over the map.
 */
export function lightLayers(phase: Phase, kind: WeatherKind | null): { tint: string; alpha: number }[] {
  const day = DAYLIGHT[phase], wet = kind ? WEATHER_TINT[ART_WEATHER[kind]] : null;
  const out = day.alpha > 0 ? [{ tint: day.tint, alpha: day.alpha }] : [];
  if (wet && wet.alpha > 0) out.push({ tint: wet.tint, alpha: Math.max(0, Math.min(wet.alpha, LIGHT_MAX - day.alpha)) });
  return out.filter(l => l.alpha > 0);
}
