/**
 * The feeds of the busy office without a network: presets, checking a mapping, the queries (run
 * against the stand-in's own filter, so they mean what they say), reading a record, what is news
 * (baseline, transitions, old records edited), office hours and the request budget.
 */
import { describe, expect, it } from 'vitest';
import {
  DEMO_ORG, BLANK_MAPPING, Budget, FEED_PRESETS, EXAMPLE_ORG, changedQuery, createdQuery, defaultMappings, detect, domainOf, fromPreset,
  inOfficeHours, mappingReady, openQuery, ownPart, presetsFor, readMapping, readRecord, snake, startOfDay, withPresets, type FeedMapping, type Known,
} from './busy-feeds.ts';
import { answer, type MockAyaRecord } from './mock-aya.ts';

const deals = fromPreset('example.deals')!;
const signups = fromPreset('demo.signups')!;
const place = { web: 'https://app.hey-aya.ai' };
const rec = (id: string, values: Record<string, unknown>, createdAt = '2026-12-01T08:00:00.000Z', updatedAt = createdAt, more: Record<string, unknown> = {}): MockAyaRecord => ({ id, createdAt, updatedAt, values, ...more });

describe('presets', () => {
  it('has a complete mapping for each feed of both organisations, and new connections start with those of their organisation, on', () => {
    for (const p of FEED_PRESETS) expect(mappingReady({ ...p.mapping, on: true, preset: p.id }), p.id).toBe(true);
    expect(Object.keys(defaultMappings(EXAMPLE_ORG)).sort()).toEqual(['bugs', 'campaigns', 'darts', 'deals', 'events', 'foosball', 'foosballPlayers', 'leads', 'okr', 'people']);
    expect(Object.keys(defaultMappings(DEMO_ORG)).sort()).toEqual(['bugs', 'campaigns', 'deals', 'orgs', 'people', 'signups', 'sprints', 'tasks']);
    expect(defaultMappings('someone-else')).toEqual({});
    // Everything on, except what ships off: Example Co's bugs (no assignee; Demo Org's tickets are the default).
    expect(Object.entries(defaultMappings(EXAMPLE_ORG)).filter(([, m]) => !m!.on).map(([f]) => f)).toEqual(['bugs']);
    expect(presetsFor('deals', DEMO_ORG)[0].id).toBe('demo.deals');
  });
  it('reads Example Co deals through the CRM and tells a win by the status closedWon, Aya deals by stage won', () => {
    expect(deals).toMatchObject({ workspace: 'wsexamplecrm', spec: 'crmDeals', mode: 'transition', statusBrick: 'dealStage', doneValues: ['closedWon'] });
    expect(fromPreset('demo.deals')).toMatchObject({ workspace: 'wsdemocrm', spec: 'salesDeals', statusBrick: 'stage', doneValues: ['won'], openValues: ['discovery', 'qualifiedLead', 'proposal', 'partnerHandoff'] });
    expect(fromPreset('demo.orgs')).toMatchObject({ spec: 'signupOrgs', timeBrick: 'createdAt', workspace: 'wsdemocrm' });
  });
});

describe('checking a mapping', () => {
  it('takes a preset and changes on top of it', () => {
    const m = readMapping({ preset: 'example.leads', on: true, subCol: '' }) as FeedMapping;
    expect(m).toMatchObject({ preset: 'example.leads', on: true, spec: 'webLeads', subCol: '' });
  });
  it('refuses what cannot be right, and a mapping that is on without what it needs', () => {
    expect(readMapping({ preset: 'nope' })).toBe('bad_preset');
    expect(readMapping({ workspace: 'w-s' })).toBe('bad_workspace');
    expect(readMapping({ spec: 'a b' })).toBe('bad_spec');
    expect(readMapping({ statusBrick: '1x' })).toBe('bad_field');
    expect(readMapping({ doneValues: ['ok', 'not/ok'] })).toBe('bad_values');
    expect(readMapping({ filters: [{ brick: 'kind', comparator: 'like', value: 'x' }] })).toBe('bad_filter');
    expect(readMapping({ on: true })).toBe('mapping_incomplete');
    expect(readMapping({ on: true, workspace: 'ws1', spec: 'crmDeals', mode: 'transition', statusBrick: 'status' })).toBe('mapping_incomplete');
    expect(readMapping({ on: true, workspace: 'ws1', spec: 'crmDeals', mode: 'transition', statusBrick: 'status', doneValues: 'won, closed' })).toMatchObject({ doneValues: ['won', 'closed'] });
  });
});

