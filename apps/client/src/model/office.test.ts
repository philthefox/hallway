import { describe, expect, it } from 'vitest';
import { CATALOGUES } from '../i18n/index.ts';
import { DESK_CODES, SWITCHES, adminRoomsOf, aliasesTyped, consentOf, covered, deskAnswer, mailboxLooksRight, realMarks, shownOf, switchesOf, type ShownInput } from './office.ts';

const allOn = switchesOf({});
const input = (more: Partial<ShownInput> = {}): ShownInput => ({
  consent: 'organisation', switches: allOn, teams: { available: true, connected: true, choice: 'unset' }, inTeams: true, guest: false, notifications: true, meetingEvents: true, ...more,
});

describe('who decides about Teams', () => {
  it('is the organisation only where the office says so', () => {
    expect(consentOf({ consent: 'organisation' })).toBe('organisation');
    expect(consentOf({ consent: 'personal' })).toBe('personal');
    // An office from before, or an answer without the part about Teams: as it was, each person for themselves.
    for (const old of [undefined, null, {}, { consent: 'everyone' }]) expect(consentOf(old)).toBe('personal');
  });
  it('asks nobody and offers no way to disconnect where the organisation decides', () => {
    const shown = shownOf(input({ teams: { available: true, connected: false, choice: 'unset' } }));
    expect(shown.offer).toBe(false);
    expect(shown.settings).toBe('organisation');
  });
  it('stays as it was where each person decides', () => {
    const asked = shownOf(input({ consent: 'personal', teams: { available: true, connected: false, choice: 'unset' } }));
    expect(asked).toMatchObject({ offer: true, settings: 'personal' });
    // Not twice, not outside Teams, not a guest, not when connected.
    expect(shownOf(input({ consent: 'personal', teams: { available: true, connected: false, choice: 'declined' } })).offer).toBe(false);
    expect(shownOf(input({ consent: 'personal', inTeams: false, teams: { available: true, connected: false, choice: 'unset' } })).offer).toBe(false);
    expect(shownOf(input({ consent: 'personal', guest: true, teams: { available: true, connected: false, choice: 'unset' } })).offer).toBe(false);
    expect(shownOf(input({ consent: 'personal' })).offer).toBe(false);
  });
  it('says nothing about Teams in the settings of an office without it', () => {
    expect(shownOf(input({ teams: { available: false, connected: false, choice: 'unset' } }))).toMatchObject({ settings: 'none', calendar: false, bookings: false, offer: false });
  });
});

describe('the switches of the office', () => {
  it('reads them from the office, each on unless it says off', () => {
    expect(switchesOf(undefined)).toEqual({ teamsPresence: true, teamsCalendar: true, teamsMeetings: true, meetingDisplay: true, teamsNotifications: true, scheduledMeetings: true, callGuess: true, meetingWalk: true });
    expect(switchesOf({ teamsPresence: false, teamsCalendar: 'no', meetingDisplay: false })).toMatchObject({ teamsPresence: false, teamsCalendar: true, meetingDisplay: false });
  });
  it('shows everything when all are on', () => {
    expect(shownOf(input())).toEqual({ offer: false, settings: 'organisation', statusNotes: true, calendar: true, bookings: true, talk: true, meetingMarks: true, notifySwitch: true, scheduledMarks: true, callMarks: true });
  });
  it('hides exactly what a switch is about when it goes off', () => {
    const off = (name: (typeof SWITCHES)[number]) => shownOf(input({ switches: { ...allOn, [name]: false } }));
    const all = shownOf(input());
    expect(off('teamsPresence')).toEqual({ ...all, statusNotes: false, callMarks: false });
    expect(off('callGuess')).toEqual({ ...all, callMarks: false });
    expect(off('scheduledMeetings')).toEqual({ ...all, scheduledMarks: false });
    // Walking to a room is the server's: nothing on the page changes by it.
    expect(off('meetingWalk')).toEqual(all);
    // The calendar and the bookings of rooms go together.
    expect(off('teamsCalendar')).toEqual({ ...all, calendar: false, bookings: false });
    expect(off('teamsMeetings')).toEqual({ ...all, talk: false });
    expect(off('meetingDisplay')).toEqual({ ...all, meetingMarks: false, scheduledMarks: false });
    expect(off('teamsNotifications')).toEqual({ ...all, notifySwitch: false });
  });
  it('needs more than the switch where the office cannot do it at all', () => {
    expect(shownOf(input({ meetingEvents: false })).meetingMarks).toBe(false);
    expect(shownOf(input({ notifications: false })).notifySwitch).toBe(false);
    // Guests see no bookings: the office sends them none.
    expect(shownOf(input({ guest: true }))).toMatchObject({ calendar: true, bookings: false });
  });
  it('lists what is on, for the sentence in the settings, and has a sentence for each', () => {
    expect(covered(allOn)).toEqual([...SWITCHES]);
    expect(covered({ ...allOn, teamsCalendar: false, teamsNotifications: false })).toEqual(['teamsPresence', 'teamsMeetings', 'meetingDisplay', 'scheduledMeetings', 'callGuess', 'meetingWalk']);
    for (const [lang, catalogue] of Object.entries(CATALOGUES)) for (const name of SWITCHES) {
      for (const key of [`settings.teams.covers.${name}`, `office.switch.${name}`, `office.switch.${name}.text`, `office.switch.${name}.on.title`, `office.switch.${name}.on.text`, `office.switch.${name}.off.title`, `office.switch.${name}.off.text`, `audit.space.${name}.on`, `audit.space.${name}.off`]) {
        expect(catalogue, `${lang} ${key}`).toHaveProperty([key]);
      }
    }
  });
});

