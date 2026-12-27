/**
 * What one reading of Teams presence says about a call, the same on the server (walking home after
 * hanging up) and on the page (the notice for walking out of a room while still in its meeting).
 */

/** In a call, in none, or nothing (hidden by something set by hand, or not read). */
export type Reading = 'call' | 'free' | 'unknown';

/** A call: `InAConferenceCall` is what a joined Teams meeting is taken to show. */
const CALL = new Set(['InACall', 'InAConferenceCall', 'Presenting']);
/** No call: free, in a meeting of the calendar, off work, offline. "Busy", "do not disturb", "away" and the like may be set by hand during a call: unknown. */
const FREE = new Set(['Available', 'InAMeeting', 'OffWork', 'Offline']);

/**
 * By the activity Microsoft gives (`/me/presence`, `getPresencesByUserId`). `inRoomCall`: a call was
 * seen for the meeting of a room ('room:<id>'), which has no entry in any calendar: "in a meeting"
 * then may be how Teams shows that very meeting, and says nothing. For a meeting of a calendar it
 * is the calendar's, joined or not, and no call.
 */
export function readingOf(activity: string, inRoomCall = false): Reading {
  if (activity === 'InAMeeting' && inRoomCall) return 'unknown';
  return CALL.has(activity) ? 'call' : FREE.has(activity) ? 'free' : 'unknown';
}

/** An activity as it may be kept and logged: letters only, short. Anything else is no activity. */
export function cleanActivity(activity: unknown): string {
  return typeof activity === 'string' && /^[A-Za-z]{1,40}$/.test(activity) ? activity : '';
}