describe('queries', () => {
  const list: MockAyaRecord[] = [
    rec('d1', { deal_stage__value: 'closedWon' }, '2026-12-01T08:00:00.000Z', '2026-12-25T09:00:00.000Z'),
    rec('d2', { deal_stage__value: 'workshop' }, '2026-12-01T08:00:00.000Z', '2026-12-20T09:00:00.000Z'),
    rec('d3', { deal_stage__value: 'lost' }, '2026-12-01T08:00:00.000Z', '2026-12-25T10:00:00.000Z'),
  ];
  it('asks for what changed since a moment, newest first, whatever the status (a lost deal leaves the wall)', () => {
    expect(answer(list, changedQuery(deals, '2026-12-25T00:00:00.000Z')).map(r => r.id)).toEqual(['d3', 'd1']);
  });
  it('asks for every open deal', () => {
    expect(answer(list, openQuery(deals)).map(r => r.id)).toEqual(['d2']);
  });
  it('asks for sign-ups since a moment, people only, no colleagues, no test accounts', () => {
    const users = [
      rec('u1', { registered_at__value: '2026-12-25T09:00:00.000Z', kind__value: 'person', is_internal__value: false, is_test_account__value: null }),
      rec('u2', { registered_at__value: '2026-12-25T09:10:00.000Z', kind__value: 'person', is_internal__value: true, is_test_account__value: false }),
      rec('u3', { registered_at__value: '2026-12-25T09:20:00.000Z', kind__value: 'shareLink', is_internal__value: false, is_test_account__value: false }),
      rec('u4', { registered_at__value: '2026-12-25T09:30:00.000Z', kind__value: 'person', is_internal__value: false, is_test_account__value: true }),
      rec('u5', { registered_at__value: '2026-12-24T09:30:00.000Z', kind__value: 'person', is_internal__value: false, is_test_account__value: false }),
    ];
    expect(answer(users, createdQuery(signups, '2026-12-25T00:00:00.000Z')).map(r => r.id)).toEqual(['u1']);
  });
  it('names bricks in camelCase and reads columns in snake case', () => {
    expect(snake('dealStage')).toBe('deal_stage');
    expect(JSON.stringify(openQuery(deals))).not.toContain('dateExpression');
  });
});

describe('reading a record', () => {
  it('reads title, customer and stage, links the record, and never an amount', () => {
    const r = readRecord(rec('d2', { headline__value: 'Rollout', customer__computed_title: 'Northwind', deal_stage__value: 'workshop', monetary_value__value: 50000 }), deals, 'deals', 'c1', place)!;
    expect(r.item).toEqual({ id: 'd2', conn: 'c1', feed: 'deals', title: 'Rollout', sub: 'Northwind', stage: 'workshop', at: '2026-12-01T08:00:00.000Z', link: 'https://app.hey-aya.ai/workspace/wsexamplecrm/record/crmDeals/d2' });
    expect(JSON.stringify(r)).not.toContain('50000');
  });
  it('falls back to the computed title, and of an address keeps the domain only', () => {
    expect(readRecord(rec('d', { customer__computed_title: 'X' }, undefined, undefined, { computedTitle: 'X - Y' }), deals, 'deals', 'c', null)!.item.title).toBe('X - Y');
    const u = readRecord(rec('u', { email__value: 'Ada.Lovelace@Example.TEST', registered_at__value: '2026-12-25T09:00:00.000Z' }), signups, 'signups', 'c', null)!;
    expect(u.item.title).toBe('example.test');
    expect(JSON.stringify(u)).not.toMatch(/ada/i);
    expect(domainOf('nobody')).toBe('');
  });
});

