import { useEffect, useState } from 'react';
import { formatTime } from '../../i18n/index.ts';
import { useT } from '../../i18n/start.ts';
import { nowAndNext, otherDay, type Booking } from '../../model/bookings.ts';
import { office, type MeetingAnswer } from '../../net/office.ts';
import { openLink } from '../../net/teamsHost.ts';
import { useUi } from '../../store.ts';
import { RealMark, mapRooms, subjectOf, useNow, whenText } from '../common/rooms.tsx';
import { Button, IconButton, PaneShell } from '../kit/index.ts';
import { copyLink } from '../links.tsx';
import { joinedHere } from '../dock/LeaveNotice.tsx';
import { Modal } from '../Modal.tsx';
import type { ViewProps } from './Pane.tsx';
import { RoomStateMark, bookNow, lockedRooms, lookAt, problemText, quickFor, stateOfRoom, useLead, walkToRoom, usePaneWays } from './shared.tsx';
import { useBookings, usePeople } from './watch.ts';

/**
 * A room: its state, whether it also exists on site, who is in it, and what is booked there today
 * and in the days to come, with who booked it. From here one walks there, books it (at once, or
 * with a time), joins the meeting that runs (standing in the room: it is the same button as on the
 * deck), or cancels one's own. One level down in the pane, with the way back; the map shows the room.
 */
