/**
 * The feeds of the busy office (docs/architecture/06-aya-busy-office.md) without any timer or network: what a mapping of a feed
 * is, the example presets for two made-up organisations, how
 * a mapping an owner sent is checked, the queries a feed asks Aya, how a record becomes a
 * `BusyItem`, how a sync tells what is new (`detect`), and when a feed is due (tiers, office
 * hours, the request budget). busy.ts runs it.
 *
 * Every query here uses constant values only (no `dateExpression`): the office computes the
 * moments itself, in its own time zone, so the same query means the same thing in a test.
 */
import { BUSY_FEEDS, ayaRecordLink, type AyaWeb, type BusyFeed, type BusyItem } from '@vo/shared';
import type { AyaFilter, AyaQuery, AyaRecord } from './aya.ts';

// ---- the mapping ----------------------------------------------------------------------------------

/**
 * How a feed tells that something happened. `transition`: a status field moves into one of
 * `doneValues` (a deal is won, a campaign goes live); the open values in their order are the
 * stages of the pipeline. `created`: a record appears with its time field after the last look
 * (a lead, an organisation, a sign-up). `snapshot` (the life of the office): the whole list as its
 * filters say, sorted and cut at `limit`, read anew each time and compared with the last read: a
 * record that is new, one that left (a bug closed), one whose state changed (a task done, a key
 * result's progress).
 */
export type FeedMode = 'transition' | 'created' | 'snapshot';
/** Comparators a filter of a mapping may use. */
export const FILTER_COMPARATORS = ['equal', 'notEqual', 'inList', 'greaterThanEqual', 'lessThanEqual'] as const;
export type FilterComparator = (typeof FILTER_COMPARATORS)[number];
/**
 * Values the office fills in when it asks, as constant values (never a `dateExpression`): `$now`
 * the moment (ISO), `$today` the date of the office's time zone (YYYY-MM-DD), `$activeSprint` the
 * id of the sprint the feed `sprints` of the same connection found active.
 */
export const FILTER_TOKENS = ['$now', '$today', '$activeSprint'] as const;
/** A further condition on the records of a feed: `kind = person`, `isInternal = false`, `origin != internal`, `stage in [voting, scheduled]`. */
export interface FeedFilter { brick: string; comparator: FilterComparator; value: string | boolean | string[] }
/** Named columns a snapshot feed reads besides its title: what each feature needs, and nothing else. */
export const FEED_COLS = ['at', 'start', 'end', 'place', 'going', 'progress', 'level', 'status', 'assignee', 'email', 'birthday', 'since', 'streak', 'elo', 'games', 'a', 'b', 'member'] as const;
export type FeedCol = (typeof FEED_COLS)[number];

export interface FeedMapping {
  on: boolean;
  /** The preset it was made from, '' for one set by hand. Only a hint for the form. */
  preset: string;
  /** The workspace that owns the list: Aya answers another one with an empty list. */
  workspace: string;
  /** The list (record spec) by its techName. */
  spec: string;
  mode: FeedMode;
  /** transition: the status brick, in camelCase as filters take it (`dealStage`). */
  statusBrick: string;
  /** transition: the values that are still open, in the order of the stages. */
  openValues: string[];
  /** transition: the values that count as done: won, live, published. */
  doneValues: string[];
  /** Names of the values, by value, as Aya shows them (the pipeline wall). A value without one shows as it is. */
  labels: Record<string, string>;
  /** created: the brick that says when it happened, camelCase (`registeredAt`), or `system.createdAt`. */
  timeBrick: string;
  /** The column of the answer that names it: `computedTitle` or a column like `headline__value`. */
  titleCol: string;
  /** The column of a second line ('' for none): `customer__computed_title`, `tier__value`. */
  subCol: string;
  /** The title is an e-mail address of which only the part after the @ is shown (sign-ups). */
  domainOnly: boolean;
  /**
   * Whether an empty title falls back to `computedTitle`. Off where that is a person's name (the
   * computed title of a lead is the full name of whoever filled in the form).
   */
  titleFallback: boolean;
  /**
   * When a record stands for a private person rather than a company, shown as "Individual":
   * `empty` an empty title, `freeMail` a sign-up from a free mail domain (gmail.com, web.de, …),
   * `person` a title that reads like a person's name on a free or single-user plan.
   */
  individual: ('empty' | 'freeMail' | 'person')[];
  /** Names of the values of the second line, by value (the option label of a lead source). A value that looks like an option id without one is left out. */
  subLabels: Record<string, string>;
  filters: FeedFilter[];
  /** snapshot: the columns of the answer it reads, by what they mean (`assignee: assignee__id`). */
  cols: Partial<Record<FeedCol, string>>;
  /** snapshot: how the list is sorted (a brick in camelCase, or `system.createdAt`), descending or not, and how many records are read at most. */
  sortBrick: string;
  sortDesc: boolean;
  limit: number;
  /**
   * snapshot: the whole list once a day (and at its baseline), in between only what changed since
   * the last read (`system.updatedAt`). For a long list that changes little: the tickets of a
   * monthly sprint (some 900) are 5 pages once a day and one small page every 10 minutes.
   */
  deltaDaily: boolean;
}

export const BLANK_MAPPING: FeedMapping = {
  on: false, preset: '', workspace: '', spec: '', mode: 'created', statusBrick: '', openValues: [], doneValues: [], labels: {},
  timeBrick: 'system.createdAt', titleCol: 'computedTitle', subCol: '', domainOnly: false, titleFallback: true, individual: [], subLabels: {}, filters: [],
  cols: {}, sortBrick: 'system.updatedAt', sortDesc: true, limit: 100, deltaDaily: false,
};

/** A preset: a mapping for a known organisation of Aya, chosen in the form and changed there at will. */
export interface FeedPreset { id: string; feed: BusyFeed; org: string; label: string; /** Ships off: it needs rights a key usually lacks (an owner switches it on). */ off?: true; mapping: Omit<FeedMapping, 'on' | 'preset'> }

export const EXAMPLE_ORG = 'orgexample';
export const DEMO_ORG = 'orgdemo';
const U_CRM = 'wsexamplecrm';
const A_CRM = 'wsdemocrm';
const A_CONTENT = 'wsdemocontent';
/** Example Co: the workspaces that own the lists of the office's life. */
const U_EVENTS = 'wsexampleteam';
const U_OKR = 'wsexamplegoals';
const U_BUGS = 'wsexamplebugs';
/** Demo Org: the issue tracker and the directory. */
const A_TICKETS = 'wsdemoissues';
const A_MASTER = 'wsdemodirectory';

