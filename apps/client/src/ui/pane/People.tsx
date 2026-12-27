import { memo, useEffect, useRef, useState } from 'react';
import type { MemberRecord } from '@vo/shared';
import { compareNames } from '../../i18n/index.ts';
import { useLang, useT } from '../../i18n/start.ts';
import { alone, sections, sectionsKey, sectionsNow, teamOf, windowOf, type Section } from '../../model/people.ts';
import { office } from '../../net/office.ts';
import { useUi } from '../../store.ts';
import { Button, Icon, IconButton, PaneShell, Portrait, PresenceMark } from '../kit/index.ts';
import { copyAndSay } from '../links.tsx';
import { AYA_ICON, aboutLine, ayaToday, meetingLines, statusLabel, teamLabel } from '../people.tsx';
import type { ViewProps } from './Pane.tsx';
import { lineOf, listOf } from './paneModel.ts';
import { lookAt, useLead, usePaneWays } from './shared.tsx';
import { usePeople } from './watch.ts';

/** Heights of a heading and of a line of the list in pixels, as pane.css sets them: the long list counts with them. */
export const HEAD_H = 32, ROW_H = 48;

/** Whether the people who are not in are listed. Folded at first; kept while the page is open. */
let absentOpen = false;
/** The same for who left for the day ("Feierabend", docs/architecture/08-presence-end-of-day.md). */
let feierabendOpen = false;

/** Opens the Profil of someone and brings them into view on the map. */
export function openProfil(id: string): void { useUi.getState().set({ selected: id }); lookAt({ kind: 'member', id }); }

/**
 * One person. Their status is on the line as a mark with its name. A record is a new object
 * whenever something about the person changed, so the line is drawn again only then: that keeps a
 * list of a few hundred people quick while others walk.
 */
const PersonRow = memo(function PersonRow({ m, self, selected, meeting, about }: { m: MemberRecord; self: boolean; selected: boolean; meeting: string; about: string }) {
  const t = useT();
  const text = (
    <>
      <span className="vo-pane-face"><Portrait outfit={m.outfit} size={32} absent={!m.online} /><PresenceMark status={m.online ? m.status : 'offline'} meeting={!!meeting} feierabend={m.off === 'feierabend'} /></span>
      <span className="vo-rowitem-text">
        <span className="vo-rowitem-title">{self ? t('people.you', { name: m.name }) : m.name}{m.handRaised && <span className="vo-pane-hand"><Icon name="hand" size={16} /><span className="vo-sr">{t('people.hand')}</span></span>}{m.aya && <span className="vo-pane-aya" data-testid="row-aya" data-kind={m.aya.kind} title={ayaToday(m.aya)}><Icon name={AYA_ICON[m.aya.kind]} size={16} /><span className="vo-sr">{ayaToday(m.aya)}</span></span>}</span>
        <span className="vo-rowitem-meta" data-testid={meeting ? 'row-meeting' : undefined}>{meeting || about}</span>
        <span className="vo-sr">{t('people.statusOf', { status: statusLabel(m.online ? m.status : m.off === 'feierabend' ? 'feierabend' : 'offline') })}</span>
      </span>
    </>
  );
  // The own line opens nothing: it is a line, not a button.
  if (self) return <div className="vo-rowitem vo-pane-person" data-testid="person-row" data-member={m.id} title={m.name}>{text}</div>;
  return (
    <div className={`vo-rowitem vo-rowitem--press vo-pane-person${selected ? ' is-selected' : ''}`} data-member={m.id}>
      <button type="button" className="vo-rowitem-main" data-testid="person-row" title={m.name} aria-haspopup="dialog" aria-expanded={selected} onClick={() => openProfil(m.id)}>{text}</button>
      {m.online && <span className="vo-rowitem-trailing vo-pane-reveal"><IconButton icon="walk" label={t('places.walk.label', { name: m.name })} data-testid="person-walk" onClick={() => office.act('move.toMember', { memberId: m.id })} /></span>}
    </div>
  );
}, (a, b) => a.self === b.self && a.selected === b.selected && a.meeting === b.meeting && a.about === b.about && (a.m === b.m || sameOnLine(a.m, b.m)));

/** Whether two records of a person read the same on their line: where they stand is in `about` already, as the name of the place. */
function sameOnLine(a: MemberRecord, b: MemberRecord): boolean {
  return a.id === b.id && a.name === b.name && a.online === b.online && a.status === b.status && a.handRaised === b.handRaised && a.outfit === b.outfit && a.aya?.kind === b.aya?.kind && a.aya?.location === b.aya?.location && a.joined === b.joined && a.off === b.off;
}

/** The people who stand with the person: their conversation, and whoever is in the same room. */
function nearIds(): Set<string> {
  const out = new Set<string>(office.myGroup()?.memberIds ?? []);
  const room = office.roomOf(office.me);
  if (room) for (const m of office.mirror.members()) if (m.online && !m.waiting && office.roomOf(m)?.id === room.id) out.add(m.id);
  out.delete(office.selfId);
  return out;
}

