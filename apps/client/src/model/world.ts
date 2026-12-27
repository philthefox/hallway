/**
 * What the world shows of the records the office already keeps: the light of a desk and the state
 * on a room's door plate (docs/architecture/03-rendering.md). Pure functions: no
 * server work, nothing stored, nothing with a time of its own.
 */
import type { MemberRecord } from '@vo/shared';

/**
 * The light of a desk.
 * free: nobody's desk · lit: its owner is in and at the desk · standby: its owner is in and
 * elsewhere in the office · quiet: its owner is not there (chair pushed in, screen off).
 *
 * A desk is lit while its owner is in the office, also when they stand in the kitchen: the light
 * says "here today". The screen is white only with the person in front of it, so nobody is counted
 * twice. Away (a status the person shows in Teams) dims the figure, not the desk: the screen goes
 * to standby.
 */
export type DeskLight = 'lit' | 'standby' | 'quiet' | 'free';

export function deskLight(
  desk: { id: number; x: number; y: number; w: number; h: number },
  owner: Pick<MemberRecord, 'online' | 'x' | 'y' | 'seated' | 'status'> | null,
): DeskLight {
  if (!owner) return 'free';
  if (!owner.online) return 'quiet';
  const inside = owner.x >= desk.x && owner.y >= desk.y && owner.x < desk.x + desk.w && owner.y < desk.y + desk.h;
  return inside && owner.status !== 'away' ? 'lit' : 'standby';
}

/**
 * The state a door plate shows: schedule and lock only. Who is inside is shown by the people.
 * When two apply: locked > live > booked (now inside a booking) > soon (one starts within 15 minutes) > free.
 */
export type PlateState = 'free' | 'soon' | 'booked' | 'live' | 'locked';
/** "Soon": a booking starts within this many ms. */
export const SOON_MS = 15 * 60 * 1000;

export function plateState(i: { locked: boolean; meeting: boolean; bookings: readonly { start: number; end: number }[]; now: number }): PlateState {
  if (i.locked) return 'locked';
  if (i.meeting) return 'live';
  if (i.bookings.some(b => b.start <= i.now && i.now < b.end)) return 'booked';
  if (i.bookings.some(b => b.start > i.now && b.start - i.now <= SOON_MS)) return 'soon';
  return 'free';
}

/** The states from the loudest to the quietest, for whoever has to choose one of several. */
export const PLATE_PRIORITY: readonly PlateState[] = ['locked', 'live', 'booked', 'soon', 'free'];
