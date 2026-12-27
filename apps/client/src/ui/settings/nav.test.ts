import { describe, expect, it } from 'vitest';
import { permissionsOf } from '@vo/shared';
import { isKey } from '../../i18n/index.ts';
import { OFFICE, PERSONAL, SECTION_LABEL, allowed, landing, sectionsFor, tabOf, type NavInput } from './nav.ts';

const who = (role: 'guest' | 'member' | 'owner', rest: Partial<NavInput> = {}): NavInput => ({ permissions: permissionsOf(role), teams: 'personal', notify: true, inTeams: false, ...rest });
const flat = (i: NavInput) => sectionsFor(i).flatMap(g => g.sections);

describe('the sections of the full view', () => {
  it('give a guest what is their own, and nothing of the office', () => {
    expect(sectionsFor(who('guest'))).toEqual([{ group: 'personal', sections: ['me', 'language', 'display', 'teams', 'notifications', 'help', 'account'] }]);
  });
  it('give a member the outfit and the way to invite a guest', () => {
    expect(sectionsFor(who('member'))).toEqual([
      { group: 'personal', sections: ['me', 'look', 'language', 'display', 'teams', 'notifications', 'help', 'account'] },
      { group: 'office', sections: ['invites'] },
    ]);
  });
  it('give an owner every section, in the order of the navigation', () => {
    expect(flat(who('owner'))).toEqual([...PERSONAL, ...OFFICE]);
  });
  it('leave out what has nothing to show: Teams where the office has none, the switch nobody has, the theme inside Teams', () => {
    const bare = flat(who('owner', { teams: 'none', notify: false, inTeams: true }));
    expect(bare).not.toContain('teams');
    expect(bare).not.toContain('notifications');
    expect(bare).not.toContain('display');
    expect(bare).toContain('switches');
  });
  it('lead whoever lost a section to the first one', () => {
    expect(landing('members', who('member'))).toBe('me');
    expect(landing('members', who('owner'))).toBe('members');
    expect(allowed('invites', who('guest'))).toBe(false);
  });
  it('have a name for every section', () => {
    for (const s of [...PERSONAL, ...OFFICE]) expect(isKey(SECTION_LABEL[s]), s).toBe(true);
  });
});

describe('the old dialogs', () => {
  it('keep the name of the tab for the test ids: every section that was a tab of the owners\' dialog, and the blocked accounts as a filter of the members', () => {
    expect((['members', 'guests', 'desks', 'rooms', 'switches', 'log'] as const).map(section => tabOf(section))).toEqual(['members', 'guests', 'desks', 'rooms', 'office', 'log']);
    expect(tabOf('members', true)).toBe('blocked');
    expect(tabOf('invites')).toBeNull();
    expect(tabOf('me')).toBeNull();
  });
});
