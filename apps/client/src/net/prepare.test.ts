import { describe, expect, it } from 'vitest';
import { COOL_MS, KEEP_MS, MeetingPrep, REPORT_RETRY_MS, STILL_MS, bookedMeetingRuns, openPrepared, pressPrepared, reportOpened, type PrepClock, type Ready } from './prepare.ts';
import type { MeetingAnswer } from './talk.ts';

const ready = (key: string, url = `https://teams.test/${key}`): Ready => ({ ok: true, url, key, booking: null, uninvited: null });

/** A clock that only moves when the test says so, and an office that answers when the test lets it. */
function setup(answer: (n: number) => MeetingAnswer | null = () => ready('group:g1')) {
  let now = 1_000_000;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  let ids = 0;
  const clock: PrepClock = {
    now: () => now,
    later: (fn, ms) => { const id = ++ids; timers.push({ at: now + ms, fn, id }); return id; },
    cancel: id => { const i = timers.findIndex(t => t.id === id); if (i >= 0) timers.splice(i, 1); },
  };
  let asked = 0;
  const prep = new MeetingPrep(async () => answer(++asked), clock);
  const pass = async (ms: number) => {
    now += ms;
    for (const t of timers.filter(t => t.at <= now)) { timers.splice(timers.indexOf(t), 1); t.fn(); }
    // What the office answered is taken in.
    await new Promise(r => setTimeout(r, 0));
  };
  return { prep, pass, asked: () => asked, timers };
}

