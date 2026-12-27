import { describe, expect, it } from 'vitest';
import { PLATE_PRIORITY, SOON_MS, deskLight, plateState, type DeskLight, type PlateState } from './world.ts';

const desk = { id: 7, x: 10, y: 4, w: 3, h: 2 };
const owner = (online: boolean, x: number, y: number, status: 'active' | 'away' | 'busy' | 'offline' = 'active') => ({ online, x, y, seated: false, status });

describe('the light of a desk', () => {
  const rows: [string, ReturnType<typeof owner> | null, DeskLight][] = [
    ['nobody owns it', null, 'free'],
    ['its owner is not in', owner(false, 11, 5), 'quiet'],
    ['its owner is not in, wherever the figure was left', owner(false, 30, 30), 'quiet'],
    ['its owner sits at it', owner(true, 11, 5), 'lit'],
    ['its owner stands at its edge', owner(true, 10, 4), 'lit'],
    ['its owner is in the kitchen', owner(true, 30, 30), 'standby'],
    ['its owner is one tile outside', owner(true, 13, 5), 'standby'],
    ['its owner is at it and shows away', owner(true, 11, 5, 'away'), 'standby'],
    ['its owner is at it and busy', owner(true, 11, 5, 'busy'), 'lit'],
  ];
  for (const [name, who, light] of rows) it(`${name}: ${light}`, () => expect(deskLight(desk, who)).toBe(light));
});

describe('the state of a door plate', () => {
  const now = 1_000_000_000;
  const running = { start: now - 60_000, end: now + 60_000 }, soon = { start: now + SOON_MS, end: now + SOON_MS + 60_000 };
  const later = { start: now + SOON_MS + 1, end: now + SOON_MS + 60_000 }, over = { start: now - 120_000, end: now };
  const rows: [string, Parameters<typeof plateState>[0], PlateState][] = [
    ['nothing', { locked: false, meeting: false, bookings: [], now }, 'free'],
    ['a booking later today', { locked: false, meeting: false, bookings: [later], now }, 'free'],
    ['a booking that has just ended', { locked: false, meeting: false, bookings: [over], now }, 'free'],
    ['a booking within fifteen minutes', { locked: false, meeting: false, bookings: [soon], now }, 'soon'],
    ['a booking that runs', { locked: false, meeting: false, bookings: [running], now }, 'booked'],
    ['one runs, one is soon', { locked: false, meeting: false, bookings: [soon, running], now }, 'booked'],
    ['a live meeting, also booked', { locked: false, meeting: true, bookings: [running, soon], now }, 'live'],
    ['a live meeting without a booking', { locked: false, meeting: true, bookings: [], now }, 'live'],
    ['locked, with everything else', { locked: true, meeting: true, bookings: [running, soon], now }, 'locked'],
    ['locked and nothing else', { locked: true, meeting: false, bookings: [], now }, 'locked'],
  ];
  for (const [name, input, state] of rows) it(`${name}: ${state}`, () => expect(plateState(input)).toBe(state));
  it('names the order in which the states win', () => {
    expect(PLATE_PRIORITY).toEqual(['locked', 'live', 'booked', 'soon', 'free']);
  });
});
