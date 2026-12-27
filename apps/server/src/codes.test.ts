/**
 * Codes instead of wording: what a page chooses its sentences by. Every refusal that can reach a
 * person carries one, the note about Teams next to a name is one, and the subject of a meeting at
 * Microsoft follows a language the office knows. No server is started here.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TEAMS_NOTES } from '@vo/shared';
import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.ts';
import { TEAMS_NOTE_TEXT, teamsNoteOf } from './runtime.ts';
import { meetingSubject } from './teams.ts';

const source = (name: string) => readFileSync(join(import.meta.dirname, name), 'utf8');

describe('what Teams reports about a person, as a code', () => {
  it('has a code for every activity the office shows, and says which ones keep the person busy', () => {
    expect(teamsNoteOf('Busy', 'InACall')).toEqual({ note: 'call', busy: true });
    expect(teamsNoteOf('Busy', 'InAConferenceCall')).toEqual({ note: 'call', busy: true });
    expect(teamsNoteOf('Busy', 'InAMeeting')).toEqual({ note: 'meeting', busy: true });
    expect(teamsNoteOf('DoNotDisturb', 'Presenting')).toEqual({ note: 'presenting', busy: true });
    expect(teamsNoteOf('DoNotDisturb', 'DoNotDisturb')).toEqual({ note: 'dnd', busy: true });
    // Do not disturb counts whatever the activity is called.
    expect(teamsNoteOf('DoNotDisturb', 'UrgentInterruptionsOnly')).toEqual({ note: 'dnd', busy: true });
    expect(teamsNoteOf('Away', 'Away')).toEqual({ note: 'away', busy: false });
    expect(teamsNoteOf('BeRightBack', 'BeRightBack')).toEqual({ note: 'brb', busy: false });
    expect(teamsNoteOf('Offline', 'OffWork')).toEqual({ note: 'offline', busy: false });
    // An activity wins over the availability next to it.
    expect(teamsNoteOf('Away', 'InACall')).toEqual({ note: 'call', busy: true });
    for (const [availability, activity] of [['Available', 'Available'], ['Busy', 'Busy'], ['', ''], ['PresenceUnknown', 'PresenceUnknown']]) {
      expect(teamsNoteOf(availability, activity)).toEqual({ note: '', busy: false });
    }
  });

  it('still has the English text of each code, for pages from before', () => {
    expect(Object.keys(TEAMS_NOTE_TEXT).sort()).toEqual([...TEAMS_NOTES].sort());
    expect(TEAMS_NOTE_TEXT.call).toBe('In a Teams call');
    expect(TEAMS_NOTE_TEXT.offline).toBe('Offline in Teams');
  });
});

describe('the subject of a meeting at Microsoft', () => {
  it('is in the language of its organiser, and in the one the operator set while the office does not know theirs', () => {
    const room = { scope: 'room' as const, name: 'Zelkova' }, group = { scope: 'group' as const, name: '' };
    // A room's meeting is the room's name with the product's, the same in both languages.
    expect(meetingSubject(room, 'de', 'en')).toBe('Zelkova (Hallway)');
    expect(meetingSubject(room, 'en', 'de')).toBe('Zelkova (Hallway)');
    expect(meetingSubject(group, 'de', 'en')).toBe('Gespräch in Hallway');
    expect(meetingSubject(group, 'en', 'de')).toBe('Hallway conversation');
    // Not chosen, or something the office does not speak: what DEFAULT_LANG says.
    for (const lang of ['', 'fr', 'DE']) {
      expect(meetingSubject(group, lang, 'de')).toBe('Gespräch in Hallway');
      expect(meetingSubject(group, lang, 'en')).toBe('Hallway conversation');
      expect(meetingSubject(room, lang, 'en')).toBe('Zelkova (Hallway)');
    }
  });

  it('DEFAULT_LANG is English unless it says German', () => {
    const before = process.env.DEFAULT_LANG;
    const read = (value?: string) => { if (value === undefined) delete process.env.DEFAULT_LANG; else process.env.DEFAULT_LANG = value; return loadConfig().defaultLang; };
    try {
      expect([read(), read(''), read('en'), read('de'), read(' DE '), read('fr'), read('german')]).toEqual(['en', 'en', 'en', 'de', 'de', 'en', 'en']);
    } finally {
      if (before === undefined) delete process.env.DEFAULT_LANG; else process.env.DEFAULT_LANG = before;
    }
  });
});

describe('every refusal carries a code', () => {
  it('in every answer of app.ts that has words for a person', () => {
    const lines = source('app.ts').split('\n').map((text, i) => ({ text, line: i + 1 })).filter(l => /\berror: /.test(l.text));
    expect(lines.length).toBeGreaterThan(20);
    expect(lines.filter(l => !/\bcode: /.test(l.text)).map(l => `app.ts:${l.line} ${l.text.trim().slice(0, 100)}`)).toEqual([]);
  });

  it('in every refusal of a sign-in and of Teams, by the type of what is thrown', () => {
    // The compiler holds the rest: `TeamsError` cannot be made without a code, and `SignInError` takes one of `SignInCode` only.
    expect(source('teams-error.ts')).toMatch(/constructor\(message: string, readonly status: number, readonly code: TeamsCode\)/);
    expect(source('auth.ts')).toMatch(/readonly code: SignInCode = 'token_rejected'/);
    // The two reasons a person can do something about have a code of their own.
    expect(source('auth.ts')).toMatch(/'account belongs to another tenant', '', 'other_tenant'/);
    expect(source('auth.ts')).toMatch(/'external guest accounts cannot sign in', '', 'guest_account'/);
  });

  it('in every way back from Microsoft: `/?signin=` and `/?teams=` always come with `code`', () => {
    const app = source('app.ts');
    const redirects = app.split('\n').filter(l => /\/\?(signin|teams)=/.test(l) && !l.trim().startsWith('//'));
    expect(redirects.length).toBeGreaterThanOrEqual(4);
    for (const line of redirects) expect(line, line.trim().slice(0, 120)).toMatch(/&code=/);
  });
});
