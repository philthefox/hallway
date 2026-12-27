import { readFileSync } from 'node:fs';
import { OFFICE_SWITCHES } from '@vo/shared';
import { describe, expect, it } from 'vitest';
import { CATALOGUES, translate } from '../i18n/index.ts';
import { AUDIT_ACTIONS, AUDIT_KINDS, auditDays, auditKind, auditLine, confirmed, deskNames, membersFor, type AdminMember, type AuditEntry } from './manage.ts';

const server = (file: string) => readFileSync(new URL(`../../../server/src/${file}`, import.meta.url), 'utf8');
const compare = (a: string, b: string) => a.localeCompare(b, 'de', { sensitivity: 'base' });
const entry = (action: string, more: Partial<AuditEntry> = {}): AuditEntry => ({ id: 1, at: 0, action, actor: { memberId: 'a', name: 'Ada' }, target: '', targetName: null, ...more });

describe('the activity log', () => {
  it('has a sentence for every action the office writes down about a person', () => {
    const written = new Set<string>();
    for (const m of server('app.ts').matchAll(/\baudit\('([a-zA-Z.]+)'/g)) written.add(m[1]);
    // The runtime writes a change and its line in one step: `noted(actor, action, ...)`, a line inside
    // the write of a block (`db.audit`), or a note handed to the write (`[actor, action]`).
    for (const m of server('runtime.ts').matchAll(/(?:this\.noted\(|this\.db\.audit\(|\[)[a-zA-Z.]+, '([a-zA-Z.]+)'/g)) written.add(m[1]);
    // Written through a variable: the two ways a guest is sent away, giving a desk back, deleting one's own account.
    for (const action of ['guest.deny', 'guest.remove', 'desk.unassign', 'desk.claim', 'member.leave']) { expect(server('runtime.ts')).toContain(`'${action}'`); written.add(action); }
    // Written with the name of the switch put in: every switch of the office, on and off.
    expect(server('runtime.ts')).toContain('this.noted(actorId, `space.${name}`');
    for (const name of OFFICE_SWITCHES) written.add(`space.${name}`);
    // No longer written to the table (they only say who was here; the server's log has them), but
    // a database from before still holds such entries until they run out, and they keep their sentence.
    for (const action of ['signin', 'signin.refused', 'signout', 'meeting.create', 'export']) {
      expect(server('app.ts')).toContain(`logAudit('${action}'`);
      expect(written.has(action), action).toBe(false);
      written.add(action);
    }
    // Written without the name of the function before it: connecting Teams (table or log, by who asked), and the marker for lost lines.
    for (const action of ['teams.connect', 'audit.lost']) { expect(server('app.ts')).toMatch(new RegExp(`(?:audit\\)|auditNow)\\((?:'', )?'${action}'`)); written.add(action); }
    // Written when the floor plan is redrawn and a desk is gone (layout-migration.ts).
    for (const m of server('layout-migration.ts').matchAll(/db\.audit\('', '([a-zA-Z.]+)'/g)) written.add(m[1]);
    expect(written.has('layout.deskGone')).toBe(true);
    // Written by the routes of Aya through their helper: `ayaWrite(reply, actor, action, ...)`.
    for (const m of server('app.ts').matchAll(/ayaWrite\(reply, [\w.]+, '([a-zA-Z.]+)'/g)) written.add(m[1]);
    expect(written.has('aya.switch')).toBe(true);
    expect(written.size).toBeGreaterThan(15);
    expect([...written].filter(a => !AUDIT_ACTIONS.includes(a))).toEqual([]);
    // And nothing here that the office never writes.
    expect(AUDIT_ACTIONS.filter(a => !written.has(a))).toEqual([]);
  });

  it('says each action in both languages, with the names it takes and no others', () => {
    for (const action of AUDIT_ACTIONS) {
      const targets = action === 'member.setRole' ? ['m1:owner', 'm1:member'] : action.startsWith('space.') || action === 'aya.switch' ? ['on', 'off'] : ['x'];
      for (const target of targets) {
        const line = auditLine(entry(action, { target, targetName: 'Bo' }));
        if (!('key' in line)) throw new Error(`no sentence for ${action}`);
        for (const lang of ['en', 'de'] as const) {
          const text = CATALOGUES[lang][line.key];
          expect(typeof text, line.key).toBe('string');
          expect((text as string).includes('{actor}'), `${lang} ${line.key} actor`).toBe('actor' in line);
          expect((text as string).includes('{target}'), `${lang} ${line.key} target`).toBe('target' in line);
        }
      }
    }
  });

  it('tells the two sentences of an action apart by its target', () => {
    expect(auditLine(entry('member.setRole', { target: 'm1:owner', targetName: 'Bo' }))).toEqual({ key: 'audit.member.setRole.owner', actor: 'Ada', target: 'Bo' });
    expect(auditLine(entry('member.setRole', { target: 'm1:member', targetName: 'Bo' }))).toEqual({ key: 'audit.member.setRole.member', actor: 'Ada', target: 'Bo' });
    expect(auditLine(entry('space.deskClaim', { target: 'off' }))).toEqual({ key: 'audit.space.deskClaim.off', actor: 'Ada' });
    expect(auditLine(entry('space.deskClaim', { target: 'on' }))).toEqual({ key: 'audit.space.deskClaim.on', actor: 'Ada' });
    // A role or a state this page does not know: by its code.
    expect(auditLine(entry('member.setRole', { target: 'm1:janitor' }))).toEqual({ code: 'member.setRole', actor: 'Ada' });
  });

  it('keeps a name the office no longer knows as null, for the page to say "someone"', () => {
    expect(auditLine(entry('member.kick', { actor: { memberId: 'gone', name: null }, target: 'm9', targetName: null }))).toEqual({ key: 'audit.member.kick', actor: null, target: null });
    expect(auditLine(entry('signin.refused', { actor: null }))).toEqual({ key: 'audit.signin.refused' });
  });

  it('says how many lines were lost, where the office counted them', () => {
    expect(auditLine(entry('audit.lost', { actor: null, detail: { lines: 30 } }))).toEqual({ key: 'audit.audit.lost.count', count: 30 });
    expect(auditLine(entry('audit.lost', { actor: null, detail: { lines: 1 } }))).toEqual({ key: 'audit.audit.lost.count', count: 1 });
    // An entry without a usable number keeps the sentence without one.
    for (const detail of [undefined, {}, { lines: 0 }, { lines: '30' }, { lines: 2.5 }]) expect(auditLine(entry('audit.lost', { actor: null, detail }))).toEqual({ key: 'audit.audit.lost' });
    expect(translate('de', 'audit.audit.lost.count', { count: 1 })).toBe('Hier fehlt 1 Eintrag: Die Datenbank ließ sich eine Zeit lang nicht beschreiben');
    expect(translate('de', 'audit.audit.lost.count', { count: 30 })).toBe('Hier fehlen 30 Einträge: Die Datenbank ließ sich eine Zeit lang nicht beschreiben');
    expect(translate('en', 'audit.audit.lost.count', { count: 30 })).toBe('30 entries are missing here: the database could not be written for a while');
  });

  it('shows an action it has no sentence for by its code', () => {
    expect(auditLine(entry('teams.meeting.kept', { actor: null }))).toEqual({ code: 'teams.meeting.kept', actor: null });
    expect(auditLine(entry('something.new'))).toEqual({ code: 'something.new', actor: 'Ada' });
    expect(auditLine(entry('constructor'))).toEqual({ code: 'constructor', actor: 'Ada' });
  });
});

describe('the list of members for owners', () => {
  const member = (name: string, more: Partial<AdminMember> = {}): AdminMember => ({
    id: name.toLowerCase(), name, email: `${name.toLowerCase()}@example.test`, role: 'member', provider: 'dev', connection: 'offline', status: 'offline',
    lastSeenAt: null, blocked: false, blockId: null, deskId: null, teamsConnected: false, ownerByConfig: false, ...more,
  });
  const all = [member('Zoe'), member('anna'), member('Otto', { role: 'owner' }), member('Me'), member('Ödön', { blocked: true, blockId: 3 })];

  it('puts whoever asks first, then owners, then everyone by name', () => {
    expect(membersFor(all, '', 'me', compare).map(m => m.name)).toEqual(['Me', 'Otto', 'anna', 'Ödön', 'Zoe']);
    expect(all[0].name).toBe('Zoe');
  });

  it('searches names and addresses, whatever the case, and keeps blocked accounts', () => {
    expect(membersFor(all, ' ZO ', 'me', compare).map(m => m.name)).toEqual(['Zoe']);
    expect(membersFor(all, 'ödön@', 'me', compare).map(m => m.name)).toEqual(['Ödön']);
    expect(membersFor(all, 'example.test', 'me', compare)).toHaveLength(5);
    expect(membersFor(all, 'nobody', 'me', compare)).toEqual([]);
    // By the name from Microsoft of someone who chose another one.
    expect(membersFor([...all, member('Benny', { msName: 'Benjamin Okafor', chosenName: true })], 'okafor', 'me', compare).map(m => m.name)).toEqual(['Benny']);
  });
});

describe('desks', () => {
  const areas = [
    { id: 1, kind: 'zone', name: 'Lapis', x: 0, y: 0 }, { id: 2, kind: 'zone', name: 'Garnet', x: 50, y: 0 },
    { id: 10, kind: 'desk', parent: 1, x: 5, y: 2 }, { id: 11, kind: 'desk', parent: 1, x: 2, y: 2 }, { id: 12, kind: 'desk', parent: 1, x: 2, y: 6 },
    { id: 20, kind: 'desk', parent: 2, x: 52, y: 2 }, { id: 30, kind: 'desk', x: 90, y: 9 }, { id: 31, kind: 'desk', x: 90, y: 2 },
    { id: 40, kind: 'room', name: 'Willow', x: 0, y: 30 },
  ];

  it('names every desk by its team and its number there, counted row by row, private offices last', () => {
    expect(deskNames(areas, compare)).toEqual([
      { id: 20, team: 'Garnet', n: 1 },
      { id: 11, team: 'Lapis', n: 1 }, { id: 10, team: 'Lapis', n: 2 }, { id: 12, team: 'Lapis', n: 3 },
      { id: 31, team: null, n: 1 }, { id: 30, team: null, n: 2 },
    ]);
  });

  it('names every desk of the real floor plan, each differently', () => {
    const layout = JSON.parse(readFileSync(new URL('../../../../maps/fixtures/test-office.layout.json', import.meta.url), 'utf8'));
    const names = deskNames(layout.areas, compare);
    expect(names.length).toBe(layout.areas.filter((a: { kind: string }) => a.kind === 'desk').length);
    expect(names.length).toBeGreaterThan(10);
    expect(new Set(names.map(d => `${d.team}#${d.n}`)).size).toBe(names.length);
  });
});

describe('deleting one\'s own account', () => {
  it('takes the word of the page, whatever the case and the space around it, and nothing else', () => {
    expect(confirmed('löschen', 'löschen')).toBe(true);
    expect(confirmed('  LÖSCHEN ', 'löschen')).toBe(true);
    expect(confirmed('Delete', 'delete')).toBe(true);
    expect(confirmed('', 'delete')).toBe(false);
    expect(confirmed('delet', 'delete')).toBe(false);
    expect(confirmed('delete it', 'delete')).toBe(false);
    for (const lang of ['en', 'de'] as const) {
      const word = CATALOGUES[lang]['account.delete.word'] as string;
      expect(word).toBe(word.trim().toLocaleLowerCase());
      expect(confirmed(word, word)).toBe(true);
    }
  });
});

describe('the activity log by day and by what it is about', () => {
  const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();
  it('groups entries by local day, newest first, and names today and yesterday', () => {
    const now = at(2026, 12, 23, 15);
    const list = [entry('signin', { id: 4, at: at(2026, 12, 23, 9) }), entry('signout', { id: 3, at: at(2026, 12, 23, 0) }), entry('signin', { id: 2, at: at(2026, 12, 22, 23) }), entry('signin', { id: 1, at: at(2026, 12, 20) })];
    const days = auditDays(list, now);
    expect(days.map(d => [d.which, d.entries.map(e => e.id)])).toEqual([['today', [4, 3]], ['yesterday', [2]], ['date', [1]]]);
    expect(days[2].day).toBe(at(2026, 12, 20, 0));
    expect(auditDays([], now)).toEqual([]);
  });
  it('names yesterday across the turn of a month', () => {
    expect(auditDays([entry('signin', { at: at(2026, 11, 30, 22) })], at(2026, 12, 1, 1))[0].which).toBe('yesterday');
  });
  it('puts every action with a sentence under a filter, or under none on purpose', () => {
    const none = AUDIT_ACTIONS.filter(a => auditKind(a) === null);
    // Aya is neither people, places nor Teams: its changes are under "all".
    expect(none.sort()).toEqual(['audit.lost', 'aya.connection.add', 'aya.connection.remove', 'aya.connection.update', 'aya.switch', 'export']);
    for (const a of AUDIT_ACTIONS) { const k = auditKind(a); if (k) expect(AUDIT_KINDS).toContain(k); }
    expect(auditKind('signin.refused')).toBe('signin');
    expect(auditKind('member.block')).toBe('people');
    expect(auditKind('guest.admit')).toBe('people');
    expect(auditKind('space.deskClaim')).toBe('places');
    expect(auditKind('booking.cancel')).toBe('places');
    expect(auditKind('space.teamsCalendar')).toBe('teams');
    expect(auditKind('meeting.create')).toBe('teams');
    expect(auditKind('something.new')).toBeNull();
  });
});