const transition = (m: Partial<FeedMapping>): Omit<FeedMapping, 'on' | 'preset'> => ({ ...BLANK_MAPPING, mode: 'transition', timeBrick: 'system.updatedAt', ...m });
const created = (m: Partial<FeedMapping>): Omit<FeedMapping, 'on' | 'preset'> => ({ ...BLANK_MAPPING, mode: 'created', ...m });
const snapshot = (m: Partial<FeedMapping>): Omit<FeedMapping, 'on' | 'preset'> => ({ ...BLANK_MAPPING, mode: 'snapshot', ...m });
const TICKET_OPEN = ['open', 'design', 'inProgress', 'inReview'];
const TICKET_LABELS = { open: 'Open', design: 'Design', inProgress: 'In progress', inReview: 'In Review', closed: 'Closed' };

/**
 * The sources of a website lead (`leadSource`) by option, as the Aya schema of the list names
 * them (English; the page says them in its own language by the option, `busy.source.<option>`).
 * Static: the records API does not answer the labels of a list's options. A source not named here
 * that looks like an option id is left out rather than shown as an id.
 */
const LEAD_SOURCES: Record<string, string> = {
  signup: 'Sign-up', calculator: 'Calculator', contactForm: 'Contact form', partner: 'Partner', other: 'Other',
};

/**
 * Example presets for two made-up organisations ("Example Co", "Demo Org"). Every workspace id,
 * record type, column and option value here is a placeholder: an owner picks a preset in the form
 * and changes it to the names of their own Aya workspace (or fills in a blank mapping).
 */
