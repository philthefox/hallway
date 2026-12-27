import type { PetRecord, WeatherNow } from './ambient.ts';
import type { Dir } from './grid.ts';
import type { BusyRecord } from './busy.ts';

export type Role = 'owner' | 'member' | 'guest';
/** `brb`: "be right back", set by the member themselves (a key on the map) and ended by walking, a meeting or the key again. */
/**
 * `focus`: "Bin konzentriert", between available and do not disturb, set by the member themselves. Moving does not end it; who
 * walks up knocks first (groups.ts `focusAsks`), the office's own sounds are quiet, and Teams shows Busy. Ends by hand or after
 * the time chosen with it (`FOCUS_MINUTES`).
 */
export type Status = 'active' | 'away' | 'busy' | 'brb' | 'focus' | 'offline';

export interface Outfit { body: number; hair: number; hairColor: number; top: number; bottom: number; hat?: number; glasses?: number; beard?: number; topStyle?: number; bottomStyle?: number; shoes?: number }
export const DEFAULT_OUTFIT: Outfit = { body: 0, hair: 0, hairColor: 0, top: 0, bottom: 0, hat: 0, glasses: 0, beard: 0, topStyle: 0, bottomStyle: 0, shoes: 0 };

/** What Microsoft Teams reports about a member, as far as the office shows it. The first four keep them busy here too. */
export const TEAMS_NOTES = ['call', 'meeting', 'presenting', 'dnd', 'away', 'brb', 'offline'] as const;
export type TeamsNote = (typeof TEAMS_NOTES)[number];

/** Where someone works today, as Aya says (apps/server/src/aya.ts): in an office, at home, or not there. */
export type AyaKind = 'office' | 'home' | 'away';
export interface AyaStatus {
  /** The name of the location in Aya, as it is written there: "Berlin", "Homeoffice", "OOO". */
  location: string;
  kind: AyaKind;
  /** What the person noted for the day. Left out when there is none, and for an entry Aya made from an absence. */
  note?: string;
  /** The colour Aya gives the location, as #rrggbb, where it gives one. */
  color?: string;
  /** The entry in Aya's list `officePresence`, to open it there (`ayaRecordLink` with the place of `conn` in the space's `aya`). */
  recordId?: string;
  /** The connection to Aya it came from (an office may be connected to several organisations). */
  conn?: string;
  /** The entry in Aya's web app (`ayaRecordLink`, in the workspace it was read through). */
  link?: string;
}

export interface MemberRecord {
  id: string;
  /** The name the office shows: the one the member chose for themselves, else the one Microsoft gives. */
  name: string;
  /**
   * The name Microsoft gives, where the member chose another one for themselves; '' otherwise. So
   * that a search still finds them by it. Never in what a guest receives about others. Missing
   * from an office a version behind.
   */
  msName?: string;
  role: Role;
  online: boolean;
  status: Status;
  statusText: string;
  x: number;
  y: number;
  dir: Dir;
  running: boolean;
  seated: boolean;
  deskId: number | null;
  outfit: Outfit;
  handRaised: boolean;
  following: string | null;
  /** What Microsoft Teams says the member is doing, when it keeps them busy: "In a Teams call". Empty otherwise. */
  teams: string;
  /**
   * The same as a code, which is what a page chooses its words by: '' when Teams says nothing worth
   * showing. `teams` stays for pages from before and goes with the next version of the protocol.
   */
  teamsNote?: TeamsNote | '';
  /**
   * The activity Teams last gave for this member (`InACall`, `Available`, …), sent to themselves
   * alone, never to anyone else: their page reads a call from it the way the server does (presence.ts).
   * '' while presence is not shown or not read. Missing from an office a version behind.
   */
  teamsActivity?: string;
  /** A guest who has not been admitted yet. */
  waiting: boolean;
  /**
   * `feierabend` while the member is out for the day (docs/architecture/08-presence-end-of-day.md): they left by hand ("Feierabend"),
   * or automatically at or after the evening threshold (`SpaceRecord.feierabendFrom`). Null, or
   * missing from an office a version behind, otherwise: out without it is "Nicht da". No time, no reason.
   */
  off?: 'feierabend' | null;
  /**
   * The Teams meeting Microsoft reports this person inside: of the office, 'room:<areaId>' or
   * 'group:<groupId>'; or one of members' calendars, 'cal:<id>' (see `MeetingRecord`). Null when they are in none, always while live membership is off, and always
   * in what a guest receives. Only set while the person is online in the office.
   */
  inMeeting: string | null;
  /**
   * On a Teams call, as their Teams presence says (`InACall`, `InAConferenceCall`): since when the
   * office saw it (ISO), and the member who switched to a call of two at the same moment (`with`), a
   * fact about the time and no claim about who talks with whom. Null otherwise, while `callGuess` or
   * `teamsPresence` is off, for someone not in the office, and always in what a guest receives.
   * Missing from an office a version behind.
   */
  teamsCall?: { since: string; with: string | null } | null;
  /**
   * Where the member works today, from Aya, while the owners have Aya switched on and set up and
   * Aya lists them. Null otherwise, and always in what a guest receives about others. Missing from
   * an office a version behind.
   */
  aya?: AyaStatus | null;
  /**
   * False for someone who has a place in the office but has never been in it: a person of the
   * directory of the tenant who has not signed in yet, or a desk the floor plan names someone for.
   * Missing (an office a version behind) counts as true. A guest is never told about them.
   */
  joined?: boolean;
}

