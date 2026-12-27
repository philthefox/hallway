import { describe, expect, it } from 'vitest';
import { ACTIONS_MAX, BACK_MS, EMPTY, LIFE, SEEN_MS, WAITING_MAX, close, lifeOf, missed, push, shown, stays, tick, waiting, type Queue, type Toast } from './toasts.ts';

const run = () => {};
const act = (id: string) => ({ id, label: id, run });
let next = 1;
const plain = (text = 'said', at = 0): Toast => ({ id: next++, text, tone: 'info', at });
const warn = (text = 'wrong'): Toast => ({ id: next++, text, tone: 'warn', at: 0 });
const withAct = (...ids: string[]): Toast => ({ id: next++, text: 'waved', tone: 'info', at: 0, actions: ids.map(act) });
const of = (...toasts: Toast[]): Queue => toasts.reduce((q, t) => push(q, t).queue, EMPTY);

describe('how long a toast stays', () => {
  it('5 seconds plain, 8 with something to do, a warning until it is closed', () => {
    expect(lifeOf(plain())).toBe(5000);
    expect(lifeOf(withAct('undo'))).toBe(8000);
    expect(lifeOf(warn())).toBe(Infinity);
    expect(LIFE).toEqual({ plain: 5000, action: 8000 });
  });

  it('leaves when its time is up, and the one behind it comes back with the time it had left', () => {
    const a = withAct('undo'), b = plain('b');
    let q = tick(of(a), 1000).queue;
    q = push(q, b).queue;
    expect(shown(q)).toBe(b);
    let r = tick(q, 4999);
    expect(r.expired).toBeNull();
    r = tick(r.queue, 1);
    expect(r.expired).toBe(b);
    q = r.queue;
    expect(shown(q)?.id).toBe(a.id);
    // The one that waited was not counted down meanwhile: 7 of its 8 seconds are left.
    expect(tick(q, 6999).expired).toBeNull();
    expect(tick(q, 7000).expired?.id).toBe(a.id);
  });

  it('gives the one that comes back the time to be read', () => {
    const a = withAct('undo'), b = plain('b');
    let q = tick(of(a), LIFE.action - 100).queue;
    q = push(q, b).queue;
    q = tick(q, LIFE.plain).queue;
    expect(q.entries).toEqual([{ toast: a, left: BACK_MS }]);
    // The same when the newer one is closed.
    let c = push(tick(of(a), LIFE.action - 100).queue, b).queue;
    c = close(c, b.id);
    expect(c.entries[0].left).toBe(BACK_MS);
  });

  it('stands still while the pointer or the focus is on it', () => {
    const a = plain();
    let q = of(a);
    q = tick(q, 3000).queue;
    const paused = tick(q, 60_000, true);
    expect(paused.expired).toBeNull();
    expect(paused.queue).toBe(q);
    expect(tick(paused.queue, 1999).expired).toBeNull();
    expect(tick(paused.queue, 2000).expired).toBe(a);
  });

  it('a warning stays however long, until it is closed', () => {
    const w = warn();
    const q = of(plain(), w);
    expect(stays(q)).toBe(true);
    const later = tick(q, 3_600_000);
    expect(later.expired).toBeNull();
    expect(shown(later.queue)).toBe(w);
    const closed = close(later.queue, w.id);
    expect(shown(closed)?.tone).toBe('info');
    expect(stays(closed)).toBe(false);
    // A newer toast takes its place for its time, then the warning is back, still until it is closed.
    const said = plain('said');
    const over = push(q, said).queue;
    expect(shown(over)).toBe(said);
    const again = tick(over, LIFE.plain);
    expect(shown(again.queue)).toBe(w);
    expect(stays(again.queue)).toBe(true);
  });
});

describe('one toast at a time', () => {
  it('shows the newest and counts the rest as "+n"', () => {
    expect(shown(EMPTY)).toBeNull();
    expect(waiting(EMPTY)).toBe(0);
    const q = of(plain('a'), plain('b'), plain('c'));
    expect(shown(q)?.text).toBe('c');
    expect(waiting(q)).toBe(2);
    expect(waiting(of(plain()))).toBe(0);
  });

  it('a plain one that was read does not come back; one with something to do, a warning and one hardly seen do', () => {
    const a = plain('a');
    expect(push(tick(of(a), SEEN_MS).queue, plain('b')).queue.entries.map(e => e.toast.text)).toEqual(['b']);
    expect(push(tick(of(a), SEEN_MS - 1).queue, plain('b')).queue.entries.map(e => e.toast.text)).toEqual(['b', 'a']);
    expect(waiting(push(tick(of(withAct('undo')), 6000).queue, plain('b')).queue)).toBe(1);
    expect(waiting(push(tick(of(warn()), 60_000).queue, plain('b')).queue)).toBe(1);
  });

  it('takes a toast once, by its id', () => {
    const a = plain();
    const q = of(a);
    expect(push(q, a).queue).toBe(q);
  });

  it('lets no more than a handful wait: the oldest waiting one that only informs gives way, never a warning or the newest', () => {
    const bad = warn(), keep = withAct('undo'), oldest = plain('oldest');
    let q = of(bad, keep, oldest);
    for (let i = 0; i < WAITING_MAX - 2; i++) q = push(q, plain(`p${i}`)).queue;
    expect(waiting(q)).toBe(WAITING_MAX);
    const r = push(q, plain('last'));
    expect(waiting(r.queue)).toBe(WAITING_MAX);
    expect(r.dropped).toEqual([oldest]);
    expect(shown(r.queue)?.text).toBe('last');
    expect(r.queue.entries.map(e => e.toast.id)).toContain(keep.id);
    expect(r.queue.entries.map(e => e.toast.id)).toContain(bad.id);
  });

  it('closing one that waits leaves the one on screen alone', () => {
    const a = plain('a'), b = plain('b');
    const q = close(tick(of(a, b), 1000).queue, a.id);
    expect(q.entries).toEqual([{ toast: b, left: 4000 }]);
    expect(close(q, 9999)).toBe(q);
  });
});