export const FEED_PRESETS: readonly FeedPreset[] = [
  {
    id: 'example.deals', feed: 'deals', org: EXAMPLE_ORG, label: 'Example Co · CRM · crmDeals',
    mapping: transition({
      workspace: U_CRM, spec: 'crmDeals', statusBrick: 'dealStage',
      openValues: ['qualified', 'contacted', 'firstCall', 'demoBooked', 'workshop', 'trial', 'offerSent'], doneValues: ['closedWon'],
      labels: { qualified: 'Qualified', contacted: 'Contacted', firstCall: 'First call booked', demoBooked: 'Demo booked', workshop: 'Workshop booked', trial: 'Trial', offerSent: 'Offer sent', closedWon: 'Won' },
      titleCol: 'headline__value', subCol: 'customer__computed_title',
    }),
  },
  {
    id: 'example.leads', feed: 'leads', org: EXAMPLE_ORG, label: 'Example Co · CRM · webLeads',
    // The computed title of a lead is the full name of the person: the company is shown, or "Individual", never the name.
    mapping: created({
      workspace: U_CRM, spec: 'webLeads', timeBrick: 'system.createdAt', titleCol: 'organisation__value', titleFallback: false, individual: ['empty'],
      subCol: 'lead_source__value', subLabels: LEAD_SOURCES,
    }),
  },
  {
    id: 'example.campaigns', feed: 'campaigns', org: EXAMPLE_ORG, label: 'Example Co · CRM · crmCampaigns (running)',
    mapping: transition({ workspace: U_CRM, spec: 'crmCampaigns', statusBrick: 'campaignState', openValues: ['planning'], doneValues: ['running'], labels: { planning: 'Planning', running: 'Running' } }),
  },
  {
    id: 'demo.deals', feed: 'deals', org: DEMO_ORG, label: 'Demo Org · Sales CRM · salesDeals',
    mapping: transition({
      workspace: A_CRM, spec: 'salesDeals', statusBrick: 'stage', openValues: ['discovery', 'qualifiedLead', 'proposal', 'partnerHandoff'], doneValues: ['won'],
      labels: { discovery: 'Discovery', qualifiedLead: 'Qualified', proposal: 'Proposal', partnerHandoff: 'Partner handoff', won: 'Won' }, subCol: 'account__computed_title',
    }),
  },
  {
    id: 'demo.orgs', feed: 'orgs', org: DEMO_ORG, label: 'Demo Org · Sales CRM · signupOrgs',
    // A free organisation of one is usually named after its person: shown as "Individual" when its name reads like one.
    mapping: created({ workspace: A_CRM, spec: 'signupOrgs', timeBrick: 'createdAt', subCol: 'tier__value', individual: ['empty', 'person'], filters: [{ brick: 'origin', comparator: 'notEqual', value: 'internal' }] }),
  },
  {
    id: 'demo.signups', feed: 'signups', org: DEMO_ORG, label: 'Demo Org · Sales CRM · signupUsers',
    mapping: created({
      workspace: A_CRM, spec: 'signupUsers', timeBrick: 'registeredAt', titleCol: 'email__value', domainOnly: true, titleFallback: false, individual: ['empty', 'freeMail'],
      filters: [{ brick: 'kind', comparator: 'equal', value: 'person' }, { brick: 'isInternal', comparator: 'equal', value: false }, { brick: 'isTestAccount', comparator: 'notEqual', value: true }],
    }),
  },
  {
    id: 'demo.campaigns', feed: 'campaigns', org: DEMO_ORG, label: 'Demo Org · Content · publications (needs access)', off: true,
    mapping: transition({ workspace: A_CONTENT, spec: 'publications', statusBrick: 'status', openValues: ['planned'], doneValues: ['published'], labels: { planned: 'Planned', published: 'Published' } }),
  },
  // ---- the life of the office (round two) ----
  {
    // The members through the team-life workspace, where the darts fields are computed. Read hourly, kept in memory only.
    id: 'example.people', feed: 'people', org: EXAMPLE_ORG, label: 'Example Co · Team life · staff',
    mapping: snapshot({
      workspace: U_EVENTS, spec: 'staff', filters: [{ brick: 'active', comparator: 'equal', value: true }], sortBrick: 'system.id', sortDesc: false, limit: 200,
      cols: { email: 'email__value', birthday: 'birth_date__value', since: 'start_date__value', streak: 'tracking_streak__value', elo: 'darts_rating__value', games: 'darts_games_played__value' },
    }),
  },
  {
    id: 'example.darts', feed: 'darts', org: EXAMPLE_ORG, label: 'Example Co · Team life · dartsGames (closed)',
    mapping: snapshot({
      workspace: U_EVENTS, spec: 'dartsGames', filters: [{ brick: 'matchState', comparator: 'equal', value: 'closed' }], sortBrick: 'finishedAt', sortDesc: true, limit: 5,
      cols: { at: 'finished_at__value' },
    }),
  },
  {
    id: 'example.foosball', feed: 'foosball', org: EXAMPLE_ORG, label: 'Example Co · Team life · tableGames',
    mapping: snapshot({
      workspace: U_EVENTS, spec: 'tableGames', filters: [{ brick: 'finished', comparator: 'equal', value: true }, { brick: 'scored', comparator: 'equal', value: true }],
      sortBrick: 'gameAt', sortDesc: true, limit: 3, cols: { at: 'game_at__value', a: 'score_a__value', b: 'score_b__value' },
    }),
  },
  {
    id: 'example.foosballPlayers', feed: 'foosballPlayers', org: EXAMPLE_ORG, label: 'Example Co · Team life · tablePlayers',
    mapping: snapshot({ workspace: U_EVENTS, spec: 'tablePlayers', titleCol: 'player__computed_title', sortBrick: 'rating', sortDesc: true, limit: 10, cols: { elo: 'rating__value', games: 'games_played__value' } }),
  },
  {
    id: 'example.events', feed: 'events', org: EXAMPLE_ORG, label: 'Example Co · Team life · teamEvents (upcoming)',
    mapping: snapshot({
      workspace: U_EVENTS, spec: 'teamEvents', titleCol: 'title__value', sortBrick: 'startsAt', sortDesc: false, limit: 5,
      filters: [{ brick: 'startsAt', comparator: 'greaterThanEqual', value: '$now' }, { brick: 'stage', comparator: 'inList', value: ['voting', 'scheduled'] }],
      cols: { start: 'starts_at__value', place: 'location__value', going: 'attendee_count__value' },
    }),
  },
  {
    // Company and team key results, never personal ones (docs/architecture/06-aya-busy-office.md).
    id: 'example.okr', feed: 'okr', org: EXAMPLE_ORG, label: 'Example Co · OKRs · goalResults (active, global and team)',
    mapping: snapshot({
      workspace: U_OKR, spec: 'goalResults', subCol: 'goal__computed_title', sortBrick: 'system.id', sortDesc: false, limit: 50,
      filters: [{ brick: 'active', comparator: 'equal', value: true }, { brick: 'level', comparator: 'inList', value: ['global', 'team'] }],
      cols: { progress: 'progress__value', level: 'level__value' },
    }),
  },
  {
    // No assignee in this list: every beetle goes to the collection corner. Ships off: the tickets of Demo Org are the default.
    id: 'example.bugs', feed: 'bugs', org: EXAMPLE_ORG, label: 'Example Co · Bug tracker · bugReports (no assignee)', off: true,
    mapping: snapshot({
      workspace: U_BUGS, spec: 'bugReports', titleCol: 'summary__value', statusBrick: 'status', openValues: ['captured', 'fixing'], doneValues: ['fixed', 'discarded'],
      labels: { captured: 'Reported', fixing: 'Fixing', fixed: 'Fixed', discarded: 'Rejected' },
      filters: [{ brick: 'status', comparator: 'inList', value: ['captured', 'fixing'] }], sortBrick: 'system.createdAt', sortDesc: false, limit: 100, cols: { status: 'status__value' },
    }),
  },
  {
    id: 'demo.people', feed: 'people', org: DEMO_ORG, label: 'Demo Org · Directory · staff',
    mapping: snapshot({ workspace: A_MASTER, spec: 'staff', filters: [{ brick: 'active', comparator: 'equal', value: true }], sortBrick: 'system.id', sortDesc: false, limit: 200, cols: { email: 'email__value' } }),
  },
  {
    // Open bugs of the ticket system, each with its assignee: the beetle crawls around their desk.
    id: 'demo.bugs', feed: 'bugs', org: DEMO_ORG, label: 'Demo Org · Issue tracker · issue (open defects)',
    mapping: snapshot({
      // Only a closed bug is a fixed one: a discarded bug (`rejected`), or one that left the list for a reason unknown, says nothing.
      workspace: A_TICKETS, spec: 'issue', titleCol: 'subject__value', statusBrick: 'status', openValues: TICKET_OPEN, doneValues: ['closed'], labels: TICKET_LABELS,
      filters: [{ brick: 'category', comparator: 'equal', value: 'defect' }, { brick: 'status', comparator: 'inList', value: TICKET_OPEN }],
      sortBrick: 'system.createdAt', sortDesc: false, limit: 200, cols: { status: 'status__value', assignee: 'assignee__id' },
    }),
  },
  {
    id: 'demo.sprints', feed: 'sprints', org: DEMO_ORG, label: 'Demo Org · Issue tracker · iteration (current)',
    mapping: snapshot({ workspace: A_TICKETS, spec: 'iteration', titleCol: 'name__value', filters: [{ brick: 'status', comparator: 'equal', value: 'current' }], sortBrick: 'start', sortDesc: true, limit: 1, cols: { start: 'start__value', end: 'until__value' } }),
  },
  {
    // The tickets of the active sprint by status: the board's columns, and a check mark above whoever finished one.
    id: 'demo.tasks', feed: 'tasks', org: DEMO_ORG, label: 'Demo Org · Issue tracker · issue (current iteration)',
    mapping: snapshot({
      // A long iteration can hold hundreds of issues: the whole list once a day, in between only what changed.
      workspace: A_TICKETS, spec: 'issue', titleCol: 'subject__value', statusBrick: 'status', openValues: TICKET_OPEN, doneValues: ['closed'], labels: TICKET_LABELS,
      filters: [{ brick: 'iteration.id', comparator: 'equal', value: '$activeSprint' }], sortBrick: 'system.id', sortDesc: false, limit: 200, cols: { status: 'status__value', assignee: 'assignee__id' }, deltaDaily: true,
    }),
  },
];

/** The presets that fit a connection: those of its organisation first, then the others. */
export function presetsFor(feed: BusyFeed, org: string): FeedPreset[] {
  const of = FEED_PRESETS.filter(p => p.feed === feed);
  return [...of.filter(p => p.org === org), ...of.filter(p => p.org !== org)];
}
/** A mapping made from a preset, switched on. */
export function fromPreset(id: string): FeedMapping | null {
  const p = FEED_PRESETS.find(x => x.id === id);
  return p ? { ...structuredClone(p.mapping), on: true, preset: p.id } : null;
}
/**
 * The mappings a new connection starts with: every preset of its organisation, on ("everything
 * on by default"). A connection of another organisation starts with none.
 */
export function defaultMappings(org: string): Partial<Record<BusyFeed, FeedMapping>> {
  const out: Partial<Record<BusyFeed, FeedMapping>> = {};
  for (const p of FEED_PRESETS) if (p.org === org && !out[p.feed]) out[p.feed] = { ...fromPreset(p.id)!, on: !p.off };
  return out;
}

// ---- checking what an owner sent ------------------------------------------------------------------

const ID = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const WS = /^[0-9a-z]{1,64}$/;
const COL = /^[A-Za-z][A-Za-z0-9_]{0,95}$/;
const VALUE = /^[A-Za-z0-9_\-&. ]{1,64}$/;

