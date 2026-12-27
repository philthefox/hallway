import { afterEach, describe, expect, it, vi } from 'vitest';
import { onReducedMotion, reducedMotion, resetMotion, startMotion } from './motion.ts';

describe('whether less motion was asked for', () => {
  afterEach(() => { vi.unstubAllGlobals(); resetMotion(); });
  function system(matches: boolean) {
    const dataset: Record<string, string> = {};
    const query = { matches, change: (_e: { matches: boolean }) => {}, addEventListener(_: string, fn: (e: { matches: boolean }) => void) { query.change = fn; } };
    vi.stubGlobal('document', { documentElement: { dataset } });
    vi.stubGlobal('matchMedia', () => query);
    resetMotion();
    return { dataset, set(on: boolean) { query.matches = on; query.change({ matches: on }); } };
  }

  it('is not, where there is no page to ask', () => {
    resetMotion();
    expect(reducedMotion()).toBe(false);
  });
  it('says what the system says, and writes it on the root element for the style sheet', () => {
    const on = system(true);
    startMotion();
    expect(reducedMotion()).toBe(true);
    expect(on.dataset.motion).toBe('reduced');
    const off = system(false);
    expect(reducedMotion()).toBe(false);
    expect(off.dataset.motion).toBeUndefined();
  });
  it('follows the setting while the page is open, and tells who listens until they stop', () => {
    const sys = system(false);
    const heard: boolean[] = [];
    const stop = onReducedMotion(reduced => heard.push(reduced));
    sys.set(true);
    expect(reducedMotion()).toBe(true);
    expect(sys.dataset.motion).toBe('reduced');
    sys.set(false);
    expect(sys.dataset.motion).toBeUndefined();
    stop();
    sys.set(true);
    expect(heard).toEqual([true, false]);
  });
});
