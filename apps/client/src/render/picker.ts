/**
 * The map as the room picker of a booking (docs/architecture/03-rendering.md): what the picker's state means
 * for each room on the plan. Apart from the stage so that it runs in a test.
 */
import type { PickerState } from './contract.ts';
import type { PickerLook } from './overview.ts';

/** How each offered room looks: free or taken. A room the picker does not name cannot be booked and steps back. */
export function pickerLooks(p: PickerState | null): Map<number, PickerLook> | null {
  if (!p) return null;
  const out = new Map<number, PickerLook>();
  for (const [id, r] of p.rooms) out.set(id, r.free ? 'free' : 'taken');
  return out;
}

/** Changes exactly when the plan has to be painted again: the chosen room is drawn on top and is not part of it. */
export function pickerKey(p: PickerState | null): string {
  if (!p) return '';
  return [...p.rooms].sort((a, b) => a[0] - b[0]).map(([id, r]) => `${id}${r.free ? 'f' : 't'}`).join(',') || '-';
}

/** What stands after a room's name while the picker is on: free, or taken until a time. Null for a room that cannot be booked. */
export function pickerWord(p: PickerState, areaId: number): { free: true } | { free: false; until: number | null } | null {
  const r = p.rooms.get(areaId);
  if (!r) return null;
  return r.free ? { free: true } : { free: false, until: typeof r.until === 'number' && Number.isFinite(r.until) ? r.until : null };
}

/** Whether a click on this room is passed on: every room the picker offers, taken ones too (the pane shows why not). */
export const pickable = (p: PickerState | null, areaId: number): boolean => !!p && p.rooms.has(areaId);
