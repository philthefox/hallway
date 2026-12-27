import { describe, expect, it } from 'vitest';
import { compileFloor, isWalkable, roomAt, type Layout, type PetRecord } from '@vo/shared';
import { PAT_LIMITS, PET_TIMING, PetBrain, PetKeeper, type PetWorld } from './pet.ts';

// A hall on the left with a dog in it (its bed is next to it) and a water cooler (its bowl), a room on the right with a doorway.
const layout: Layout = {
  width: 24, height: 10,
  areas: [
    { id: 1, kind: 'spawn', x: 0, y: 0, w: 14, h: 10, walled: true, doorways: [{ side: 'E', at: 4 }] },
    { id: 2, kind: 'room', name: 'Room', x: 14, y: 0, w: 10, h: 10, walled: true, doorways: [{ side: 'W', at: 4 }] },
  ],
  objects: [{ id: 1, v: 'dog', x: 3, y: 3 }, { id: 2, v: 'water-cooler', x: 9, y: 1 }],
};
const floor = compileFloor(layout);

/** A chance that goes round a fixed list, the same in every run. */
function chance(seed = 1): () => number {
  let s = seed;
  return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
}
function world(o: { people?: { id: string; x: number; y: number; free?: boolean }[]; closed?: number[]; day?: boolean } = {}): PetWorld & { people: () => { id: string; x: number; y: number }[] } {
  const people = o.people ?? [];
  const closed = new Set(o.closed ?? []);
  return { people: () => people, closedRooms: () => closed, isDay: () => o.day ?? true };
}
/** Runs the brain for a while in steps of 100 ms; calls `each` after every step. */
function run(brain: PetBrain, w: PetWorld, fromMs: number, ms: number, each?: (now: number) => void): number {
  let now = fromMs;
  for (; now < fromMs + ms; now += 100) { brain.update(now, w); each?.(now); }
  return now;
}