describe('what is news', () => {
  const now = Date.parse('2026-12-25T10:00:00.000Z'), baselineAt = Date.parse('2026-12-25T08:00:00.000Z');
  const read = (id: string, status: string, createdAt = '2026-11-01T08:00:00.000Z') => ({ item: { id, conn: 'c', feed: 'deals' as const, title: id, at: '2026-12-25T09:00:00.000Z' }, status, createdAt });
  const known = (rows: [string, string][]) => new Map<string, Known>(rows.map(([id, state]) => [id, { id, state, item: { id, conn: 'c', feed: 'deals', title: id, at: '' }, since: 0, eventAt: 0 }]));

  it('announces nothing at the baseline, whatever it reads', () => {
    const r = detect(deals, new Map(), [read('a', 'workshop'), read('b', 'closedWon')], { baseline: true, full: true, baselineAt: now, now });
    expect(r.events).toEqual([]);
    expect(r.keep.map(k => [k.id, k.state])).toEqual([['a', 'workshop'], ['b', 'closedWon']]);
  });
  it('announces a win once: an open deal that is now won', () => {
    const r = detect(deals, known([['a', 'workshop']]), [read('a', 'closedWon')], { baseline: false, full: false, baselineAt, now });
    expect(r.events).toEqual([{ type: 'done', item: expect.objectContaining({ id: 'a' }) }]);
    expect(r.keep[0]).toMatchObject({ state: 'closedWon', eventAt: now });
    const again = detect(deals, new Map(r.keep.map(k => [k.id, k])), [read('a', 'closedWon')], { baseline: false, full: false, baselineAt, now });
    expect(again.events).toEqual([]);
  });
  it('takes an old won deal somebody edited for no news, and a deal made after the baseline and won at once for one', () => {
    expect(detect(deals, new Map(), [read('old', 'closedWon')], { baseline: false, full: false, baselineAt, now }).events).toEqual([]);
    expect(detect(deals, new Map(), [read('new', 'closedWon', '2026-12-25T09:30:00.000Z')], { baseline: false, full: false, baselineAt, now }).events).toHaveLength(1);
  });
  it('tells a move to another stage, keeps since when a deal is in its stage, and takes a lost deal off the wall', () => {
    const k = known([['a', 'demoBooked'], ['b', 'workshop'], ['c', 'workshop']]);
    k.get('b')!.since = 123;
    const r = detect(deals, k, [read('a', 'offerSent'), read('b', 'workshop'), read('c', 'lost')], { baseline: false, full: false, baselineAt, now });
    expect(r.events).toEqual([{ type: 'stage', item: expect.objectContaining({ id: 'a' }), from: 'demoBooked', to: 'offerSent' }]);
    expect(r.keep.find(x => x.id === 'b')!.since).toBe(123);
    expect(r.forget).toEqual(['c']);
  });
  it('after a full read, forgets an open deal that is no longer listed', () => {
    const r = detect(deals, known([['a', 'workshop'], ['gone', 'workshop']]), [read('a', 'workshop')], { baseline: false, full: true, baselineAt, now });
    expect(r.forget).toEqual(['gone']);
  });
  it('announces each new record of a created feed once, and none older than the baseline', () => {
    const m: FeedMapping = { ...signups };
    const one = { item: { id: 'u1', conn: 'c', feed: 'signups' as const, title: 'x.test', at: '2026-12-25T09:59:00.000Z' }, status: '', createdAt: '' };
    const old = { item: { id: 'u0', conn: 'c', feed: 'signups' as const, title: 'y.test', at: '2026-12-25T06:00:00.000Z' }, status: '', createdAt: '' };
    const r = detect(m, new Map(), [one, old], { baseline: false, full: false, baselineAt, now });
    expect(r.events.map(e => e.item.id)).toEqual(['u1']);
    expect(detect(m, new Map(r.keep.map(k => [k.id, k])), [one], { baseline: false, full: false, baselineAt, now }).events).toEqual([]);
  });
});

