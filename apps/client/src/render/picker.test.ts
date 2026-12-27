import { describe, expect, it } from 'vitest';
import type { PickerState } from './contract.ts';
import { pickable, pickerKey, pickerLooks, pickerWord } from './picker.ts';

const state = (chosen: number | null = null): PickerState => ({ rooms: new Map([[7, { free: true }], [3, { free: false, until: 1000 }], [9, { free: false }]]), chosen });

describe('the map as the room picker of a booking', () => {
  it('says how each offered room looks, and nothing without a picker', () => {
    expect(pickerLooks(null)).toBeNull();
    expect([...pickerLooks(state())!]).toEqual([[7, 'free'], [3, 'taken'], [9, 'taken']]);
  });
  it('has the plan painted again when a room changes, not when another one is chosen', () => {
    expect(pickerKey(null)).toBe('');
    expect(pickerKey(state(7))).toBe(pickerKey(state(3)));
    const other: PickerState = { rooms: new Map([[7, { free: false }], [3, { free: false, until: 1000 }], [9, { free: false }]]), chosen: null };
    expect(pickerKey(other)).not.toBe(pickerKey(state()));
    expect(pickerKey({ rooms: new Map(), chosen: null })).not.toBe('');
  });
  it('words a room: free, taken until a time, taken, or not offered at all', () => {
    expect(pickerWord(state(), 7)).toEqual({ free: true });
    expect(pickerWord(state(), 3)).toEqual({ free: false, until: 1000 });
    expect(pickerWord(state(), 9)).toEqual({ free: false, until: null });
    expect(pickerWord(state(), 1)).toBeNull();
  });
  it('passes a click on every offered room on, taken ones too, and on no other', () => {
    expect(pickable(state(), 3)).toBe(true);
    expect(pickable(state(), 1)).toBe(false);
    expect(pickable(null, 7)).toBe(false);
  });
});
