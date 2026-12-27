/**
 * What the owner's dialog shows, worked out from what the office answers: the sentence for an
 * entry of the activity log, the name of a desk, which members a search finds. Nothing here
 * touches the page or the office, so it runs in a test.
 */
import type { MessageKey } from '../i18n/index.ts';

// ---- the activity log ---------------------------------------------------------------------------

/** An entry as `GET /api/admin/audit` hands it out. */
export interface AuditEntry {
  id: number; at: number; action: string;
  actor: { memberId: string; name: string | null } | null;
  target: string; targetName: string | null;
  detail?: Record<string, unknown>;
}

/**
 * The sentence of every action the office writes down for a person to read. `actor` and `target`
 * say which names the sentence takes. An action that is not here is shown by its code.
 */
const AUDIT: Record<string, { key: MessageKey; actor?: true; target?: true }> = {
  'signin': { key: 'audit.signin', actor: true },
  'signin.refused': { key: 'audit.signin.refused' },
  'signout': { key: 'audit.signout', actor: true },
  'teams.connect': { key: 'audit.teams.connect', actor: true },
  'teams.disconnect': { key: 'audit.teams.disconnect', actor: true },
  'meeting.create': { key: 'audit.meeting.create', actor: true },
  'meeting.reset': { key: 'audit.meeting.reset', actor: true },
  'invite.create': { key: 'audit.invite.create', actor: true },
  'invite.revoke': { key: 'audit.invite.revoke', actor: true },
  'export': { key: 'audit.export', actor: true },
  'guest.admit': { key: 'audit.guest.admit', actor: true, target: true },
  'guest.deny': { key: 'audit.guest.deny', actor: true, target: true },
  'guest.remove': { key: 'audit.guest.remove', actor: true, target: true },
  'member.setRole:owner': { key: 'audit.member.setRole.owner', actor: true, target: true },
  'member.setRole:member': { key: 'audit.member.setRole.member', actor: true, target: true },
  'member.kick': { key: 'audit.member.kick', actor: true, target: true },
  'member.rename': { key: 'audit.member.rename', actor: true, target: true },
  'member.leave': { key: 'audit.member.leave', actor: true },
  'member.block': { key: 'audit.member.block', actor: true, target: true },
  'member.unblock': { key: 'audit.member.unblock', actor: true, target: true },
  'space.deskClaim:on': { key: 'audit.space.deskClaim.on', actor: true },
  'space.deskClaim:off': { key: 'audit.space.deskClaim.off', actor: true },
  'space.teamsPresence:on': { key: 'audit.space.teamsPresence.on', actor: true },
  'space.teamsPresence:off': { key: 'audit.space.teamsPresence.off', actor: true },
  'space.teamsCalendar:on': { key: 'audit.space.teamsCalendar.on', actor: true },
  'space.teamsCalendar:off': { key: 'audit.space.teamsCalendar.off', actor: true },
  'space.teamsMeetings:on': { key: 'audit.space.teamsMeetings.on', actor: true },
  'space.teamsMeetings:off': { key: 'audit.space.teamsMeetings.off', actor: true },
  'space.meetingDisplay:on': { key: 'audit.space.meetingDisplay.on', actor: true },
  'space.meetingDisplay:off': { key: 'audit.space.meetingDisplay.off', actor: true },
  'space.teamsNotifications:on': { key: 'audit.space.teamsNotifications.on', actor: true },
  'space.teamsNotifications:off': { key: 'audit.space.teamsNotifications.off', actor: true },
  'space.scheduledMeetings:on': { key: 'audit.space.scheduledMeetings.on', actor: true },
  'space.scheduledMeetings:off': { key: 'audit.space.scheduledMeetings.off', actor: true },
  'space.callGuess:on': { key: 'audit.space.callGuess.on', actor: true },
  'space.callGuess:off': { key: 'audit.space.callGuess.off', actor: true },
  'space.meetingWalk:on': { key: 'audit.space.meetingWalk.on', actor: true },
  'space.meetingWalk:off': { key: 'audit.space.meetingWalk.off', actor: true },
  'space.ambience:on': { key: 'audit.space.ambience.on', actor: true },
  'space.ambience:off': { key: 'audit.space.ambience.off', actor: true },
  'space.officePet:on': { key: 'audit.space.officePet.on', actor: true },
  'space.officePet:off': { key: 'audit.space.officePet.off', actor: true },
  'space.feierabendHint:on': { key: 'audit.space.feierabendHint.on', actor: true },
  'space.feierabendHint:off': { key: 'audit.space.feierabendHint.off', actor: true },
  'space.feierabendAway:on': { key: 'audit.space.feierabendAway.on', actor: true },
  'space.feierabendAway:off': { key: 'audit.space.feierabendAway.off', actor: true },
  'feierabend.from': { key: 'audit.feierabend.from', actor: true },
  'ambience.update': { key: 'audit.ambience.update', actor: true },
  'weather.ok': { key: 'audit.weather.ok' },
  'weather.failed': { key: 'audit.weather.failed' },
  'desk.assign': { key: 'audit.desk.assign', actor: true, target: true },
  'desk.unassign': { key: 'audit.desk.unassign', actor: true },
  'desk.claim': { key: 'audit.desk.claim', actor: true },
  'desk.release': { key: 'audit.desk.release', actor: true },
  'layout.deskMoved': { key: 'audit.layout.deskMoved', target: true },
  'layout.deskGone': { key: 'audit.layout.deskGone', target: true },
  'rooms.update': { key: 'audit.rooms.update', actor: true },
  'booking.create': { key: 'audit.booking.create', actor: true },
  'booking.cancel': { key: 'audit.booking.cancel', actor: true },
  'aya.switch:on': { key: 'audit.aya.switch.on', actor: true },
  'aya.switch:off': { key: 'audit.aya.switch.off', actor: true },
  'aya.connection.add': { key: 'audit.aya.connection.add', actor: true },
  'aya.connection.update': { key: 'audit.aya.connection.update', actor: true },
  'aya.connection.remove': { key: 'audit.aya.connection.remove', actor: true },
  'avatars.import': { key: 'audit.avatars.import', actor: true },
  'avatars.clear': { key: 'audit.avatars.clear', actor: true },
  'directory.sync': { key: 'audit.directory.sync' },
  'directory.leftOut.clear': { key: 'audit.directory.leftOut.clear', actor: true },
  'audit.lost': { key: 'audit.audit.lost' },
};
/** Actions whose target says which of two sentences it is: the new role, or on and off. */
const BY_TARGET = new Set(['member.setRole', 'space.deskClaim', 'space.teamsPresence', 'space.teamsCalendar', 'space.teamsMeetings', 'space.meetingDisplay', 'space.teamsNotifications', 'space.scheduledMeetings', 'space.callGuess', 'space.meetingWalk', 'aya.switch', 'space.ambience', 'space.officePet', 'space.feierabendHint', 'space.feierabendAway']);