/**
 * A mapping from a request body, or the code of what is wrong with it. Takes what is given over
 * `before` (or a blank one). A mapping that is on needs its workspace, its list and, by its mode,
 * a status brick with done values or a time brick.
 */
export function readMapping(body: unknown, before: FeedMapping = BLANK_MAPPING): FeedMapping | string {
  if (!body || typeof body !== 'object') return 'bad_request';
  const b = body as Record<string, unknown>;
  // A preset first: what else is given changes it.
  let m: FeedMapping = { ...before, labels: { ...before.labels }, openValues: [...before.openValues], doneValues: [...before.doneValues], filters: [...before.filters] };
  if (b.preset !== undefined) {
    if (typeof b.preset !== 'string') return 'bad_request';
    if (b.preset) { const p = fromPreset(b.preset); if (!p) return 'bad_preset'; m = { ...p, on: m.on }; } else m.preset = '';
  }
  if (b.on !== undefined) { if (typeof b.on !== 'boolean') return 'bad_request'; m.on = b.on; }
  if (b.workspace !== undefined) { const v = typeof b.workspace === 'string' ? b.workspace.trim().toLowerCase() : ''; if (v && !WS.test(v)) return 'bad_workspace'; m.workspace = v; }
  if (b.spec !== undefined) { const v = typeof b.spec === 'string' ? b.spec.trim() : null; if (v === null || (v && !ID.test(v))) return 'bad_spec'; m.spec = v; }
  if (b.mode !== undefined) { if (b.mode !== 'transition' && b.mode !== 'created' && b.mode !== 'snapshot') return 'bad_request'; m.mode = b.mode; }
  m.cols = { ...before.cols };
  if (b.cols !== undefined) {
    if (!b.cols || typeof b.cols !== 'object' || Array.isArray(b.cols)) return 'bad_request';
    const cols: Partial<Record<FeedCol, string>> = {};
    for (const [k, v] of Object.entries(b.cols as Record<string, unknown>)) {
      if (!(FEED_COLS as readonly string[]).includes(k)) return 'bad_field';
      if (v === '' || v === null) continue;
      if (typeof v !== 'string' || !COL.test(v.trim()) || amountColumn(v.trim())) return 'bad_field';
      cols[k as FeedCol] = v.trim();
    }
    m.cols = cols;
  }
  if (b.sortBrick !== undefined) { const v = typeof b.sortBrick === 'string' ? b.sortBrick.trim() : null; if (!v || (!/^system\.(createdAt|updatedAt|id)$/.test(v) && !ID.test(v))) return 'bad_field'; m.sortBrick = v; }
  if (b.sortDesc !== undefined) { if (typeof b.sortDesc !== 'boolean') return 'bad_request'; m.sortDesc = b.sortDesc; }
  if (b.deltaDaily !== undefined) { if (typeof b.deltaDaily !== 'boolean') return 'bad_request'; m.deltaDaily = b.deltaDaily; }
  if (b.limit !== undefined) { if (!Number.isInteger(b.limit) || (b.limit as number) < 1 || (b.limit as number) > 200) return 'bad_request'; m.limit = b.limit as number; }
  if (b.statusBrick !== undefined) { const v = typeof b.statusBrick === 'string' ? b.statusBrick.trim() : null; if (v === null || (v && !ID.test(v))) return 'bad_field'; m.statusBrick = v; }
  if (b.timeBrick !== undefined) { const v = typeof b.timeBrick === 'string' ? b.timeBrick.trim() : null; if (v === null || (v && v !== 'system.createdAt' && v !== 'system.updatedAt' && !ID.test(v))) return 'bad_field'; m.timeBrick = v; }
  for (const k of ['titleCol', 'subCol'] as const) {
    if (b[k] === undefined) continue;
    const v = typeof b[k] === 'string' ? (b[k] as string).trim() : null;
    if (v === null || (v && !COL.test(v)) || (k === 'titleCol' && !v) || (v && amountColumn(v))) return 'bad_field';
    m[k] = v;
  }
  if (b.domainOnly !== undefined) { if (typeof b.domainOnly !== 'boolean') return 'bad_request'; m.domainOnly = b.domainOnly; }
  if (b.titleFallback !== undefined) { if (typeof b.titleFallback !== 'boolean') return 'bad_request'; m.titleFallback = b.titleFallback; }
  if (b.individual !== undefined) {
    if (!Array.isArray(b.individual) || b.individual.some(x => x !== 'empty' && x !== 'freeMail' && x !== 'person')) return 'bad_request';
    m.individual = [...new Set(b.individual as FeedMapping['individual'])];
  }
  if (b.subLabels !== undefined) {
    if (!b.subLabels || typeof b.subLabels !== 'object' || Array.isArray(b.subLabels)) return 'bad_request';
    const labels: Record<string, string> = {};
    for (const [k, v] of Object.entries(b.subLabels as Record<string, unknown>).slice(0, 40)) if (VALUE.test(k) && typeof v === 'string' && v.trim()) labels[k] = v.trim().slice(0, 40);
    m.subLabels = labels;
  }
  for (const k of ['openValues', 'doneValues'] as const) {
    if (b[k] === undefined) continue;
    const list = Array.isArray(b[k]) ? (b[k] as unknown[]) : typeof b[k] === 'string' ? (b[k] as string).split(',') : null;
    if (!list || list.length > 12) return 'bad_values';
    const values = list.map(v => (typeof v === 'string' ? v.trim() : '')).filter(Boolean);
    if (values.some(v => !VALUE.test(v))) return 'bad_values';
    m[k] = [...new Set(values)];
  }
  if (b.labels !== undefined) {
    if (!b.labels || typeof b.labels !== 'object' || Array.isArray(b.labels)) return 'bad_request';
    const labels: Record<string, string> = {};
    for (const [k, v] of Object.entries(b.labels as Record<string, unknown>).slice(0, 24)) if (VALUE.test(k) && typeof v === 'string' && v.trim()) labels[k] = v.trim().slice(0, 40);
    m.labels = labels;
  }
  if (b.filters !== undefined) {
    if (!Array.isArray(b.filters) || b.filters.length > 4) return 'bad_filter';
    const filters: FeedFilter[] = [];
    for (const f of b.filters as unknown[]) {
      const x = f as Record<string, unknown> | null;
      if (!x || typeof x.brick !== 'string' || !(ID.test(x.brick) || /^[A-Za-z][A-Za-z0-9_]{0,63}\.(id|value)$/.test(x.brick)) || !(FILTER_COMPARATORS as readonly unknown[]).includes(x.comparator)) return 'bad_filter';
      const one = (v: unknown) => typeof v === 'boolean' || (typeof v === 'string' && (VALUE.test(v) || (FILTER_TOKENS as readonly string[]).includes(v)));
      if (x.comparator === 'inList' ? !(Array.isArray(x.value) && x.value.length > 0 && x.value.length <= 12 && x.value.every(v => typeof v === 'string' && VALUE.test(v))) : !one(x.value)) return 'bad_filter';
      filters.push({ brick: x.brick, comparator: x.comparator as FilterComparator, value: x.value as FeedFilter['value'] });
    }
    m.filters = filters;
  }
  if (m.on && !mappingReady(m)) return 'mapping_incomplete';
  return m;
}
/**
 * A column that holds an amount: never read, not as a title, not as a second line (the office
 * shows no money). By the name of its brick: monetary value, amount, price, revenue, ARR, MRR, …
 */
