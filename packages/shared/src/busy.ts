/**
 * The busy office (docs/architecture/06-aya-busy-office.md): what happens in the company shows up in the
 * building. This file is what server and page share about it: the features and their switches,
 * the sources of data ("feeds") a connection to Aya can have, what one thing of a feed looks like
 * on the wire (`BusyItem`), a line of the Flurfunk ticker (`BusyLine`) and the record every member
 * receives (`BusyRecord`, record type `busy`, id `main`). Guests receive none of it.
 *
 * A feature (`busy.gong`, …) is what is shown; a feed (`crmDeals`, …) is where its data comes from.
 * Several features may share a feed: the gong and the pipeline wall both read the deals.
 *
 * The event bus on the server (apps/server/src/busy.ts, `BusyOffice.emit`) takes a `BusyLine`
 * from any part of the office, puts it on the ticker and sends it to every member as the event
 * `{ kind: 'busy', line }` (protocol.ts). Features of other branches plug in there.
 */

/**
 * The features, each with its own office-wide switch `busy.<name>` (docs/architecture/06-aya-busy-office.md). The first
 * seven came with round one (company news); the rest are the life of the office (round two):
 * darts, foosball, the coffee machine, the event board, OKR thermometers, bug beetles, the sprint
 * board, the team's streak plant, welcome balloons and birthdays.
 */
export const BUSY_FEATURES = [
  'gong', 'pipeline', 'mailbox', 'planes', 'rocket', 'bell', 'ticker',
  'darts', 'foosball', 'coffee', 'events', 'okr', 'bugs', 'sprint', 'streak', 'welcome', 'birthday',
] as const;
export type BusyFeature = (typeof BUSY_FEATURES)[number];

/**
 * Where the data of a feature comes from: one mapping per connection to Aya and feed. `people` is
 * the list of members (to find a person of the office by address, and their birthday, first day
 * and streak); it is kept in memory only, never in the database.
 */
export const BUSY_FEEDS = [
  'deals', 'leads', 'campaigns', 'orgs', 'signups',
  'darts', 'foosball', 'foosballPlayers', 'events', 'okr', 'bugs', 'sprints', 'tasks', 'people',
] as const;
export type BusyFeed = (typeof BUSY_FEEDS)[number];

/**
 * Which feed each feature is shown by: a feature is "live" (shown) while it is switched on and this
 * feed is fed by a connection. The ticker reads all of them (and whatever else is emitted); the
 * coffee machine and the welcome balloons need no feed (the people in the kitchen, the first
 * sign-in of a member) and are live whenever Aya and their switch are on.
 */
export const FEED_OF: Readonly<Partial<Record<BusyFeature, BusyFeed>>> = {
  gong: 'deals', pipeline: 'deals', mailbox: 'leads', planes: 'campaigns', rocket: 'orgs', bell: 'signups',
  darts: 'darts', foosball: 'foosball', events: 'events', okr: 'okr', bugs: 'bugs', sprint: 'tasks', streak: 'people', birthday: 'people',
};
/** Further feeds a feature reads while it is on, without which it still shows: the leaderboards, the people behind an assignee, the active sprint. */
export const ALSO_READS: Readonly<Partial<Record<BusyFeature, readonly BusyFeed[]>>> = {
  darts: ['people'], foosball: ['foosballPlayers'], bugs: ['people'], sprint: ['sprints', 'people'], welcome: ['people'],
};
/** Features shown whenever Aya and their switch are on: they need no list of Aya. */
export const FEEDLESS: readonly BusyFeature[] = ['coffee', 'welcome'];

/** The icon before a ticker line and on a card (the `ticker-icon` states of the art, render/world/busy.ts). */
export type BusyIcon = 'deal' | 'lead' | 'campaign' | 'darts' | 'foosball' | 'coffee' | 'event' | 'okr' | 'bug' | 'task' | 'streak' | 'welcome' | 'birthday' | 'org' | 'signup';

/**
 * One thing of Aya as the office shows it: a deal, a lead, a campaign, an organisation, a person
 * who signed up. Never an amount, never an e-mail address (of a sign-up only its domain).
 */
