/**
 * Which sections the full view "Einstellungen" has for whom, and where the parts of the old
 * dialogs went. Nothing here touches the page or the office, so it runs in a test.
 */
import type { MessageKey } from '../../i18n/index.ts';
import type { FullSection } from '../../store.ts';

/** The names the parts of the owners' dialog had: the content of a section still says them (`data-tab`), and so do its links (`manage-tab-…`). */
export type ManageTab = 'members' | 'blocked' | 'guests' | 'desks' | 'rooms' | 'office' | 'log';
export type NavGroup = 'personal' | 'office';

export interface NavInput {
  /** What the office lets this person do (`permissions` of the store). */
  permissions: readonly string[];
  /** What the settings say about Teams (`Shown.settings`): where it says nothing, there is no section. */
  teams: 'personal' | 'organisation' | 'none';
  /** Whether one's own switch for Teams notifications exists (`Shown.notifySwitch`). */
  notify: boolean;
  /** Inside Teams the theme follows Teams, so there is nothing to choose. */
  inTeams: boolean;
}

/** Everything in the order of the navigation: first what is one's own, then what belongs to the office. */
export const PERSONAL: readonly FullSection[] = ['me', 'look', 'language', 'display', 'teams', 'notifications', 'help', 'account'];
export const OFFICE: readonly FullSection[] = ['members', 'guests', 'invites', 'desks', 'rooms', 'switches', 'feierabend', 'aya', 'avatars', 'busy', 'log'];

/** Whether a section is there for this person at all. */
export function allowed(section: FullSection, i: NavInput): boolean {
  const may = (p: string) => i.permissions.includes(p);
  switch (section) {
    case 'look': return may('outfit');
    case 'display': return !i.inTeams;
    case 'teams': return i.teams !== 'none';
    case 'notifications': return i.notify;
    // Whoever may invite a guest gets the short way to a link; everything else about the office is for owners.
    case 'invites': return may('admin.guests');
    case 'members': case 'guests': case 'desks': case 'rooms': case 'switches': case 'feierabend': case 'aya': case 'avatars': case 'busy': case 'log': return may('admin.members');
    default: return true;
  }
}

export function sectionsFor(i: NavInput): { group: NavGroup; sections: FullSection[] }[] {
  return [
    { group: 'personal' as const, sections: PERSONAL.filter(s => allowed(s, i)) },
    { group: 'office' as const, sections: OFFICE.filter(s => allowed(s, i)) },
  ].filter(g => g.sections.length > 0);
}

/** The section to show for one that was asked for: itself, or the first one when it is not there for this person (any more). */
export const landing = (section: FullSection, i: NavInput): FullSection => (allowed(section, i) ? section : 'me');

/** The name of a section, in the navigation and over its content. */
export const SECTION_LABEL: Record<FullSection, MessageKey> = {
  me: 'full.me', look: 'outfit.title', language: 'settings.language', display: 'full.display', teams: 'settings.teams',
  notifications: 'settings.notifications', help: 'settings.help', account: 'settings.account',
  members: 'manage.tab.members', guests: 'manage.tab.guests', invites: 'invite.title', desks: 'manage.tab.desks',
  rooms: 'manage.tab.rooms', switches: 'manage.tab.office', feierabend: 'settings.feierabend', aya: 'manage.tab.aya', avatars: 'manage.tab.avatars', busy: 'busy.settings.title', log: 'manage.tab.log',
};

// ---- where the old dialogs went --------------------------------------------------------------------

/**
 * The name of the old tab a section stands for: the test ids of the links (`manage-tab-${tab}`) and
 * `data-tab` of the content keep it. Null for a section that never was a tab.
 */
export function tabOf(section: FullSection, blocked = false): ManageTab | null {
  switch (section) {
    case 'members': return blocked ? 'blocked' : 'members';
    case 'switches': return 'office';
    case 'guests': case 'desks': case 'rooms': case 'log': return section;
    default: return null;
  }
}