describe('when to ask', () => {
  it('reads in office hours of the office time zone only, unless always', () => {
    // Friday 2026-12-25, 09:00 in Berlin.
    expect(inOfficeHours(Date.parse('2026-12-25T08:00:00Z'), 'Europe/Berlin')).toBe(true);
    expect(inOfficeHours(Date.parse('2026-12-25T05:00:00Z'), 'Europe/Berlin')).toBe(false);
    expect(inOfficeHours(Date.parse('2026-12-25T19:30:00Z'), 'Europe/Berlin')).toBe(false);
    expect(inOfficeHours(Date.parse('2026-12-26T10:00:00Z'), 'Europe/Berlin')).toBe(false);
    expect(inOfficeHours(Date.parse('2026-12-26T10:00:00Z'), 'Europe/Berlin', 'always')).toBe(true);
    expect(inOfficeHours(Date.parse('2026-12-26T10:00:00Z'), 'Europe/Berlin', '1-7 00-24')).toBe(true);
  });
  it('knows midnight of the office', () => {
    expect(new Date(startOfDay(Date.parse('2026-12-25T10:30:00Z'), 'Europe/Berlin')).toISOString()).toBe('2026-12-24T23:00:00.000Z');
  });
  it('keeps to the budget of requests per connection and hour', () => {
    let t = 0;
    const b = new Budget(3, () => t);
    expect([b.take('a'), b.take('a'), b.take('a'), b.take('a')]).toEqual([true, true, true, false]);
    expect(b.take('b')).toBe(true);
    t = 3_600_001;
    expect(b.take('a')).toBe(true);
    expect(b.used('a')).toBe(1);
  });
  it('a blank mapping is not ready', () => { expect(mappingReady(BLANK_MAPPING)).toBe(false); });
});

describe('names that are no names', () => {
  const leads = fromPreset('example.leads')!, orgs = fromPreset('demo.orgs')!;
  it('names a lead by its company, never by the person, and a lead without one as a private person; its source by its label', () => {
    const named = readRecord(rec('l1', { organisation__value: 'Acme', lead_source__value: 'contactForm' }, undefined, undefined, { computedTitle: 'Anna Schmidt' }), leads, 'leads', 'c', place)!;
    expect(named.item).toMatchObject({ title: 'Acme', sub: 'Contact form', subOption: 'contactForm' });
    // The options of the list as the Aya schema names them.
    const source = (v: string) => readRecord(rec('l', { organisation__value: 'Acme', lead_source__value: v }), leads, 'leads', 'c', place)!.item;
    expect(['signup', 'calculator', 'partner', 'other'].map(v => source(v).sub)).toEqual(['Sign-up', 'Calculator', 'Partner', 'Other']);
    expect(named.item.individual).toBeUndefined();
    const anon = readRecord(rec('l2', { lead_source__value: 'x7k2q9' }, undefined, undefined, { computedTitle: 'Bert Bauer' }), leads, 'leads', 'c', place)!;
    expect(anon.item).toMatchObject({ title: '', individual: true });
    expect(anon.item.sub).toBeUndefined();
    expect(JSON.stringify(anon)).not.toContain('Bauer');
  });
  it('takes a sign-up from a free mail domain for a private person', () => {
    for (const mail of ['a@gmail.com', 'b@web.de', 'c@gmx.net', 'd@gmx.de', 'e@outlook.com', 'f@hotmail.de', 'g@yahoo.co.uk', 'h@icloud.com', 'i@t-online.de']) {
      expect(readRecord(rec('s', { email__value: mail }), signups, 'signups', 'c', place)!.item, mail).toMatchObject({ title: '', individual: true });
    }
    expect(readRecord(rec('s', { email__value: 'x@firma.de' }), signups, 'signups', 'c', place)!.item).toMatchObject({ title: 'firma.de' });
  });
  it('takes a free organisation named like a person for one, and a company for a company', () => {
    const org = (name: string, plan: string) => readRecord(rec('o', { tier__value: plan, created_at__value: '2026-12-01T08:00:00.000Z' }, undefined, undefined, { computedTitle: name }), orgs, 'orgs', 'c', place)!.item;
    expect(org('Max Mustermann', 'free')).toMatchObject({ title: '', individual: true });
    expect(org("Maria's workspace", '')).toMatchObject({ title: '', individual: true });
    expect(org('Max Mustermann', 'business').title).toBe('Max Mustermann');
    expect(org('Nordwerk GmbH', 'free').title).toBe('Nordwerk GmbH');
    expect(org('Initech', 'free').title).toBe('Initech');
  });
  it('refuses a column of an amount as title or second line', () => {
    for (const col of ['monetary_value__value', 'amount__value', 'umsatz__value', 'arr__value', 'deal_price__value']) {
      expect(readMapping({ titleCol: col }, deals), col).toBe('bad_field');
      expect(readMapping({ subCol: col }, deals), col).toBe('bad_field');
    }
    expect(typeof readMapping({ subCol: 'customer__computed_title' }, deals)).toBe('object');
  });
  it('ships the content-marketing preset of Demo Org off', () => {
    expect(defaultMappings(DEMO_ORG).campaigns!.on).toBe(false);
    expect(defaultMappings(DEMO_ORG).orgs!.on).toBe(true);
    expect(fromPreset('demo.campaigns')!.on).toBe(true);
  });
});

