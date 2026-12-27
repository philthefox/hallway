import { afterEach, describe, expect, it } from 'vitest';
import type { Insets } from '../../render/contract.ts';
import { DOCK_AIR, MIN_MAP, TOP_INSET, bindInsets, currentInsets, insetsOf, paneInset, paneTakesAll, setInset } from './insets.ts';
import { stageRef } from './stageRef.ts';

describe('how much of the map chrome covers', () => {
  it('is the top row alone when nothing else is up', () => {
    expect(insetsOf({ top: TOP_INSET, pane: 0, sheet: 0, dock: 0 })).toEqual({ top: 64, right: 0, bottom: 0, left: 0 });
  });
  it('puts the pane on the right and the dock, with its air, at the bottom', () => {
    expect(insetsOf({ top: 64, pane: 360, sheet: 0, dock: 56 })).toEqual({ top: 64, right: 360, bottom: 56 + DOCK_AIR, left: 0 });
  });
  it('takes the larger of dock and sheet at the bottom', () => {
    expect(insetsOf({ top: 64, pane: 0, sheet: 400, dock: 56 }).bottom).toBe(400);
    expect(insetsOf({ top: 64, pane: 0, sheet: 60, dock: 56 }).bottom).toBe(56 + DOCK_AIR);
    expect(insetsOf({ top: 64, pane: 0, sheet: 300, dock: 0 }).bottom).toBe(300);
  });
  it('never hands on a number that is not a whole, positive pixel', () => {
    expect(insetsOf({ top: 64, pane: -5, sheet: Number.NaN, dock: 55.6 })).toEqual({ top: 64, right: 0, bottom: 56 + DOCK_AIR, left: 0 });
  });
});

describe('the pane and the map left next to it', () => {
  it('reports its width while at least 320 px of map stay visible', () => {
    expect(paneInset(1280, 360)).toBe(360);
    expect(paneInset(680, 360)).toBe(360);
    expect(paneTakesAll(680, 360)).toBe(false);
  });
  it('reports nothing and takes the full width when under 320 px of map would be left', () => {
    expect(MIN_MAP).toBe(320);
    expect(paneInset(679, 360)).toBe(0);
    expect(paneTakesAll(679, 360)).toBe(true);
    expect(paneInset(640, 360)).toBe(0);
  });
  it('reports nothing under 640: there the pane is a sheet, which reports for itself', () => {
    expect(paneInset(639, 360)).toBe(0);
    expect(paneTakesAll(639, 360)).toBe(false);
  });
});

describe('what the parts of the page report', () => {
  afterEach(() => { stageRef.current = null; bindInsets(null); });
  it('reaches the stage and the map area, and only when a number changed', () => {
    const told: { insets: Insets; animate: boolean | undefined }[] = [];
    stageRef.current = { setInsets: (insets: Insets, o?: { animate?: boolean }) => { told.push({ insets, animate: o?.animate }); } } as never;
    const props = new Map<string, string>();
    bindInsets({ style: { setProperty: (k: string, v: string) => { props.set(k, v); } } } as never);
    expect(told).toEqual([{ insets: { top: 64, right: 0, bottom: 0, left: 0 }, animate: false }]);
    setInset('pane', 360);
    setInset('pane', 360);
    setInset('dock', 56);
    expect(told.slice(1)).toEqual([
      { insets: { top: 64, right: 360, bottom: 0, left: 0 }, animate: true },
      { insets: { top: 64, right: 360, bottom: 80, left: 0 }, animate: true },
    ]);
    expect(Object.fromEntries(props)).toEqual({ '--vo-inset-top': '64px', '--vo-inset-right': '360px', '--vo-inset-bottom': '80px', '--vo-inset-left': '0px' });
    setInset('pane', 0);
    expect(currentInsets()).toEqual({ top: 64, right: 0, bottom: 80, left: 0 });
  });
  it('starts over when the office leaves the page', () => {
    setInset('sheet', 300);
    expect(currentInsets().bottom).toBe(300);
    bindInsets(null);
    expect(currentInsets()).toEqual({ top: 64, right: 0, bottom: 0, left: 0 });
  });
  it('works without a map: the numbers are kept for when one comes up', () => {
    expect(() => setInset('dock', 48)).not.toThrow();
    expect(currentInsets().bottom).toBe(48 + DOCK_AIR);
  });
});