describe('preparing the meeting ahead', () => {
  it('asks once the person has stood still for two seconds, and keeps the link for that place', async () => {
    const s = setup();
    s.prep.stand('group:g1', '20,28', true);
    await s.pass(STILL_MS - 1);
    expect(s.asked()).toBe(0);
    await s.pass(1);
    expect(s.asked()).toBe(1);
    expect(s.prep.link('group:g1')).toEqual(ready('group:g1'));
    // Standing on, or standing still again at the same place, asks nothing more.
    s.prep.stand('group:g1', '20,29', true);
    await s.pass(STILL_MS * 3);
    expect(s.asked()).toBe(1);
  });

  it('asks nothing when the person walks on within the second', async () => {
    const s = setup();
    s.prep.stand('group:g1', '20,28', true);
    await s.pass(STILL_MS - 400);
    // A step: the wait starts again.
    s.prep.stand('group:g1', '21,28', true);
    await s.pass(STILL_MS - 400);
    expect(s.asked()).toBe(0);
    // Walked on and away from everyone.
    s.prep.stand(null, '22,28', false);
    await s.pass(STILL_MS * 5);
    expect(s.asked()).toBe(0);
    expect(s.prep.waiting).toBe(false);
  });

  it('asks nothing where it may not: talking off, a guest, a booking to join, something in the way', async () => {
    const s = setup();
    s.prep.stand('room:7', '24,34', false);
    await s.pass(STILL_MS * 2);
    expect(s.asked()).toBe(0);
    // Becoming possible while standing there starts the second.
    s.prep.stand('room:7', '24,34', true);
    await s.pass(STILL_MS);
    expect(s.asked()).toBe(1);
  });

  it('keeps the link under the place the office names, and keeps nothing it did not get', async () => {
    const s = setup(n => (n === 1 ? null : ready('group:g2')));
    s.prep.stand('group:g1', '20,28', true);
    await s.pass(STILL_MS);
    expect(s.prep.link('group:g1')).toBeNull();
    // Re-formed under another id while the office answered.
    s.prep.stand('group:g1', '20,29', true);
    await s.pass(STILL_MS);
    expect(s.prep.link('group:g1')).toBeNull();
    expect(s.prep.link('group:g2')).toEqual(ready('group:g2'));
  });

  it('asks again for a link older than ten minutes', async () => {
    const s = setup(n => ready('room:7', `https://teams.test/${n}`));
    s.prep.stand('room:7', '24,34', true);
    await s.pass(STILL_MS);
    expect(s.prep.link('room:7')?.url).toBe('https://teams.test/1');
    s.prep.stand(null, '', false);
    await s.pass(KEEP_MS);
    expect(s.prep.link('room:7')).toBeNull();
    s.prep.stand('room:7', '24,34', true);
    await s.pass(STILL_MS);
    expect(s.asked()).toBe(2);
    expect(s.prep.link('room:7')?.url).toBe('https://teams.test/2');
  });

  it('forgets a link the office let go of, and everything when the connection starts over', async () => {
    const s = setup(n => ready(n === 1 ? 'group:g1' : 'room:7'));
    s.prep.stand('group:g1', '20,28', true);
    await s.pass(STILL_MS);
    s.prep.stand('room:7', '24,34', true);
    await s.pass(STILL_MS);
    expect(s.prep.link('group:g1')).not.toBeNull();
    s.prep.gone('group:g1', false);
    expect(s.prep.link('group:g1')).toBeNull();
    expect(s.prep.link('room:7')).not.toBeNull();
    s.prep.clear();
    expect(s.prep.link('room:7')).toBeNull();
  });

  it('does not prepare the same place again for ten minutes after its prepared meeting went unopened', async () => {
    const s = setup(n => ready(n === 1 ? 'group:g1' : 'group:g2'));
    s.prep.stand('group:g1', '20,28', true, 'people:a,b');
    await s.pass(STILL_MS);
    s.prep.gone('group:g1', true);
    s.prep.stand(null, '', false);
    // The same two people stand together again: a new group id, the same place.
    s.prep.stand('group:g2', '20,28', true, 'people:a,b');
    await s.pass(STILL_MS * 3);
    expect(s.asked()).toBe(1);
    // Someone else is another place.
    s.prep.stand('group:g3', '30,28', true, 'people:a,c');
    await s.pass(STILL_MS);
    expect(s.asked()).toBe(2);
    // Ten minutes on, the first place is prepared again.
    s.prep.stand(null, '', false);
    await s.pass(COOL_MS);
    s.prep.stand('group:g4', '20,28', true, 'people:a,b');
    await s.pass(STILL_MS);
    expect(s.asked()).toBe(3);
  });

  it('tells the office again when it did not answer or asked to wait, and gives up after a few tries or at a refusal', async () => {
    const slept: number[] = [];
    const sleep = async (ms: number) => { slept.push(ms); };
    const answers: MeetingAnswer[] = [{ ok: false, problem: 'offline', wait: 0 }, { ok: false, problem: 'rate_limited', wait: 30 }, ready('group:g1')];
    const always = () => true;
    expect(await reportOpened(async () => answers.shift()!, always, sleep)).toEqual({ answer: ready('group:g1'), retried: true, stopped: false });
    expect(slept).toEqual([REPORT_RETRY_MS[0], 30000]);
    slept.length = 0;
    let asked = 0;
    expect(await reportOpened(async () => { asked++; return { ok: false, problem: 'offline', wait: 0 }; }, always, sleep)).toMatchObject({ answer: { ok: false, problem: 'offline' }, retried: true });
    expect(asked).toBe(REPORT_RETRY_MS.length + 1);
    asked = 0;
    // A refusal, among them the office's 409 for a link that is not the one of where the person stands now.
    expect(await reportOpened(async () => { asked++; return { ok: false, problem: 'failed', wait: 0 }; }, always, sleep)).toEqual({ answer: { ok: false, problem: 'failed', wait: 0 }, retried: false, stopped: false });
    expect(asked).toBe(1);
    // The first answer, right away: not a retry. Only that one may open another link (Deck.tsx).
    expect((await reportOpened(async () => ready('room:7'), always, sleep)).retried).toBe(false);
  });

  it('stops telling the office once it stopped or someone else signed in', async () => {
    let asked = 0, me = 'm1', running = true;
    const still = () => running && me === 'm1';
    const offline = async (): Promise<MeetingAnswer> => { asked++; return { ok: false, problem: 'offline', wait: 0 }; };
    // Signed out, and someone else in, during the first pause.
    const r = await reportOpened(offline, still, async () => { me = 'm2'; });
    expect(r).toMatchObject({ stopped: true, retried: false });
    expect(asked).toBe(1);
    asked = 0; me = 'm1';
    let pauses = 0;
    expect(await reportOpened(offline, still, async () => { if (++pauses === 2) running = false; })).toMatchObject({ stopped: true, retried: true });
    expect(asked).toBe(2);
  });

  it('frees the button as soon as the tab is open, and lets the report finish on its own', async () => {
    let finish!: (r: { answer: MeetingAnswer; retried: boolean; stopped: boolean }) => void;
    const ended: unknown[] = [];
    let reported = 0;
    const report = () => { reported++; return new Promise<{ answer: MeetingAnswer; retried: boolean; stopped: boolean }>(r => { finish = r; }); };
    // The report never answers while the press is over.
    expect(await pressPrepared(Promise.resolve(true), report, r => ended.push(r))).toBe(true);
    expect(reported).toBe(1);
    expect(ended).toEqual([]);
    finish({ answer: ready('group:g1'), retried: true, stopped: false });
    await new Promise(r => setTimeout(r, 0));
    expect(ended).toEqual([{ answer: ready('group:g1'), retried: true, stopped: false }]);
    // Nothing opened: nothing is told.
    expect(await pressPrepared(Promise.resolve(false), report, r => ended.push(r))).toBe(false);
    expect(reported).toBe(1);
  });

  it('opens a prepared link at once, before anything is awaited, so that it happens inside the click', async () => {
    const s = setup();
    s.prep.stand('group:g1', '20,28', true);
    await s.pass(STILL_MS);
    const opened: string[] = [];
    const open = (url: string) => { opened.push(url); return Promise.resolve(true); };
    const press = openPrepared(s.prep, 'group:g1', false, open);
    // Synchronously: no promise had a chance to settle in between.
    expect(opened).toEqual(['https://teams.test/group:g1']);
    expect(press?.ready.url).toBe('https://teams.test/group:g1');
    expect(await press!.shown).toBe(true);
  });

  it('leaves the press to the office when nothing is prepared, or when a booked meeting is the one to join', async () => {
    const s = setup();
    const opened: string[] = [];
    const open = (url: string) => { opened.push(url); return Promise.resolve(true); };
    expect(openPrepared(s.prep, 'room:7', false, open)).toBeNull();
    s.prep.keep('room:7', ready('room:7'));
    expect(openPrepared(s.prep, 'room:7', true, open)).toBeNull();
    expect(opened).toEqual([]);
  });
});

