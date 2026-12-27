import { describe, expect, it } from 'vitest';
import { useUi } from '../../store.ts';
import { heir, verdict, type Stop } from './focus.ts';
import { replayFirstVisit } from './replay.ts';

const stop = (id: string | null, inSection = true): Stop => ({ id, inSection });

describe('where the focus goes when its control is removed from the full view', () => {
  const nav = [stop('full-close', false), stop('manage-tab-members', false)];
  it('goes to the same control on the line that moved up', () => {
    const stops = [...nav, stop('manage-search'), stop('block-lift'), stop('block-lift')];
    expect(heir({ id: 'block-lift', ordinal: 0, inSection: true }, stops)).toBe(3);
    expect(heir({ id: 'block-lift', ordinal: 1, inSection: true }, stops)).toBe(4);
  });
  it('goes to the last line when the last one was removed', () => {
    const stops = [...nav, stop('member-remove'), stop('member-remove')];
    expect(heir({ id: 'member-remove', ordinal: 2, inSection: true }, stops)).toBe(3);
  });
  it('goes to the section when no such control is left, or the control had no name', () => {
    expect(heir({ id: 'block-lift', ordinal: 0, inSection: true }, [...nav, stop('manage-search')])).toBe(-1);
    expect(heir({ id: null, ordinal: 0, inSection: true }, [...nav, stop(null)])).toBe(-1);
    expect(heir({ id: 'block-lift', ordinal: 0, inSection: true }, [])).toBe(-1);
  });
  it('does not take a control of the navigation for one of the section', () => {
    expect(heir({ id: 'x', ordinal: 0, inSection: true }, [stop('x', false)])).toBe(-1);
    expect(heir({ id: 'full-close', ordinal: 0, inSection: false }, nav)).toBe(-1);
  });
});

describe('what happens to the focus when the page under it changes', () => {
  const still = { connected: true, disabled: false, waiting: false, lost: false };
  it('hands it on when the control is gone and nothing has the focus', () => {
    expect(verdict({ ...still, connected: false, lost: true })).toBe('heir');
    expect(verdict({ ...still, connected: false, waiting: true, lost: true })).toBe('heir');
  });
  it('waits while the control is switched off for its action, and gives it back when it can be pressed again', () => {
    expect(verdict({ ...still, disabled: true, lost: true })).toBe('wait');
    expect(verdict({ ...still, waiting: true, lost: true })).toBe('back');
  });
  it('leaves the focus where the person put it', () => {
    expect(verdict(still)).toBe('none');
    expect(verdict({ ...still, lost: true })).toBe('none');
    expect(verdict({ ...still, waiting: true })).toBe('none');
    expect(verdict({ ...still, connected: false })).toBe('none');
  });
});

describe('"Einführung noch einmal zeigen" in the settings', () => {
  it('closes the full view and starts the first visit again with the lights', () => {
    useUi.setState({ full: 'help', first: 'done', hint: 3, dialog: 'shortcuts' });
    replayFirstVisit();
    expect(useUi.getState()).toMatchObject({ full: null, first: 'lights', hint: 0, dialog: null });
  });
});
