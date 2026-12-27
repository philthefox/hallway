import { useEffect, useId, useState } from 'react';
import { formatDayLong, formatTime, formatWeekday } from '../../i18n/index.ts';
import { useT } from '../../i18n/start.ts';
import { office } from '../../net/office.ts';
import { httpsLink, inTeamsClick } from '../../net/teamsHost.ts';
import { FlurfunkSection } from '../busy/BusyPane.tsx';
import { calendarProblem } from '../../net/words.ts';
import { selDeckShown, useUi } from '../../store.ts';
import { Button, IconButton, PaneShell } from '../kit/index.ts';
import { ConnectTeams } from '../common/teams.tsx';
import type { ViewProps } from './Pane.tsx';
import { walkToRoom, usePaneWays } from './shared.tsx';
import { FRESH_MS, dayCache } from './days.ts';
import { usePeople } from './watch.ts';

export interface CalendarEvent { subject: string; start: string; end: string; allDay: boolean; joinUrl: string | null; location: string; /** The room of the office the meeting is booked in, when it is one. */ roomAreaId?: number | null }
type CalendarError = ReturnType<typeof calendarProblem> | 'cal.error.offline';

export const startOfDay = (offset: number): Date => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + offset); return d; };

/** Asks the office for the person's calendar of the day beginning at `fromIso`. */
async function fetchDay(fromIso: string): Promise<DayResult> {
  const from = new Date(fromIso), to = new Date(from); to.setDate(to.getDate() + 1);
  try {
    const r = await office.api('GET', `/api/teams/calendar?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`);
    return r.status === 200 && Array.isArray(r.json?.events) ? { events: r.json.events as CalendarEvent[] } : { error: calendarProblem(r.status) };
  } catch { return { error: 'cal.error.offline' }; }
}
type DayResult = { events: CalendarEvent[] } | { error: CalendarError };
/** One request per day at a time, shared by the chip and the view (days.ts). */
const days = dayCache<DayResult>(fetchDay, r => 'events' in r);

/**
 * The person's calendar of one day. A request already out for that day is shared, never sent twice;
 * an answer read successfully less than `maxAge` ms ago is handed out again without asking.
 */
export function loadDay(offset: number, maxAge = 0): Promise<DayResult> {
  return days.load(startOfDay(offset).toISOString(), maxAge);
}

/** What the calendar holds today, as far as it was read: the chip at the top says the next entry from it. Null until it was read. */
let todays: CalendarEvent[] | null = null;
const watchers = new Set<() => void>();
function keepToday(events: CalendarEvent[] | null): void { todays = events; for (const fn of [...watchers]) fn(); }
/**
 * Today's entries for a part of the page that shows only a glimpse of them. Read when first asked
 * for and every five minutes; a read of today less than a minute old (the view "Heute", another
 * glimpse mounted a moment ago) is taken as it is, and one out is shared.
 */
export function useToday(on: boolean): CalendarEvent[] | null {
  const [, again] = useState(0);
  useEffect(() => {
    if (!on) { keepToday(null); days.clear(); return; }
    const fn = () => again(n => n + 1);
    watchers.add(fn);
    let dead = false;
    const load = () => void loadDay(0, FRESH_MS).then(r => { if (!dead && 'events' in r) keepToday(r.events); });
    load();
    const timer = setInterval(load, 5 * 60_000);
    return () => { dead = true; watchers.delete(fn); clearInterval(timer); };
  }, [on]);
  return on ? todays : null;
}

/** The entries of a day in the order they are shown: whole days first, then by when they begin. */
export const sortEvents = (events: readonly CalendarEvent[]): CalendarEvent[] => [...events].sort((a, b) => Number(b.allDay) - Number(a.allDay) || +new Date(a.start) - +new Date(b.start));

