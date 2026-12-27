import { describe, expect, it } from 'vitest';
import { dayCache } from './days.ts';

type R = { events: string[] } | { error: string };

function harness() {
  const asked: string[] = [];
  const pending: ((r: R) => void)[] = [];
  let t = 0;
  const cache = dayCache<R>(key => { asked.push(key); return new Promise<R>(res => pending.push(res)); }, r => 'events' in r, () => t);
  return { cache, asked, answer: (r: R) => pending.shift()!(r), at: (ms: number) => { t = ms; } };
}

describe('the days of the calendar', () => {
  it('sends one request for a day however many ask while it is out, and gives all the same answer', async () => {
    const h = harness();
    const a = h.cache.load('d1'), b = h.cache.load('d1', 60_000), c = h.cache.load('d1');
    expect(h.asked).toEqual(['d1']);
    expect(a).toBe(b);
    h.answer({ events: ['x'] });
    expect(await Promise.all([a, b, c])).toEqual([{ events: ['x'] }, { events: ['x'] }, { events: ['x'] }]);
  });

  it('asks for another day separately', () => {
    const h = harness();
    void h.cache.load('d1');
    void h.cache.load('d2');
    expect(h.asked).toEqual(['d1', 'd2']);
  });

  it('hands out an answer younger than the age the caller accepts, and asks again once it is older', async () => {
    const h = harness();
    const first = h.cache.load('d1');
    h.answer({ events: ['x'] });
    await first;
    h.at(59_000);
    expect(await h.cache.load('d1', 60_000)).toEqual({ events: ['x'] });
    expect(h.asked).toEqual(['d1']);
    // Without an age, or past it: read anew.
    const second = h.cache.load('d1');
    expect(h.asked).toEqual(['d1', 'd1']);
    h.answer({ events: ['y'] });
    expect(await second).toEqual({ events: ['y'] });
    h.at(70_000);
    expect(await h.cache.load('d1', 60_000)).toEqual({ events: ['y'] });
    expect(h.asked).toEqual(['d1', 'd1']);
    h.at(200_000);
    void h.cache.load('d1', 60_000);
    expect(h.asked).toEqual(['d1', 'd1', 'd1']);
  });

  it('reads anew when asked without an age, also when the clock has not moved since', async () => {
    const h = harness();
    const a = h.cache.load('d1');
    h.answer({ events: ['x'] });
    await a;
    void h.cache.load('d1');
    expect(h.asked).toEqual(['d1', 'd1']);
  });

  it('keeps no failed answer and no rejected request', async () => {
    const h = harness();
    const a = h.cache.load('d1');
    h.answer({ error: 'cal.error.generic' });
    await a;
    void h.cache.load('d1', 60_000);
    expect(h.asked).toEqual(['d1', 'd1']);

    let fail: (e: Error) => void = () => {};
    const broken = dayCache<R>(() => new Promise<R>((_, rej) => { fail = rej; }), () => true);
    const p = broken.load('d1');
    fail(new Error('offline'));
    await expect(p).rejects.toThrow('offline');
    let again = 0;
    const counting = dayCache<R>(() => { again++; return Promise.resolve({ events: [] }); }, () => true);
    await counting.load('d1');
    await counting.load('d1', 1000);
    expect(again).toBe(1);
    counting.clear();
    await counting.load('d1', 1000);
    expect(again).toBe(2);
  });
});