export function Room({ areaId, fromMap }: ViewProps & { areaId: number; fromMap?: boolean }) {
  const ways = usePaneWays();
  usePeople();
  useBookings();
  const t = useT();
  const now = useNow();
  const lead = useLead();
  const permissions = useUi(s => s.permissions);
  const stack = useUi(s => s.paneStack);
  const [asking, setAsking] = useState<Booking | null>(null);
  const [busy, setBusy] = useState(false);
  /** Which bookings of this room the person organises or is invited to, as the office answers when asked. */
  const [invited, setInvited] = useState<Set<string> | null>(null);
  const room = mapRooms().find(r => r.id === areaId);
  const runningNow = room && office.shown().bookings ? nowAndNext(office.bookings(room.id), now).current : null;
  const askFor = runningNow?.online ? `${room!.id}|${runningNow.id}` : '';
  useEffect(() => {
    if (!askFor || !room) return;
    let dead = false;
    void office.invitedTo(room.id).then(ids => { if (!dead) setInvited(ids); });
    return () => { dead = true; };
  }, [askFor]);
  const back = () => useUi.getState().backPane();
  // The room is gone from the map (the office changed its layout): back to where this was opened from.
  useEffect(() => { if (!room) back(); }, [!room]);
  // Opened from a list, or over the map, the map goes to the room. Opened by a click on the room beside a docked pane, the person looks at it already: the map stays.
  useEffect(() => { if (!fromMap) lookAt({ kind: 'room', areaId }); }, [areaId]);
  if (!room) return null;

  const shown = office.shown();
  const owner = permissions.includes('admin.members');
  const here = office.roomOf(office.me)?.id === room.id;
  const people = office.mirror.members().filter(m => m.online && !m.waiting && office.roomOf(m)?.id === room.id).length;
  const items = shown.bookings ? office.bookings(room.id).filter(b => b.end > now) : [];
  const today = items.filter(b => !otherDay(b.start, now)), later = items.filter(b => otherDay(b.start, now));
  const linked = office.roomLinked(room.id);
  const state = stateOfRoom(room.id, now, lockedRooms());
  const slot = quickFor(room.id, now);

  const join = async () => {
    setBusy(true);
    const got: { answer?: MeetingAnswer } = {};
    const opened = await openLink(async () => { got.answer = await office.meeting(); return got.answer.ok ? got.answer.url : null; });
    // Opened in this room: walking out of it while still inside is said (LeaveNotice.tsx).
    if (opened && got.answer) joinedHere(got.answer);
    setBusy(false);
    if (!opened) useUi.getState().toast(t('talk.notice.failed'), 'warn');
  };
  const cancel = async (b: Booking) => {
    setAsking(null); setBusy(true);
    const r = await office.cancelBooking(room.id, b.id);
    setBusy(false);
    useUi.getState().toast(r.ok ? t('room.cancelled', { subject: subjectOf(t, b) }) : problemText(t, r), r.ok ? 'info' : 'warn');
  };
  const quick = async () => { setBusy(true); await bookNow(room); setBusy(false); };

  const entry = (b: Booking) => {
    const declined = b.room === 'declined';
    const running = !declined && b.start <= now && now < b.end, subject = subjectOf(t, b);
    const organiser = !!b.organiserMemberId && b.organiserMemberId === office.selfId;
    const mine = owner || organiser;
    // The booked meeting is joined from here by who organises it or is invited. Everyone else joins the room's own meeting on the deck.
    const joins = running && b.online && here && shown.talk && (organiser || invited?.has(b.id) === true);
    return (
      <li key={b.id} className={`vo-pane-entry${running ? ' is-now' : ''}${declined ? ' is-declined' : ''}`} data-testid="room-booking" data-running={running} data-room-answer={b.room} data-created-here={b.createdHere}>
        <span className="vo-pane-entry-text">
          <b title={subject}>{declined ? <s>{subject}</s> : subject}</b>
          <span>{whenText(t, b, now)}{b.organiserName ? ` · ${t('room.by', { name: b.organiserName })}` : ''}</span>
          {running && <span className="vo-pane-now">{t('cal.now')}</span>}
          {b.room === 'pending' && <span className="vo-pane-tag" data-testid="room-asked">{t('room.asked')}</span>}
          {declined && <span className="vo-pane-warn" data-testid="room-declined">{organiser ? t('room.declined.mine') : t('room.declined')}</span>}
          {/* What was made in Outlook is cancelled there: the office changes only what was booked in it. */}
          {mine && !b.createdHere && <span data-testid="room-outlook">{t('room.outlook')}</span>}
        </span>
        <span className="vo-pane-entry-do">
          {joins && <Button size="s" icon="meet" data-testid="room-join" disabled={busy} onClick={() => void join()}>{t('room.join')}</Button>}
          {mine && b.createdHere && <Button size="s" variant="danger" data-testid="room-cancel" disabled={busy} aria-haspopup="dialog" aria-label={t('room.cancel.label', { subject })} onClick={() => setAsking(b)}>{t('room.cancel')}</Button>}
        </span>
      </li>
    );
  };

  return (
    <PaneShell title={t('room.quoted', { room: room.name })} {...ways} testid="pane-room">
      <div data-testid="room-detail" data-room={room.id} data-state={state.state}>
        <p className="vo-pane-facts">
          {room.real && <span className="vo-pane-tag" data-testid="room-real"><RealMark />{t('room.real')}</span>}
          <RoomStateMark {...state} free />
          {here && <span className="vo-pane-here">{t('places.room.here')}</span>}
          <span>{people === 0 ? t('places.room.empty') : t('places.room.count', { count: people })}</span>
        </p>
        {room.real && <p className="vo-pane-note">{t('room.real.text')}</p>}
        <p className="vo-pane-actions">
          {!here && <Button variant={lead} icon="walk" data-testid="room-go" onClick={() => walkToRoom(room.id, room.name)}>{t('places.go')}</Button>}
          {shown.bookings && linked !== false && <Button data-testid="room-book" onClick={() => useUi.getState().openPane({ kind: 'book', areaId: room.id })}>{t('book.action')}</Button>}
          {slot && <Button busy={busy} data-testid="book-now" data-until={new Date(slot.end).toISOString()} onClick={() => void quick()}>{t('book.now', { time: formatTime(slot.end) })}</Button>}
          <IconButton icon="link" label={t('card.copyLink')} data-testid="room-link" onClick={() => void copyLink(`room:${room.id}`)} />
        </p>
        {shown.bookings && (
          <>
            {linked === false && (
              <div className="vo-pane-empty" data-testid="room-not-linked">
                <p>{owner ? t('book.error.room_not_linked.owner') : t('book.error.room_not_linked')}</p>
              </div>
            )}
            {/* Linking a room to its mailbox is done in the Verwaltung: whoever looks after the office gets there from every room. */}
            {owner && <p className="vo-pane-actions"><Button size="s" variant="quiet" icon="settings" data-testid="room-to-rooms" onClick={() => useUi.getState().openFull('rooms')}>{t('book.toRooms')}</Button></p>}
            <h3 className="vo-pane-head" id="vo-room-today">{t('cal.today')}</h3>
            {today.length === 0 ? <p className="vo-pane-note" data-testid="room-free">{t('room.none.today')}</p> : <ul className="vo-pane-agenda" aria-labelledby="vo-room-today">{today.map(entry)}</ul>}
            {later.length > 0 && (
              <>
                <h3 className="vo-pane-head" id="vo-room-later">{t('room.later')}</h3>
                <ul className="vo-pane-agenda" aria-labelledby="vo-room-later">{later.map(entry)}</ul>
              </>
            )}
          </>
        )}
      </div>
      {asking && (
        <Modal
          title={t('room.cancel.title', { subject: subjectOf(t, asking) })} small onClose={() => setAsking(null)}
          footer={<>
            <Button data-testid="confirm-no" onClick={() => setAsking(null)}>{t('room.cancel.keep')}</Button>
            <Button variant="danger" data-testid="confirm-yes" onClick={() => void cancel(asking)}>{t('room.cancel')}</Button>
          </>}
        >
          <p>{t('room.cancel.text', { room: room.name, when: whenText(t, asking, now) })}</p>
        </Modal>
      )}
    </PaneShell>
  );
}
