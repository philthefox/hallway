import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ACTION_BUCKET, DX, DY, SIT_DWELL_MS, STEP_BUCKET, canStep, isWalkable, roomAt, type Dir } from '@vo/shared';
import { TestClient, sleep, startServer, until } from './testkit.ts';

/**
 * Sitting follows from the position (design: no "stand up" button). A figure that comes to a stop on a chair sits down,
 * facing the chair's way; a step stands it up; passing over a chair does not sit; a chair somebody sits on is not sat on twice.
 */
let server: Awaited<ReturnType<typeof startServer>>;
const clients: TestClient[] = [];
const join = async (name: string) => {
  const c = await (await new TestClient(server.base).devLogin(name)).connect();
  clients.push(c);
  return c;
};
const rested = (c: TestClient) => Object.assign(server.runtime.conns.get(c.memberId)!, { stepTokens: STEP_BUCKET.capacity, actTokens: ACTION_BUCKET.capacity });

/** Chairs out in the open (no room, no desk seat), each with a free tile next to it and the step from there onto the chair, and one on past it. */
function openChairs(): { seat: [number, number]; dir: Dir; from: [number, number]; into: Dir; past: [number, number] | null }[] {
  const f = server.runtime.floor, desks = new Set([...f.deskSeats.values()].map(([x, y]) => `${x},${y}`)), out = [];
  for (const [i, dir] of f.seats) {
    const x = i % f.width, y = Math.floor(i / f.width);
    if (desks.has(`${x},${y}`) || roomAt(f, x, y)) continue;
    for (const into of [0, 1, 2, 3] as Dir[]) {
      const fx = x - DX[into], fy = y - DY[into];
      if (!isWalkable(f, fx, fy) || f.seats.has(fy * f.width + fx) || !canStep(f, fx, fy, into)) continue;
      const past: [number, number] | null = canStep(f, x, y, into) && !f.seats.has((y + DY[into]) * f.width + x + DX[into]) ? [x + DX[into], y + DY[into]] : null;
      out.push({ seat: [x, y] as [number, number], dir: dir as Dir, from: [fx, fy] as [number, number], into, past });
      break;
    }
  }
  return out;
}

beforeAll(async () => { server = await startServer(); });
afterAll(async () => { for (const c of clients) c.close(); await server.close(); });

describe('sitting down by itself', () => {
  it('sits on a chair it stops on, facing the chair, and stands up with the next step', async () => {
    const ada = await join('Ada Sitter');
    const chair = openChairs()[0];
    expect(chair, 'the office plan has a chair out in the open').toBeDefined();
    await ada.walkTo(...chair.from);
    await sleep(SIT_DWELL_MS + 100);
    expect(ada.me.seated).toBe(false);
    rested(ada);
    await ada.result(ada.step(chair.into));
    expect([ada.me.x, ada.me.y]).toEqual(chair.seat);
    // Not at once: the next step may still come.
    expect(ada.me.seated).toBe(false);
    await until(() => ada.me.seated, SIT_DWELL_MS + 2000);
    expect(ada.me.dir).toBe(chair.dir);
    expect(server.runtime.member(ada.memberId)!.seated).toBe(true);
    // A step off: standing at once, for everybody (the server's record too).
    // Back the way it came (0 down and 3 up, 1 left and 2 right are each other's opposite).
    await ada.result(ada.step((3 - chair.into) as Dir));
    expect(ada.me.seated).toBe(false);
    expect(server.runtime.member(ada.memberId)!.seated).toBe(false);
    await sleep(SIT_DWELL_MS + 100);
    expect(ada.me.seated).toBe(false);
  });

  it('does not sit on a chair it passes over', async () => {
    const ben = await join('Ben Passer');
    const chair = openChairs().find(c => c.past);
    expect(chair).toBeDefined();
    await ben.walkTo(...chair!.from);
    rested(ben);
    const seen: boolean[] = [];
    const watch = setInterval(() => seen.push(server.runtime.member(ben.memberId)!.seated), 10);
    ben.step(chair!.into); await sleep(145);
    await ben.result(ben.step(chair!.into));
    await sleep(SIT_DWELL_MS + 100);
    clearInterval(watch);
    expect([ben.me.x, ben.me.y]).toEqual(chair!.past);
    expect(seen.some(Boolean)).toBe(false);
  });

  it('does not sit twice on one chair: who comes second stays standing on it', async () => {
    const [cleo, dan] = [await join('Cleo First'), await join('Dan Second')];
    const chair = openChairs()[1] ?? openChairs()[0];
    for (const c of [cleo, dan]) { await c.walkTo(...chair.from); rested(c); }
    await cleo.result(cleo.step(chair.into));
    await until(() => cleo.me.seated, SIT_DWELL_MS + 2000);
    await dan.result(dan.step(chair.into));
    await sleep(SIT_DWELL_MS + 200);
    expect([dan.me.x, dan.me.y]).toEqual(chair.seat);
    expect(dan.me.seated).toBe(false);
    expect(cleo.me.seated).toBe(true);
  });

  it('sits again after a reload on a chair, as the position says', async () => {
    const eve = await join('Eve Reloader');
    const chair = openChairs().at(-1)!;
    await eve.walkTo(...chair.from);
    rested(eve);
    await eve.result(eve.step(chair.into));
    await until(() => eve.me.seated, SIT_DWELL_MS + 2000);
    eve.close();
    await sleep(300);
    const again = await (await new TestClient(server.base).devLogin('Eve Reloader')).connect();
    clients.push(again);
    await until(() => !!again.me && again.me.online);
    expect([again.me.x, again.me.y]).toEqual(chair.seat);
    expect(again.me.seated).toBe(true);
    expect(again.me.dir).toBe(chair.dir);
  });
});