export interface SpaceRecord {
  id: string;
  layoutUrl: string;
  layoutVersion: string;
  /** Ids of the rooms (areas) whose Teams meeting has been started. The link itself is only handed out by the server on request. */
  meetingRooms: number[];
  /** Whether members may take a free desk for themselves (`desk.claim`). Owners assign desks either way. */
  deskClaim: boolean;
  /**
   * What the owners switched on for the whole office (`POST /api/admin/settings`), all on by default.
   * `teamsPresence`: the Teams status next to people, and the office setting a presence in Teams.
   * `teamsCalendar`: the calendar panel and the bookings of rooms. `teamsMeetings`: talking in Teams.
   * `meetingDisplay`: who is inside which meeting (also needs the server to be told by Microsoft).
   * `teamsNotifications`: notifications in Teams (also needs the server to send any).
   * A switch that is off empties what it feeds: no `teamsNote`, no `booking` records, no
   * `meetingRooms` and no `meeting` on groups, no `inMeeting`.
   */
  teamsPresence: boolean;
  teamsCalendar: boolean;
  teamsMeetings: boolean;
  meetingDisplay: boolean;
  teamsNotifications: boolean;
  /**
   * `scheduledMeetings`: who is inside which Teams meeting of their Outlook calendars (also needs
   * `meetingDisplay` and the server being told by Microsoft). `callGuess`: who is in a Teams call,
   * and two who started one at the same moment (needs `teamsPresence`). `meetingWalk`: a member who
   * joins a scheduled meeting walks to a free meeting room for it (only this part needs
   * `scheduledMeetings`), and who hangs up in a meeting room walks back to their desk, by what
   * Microsoft reports or else by Teams presence (home-walks.ts on the server).
   */
  scheduledMeetings: boolean;
  callGuess: boolean;
  meetingWalk: boolean;
  /** Ids of the rooms (areas) that are linked to a room mailbox and can therefore be booked. */
  bookableRooms: number[];
  /**
   * `ambience`: the light over the map follows the time of day at the office, and the weather
   * outside it shows in the windows. `officePet`: the office pet walks about (a `pet` record).
   * Both on unless the owners switched them off.
   */
  ambience: boolean;
  officePet: boolean;
  /**
   * "Feierabend" (docs/architecture/08-presence-end-of-day.md): `feierabendHint`, once a day after the evening threshold a hint over the
   * Ich button; `feierabendAway`, after the threshold, an hour of Teams "away" without a page in front
   * of the person takes them out. Both on unless the owners switched them off.
   */
  feierabendHint: boolean;
  feierabendAway: boolean;
  /** The evening threshold, office time, "HH:MM" (default 18:00). Missing from an office a version behind. */
  feierabendFrom?: string;
  /** The time zone of the office (`Europe/Berlin`): what the light over the map goes by. Missing from an office a version behind. */
  timeZone?: string;
  /** Sunrise and sunset at the office today, as hours of its clock (7.5 is half past seven): what the phase of the day goes by. Not where the office is. */
  sun?: { rise: number; set: number };
  /** The name of the place the weather is for ("Berlin"), as owners wrote it. Shown next to the weather. */
  city?: string;
  /** The weather outside, while `ambience` is on and the server could read it lately. Null otherwise. */
  weather?: WeatherNow | null;
  /**
   * Where the web app of each connection to Aya is, by connection id, while the owners have Aya
   * switched on (shared/aya.ts). Null otherwise. Not a secret. Missing from an office a version behind.
   */
  aya?: Record<string, { web: string; org?: string }> | null;
}

/** The office-wide switches of the space record, by name. */
export const OFFICE_SWITCHES = ['deskClaim', 'teamsPresence', 'teamsCalendar', 'teamsMeetings', 'meetingDisplay', 'teamsNotifications', 'scheduledMeetings', 'callGuess', 'meetingWalk', 'ambience', 'officePet', 'feierabendHint', 'feierabendAway'] as const;
export type OfficeSwitch = (typeof OFFICE_SWITCHES)[number];

