import { useEffect, useState } from 'react';
import { fictional } from '../../model/demo.ts';
import type { MemberRecord } from '@vo/shared';
import { compareNames, formatTime } from '../../i18n/index.ts';
import { useT } from '../../i18n/start.ts';
import { placesOf, type PlaceRoom } from '../../model/places.ts';
import { office } from '../../net/office.ts';
import { useUi } from '../../store.ts';
import { RealMark, bookingLine, mapRooms, useNow } from '../common/rooms.tsx';
import { Button, Icon, PaneShell, Portrait, PresenceMark } from '../kit/index.ts';
import { statusLabel, teamsNote, whereIs } from '../people.tsx';
import type { ViewProps } from './Pane.tsx';
import { RoomStateMark, bookNow, lockedRooms, quickFor, stateOfRoom, walkToRoom, usePaneWays } from './shared.tsx';
import { useBookings, usePeople } from './watch.ts';

type Shown = MemberRecord & { roomId: number | null; place: string };

/** The people who are in, each with the room they stand in. */
function present(): Shown[] {
  return office.mirror.members().filter(m => m.online && !m.waiting).map(m => ({ ...m, roomId: office.roomOf(m)?.id ?? null, place: whereIs(m) }));
}

function Person({ m, self, onWalk }: { m: Shown; self: boolean; onWalk: () => void }) {
  const t = useT();
  const status = statusLabel(m.status);
  const note = teamsNote(m) || fictional(m.statusText, t);
  return (
    <li className="vo-rowitem vo-pane-inroom" data-testid="place-person">
      <PresenceMark status={m.status} />
      <span className="vo-rowitem-text">
        <span className="vo-rowitem-title" title={m.name}>{self ? t('places.you') : m.name}{m.handRaised && <span className="vo-pane-hand"><Icon name="hand" size={16} /><span className="vo-sr">{t('people.hand')}</span></span>}</span>
        <span className="vo-rowitem-meta">{m.roomId == null && m.place ? t('places.elsewhere.at', { status, place: m.place }) : status}{note ? ` · ${note}` : ''}</span>
      </span>
      {!self && <span className="vo-rowitem-trailing"><Button size="s" variant="quiet" data-testid="place-walk" aria-label={t('places.walk.label', { name: m.name })} onClick={onWalk}>{t('places.walk')}</Button></span>}
    </li>
  );
}

/**
 * The office as a list, for a keyboard and a screen reader: every room with its state, who is in
 * it, whether its Teams meeting is running and what is booked there now or next, then everyone who
 * stands elsewhere. "Go there" walks to a room, "Walk over" to a person, the way a click on the map
 * does. What happens on the way is said by the announcer of the shell.
 */
