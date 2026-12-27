/** What the Teams requests of the office refuse with. Apart from teams.ts, so that bookings.ts can use it without the two waiting for each other. */
export class TeamsError extends Error {
  /**
   * `code` is what the page tells refusals apart by, and every refusal has one. The table is in
   * the docs/architecture, "Calls are Teams meetings". The message is for the log and for pages from before.
   */
  constructor(message: string, readonly status: number, readonly code: TeamsCode) { super(message); }
}
export type TeamsCode = 'nobody_here' | 'locked' | 'connect_required' | 'reconnect_required' | 'meeting_failed' | 'calendar_failed'
  | 'access_denied' | 'different_account' | 'connect_failed'
  /** The owners switched this off for the whole office. */
  | 'switched_off'
  /** A page reported opening a link that is not the one of where the person stands now. */
  | 'stale_report'
  /** Only when preparing in the background: a booked meeting runs in the room, or a meeting of a calendar holds it. */
  | 'booked'
  /** The way back to a meeting (`rejoinUrl`): the office does not know the person to be in it, and they are not invited. */
  | 'not_inside'
  /** Bookings of rooms, see bookings.ts. */
  | 'room_taken' | 'room_not_linked' | 'availability_refused' | 'organiser_only' | 'booking_failed' | 'not_found' | 'not_allowed'
  | 'made_in_outlook' | 'availability_unknown' | 'too_many_attendees';
