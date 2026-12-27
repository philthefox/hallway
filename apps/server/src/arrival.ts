import type { CompiledFloor } from '@vo/shared';

/**
 * WHERE SOMEONE NEW ARRIVES, IN A FIXED ORDER: for tests only (`ARRIVE_IN_ORDER=1`, never in
 * production). The office itself puts a new person on a tile of the lobby by chance, and now and
 * then that is next to somebody, a chair or a free desk: a conversation, "sit" or "take this desk"
 * that a test did not ask for. With the switch on, arrivals are the same in every run.
 */

type Tile = [number, number];
/** Tiles apart, counted the way people stand next to each other: a diagonal is one. */
export const apart = (a: Tile, b: Tile): number => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));

/** How far a new person stands from a seat (a chair, a sofa, the seat of a desk) at least, and from anybody else while the lobby is not crowded. */
export const CLEAR_OF_SEATS = 2, CLEAR_OF_PEOPLE = 3;
/**
 * A tile that was given out counts as taken for this long, until its person is seen in the office (a record is made a moment before
 * its person connects). Not longer: tiles held for a minute crowd the lobby within a few tests, and the newcomers stand next to each other again.
 */
export const ARRIVAL_HELD_MS = 5000;

/**
 * Back within this long, someone comes back on the very tile they left, whoever stands next to it: a dropped connection,
 * a laptop that slept, a deploy (everyone comes back at once). Longer than any of those. Away for longer, they are not
 * put next to somebody who stands there now (runtime.ts, `attach`).
 */
export const RETURN_AS_LEFT_MS = 5 * 60 * 1000;
/** How often everyone in the office is written down standing still, so that when they were last seen holds after a crash too. */
export const SEEN_REFRESH_MS = 60 * 1000;

/**
 * The tiles of the lobby that are not next to a seat, in the order of the layout: two tiles or more
 * from every chair and from the seat of every desk, so neither "sit" nor "take this desk" is offered there.
 */
export function calmTiles(floor: CompiledFloor): Tile[] {
  const seats: Tile[] = [...floor.seats.keys()].map(i => [i % floor.width, Math.floor(i / floor.width)] as Tile).concat([...floor.deskSeats.values()]);
  return floor.spawnTiles.filter(t => seats.every(s => apart(t, s) >= CLEAR_OF_SEATS));
}

/**
 * The next tile to arrive on: of the calm tiles the one farthest from everyone in `taken` (who is in
 * the office, and who was just given a tile), the first of them in the order of the layout; with
 * nobody there, the first calm tile. Farthest and not merely clear: whoever closed the page stays
 * in the office for a few seconds, and a test that walks a few steps must not meet them.
 * Null without a calm tile: then the office decides as always.
 */
export function nextArrivalTile(calm: readonly Tile[], taken: readonly Tile[]): Tile | null {
  let best: Tile | null = null, bestGap = -1;
  for (const t of calm) {
    const gap = taken.reduce((least, p) => Math.min(least, apart(t, p)), Infinity);
    if (gap > bestGap) { best = t; bestGap = gap; }
  }
  return best;
}
