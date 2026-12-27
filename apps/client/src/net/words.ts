/**
 * What the office tells the page as a code, and the sentence of the catalogue for each: the note
 * about what Teams says of a person, notices on the state socket, what a sign-in or connecting
 * Teams came back with in the address, and why something an owner asked for was refused. Nothing
 * is recognised by its English wording. A code the page does not know gets a general sentence, and
 * the code is kept to be shown next to it, so that whoever runs the office can look it up.
 * No browser is needed for this file.
 */
import type { TeamsNote } from '@vo/shared';
import type { MessageKey } from '../i18n/index.ts';
import type { SignInProblem } from '../store.ts';

const TEAMS_NOTE: Record<TeamsNote, MessageKey> = {
  call: 'status.teams.call', meeting: 'status.teams.meeting', presenting: 'status.teams.presenting', dnd: 'status.teams.dnd',
  away: 'status.teams.away', brb: 'status.teams.brb', offline: 'status.teams.offline',
};
/** The sentence for what Teams reports about a person (the `teamsNote` code of a member), or null for a code the page does not know. */
export const teamsNoteKey = (code: string): MessageKey | null => (Object.prototype.hasOwnProperty.call(TEAMS_NOTE, code) ? TEAMS_NOTE[code as TeamsNote] : null);
/**
 * What to show for what Teams reports about a member: the sentence of the code. For a code this page has no
 * sentence for (a newer office), the English text the office still sends next to it, or the code itself.
 */
export const teamsNoteOf = (m: { teamsNote?: string; teams?: string }): { key: MessageKey } | { raw: string } => {
  const key = m.teamsNote ? teamsNoteKey(m.teamsNote) : null;
  return key ? { key } : { raw: m.teams || m.teamsNote || '' };
};

export type Notice = { key: 'toast.saveFailed' } | { key: 'toast.focusOver' } | { key: 'book.done'; room: string; areaId: number; start: number; end: number; subject: string } | { key: 'toast.booking.declined'; room: string; areaId: number | null; /** What the declined booking was about, to carry over to another room. */ subject: string; /** When the declined booking was, where it was booked in the office by the person who is told: another room can be asked for the same time. Null for one made in Outlook, and from an office that does not say. */ slot: { start: number; end: number } | null } | { key: 'manage.error.generic'; code: string } | { raw: string };

/**
 * A notice of the office, by its `code`. A code the page does not know gets the general sentence
 * with the code. Only a notice without any code is shown in the words it came with: the office
 * sends none like that, an older one might.
 */
export function noticeOf(e: { text?: unknown; code?: unknown; params?: Record<string, unknown> }): Notice {
  if (e.code === 'not_saved') return { key: 'toast.saveFailed' };
  if (e.code === 'focus_over') return { key: 'toast.focusOver' };
  // A room mailbox declined a booking of this person: the room is named, and the page can lead there.
  if (e.code === 'booking_declined' && typeof e.params?.room === 'string' && e.params.room) {
    const { start, end, madeHere } = e.params;
    const slot = madeHere === true && typeof start === 'number' && typeof end === 'number' && Number.isFinite(start) && Number.isFinite(end) && end > start ? { start, end } : null;
    return { key: 'toast.booking.declined', room: e.params.room, areaId: typeof e.params.areaId === 'number' ? e.params.areaId : null, subject: typeof e.params.subject === 'string' ? e.params.subject : '', slot };
  }
  // A booking this person was told had failed was made after all. Without the room and the time there is nothing to say: the general sentence.
  if (e.code === 'booking_adopted' && e.params) {
    const { room, areaId, start, end, subject } = e.params;
    if (typeof room === 'string' && room && typeof areaId === 'number' && typeof start === 'number' && typeof end === 'number' && Number.isFinite(start) && Number.isFinite(end) && end > start) {
      return { key: 'book.done', room, areaId, start, end, subject: typeof subject === 'string' ? subject : '' };
    }
  }
  if (typeof e.code === 'string' && e.code) return { key: 'manage.error.generic', code: e.code.replace(/[^\w.-]/g, '').slice(0, 40) };
  return { raw: typeof e.text === 'string' ? e.text : '' };
}

/** What a sign-in by hand (development login, invitation) was refused with. */
export function signInProblemOf(status: number, json: any, invite: boolean): SignInProblem {
  if (status === 429 || json?.code === 'rate_limited') return 'rate';
  if (json?.code === 'blocked') return 'blocked';
  if (invite && status === 403) return 'invite';
  if (status === 400) return 'name';
  return 'generic';
}