describe('the start of a day across a change of the clocks', () => {
  it('is local midnight on the days of 23 and 25 hours, also late in the day', () => {
    const at = (iso: string) => new Date(startOfDay(Date.parse(iso), 'Europe/Berlin')).toISOString();
    // 29 March 2026: clocks go forward at 2:00; midnight was still winter time.
    expect(at('2026-03-29T20:00:00Z')).toBe('2026-03-28T23:00:00.000Z');
    expect(at('2026-03-29T00:30:00Z')).toBe('2026-03-28T23:00:00.000Z');
    // 25 October 2026: back at 3:00; midnight was summer time.
    expect(at('2026-10-25T21:00:00Z')).toBe('2026-10-24T22:00:00.000Z');
    expect(at('2026-10-26T05:00:00Z')).toBe('2026-10-25T23:00:00.000Z');
    expect(new Date(startOfDay(Date.parse('2026-06-01T12:00:00Z'), 'UTC')).toISOString()).toBe('2026-06-01T00:00:00.000Z');
  });
});

describe('what is saved of a mapping', () => {
  it('keeps only the edited feed, and of it only what differs from its preset: a fix of a preset still reaches it', () => {
    const leads = { ...fromPreset('example.leads')!, on: false };
    const own = ownPart(leads);
    expect(own).toEqual({ preset: 'example.leads', on: false });
    // An old leads preset saved as a whole would have kept the name of the person; only the switch is saved, so the company is read.
    const all = withPresets({ leads: own }, EXAMPLE_ORG);
    expect(all.leads).toMatchObject({ on: false, titleCol: 'organisation__value', titleFallback: false });
    expect(all.deals).toEqual({ ...fromPreset('example.deals')!, on: true });
    // A field an owner did change stays theirs.
    expect(withPresets({ leads: ownPart({ ...leads, subCol: 'campaign__value' }) }, EXAMPLE_ORG).leads.subCol).toBe('campaign__value');
    // A mapping set by hand keeps everything.
    const hand = { ...BLANK_MAPPING, on: true, workspace: 'w', spec: 's', timeBrick: 'system.createdAt' };
    expect(withPresets({ leads: ownPart(hand) }, EXAMPLE_ORG).leads).toEqual(hand);
    // Off presets stay off when nobody edits them; on when an owner switched them on.
    expect(withPresets({}, DEMO_ORG).campaigns!.on).toBe(false);
    expect(withPresets({ campaigns: ownPart({ ...fromPreset('demo.campaigns')!, on: true }) }, DEMO_ORG).campaigns.on).toBe(true);
  });
});
