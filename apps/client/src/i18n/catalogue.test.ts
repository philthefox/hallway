import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CATALOGUE, CATEGORIES } from '@vo/shared';
import { BEARD_NAMES, BOTTOM_NAMES, GLASSES_NAMES, HAIR_NAMES, HAT_NAMES, TOP_NAMES } from '../render/art.ts';
import {
  CATALOGUES, LANGS, formatDateTime, formatList, formatNumber, formatTime, langOf, language, onLanguage, paramsOf, pickLanguage, pluralForms, setLanguage, t, translate,
  type MessageKey,
} from './index.ts';
import { CATEGORIES_DE, FURNITURE_DE, PARTS_DE } from './names.ts';

const keys = (l: 'de' | 'en') => Object.keys(CATALOGUES[l]).sort();

describe('the two catalogues', () => {
  it('carry the same keys', () => {
    expect(keys('de').filter(k => !(k in CATALOGUES.en)), 'keys only in German').toEqual([]);
    expect(keys('en').filter(k => !(k in CATALOGUES.de)), 'keys missing in German').toEqual([]);
  });

  it('name the same parameters for every sentence', () => {
    const differing = keys('en').filter(k => k in CATALOGUES.de)
      .filter(k => paramsOf(CATALOGUES.en[k as MessageKey]).join() !== paramsOf(CATALOGUES.de[k as MessageKey]).join())
      .map(k => `${k}: en {${paramsOf(CATALOGUES.en[k as MessageKey])}} de {${paramsOf(CATALOGUES.de[k as MessageKey])}}`);
    expect(differing).toEqual([]);
  });

  it('have every form the language tells apart for a sentence with a count, and no sentence is empty', () => {
    for (const l of LANGS) {
      for (const [key, m] of Object.entries(CATALOGUES[l])) {
        if (typeof m === 'string') { expect(m.trim(), `${l} ${key}`).not.toBe(''); continue; }
        for (const form of pluralForms(l)) expect(m[form as keyof typeof m], `${l} ${key}: form "${form}"`).toBeTruthy();
        // A sentence with forms is chosen by its count, so it has to say the count or be the same thing for one and many.
        expect(paramsOf(m), `${l} ${key}`).toContain('count');
      }
    }
  });

  it('keep a parameter in every form of a sentence, so no form drops a name', () => {
    for (const l of LANGS) {
      for (const [key, m] of Object.entries(CATALOGUES[l])) {
        if (typeof m === 'string') continue;
        const forms = Object.values(m).map(text => paramsOf(text).filter(p => p !== 'count').join());
        expect(new Set(forms).size, `${l} ${key}: the forms name different parameters`).toBe(1);
      }
    }
  });

  it('use the quotation marks of their language, in pairs', () => {
    const count = (text: string, mark: string) => text.split(mark).length - 1;
    for (const l of LANGS) {
      // German opens with „ and closes with “. English opens with “ and closes with ”.
      const [open, close, foreign] = l === 'de' ? ['„', '“', '”'] : ['“', '”', '„'];
      for (const [key, m] of Object.entries(CATALOGUES[l])) {
        for (const text of typeof m === 'string' ? [m] : Object.values(m)) {
          expect(text, `${l} ${key}: straight quotation marks`).not.toContain('"');
          expect(text, `${l} ${key}: quotation marks of the other language`).not.toContain(foreign);
          expect(count(text, open), `${l} ${key}: ${open} and ${close} do not pair up`).toBe(count(text, close));
        }
      }
    }
  });

  const sentences = (l: 'de' | 'en') => Object.entries(CATALOGUES[l]).flatMap(([key, m]) => (typeof m === 'string' ? [m] : Object.values(m)).map(text => [key, text] as const));

  it('put the name of a room in the quotation marks of the language wherever a sentence names one', () => {
    // The entry of a select is the name itself with a note, not a sentence.
    const bare = new Set(['book.room.real']);
    for (const l of LANGS) {
      const quoted = l === 'de' ? '„{room}“' : '“{room}”';
      for (const [key, text] of sentences(l)) if (text.includes('{room}') && !bare.has(key)) expect(text.split('{room}').length, `${l} ${key}: {room} without quotation marks`).toBe(text.split(quoted).length);
    }
  });

  it('keep what a button shows inside the name a screen reader says for it, so that speaking the visible words reaches the button', () => {
    // [what the button shows, its `aria-label`]: the name has to contain the visible words as they stand (WCAG 2.5.3; capitals do not count).
    const pairs: [MessageKey, MessageKey][] = [
      ['book.action', 'book.action.label'], ['room.details', 'room.details.label'], ['places.go', 'places.go.label'], ['places.walk', 'places.walk.label'],
      ['common.save', 'rooms.save.label'], ['rooms.clear', 'rooms.clear.label'], ['room.cancel', 'room.cancel.label'], ['cal.join', 'cal.join.label'],
      ['card.makeOwner', 'manage.member.makeOwner.label'], ['card.makeMember', 'manage.member.makeMember.label'], ['manage.member.block', 'manage.member.block.label'],
      ['manage.member.unblock', 'manage.member.unblock.label'], ['card.remove', 'manage.member.remove.label'], ['card.remove', 'manage.guests.remove.label'],
      ['manage.invites.revoke', 'manage.invites.revoke.label'], ['manage.desks.assign', 'manage.desks.assign.label'], ['manage.desks.unassign', 'manage.desks.unassign.label'],
      ['people.admit', 'people.admit.label'], ['people.decline', 'people.decline.label'],
    ];
    for (const l of LANGS) {
      for (const [shown, label] of pairs) {
        expect(translate(l, label, { room: 'Blau', name: 'Anna', subject: 'Planung', desk: 'Platz 1', until: 'morgen' }).toLowerCase(), `${l} ${label} does not contain "${translate(l, shown)}"`).toContain(translate(l, shown).toLowerCase());
      }
    }
  });

  it('keep to the German wording rules: the office speaks, short imperatives, no generic masculine, "Karte" is the map', () => {
    const broken: string[] = [];
    const rules: [RegExp, string][] = [
      [/\b[Ww]ir\b|\b[Uu]ns(er\w*)?\b/, 'the office is the speaker, not "wir"'],
      // The short imperative wherever German has one. (Warte, Verbinde, Melde, Lade, Öffne, Ändere, Starte, Wende need their -e; "Gleiche … ab" keeps it because "Gleich" reads as "soon".)
      [/\b([Kk]licke|[Ww]ähle|[Pp]rüfe|[Vv]ersuche|[Nn]utze|[Ll]ösche|[Kk]opiere|[Mm]arkiere|[Ee]rlaube|[Ss]chreibe|[Ss]chicke|stelle|[Gg]ehe|frage|sage|[Mm]ache|trage|[Tt]ippe|[Zz]iehe|[Ss]chiebe|[Ss]etze)\b/, 'imperative with -e'],
      [/\bBesitzer(s|n|in|innen)?\b/, '"Besitzer": the role is "Verwaltung"'],
      [/\b(Betreiber|Organisator|Administrator|Kollegen?|Teilnehmer|Benutzer|Nutzer|Empfänger)s?\b/, 'generic masculine'],
      [/\b(ihre|eine|einer) Karte\b|Karte eures/, '"Karte" for a person\'s card or a conversation: "Karte" is the map'],
      [/Bitte (um eine|jemanden|einen|stattdessen)/, '"Bitte" as an imperative reads as "please"'],
      [/(?<![-\wäöü])Adresse\b/, '"Adresse" without saying which: "E-Mail-Adresse"'],
    ];
    for (const [key, text] of sentences('de')) for (const [rule, why] of rules) if (rule.test(text)) broken.push(`${key}: ${why}: ${text}`);
    expect(broken).toEqual([]);
  });

  it('say the German sentences the review asked for', () => {
    expect(translate('de', 'role.owner')).toBe('Verwaltung');
    expect(translate('de', 'ended.denied')).toBe('Deine Bitte um Einlass wurde abgelehnt.');
    expect(translate('de', 'banner.reconnecting')).toBe('Verbindung unterbrochen. Das Büro verbindet dich neu …');
    expect(translate('de', 'tools.following')).toBe('Du folgst');
    expect(translate('de', 'rooms.clear')).toBe('Verknüpfung lösen');
    expect(translate('de', 'keys.leave')).toContain('Ein Profil oder einen Dialog');
    expect(translate('de', 'pick.text', { name: 'Anna' })).toBe('Klick auf der Karte auf den Platz für Anna.');
    expect(translate('de', 'toast.nobody')).toBe(translate('de', 'talk.notice.nobody'));
    expect(translate('de', 'toast.nobody')).toContain('keine Besprechung mehr, die du öffnen könntest');
    expect(translate('de', 'talk.notice.wait', { count: 5 })).toBe('Zu viele Anfragen für Besprechungen. Versuch es in 5 Sekunden noch einmal.');
    for (const key of ['cal.error.microsoft', 'cal.error.wait', 'cal.error.generic'] as const) expect(translate('de', key)).toContain('Das Büro versucht es in einer Minute noch einmal.');
    expect(translate('de', 'talk.status.booked')).toBe('Solange diese Besprechung läuft, trittst du in diesem Raum ihr bei.');
    // The corrections of the sixth review, word for word where it gave the words.
    const asked: [Parameters<typeof translate>[1], string][] = [
      ['book.error.organiser_only', 'Diese Besprechung kann nur absagen, wer sie gebucht hat: Das Büro hat keine Teams-Verbindung dieser Person.'],
      ['book.error.connect_required', 'Zum Buchen muss dein Microsoft Teams verbunden sein, und das ist es gerade nicht. Lade die Seite neu und versuch es noch einmal.'],
      ['book.error.reconnect_required', 'Dein Microsoft Teams muss neu verbunden werden, bevor du buchen kannst.'],
      ['book.error.connect_required.personal', 'Zum Buchen muss dein Microsoft Teams verbunden sein. Verbinde es in den Einstellungen.'],
      ['book.error.teams_unavailable', 'Räume lassen sich nur mit Microsoft Teams buchen, und das nutzt dieses Büro nicht.'],
      ['book.error.too_long', 'Eine Besprechung darf höchstens 24 Stunden dauern. Wähl ein früheres Ende.'],
      ['book.error.bad_request', 'Mit diesen Zeiten lässt sich nicht buchen. Prüf Tag, Beginn und Ende.'],
      ['book.error.switched_off', 'Das Buchen von Räumen ist in diesem Büro ausgeschaltet.'],
      ['desk.error.desk_taken', 'Dieser Platz ist schon vergeben.'],
      ['desk.error.desk_taken.owner', 'Dieser Platz ist schon vergeben. Gib ihn zuerst frei.'],
      ['desk.error.no_desk', 'Du hast keinen Platz, den du zurückgeben könntest.'],
      ['map.failed.text', 'Dieser Browser unterstützt WebGL nicht, das die Karte braucht. In der Liste „Räume und Personen“ geht alles auch ohne die Karte.'],
      ['room.outlook', 'In Outlook erstellt: dort absagen.'],
      ['cal.private', 'Privat'],
      ['banner.newVersion', 'Neue Version: Seite neu laden'],
    ];
    for (const [key, text] of asked) expect(translate('de', key as never), key).toBe(text);
    expect(translate('de', 'book.error.rate_limited')).toMatch(/^Das waren gerade zu viele Buchungen\./);
    expect(translate('de', 'desk.error.rate_limited')).toMatch(/^Das waren gerade zu viele Anfragen\./);
    expect(translate('de', 'book.error.end')).toMatch(/^Das Ende liegt vor dem Beginn\./);
    expect(translate('de', 'audit.teams.disconnect', { actor: 'Ada' })).toBe('Die Verbindung von Ada zu Microsoft Teams besteht nicht mehr');
    expect(translate('de', 'talk.booking.uninvited', { subject: 'Weekly' })).toBe('Dieser Raum ist gerade gebucht: „Weekly“. Du bist nicht eingeladen; du trittst der offenen Besprechung des Raums bei.');
    expect(translate('de', 'keys.focus')).toMatch(/^Die einzelnen Tasten wirken, solange der Fokus auf der Karte liegt: Klick dazu auf die Karte oder drück Esc\..*In einer Liste, einem Bereich oder einem Dialog wirken die Tasten dort, wo der Fokus liegt; die Pfeiltasten blättern dann in der Liste\.$/);
    expect(translate('de', 'rooms.intro')).toMatch(/^Ein Raum lässt sich buchen, sobald die E-Mail-Adresse seines Raumpostfachs eingetragen ist/);
    expect(translate('de', 'office.switch.teamsNotifications.text')).toMatch(/wenn jemand bei ihnen anklopft oder ihnen zuwinkt\.$/);
    // One word for a room and its mailbox: linked, never "connected to Outlook" (connecting is what a person does with Teams).
    for (const key of Object.keys(CATALOGUES.de)) if (/^(rooms\.|book\.error\.room_not_linked|book\.toRooms|audit\.rooms)/.test(key)) expect(JSON.stringify(CATALOGUES.de[key as never]), key).not.toMatch(/mit Outlook verbunden|Outlook verbinden/);
    expect(translate('de', 'rooms.linked')).toBe('Mit einem Raumpostfach verknüpft');
    expect(translate('de', 'rooms.clear')).toBe('Verknüpfung lösen');
    expect(translate('de', 'keys.trackpadTeams')).toContain('Die Zoom-Geste mit zwei Fingern erreicht das Büro in Teams nicht.');
  });

  it('address people informally in German, never with "Sie"', () => {
    for (const [key, m] of Object.entries(CATALOGUES.de)) {
      for (const text of typeof m === 'string' ? [m] : Object.values(m)) expect(text, `de ${key}`).not.toMatch(/\b(Sie|Ihnen|Ihre?[mnrs]?)\b/);
    }
  });
});

