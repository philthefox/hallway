import type { core as en } from '../en/core.ts';
import type { Message } from '../types.ts';

/** The sentences of the page itself, and the words every part shares, in German (P0 owns this file). The wording rules stand at the top of de.ts. */
export const core: Record<keyof typeof en, Message> = {
  // ---- the page ------------------------------------------------------------------------------
  'app.title': 'Hallway · Virtuelles Büro',
  /** The hidden heading of the office page. The office has no name of its own, only the product. */
  'app.name': 'Hallway',
  'app.loading': 'Lädt …',
  'app.opening': 'Das Büro wird geöffnet …',
  'app.opening.title': 'Das Büro wird geöffnet',
  'app.opening.text': 'Der Grundriss wird geladen, und das Büro schaut nach, wer gerade da ist.',
  'app.skipToList': 'Zur Liste der Räume und Personen springen',
  'app.map': 'Karte des Büros. Alles darauf findest du auch in der Liste der Räume und Personen.',
  'app.live': 'Was gerade passiert ist',
  'common.tryAgain': 'Erneut versuchen',
  'common.close': 'Schließen',
  'common.done': 'Fertig',
  'common.cancel': 'Abbrechen',
  'common.save': 'Speichern',
  'common.hide': 'Ausblenden',
  'common.copy': 'Kopieren',
  'common.noAnswer': 'Das Büro hat nicht geantwortet. Prüf deine Verbindung und versuch es dann noch einmal.',

  // ---- language ------------------------------------------------------------------------------
  'lang.label': 'Sprache',
  'lang.auto': 'Automatisch',
  'lang.de': 'Deutsch',
  'lang.en': 'English',

  // ---- connection ----------------------------------------------------------------------------
  'banner.label': 'Verbindung zum Büro',
  'banner.reconnecting': 'Verbindung unterbrochen. Das Büro verbindet dich neu …',
  'banner.restarting': 'Das Büro wird gerade neu gestartet. Gleich geht es weiter.',
  'banner.offline': 'Du bist offline. Das Büro ist wieder da, sobald deine Verbindung zurück ist.',
  'banner.newVersion': 'Neue Version: Seite neu laden',
  'app.skipToMap': 'Zur Karte springen',
  'app.map.keys': 'Mit den Pfeiltasten gehst du, L öffnet die Liste der Räume und Personen, und das Fragezeichen zeigt alle Tasten.',
  'map.failed.title': 'Die Karte kann nicht gezeichnet werden',
  'map.failed.text': 'Dieser Browser unterstützt WebGL nicht, das die Karte braucht. In der Liste „Räume und Personen“ geht alles auch ohne die Karte.',
  'map.lost.title': 'Die Karte ist stehen geblieben',
  'map.lost.text': 'Die Grafik, mit der die Karte gezeichnet wird, ist ausgefallen. Lade die Seite neu, dann ist die Karte wieder da. Bis dahin geht alles in der Liste „Räume und Personen“.',
  'app.crashed.title': 'Etwas ist schiefgegangen',
  'app.crashed.text': 'Hallway ist auf einen Fehler gestoßen und kann diese Seite nicht mehr anzeigen. Lade sie neu, um weiterzumachen. Deine Einstellungen bleiben erhalten.',
  'app.crashed.reload': 'Seite neu laden',

  // ---- status and roles ----------------------------------------------------------------------
  'status.active': 'Verfügbar',
  'status.away': 'Abwesend',
  'status.busy': 'Nicht stören',
  'status.brb': 'Bin gleich zurück',
  'status.focus': 'Konzentriert',
  'status.offline': 'Offline',
  'status.teams.call': 'In einem Teams-Anruf',
  'status.teams.meeting': 'In einer Besprechung',
  'status.teams.presenting': 'Präsentiert gerade',
  'status.teams.dnd': 'Nicht stören',
  'status.teams.away': 'In Teams abwesend',
  'status.teams.brb': 'Bin gleich zurück',
  'status.teams.offline': 'In Teams offline',
  'role.owner': 'Verwaltung',
  'role.member': 'Mitglied',
  'role.guest': 'Gast',

  'announce.room': 'Du bist im Raum „{room}“.',
  'announce.roomWith': { one: 'Du bist im Raum „{room}“. {count} weitere Person ist hier.', other: 'Du bist im Raum „{room}“. {count} weitere Personen sind hier.' },
  'announce.leftRoom': 'Du hast den Raum „{room}“ verlassen.',
  'announce.joined': '{name} ist zu eurem Gespräch dazugekommen.',
  'announce.talking': 'Du bist jetzt in einem Gespräch mit {names}.',
  'announce.left': '{name} hat euer Gespräch verlassen.',
  'announce.alone': 'Euer Gespräch ist beendet.',
  // ---- owners, one's own account, desks ---------------------------------------------------------
  'common.code': '{text} (Code: {code})',
  // ---- the kit ----------------------------------------------------------------------------------
  'kit.back': 'Zurück',
  'kit.sheet.full': 'In voller Höhe zeigen',
  'kit.sheet.half': 'In halber Höhe zeigen',
  // ---- Feierabend (docs/architecture/08-presence-end-of-day.md) ----
  'status.feierabend': "Feierabend",
};