export function amountColumn(col: string): boolean {
  const brick = col.replace(/__(value|computed_title|id)$/, '').toLowerCase();
  return /(monetary|amount|betrag|umsatz|revenue|price|preis|budget|volumen|volume|wert|salary|gehalt|kosten|cost)/.test(brick) || /(^|_)(arr|mrr|acv|tcv)(_|$)/.test(brick);
}
/** What is saved of the mappings of a connection: per feed an owner edited, only what differs from its preset. */
export type SavedMappings = Partial<Record<BusyFeed, Partial<FeedMapping>>>;
/** A preset as a connection starts with it (on, unless it ships off), or the blank mapping for none. */
export function presetBase(id: string): FeedMapping {
  const p = id ? FEED_PRESETS.find(x => x.id === id) : undefined;
  return p ? { ...BLANK_MAPPING, ...fromPreset(p.id)!, on: !p.off } : { ...BLANK_MAPPING };
}
/**
 * The mappings of a connection: per feed its preset (or a blank one) with what an owner changed on
 * top. A fix of a preset (leads named by their company) so reaches every connection, also one whose
 * feed was edited, in every field the owner left alone; a feed nobody edited follows the presets of
 * its organisation.
 */
export function withPresets(saved: SavedMappings, org: string): Record<BusyFeed, FeedMapping> {
  const defaults = defaultMappings(org);
  return Object.fromEntries(BUSY_FEEDS.map(f => {
    const own = saved[f];
    return [f, own ? { ...presetBase(typeof own.preset === 'string' ? own.preset : ''), ...own } : { ...BLANK_MAPPING, ...(defaults[f] ?? {}) }];
  })) as Record<BusyFeed, FeedMapping>;
}
/** What is saved of an edited mapping: its preset, and the fields that differ from it. */
export function ownPart(m: FeedMapping): Partial<FeedMapping> {
  const base = presetBase(m.preset), own: Record<string, unknown> = { preset: m.preset };
  for (const k of Object.keys(m) as (keyof FeedMapping)[]) if (JSON.stringify(m[k]) !== JSON.stringify(base[k])) own[k] = m[k];
  return own as Partial<FeedMapping>;
}
/** Whether a mapping says enough to be read. */
export function mappingReady(m: FeedMapping): boolean {
  if (!m.workspace || !m.spec || !m.titleCol) return false;
  if (m.mode === 'snapshot') return !!m.sortBrick && m.limit > 0;
  return m.mode === 'transition' ? !!m.statusBrick && m.doneValues.length > 0 : !!m.timeBrick;
}

// ---- columns and queries --------------------------------------------------------------------------

/** Filters and sorting name a brick in camelCase; the answer names its column in snake case (`dealStage` → `deal_stage__value`). */
export const snake = (s: string): string => s.replace(/[A-Z]/g, c => `_${c.toLowerCase()}`);
/**
 * The brick and its key as a filter or a sort names them: `system.createdAt` → (system, createdAt),
 * `registeredAt` → (registeredAt, value), a relation by its id `sprint.id` → (sprint, id).
 */
export function brickOf(name: string): { brickTechName: string; brickValueKey: string } {
  const dot = name.indexOf('.');
  return dot > 0 ? { brickTechName: name.slice(0, dot), brickValueKey: name.slice(dot + 1) } : { brickTechName: name, brickValueKey: 'value' };
}
const valuesOf = (r: AyaRecord): Record<string, unknown> => (r.values && typeof r.values === 'object' ? r.values : r);
/** A value of a record by its column in the answer; `computedTitle`, `createdAt`, `updatedAt` are of the record itself. */
export function column(r: AyaRecord, col: string): unknown {
  if (col === 'computedTitle' || col === 'createdAt' || col === 'updatedAt' || col === 'id') return (r as Record<string, unknown>)[col] ?? valuesOf(r)[col] ?? null;
  return valuesOf(r)[col] ?? null;
}
/** The time of a record by a brick name as a mapping gives it. */
export function timeOf(r: AyaRecord, brick: string): string {
  const v = brick.startsWith('system.') ? column(r, brick.slice(7)) : column(r, `${snake(brick)}__value`);
  return typeof v === 'string' ? v : '';
}
const cond = (brick: string, comparator: string, value: unknown): AyaFilter => ({ nodeType: 'condition', ...brickOf(brick), comparator, valueType: 'constant', value });
const and = (children: AyaFilter[]): AyaFilter => (children.length === 1 ? children[0] : { nodeType: 'group', logic: 'and', children });
/** What the office fills in for a token of a filter; a token it cannot fill (no active sprint known) leaves the feed unread. */
export type FilterValues = Partial<Record<(typeof FILTER_TOKENS)[number], string>>;
const fill = (v: FeedFilter['value'], values: FilterValues): FeedFilter['value'] | undefined =>
  (typeof v === 'string' && v.startsWith('$') ? values[v as keyof FilterValues] : v);
/** `$now` is Aya's own date expression `now()` (the API documents it), not a time of the office's clock. */
const extra = (m: FeedMapping, values: FilterValues = {}): AyaFilter[] => m.filters.map(f => (f.value === '$now'
  ? { nodeType: 'condition', ...brickOf(f.brick), comparator: f.comparator, valueType: 'dateExpression', value: 'now()' }
  : cond(f.brick, f.comparator, fill(f.value, values) ?? null)));
/** Whether every token of the filters of a mapping can be filled. */
export const filled = (m: FeedMapping, values: FilterValues): boolean => m.filters.every(f => fill(f.value, values) !== undefined);