/** The person's Microsoft calendar, one day at a time. Opening an entry never joins by itself: "Beitreten" is a button on the line. */
export function Today({ tabs }: ViewProps) {
  const ways = usePaneWays();
  usePeople();
  const t = useT();
  const headId = useId();
  const teams = useUi(s => s.teams);
  const deck = useUi(selDeckShown);
  const [offset, setOffset] = useState(0);
  const [events, setEvents] = useState<CalendarEvent[] | null>(null);
  /** Why the calendar did not come, as a key of the catalogue: the words of the office are not shown. */
  const [error, setError] = useState<CalendarError | null>(null);
  const [now, setNow] = useState(Date.now());
  const day = startOfDay(offset);

  useEffect(() => {
    if (!teams.connected) return;
    let dead = false;
    const load = () => void loadDay(offset).then(r => {
      if (dead) return;
      if ('events' in r) { setEvents(r.events); setError(null); if (offset === 0) keepToday(r.events); } else setError(r.error);
      setNow(Date.now());
    });
    setEvents(null);
    // Opening reads the day once: whoever looks at the day sees it as Microsoft has it now. A read of it already out (the chip's, at the start) is shared, not sent again.
    load();
    // Meetings move. Look again every minute while the view is open.
    const timer = setInterval(load, 60_000);
    return () => { dead = true; clearInterval(timer); };
  }, [offset, teams.connected]);

  const title = offset === 0 ? t('cal.today') : offset === 1 ? t('cal.tomorrow') : offset === -1 ? t('cal.yesterday') : formatWeekday(day);
  const sorted = events ? sortEvents(events) : null;
  const next = offset === 0 ? sorted?.find(e => !e.allDay && +new Date(e.start) > now) : undefined;
  const bookings = office.shown().bookings;
  const roomOf = (e: CalendarEvent) => (typeof e.roomAreaId === 'number' ? office.layout?.areas.find(a => a.id === e.roomAreaId && !!a.name) ?? null : null);
  const here = office.roomOf(office.me)?.id ?? null;
  let filled = false;

  return (
    <PaneShell title={title} {...ways} tabs={tabs} testid="pane-today">
      {/* The day: its name on the left, the way to the days around it on the right. "Heute" leads back when another day is shown; the weekday is then short, so the date stays whole at 320 px. */}
      <div className="vo-today-day">
        <p className="vo-today-date" data-testid="calendar-date" aria-live="polite">{formatDayLong(day, offset !== 0)}</p>
        <div className="vo-today-nav" role="group" aria-label={t('cal.nav')}>
          {offset !== 0 && <Button size="s" data-testid="calendar-today" onClick={() => setOffset(0)}>{t('cal.today')}</Button>}
          <IconButton icon="back" label={t('cal.prev')} onClick={() => setOffset(offset - 1)} />
          <IconButton icon="next" label={t('cal.next')} onClick={() => setOffset(offset + 1)} />
        </div>
      </div>
      {!teams.connected ? (
        <div className="vo-pane-empty" data-testid="calendar-connect">
          <p>{t('cal.connect')}</p>
          <ConnectTeams full />
        </div>
      ) : (
        <section className="vo-today-section" aria-labelledby={headId}>
          <h3 className="vo-pane-head" id={headId}>{t('cal.events')}{sorted && sorted.length > 0 && <span aria-hidden="true">{sorted.length}</span>}</h3>
          {error && (
            <div className="vo-pane-empty" role="alert">
              <p className="vo-pane-warn">{t(error)}</p>
              {error === 'cal.error.reconnect' && <ConnectTeams full />}
            </div>
          )}
          {!sorted && !error && <p className="vo-pane-note vo-today-none" role="status">{t('app.loading')}</p>}
          {sorted && sorted.length === 0 && <p className="vo-pane-note vo-today-none" data-testid="calendar-empty">{offset === 0 ? t('cal.empty.today') : t('cal.empty.day')}</p>}
          {sorted && sorted.length > 0 && (
            <ul className="vo-pane-agenda" aria-labelledby={headId}>
              {sorted.map((e, i) => {
                const begins = +new Date(e.start), ends = +new Date(e.end);
                const running = !e.allDay && begins <= now && now < ends;
                const past = !e.allDay && ends <= now;
                const subject = e.subject || t('cal.noTitle');
                const room = roomOf(e);
                // The one filled button of the view: the meeting that runs or begins within five minutes. Not while the deck has its own, and not for the room one stands in (the deck joins there).
                // A link is followed only when it is one to the web over https, whatever the office sent (`httpsLink`, as for every link that is opened).
                const joinUrl = e.joinUrl && httpsLink(e.joinUrl) ? e.joinUrl : null;
                const lead = !filled && !deck && !!joinUrl && !past && !e.allDay && begins - now <= 5 * 60_000 && (!room || room.id !== here);
                if (lead) filled = true;
                return (
                  <li key={i} className={`vo-pane-entry${running ? ' is-now' : ''}${past ? ' is-past' : ''}`} data-testid="agenda-row" data-all-day={e.allDay || undefined}>
                    {/* A column of its own for when: the time the entry begins over the time it ends, or "Ganztägig". Same face as the rest, figures of one width. */}
                    <span className={`vo-pane-entry-time${e.allDay ? ' is-allday' : ''}`} data-testid="agenda-time">
                      {e.allDay ? t('cal.allDay') : <><span aria-hidden="true">{formatTime(e.start)}<small>{formatTime(e.end)}</small></span><span className="vo-sr">{t('cal.range', { start: formatTime(e.start), end: formatTime(e.end) })}</span></>}
                    </span>
                    <span className="vo-pane-entry-text">
                      {e === next && <span className="vo-pane-tag">{t('cal.nextLabel')}</span>}
                      <b title={subject}>{subject}</b>
                      {room ? <span data-testid="calendar-room" title={room.name}>{t('cal.inRoom', { room: room.name! })}</span> : e.location && <span title={e.location}>{e.location}</span>}
                      {running && <span className="vo-pane-now">{t('cal.now')}</span>}
                    </span>
                    <span className="vo-pane-entry-do">
                      {joinUrl && !past && <a className={`vo-btn vo-btn--s${lead ? ' vo-btn--filled' : ''}`} href={joinUrl} target="_blank" rel="noopener noreferrer" data-testid="calendar-join" aria-label={t('cal.join.label', { subject })} onClick={inTeamsClick(joinUrl)}>{t('cal.join')}</a>}
                      {room && !past && <Button size="s" data-testid="calendar-go" aria-label={t('places.go.label', { room: room.name! })} onClick={() => walkToRoom(room.id, room.name!)}>{t('places.go')}</Button>}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          {bookings && <div className="vo-today-plan"><Button size="s" icon="calendar" data-testid="calendar-plan" onClick={() => useUi.getState().openPane({ kind: 'book', areaId: null })}>{t('cal.plan')}</Button></div>}
        </section>
      )}
      <FlurfunkSection />
    </PaneShell>
  );
}