export interface BusyItem {
  /** The record id in Aya. */
  id: string;
  /** The connection it was read through (an office may be connected to several organisations). */
  conn: string;
  feed: BusyFeed;
  /** What it is called: the deal, the company of a lead, the campaign, the organisation, the domain of a sign-up. */
  title: string;
  /**
   * A private person rather than a company (a lead without a company, a sign-up from a free mail
   * domain, an organisation of one named after its person): `title` is empty, a page says "Individual".
   */
  individual?: true;
  /** The option `sub` names when it is the label of one (a lead's source): the page says it in its own language. */
  subOption?: string;
  /** A second line where there is one: the customer of a deal, the source of a lead, the plan of an organisation. */
  sub?: string;
  /** The stage of an open deal (its option id in Aya). */
  stage?: string;
  /** When it happened or was last changed, ISO. */
  at: string;
  /** Since when it is in its stage, ISO (pipeline cards: days in stage). */
  since?: string;
  /** The record in Aya's web app (shared/aya.ts, `ayaRecordLink`). Missing where the office knows no address. */
  link?: string;
  // ---- the life of the office (round two), each where it applies ----
  /** When it starts, ISO: an event. */
  start?: string;
  /** Where: the location of an event. */
  place?: string;
  /** How many: who is going to an event. */
  going?: number;
  /** Progress in percent, 0–100 (rounded): a key result. */
  progress?: number;
  /** Its status in Aya by option id, and its label: a ticket, a task. */
  status?: string;
  statusLabel?: string;
  /** The score of a game, like "10:6": a foosball match. */
  score?: string;
  /** The member of the office it belongs to (the assignee of a ticket), when the office could find them by address. Never a name or an address. */
  memberId?: string;
}

/** A line of a voluntary game leaderboard (docs/architecture/06-aya-busy-office.md: players opted in by playing): a name as Aya has it, and a score. */
export interface BusyLeader { name: string; score: number; memberId?: string }

/** The sprint board: the current sprint, its tasks by status column, done of total. No list of people. */
export interface BusySprint {
  item: BusyItem;
  start: string;
  end: string;
  columns: { id: string; label: string; count: number; done: boolean }[];
  done: number;
  total: number;
}

/**
 * What a ticker line says, as the code the page chooses its words by (`busy.line.<kind>` of the
 * catalogue), with what is filled in. Kinds of this round: `dealWon` {deal, customer}, `dealStage`
 * {deal, stage}, `lead` {company}, `campaign` {campaign}, `org` {org}, `signup` {name, org},
 * `signups` {count}. Other branches add their own kinds; a page that does not know a kind shows `text`.
 */
export interface BusyLine {
  /** Unique, made by the server. */
  id: string;
  kind: string;
  icon: BusyIcon;
  /** The feature it belongs to: its switch decides whether the line is made at all. */
  feature: string;
  /** When it happened, ms since 1970 (a page plays no sound for a line older than 30 seconds). */
  at: number;
  params: Record<string, string | number>;
  /** A plain English sentence for a page that does not know the kind. */
  text: string;
  /** What a click on the line opens: the card of this thing. */
  item?: BusyItem;
  /** The member of the office it is about (a welcome, a birthday, a task done for the check mark above them): a click opens their card. */
  memberId?: string;
  /** Several of the same within a burst (sign-ups, organisations, deals): how many. */
  count?: number;
}

/** A stage of the pipeline wall: its option id and label in Aya, and its open deals, newest change first (4 shown, the rest counted). */
export interface BusyStage { id: string; label: string; deals: BusyItem[]; total: number }

