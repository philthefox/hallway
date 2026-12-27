import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NOTCH_ZOOM } from '../input/zoom.ts';
import { CONTEXT_WAIT_MS, ContextWatch, MapRetries, figureDirt, LAYOUT_PASSES, NO_OPENING, atlasSize, beatDraws, moverDirt, nearScreen, openingStep, settleView, themeWork, type OpeningEvent, type OpeningState } from './stageState.ts';

const run = (events: OpeningEvent[], from: OpeningState = NO_OPENING) => events.reduce((s, e) => openingStep(s.state, e), { state: from, plays: false, ended: false });

describe('the opening: arm, play, cut', () => {
  it('goes from the dark plan through the sequence to its end', () => {
    expect(run(['arm']).state).toEqual({ armed: true, started: false, cut: false });
    const playing = run(['arm', 'play']);
    expect(playing.plays).toBe(true);
    expect(playing.state).toEqual({ armed: true, started: true, cut: false });
    const over = run(['arm', 'play', 'end']);
    expect(over.ended).toBe(true);
    expect(over.state).toEqual(NO_OPENING);
  });
  it('begins from nothing when the map came up after the first visit was decided', () => {
    expect(run(['play']).plays).toBe(true);
  });
  it('does not begin after all when it was cut on the dark plan', () => {
    const cut = run(['arm', 'cut']);
    expect(cut.ended).toBe(true);
    expect(cut.state).toEqual({ armed: false, started: false, cut: true });
    const asked = run(['arm', 'cut', 'play']);
    expect(asked.plays).toBe(false);
    // Told once: the cut is used up.
    expect(asked.state).toEqual(NO_OPENING);
  });
  it('cut while it plays ends it, and leaves nothing behind', () => {
    const cut = run(['arm', 'play', 'cut']);
    expect(cut.ended).toBe(true);
    expect(cut.state).toEqual(NO_OPENING);
    expect(run(['arm', 'play', 'cut', 'play']).plays).toBe(true);
  });
  it('plays again when the first visit is asked for again, whatever was cut before', () => {
    // A key on the dark plan, and the hints took over without ever asking for the lights: the cut stayed.
    const stale = run(['arm', 'cut']).state;
    expect(stale.cut).toBe(true);
    expect(run(['replay', 'play'], stale).plays).toBe(true);
    // Armed again since (another office): what was cut before does not count either.
    expect(run(['arm', 'play'], stale).plays).toBe(true);
  });
  it('a dark plan nobody begins is given up without counting as cut', () => {
    const gone = run(['arm', 'expire']);
    expect(gone.ended).toBe(true);
    expect(gone.state).toEqual(NO_OPENING);
    expect(run(['arm', 'expire', 'play']).plays).toBe(true);
  });
  it('a cut or an end without an opening is nothing', () => {
    expect(run(['cut'])).toEqual({ state: NO_OPENING, plays: false, ended: false });
    expect(run(['end']).ended).toBe(false);
  });
});

describe('where a zoom by hand comes to rest', () => {
  const over = 11 / 32;
  it('stays in the detail level on a stop, one notch of the wheel one stop on', () => {
    expect(settleView(2 * NOTCH_ZOOM, over, 1, 2, 'near')).toEqual({ mode: 'near', zoom: 3, entered: false });
    expect(settleView(2.9, over, 1, 2, 'near')).toEqual({ mode: 'near', zoom: 3, entered: false });
  });
  it('comes into the overview from the lowest stop, and says that it just did', () => {
    expect(settleView(1 / NOTCH_ZOOM, over, 1, 1, 'near')).toEqual({ mode: 'over', zoom: over, entered: true });
    expect(settleView(0.4, over, 1, 1, 'near')).toEqual({ mode: 'over', zoom: over, entered: true });
  });
  it('stays the overview without entering it again, and leaves it one notch in', () => {
    expect(settleView(over * 1.04, over, 1, over, 'over')).toEqual({ mode: 'over', zoom: over, entered: false });
    expect(settleView(over * NOTCH_ZOOM, over, 1, over, 'over')).toEqual({ mode: 'near', zoom: 1, entered: false });
  });
});

describe('what a figure that moved costs', () => {
  it('nothing when it is out of sight and carries no signal', () => {
    expect(moverDirt({ onScreen: false, marked: false })).toEqual({ draw: false, hud: false, overlay: false });
  });
  it('a picture and its tag when it is in sight, the signals only when it carries one', () => {
    expect(moverDirt({ onScreen: true, marked: false })).toEqual({ draw: true, hud: true, overlay: false });
    expect(moverDirt({ onScreen: true, marked: true })).toEqual({ draw: true, hud: true, overlay: true });
    // The outline of a conversation may reach into the window though this member of it does not.
    expect(moverDirt({ onScreen: false, marked: true })).toEqual({ draw: true, hud: false, overlay: true });
  });
  it('counts as in sight a little beyond the edge, where its tag still shows', () => {
    expect(nearScreen(640, 400, 1280, 800, 100, 60)).toBe(true);
    expect(nearScreen(-99, 400, 1280, 800, 100, 60)).toBe(true);
    expect(nearScreen(-101, 400, 1280, 800, 100, 60)).toBe(false);
    expect(nearScreen(640, 861, 1280, 800, 100, 60)).toBe(false);
  });
});

describe('what a beat of the clock draws', () => {
  it('only the walking dashes of the own open conversation', () => {
    expect(beatDraws({ dashes: false, frozen: false, still: false })).toBe(false);
    expect(beatDraws({ dashes: true, frozen: false, still: false })).toBe(true);
    expect(beatDraws({ dashes: true, frozen: true, still: false })).toBe(false);
    expect(beatDraws({ dashes: true, frozen: false, still: true })).toBe(false);
  });
});