/** What changed in a deltaDaily snapshot list since `since` (ISO), oldest change first: its filters and the time. */
export function snapshotDeltaQuery(m: FeedMapping, values: FilterValues, since: string, offset = 0): AyaQuery {
  return { filter: and([cond('system.updatedAt', 'greaterThanEqual', since), ...extra(m, values)]), sorting: [{ ...brickOf('system.updatedAt'), descending: false }, { ...brickOf('system.id'), descending: false }], pagination: { limit: m.limit, offset } };
}
/** Records of a list by their ids (at most 50): what became of bugs that left the list of open ones. */
export function byIdsQuery(ids: string[]): AyaQuery {
  return { filter: cond('system.id', 'inList', ids.slice(0, 50)), sorting: [{ ...brickOf('system.id'), descending: false }], pagination: { limit: 50, offset: 0 } };
}
/** Records changed since `since` (ISO), newest change first: what a transition feed reads between two full reads. No filter on the status: a deal that was lost leaves the wall. */
export function changedQuery(m: FeedMapping, since: string, offset = 0, limit = 100): AyaQuery {
  return { filter: and([cond('system.updatedAt', 'greaterThanEqual', since), ...extra(m)]), sorting: [{ ...brickOf('system.updatedAt'), descending: true }], pagination: { limit, offset } };
}
/** Every open record of a transition feed: the first read (the baseline) and the hourly one that puts the wall right. */
export function openQuery(m: FeedMapping, offset = 0, limit = 200): AyaQuery {
  return { filter: and([cond(m.statusBrick, 'inList', m.openValues), ...extra(m)]), sorting: [{ ...brickOf('system.updatedAt'), descending: true }], pagination: { limit, offset } };
}
/** Records of a created feed from `since` (ISO) on, newest first. */
export function createdQuery(m: FeedMapping, since: string, offset = 0, limit = 100): AyaQuery {
  return { filter: and([cond(m.timeBrick, 'greaterThanEqual', since), ...extra(m)]), sorting: [{ ...brickOf(m.timeBrick), descending: true }], pagination: { limit, offset } };
}
/** The list of a snapshot feed as its filters say, sorted, at most `limit` a page. `values` fills the tokens of its filters. */
export function snapshotQuery(m: FeedMapping, values: FilterValues, offset = 0): AyaQuery {
  const f = extra(m, values);
  return { filter: f.length ? and(f) : null, sorting: [{ ...brickOf(m.sortBrick), descending: m.sortDesc }], pagination: { limit: m.limit, offset } };
}
/** One record of the list, for "test mapping". Tokens are left out: a test asks what the list holds at all. */
export function probeQuery(m: FeedMapping): AyaQuery {
  const f = extra({ ...m, filters: m.filters.filter(x => !(typeof x.value === 'string' && x.value.startsWith('$'))) });
  return { filter: f.length ? and(f) : null, sorting: [{ ...brickOf('system.updatedAt'), descending: true }], pagination: { limit: 1, offset: 0 } };
}

// ---- records → items ------------------------------------------------------------------------------

const textOf = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : typeof v === 'number' ? String(v) : '');
/** The part of an address after the @, never the address itself. */
export const domainOf = (v: string): string => { const at = v.lastIndexOf('@'); return at >= 0 ? v.slice(at + 1).toLowerCase() : ''; };

/** A value that is an option id rather than words: one token of letters and digits, no space. */
const OPTION_ID = /^[a-z][A-Za-z0-9_]*$/;
/** Domains of free mail: whoever signs up from one is a private person as far as the office can tell. */
export const FREE_MAIL = /^(gmail\.com|googlemail\.com|web\.de|gmx\.[a-z.]+|outlook\.[a-z.]+|hotmail\.[a-z.]+|live\.[a-z.]+|msn\.com|yahoo\.[a-z.]+|ymail\.com|icloud\.com|me\.com|mac\.com|t-online\.de|freenet\.de|aol\.[a-z.]+|proton\.me|protonmail\.[a-z.]+|posteo\.[a-z.]+|mailbox\.org|arcor\.de|online\.de|mail\.de|email\.de|yandex\.[a-z.]+|mail\.ru|zoho\.com|gmx)$/;
const COMPANY = /\b(gmbh|ag|ug|kg|ohg|gbr|e\.?\s?v|se|mbh|inc|llc|ltd|limited|corp|co|plc|sa|sarl|bv|nv|oy|ab|as|srl|spa|group|gruppe|holding|team|verein|stiftung|schule|universit|klinik|stadt|gemeinde|verband|studio|agentur|software|systems|solutions|services|consulting|digital|labs?|tech|media|partner)\b|&|\d/i;
/**
 * Whether the name of an organisation reads like a person's ("Max Mustermann", "Maria's workspace")
 * on a free or unknown plan: two or three words with capitals, nothing of a company about it.
 */
