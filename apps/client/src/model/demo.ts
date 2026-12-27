/**
 * The public demo (README, "Demo mode"), as far as the page needs it before anyone is in: the
 * outfits a visitor picks from, and the first check of the name they type. The office checks the
 * name again with its filter (apps/server/src/demo.ts); this only spares a round trip.
 */
import { DEFAULT_OUTFIT, cleanName, type Outfit } from '@vo/shared';
import type { MessageKey } from '../i18n/index.ts';

/** A name in the demo is at most this long (the office's `DEMO_NAME_MAX`). */
export const DEMO_NAME_MAX = 24;

/** The outfits a visitor chooses from. Anything else is changed in the office, like everyone's. */
export const DEMO_OUTFITS: readonly Outfit[] = [
  { ...DEFAULT_OUTFIT, body: 1, hair: 3, hairColor: 1, top: 0, bottom: 0, shoes: 1 },
  { ...DEFAULT_OUTFIT, body: 3, hair: 7, hairColor: 0, top: 1, bottom: 2, topStyle: 2, glasses: 1 },
  { ...DEFAULT_OUTFIT, body: 0, hair: 1, hairColor: 2, top: 4, bottom: 4, beard: 1, shoes: 3 },
  { ...DEFAULT_OUTFIT, body: 2, hair: 9, hairColor: 3, top: 2, bottom: 1, topStyle: 1, hat: 1 },
  { ...DEFAULT_OUTFIT, body: 4, hair: 5, hairColor: 0, top: 5, bottom: 3, glasses: 2, shoes: 2 },
  { ...DEFAULT_OUTFIT, body: 1, hair: 11, hairColor: 7, top: 9, bottom: 0, topStyle: 3, bottomStyle: 1 },
];

/** The name as the office would keep it, or null when it is surely not one (empty, hidden characters, too long, no letter). */
export function demoNameOf(raw: string): string | null {
  const name = cleanName(raw);
  if (!name || [...name].length > DEMO_NAME_MAX || !/\p{L}/u.test(name)) return null;
  return name;
}

// ---- the words of the made-up office ------------------------------------------------------------

/**
 * Whether the office is the demo. Set by the office when it learns how one gets in (net/office.ts);
 * `fictional` changes nothing in any other office.
 */
let demoOn = false;
export function setDemo(on: boolean): void { demoOn = on; }

/**
 * What the simulated colleagues, the plan and the made-up feeds of the demo write
 * (apps/server/src/demo.ts, maps/demo.layout.json), each with the key that says it in the language
 * of the person who reads it. The office sends the English words as the key; the page speaks them.
 */
const DEMO_WORDS: Record<string, MessageKey> = {
  // What colleagues are doing.
  'Focus time': 'demo.word.focus', 'In a meeting': 'demo.word.meeting', 'Getting a coffee': 'demo.word.coffee',
  // Places of the plan that are not names.
  'Games corner': 'demo.word.games', 'Koi Pond': 'demo.word.koi', 'Lobby Couches': 'demo.word.couches', 'Sofa corner': 'demo.word.sofa',
  'Tea corner': 'demo.word.tea', 'Zen Space': 'demo.word.zen', 'Customer lounge': 'demo.word.lounge', 'Kitchen': 'demo.word.kitchen',
  'Launch site': 'demo.word.launch', 'Street': 'demo.word.street', 'Team hall': 'demo.word.hall', 'Terrace': 'demo.word.terrace', 'Lobby': 'demo.word.lobby',
  // The busy office.
  'Lead': 'demo.word.stage.lead', 'Qualified': 'demo.word.stage.qualified', 'Proposal': 'demo.word.stage.proposal', 'Negotiation': 'demo.word.stage.negotiation',
  'To do': 'demo.word.col.todo', 'In progress': 'demo.word.col.doing', 'Review': 'demo.word.col.review', 'Done': 'demo.word.col.done',
  'Website': 'demo.word.website', 'Fair': 'demo.word.fair',
  'Friday breakfast': 'demo.word.event.breakfast', 'Product demo day': 'demo.word.event.demoDay', 'Summer party': 'demo.word.event.party',
  'Ship the mobile app': 'demo.word.okr.app', 'Happy customers: NPS 50': 'demo.word.okr.nps', 'Onboarding under 10 minutes': 'demo.word.okr.onboarding',
  'Spring newsletter': 'demo.word.campaign.spring', 'Product update': 'demo.word.campaign.update', 'Webinar invitation': 'demo.word.campaign.webinar',
  'Customer story': 'demo.word.campaign.story', 'Holiday greetings': 'demo.word.campaign.holiday',
  'Login button misaligned on Safari': 'demo.word.bug.login', 'Export ignores the time zone': 'demo.word.bug.export', 'Search finds archived items': 'demo.word.bug.search',
  'Dark mode: unreadable chart labels': 'demo.word.bug.dark', 'Typo on the pricing page': 'demo.word.bug.typo', 'Upload stalls at 99 %': 'demo.word.bug.upload',
  'Reminder mail sent twice': 'demo.word.bug.reminder', 'Sidebar flickers on resize': 'demo.word.bug.sidebar', 'Wrong currency in invoices': 'demo.word.bug.currency',
  'Avatar crops the chin': 'demo.word.bug.avatar',
  'Write release notes': 'demo.word.task.notes', 'Review onboarding flow': 'demo.word.task.onboarding', 'Update the API docs': 'demo.word.task.docs',
  'Fix flaky test': 'demo.word.task.flaky', 'Prepare sprint demo': 'demo.word.task.demo', 'Translate settings page': 'demo.word.task.translate',
  'Clean up feature flags': 'demo.word.task.flags',
};
/** The kinds of deal of the demo, the end of a deal's title ("Globex renewal"). */
const DEMO_DEALS: Record<string, MessageKey> = {
  'renewal': 'demo.word.deal.renewal', 'pilot': 'demo.word.deal.pilot', 'rollout': 'demo.word.deal.rollout', 'expansion': 'demo.word.deal.expansion',
  'starter plan': 'demo.word.deal.starter', 'enterprise plan': 'demo.word.deal.enterprise', 'workshop': 'demo.word.deal.workshop', 'second site': 'demo.word.deal.site',
};
const DEAL_END = new RegExp(`^(.+) (${Object.keys(DEMO_DEALS).join('|')})$`);

/** A text of the demo in the language of the page; any other text, and every text outside the demo, as it is. */
export function fictional(text: string, say: (key: MessageKey) => string): string {
  if (!demoOn || !text) return text;
  const key = DEMO_WORDS[text];
  if (key) return say(key);
  const booth = /^Booth (\d+)$/.exec(text);
  if (booth) return `${say('demo.word.booth')} ${booth[1]}`;
  const deal = DEAL_END.exec(text);
  return deal ? `${deal[1]} ${say(DEMO_DEALS[deal[2]])}` : text;
}