describe('rooms and their mailboxes', () => {
  it('reads the list of the office, as a list or under its name', () => {
    const rooms = [{ areaId: 4, name: 'North Star', mailbox: 'northstar@example.com', aliases: ['vo-blue-room@example.com'], real: false }, { areaId: 5, name: 'Konferenzraum Nord', mailbox: null, aliases: [], real: true }];
    expect(adminRoomsOf({ rooms })).toEqual(rooms);
    expect(adminRoomsOf(rooms)).toEqual(rooms);
    expect(adminRoomsOf({ rooms: [{ areaId: 4, name: 'North Star' }, { name: 'no id' }, null] })).toEqual([{ areaId: 4, name: 'North Star', mailbox: null, aliases: [], real: false }]);
    // An office from before former addresses sends none; a room without a mailbox has none whatever is sent.
    expect(adminRoomsOf([{ areaId: 4, name: 'X', mailbox: 'x@example.com', real: false }])![0].aliases).toEqual([]);
    expect(adminRoomsOf([{ areaId: 4, name: 'X', mailbox: null, aliases: ['y@example.com'] }])![0].aliases).toEqual([]);
    expect(adminRoomsOf([{ areaId: 4, name: 'X', mailbox: 'x@example.com', aliases: [' y@example.com ', 7, ''] }])![0].aliases).toEqual(['y@example.com']);
    expect(adminRoomsOf({})).toBeNull();
    expect(adminRoomsOf(null)).toBeNull();
  });
  it('checks the form of an address before anything is sent', () => {
    for (const good of ['raum@example.com', ' konferenz.hh@rooms.example.org ', 'a-b_c@sub.example.de']) expect(mailboxLooksRight(good), good).toBe(true);
    for (const bad of ['', 'raum', 'raum@', '@example.com', 'raum@example', 'ein raum@example.com', 'a@b@example.com', 'raum@example.c', `${'x'.repeat(250)}@example.com`]) expect(mailboxLooksRight(bad), bad).toBe(false);
  });
  it('reads the former addresses an owner types, by any separator, each once and without the main one', () => {
    expect(aliasesTyped('', 'willow@example.com')).toEqual({ list: [], wrong: [] });
    expect(aliasesTyped(' VO-Boardroom@example.com, vo-boardroom@example.com;old@example.com\nwillow@example.com ', 'Willow@example.com')).toEqual({ list: ['vo-boardroom@example.com', 'old@example.com'], wrong: [] });
    expect(aliasesTyped('ok@example.com, kaputt', 'willow@example.com')).toEqual({ list: ['ok@example.com'], wrong: ['kaputt'] });
  });
});

describe('a floor plan that changed while the page is open', () => {
  const plan = { width: 10, height: 10, areas: [{ id: 1, kind: 'room', name: 'North Star' }, { id: 2, kind: 'room', name: 'Konferenzraum Nord', real: true }] };
  it('takes over the marks of real rooms when nothing else differs', () => {
    const fresh = { ...plan, areas: [{ ...plan.areas[0], real: true }, { id: 2, kind: 'room', name: 'Konferenzraum Nord' }] };
    expect(realMarks(plan, fresh)).toEqual(new Set([1]));
    expect(realMarks(plan, JSON.parse(JSON.stringify(plan)))).toEqual(new Set([2]));
  });
  it('asks for the page anew when anything else differs', () => {
    expect(realMarks(plan, { ...plan, width: 11 })).toBeNull();
    expect(realMarks(plan, { ...plan, areas: [plan.areas[0]] })).toBeNull();
    expect(realMarks(plan, { ...plan, areas: [{ ...plan.areas[0], name: 'Red Room' }, plan.areas[1]] })).toBeNull();
    for (const none of [null, 'x', {}, { areas: 'no' }]) expect(realMarks(plan, none)).toBeNull();
  });
});

describe('what the office answers about a desk', () => {
  it('is done on 200, and otherwise says why by the code', () => {
    expect(deskAnswer(200, { ok: true })).toEqual({ ok: true });
    for (const code of DESK_CODES) expect(deskAnswer(409, { code })).toEqual({ ok: false, problem: code, code: '' });
  });
  it('falls back to the status, and keeps a code it has no sentence for', () => {
    expect(deskAnswer(0, null)).toEqual({ ok: false, problem: 'offline', code: '' });
    expect(deskAnswer(429, {})).toEqual({ ok: false, problem: 'rate_limited', code: '' });
    expect(deskAnswer(401, {})).toEqual({ ok: false, problem: 'not_signed_in', code: '' });
    expect(deskAnswer(403, {})).toEqual({ ok: false, problem: 'not_allowed', code: '' });
    expect(deskAnswer(409, { code: 'desk on fire!' })).toEqual({ ok: false, problem: 'generic', code: 'deskonfire' });
    expect(deskAnswer(500, {})).toEqual({ ok: false, problem: 'generic', code: '500' });
  });
  it('has a sentence in both languages for every code', () => {
    for (const [lang, catalogue] of Object.entries(CATALOGUES)) for (const code of [...DESK_CODES, 'generic']) expect(catalogue, `${lang} ${code}`).toHaveProperty([`desk.error.${code}`]);
  });
});