export function looksLikePerson(name: string, plan: string): boolean {
  if (!name) return false;
  if (plan && !/^(free|kostenlos|basic|starter|personal|trial|test)$/i.test(plan)) return false;
  if (COMPANY.test(name)) return false;
  const words = name.replace(/['’]s\s+(workspace|organi[sz]ation|organisation|space|team)$/i, '').split(/\s+/).filter(Boolean);
  return words.length >= 1 && words.length <= 3 && words.every(w => /^\p{Lu}[\p{L}'’.-]*$/u.test(w)) && (words.length > 1 || /['’]s\s/.test(name));
}

/**
 * What a feed keeps of a record: its item, its status (transition, snapshot) and when it was made.
 * `extra` (snapshot): the named columns that are not shown as they are: the assignee's id in Aya
 * (turned into a member of the office before anything is sent), an address, a birthday, a streak.
 * Never sent to a page, never written to the log; a birthday is never kept beyond the memory of
 * the server (busy.ts keeps the people in memory only).
 */
export interface ReadRecord { item: BusyItem; status: string; createdAt: string; extra?: Partial<Record<FeedCol, string | number | boolean>> }
/**
 * A record as the office shows it. Only the columns of the mapping are read: no amount, no
 * address (a sign-up's address becomes its domain). Null for a record without an id or a name.
 */
export function readRecord(r: AyaRecord, m: FeedMapping, feed: BusyFeed, conn: string, place: AyaWeb | null): ReadRecord | null {
  if (!r.id) return null;
  let title = textOf(column(r, m.titleCol));
  if (m.domainOnly) title = domainOf(title);
  if (!title && m.titleCol !== 'computedTitle' && !m.domainOnly && m.titleFallback !== false) title = textOf(column(r, 'computedTitle'));
  const status = m.mode === 'transition' && m.statusBrick ? textOf(column(r, `${snake(m.statusBrick)}__value`)) : '';
  const rawSub = m.subCol ? textOf(column(r, m.subCol)) : '';
  const sub = rawSub && m.subLabels?.[rawSub] ? m.subLabels[rawSub] : rawSub && Object.keys(m.subLabels ?? {}).length && OPTION_ID.test(rawSub) ? '' : rawSub;
  const rules = m.individual ?? [];
  const individual = (!title && rules.includes('empty')) || (m.domainOnly && rules.includes('freeMail') && FREE_MAIL.test(title)) || (rules.includes('person') && looksLikePerson(title, rawSub));
  if (individual) title = '';
  else if (!title) return null;
  if (m.mode === 'snapshot') return readSnapshot(r, m, feed, conn, place, title, individual, sub, rawSub, status);
  const at = (m.mode === 'created' ? timeOf(r, m.timeBrick) : '') || textOf(r.updatedAt) || textOf(r.createdAt) || new Date(0).toISOString();
  const item: BusyItem = {
    id: String(r.id), conn, feed, title: title.slice(0, 80), at,
    ...(individual ? { individual: true as const } : {}),
    ...(sub ? { sub: sub.slice(0, 60) } : {}),
    ...(sub && m.subLabels?.[rawSub] ? { subOption: rawSub } : {}),
    ...(status && m.openValues.includes(status) ? { stage: status } : {}),
    ...(place ? { link: ayaRecordLink({ web: place.web, workspace: m.workspace }, m.spec, String(r.id)) } : {}),
  };
  return { item, status, createdAt: textOf(r.createdAt) };
}

const numberOf = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);
/** Columns of a snapshot feed that become fields of the item as they are: when, where, how many, how far, the score. */
function readSnapshot(r: AyaRecord, m: FeedMapping, feed: BusyFeed, conn: string, place: AyaWeb | null, title: string, individual: boolean, sub: string, rawSub: string, status: string): ReadRecord {
  const c = m.cols ?? {};
  const val = (k: FeedCol) => (c[k] ? column(r, c[k]!) : null);
  const at = textOf(val('at')) || textOf(r.updatedAt) || textOf(r.createdAt) || new Date(0).toISOString();
  const progress = numberOf(val('progress')), going = numberOf(val('going')), a = numberOf(val('a')), b = numberOf(val('b'));
  const st = status || textOf(val('status'));
  const item: BusyItem = {
    id: String(r.id), conn, feed, title: title.slice(0, 80), at,
    ...(individual ? { individual: true as const } : {}),
    ...(sub ? { sub: sub.slice(0, 60) } : {}),
    ...(sub && m.subLabels?.[rawSub] ? { subOption: rawSub } : {}),
    ...(textOf(val('start')) ? { start: textOf(val('start')) } : {}),
    ...(textOf(val('place')) ? { place: textOf(val('place')).slice(0, 60) } : {}),
    ...(going !== null ? { going: Math.max(0, Math.round(going)) } : {}),
    ...(progress !== null ? { progress: Math.max(0, Math.min(100, Math.round(progress))) } : {}),
    ...(st ? { status: st, ...(m.labels[st] ? { statusLabel: m.labels[st] } : {}) } : {}),
    ...(a !== null && b !== null ? { score: `${Math.round(a)}:${Math.round(b)}` } : {}),
    ...(place ? { link: ayaRecordLink({ web: place.web, workspace: m.workspace }, m.spec, String(r.id)) } : {}),
  };
  // What is read but not shown as it is: kept by the server, never sent.
  const extra: Partial<Record<FeedCol, string | number | boolean>> = {};
  for (const k of ['assignee', 'email', 'birthday', 'since', 'streak', 'elo', 'games', 'level', 'end', 'member'] as const) {
    const v = val(k);
    if (typeof v === 'string' && v.trim()) extra[k] = v.trim();
    else if (typeof v === 'number' || typeof v === 'boolean') extra[k] = v;
  }
  return { item, status: st, createdAt: textOf(r.createdAt), extra };
}

// ---- what is new ----------------------------------------------------------------------------------

/** What the office knows of one record of a feed (the table `busy_known`). */
export interface Known { id: string; state: string; item: BusyItem; /** When it was first seen in its state, ms (days in a stage). */ since: number; /** When it made an event, ms; 0 for none. */ eventAt: number }
/** Something a sync found: done (won, live), a move to another open stage, a new record. */
export type FeedEvent =
  | { type: 'done'; item: BusyItem }
  | { type: 'stage'; item: BusyItem; from: string; to: string }
  | { type: 'new'; item: BusyItem };

/**
 * What a read means against what the office knew: the rows to keep, the ids to forget, and the
 * events. `baseline`: the first read after a feed was switched on (or the office learned nothing
 * of it yet): everything is taken as it is and nothing is an event, so switching on floods
 * nothing. `full`: the read was the whole open list (transition), so a known open record missing
 * from it is no longer open. `baselineAt` (ms): a record created before it that comes up done
 * without the office having known it open is an old one somebody edited, not news.
 */
export function detect(m: FeedMapping, known: ReadonlyMap<string, Known>, read: ReadRecord[], o: { baseline: boolean; full: boolean; baselineAt: number; now: number }): { keep: Known[]; forget: string[]; events: FeedEvent[] } {
  const keep: Known[] = [], forget: string[] = [], events: FeedEvent[] = [];
  const seen = new Set<string>();
  for (const r of read) {
    const id = r.item.id;
    if (seen.has(id)) continue;
    seen.add(id);
    const prev = known.get(id);
    if (m.mode === 'created') {
      if (prev) { keep.push({ ...prev, item: r.item }); continue; }
      const fresh = !o.baseline && Date.parse(r.item.at) >= o.baselineAt - 60_000;
      if (fresh) events.push({ type: 'new', item: r.item });
      keep.push({ id, state: 'seen', item: r.item, since: o.now, eventAt: fresh ? o.now : 0 });
      continue;
    }
    const done = m.doneValues.includes(r.status), open = m.openValues.includes(r.status);
    if (done) {
      if (prev && m.doneValues.includes(prev.state)) { keep.push({ ...prev, item: r.item }); continue; }
      const created = Date.parse(r.createdAt);
      const fires = !o.baseline && (prev ? m.openValues.includes(prev.state) : Number.isFinite(created) && created >= o.baselineAt);
      if (fires) events.push({ type: 'done', item: r.item });
      keep.push({ id, state: r.status, item: r.item, since: o.now, eventAt: fires ? o.now : 0 });
    } else if (open) {
      const moved = !!prev && prev.state !== r.status && m.openValues.includes(prev.state);
      if (moved && !o.baseline) events.push({ type: 'stage', item: r.item, from: prev!.state, to: r.status });
      const since = prev && prev.state === r.status ? prev.since : o.now;
      keep.push({ id, state: r.status, item: { ...r.item, since: new Date(since).toISOString() }, since, eventAt: prev?.eventAt ?? 0 });
    } else if (prev) {
      // Lost, deleted from the stages, anything else: off the wall, no news.
      forget.push(id);
    }
  }
  if (o.full && m.mode === 'transition') for (const [id, k] of known) if (!seen.has(id) && m.openValues.includes(k.state)) forget.push(id);
  return { keep, forget, events };
}

/**
 * What a snapshot read means against what the office knew: every record it holds is kept (its state
 * is its status, else its progress); a record not known before is `new` (not on a baseline); a
 * known one missing from the read has `gone` (only when the read was complete: fewer than its limit
 * per page, which `full` says); a known one with another state `moved`.
 */
export type SnapshotEvent =
  | { type: 'new'; item: BusyItem; extra?: ReadRecord['extra'] }
  | { type: 'gone'; item: BusyItem; extra?: ReadRecord['extra']; from: string }
  | { type: 'moved'; item: BusyItem; extra?: ReadRecord['extra']; from: string; to: string };
export const stateOf = (r: ReadRecord): string => r.status || (r.item.progress !== undefined ? String(r.item.progress) : 'seen');
export function detectSnapshot(known: ReadonlyMap<string, Known>, read: ReadRecord[], o: { baseline: boolean; full: boolean; now: number }): { keep: Known[]; forget: string[]; events: SnapshotEvent[] } {
  const keep: Known[] = [], forget: string[] = [], events: SnapshotEvent[] = [];
  const seen = new Set<string>();
  for (const r of read) {
    const id = r.item.id;
    if (seen.has(id)) continue;
    seen.add(id);
    const prev = known.get(id), state = stateOf(r);
    const item = { ...r.item, ...(r.extra && Object.keys(r.extra).length ? { extra: r.extra } : {}) } as BusyItem;
    if (!prev) {
      if (!o.baseline) events.push({ type: 'new', item: r.item, extra: r.extra });
      keep.push({ id, state, item, since: o.now, eventAt: o.baseline ? 0 : o.now });
      continue;
    }
    if (prev.state !== state && !o.baseline) events.push({ type: 'moved', item: r.item, extra: r.extra, from: prev.state, to: state });
    keep.push({ id, state, item, since: prev.state === state ? prev.since : o.now, eventAt: prev.state !== state ? o.now : prev.eventAt });
  }
  if (o.full) for (const [id, k] of known) if (!seen.has(id)) {
    forget.push(id);
    if (!o.baseline) { const { extra, ...item } = k.item as BusyItem & { extra?: ReadRecord['extra'] }; events.push({ type: 'gone', item, extra, from: k.state }); }
  }
  return { keep, forget, events };
}

// ---- when to ask ------------------------------------------------------------------------------------

/** The tiers, as multiples of the hot interval (3 minutes): hot 3, warm 10, cold 60 minutes. */
export const BUSY_HOT_MS = 3 * 60_000;
export const TIER_FACTOR = { hot: 1, warm: 10 / 3, cold: 20 } as const;
export type Tier = keyof typeof TIER_FACTOR;
/** Which tier each feed's regular read is in; transition feeds also read their whole open list in the cold tier. */
export const FEED_TIER: Readonly<Record<BusyFeed, Tier>> = {
  deals: 'hot', signups: 'hot', leads: 'warm', campaigns: 'warm', orgs: 'warm',
  // The life of the office: what changes within minutes (a match, a ticket, a check-in) warm, the rest hourly.
  darts: 'warm', okr: 'warm', bugs: 'warm', tasks: 'warm', foosball: 'cold', foosballPlayers: 'cold', events: 'cold', sprints: 'cold', people: 'cold',
};
/** Requests one connection may send in an hour, unless BUSY_BUDGET says otherwise: well under what the tiers need for the presets. */
export const BUSY_BUDGET = 150;

/**
 * Whether the office reads Aya now: office hours of its time zone. `spec` is `always`, or days and
 * hours like `1-5 07-20` (Monday to Friday, 07:00 to 19:59), the default.
 */
export function inOfficeHours(at: number, timeZone: string, spec = '1-5 07-20'): boolean {
  if (spec.trim() === 'always') return true;
  const m = /^\s*([1-7])-([1-7])\s+(\d{1,2})-(\d{1,2})\s*$/.exec(spec);
  if (!m) return true;
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(at));
  const day = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(parts.find(p => p.type === 'weekday')?.value ?? '') + 1;
  const hour = Number(parts.find(p => p.type === 'hour')?.value ?? 0);
  return day >= Number(m[1]) && day <= Number(m[2]) && hour >= Number(m[3]) && hour < Number(m[4]);
}

