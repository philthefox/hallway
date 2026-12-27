import { describe, expect, it } from 'vitest';
import { nextItem } from './Menu.tsx';
import { placeAnchored } from './Popover.tsx';
import { dragResult } from './Sheet.tsx';

describe('where a popover goes', () => {
  const view = { w: 1000, h: 800 }, size = { w: 200, h: 100 };
  it('stands on the side asked for, centred on its anchor, with a gap', () => {
    expect(placeAnchored({ left: 400, top: 300, right: 440, bottom: 340 }, size, view, 'below')).toEqual({ x: 320, y: 348, placement: 'below' });
    expect(placeAnchored({ left: 400, top: 300, right: 440, bottom: 340 }, size, view, 'above')).toEqual({ x: 320, y: 192, placement: 'above' });
    expect(placeAnchored({ left: 400, top: 300, right: 440, bottom: 340 }, size, view, 'right')).toEqual({ x: 448, y: 270, placement: 'right' });
    expect(placeAnchored({ left: 400, top: 300, right: 440, bottom: 340 }, size, view, 'left')).toEqual({ x: 192, y: 270, placement: 'left' });
  });
  it('turns to the other side when it does not fit, and only when there is more room there', () => {
    expect(placeAnchored({ left: 400, top: 740, right: 440, bottom: 780 }, size, view, 'below').placement).toBe('above');
    expect(placeAnchored({ left: 400, top: 20, right: 440, bottom: 60 }, size, view, 'above').placement).toBe('below');
    expect(placeAnchored({ left: 0, top: 40, right: 1000, bottom: 60 }, { w: 200, h: 900 }, view, 'above').placement).toBe('below');
  });
  it('stays inside the edges, also for a point as anchor', () => {
    expect(placeAnchored({ left: 5, top: 5, right: 5, bottom: 5 }, size, view, 'below')).toEqual({ x: 8, y: 13, placement: 'below' });
    expect(placeAnchored({ left: 995, top: 400, right: 995, bottom: 400 }, size, view, 'below').x).toBe(792);
  });
});

describe('the arrow keys in a menu', () => {
  const items = [{}, { disabled: true }, {}, {}];
  it('go around the ends and past what is switched off', () => {
    expect(nextItem(items, -1, 1)).toBe(0);
    expect(nextItem(items, 0, 1)).toBe(2);
    expect(nextItem(items, 3, 1)).toBe(0);
    expect(nextItem(items, 2, -1)).toBe(0);
    expect(nextItem(items, 0, -1)).toBe(3);
  });
  it('go nowhere when nothing can be chosen', () => {
    expect(nextItem([{ disabled: true }], 0, 1)).toBe(-1);
    expect(nextItem([], -1, 1)).toBe(-1);
  });
});

describe('dragging the handle of a sheet', () => {
  it('goes up from half to full, down from full to half, and down from half closes', () => {
    expect(dragResult('half', -80)).toBe('full');
    expect(dragResult('full', 80)).toBe('half');
    expect(dragResult('half', 80)).toBe('close');
  });
  it('means nothing when it is short, or goes where there is no further', () => {
    expect(dragResult('half', 10)).toBeNull();
    expect(dragResult('full', -10)).toBeNull();
    expect(dragResult('full', -200)).toBeNull();
  });
});
