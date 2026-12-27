import { afterEach, describe, expect, it, vi } from 'vitest';
import { BP, bindMapSize, mapSize, mapWidth, measureMapSize, sizeOf } from './breakpoints.ts';

describe('the sizes of the map area', () => {
  it('are told apart at 640, 1024 and 1440', () => {
    expect(BP).toEqual({ sheet: 640, beside: 1024, wide: 1440 });
    expect([320, 639].map(sizeOf)).toEqual(['xs', 'xs']);
    expect([640, 1023].map(sizeOf)).toEqual(['sm', 'sm']);
    expect([1024, 1439].map(sizeOf)).toEqual(['md', 'md']);
    expect([1440, 2560].map(sizeOf)).toEqual(['lg', 'lg']);
  });
});

describe('watching the map area', () => {
  afterEach(() => { bindMapSize(null); vi.unstubAllGlobals(); });
  it('measures the area, not the window, writes the size on it and follows it', () => {
    let resize: (entries: { contentRect: { width: number } }[]) => void = () => {};
    const seen: unknown[] = [];
    vi.stubGlobal('ResizeObserver', class { constructor(fn: typeof resize) { resize = fn; } observe(el: unknown) { seen.push(el); } disconnect() { seen.length = 0; } });
    const el = { clientWidth: 600, dataset: {} as Record<string, string> };
    bindMapSize(el as never);
    expect(mapSize()).toBe('xs');
    expect(mapWidth()).toBe(600);
    expect(el.dataset.size).toBe('xs');
    expect(seen).toEqual([el]);
    resize([{ contentRect: { width: 1100 } }]);
    expect(mapSize()).toBe('md');
    expect(el.dataset.size).toBe('md');
    resize([{ contentRect: { width: 1500 } }]);
    expect(mapSize()).toBe('lg');
    bindMapSize(null);
    expect(seen).toEqual([]);
  });

  it('is read from the page when the pane decides, before the shell bound it: the guess from the window does not dock for a frame', () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    // In Teams the window is wider than the map area: the guess says docked, the map area says not.
    const area = { clientWidth: 900, dataset: {} as Record<string, string>, isConnected: true };
    vi.stubGlobal('document', { querySelector: (q: string) => (q === 'main.vo-map' ? area : null) });
    expect(measureMapSize()).toBe('sm');
    expect(area.dataset.size).toBe('sm');
    // Bound now: read again from the same element, also when it changed in between.
    area.clientWidth = 1200;
    expect(measureMapSize()).toBe('md');
  });
});