export function Rooms({ tabs }: ViewProps) {
  const ways = usePaneWays();
  usePeople();
  useBookings();
  const t = useT();
  /** Where the person is walking to, said under the heading until they are there. */
  const [going, setGoing] = useState('');
  const [busy, setBusy] = useState<number | null>(null);
  const now = useNow();
  const shown = office.shown();
  const locked = lockedRooms();
  const rooms = mapRooms();
  const places = placesOf({ rooms, members: present(), selfId: office.selfId, meeting: id => office.roomMeeting(id), locked, compare: compareNames });
  const here = places.rooms.find(r => r.here);
  useEffect(() => { setGoing(''); }, [here?.id, office.myGroup()?.id]);

  const go = (r: PlaceRoom<Shown>) => { if (walkToRoom(r.id, r.name)) setGoing(t('places.going', { room: r.name })); };
  const walk = (m: Shown) => { office.act('move.toMember', { memberId: m.id }); setGoing(t('places.goingTo', { name: m.name })); };
  const open = (areaId: number) => useUi.getState().openPane({ kind: 'room', areaId });
  const quick = async (r: PlaceRoom<Shown>) => { setBusy(r.id); await bookNow(r); setBusy(null); };

  return (
    <PaneShell title={t('pane.rooms')} {...ways} tabs={tabs} testid="places">
      <div className="vo-pane-tools">
        <p className="vo-pane-note" data-testid="places-summary">{t('places.intro')} {t('places.summary', { count: places.total })}</p>
        {shown.bookings && <div className="vo-pane-toolrow"><Button size="s" icon="calendar" data-testid="rooms-book" onClick={() => useUi.getState().openPane({ kind: 'book', areaId: null })}>{t('book.action')}</Button></div>}
        <p className="vo-pane-going" role="status" data-testid="places-going">{going}</p>
      </div>
      <h3 className="vo-pane-head" id="vo-rooms-list">{t('places.rooms')}<span aria-hidden="true">{places.rooms.length}</span></h3>
      <ul className="vo-pane-rooms" aria-labelledby="vo-rooms-list">
        {places.rooms.map(r => {
          const booking = shown.bookings ? bookingLine(t, office.bookings(r.id), now) : null;
          const state = stateOfRoom(r.id, now, locked);
          const slot = quickFor(r.id, now);
          const real = rooms.find(x => x.id === r.id)?.real;
          // Visitors of a meeting here: counted, never named.
          const visitors = shown.meetingMarks ? office.visitors().filter(v => v.roomId === r.id).length : 0;
          return (
            <li key={r.id} className={`vo-pane-room${r.here ? ' is-here' : ''}`} data-testid="place-room" data-room={r.id} data-state={state.state}>
              <div className="vo-rowitem">
                <span className="vo-rowitem-text">
                  <h4 className="vo-rowitem-title vo-pane-roomname">{r.name}{real && <RealMark label />}</h4>
                  <span className="vo-rowitem-meta">
                    {r.people.length === 0 ? (visitors === 0 && <span data-testid="place-count">{t('places.room.empty')}</span>) : (
                      <span className="vo-pane-faces">{r.people.slice(0, 5).map(m => <Portrait key={m.id} outfit={m.outfit} size={20} />)}<span className="vo-sr" data-testid="place-count">{t('places.room.count', { count: r.people.length })}</span></span>
                    )}
                    {visitors > 0 && <span data-testid="place-visitors"> {t('places.room.visitors', { count: visitors })}</span>}
                  </span>
                </span>
                <span className="vo-rowitem-trailing">{r.here ? <span className="vo-pane-here">{t('places.room.here')}</span> : <RoomStateMark {...state} />}</span>
              </div>
              {(r.meeting || r.locked || r.here) && (
                <p className="vo-pane-marks">
                  {r.here && state.state !== 'free' && <RoomStateMark {...state} />}
                  {r.meeting && state.state !== 'live' && <span className="vo-roomstate vo-roomstate--live"><Icon name="meet" size={16} />{t('places.room.meeting')}</span>}
                  {r.meeting && state.state === 'live' && <span className="vo-sr">{t('places.room.meeting')}</span>}
                  {r.locked && <span className="vo-sr">{t('places.room.locked')}</span>}
                </p>
              )}
              {booking && <p className={`vo-pane-booking${booking.current ? ' is-now' : ''}`} data-testid="place-booking" data-current={booking.current}><Icon name="calendar" size={16} />{booking.text}</p>}
              <p className="vo-pane-actions">
                {!r.here && <Button size="s" variant="quiet" icon="walk" data-testid="place-go" aria-label={t('places.go.label', { room: r.name })} onClick={() => go(r)}>{t('places.go')}</Button>}
                {shown.bookings && office.roomLinked(r.id) !== false && <Button size="s" variant="quiet" data-testid="place-book" aria-label={t('book.action.label', { room: r.name })} onClick={() => useUi.getState().openPane({ kind: 'book', areaId: r.id })}>{t('book.action')}</Button>}
                <Button size="s" variant="quiet" data-testid="place-details" aria-label={t('room.details.label', { room: r.name })} onClick={() => open(r.id)}>{t('room.details')}</Button>
                {slot && <Button size="s" variant="quiet" busy={busy === r.id} data-testid="book-now" data-until={new Date(slot.end).toISOString()} aria-label={t('book.now.label', { room: r.name, time: formatTime(slot.end) })} onClick={() => void quick(r)}>{t('book.now', { time: formatTime(slot.end) })}</Button>}
              </p>
              {r.people.length > 0 && <ul className="vo-pane-people" aria-label={t('places.room.people', { room: r.name })}>{r.people.map(m => <Person key={m.id} m={m} self={m.id === office.selfId} onWalk={() => walk(m)} />)}</ul>}
            </li>
          );
        })}
      </ul>
      {places.elsewhere.length > 0 && (
        <>
          <h3 className="vo-pane-head" id="vo-rooms-elsewhere">{t('places.elsewhere')}<span aria-hidden="true">{places.elsewhere.length}</span></h3>
          <ul className="vo-pane-people" aria-labelledby="vo-rooms-elsewhere" data-testid="place-elsewhere">{places.elsewhere.map(m => <Person key={m.id} m={m} self={m.id === office.selfId} onWalk={() => walk(m)} />)}</ul>
        </>
      )}
    </PaneShell>
  );
}