/**
 * Everyone, as the map shows them by light: who waits to be let in, who stands with you, who is in
 * the office, who is not. A long list is drawn in part; every line says where it stands in it.
 */
export function People({ tabs }: ViewProps) {
  const ways = usePaneWays();
  usePeople();
  const t = useT();
  const lang = useLang();
  const lead = useLead();
  const permissions = useUi(s => s.permissions);
  const selected = useUi(s => s.selected);
  const meetingEvents = useUi(s => s.meetingEvents);
  const byTeam = useUi(s => s.rosterByTeam);
  const [query, setQuery] = useState('');
  const [showAbsent, setShowAbsent] = useState(absentOpen);
  const [showFeierabend, setShowFeierabend] = useState(feierabendOpen);
  const [scroll, setScroll] = useState({ top: 0, height: 600, offset: 0 });
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const scroller = () => list.current?.closest<HTMLElement>('.vo-paneshell-body') ?? null;

  const q = query.trim();
  const members = office.mirror.members();
  const areas = office.layout?.areas ?? [];
  const near = nearIds();
  // Sorted again only when something that decides the order changed (`sectionsKey`): not for a step of anyone.
  const order = useRef<{ key: string; groups: Section<MemberRecord>[] } | null>(null);
  const key = `${lang}|${byTeam}|${office.selfId}|${q}|${areas.length}|${[...near].sort().join(',')}|${sectionsKey(members, query)}`;
  const groups = order.current?.key === key
    ? sectionsNow(order.current.groups, id => office.mirror.member(id))
    : sections(members, { query, areas, selfId: office.selfId, byTeam, near, label: teamLabel, presence: { present: t('people.present'), absent: t('people.absent'), near: t('people.near'), feierabend: t('people.feierabend') }, compare: compareNames });
  order.current = { key, groups };
  const waiting = members.filter(m => m.waiting && m.id !== office.selfId);
  const online = members.filter(m => m.online && !m.waiting).length;
  const lonely = !q && alone(members, office.selfId);
  const meeting = meetingLines(meetingEvents);
  // Who is not in is folded away until asked for; a search looks at everyone.
  const folded = (g: Section<MemberRecord>) => ((g.kind === 'absent' && !showAbsent) || (g.kind === 'feierabend' && !showFeierabend)) && !q;

  // The list as lines of two kinds, so a long one can be drawn in part.
  const lines = groups.flatMap(g => [{ head: g } as const, ...(folded(g) ? [] : g.people.map((m, i) => ({ m, of: g, at: i + 1 }) as const))]);
  const heights = lines.map(l => ('head' in l ? HEAD_H : ROW_H));
  const view = windowOf(heights, scroll.top - scroll.offset, scroll.height);
  const measure = () => {
    const el = scroller();
    if (!el || !list.current) return;
    // Where the lines begin inside what scrolls: the field and the buttons above them scroll along.
    const offset = Math.round(list.current.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop);
    setScroll(s => (s.top === el.scrollTop && s.height === el.clientHeight && s.offset === offset ? s : { top: el.scrollTop, height: el.clientHeight, offset }));
  };
  useEffect(measure, [lines.length]);
  useEffect(() => {
    const el = scroller();
    if (!el) return;
    el.addEventListener('scroll', measure, { passive: true });
    const seen = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    seen?.observe(el);
    return () => { el.removeEventListener('scroll', measure); seen?.disconnect(); };
  }, []);
  // The lines in view, as headings and the stretches of people under them.
  type Part = (typeof groups)[number];
  const parts: ({ head: Part } | { of: Part; rows: { m: MemberRecord; at: number }[] })[] = [];
  for (const l of lines.slice(view.start, view.end)) {
    if ('head' in l) { parts.push(l); continue; }
    const last = parts[parts.length - 1];
    if (last && 'rows' in last && last.of === l.of) last.rows.push(l); else parts.push({ of: l.of, rows: [l] });
  }

  const first = groups.find(g => !folded(g))?.people[0];
  const canInvite = permissions.includes('admin.guests');
  const toggleAbsent = () => { absentOpen = !showAbsent; setShowAbsent(absentOpen); };
  const toggleFeierabend = () => { feierabendOpen = !showFeierabend; setShowFeierabend(feierabendOpen); };
  const count = (g: Part) => (g.kind === 'team' ? t('people.team.count', { online: g.online, total: g.people.length }) : t('people.section.count', { count: g.people.length }));
  return (
    <PaneShell title={t('people.title')} {...ways} tabs={tabs} testid="pane-people">
      <div className="vo-pane-tools">
        <input
          ref={field} className="vo-input" type="search" placeholder={t('people.search')} aria-label={t('people.search.label')} data-testid="people-search" value={query} onChange={e => setQuery(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Escape' && query) { e.stopPropagation(); setQuery(''); }
            if (e.key === 'Enter' && q && first && first.id !== office.selfId) openProfil(first.id);
          }}
        />
        <div className="vo-pane-toolrow">
          <span className="vo-pane-count" data-testid="present-count">{t('people.here', { count: online })}</span>
          {/* How the list is laid out: who is in first (the usual way), or by team. A switch that says which it is. */}
          <Button size="s" variant="quiet" data-testid="roster-by-team" aria-pressed={byTeam} className={byTeam ? 'is-on' : undefined} onClick={() => useUi.getState().set({ rosterByTeam: !byTeam })}>{t('people.byTeam')}</Button>
          {canInvite && <Button size="s" variant="quiet" icon="guest" data-testid="people-invite" aria-haspopup="dialog" onClick={() => useUi.getState().openFull('invites')}>{t('people.invite')}</Button>}
        </div>
      </div>
      {q && groups.length === 0 && (
        <div className="vo-pane-empty" role="status" data-testid="search-empty">
          <p><b>{t('people.search.none', { query: q })}</b></p>
          <p>{t('people.search.hint')}</p>
          <Button size="s" onClick={() => { setQuery(''); field.current?.focus(); }}>{t('people.search.clear')}</Button>
        </div>
      )}
      {waiting.length > 0 && canInvite && (
        <section aria-labelledby="vo-people-waiting">
          <h3 className="vo-pane-head" id="vo-people-waiting">{t('people.waiting')}<span aria-hidden="true">{waiting.length}</span></h3>
          {waiting.map((m, i) => (
            <div className="vo-rowitem" key={m.id} data-testid="waiting-row">
              <span className="vo-rowitem-text"><span className="vo-rowitem-title" title={m.name}>{m.name}</span><span className="vo-rowitem-meta">{t('role.guest')}</span></span>
              <span className="vo-rowitem-trailing">
                <Button size="s" variant={i === 0 ? lead : 'outline'} aria-label={t('people.admit.label', { name: m.name })} onClick={() => office.act('guest.admit', { memberId: m.id })}>{t('people.admit')}</Button>
                <Button size="s" variant="quiet" aria-label={t('people.decline.label', { name: m.name })} onClick={() => office.act('guest.deny', { memberId: m.id })}>{t('people.decline')}</Button>
              </span>
            </div>
          ))}
        </section>
      )}
      {lonely && (
        <div className="vo-pane-empty" data-testid="alone">
          <p><b>{t('people.alone.title')}</b></p>
          <p>{canInvite ? t('people.alone.hintInvite') : t('people.alone.hint')}</p>
          <Button size="s" icon="link" onClick={() => void copyAndSay(`${location.origin}/`)}>{t('people.alone.copy')}</Button>
        </div>
      )}
      <div ref={list} className="vo-pane-lines" data-testid="roster-lines" data-total={lines.length}>
        <div data-testid="people-list">
          {view.before > 0 && <div style={{ height: view.before }} aria-hidden="true" />}
          {parts.map(part => ('head' in part
            ? (
              <h3 className={`vo-pane-head${part.head.kind === 'near' ? ' vo-pane-head--here' : ''}`} key={`h:${part.head.key}`} data-section={part.head.kind}>
                {part.head.kind === 'absent' && !q
                  ? <button type="button" className="vo-pane-fold" data-testid="absent-toggle" aria-expanded={showAbsent} title={showAbsent ? t('common.hide') : undefined} onClick={toggleAbsent}><Icon name={showAbsent ? 'chevron-down' : 'next'} size={16} />{part.head.label}</button>
                  : part.head.kind === 'feierabend' && !q
                    ? <button type="button" className="vo-pane-fold" data-testid="feierabend-toggle" aria-expanded={showFeierabend} title={showFeierabend ? t('common.hide') : undefined} onClick={toggleFeierabend}><Icon name={showFeierabend ? 'chevron-down' : 'next'} size={16} /><Icon name="sunset" size={16} />{part.head.label}</button>
                    : part.head.label}
                {part.head.kind === 'team' ? <span aria-hidden="true">{part.head.online} / {part.head.people.length}</span> : <span aria-hidden="true">{part.head.people.length}</span>}
                {/* The number in words, for a screen reader: text nobody sees, since a label on a span without a role is not read everywhere. */}
                <span className="vo-sr" data-testid="section-count">, {count(part.head)}</span>
              </h3>
            )
            // Each section is a list by the name of its heading. Only the lines in view are on the page,
            // so every line says where it stands and how long the list really is.
            : (
              <div {...listOf(part.of.label)} key={`l:${part.of.key}`}>
                {part.rows.map(({ m, at }) => (
                  <div {...lineOf(at, part.of.people.length)} key={m.id}>
                    {/* Someone who is not in has nothing to say about where they are: their team is said instead. */}
                    <PersonRow m={m} self={m.id === office.selfId} selected={selected === m.id} meeting={meeting(m)} about={!byTeam && !m.online && m.off !== 'feierabend' && !m.statusText && m.joined !== false ? teamLabel(teamOf(m, areas)) : aboutLine(m)} />
                  </div>
                ))}
              </div>
            )))}
          {view.after > 0 && <div style={{ height: view.after }} aria-hidden="true" />}
        </div>
      </div>
    </PaneShell>
  );
}
