/**
 * What the organisation decided for everyone, and what the page shows because of it: who decides
 * about Microsoft Teams (the organisation, or each person for themselves), and the switches of the
 * office that owners set. Nothing here touches the page or the office, so it runs in a test.
 */

/** `organisation`: Teams is on for everyone, nobody is asked. `personal`: each person connects or does not. */
export type Consent = 'organisation' | 'personal';
/** An office that does not say (one a version behind) asks each person, as it always did. */
export const consentOf = (teams: unknown): Consent => ((teams as { consent?: unknown } | null | undefined)?.consent === 'organisation' ? 'organisation' : 'personal');

/** The switches of the office, as the record of the space carries them. */
export const SWITCHES = ['teamsPresence', 'teamsCalendar', 'teamsMeetings', 'meetingDisplay', 'teamsNotifications', 'scheduledMeetings', 'callGuess', 'meetingWalk'] as const;
export type Switch = (typeof SWITCHES)[number];
export type Switches = Record<Switch, boolean>;
/** The switches of the look of the office (design: busy office 14 and 15): the light of the hour with the weather, and the office pet. Not about Teams, so apart from the others. */
export const AMBIENT_SWITCHES = ['ambience', 'officePet'] as const;
export type AmbientSwitch = (typeof AMBIENT_SWITCHES)[number];
/** The switches of "Feierabend" (docs/architecture/08-presence-end-of-day.md): the evening hint, and leaving after an hour away in the evening. */
export const FEIERABEND_SWITCHES = ['feierabendHint', 'feierabendAway'] as const;
export type FeierabendSwitch = (typeof FEIERABEND_SWITCHES)[number];
/** Any switch an owner sets for the whole office. */
export type OfficeSwitch = Switch | AmbientSwitch | FeierabendSwitch;
/** The switches of "Feierabend" as the office sends them; one it does not send counts as on. */
export function feierabendOf(space: object | null | undefined): Record<FeierabendSwitch, boolean> {
  const s = (space ?? {}) as Record<string, unknown>;
  return { feierabendHint: s.feierabendHint !== false, feierabendAway: s.feierabendAway !== false };
}
/** The ambient switches as the office sends them; one it does not send counts as on. */
export function ambientOf(space: object | null | undefined): Record<AmbientSwitch, boolean> {
  const s = (space ?? {}) as Record<string, unknown>;
  return { ambience: s.ambience !== false, officePet: s.officePet !== false };
}

/** Read with care: a switch an office does not send yet counts as on, which is how it behaved before there were switches. */
export function switchesOf(space: object | null | undefined): Switches {
  const s = (space ?? {}) as Record<string, unknown>;
  return Object.fromEntries(SWITCHES.map(name => [name, s[name] !== false])) as Switches;
}

export interface ShownInput {
  switches: Switches;
  consent: Consent;
  teams: { available: boolean; connected: boolean; choice: string };
  guest: boolean;
  inTeams: boolean;
  /** The office is told by Microsoft who is inside which meeting. */
  meetingEvents: boolean;
  /** The office sends Teams notifications to this person at all. */
  notifications: boolean;
}

export interface Shown {
  /** The card that asks whether to connect Teams. Never where the organisation decides. */
  offer: boolean;
  /** What the settings say about Teams: the controls to connect and disconnect, one sentence, or nothing. */
  settings: 'personal' | 'organisation' | 'none';
  /** What Teams says about people ("In a call") next to their names. */
  statusNotes: boolean;
  /** The calendar in the bar on the left. */
  calendar: boolean;
  /** Booking a room and the bookings of rooms. Guests are told none. */
  bookings: boolean;
  /** "Talk" (to talk in Teams) on the card of a conversation. */
  talk: boolean;
  /** "In a meeting" next to names and on the map. */
  meetingMarks: boolean;
  /** One's own switch for Teams notifications. */
  notifySwitch: boolean;
  /** Who is in a Teams meeting of their calendar, next to names and on the map. */
  scheduledMarks: boolean;
  /** Who is on a Teams call (the headset, "On a Teams call since …"). */
  callMarks: boolean;
}

/** Everything the switches and the way of consent decide, in one place: the screens only ask this. */
export function shownOf(i: ShownInput): Shown {
  const s = i.switches, member = !i.guest;
  return {
    offer: i.consent === 'personal' && i.inTeams && member && i.teams.available && !i.teams.connected && i.teams.choice === 'unset',
    settings: !i.teams.available ? 'none' : i.consent,
    statusNotes: s.teamsPresence,
    calendar: i.teams.available && s.teamsCalendar,
    bookings: i.teams.available && s.teamsCalendar && member,
    talk: s.teamsMeetings,
    meetingMarks: s.meetingDisplay && i.meetingEvents,
    notifySwitch: i.notifications && s.teamsNotifications,
    scheduledMarks: s.meetingDisplay && i.meetingEvents && s.scheduledMeetings,
    callMarks: s.teamsPresence && s.callGuess && member,
  };
}