/** Why the demo did not let someone in, by the code of the office (apps/server/src/demo.ts). `retryAfter`: the header of that name, in seconds. */
export function demoProblemOf(status: number, json: any, retryAfter = 0): SignInProblem {
  const code = json?.code;
  if (code === 'address_full') return 'demoAddress';
  if (status === 429 || code === 'rate_limited') return demoWaitMinutes(json, retryAfter) ? 'demoRate' : 'rate';
  if (code === 'name_taken') return 'demoTaken';
  if (code === 'name_blocked') return 'demoBlocked';
  if (code === 'demo_full') return 'demoFull';
  if (code === 'bad_name') return 'demoName';
  return 'generic';
}

/** In how many whole minutes the demo takes a sign-up again, at least 1; 0 when the office did not say. */
export function demoWaitMinutes(json: any, retryAfter = 0): number {
  const s = Number(json?.retryAfter) || Number(retryAfter) || 0;
  return Number.isFinite(s) && s > 0 ? Math.max(1, Math.ceil(s / 60)) : 0;
}

const SIGN_IN_CODES: Record<string, SignInProblem> = {
  blocked: 'blocked', guest_account: 'guestAccount', other_tenant: 'otherTenant', teams_not_set_up: 'notSetUp', signin_expired: 'expired', desktop_outdated: 'desktopOutdated',
};
/**
 * What the Microsoft sign-in came back with (`/?signin=…&code=<code>`): the code decides, the words
 * next to it are not read. Null for a way back that is no problem (the silent renewal that needs
 * the person: they see the sign-in card as it is). A code without a sentence of its own, and a way
 * back without any code, get the general sentence, and `detail` carries the code to show with it.
 */
export function signInReturn(code: string): { problem: SignInProblem; detail: string } | null {
  if (code === 'signin_required') return null;
  if (Object.prototype.hasOwnProperty.call(SIGN_IN_CODES, code)) return { problem: SIGN_IN_CODES[code], detail: '' };
  return { problem: 'microsoft', detail: code.replace(/[^\w.-]/g, '').slice(0, 40) };
}

type TeamsBack = 'toast.teamsConnected' | 'toast.teamsBack.expired' | 'toast.teamsBack.denied' | 'toast.teamsBack.otherAccount' | 'toast.teamsBack.failed';
const TEAMS_BACK: Record<string, TeamsBack> = {
  connected: 'toast.teamsConnected', request_expired: 'toast.teamsBack.expired', access_denied: 'toast.teamsBack.denied', different_account: 'toast.teamsBack.otherAccount',
  // Known, and nothing more to say about them than that it did not work.
  connect_failed: 'toast.teamsBack.failed', microsoft_error: 'toast.teamsBack.failed',
};
/**
 * What connecting Teams in a browser came back with (`/?teams=…&code=<code>`). `code` is set for a
 * code the page does not know: it is shown next to the general sentence.
 */
export function teamsReturn(code: string): { key: TeamsBack; ok: boolean; code: string } {
  if (Object.prototype.hasOwnProperty.call(TEAMS_BACK, code)) return { key: TEAMS_BACK[code], ok: code === 'connected', code: '' };
  return { key: 'toast.teamsBack.failed', ok: false, code: code.replace(/[^\w.-]/g, '').slice(0, 40) };
}

/** The codes the office refuses with that have a sentence of their own in the owner's dialog and for one's own account. */
const REFUSALS = ['organisation_decides', 'different_account', 'mailbox_in_use', 'bad_request', 'last_owner', 'owner_by_config', 'self', 'guest', 'not_blockable', 'already_blocked', 'not_waiting', 'not_a_guest', 'not_found', 'not_allowed', 'not_saved', 'rate_limited', 'not_signed_in', 'aya_not_configured', 'too_many', 'bad_address', 'bad_key', 'bad_workspace', 'bad_org', 'aya_test_wait', 'bad_preset', 'bad_spec', 'bad_field', 'bad_values', 'bad_filter', 'mapping_incomplete', 'bad_file', 'directory_off'] as const;
export type RefusalCode = (typeof REFUSALS)[number];
export const REFUSAL_CODES: readonly string[] = REFUSALS;
/**
 * Why the office did not do what was asked over HTTP, from the `code` of its answer, else from the
 * status. `code` is set where the page has no sentence for it: it is shown next to the general one.
 */
