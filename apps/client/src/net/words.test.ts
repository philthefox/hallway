import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TEAMS_NOTES } from '@vo/shared';
import { CATALOGUES } from '../i18n/index.ts';
import { BOOKING_CODES, REFUSAL_CODES, bookingProblem, calendarProblem, noticeOf, refusalOf, signInProblemOf, signInReturn, signedOut, teamsNoteKey, teamsNoteOf, teamsReturn } from './words.ts';

const server = (file: string) => readFileSync(new URL(`../../../server/src/${file}`, import.meta.url), 'utf8');

describe('what the office sends as a code, and the sentence for it', () => {
  it('has a sentence in both languages for every note about Teams the office can put next to a name', () => {
    for (const note of TEAMS_NOTES) {
      const key = teamsNoteKey(note);
      expect(key, note).not.toBeNull();
      expect(CATALOGUES.en[key!], note).toBeTruthy();
      expect(CATALOGUES.de[key!], note).toBeTruthy();
    }
    expect(teamsNoteKey('Something new')).toBeNull();
    expect(teamsNoteKey('In a Teams call')).toBeNull();
    expect(teamsNoteKey('toString')).toBeNull();
    expect(teamsNoteKey('')).toBeNull();
  });

  it('shows the note by its code, and falls back to what came for a code it does not know', () => {
    expect(teamsNoteOf({ teamsNote: 'call', teams: 'In a Teams call' })).toEqual({ key: 'status.teams.call' });
    expect(teamsNoteOf({ teamsNote: '', teams: '' })).toEqual({ raw: '' });
    expect(teamsNoteOf({})).toEqual({ raw: '' });
    // A newer office with a state this page has no sentence for: its English text, else the code.
    expect(teamsNoteOf({ teamsNote: 'holiday', teams: 'On holiday' })).toEqual({ raw: 'On holiday' });
    expect(teamsNoteOf({ teamsNote: 'holiday' })).toEqual({ raw: 'holiday' });
    // An office from before the codes.
    expect(teamsNoteOf({ teams: 'In a meeting' })).toEqual({ raw: 'In a meeting' });
  });

  it('reads the notices of the office by their code, never by their wording', () => {
    // Rooms have no limit any more: the code of a full room is one the page has no sentence for.
    expect(noticeOf({ text: 'whatever', code: 'room_full', params: { room: 'North Star' } })).toEqual({ key: 'manage.error.generic', code: 'room_full' });
    expect(noticeOf({ text: 'whatever', code: 'not_saved' })).toEqual({ key: 'toast.saveFailed' });
    expect(noticeOf({ text: 'Focus time is over.', code: 'focus_over' })).toEqual({ key: 'toast.focusOver' });
    // A code the page has no sentence for: the general one, with the code.
    expect(noticeOf({ text: 'The office closes at six', code: 'closing_time' })).toEqual({ key: 'manage.error.generic', code: 'closing_time' });
    // No code at all (an office from before): shown as it came. English wording is not recognised.
    expect(noticeOf({ text: 'Willow is full' })).toEqual({ raw: 'Willow is full' });
    expect(noticeOf({})).toEqual({ raw: '' });
  });

  it('reads a booking that was taken up after it was said to have failed, and says the general sentence for one without its room or time', () => {
    const params = { room: 'North Star', areaId: 4, start: 1000, end: 2000, subject: 'Review' };
    expect(noticeOf({ text: 'whatever', code: 'booking_adopted', params })).toEqual({ key: 'book.done', ...params });
    expect(noticeOf({ code: 'booking_adopted', params: { ...params, subject: undefined } })).toMatchObject({ key: 'book.done', subject: '' });
    expect(noticeOf({ code: 'booking_adopted', params: { ...params, end: 1000 } })).toEqual({ key: 'manage.error.generic', code: 'booking_adopted' });
    expect(noticeOf({ code: 'booking_adopted' })).toEqual({ key: 'manage.error.generic', code: 'booking_adopted' });
    expect(noticeOf({ code: 'booking_declined', params: { room: 'North Star', areaId: 4, start: 1000, end: 2000, subject: 'Review', madeHere: true } })).toMatchObject({ subject: 'Review', slot: { start: 1000, end: 2000 } });
  });

  it('knows every code the office sends with a notice', () => {
    const codes = [...server('runtime.ts').matchAll(/kind: 'notice'[^}]*?code: '([a-z_]+)'/g)].map(m => m[1]);
    expect(codes.length).toBeGreaterThan(0);
    for (const code of codes) expect('key' in noticeOf({ code, params: {} }) && (noticeOf({ code, params: {} }) as { key: string }).key, code).not.toBe('manage.error.generic');
  });

  it('turns a refused sign-in by hand into a reason, without showing the words of the office', () => {
    expect(signInProblemOf(429, { error: 'too many requests', code: 'rate_limited' }, false)).toBe('rate');
    expect(signInProblemOf(400, { error: 'name required' }, false)).toBe('name');
    expect(signInProblemOf(403, { error: 'this invitation is no longer valid' }, true)).toBe('invite');
    expect(signInProblemOf(400, { error: 'name and invitation required' }, true)).toBe('name');
    expect(signInProblemOf(500, null, false)).toBe('generic');
    expect(signInProblemOf(403, { error: 'blocked', code: 'blocked' }, false)).toBe('blocked');
    expect(signInProblemOf(403, { error: 'blocked', code: 'blocked' }, true)).toBe('blocked');
    expect(signInProblemOf(403, { code: 'cross_site' }, false)).toBe('generic');
  });

  it('reads what the Microsoft sign-in came back with by its code', () => {
    expect(signInReturn('guest_account')).toEqual({ problem: 'guestAccount', detail: '' });
    expect(signInReturn('other_tenant')).toEqual({ problem: 'otherTenant', detail: '' });
    expect(signInReturn('teams_not_set_up')).toEqual({ problem: 'notSetUp', detail: '' });
    expect(signInReturn('blocked')).toEqual({ problem: 'blocked', detail: '' });
    expect(signInReturn('signin_expired')).toEqual({ problem: 'expired', detail: '' });
    expect(signInReturn('desktop_outdated')).toEqual({ problem: 'desktopOutdated', detail: '' });
    // The silent renewal that needs the person: no problem to show.
    expect(signInReturn('signin_required')).toBeNull();
    // Anything else: the general sentence, and the code kept for whoever runs the office.
    expect(signInReturn('token_rejected')).toEqual({ problem: 'microsoft', detail: 'token_rejected' });
    expect(signInReturn('')).toEqual({ problem: 'microsoft', detail: '' });
    expect(signInReturn('constructor')).toEqual({ problem: 'microsoft', detail: 'constructor' });
    expect(signInReturn('<b>x</b> y'.repeat(30))!.detail).toMatch(/^[\w.-]{40}$/);
  });

  it('has an answer for every code the office puts on the way back from a sign-in', () => {
    const auth = server('auth.ts');
    const type = /export type SignInCode = ([^;]+);/.exec(auth)![1];
    const codes = [...type.matchAll(/'([a-z_]+)'/g)].map(m => m[1]);
    codes.push(/ACCT_MISSING = '([a-z_]+)'/.exec(auth)![1], 'blocked', 'signin_required');
    expect(codes).toContain('guest_account');
    // Each has a sentence of its own, except the token itself being refused, which is the general one on purpose.
    for (const code of codes) {
      const r = signInReturn(code);
      if (code === 'signin_required') expect(r).toBeNull();
      else if (code === 'token_rejected') expect(r!.problem).toBe('microsoft');
      else expect(r, code).toMatchObject({ detail: '' });
    }
  });

  it('reads what connecting Teams in a browser came back with by its code', () => {
    expect(teamsReturn('connected')).toEqual({ key: 'toast.teamsConnected', ok: true, code: '' });
    expect(teamsReturn('request_expired')).toEqual({ key: 'toast.teamsBack.expired', ok: false, code: '' });
    expect(teamsReturn('access_denied')).toEqual({ key: 'toast.teamsBack.denied', ok: false, code: '' });
    expect(teamsReturn('different_account')).toEqual({ key: 'toast.teamsBack.otherAccount', ok: false, code: '' });
    expect(teamsReturn('microsoft_error')).toEqual({ key: 'toast.teamsBack.failed', ok: false, code: '' });
    // A code the page does not know, and none at all: it did not work, and the code is shown.
    expect(teamsReturn('quota_used_up')).toEqual({ key: 'toast.teamsBack.failed', ok: false, code: 'quota_used_up' });
    expect(teamsReturn('')).toEqual({ key: 'toast.teamsBack.failed', ok: false, code: '' });
    expect(teamsReturn('toString').ok).toBe(false);
  });

  it('has an answer for every code the office puts on the way back from connecting Teams', () => {
    const app = server('app.ts');
    const start = app.indexOf("app.get('/api/teams/callback'");
    const route = app.slice(start, app.indexOf('\n  app.', start + 10));
    const codes = [...route.matchAll(/back\([^\n]*?, '([a-z_]+)'\)/g)].map(m => m[1]);
    expect(codes).toContain('request_expired');
    const teams = /export type TeamsCode = ([^;]+);/.exec(server('teams-error.ts'))![1];
    for (const code of [...codes, 'connected']) expect(teamsReturn(code).code, code).toBe('');
    // What connecting itself can fail with comes back by the code of the error.
    for (const code of ['access_denied', 'different_account', 'connect_failed']) { expect(teams).toContain(`'${code}'`); expect(teamsReturn(code).code, code).toBe(''); }
  });

  it('says why the office refused what an owner asked for, each code in its own sentence', () => {
    for (const code of REFUSAL_CODES) {
      expect(refusalOf(409, { error: 'whatever', code })).toEqual({ key: `manage.error.${code}`, code: '' });
      expect(CATALOGUES.en[`manage.error.${code}` as keyof typeof CATALOGUES.en], code).toBeTruthy();
    }
    for (const code of ['last_owner', 'owner_by_config', 'self', 'guest']) expect(REFUSAL_CODES).toContain(code);
    // No code: the status says as much as it can.
    expect(refusalOf(0, null).key).toBe('common.noAnswer');
    expect(refusalOf(429, {}).key).toBe('manage.error.rate_limited');
    expect(refusalOf(401, {}).key).toBe('manage.error.not_signed_in');
    expect(refusalOf(403, {}).key).toBe('manage.error.not_allowed');
    expect(refusalOf(404, null).key).toBe('manage.error.not_found');
    // A code the page does not know: the general sentence, and the code to show with it.
    expect(refusalOf(409, { code: 'full_moon' })).toEqual({ key: 'manage.error.generic', code: 'full_moon' });
    expect(refusalOf(500, { error: 'boom' })).toEqual({ key: 'manage.error.generic', code: '500' });
  });

  it('has a sentence for every code the owner routes of the office refuse with', () => {
    const app = server('app.ts');
    const known = new Set(REFUSAL_CODES);
    const routes = app.split(/\n  app\.(?=get|post|delete|put)/).filter(r => /^(get|post|delete|put)\('\/api\/(admin|guests|invites)|^delete\('\/api\/me'/.test(r));
    expect(routes.length).toBeGreaterThan(8);
    const codes = new Set(routes.flatMap(r => [...r.matchAll(/code: '([a-z_]+)'/g)].map(m => m[1])));
    // A malformed request is a mistake of the page, not something to explain to a person: it gets the general sentence with its code.
    // And what a guest hears when coming in with an invitation is said on the sign-in card (signInProblemOf).
    for (const code of ['bad_request', 'confirmation_required', 'cross_site', 'restarting', 'teams_unavailable', 'invitation_invalid', 'name_required']) codes.delete(code);
    expect([...codes].filter(c => !known.has(c))).toEqual([]);
  });

  it('says why the calendar did not come by the status alone', () => {
    expect(calendarProblem(409)).toBe('cal.error.reconnect');
    expect(calendarProblem(429)).toBe('cal.error.wait');
    expect(calendarProblem(502)).toBe('cal.error.microsoft');
    for (const status of [400, 403, 404, 500, 200]) expect(calendarProblem(status)).toBe('cal.error.generic');
  });
});

describe('why a room could not be booked', () => {
  it('reads the code, and with a taken room the time it is taken', () => {
    expect(bookingProblem(409, { code: 'room_taken', conflict: { start: '2026-03-10T13:00:00.000Z', end: '2026-03-10T14:00:00.000Z' } }))
      .toEqual({ problem: 'room_taken', code: '', taken: { start: Date.parse('2026-03-10T13:00:00.000Z'), end: Date.parse('2026-03-10T14:00:00.000Z') } });
    // Without the time the sentence does without it.
    expect(bookingProblem(409, { code: 'room_taken' })).toEqual({ problem: 'room_taken', code: '', taken: null });
    expect(bookingProblem(409, { code: 'room_not_linked' })).toEqual({ problem: 'room_not_linked', code: '', taken: null });
    expect(bookingProblem(409, { code: 'connect_required' }).problem).toBe('connect_required');
    // Microsoft did not say whether the room is free: 503 now, and on any day. Its own sentence, not the general one.
    expect(bookingProblem(503, { code: 'availability_unknown' })).toEqual({ problem: 'availability_unknown', code: '', taken: null });
    // It will not say for this room, whenever it is asked: not "not linked", the room is linked.
    expect(bookingProblem(409, { code: 'availability_refused' })).toEqual({ problem: 'availability_refused', code: '', taken: null });
    // Shorter than the office books, with the least it does.
    expect(bookingProblem(400, { code: 'too_short', minutes: 5 })).toEqual({ problem: 'too_short', code: '', taken: null, limit: 5 });
    expect(bookingProblem(502, { code: 'booking_failed' }).problem).toBe('booking_failed');
    expect(BOOKING_CODES).toEqual(expect.arrayContaining(['availability_unknown', 'availability_refused', 'too_short', 'booking_failed']));
    // What the office says since it cancels only its own bookings, asks Microsoft about later days, and counts invitations.
    expect(bookingProblem(409, { code: 'made_in_outlook' }).problem).toBe('made_in_outlook');
    expect(bookingProblem(409, { code: 'availability_unknown' }).problem).toBe('availability_unknown');
    expect(bookingProblem(400, { code: 'too_many_attendees', max: 30 })).toEqual({ problem: 'too_many_attendees', code: '', taken: null, limit: 30 });
    expect(bookingProblem(429, { code: 'too_many_attendees', max: 200 })).toMatchObject({ limit: 200, perHour: true });
    expect(bookingProblem(400, { code: 'too_far', days: 180 })).toEqual({ problem: 'too_far', code: '', taken: null, limit: 180 });
    expect(bookingProblem(400, { code: 'too_far', days: 'many' })).toEqual({ problem: 'too_far', code: '', taken: null });
    expect(bookingProblem(400, { code: 'in_the_past', start: '2026-03-10T13:00:00Z', end: '2026-03-10T14:00:00Z' })).toEqual({ problem: 'in_the_past', code: '', taken: null });
  });
  it('falls back to the status, and keeps a code it has no sentence for', () => {
    expect(bookingProblem(0, null).problem).toBe('offline');
    expect(bookingProblem(429, {}).problem).toBe('rate_limited');
    expect(bookingProblem(404, {}).problem).toBe('not_found');
    expect(bookingProblem(500, {})).toEqual({ problem: 'generic', code: '500', taken: null });
    expect(bookingProblem(409, { code: 'room on fire' })).toEqual({ problem: 'generic', code: 'roomonfire', taken: null });
  });
  it('has a sentence in both languages for every code, and knows every code the office answers a booking with', () => {
    for (const [lang, catalogue] of Object.entries(CATALOGUES)) for (const code of [...BOOKING_CODES, 'generic', 'room_taken.at', 'room_not_linked.owner']) expect(catalogue, `${lang} ${code}`).toHaveProperty([`book.error.${code}`]);
    const app = server('app.ts');
    const routes = app.slice(app.indexOf('// ---- bookings of rooms'), app.indexOf("// ---- one's own account"));
    const sent = [...routes.matchAll(/code: '([a-z_]+)'/g)].map(m => m[1]);
    expect(sent).toContain('in_the_past');
    for (const code of sent) expect(BOOKING_CODES, code).toContain(code);
    // What booking itself fails with comes by the code of the error.
    for (const code of ['room_taken', 'room_not_linked', 'organiser_only', 'booking_failed']) { expect(server('teams-error.ts')).toContain(`'${code}'`); expect(BOOKING_CODES, code).toContain(code); }
  });
});

describe('signing out', () => {
  it('worked only when the office said so, or no longer knows the session', () => {
    for (const status of [200, 204, 401]) expect(signedOut(status)).toBe(true);
  });
  it('did not work on any other answer: the session is still alive behind it', () => {
    for (const status of [0, 302, 400, 403, 404, 429, 500, 502, 503]) expect(signedOut(status)).toBe(false);
  });
});

describe('a booking refused because an invited person has no address', () => {
  it('keeps who it is, as the office says it, so the dialog can name them', () => {
    expect(bookingProblem(400, { code: 'no_address', memberId: 'm_42' })).toEqual({ problem: 'no_address', code: '', taken: null, memberId: 'm_42' });
  });
  it('names nobody where the office does not say who, or for another refusal', () => {
    expect(bookingProblem(400, { code: 'no_address' })).toEqual({ problem: 'no_address', code: '', taken: null });
    expect(bookingProblem(400, { code: 'no_address', memberId: 7 })).toEqual({ problem: 'no_address', code: '', taken: null });
    expect(bookingProblem(409, { code: 'room_taken', memberId: 'm_42' })).not.toHaveProperty('memberId');
  });
});

describe('the notice that a room declined a booking', () => {
  const params = { room: 'North Star', areaId: 3, start: 1_000_000, end: 4_600_000, subject: 'Review', madeHere: true };
  it('carries when the booking was, for one booked here', () => {
    expect(noticeOf({ code: 'booking_declined', params })).toEqual({ key: 'toast.booking.declined', room: 'North Star', areaId: 3, subject: 'Review', slot: { start: 1_000_000, end: 4_600_000 } });
  });
  it('carries no time for one made in Outlook, from an office that does not say, or when the time makes no sense', () => {
    expect(noticeOf({ code: 'booking_declined', params: { ...params, madeHere: false } })).toMatchObject({ key: 'toast.booking.declined', slot: null });
    expect(noticeOf({ code: 'booking_declined', params: { room: 'North Star', areaId: 3 } })).toMatchObject({ key: 'toast.booking.declined', room: 'North Star', slot: null });
    expect(noticeOf({ code: 'booking_declined', params: { ...params, end: params.start } })).toMatchObject({ slot: null });
    expect(noticeOf({ code: 'booking_declined', params: { ...params, start: '9' } })).toMatchObject({ slot: null });
  });
});
