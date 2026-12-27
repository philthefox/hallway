/**
 * What the ambience and the pet look like at a moment, as plain data: the phase of the day, the
 * light over the map, the pose of the pet, the hearts of a petting, where the pet is drawn. No
 * Pixi, no page: the layer (layer.ts) draws what these say, and a test reads them.
 */
import { DEFAULT_PLACE, officeHour, sunTimes, type PetRecord, type WeatherKind } from '@vo/shared';
import type { WorldThemeName } from '../contract.ts';
import { phaseOf, type Phase } from '../world/index.ts';
import { lightLayers, type PetPose } from './art.ts';

/** The clock of the office and its sunrise and sunset today, as the office tells pages (SpaceRecord). Berlin's sun where it says nothing. */
export interface Place { timeZone: string; sun?: { rise: number; set: number } }

/** The phase of the day at the office (06, 3.14): by its clock and its sunrise and sunset. */
export function phaseAt(at: number, place: Place): Phase {
  const sun = place.sun ?? sunTimes(at, DEFAULT_PLACE.lat, DEFAULT_PLACE.lon, place.timeZone);
  // Sunrise or sunset may fall before 0 or after 24 on the office clock (a zone far from the place): the hour is taken
  // on the side of midnight nearest to the middle of the day, so it is compared like `isDaylight` on the server does.
  const h = officeHour(at, place.timeZone), noon = (sun.rise + sun.set) / 2;
  const hour = [h - 24, h, h + 24].reduce((a, b) => (Math.abs(b - noon) < Math.abs(a - noon) ? b : a));
  return phaseOf(hour, sun.rise, sun.set);
}

/**
 * The layers of light over the map, by colour: how strongly each lies there. Only the Day world
 * gets any; the Evening theme already is the evening, the plan shows none (06, 2.4).
 */
export function lightFor(phase: Phase, kind: WeatherKind | null, theme: WorldThemeName): Map<string, number> {
  const out = new Map<string, number>();
  if (theme !== 'day') return out;
  for (const l of lightLayers(phase, kind)) out.set(l.tint, (out.get(l.tint) ?? 0) + l.alpha);
  return out;
}

/** The change from one light to the next: three steps over 750 ms, one under reduced motion (06, 3.14). */
export const LIGHT_STEP_MS = 250;
export const LIGHT_STEPS = 3;
/** The light `ms` after it began to change from `from` to `to`. */
export function lightBetween(from: ReadonlyMap<string, number>, to: ReadonlyMap<string, number>, ms: number, still: boolean): Map<string, number> {
  const step = still ? LIGHT_STEPS : Math.min(LIGHT_STEPS, Math.floor(ms / LIGHT_STEP_MS) + 1);
  const out = new Map<string, number>();
  for (const key of new Set([...from.keys(), ...to.keys()])) {
    const a = from.get(key) ?? 0, b = to.get(key) ?? 0, v = a + ((b - a) * step) / LIGHT_STEPS;
    if (v > 0.0005) out.set(key, Math.round(v * 1000) / 1000);
  }
  return out;
}

/** Which way a direction of the grid walks, as a pose of the pet. */
const WALKS: PetPose[] = ['walk-down', 'walk-left', 'walk-right', 'walk-up'];

/** The pose of the pet: walking where it goes, sitting with company, asleep in the sun and in its bed, else standing about. */
export function petPose(pet: Pick<PetRecord, 'activity' | 'moving' | 'dir'>, walking: boolean): PetPose {
  if (walking || pet.moving) return WALKS[pet.dir] ?? 'walk-down';
  if (pet.activity === 'visit') return 'sit';
  if (pet.activity === 'nap' || pet.activity === 'bed') return 'sleep';
  return 'idle';
}

/** How long the hearts of one petting are shown, and how far they rise. */
export const HEARTS_MS = 1500;
const HEARTS_RISE = 18;
/**
 * The hearts of a petting at `t` ms after it, relative to the point over the pet's head: three that
 * rise in whole pixels, sway apart and fade. With reduced motion one heart that stands still and goes. Empty after.
 */
export function heartsAt(t: number, still: boolean): { dx: number; dy: number; alpha: number }[] {
  if (t < 0 || t >= HEARTS_MS) return [];
  if (still) return [{ dx: 0, dy: -4, alpha: 1 }];
  const out: { dx: number; dy: number; alpha: number }[] = [];
  for (let i = 0; i < 3; i++) {
    const local = t - i * 180;
    if (local < 0) continue;
    const k = Math.min(1, local / (HEARTS_MS - 360));
    out.push({ dx: Math.round((i - 1) * 6 * k + Math.sin(local / 140 + i) * 1.5), dy: -Math.round(HEARTS_RISE * k) - 2, alpha: Math.round(Math.max(0, 1 - k * k) * 4) / 4 });
  }
  return out;
}

/** The pet walks a tile a second (pet.ts), in steps on the 125 ms beat: eight steps of 4 px a tile (06, 3.15 and 2.4). */
export const PET_STEP_MS = 1000;
export const PET_BEAT_MS = 125;

/** A step of the pet from one tile to the next, as the page saw it begin. */
export interface PetWalk { from: { x: number; y: number }; to: { x: number; y: number }; at: number }

/**
 * Where the pet is drawn, in px of the map, `now` ms into its step from `from` to `to`, and whether
 * it is still on its way: on the 125 ms beat only, in whole pixels, so that a walking pet is drawn
 * eight times a second and a resting one not at all. A jump (more than a tile, the first sight) and
 * reduced motion put it at its target at once (06, 3.15).
 */
export function petAt(walk: PetWalk, now: number, still: boolean): { x: number; y: number; walking: boolean; beat: number } {
  const dx = walk.to.x - walk.from.x, dy = walk.to.y - walk.from.y;
  const beats = Math.max(0, Math.floor((now - walk.at) / PET_BEAT_MS)), steps = PET_STEP_MS / PET_BEAT_MS;
  if (still || Math.abs(dx) + Math.abs(dy) > 32 || beats >= steps) return { x: walk.to.x, y: walk.to.y, walking: false, beat: beats };
  const k = beats / steps;
  return { x: Math.round(walk.from.x + dx * k), y: Math.round(walk.from.y + dy * k), walking: true, beat: beats };
}