/** A booking of a room, as members see it. `id` is the office's own, not the one of the calendar it comes from. Times are ISO, in UTC. */
export interface BookingItem {
  id: string;
  start: string;
  end: string;
  /** Empty for an entry its organiser marked as private in Outlook. */
  subject: string;
  organiserName: string;
  /** The member who organises it, when they are one of the office. */
  organiserMemberId: string | null;
  /** Whether it has a Teams meeting. The link is handed out to its organiser and to who is invited, while it runs and they stand in the room, never here. */
  online: boolean;
  /** Its organiser marked it as private or confidential in Outlook: booked, and nobody is told what for. */
  private: boolean;
  /** Made from the office: only such a booking can be cancelled here. One made in Outlook is cancelled there. */
  createdHere: boolean;
  /**
   * What the room mailbox answered to the invitation. `pending` until it has: the room is asked for,
   * not yet booked. A booking the room `declined` is none: it is shown as declined until its
   * organiser removes it, and neither blocks the room nor counts as its running booking.
   */
  room: 'pending' | 'accepted' | 'declined';
  /** An entry for whole days. `start` and `end` are then the beginning of its first day and the end of its last, as the server's clock sees them. */
  allDay: boolean;
}
/** A span in which a room is taken at Microsoft, when the office knows no more than that. */
export interface BusyBlock { start: string; end: string; subject: null; busyOnly: true }
/**
 * The next bookings of one room: at most 10, of the next 7 days, soonest first. The record's id is
 * the id of the room's area as text. A room without bookings has no record. Guests receive none.
 */
export interface BookingRecord {
  id: string;
  areaId: number;
  items: BookingItem[];
}

export interface GroupRecord {
  id: string;
  memberIds: string[];
  locked: boolean;
  /** Set when the group is the conversation of a room. */
  roomId: number | null;
  /**
   * The Teams meeting this group is offered has been started. That is the room's when all of the
   * group stand in one room (walled, or an area the layout marks with `teams`), and the group's own
   * otherwise. The server decides both this and whose link it hands out with one rule (`placeOf`).
   */
  meeting: boolean;
}

/**
 * A Teams meeting of members' Outlook calendars that someone of the office is inside, or that holds
 * a room. The id is the one members carry in `inMeeting` ('cal:<id>'). Each member receives it as
 * it is for them: `subject` is empty unless they are invited and the event is not private or
 * confidential, `invited` says whether they are. Guests receive none. Never the join link.
 */
export interface MeetingRecord {
  id: string;
  subject: string;
  invited: boolean;
  /** The room the meeting holds while it runs (walking to a room, `meetingWalk`), or null. */
  roomId: number | null;
  /** When it ends, ISO. */
  end: string;
}

/**
 * Someone Microsoft reports inside a Teams meeting who is not a member of the office (of another
 * organisation, anonymous, dialled in, or simply not here), shown as a visitor figure where the
 * meeting is: in its room, or next to its group. Nothing about the person: a random id, a random
 * look that stays for this meeting only, and a number among the visitors of that meeting ("Gast 2").
 * Members receive these; guests do not.
 */
export interface VisitorRecord {
  id: string;
  x: number; y: number; dir: Dir; seated: boolean;
  outfit: Outfit;
  /** 1 for the first visitor of a meeting, 2 for the second… */
  n: number;
  /** The room they are shown in, or null next to a group. */
  roomId: number | null;
}

export interface RecordTypes {
  member: MemberRecord;
  space: SpaceRecord;
  group: GroupRecord;
  booking: BookingRecord;
  meeting: MeetingRecord;
  visitor: VisitorRecord;
  pet: PetRecord;
  /** The busy office (busy.ts): members only. */
  busy: BusyRecord;
}
export type RecordType = keyof RecordTypes;

export type Patch =
  | ['add', RecordType, string, Record<string, any>]
  | ['set', RecordType, string, string, unknown]
  | ['remove', RecordType, string];

/** Records by type and id. Used for the server state and for the client mirror. */
export class RecordStore {
  readonly tables = new Map<RecordType, Map<string, any>>();

  table<T extends RecordType>(type: T): Map<string, RecordTypes[T]> {
    let t = this.tables.get(type);
    if (!t) { t = new Map(); this.tables.set(type, t); }
    return t;
  }
  get<T extends RecordType>(type: T, id: string): RecordTypes[T] | undefined {
    return this.table(type).get(id);
  }
  apply(p: Patch): void {
    if (p[0] === 'add') this.table(p[1]).set(p[2], { ...p[3] } as any);
    else if (p[0] === 'remove') this.table(p[1]).delete(p[2]);
    else {
      const rec = this.table(p[1]).get(p[2]) as any;
      if (rec) this.table(p[1]).set(p[2], { ...rec, [p[3]]: p[4] });
    }
  }
  clear(): void { this.tables.clear(); }
}