describe('every key the page asks for', () => {
  const here = fileURLToPath(new URL('..', import.meta.url));
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? files(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) && !/\.test\.ts$/.test(e.name) ? [`${dir}/${e.name}`] : []));
  const source = files(here).filter(f => !/\/i18n\/(en|de)(\.ts|\/[\w-]+\.ts)$/.test(f)).map(f => readFileSync(f, 'utf8')).join('\n');

  it('is in the catalogue, and every sentence of the catalogue is used somewhere', () => {
    // Keys are written out in full, or put together from a fixed start and a code: `gate.${code}.title`.
    const used = new Set<string>();
    for (const hit of source.matchAll(/['`]([a-z][\w-]*(?:\.[\w-]+)+)['`]/gi)) used.add(hit[1]);
    const patterns = [...source.matchAll(/`([a-z]+\.(?:[\w.-]*\$\{[^}]+\}[\w.-]*)+)`/g)].map(hit => new RegExp(`^${hit[1].replace(/[.]/g, '\\.').replace(/\$\{[^}]+\}/g, '[\\w-]+')}$`));
    const unused = keys('en').filter(k => !used.has(k) && !patterns.some(p => p.test(k)));
    expect(unused, 'sentences nothing on the page says').toEqual([]);
  });
});

describe('names that come as lists', () => {
  it('have a German name for every part of a figure', () => {
    const lists = { hair: HAIR_NAMES, topStyle: TOP_NAMES, bottomStyle: BOTTOM_NAMES, hat: HAT_NAMES, glasses: GLASSES_NAMES, beard: BEARD_NAMES };
    for (const [part, names] of Object.entries(lists)) {
      expect(PARTS_DE[part as keyof typeof PARTS_DE], part).toHaveLength(names.length);
      for (const name of PARTS_DE[part as keyof typeof PARTS_DE]) expect(name.trim(), part).not.toBe('');
    }
  });
  it('have a German name for every piece of furniture and every category', () => {
    expect(Object.keys(CATALOGUE).filter(id => !FURNITURE_DE[id]), 'furniture without a German name').toEqual([]);
    expect(Object.keys(FURNITURE_DE).filter(id => !CATALOGUE[id]), 'German names for furniture that does not exist').toEqual([]);
    expect(CATEGORIES.filter(c => !CATEGORIES_DE[c]), 'categories without a German name').toEqual([]);
  });
});

describe('choosing the language', () => {
  it('takes German for every German tag and English for everything else', () => {
    for (const tag of ['de', 'de-DE', 'de-AT', 'de-ch', 'DE']) expect(langOf(tag), tag).toBe('de');
    for (const tag of ['en', 'en-US', 'en-GB', 'fr-FR', 'nl', 'da-DK', 'del', '', null, undefined]) expect(langOf(tag), String(tag)).toBe('en');
  });
  it('puts the choice of the person before Teams, and Teams before the browser', () => {
    expect(pickLanguage({ chosen: 'en', teams: 'de-de', browser: 'de-DE' })).toBe('en');
    expect(pickLanguage({ chosen: 'de', teams: 'en-us', browser: 'en-US' })).toBe('de');
    expect(pickLanguage({ chosen: null, teams: 'de-de', browser: 'en-US' })).toBe('de');
    expect(pickLanguage({ chosen: null, teams: 'en-us', browser: 'de-DE' })).toBe('en');
    expect(pickLanguage({ teams: null, browser: 'de-AT' })).toBe('de');
    expect(pickLanguage({ teams: '', browser: 'fr-FR' })).toBe('en');
    // A choice that is no language of the office counts as none.
    expect(pickLanguage({ chosen: 'fr', browser: 'de' })).toBe('de');
    expect(pickLanguage({})).toBe('en');
  });
});

describe('saying a sentence', () => {
  it('fills in the parameters and picks the form by the count', () => {
    expect(translate('en', 'toast.wave', { name: 'Anna' })).toBe('Anna waves at you');
    expect(translate('de', 'toast.wave', { name: 'Anna' })).toBe('Anna winkt dir zu');
    expect(translate('en', 'talk.count', { count: 1 })).toBe('Only you are here');
    expect(translate('en', 'talk.count', { count: 3 })).toBe('3 people are here');
    expect(translate('de', 'talk.count', { count: 1 })).toBe('Nur du bist hier');
    expect(translate('de', 'talk.count', { count: 3 })).toBe('3 Personen sind hier');
    expect(translate('en', 'talk.notice.wait', { count: 1 })).toContain('in 1 second.');
    expect(translate('de', 'talk.notice.wait', { count: 30 })).toContain('in 30 Sekunden');
    // Nought takes the form for many in both languages.
    expect(translate('de', 'places.summary', { count: 0 })).toBe('0 Personen sind im Büro.');
  });
  it('says who someone is in a meeting with in the pattern of each language', () => {
    expect(translate('en', 'meeting.inRoom', { room: 'Willow' })).toBe('In the “Willow” meeting');
    expect(translate('de', 'meeting.inRoom', { room: 'Willow' })).toBe('In der Besprechung im Raum „Willow“');
    expect(translate('en', 'meeting.withMore', { name: 'Anna', count: 2 })).toBe('In a meeting with Anna and 2 others');
    expect(translate('de', 'meeting.withMore', { name: 'Anna', count: 2 })).toBe('In einer Besprechung mit Anna und 2 weiteren Personen');
    expect(translate('de', 'meeting.withMore', { name: 'Anna', count: 1 })).toBe('In einer Besprechung mit Anna und 1 weiteren Person');
  });
  it('leaves a name with braces in it alone, and a parameter nobody gave as it stands', () => {
    expect(translate('en', 'toast.wave', { name: '{count} Bobby' })).toBe('{count} Bobby waves at you');
    expect(translate('en', 'toast.wave', {})).toBe('{name} waves at you');
  });
  it('follows the language in use, with numbers, lists and times in its format', () => {
    setLanguage('de');
    expect(language()).toBe('de');
    expect(t('status.busy')).toBe('Nicht stören');
    expect(formatNumber(1234.5)).toBe('1.234,5');
    expect(formatList(['Anna', 'Bo', 'Cy'])).toBe('Anna, Bo und Cy');
    expect(formatTime(new Date(2026, 11, 22, 14, 5))).toBe('14:05');
    expect(formatTime(new Date(2026, 11, 22, 0, 5))).toBe('00:05');
    expect(formatDateTime(new Date(2026, 11, 2, 14, 5))).toBe('02.12.2026, 14:05');
    setLanguage('en');
    expect(t('status.busy')).toBe('Do not disturb');
    expect(formatNumber(1234.5)).toBe('1,234.5');
    expect(formatList(['Anna', 'Bo', 'Cy'])).toBe('Anna, Bo, and Cy');
    expect(formatTime(new Date(2026, 11, 22, 14, 5))).toMatch(/^2:05\sPM$/);
    expect(formatDateTime(new Date(2026, 11, 2, 14, 5))).toMatch(/^Dec 2, 2026(,| at) 2:05\sPM$/);
    // An English reader in a region that counts 24 hours keeps them.
    setLanguage('en', ['de-DE', 'en-GB']);
    expect(formatTime(new Date(2026, 11, 22, 14, 5))).toBe('14:05');
    setLanguage('en');
  });
  it('tells whoever listens that the language changed, once per change', () => {
    let calls = 0;
    const off = onLanguage(() => { calls++; });
    setLanguage('de'); setLanguage('de'); setLanguage('en');
    off();
    setLanguage('de'); setLanguage('en');
    expect(calls).toBe(2);
  });
});