/** The wall clock of a time zone at `at`, as if it were UTC, ms: its offset is that minus `at`. */
function wallClock(at: number, timeZone: string): { y: number; mo: number; d: number; asUtc: number } {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(at));
  const get = (t: string) => Number(parts.find(p => p.type === t)?.value ?? 0);
  const y = get('year'), mo = get('month'), d = get('day');
  return { y, mo, d, asUtc: Date.UTC(y, mo - 1, d, get('hour'), get('minute'), get('second')) };
}
/**
 * Midnight of the day `at` falls on in a time zone, ms. From the date of that zone, with the offset
 * that holds at midnight itself: right on a day the clocks change (23 or 25 hours long) too.
 */
export function startOfDay(at: number, timeZone: string): number {
  const { y, mo, d } = wallClock(at, timeZone), midnight = Date.UTC(y, mo - 1, d);
  let guess = midnight;
  for (let i = 0; i < 3; i++) {
    const w = wallClock(guess, timeZone), offset = w.asUtc - Math.floor(guess / 1000) * 1000;
    const next = midnight - offset;
    if (next === guess) break;
    guess = next;
  }
  // Where midnight does not exist (a change of the clocks at 0:00), the first moment of the day.
  while (wallClock(guess, timeZone).d !== d) guess += 3_600_000;
  return guess;
}

/** Requests within the last hour, per connection: a request is sent only while fewer than the budget went out. */
export class Budget {
  private sent = new Map<string, number[]>();
  constructor(private perHour: number, private now: () => number = Date.now) {}
  /** Takes `n` requests of the budget of a connection; false (and nothing taken) when they do not fit. */
  take(conn: string, n = 1): boolean {
    const t = this.now(), list = (this.sent.get(conn) ?? []).filter(x => t - x < 3_600_000);
    if (list.length + n > this.perHour) { this.sent.set(conn, list); return false; }
    for (let i = 0; i < n; i++) list.push(t);
    this.sent.set(conn, list);
    return true;
  }
  used(conn: string): number { const t = this.now(); return (this.sent.get(conn) ?? []).filter(x => t - x < 3_600_000).length; }
  forget(conn: string): void { this.sent.delete(conn); }
}
