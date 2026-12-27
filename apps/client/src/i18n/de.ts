import { core } from './de/core.ts';
import { dock } from './de/dock.ts';
import { pane } from './de/pane.ts';
import { settings } from './de/settings.ts';
import { states } from './de/states.ts';
import { world } from './de/world.ts';
import { busy } from './de/busy.ts';
import type { Message, MessageKey } from './en.ts';

/**
 * Every sentence the office says, in German. Informal ("du"), and with the words Microsoft Teams
 * itself uses in German where the office talks about Teams: "Besprechung", "Nicht stören",
 * "Wartebereich". The words that have to stay the same everywhere:
 *
 *   office: Büro · room: Raum · map: Karte (only the map) · a person's card: Profil · desk: Platz
 *   conversation: Gespräch · meeting: Besprechung (Teams-Besprechung) · guest: Gast · member: Mitglied
 *   owner: Verwaltung (the role and the people who hold it: "die Verwaltung", "wer das Büro verwaltet")
 *   lobby: Wartebereich · knock: anklopfen · lock: sperren · let in: einlassen
 *   connect / disconnect: verbinden / trennen (Teams) · link / unlink a mailbox: verknüpfen, „Verknüpfung lösen“
 *   sign in / out: anmelden / abmelden · wave: (zu)winken · follow: folgen · settings: Einstellungen · link: Link
 *
 * How it speaks: the office is the speaker ("Das Büro verbindet dich neu"), never "wir". Imperatives
 * take the short form wherever German has one ("Klick", "Wähl", "Prüf", "Kopier"); the -e stays only
 * where the verb needs it ("Warte", "Verbinde", "Melde", "Lade", "Öffne", "Ändere", "Starte"). No
 * generic masculine: neutral wording first ("die Verwaltung", "die Person, die …"), a pair of forms
 * only where a single person is meant and nothing neutral reads naturally. The name of a room in a
 * sentence stands in „…“. (catalogue.test.ts holds the rules that can be checked.)
 *
 * The sentences live in one file per part of the page (de/core.ts, de/dock.ts, …), as in English.
 */
export const de: Record<MessageKey, Message> = { ...core, ...world, ...dock, ...pane, ...settings, ...states, ...busy };