/** The switches that are on, for the sentence in the settings that says what Teams covers here. */
export const covered = (switches: Switches): Switch[] => SWITCHES.filter(name => switches[name]);

// ---- rooms and their mailboxes -------------------------------------------------------------------

/**
 * A room as owners see it: which mailbox of Outlook it is booked through (its main address), the
 * addresses that mailbox had before (`aliases`: meetings made then still name them), and whether
 * the room also exists on site.
 */
export interface AdminRoom { areaId: number; name: string; mailbox: string | null; aliases: string[]; real: boolean }

/** Reads the list of `GET /api/admin/rooms`, as a plain list or under `rooms`. Null when it is neither. An office from before former addresses names none. */
export function adminRoomsOf(json: unknown): AdminRoom[] | null {
  const list = Array.isArray(json) ? json : Array.isArray((json as any)?.rooms) ? (json as any).rooms : null;
  if (!list) return null;
  return (list as any[]).filter(r => Number.isInteger(r?.areaId)).map(r => {
    const mailbox = typeof r.mailbox === 'string' && r.mailbox.trim() ? r.mailbox.trim() : null;
    const aliases = mailbox && Array.isArray(r.aliases) ? (r.aliases as unknown[]).filter((a): a is string => typeof a === 'string' && !!a.trim()).map(a => a.trim()) : [];
    return { areaId: r.areaId, name: typeof r.name === 'string' ? r.name : String(r.areaId), mailbox, aliases, real: r.real === true };
  });
}

/**
 * Whether a text can be the address of a mailbox: something, an at sign, a domain with a dot, no
 * spaces. Whether the mailbox exists is for the office to find out.
 */
export const mailboxLooksRight = (text: string): boolean => /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@.<>(),;:"]{2,}$/.test(text.trim()) && text.trim().length <= 254;

/**
 * The former addresses of a room as an owner types them: separated by commas, semicolons, spaces or
 * lines. `list` holds them in lower case, each once and without the main address; `wrong` those
 * that are no address by their form. Empty text: none.
 */
export function aliasesTyped(text: string, mailbox: string | null): { list: string[]; wrong: string[] } {
  const parts = text.split(/[\s,;]+/).map(p => p.trim()).filter(Boolean);
  const wrong = parts.filter(p => !mailboxLooksRight(p));
  const main = mailbox?.trim().toLowerCase() ?? null;
  const list = [...new Set(parts.filter(p => mailboxLooksRight(p)).map(p => p.toLowerCase()))].filter(p => p !== main);
  return { list, wrong };
}

/**
 * Which rooms a newer floor plan marks as real, when that is all it differs in from the one the
 * page has: the ids of those rooms. Null when anything else differs, and the page has to start anew.
 */
export function realMarks(have: { areas: { id: number; real?: boolean }[] }, fresh: unknown): Set<number> | null {
  const f = fresh as { areas?: unknown } | null;
  if (!f || typeof f !== 'object' || !Array.isArray(f.areas)) return null;
  const bare = (plan: object) => JSON.stringify({ ...plan, areas: (plan as { areas: { real?: boolean }[] }).areas.map(({ real: _real, ...rest }) => rest) });
  if (bare(have) !== bare(f)) return null;
  return new Set((f.areas as { id: number; real?: boolean }[]).filter(a => a.real === true).map(a => a.id));
}

// ---- desks ---------------------------------------------------------------------------------------

/** Why the office did not change a desk, by the code of its answer: each has a sentence of its own. */
export const DESK_CODES = ['desk_taken', 'no_desk', 'not_yours', 'claim_off', 'guest', 'not_found', 'not_allowed', 'rate_limited', 'not_signed_in', 'not_saved'] as const;
export type DeskCode = (typeof DESK_CODES)[number];
export type DeskAnswer = { ok: true } | { ok: false; problem: DeskCode | 'offline' | 'generic'; code: string };

export function deskAnswer(status: number, json: any): DeskAnswer {
  if (status === 200) return { ok: true };
  const code = typeof json?.code === 'string' ? json.code : '';
  if ((DESK_CODES as readonly string[]).includes(code)) return { ok: false, problem: code as DeskCode, code: '' };
  if (!code && status === 0) return { ok: false, problem: 'offline', code: '' };
  if (!code && status === 429) return { ok: false, problem: 'rate_limited', code: '' };
  if (!code && status === 401) return { ok: false, problem: 'not_signed_in', code: '' };
  if (!code && status === 403) return { ok: false, problem: 'not_allowed', code: '' };
  return { ok: false, problem: 'generic', code: (code || String(status)).replace(/[^\w.-]/g, '').slice(0, 40) };
}