describe('a change of theme', () => {
  it('builds the static world again only for another world, and only once there is one', () => {
    expect(themeWork('day', 'evening', true).statics).toBe(true);
    expect(themeWork('day', 'day', true).statics).toBe(false);
    // Before the map is built: the theme is set first, and the one build that follows is in it.
    expect(themeWork('day', 'evening', false).statics).toBe(false);
    expect(themeWork('day', 'plan', true).tags).toBe(true);
  });
});

describe('the size of the atlas', () => {
  it('grows with the pixel ratio, so a sharp screen holds as many tags', () => {
    expect(atlasSize(1)).toBe(2048);
    expect(atlasSize(2)).toBe(2048);
    expect(atlasSize(3)).toBe(4096);
    // The same number of tags fits: their area grows by 9/4 from ratio 2 to 3, the atlas by 4.
    expect(atlasSize(3) ** 2 / 3 ** 2).toBeGreaterThanOrEqual(atlasSize(2) ** 2 / 2 ** 2);
    expect(LAYOUT_PASSES).toBe(2);
  });
});

describe('a lost graphics context', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const watch = () => { const said: string[] = []; return { said, w: new ContextWatch({ restore: () => said.push('restore'), fail: () => said.push('fail') }) }; };
  it('is built again when it comes back in time', () => {
    const { said, w } = watch();
    w.lose();
    expect(w.lost).toBe(true);
    vi.advanceTimersByTime(CONTEXT_WAIT_MS - 1);
    w.restore();
    expect(w.lost).toBe(false);
    vi.advanceTimersByTime(CONTEXT_WAIT_MS * 2);
    expect(said).toEqual(['restore']);
  });
  it('has failed when it does not come back', () => {
    const { said, w } = watch();
    w.lose();
    vi.advanceTimersByTime(CONTEXT_WAIT_MS);
    expect(said).toEqual(['fail']);
    // Coming back after that is still taken: whoever listens decides what it is worth.
    w.restore();
    expect(said).toEqual(['fail', 'restore']);
  });
  it('lost twice waits once, from the second time, and a restore nobody lost is nothing', () => {
    const { said, w } = watch();
    w.restore();
    w.lose();
    vi.advanceTimersByTime(CONTEXT_WAIT_MS - 10);
    w.lose();
    vi.advanceTimersByTime(CONTEXT_WAIT_MS - 10);
    expect(said).toEqual([]);
    vi.advanceTimersByTime(10);
    expect(said).toEqual(['fail']);
  });
  it('does not count the time the page is hidden', () => {
    const { said, w } = watch();
    w.lose();
    vi.advanceTimersByTime(1000);
    w.visible(false);
    // The laptop sleeps, the tab is in the background: an hour is nothing.
    vi.advanceTimersByTime(3600_000);
    expect(said).toEqual([]);
    w.visible(true);
    vi.advanceTimersByTime(CONTEXT_WAIT_MS - 1000 - 1);
    expect(said).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(said).toEqual(['fail']);
  });
  it('takes a context that comes back when the person does, however long they were away', () => {
    const { said, w } = watch();
    w.visible(false);
    // Lost while hidden: the wait does not even begin.
    w.lose();
    vi.advanceTimersByTime(3600_000);
    expect(said).toEqual([]);
    w.visible(true);
    vi.advanceTimersByTime(CONTEXT_WAIT_MS - 1);
    w.restore();
    vi.advanceTimersByTime(CONTEXT_WAIT_MS);
    expect(said).toEqual(['restore']);
  });
  it('hidden and shown over and over adds up the visible time only, and told twice is told once', () => {
    const { said, w } = watch();
    w.lose();
    for (let i = 0; i < 3; i++) { vi.advanceTimersByTime(1000); w.visible(false); w.visible(false); vi.advanceTimersByTime(60_000); w.visible(true); w.visible(true); }
    vi.advanceTimersByTime(999);
    expect(said).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(said).toEqual(['fail']);
    // Hidden after it failed: nothing runs again.
    w.visible(false); w.visible(true);
    vi.advanceTimersByTime(CONTEXT_WAIT_MS * 2);
    expect(said).toEqual(['fail']);
  });
  it('is quiet once it was stopped', () => {
    const { said, w } = watch();
    w.lose(); w.stop();
    vi.advanceTimersByTime(CONTEXT_WAIT_MS * 2);
    expect(said).toEqual([]);
  });
});

describe('a map that lost its context for good', () => {
  it('is replaced by a fresh one once, and only then the office goes on as a list', () => {
    const tries = new MapRetries();
    expect(tries.next()).toBe('fresh');
    expect(tries.next()).toBe('list');
    expect(tries.next()).toBe('list');
    expect(new MapRetries(0).next()).toBe('list');
  });
});

describe('a figure that looks different now', () => {
  it('is drawn where it is in sight, and in the plan its pawn is made anew with the labels', () => {
    expect(figureDirt({ onScreen: true, overview: false })).toEqual({ draw: true, hud: false });
    // Another outfit in the overview: the pawn carries its colours.
    expect(figureDirt({ onScreen: true, overview: true })).toEqual({ draw: true, hud: true });
    expect(figureDirt({ onScreen: false, overview: true })).toEqual({ draw: false, hud: false });
    expect(figureDirt({ onScreen: false, overview: false })).toEqual({ draw: false, hud: false });
  });
});