/** Every action that has a sentence, as the office names it (`member.setRole`, not its two sentences). */
export const AUDIT_ACTIONS: readonly string[] = [...new Set(Object.keys(AUDIT).map(a => a.split(':')[0]))];

/**
 * What to say for an entry: a sentence of the catalogue with the names it takes (null where the
 * office no longer knows the person: the page then says "someone"), or the bare code of an action
 * the page has no sentence for.
 */
export type AuditLine =
  | { key: MessageKey; actor?: string | null; target?: string | null; count?: number }
  | { code: string; actor: string | null };

export function auditLine(e: AuditEntry): AuditLine {
  const which = BY_TARGET.has(e.action) ? `${e.action}:${e.target.split(':').pop() ?? ''}` : e.action;
  const known = Object.prototype.hasOwnProperty.call(AUDIT, which) ? AUDIT[which] : undefined;
  if (!known) return { code: e.action, actor: e.actor?.name ?? null };
  // The marker for lines that were lost says how many, where the office wrote that down (`detail.lines`).
  const lines = e.action === 'audit.lost' ? e.detail?.lines : undefined;
  if (typeof lines === 'number' && Number.isInteger(lines) && lines > 0) return { key: 'audit.audit.lost.count', count: lines };
  return { key: known.key, ...(known.actor ? { actor: e.actor?.name ?? null } : {}), ...(known.target ? { target: e.targetName } : {}) };
}

/** The filters of the log: what an entry is about. */
export const AUDIT_KINDS = ['signin', 'people', 'places', 'teams'] as const;
export type AuditKind = typeof AUDIT_KINDS[number];

/** Which filter an entry falls under; null for what only "all" shows (an export, the marker for lost lines, an action without a sentence). */
export function auditKind(action: string): AuditKind | null {
  const head = action.split('.')[0];
  if (head === 'signin' || head === 'signout') return 'signin';
  // "Feierabend": when people leave for the day is about the people.
  if (head === 'member' || head === 'guest' || head === 'invite' || head === 'avatars' || head === 'directory' || head === 'feierabend' || action.startsWith('space.feierabend')) return 'people';
  // The floor plan redrawn, and the look of the office (its light, the weather, its pet), are about the place too.
  if (head === 'desk' || head === 'layout' || head === 'rooms' || head === 'booking' || head === 'ambience' || head === 'weather' || action === 'space.deskClaim' || action === 'space.ambience' || action === 'space.officePet') return 'places';
  if (head === 'teams' || head === 'meeting' || head === 'space') return 'teams';
  return null;
}