describe('the office pet', () => {
  it('starts at its bed, next to the office dog of the plan, and its bowl is at the water cooler', () => {
    const brain = new PetBrain(floor, chance());
    expect([brain.state.x, brain.state.y]).toEqual(brain.spots.bed);
    expect(Math.abs(brain.spots.bed[0] - 3) + Math.abs(brain.spots.bed[1] - 3)).toBeLessThanOrEqual(2);
    expect(Math.abs(brain.spots.bowl[0] - 9) + Math.abs(brain.spots.bowl[1] - 1)).toBeLessThanOrEqual(2);
    expect(brain.state.activity).toBe('bed');
  });

  it('walks at a calm pace, one tile at a time, on walkable tiles only', () => {
    const brain = new PetBrain(floor, chance(7));
    // Someone is in (else it sleeps), but on do-not-disturb: it walks about by itself.
    const w = world({ people: [{ id: 'busy', x: 1, y: 8, free: false }] });
    let last = [brain.state.x, brain.state.y], lastAt = 0, steps = 0;
    run(brain, w, 0, 10 * 60000, now => {
      const here = [brain.state.x, brain.state.y];
      if (here[0] === last[0] && here[1] === last[1]) return;
      expect(Math.abs(here[0] - last[0]) + Math.abs(here[1] - last[1])).toBe(1);
      expect(isWalkable(floor, here[0], here[1])).toBe(true);
      if (steps > 0) expect(now - lastAt).toBeGreaterThanOrEqual(PET_TIMING.stepMs - 100);
      last = here; lastAt = now; steps++;
    });
    expect(steps).toBeGreaterThan(10);
  });

  it('goes to keep someone company and sits next to them, looking at them', () => {
    const ada = { id: 'ada', x: 6, y: 6 };
    const brain = new PetBrain(floor, chance(3));
    const w = world({ people: [ada] });
    let visited = false;
    run(brain, w, 0, 30 * 60000, () => {
      const s = brain.state;
      if (s.activity !== 'visit' || s.path.length) return;
      visited = true;
      expect(s.with).toBe('ada');
      expect(Math.max(Math.abs(s.x - ada.x), Math.abs(s.y - ada.y))).toBe(1);
      expect([s.x, s.y]).not.toEqual([ada.x, ada.y]);
      const dx = ada.x - s.x, dy = ada.y - s.y;
      const facing = Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? 1 : 2) : dy < 0 ? 3 : 0;
      expect(s.dir).toBe(facing);
    });
    expect(visited).toBe(true);
  });

  it('visits nobody on do-not-disturb or in a meeting, but still keeps off their tile', () => {
    const brain = new PetBrain(floor, chance(7));
    const w = world({ people: [{ id: 'busy', x: 6, y: 6, free: false }] });
    run(brain, w, 0, 60 * 60000, () => {
      expect(brain.state.activity).not.toBe('visit');
      expect([brain.state.x, brain.state.y]).not.toEqual([6, 6]);
    });
  });

  it('ends a visit when its company walks off', () => {
    const ada = { id: 'ada', x: 6, y: 6 };
    const brain = new PetBrain(floor, chance(3));
    const w = world({ people: [ada] });
    let now = 0;
    for (; now < 30 * 60000 && !(brain.state.activity === 'visit' && !brain.state.path.length); now += 100) brain.update(now, w);
    expect(brain.state.activity).toBe('visit');
    ada.x = 12; ada.y = 1;
    brain.update(now + 100, w);
    expect(brain.state.with === 'ada' && brain.state.path.length === 0).toBe(false);
  });

  it('never ends up on the tile of a person, and gets up when someone steps onto its tile', () => {
    const people = [{ id: 'a', x: 5, y: 5 }, { id: 'b', x: 8, y: 7 }, { id: 'c', x: 2, y: 8 }];
    const brain = new PetBrain(floor, chance(11));
    const w = world({ people });
    run(brain, w, 0, 20 * 60000, () => {
      const s = brain.state;
      if (!s.path.length) expect(people.some(p => p.x === s.x && p.y === s.y)).toBe(false);
    });
    // Someone stands on it while it rests.
    const s = brain.state;
    s.path = []; s.restUntil = Number.MAX_SAFE_INTEGER; s.activity = 'nap';
    people.push({ id: 'd', x: s.x, y: s.y });
    brain.update(30 * 60000, w);
    expect(brain.state.activity !== 'nap' || brain.state.path.length > 0).toBe(true);
  });

  it('keeps out of a room whose Teams meeting runs, and leaves one when its meeting starts', () => {
    const brain = new PetBrain(floor, chance(5));
    const w = world({ people: [{ id: 'inside', x: 18, y: 5 }, { id: 'out', x: 6, y: 6 }], closed: [2] });
    run(brain, w, 0, 20 * 60000, () => {
      expect(roomAt(floor, brain.state.x, brain.state.y)?.id ?? 0).not.toBe(2);
      if (brain.state.activity === 'visit') expect(brain.state.with).toBe('out');
    });
    // Put into the room, then a meeting starts there: it walks out.
    // Someone is in (else it goes to bed), but on do-not-disturb.
    const open = world({ people: [{ id: 'busy', x: 1, y: 8, free: false }] });
    const inRoom = new PetBrain(floor, chance(5), 0, [18, 5]);
    inRoom.state.restUntil = Number.MAX_SAFE_INTEGER;
    inRoom.update(0, open);
    expect(inRoom.state.path).toEqual([]);
    let now = 100, left = false;
    for (; now < 5 * 60000 && !left; now += 100) { inRoom.update(now, w); left = roomAt(floor, inRoom.state.x, inRoom.state.y)?.id !== 2; }
    expect(left).toBe(true);
  });

  it('naps in the sun under a window by day, and in its bed at night', () => {
    // An office whose north wall is an outer one: windows.
    const sunny: Layout = { width: 12, height: 8, areas: [{ id: 1, kind: 'spawn', x: 0, y: 1, w: 12, h: 7, walled: true }], objects: [{ id: 1, v: 'dog', x: 10, y: 6 }] };
    const f = compileFloor(sunny);
    const day = new PetBrain(f, chance(2));
    const naps: [number, number][] = [];
    const someone = [{ id: 'busy', x: 1, y: 6, free: false }];
    run(day, world({ day: true, people: someone }), 0, 60 * 60000, () => { if (day.state.activity === 'nap' && !day.state.path.length) naps.push([day.state.x, day.state.y]); });
    expect(naps.length).toBeGreaterThan(0);
    for (const [, y] of naps) expect(y).toBeLessThanOrEqual(2);
    const night = new PetBrain(f, chance(2));
    run(night, world({ day: false, people: someone }), 0, 60 * 60000, () => { if (!night.state.path.length) expect([night.state.activity, night.state.x, night.state.y]).toEqual(['bed', ...night.spots.bed]); });
  });

  it('sleeps in its bed while nobody is in, wakes for the first who comes, and does not keep the same person company twice within half an hour', () => {
    const empty = new PetBrain(floor, chance(4));
    const people: { id: string; x: number; y: number }[] = [];
    const w = world({ people });
    run(empty, w, 0, 30 * 60000, () => { if (!empty.state.path.length) expect([empty.state.activity, empty.state.x, empty.state.y]).toEqual(['bed', ...empty.spots.bed]); });
    // Still night: Bo comes in (and stays asleep with it), then Ada; when day comes it goes to Ada, who came last.
    const night = { ...w, isDay: () => false };
    people.push({ id: 'bo', x: 6, y: 9 });
    empty.update(30 * 60000, night);
    people.push({ id: 'ada', x: 6, y: 6 });
    empty.update(30 * 60000 + 50, night);
    expect(empty.state.activity).toBe('bed');
    empty.update(30 * 60000 + 100, w);
    expect([empty.state.activity, empty.state.with]).toEqual(['visit', 'ada']);
    // Night falls while it keeps someone company: to bed at once, not only once the visit is over.
    const evening = { ...w, isDay: () => false };
    empty.state.restUntil = Number.MAX_SAFE_INTEGER;
    empty.update(30 * 60000 + 200, evening);
    expect(empty.state.activity).toBe('bed');
    const brain = new PetBrain(floor, chance(3));
    const visits: number[] = [];
    let was = '';
    run(brain, world({ people: [{ id: 'ada', x: 6, y: 6 }] }), 0, 3 * 3600000, now => {
      const at = brain.state.activity === 'visit' && !brain.state.path.length ? 'visit' : '';
      if (at && !was) visits.push(now);
      was = at;
    });
    expect(visits.length).toBeGreaterThan(1);
    for (let i = 1; i < visits.length; i++) expect(visits[i] - visits[i - 1]).toBeGreaterThanOrEqual(PET_TIMING.revisitMs);
  });

  it('does everything now and then: wanders, visits, naps, goes to its bed and its bowl', () => {
    const brain = new PetBrain(floor, chance(9));
    const w = world({ people: [{ id: 'ada', x: 6, y: 6 }] });
    const seen = new Set<string>();
    run(brain, w, 0, 6 * 3600000, () => { if (!brain.state.path.length) seen.add(brain.state.activity); });
    expect([...seen].sort()).toEqual(['bed', 'bowl', 'nap', 'visit', 'wander']);
  });
});