describe('a booked meeting handed out at preparing', () => {
  it('is not kept under the room: after the booking a press opens the room\'s own meeting, not the old one', async () => {
    const booked: Ready = { ...ready('room:7', 'https://teams.test/booked'), booking: { subject: 'Review', end: 2_000_000 } };
    let answer: MeetingAnswer = booked;
    const s = setup(() => answer);
    s.prep.stand('room:7', '24,34', true);
    await s.pass(STILL_MS);
    expect(s.asked()).toBe(1);
    expect(s.prep.link('room:7')).toBeNull();
    // Nothing kept, so standing still there again asks once more, and the room's own link is kept then.
    answer = ready('room:7');
    s.prep.stand('room:7', '24,35', true);
    await s.pass(STILL_MS);
    expect(s.asked()).toBe(2);
    expect(s.prep.link('room:7')).toEqual(ready('room:7'));
  });
});

describe('whether a booked meeting runs in the room, so that nothing is prepared there', () => {
  it('while a booking with a Teams meeting runs, a room held by a meeting of a calendar included, invited or not', () => {
    expect(bookedMeetingRuns([{ online: true }], false, false)).toBe(true);
    // A booking without a Teams meeting leaves the room its own meeting, which may be prepared.
    expect(bookedMeetingRuns([{ online: false }], false, false)).toBe(false);
    // Two overlap: any of them with a Teams meeting counts, whichever is named first, as at the office.
    expect(bookedMeetingRuns([{ online: false }, { online: true }], false, false)).toBe(true);
  });

  it('nothing running is an answer when the page has the bookings: what was told before no longer counts', () => {
    // The booking was cancelled or ended early: preparing goes on at once, not at the end once told.
    expect(bookedMeetingRuns([], true, true)).toBe(false);
    expect(bookedMeetingRuns([{ online: false }], true, true)).toBe(false);
  });

  it('without the bookings of the room, by what the office answered at the last press', () => {
    expect(bookedMeetingRuns(null, false, false)).toBe(false);
    expect(bookedMeetingRuns(null, true, false)).toBe(true);
    expect(bookedMeetingRuns(null, false, true)).toBe(true);
  });
});