/** The entries of one day of the log. `day` is local midnight; `which` says how the head names it. */
export interface AuditDay { day: number; which: 'today' | 'yesterday' | 'date'; entries: AuditEntry[] }

/** The log by day, in the order it came (newest first): one group per local day. */
export function auditDays(entries: readonly AuditEntry[], now: number): AuditDay[] {
  const midnight = (at: number) => { const d = new Date(at); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const today = midnight(now);
  const y = new Date(today); y.setDate(y.getDate() - 1);
  const yesterday = y.getTime();
  const days: AuditDay[] = [];
  for (const e of entries) {
    const day = midnight(e.at);
    const last = days[days.length - 1];
    if (last && last.day === day) last.entries.push(e);
    else days.push({ day, which: day === today ? 'today' : day === yesterday ? 'yesterday' : 'date', entries: [e] });
  }
  return days;
}

// ---- members ------------------------------------------------------------------------------------

/** A member as `GET /api/admin/members` hands them out. */
export interface AdminMember {
  /** `msName`: the name Microsoft gives; `chosenName`: whether `name` is one the member chose themselves. */
  id: string; name: string; msName?: string; chosenName?: boolean; email: string; role: 'owner' | 'member'; provider: string;
  connection: 'online' | 'offline' | 'never'; status: string; lastSeenAt: number | null;
  blocked: boolean; blockId: number | null; deskId: number | null; teamsConnected: boolean; ownerByConfig: boolean;
  /** `joined`: signed in at least once. `directory`: listed by the directory of the organisation, or no longer ('gone'). Missing from an office a version behind. */
  joined?: boolean; directory?: 'listed' | 'gone' | null;
}

/**
 * The members a search finds, by name (shown or from Microsoft) or address, in the order of the list: whoever asks first,
 * then owners, then by name. Blocked accounts stay on the list, marked, so that they can be found.
 */
export function membersFor(members: readonly AdminMember[], query: string, selfId: string, compare: (a: string, b: string) => number): AdminMember[] {
  const q = query.trim().toLocaleLowerCase();
  const rank = (m: AdminMember) => (m.id === selfId ? 0 : m.role === 'owner' ? 1 : 2);
  return members.filter(m => !q || m.name.toLocaleLowerCase().includes(q) || !!m.msName?.toLocaleLowerCase().includes(q) || m.email.toLocaleLowerCase().includes(q))
    .sort((a, b) => rank(a) - rank(b) || compare(a.name, b.name) || (a.id < b.id ? -1 : 1));
}

// ---- desks --------------------------------------------------------------------------------------

export interface DeskArea { id: number; kind?: string; name?: string; parent?: number; x: number; y: number }
/** A desk and how to call it: the area of the team it stands in and its number there, or the number of the private office. */
export interface DeskName { id: number; team: string | null; n: number }

/**
 * Every desk of the floor plan with a name a person can tell it by. Desks carry no names of their
 * own, so they are counted within the area they stand in, row by row from the top left. Desks of
 * one area come together, teams first in the order of their names, private offices last.
 */
export function deskNames(areas: readonly DeskArea[], compare: (a: string, b: string) => number): DeskName[] {
  const teamOf = (d: DeskArea) => (d.parent == null ? null : areas.find(a => a.id === d.parent)?.name ?? null);
  const desks = areas.filter(a => a.kind === 'desk').map(d => ({ d, team: teamOf(d) }));
  desks.sort((a, b) => (a.team === null ? 1 : 0) - (b.team === null ? 1 : 0) || (a.team !== null && b.team !== null ? compare(a.team, b.team) : 0) || a.d.y - b.d.y || a.d.x - b.d.x || a.d.id - b.d.id);
  const counts = new Map<string | null, number>();
  return desks.map(({ d, team }) => { const n = (counts.get(team) ?? 0) + 1; counts.set(team, n); return { id: d.id, team, n }; });
}

/** The typed word that confirms deleting one's own account: the word of the page, whatever the case and the space around it. */
export const confirmed = (typed: string, word: string): boolean => typed.trim().toLocaleLowerCase() === word.toLocaleLowerCase();
