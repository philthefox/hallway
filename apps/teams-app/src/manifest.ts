/**
 * What goes into the app package for Microsoft Teams, apart from the icons: the manifest and the
 * files with its texts in each language. Kept apart from build.ts so that tests can look at it
 * without writing a package.
 */

export interface ManifestInput {
  /** The https address people reach the office at, without a slash at the end. */
  publicUrl: string;
  /** The application (client) id of the Entra app registration. The app in Teams has the same id. */
  clientId: string;
  /** TEAMS_APP_NAME. Without it the app is called "Hallway", in full "Hallway – Virtual office", in German "Hallway – Virtuelles Büro". */
  name?: string;
  company?: string;
  version?: string;
}

/** The tab of the office. The server leads into it by this name (apps/server/src/notify.ts). */
export const ENTITY_ID = 'office';

/**
 * The kinds of notification the office sends into the activity feed of Teams
 * (apps/server/src/notify.ts sends exactly these `type`s, with one parameter, `actor`). Teams makes
 * the sentence from `templateText`, in the language of the reader.
 */
export const ACTIVITIES = [
  { type: 'knock', en: ['Knock on a conversation', '{actor} is knocking on your conversation in the office'], de: ['Anklopfen bei einem Gespräch', '{actor} klopft bei deinem Gespräch im Büro an'] },
  { type: 'wave', en: ['Wave', '{actor} is waving at you in the office'], de: ['Winken', '{actor} winkt dir im Büro zu'] },
  { type: 'guestWaiting', en: ['Guest in the lobby', '{actor} is waiting to be let into the office'], de: ['Gast im Wartebereich', '{actor} wartet darauf, ins Büro eingelassen zu werden'] },
] as const;

const TEXT = {
  en: {
    name: 'Hallway',
    fullName: 'Hallway – Virtual office',
    short: 'Hallway: walk up to someone and start a Teams call.',
    full: 'Hallway is the office of your team as a place you can walk around in. Walk up to someone and click “Talk”: the conversation happens in Teams. When you hang up, your figure walks back to your desk. You see who is where and who is on a call or in a meeting, your calendar for the day, and the rooms with their Teams meetings. You can also book rooms in Outlook.',
    tab: 'Office',
  },
  de: {
    name: 'Hallway',
    fullName: 'Hallway – Virtuelles Büro',
    short: 'Hallway: Geh zu jemandem hin und starte ein Teams-Gespräch.',
    full: 'Hallway ist das Büro deines Teams als Ort, an dem du herumgehen kannst. Geh zu jemandem hin und klicke auf „Sprechen“: Das Gespräch läuft in Teams. Wenn du auflegst, geht deine Figur zurück an deinen Platz. Du siehst, wer wo ist und wer gerade telefoniert oder in einer Besprechung ist, deinen Kalender für den Tag und die Räume mit ihren Teams-Besprechungen. Räume kannst du auch in Outlook buchen.',
    tab: 'Büro',
  },
} as const;
export type Language = keyof typeof TEXT;

/**
 * The texts of one language, under the names the manifest schema gives them: the path of the
 * property in the manifest, with `[n]` for the entry of a list.
 */
export function localization(language: Language, name?: string): Record<string, string> {
  // An operator's TEAMS_APP_NAME is both the short and the full name. Without it: "Hallway", in full with what it is.
  const t = TEXT[language], chosen = (name ?? '').trim();
  const short = chosen || t.name, full = chosen || t.fullName;
  const out: Record<string, string> = {
    $schema: 'https://developer.microsoft.com/json-schemas/teams/v1.19/MicrosoftTeams.Localization.schema.json',
    'name.short': short.slice(0, 30), 'name.full': full.slice(0, 100),
    'description.short': t.short, 'description.full': t.full,
    'staticTabs[0].name': t.tab,
  };
  ACTIVITIES.forEach((a, i) => {
    out[`activities.activityTypes[${i}].description`] = a[language][0];
    out[`activities.activityTypes[${i}].templateText`] = a[language][1];
  });
  return out;
}

/** The files of the package besides the icons, by name. */
export function packageTexts(input: ManifestInput): Record<string, unknown> {
  const { publicUrl, clientId } = input;
  const host = new URL(publicUrl).host;
  const en = localization('en', input.name);
  const manifest = {
    $schema: 'https://developer.microsoft.com/json-schemas/teams/v1.19/MicrosoftTeams.schema.json',
    manifestVersion: '1.19',
    // 1.4.1: the tenant has 1.4.0 already. Teams takes an updated package only with a higher version.
    version: input.version ?? '1.4.1',
    // The app in Teams and the app registration it signs in with are one and the same.
    id: clientId,
    developer: { name: (input.company ?? '').trim() || en['name.short'], websiteUrl: publicUrl, privacyUrl: `${publicUrl}/privacy`, termsOfUseUrl: `${publicUrl}/terms` },
    // English is what the manifest itself says and what every other language falls back to.
    // German comes from de.json. The texts of en.json are the ones written out here.
    localizationInfo: { defaultLanguageTag: 'en', defaultLanguageFile: 'en.json', additionalLanguages: [{ languageTag: 'de', file: 'de.json' }] },
    name: { short: en['name.short'], full: en['name.full'] },
    description: { short: en['description.short'], full: en['description.full'] },
    icons: { color: 'color.png', outline: 'outline.png' },
    accentColor: '#22303C',
    // A personal tab is also offered in Outlook and the Microsoft 365 app by Microsoft. The office is
    // meant for Teams only, and this manifest does not say so: no setting of schema 1.19 that is known
    // to do it was found, and none was guessed. The server is what keeps the office to Teams: it lets
    // only the Teams hosts frame it and takes tokens only from the Teams clients
    // (apps/server/src/config.ts). Opened elsewhere, the tab stays empty.
    staticTabs: [{ entityId: ENTITY_ID, name: en['staticTabs[0].name'], contentUrl: `${publicUrl}/?inTeams=1`, websiteUrl: publicUrl, scopes: ['personal'] }],
    permissions: ['identity'],
    validDomains: [host],
    // Needed twice over: for signing in inside Teams, and because Teams only takes activity
    // notifications from the application that is named here.
    webApplicationInfo: { id: clientId, resource: `api://${host}/${clientId}` },
    // What the office may put into the activity feed (TEAMS_NOTIFICATIONS=1 on the server). Declared
    // whether or not the server sends any: a type that is not declared here cannot be sent later
    // without everyone installing a new package.
    activities: { activityTypes: ACTIVITIES.map(a => ({ type: a.type, description: a.en[0], templateText: a.en[1] })) },
  };
  return { 'manifest.json': manifest, 'en.json': en, 'de.json': localization('de', input.name) };
}