describe('the keeper of the pet', () => {
  function keeper() {
    const shown: (PetRecord | null)[] = [];
    let record: PetRecord | null = null;
    const updates: Partial<PetRecord>[] = [];
    const k = new PetKeeper({
      floor, world: world({ people: [{ id: 'ada', x: 6, y: 6 }] }),
      showPet: rec => { shown.push(rec); record = rec && { ...rec }; },
      updatePet: f => { updates.push(f); if (record) record = { ...record, ...f }; },
      position: () => ({ x: 6, y: 6 }),
    }, chance(4), 0);
    let now = 1_000_000;
    k.now = () => now;
    return { k, shown, updates, record: () => record, advance: (ms: number) => { now += ms; } };
  }

  it('lets the pet out and takes it away again', () => {
    const { k, shown, record } = keeper();
    k.start('cat', 'Mia');
    expect(record()).toMatchObject({ id: 'pet', kind: 'cat', name: 'Mia', pats: 0, activity: 'bed', moving: false, with: null });
    k.start('cat', 'Mia');
    expect(shown).toHaveLength(1);
    k.rename('dog', 'Bit');
    expect(record()).toMatchObject({ kind: 'dog', name: 'Bit' });
    k.stop();
    expect(shown.at(-1)).toBeNull();
    expect(k.pat('ada')).toBe(false);
  });

  it('says only what changed, and only when something did', () => {
    const { k, updates, advance } = keeper();
    k.start('dog', 'Bit');
    for (let i = 0; i < 3000; i++) { advance(100); k.tick(); }
    expect(updates.length).toBeGreaterThan(5);
    // A tick in the middle of a rest says nothing.
    expect(updates.length).toBeLessThan(3000 / 2);
  });

  it('is petted at most every few seconds by the same person, and not twice in a moment by anyone', () => {
    const { k, record, advance } = keeper();
    k.start('dog', 'Bit');
    expect(k.pat('ada')).toBe(true);
    expect(record()!.pats).toBe(1);
    advance(PAT_LIMITS.officeMs + 10);
    expect(k.pat('ada')).toBe(false);
    expect(k.pat('bo')).toBe(true);
    expect(k.pat('cy')).toBe(false);
    advance(PAT_LIMITS.perMemberMs);
    expect(k.pat('ada')).toBe(true);
    expect(record()!.pats).toBe(3);
  });
});
