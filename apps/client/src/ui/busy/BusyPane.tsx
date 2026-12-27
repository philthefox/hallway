import type { BusyIcon, BusyItem, BusyLeader, BusyLine, BusyRecord } from '@vo/shared';
import { fictional } from '../../model/demo.ts';
import { formatTime, say } from '../../i18n/index.ts';
import { useT } from '../../i18n/start.ts';
import { dayOf, daysIn, itemKind, itemSub, itemTitle, lineText } from '../../model/busy.ts';
import { office } from '../../net/office.ts';
import { inTeamsClick } from '../../net/teamsHost.ts';
import { worldThemeFor } from '../../render/palette.ts';
import { busyImage } from '../../render/world/busy.ts';
import { useOffice, useUi, type BusyWhat } from '../../store.ts';
import { PaneShell } from '../kit/index.ts';
import type { ViewProps } from '../pane/Pane.tsx';
import { usePaneWays } from '../pane/shared.tsx';

/** The record of the busy office as the page has it; null for guests, and while Aya is off. */
export const useBusy = (): BusyRecord | null => useOffice(() => office.mirror.confirmed.get('busy', 'main') ?? null);

/** What the busy office says of a member on their card: a birthday today, or new in the team. Empty for guests and while it is off. */
export function useBusyLife(memberId: string): string {
  const t = useT();
  const r = useBusy();
  if (!r) return '';
  if (r.on.birthday && r.people?.birthday.includes(memberId)) return t('busy.card.birthday');
  if (r.on.welcome && r.people?.welcome.includes(memberId)) return t('busy.card.welcome');
  return '';
}

const icons = new Map<string, string>();
/** The 9 x 9 icon of a kind of news, as the ticker and the cards show it. */
export function BusyIconImg({ icon }: { icon: BusyIcon }) {
  const theme = worldThemeFor(useUi(s => s.theme));
  const key = `${icon}:${theme}`;
  let url = icons.get(key);
  if (!url) { try { url = busyImage('ticker-icon', icon, 0, theme).toDataURL(); } catch { url = ''; } icons.set(key, url); }
  return url ? <img className="vo-busy-icon" src={url} alt="" width={18} height={18} /> : null;
}