describe('what a toast offers', () => {
  it('is at most two things', () => {
    expect(ACTIONS_MAX).toBe(2);
    const q = of(withAct('undo', 'show', 'more'));
    expect(shown(q)?.actions?.map(a => a.id)).toEqual(['undo', 'show']);
  });

});

describe('a toast taken back by who said it', () => {
  it('removes exactly that one: the others keep their order and the time they had left', () => {
    const a = withAct('undo'), b = withAct('open'), c = plain('c');
    let q = tick(of(a), 3000).queue;
    q = tick(push(q, b).queue, 1000).queue;
    q = push(q, c).queue;
    // On screen c, behind it b (7 s left) and a (5 s left). b is taken back.
    const after = close(q, b.id);
    expect(after.entries.map(e => e.toast.id)).toEqual([c.id, a.id]);
    expect(after.entries.map(e => e.left)).toEqual([LIFE.plain, 5000]);
    // Taken back a second time, or one that was never said: nothing changes.
    expect(close(after, b.id)).toBe(after);
    expect(close(after, 987654)).toBe(after);
  });
  it('taking back the one on screen brings the next, and no other leaves', () => {
    const a = withAct('undo'), b = warn(), c = plain('c');
    const q = of(a, b, c);
    const after = close(q, c.id);
    expect(after.entries.map(e => e.toast.id)).toEqual([b.id, a.id]);
  });
});

describe('the life of a toast, start to end', () => {
  const steps = (q: Queue, ms: number, step = 250): { queue: Queue; gone: number | null } => {
    let gone: number | null = null;
    for (let at = step; at <= ms; at += step) { const r = tick(q, step); q = r.queue; if (r.expired && gone === null) gone = at; }
    return { queue: q, gone };
  };
  it('a plain toast lives its full five seconds, counted in the steps of the page', () => {
    const a = plain('Link copied');
    expect(steps(of(a), 4750).gone).toBeNull();
    expect(steps(of(a), 6000).gone).toBe(5000);
  });
  it('an undo toast of a booking lives its eight seconds, however long or short its sentence', () => {
    for (const text of ['Booked.', '"North Star" is being booked, until 14:30. '.repeat(4)]) {
      const undo: Toast = { id: next++, text, tone: 'info', at: 0, actions: [act('undo')] };
      expect(steps(of(undo), 7750).gone).toBeNull();
      expect(steps(of(undo), 9000).gone).toBe(8000);
    }
  });
  it('an undo toast is not cut short by what is said after it: it comes back with what it had left', () => {
    const undo = withAct('undo');
    let q = tick(of(undo), 3000).queue;
    const b = plain('b');
    q = push(q, b).queue;
    // The plain one has the screen for its five seconds; the time of the undo toast stands still meanwhile.
    const r = steps(q, 5000);
    expect(r.gone).toBe(5000);
    expect(shown(r.queue)).toBe(undo);
    expect(r.queue.entries[0].left).toBe(5000);
    expect(steps(r.queue, 4750).gone).toBeNull();
    expect(steps(r.queue, 5000).gone).toBe(5000);
  });
  it('keeps the order: the newest on screen, then those behind it from the newest to the oldest', () => {
    const a = withAct('a'), b = warn('b'), c = withAct('c'), d = plain('d');
    const q = of(a, b, c, d);
    expect(q.entries.map(e => e.toast.id)).toEqual([d.id, c.id, b.id, a.id]);
    // d leaves when its time is up, c after its eight seconds, the warning stays until closed, then a.
    let r = tick(q, 5000);
    expect(r.expired).toBe(d);
    r = tick(r.queue, 8000);
    expect(r.expired).toBe(c);
    expect(tick(r.queue, 60_000).queue).toBe(r.queue);
    expect(close(r.queue, b.id).entries.map(e => e.toast.id)).toEqual([a.id]);
  });
});

describe('what counts as not seen', () => {
  it('is a toast that never reached the screen, and one whose offer nobody took', () => {
    expect(missed('dropped', plain())).toBe(true);
    expect(missed('expired', withAct('undo'))).toBe(true);
    expect(missed('expired', plain())).toBe(false);
    expect(missed('closed', withAct('undo'))).toBe(false);
    expect(missed('acted', withAct('undo'))).toBe(false);
  });
});
