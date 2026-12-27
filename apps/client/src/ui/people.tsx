import { areaAt, type AyaStatus, type MemberRecord } from '@vo/shared';
import { fictional } from '../model/demo.ts';
import { formatTime, isKey, say, t } from '../i18n/index.ts';
import type { Team } from '../model/people.ts';
import { office } from '../net/office.ts';
import { inMeetingOf, meetingPlace, scheduledOf, teamsCallOf, type MeetingPlace } from '../net/talk.ts';
import { teamsNoteOf } from '../net/words.ts';

/** Words about a person that several places show: the list, the card, the conversation and the list of rooms. */

export const statusLabel = (status: string): string => { const key = `status.${status}`; return isKey(key) ? say(key) : status; };
export const roleLabel = (role: string): string => { const key = `role.${role}`; return isKey(key) ? say(key) : role; };
/** What Teams reports about someone, in the language of the page. The office sends it as a code (words.ts). */
export const teamsNote = (m: { teamsNote?: string; teams?: string }): string => {
  // The office can switch this off for everyone: then nothing Teams says about a person is shown.
  if (!office.switches.teamsPresence) return '';
  const note = teamsNoteOf(m);
  return 'key' in note ? say(note.key) : note.raw;
};

export function teamLabel(team: Team): string {
  return team.kind === 'team' ? team.name : team.kind === 'private' ? t('people.team.private') : team.kind === 'noDesk' ? t('people.team.noDesk') : t('people.team.guests');
}

/** The named place someone stands in: a room, a zone, or the garden around the building. Empty for someone who is not in. */
export function whereIs(m: MemberRecord): string {
  if (!office.floor || !m.online) return '';
  let a = areaAt(office.floor, m.x, m.y);
  while (a && !a.name && a.parent != null) a = office.floor.areas.find(x => x.id === a!.parent) ?? null;
  return a?.name ? fictional(a.name, say) : a ? '' : t('people.where.garden');
}

/** The line next to someone Microsoft reports inside a meeting of the office. */
export function meetingText(place: MeetingPlace): string {
  if (place.kind === 'room') return place.name ? t('meeting.inRoom', { room: place.name }) : t('meeting.inRoomUnnamed');
  if (!place.first) return t('meeting.inOne');
  return place.more === 0 ? t('meeting.with', { name: place.first }) : t('meeting.withMore', { name: place.first, count: place.more });
}

/**
 * Where each member is in a meeting, in words, asked once for a whole list. Empty for someone who
 * is in none, and always empty where the office is not told who is inside which meeting: then only
 * what Teams says about them is shown.
 */
export function meetingLines(meetingEvents: boolean): (m: MemberRecord | undefined) => string {
  const marks = meetingEvents && office.switches.meetingDisplay, shown = office.shown();
  const inside = marks ? office.mirror.members().filter(o => o.online && !o.waiting && inMeetingOf(o)).map(o => ({ id: o.id, name: o.name, inMeeting: inMeetingOf(o) })) : [];
  const roomName = (areaId: number) => office.layout?.areas.find(a => a.id === areaId)?.name ?? null;
  return m => {
    if (!m || !m.online) return '';
    const ref = marks ? inMeetingOf(m) : null;
    if (ref && scheduledOf(m)) {
      // A meeting of someone's calendar: its subject only where the office tells it to this person (invited, not private).
      if (!shown.scheduledMarks) return '';
      const subject = office.scheduledMeeting(ref)?.subject;
      return subject ? t('meeting.scheduled', { subject }) : t('meeting.inOne');
    }
    const place = ref ? meetingPlace({ id: m.id, inMeeting: ref }, inside, roomName, true) : null;
    if (place) return meetingText(place);
    return callLine(m);
  };
}

/** "On a Teams call since 10:14", and who started one at the same moment: a fact about the time, not about who with whom. */
export function callLine(m: MemberRecord): string {
  const call = office.shown().callMarks ? teamsCallOf(m) : null;
  if (!call) return '';
  const time = formatTime(call.since), partner = call.with ? office.mirror.member(call.with) : undefined;
  return partner ? t('call.pair', { time, name: partner.name }) : t('call.since', { time });
}

/** The short line about someone when nothing else is known: what Teams says, "be right back" or focusing, their own text, where they stand, their status. */
export function aboutLine(m: MemberRecord): string {
  return teamsNote(m) || (m.online && (m.status === 'brb' || m.status === 'focus') ? statusLabel(m.status) : '') || fictional(m.statusText, say) || (m.online ? whereIs(m) || statusLabel(m.status) : m.joined === false ? say('people.notJoined') : statusLabel(m.off === 'feierabend' ? 'feierabend' : 'offline'));
}

// ---- where someone works today, from Aya ------------------------------------------------------------

/** "Today: Berlin", "Today: not in (OOO)": what Aya says about someone's day, as one line. */
export const ayaToday = (a: AyaStatus): string => say(a.kind === 'away' ? 'aya.today.away' : 'aya.today', { location: a.location });
/** The icon for it: a building, a house, a moon. */
export const AYA_ICON = { office: 'building', home: 'home', away: 'moon' } as const satisfies Record<AyaStatus['kind'], string>;