export function refusalOf(status: number, json: any): { key: `manage.error.${RefusalCode}` | 'manage.error.generic' | 'common.noAnswer'; code: string } {
  const code = typeof json?.code === 'string' ? json.code : '';
  if ((REFUSALS as readonly string[]).includes(code)) return { key: `manage.error.${code as RefusalCode}`, code: '' };
  if (!code && status === 0) return { key: 'common.noAnswer', code: '' };
  if (!code && status === 429) return { key: 'manage.error.rate_limited', code: '' };
  if (!code && status === 401) return { key: 'manage.error.not_signed_in', code: '' };
  if (!code && status === 403) return { key: 'manage.error.not_allowed', code: '' };
  if (!code && status === 404) return { key: 'manage.error.not_found', code: '' };
  return { key: 'manage.error.generic', code: (code || String(status)).replace(/[^\w.-]/g, '').slice(0, 40) };
}

/** Why the calendar did not come, by the status of the answer: its words are not shown. */
export function calendarProblem(status: number): 'cal.error.reconnect' | 'cal.error.microsoft' | 'cal.error.wait' | 'cal.error.generic' {
  if (status === 409) return 'cal.error.reconnect';
  if (status === 429) return 'cal.error.wait';
  if (status === 502) return 'cal.error.microsoft';
  return 'cal.error.generic';
}

// ---- booking a room ------------------------------------------------------------------------------

/**
 * Why the office did not book a room or cancel a booking. `room_taken` comes with the times of the
 * meeting that is in the way. `organiser_only`: the office has no connection of who booked it.
 * `made_in_outlook`: the office cancels only what was booked in it. `availability_unknown`: Microsoft
 * did not say whether the room is free (503: later it may; on any day). `availability_refused`: it
 * will not say for this room, whenever it is asked. `too_many_attendees`, `too_far` and `too_short`
 * come with the limit (`max`, `days`, `minutes`).
 */
export const BOOKING_CODES = ['room_taken', 'room_not_linked', 'connect_required', 'reconnect_required', 'bad_request', 'in_the_past', 'too_long', 'no_address', 'rate_limited', 'organiser_only', 'made_in_outlook', 'availability_unknown', 'too_many_attendees', 'too_far', 'not_found', 'not_allowed', 'teams_unavailable', 'switched_off', 'booking_failed', 'not_signed_in', 'availability_refused', 'too_short'] as const;
export type BookingCode = (typeof BOOKING_CODES)[number];
export type BookingProblem = { problem: BookingCode | 'offline' | 'generic'; code: string; /** With `room_taken`: when the room is taken, in milliseconds. */ taken: { start: number; end: number } | null; /** With `no_address`: the member the office knows no address of, where it says who. */ memberId?: string; /** With `too_many_attendees`, `too_far` and `too_short`: the limit the office names. */ limit?: number; /** With `too_many_attendees`: the limit is the one of an hour (429), not of one booking. */ perHour?: boolean };

/** What an answer other than 200 to booking or cancelling means. A code without a sentence is kept to be shown. */
export function bookingProblem(status: number, json: any): BookingProblem {
  const code = typeof json?.code === 'string' ? json.code : '';
  const from = json?.conflict ?? json;
  const start = Date.parse(String(from?.start ?? '')), end = Date.parse(String(from?.end ?? ''));
  const taken = code === 'room_taken' && Number.isFinite(start) && Number.isFinite(end) ? { start, end } : null;
  const memberId = code === 'no_address' && typeof json?.memberId === 'string' && json.memberId ? { memberId: json.memberId as string } : {};
  const n = code === 'too_many_attendees' ? json?.max : code === 'too_far' ? json?.days : code === 'too_short' ? json?.minutes : undefined;
  const limit = { ...(typeof n === 'number' && Number.isFinite(n) && n > 0 ? { limit: n } : {}), ...(code === 'too_many_attendees' && status === 429 ? { perHour: true } : {}) };
  if ((BOOKING_CODES as readonly string[]).includes(code)) return { problem: code as BookingCode, code: '', taken, ...memberId, ...limit };
  if (!code && status === 0) return { problem: 'offline', code: '', taken: null };
  if (!code && status === 429) return { problem: 'rate_limited', code: '', taken: null };
  if (!code && status === 404) return { problem: 'not_found', code: '', taken: null };
  return { problem: 'generic', code: (code || String(status)).replace(/[^\w.-]/g, '').slice(0, 40), taken: null };
}

/**
 * Whether the office took the sign-out: it said yes, or it no longer knows the session (401), which
 * comes to the same. Anything else (an error of the server, a proxy in between, a limit) leaves the
 * session alive, and the page must not look signed out then.
 */
export function signedOut(status: number): boolean { return (status >= 200 && status < 300) || status === 401; }