/** The record `busy/main`: what every member's page shows of the busy office. Guests receive none. */
export interface BusyRecord {
  id: 'main';
  /** Each feature: switched on by the owners and fed by at least one connection (the ticker: on, and anything feeds it). */
  on: Record<BusyFeature, boolean>;
  /** Deals won today, newest first (at most 10). */
  deals: BusyItem[];
  /** The stages of the pipeline wall, in their order; null while the wall is off. */
  pipeline: BusyStage[] | null;
  /** New leads of today: how many, and the newest (at most 10). */
  leads: { count: number; items: BusyItem[] };
  /** Campaigns started today, newest first. */
  campaigns: BusyItem[];
  /** New Aya organisations of today, newest first. */
  orgs: BusyItem[];
  /** People who signed up in Aya today: how many, and the newest (at most 10). */
  signups: { count: number; items: BusyItem[] };
  /** Today's ticker lines, oldest first, at most `TICKER_KEEP`. */
  ticker: BusyLine[];
  // ---- the life of the office (round two). Missing from an office a version behind. ----
  /** Darts: the last matches finished (newest first, at most 3) and the voluntary ELO leaderboard (top 10). */
  darts?: { matches: BusyItem[]; leaders: BusyLeader[] } | null;
  /** Foosball: the last match finished, and the leaderboard. */
  foosball?: { last: BusyItem | null; leaders: BusyLeader[] } | null;
  /** Upcoming internal events, soonest first (at most 5; the board shows 3). */
  events?: BusyItem[];
  /** The OKR thermometers: up to 3 key results, company level first, never personal ones. */
  okr?: BusyItem[];
  /** Open bugs, oldest first (at most `BUSY_BUGS_LISTED`), each with the member it is assigned to where known; `total` counts all. */
  bugs?: { items: BusyItem[]; total: number } | null;
  /** The sprint board. */
  sprint?: BusySprint | null;
  /** The team's streak plant: days in a row and its stage (0 seed … 5 in flower). */
  streak?: { days: number; stage: number } | null;
  /** Members of the office who get balloons (new in the team) and a cake (birthday today) at their desk. Ids only: no date, no age. */
  people?: { welcome: string[]; birthday: string[] };
}

/** How many lines of today the ticker keeps (docs/architecture/06-aya-busy-office.md). */
export const TICKER_KEEP = 20;
/** How many things of a kind a card lists. */
export const BUSY_LIST_MAX = 10;
/** Notes per column of the pipeline wall (docs/architecture/06-aya-busy-office.md). */
export const PIPELINE_NOTES = 4;

/** Beetles on the map at once, in the whole office, and at one desk. */
export const BEETLES_MAX = 8;
export const BEETLES_PER_DESK = 2;
/** Open bugs a card lists. */
export const BUSY_BUGS_LISTED = 30;

/**
 * Where the beetles of the open bugs crawl: each around the desk of the member it is
 * assigned to; one without an assignee, or whose assignee has no desk, or whose desk has its two
 * already, in the collection corner (`null`). At most `BEETLES_MAX` in all, oldest bugs first; the
 * rest are counted (`more`) and listed in the card.
 */
export function placeBeetles<T extends { id: string; memberId?: string }>(bugs: readonly T[], deskOf: (memberId: string) => number | null): { shown: { bug: T; desk: number | null }[]; more: number } {
  const shown: { bug: T; desk: number | null }[] = [];
  const perDesk = new Map<number, number>();
  for (const bug of bugs) {
    if (shown.length >= BEETLES_MAX) break;
    const desk = bug.memberId ? deskOf(bug.memberId) : null;
    if (desk !== null && (perDesk.get(desk) ?? 0) < BEETLES_PER_DESK) { perDesk.set(desk, (perDesk.get(desk) ?? 0) + 1); shown.push({ bug, desk }); }
    else shown.push({ bug, desk: null });
  }
  return { shown, more: bugs.length - shown.length };
}

export const emptyBusy = (): BusyRecord => ({
  id: 'main', on: Object.fromEntries(BUSY_FEATURES.map(f => [f, false])) as Record<BusyFeature, boolean>,
  deals: [], pipeline: null, leads: { count: 0, items: [] }, campaigns: [], orgs: [], signups: { count: 0, items: [] }, ticker: [],
  // Every part present, also when off: a part that went is sent as empty, not left out (the record is patched key by key).
  darts: null, foosball: null, events: [], okr: [], bugs: null, sprint: null, streak: null, people: { welcome: [], birthday: [] },
});