/** A link into Aya, the same in every card and list: only to the web. */
export function OpenInAya({ item, size = 's' }: { item: BusyItem; size?: 's' | 'm' }) {
  const t = useT();
  if (!item.link || !/^https?:\/\//.test(item.link)) return null;
  return (
    <a className={`vo-btn vo-btn--${size}`} href={item.link} target="_blank" rel="noopener noreferrer" data-testid="busy-open" aria-label={t('busy.open.label', { title: itemTitle(item, say) })} onClick={inTeamsClick(item.link)}>
      {t('busy.open')}
    </a>
  );
}

const ICON_OF: Record<BusyItem['feed'], BusyIcon> = {
  deals: 'deal', leads: 'lead', campaigns: 'campaign', orgs: 'org', signups: 'signup',
  darts: 'darts', foosball: 'foosball', foosballPlayers: 'foosball', events: 'event', okr: 'okr', bugs: 'bug', sprints: 'task', tasks: 'task', people: 'welcome',
};
/** The second line of a thing of the office's life: when and where an event is and who goes, a key result's progress, a match's score. */
function lifeExtra(item: BusyItem): string | undefined {
  const t = say;
  if (item.feed === 'events') return [item.start ? `${dayOf(item.start)} ${formatTime(item.start)}` : '', fictional(item.place ?? '', t), item.going !== undefined ? t('busy.event.going', { count: item.going }) : ''].filter(Boolean).join(' · ') || undefined;
  if (item.feed === 'okr') return t('busy.okr.progress', { n: item.progress ?? 0 });
  if (item.feed === 'foosball' || item.feed === 'darts') return item.score || undefined;
  return undefined;
}
/** A voluntary leaderboard: name and score, the first with a crown. */
function Leaders({ leaders }: { leaders: BusyLeader[] }) {
  const t = useT();
  if (!leaders.length) return <p className="vo-pane-note">{t('busy.leaders.empty')}</p>;
  return (
    <ol className="vo-busy-list vo-busy-leaders" data-testid="busy-leaders">
      {leaders.map((l, i) => <li key={`${l.name}:${i}`} className="vo-pane-entry" data-testid="busy-leader"><span className="vo-pane-entry-text"><b>{i + 1}. {l.name}</b><span>{Math.round(l.score)}</span></span></li>)}
    </ol>
  );
}
const open = (item: BusyItem, line?: BusyLine) => useUi.getState().openPane({ kind: 'busyItem', item, line });

/** A line of a list of things: what it is called, a second line, and the way into Aya. */
function ItemRow({ item, extra }: { item: BusyItem; extra?: string }) {
  return (
    <li className="vo-pane-entry vo-busy-row" data-testid="busy-row" data-id={item.id}>
      <button type="button" className="vo-busy-rowmain" onClick={() => open(item)}>
        <BusyIconImg icon={ICON_OF[item.feed]} />
        <span className="vo-pane-entry-text"><b title={itemTitle(item, say)}>{itemTitle(item, say)}</b>{(item.sub || extra) && <span>{[item.feed === 'bugs' ? '' : itemSub(item, say), extra].filter(Boolean).join(' · ')}</span>}</span>
      </button>
      <span className="vo-pane-entry-do"><OpenInAya item={item} /></span>
    </li>
  );
}

/** A line of the Flurfunk: its icon, its sentence and when. A click opens the thing it is about. */
export function TickerRow({ line }: { line: BusyLine }) {
  const t = useT();
  const text = lineText(line, say);
  const body = <><BusyIconImg icon={line.icon} /><span className="vo-pane-entry-text"><span>{text}</span><small>{formatTime(new Date(line.at).toISOString())}</small></span></>;
  return (
    <li className="vo-pane-entry vo-busy-row" data-testid="busy-ticker-row" data-kind={line.kind}>
      {line.item ? <button type="button" className="vo-busy-rowmain" onClick={() => open(line.item!, line)}>{body}</button>
        : line.memberId ? <button type="button" className="vo-busy-rowmain" onClick={() => useUi.getState().set({ selected: line.memberId! })}>{body}</button>
          : <span className="vo-busy-rowmain">{body}</span>}
    </li>
  );
}

/** The Flurfunk as a list, newest first: in the day view and behind the sign on the map. */
export function TickerList({ record, max = 20 }: { record: BusyRecord; max?: number }) {
  const t = useT();
  const lines = [...record.ticker].sort((a, b) => b.at - a.at).slice(0, max);
  if (!lines.length) return <p className="vo-pane-note" data-testid="busy-ticker-empty">{t('busy.ticker.empty')}</p>;
  return <ul className="vo-busy-list" data-testid="busy-ticker-list">{lines.map(l => <TickerRow key={l.id} line={l} />)}</ul>;
}

/** The Flurfunk as a section of the day view, for members while Aya feeds the office. */
export function FlurfunkSection() {
  const t = useT();
  const record = useBusy();
  if (!record?.on.ticker) return null;
  return (
    <section className="vo-busy-section" data-testid="busy-flurfunk" aria-label={t('busy.ticker.label')}>
      <h3 className="vo-pane-head">{t('busy.ticker')}</h3>
      <TickerList record={record} max={20} />
    </section>
  );
}

const TITLE: Record<BusyWhat, Parameters<ReturnType<typeof useT>>[0]> = {
  gong: 'busy.gong.title', pipeline: 'busy.pipeline.title', mailbox: 'busy.mailbox.title', planes: 'busy.planes.title', rocket: 'busy.rocket.title', bell: 'busy.bell.title', ticker: 'busy.ticker',
  darts: 'busy.darts.title', foosball: 'busy.foosball.title', events: 'busy.events.title', okr: 'busy.okr.title', sprint: 'busy.sprint.title', streak: 'busy.streak.title', bugs: 'busy.bugs.title',
};

/** What a thing on the map stands for, as a list: opened by a click on it. */
export function BusyView({ what, tabs }: { what: BusyWhat } & ViewProps) {
  const t = useT();
  const ways = usePaneWays();
  const record = useBusy();
  const now = Date.now();
  if (!record) return <PaneShell title={t('busy.ticker')} {...ways} tabs={tabs} testid="pane-busy"><p className="vo-pane-note">{t('busy.ticker.empty')}</p></PaneShell>;
  const title = what === 'mailbox' ? t('busy.mailbox.title', { n: record.leads.count }) : what === 'bell' ? t(useUi.getState().methods.demo ? 'busy.bell.title.demo' : 'busy.bell.title', { n: record.signups.count }) : t(TITLE[what] as 'busy.ticker');
  const list = (items: BusyItem[], empty: Parameters<typeof t>[0]) => (items.length
    ? <ul className="vo-busy-list">{items.map(i => <ItemRow key={`${i.conn}:${i.id}`} item={i} extra={lifeExtra(i)} />)}</ul>
    : <p className="vo-pane-note" data-testid="busy-empty">{t(empty as 'busy.gong.empty')}</p>);
  return (
    <PaneShell title={title} {...ways} tabs={tabs} testid="pane-busy">
      <div data-testid={`busy-view-${what}`}>
        {what === 'gong' && list(record.deals, 'busy.gong.empty')}
        {what === 'mailbox' && list(record.leads.items, 'busy.mailbox.empty')}
        {what === 'planes' && list(record.campaigns, 'busy.planes.empty')}
        {what === 'rocket' && list(record.orgs, 'busy.rocket.empty')}
        {what === 'bell' && list(record.signups.items, useUi.getState().methods.demo ? 'busy.bell.empty.demo' : 'busy.bell.empty')}
        {what === 'ticker' && <TickerList record={record} max={20} />}
        {what === 'darts' && <>
          <h3 className="vo-busy-heading">{t('busy.darts.matches')}</h3>
          {list(record.darts?.matches ?? [], 'busy.darts.empty')}
          <h3 className="vo-busy-heading">{t('busy.leaders')}</h3>
          <Leaders leaders={record.darts?.leaders ?? []} />
        </>}
        {what === 'foosball' && <>
          {list(record.foosball?.last ? [record.foosball.last] : [], 'busy.foosball.empty')}
          <h3 className="vo-busy-heading">{t('busy.leaders')}</h3>
          <Leaders leaders={record.foosball?.leaders ?? []} />
        </>}
        {what === 'events' && list(record.events ?? [], 'busy.events.empty')}
        {what === 'okr' && list(record.okr ?? [], 'busy.okr.empty')}
        {what === 'bugs' && <>
          {record.bugs?.total ? <p className="vo-pane-facts" data-testid="busy-bugs-total">{t('busy.bugs.count', { count: record.bugs.total })}</p> : null}
          {list(record.bugs?.items ?? [], 'busy.bugs.empty')}
        </>}
        {what === 'streak' && <p className="vo-pane-facts" data-testid="busy-streak">{t('busy.streak.days', { count: record.streak?.days ?? 0 })}</p>}
        {what === 'sprint' && (record.sprint ? (
          <section className="vo-busy-stage" data-testid="busy-sprint">
            <p className="vo-busy-cardhead"><BusyIconImg icon="task" /><b>{itemTitle(record.sprint.item, say)}</b></p>
            <p className="vo-pane-facts" data-testid="busy-sprint-done">{t('busy.sprint.done', { done: record.sprint.done, total: record.sprint.total })}{record.sprint.end ? ` · ${t('busy.sprint.until', { date: dayOf(record.sprint.end) })}` : ''}</p>
            <ul className="vo-busy-list">{record.sprint.columns.map(c => <li key={c.id} className="vo-pane-entry"><span className="vo-pane-entry-text"><b>{fictional(c.label, say)}</b><span>{c.count}</span></span></li>)}</ul>
            <OpenInAya item={record.sprint.item} />
          </section>
        ) : <p className="vo-pane-note" data-testid="busy-empty">{t('busy.sprint.empty')}</p>)}
        {what === 'pipeline' && (record.pipeline ?? []).map((s, i, all) => (
          <section key={s.id} className="vo-busy-stage" data-testid="busy-stage" data-stage={s.id}>
            <h3 className="vo-busy-heading">{fictional(s.label, say)} <span className="vo-pane-tag">{t('busy.deals.count', { count: s.total })}</span></h3>
            {s.deals.length
              ? <ul className="vo-busy-list">{s.deals.map(d => { const days = i < all.length - 1 ? daysIn(d, now) : null; return <ItemRow key={d.id} item={d} extra={days !== null ? t('busy.item.days', { count: days }) : undefined} />; })}</ul>
              : <p className="vo-pane-note">{t('busy.pipeline.empty')}</p>}
          </section>
        ))}
      </div>
    </PaneShell>
  );
}

/** One thing as a card: the icon of its kind, its name, a line or two, and "Open in Aya". */
export function BusyItemView({ item, line, tabs }: { item: BusyItem; line?: BusyLine } & ViewProps) {
  const t = useT();
  const ways = usePaneWays();
  const record = useBusy();
  const days = item.feed === 'deals' && item.stage ? daysIn(item) : null;
  const stage = item.stage ? fictional(record?.pipeline?.find(s => s.id === item.stage)?.label ?? item.stage, say) : '';
  return (
    <PaneShell title={t(itemKind(item) as 'busy.card.deal')} {...ways} tabs={tabs} testid="pane-busy-item" footer={<OpenInAya item={item} size="m" />}>
      <div className="vo-busy-card" data-testid="busy-card" data-id={item.id}>
        <p className="vo-busy-cardhead"><BusyIconImg icon={line?.icon ?? ICON_OF[item.feed]} /><b>{itemTitle(item, say)}</b></p>
        {line && <p data-testid="busy-card-line">{lineText(line, say)}</p>}
        {item.sub && item.feed !== 'bugs' && <p className="vo-pane-facts">{itemSub(item, say)}</p>}
        {lifeExtra(item) && <p className="vo-pane-facts" data-testid="busy-card-extra">{lifeExtra(item)}</p>}
        {stage && <p className="vo-pane-facts">{t('busy.item.stage', { stage })}{days !== null ? ` · ${t('busy.item.days', { count: days })}` : ''}</p>}
        <p className="vo-pane-facts">{t('busy.item.at', { time: formatTime(item.at) })}</p>
      </div>
    </PaneShell>
  );
}
