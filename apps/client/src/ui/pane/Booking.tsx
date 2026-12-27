import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { compareNames, formatTime, formatWeekday } from '../../i18n/index.ts';
import { useT } from '../../i18n/start.ts';
import {
  AHEAD_DAYS, LONG_MINUTES, MINUTE, MIN_MINUTES, QUICK_LENGTHS, SUBJECT_MAX, availability, bookingBody, formFor, oneAtATime, bookingsByRoom, conflicts, dateField, dayEnd, dayStart, defaultForm, endsNextDay, formProblems, inviteMatches, isLong, lastDay,
  lengthOf, mergeBookings, onDay, otherDay, roomOrder, segment, slotOf, startOf, stripHours, timeField, withDate, withEnd, withLength, withOvernight, withStart, type Booking as Booked, type BookingForm, type FormProblem,
} from '../../model/bookings.ts';
import { office } from '../../net/office.ts';
import type { BookingProblem } from '../../net/words.ts';
import { useUi, type PaneView } from '../../store.ts';
import { mapRooms, subjectOf, whenText } from '../common/rooms.tsx';
import { Button, IconButton, PaneShell } from '../kit/index.ts';
import { announce, stage } from '../shell/index.ts';
import { BookingRooms, rowId } from './BookingRooms.tsx';
import type { ViewProps } from './Pane.tsx';
import { lookAt, problemText, useLead, usePaneWays } from './shared.tsx';
import { useBookings, usePeople } from './watch.ts';
import { expectBooking, useArrivals } from './adopted.ts';

/** After how long without an answer the form says that Microsoft is slow. The office waits for it up to about two minutes. */
export const SLOW_MS = 5000;
const PROBLEM_FIELD: Record<FormProblem, string> = { time: 'book-start', end: 'book-end', short: 'book-end', past: 'book-start', far: 'book-date', subject: 'book-subject' };
/** How many days ahead the office has read the calendars for: there the page knows what is booked without asking Microsoft. */
const READ_DAYS = 7;

/** The day of the room as a strip: what is taken, and where the new meeting would lie. A picture: the same is in the list under it. */
function DayStrip({ taken, slot, day, clash }: { taken: readonly Booked[]; slot: { start: number; end: number } | null; day: Date; clash: boolean }) {
  const hours = stripHours([...taken, ...(slot ? [slot] : [])], day);
  const marks: number[] = [];
  for (let h = hours.from; h <= hours.to; h += hours.to - hours.from > 14 ? 4 : 2) marks.push(h);
  const at = (h: number) => `${((h - hours.from) / (hours.to - hours.from)) * 100}%`;
  const label = (h: number) => formatTime(new Date(day).setHours(h % 24, 0, 0, 0));
  const mine = slot && segment(slot, day, hours);
  return (
    <div className="vo-strip" aria-hidden="true" data-testid="book-strip">
      <div className="vo-strip-track">
        {taken.map(b => { const s = segment(b, day, hours); return s && <i key={b.id} className={`vo-strip-taken${b.room === 'pending' ? ' is-asked' : ''}`} style={{ left: `${s.left}%`, width: `${s.width}%` }} />; })}
        {mine && <i className={`vo-strip-mine${clash ? ' is-clash' : ''}`} data-testid="book-strip-mine" data-clash={clash} style={{ left: `${mine.left}%`, width: `${mine.width}%` }} />}
      </div>
      <div className="vo-strip-hours">{marks.map(h => <span key={h} style={{ left: at(h) }}>{label(h)}</span>)}</div>
    </div>
  );
}

/**
 * Booking a room, time first: the day and the times, then every room with what it answers to that
 * time (the map shows the same: free rooms lit, taken ones dark, and a click there chooses), then
 * what the meeting is about and whom to invite. What is booked in the chosen room on that day
 * stands under the rooms, so that a meeting in the way shows before anything is sent. The office
 * creates the meeting in Outlook and Teams and says what stood in the way otherwise.
 */
export function Booking({ view, box, detent }: ViewProps & { view: Extract<PaneView, { kind: 'book' }> }) {
  const ways = usePaneWays();
  const booked = useBookings();
  // A booking the office took up later: what was asked for a day is asked again.
  const arrivals = useArrivals();
  // Whom to invite: the names. A step of anyone changes nothing of that.
  usePeople();
  const t = useT();
  const lead = useLead();
  const first = view.areaId;
  const permissions = useUi(s => s.permissions);
  const stack = useUi(s => s.paneStack);
  const id = useId();
  const [form, setForm] = useState<BookingForm>(() => formFor(view, Date.now()));
  const [roomId, setRoomId] = useState<number | null>(first);
  /** The subject follows the chosen room until the person writes their own. */
  const [ownSubject, setOwnSubject] = useState(!!view.subject);
  const [query, setQuery] = useState('');
  const [invited, setInvited] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  /** A booking is on its way. Kept beside the state: two presses in one breath both see the state of before. */
  const sending = useRef<ReturnType<typeof oneAtATime> | null>(null);
  sending.current ??= oneAtATime(SLOW_MS, on => { if (alive.current) setSlow(on); });
  /** The office has not answered for a while: Microsoft is slow. Said calmly; nothing can be sent a second time. */
  const [slow, setSlow] = useState(false);
  const [tried, setTried] = useState(false);
  const [problem, setProblem] = useState<BookingProblem | null>(null);
  /** What the office says is booked in the chosen room on the chosen day, asked for when either changes. */
  const [asked, setAsked] = useState<{ key: string; items: Booked[]; known: 'office' | 'microsoft' | 'unknown' } | null>(null);
  /** What the office says is booked in every room on the chosen day (the days it has read), and what Microsoft says of the other rooms on a later day. */
  const [others, setOthers] = useState<{ key: string; byRoom: Map<number, Booked[]> } | null>(null);
  /** A meeting of more than eight hours is asked about once before it is booked. */
  const [longAsked, setLongAsked] = useState(false);

  const rooms = mapRooms();
  const room = rooms.find(r => r.id === roomId) ?? null;
  const slot = slotOf(form);
  const begins = startOf(form);
  const day = begins ? dayStart(begins) : null;
  // A meeting that ends on the next day is looked at over both days.
  const twoDays = !!slot && endsNextDay(slot);
  const until = day ? (twoDays ? dayEnd(+dayEnd(day) + 1) : dayEnd(day)) : null;
  const read = !!day && +day < Date.now() + (READ_DAYS - 1) * 86_400_000;
  const key = room && day ? `${room.id}|${+day}|${twoDays}` : '';
  useEffect(() => {
    if (!room || !day || !until) return;
    let dead = false;
    // For a day the office has read it answers from what it knows. Further ahead it asks Microsoft when the room is taken.
    void office.bookedOn(room.id, dateField(day), day, until).then(a => { if (!dead && a) setAsked({ key, ...a }); });
    return () => { dead = true; };
  }, [key, arrivals]);
  const linkedKey = rooms.map(r => `${r.id}:${office.roomLinked(r.id)}`).join();
  const dayKey = day && until ? `${+day}|${+until}|${linkedKey}` : '';
  useEffect(() => {
    if (!day || !until) return;
    let dead = false;
    if (read) {
      // Every room at once, for the days the office knows.
      void office.api('GET', `/api/bookings?from=${encodeURIComponent(day.toISOString())}&to=${encodeURIComponent(until.toISOString())}`).then(r => { if (!dead && r.status === 200) setOthers({ key: dayKey, byRoom: bookingsByRoom(r.json) }); }, () => { /* the rooms carry what the office sent them */ });
    } else {
      // A later day: Microsoft is asked room by room, one after the other, and each answer is shown as it comes.
      void (async () => {
        const byRoom = new Map<number, Booked[]>();
        for (const r of rooms) {
          if (dead || office.roomLinked(r.id) === false) continue;
          const a = await office.bookedOn(r.id, dateField(day), day, until);
          if (dead || !a) continue;
          byRoom.set(r.id, a.items);
          setOthers({ key: dayKey, byRoom: new Map(byRoom) });
        }
      })();
    }
    return () => { dead = true; };
  }, [dayKey, arrivals]);
  const shown = office.shown();
  const back = () => useUi.getState().backPane();

  // What each room carries (the next days) and what was asked for this day, each booking once. One the room declined is in nobody's way.
  const answered = asked?.key === key ? asked : null;
  const fetched = others?.key === dayKey ? others.byRoom : null;
  const span = slot ? { start: +slot.start, end: +slot.end } : null;
  // Worked out again when a booking, the link of a room, what was asked or the time changed (`booked` is another text exactly then): not for a letter typed, and not for anyone's step.
  const { byRoom, answers, ordered } = useMemo(() => {
    const byRoom = new Map(rooms.map(r => [r.id, mergeBookings(office.bookings(r.id), fetched?.get(r.id) ?? [], r.id === room?.id ? answered?.items ?? [] : [])]));
    const answers = availability(rooms.map(r => ({ id: r.id, linked: office.roomLinked(r.id) })), byRoom, span);
    return { byRoom, answers, ordered: roomOrder(rooms, answers, first, compareNames) };
  }, [booked, fetched, answered, room?.id, span?.start, span?.end, first]);
  const freeCount = [...answers.values()].filter(a => a.free).length;
  const all = room ? byRoom.get(room.id) ?? [] : [];
  // Whether the page can say "nothing booked": for the days the office reads, and once the office has answered for a later one.
  const dayKnown: 'office' | 'microsoft' | 'unknown' | 'asking' = answered?.known ?? (read ? 'office' : 'asking');
  const taken = day ? [...new Map([...onDay(all, day), ...(slot ? onDay(all, slot.end) : [])].map(b => [b.id, b])).values()] : [];
  const inWay = slot ? conflicts(all, +slot.start, +slot.end) : [];
  const serverTaken = problem?.problem === 'room_taken' ? problem.taken : null;
  const problems = formProblems(form, Date.now());
  const notLinked = !!room && (office.roomLinked(room.id) === false || problem?.problem === 'room_not_linked');
  const owner = permissions.includes('admin.members');

  // The map as the picker: free rooms lit, taken ones dark with the time, the chosen one marked. Not where no map is left to see.
  const withMap = box.layout === 'sheet' ? detent === 'half' : !box.full;
  const chosenRef = useRef(roomId);
  const pickerKey = withMap ? [...answers].map(([areaId, a]) => `${areaId}:${a.free ? 'f' : a.until ?? 'x'}`).join() : '';
  useEffect(() => {
    chosenRef.current = roomId;
    if (!withMap) { useUi.getState().set({ picker: null }); return; }
    useUi.getState().set({ picker: { rooms: new Map([...answers].map(([areaId, a]) => [areaId, a.free ? { free: true } : { free: false, ...(a.until ? { until: a.until } : {}) }])), chosen: roomId } });
    if (roomId != null) lookAt({ kind: 'room', areaId: roomId });
  }, [pickerKey, roomId]);
  const freeNow = useRef(new Set<number>());
  freeNow.current = new Set([...answers].filter(([, a]) => a.free).map(([areaId]) => areaId));
  useEffect(() => {
    // A click on a room of the map: a free one is chosen, a taken one shows its line, where the reason and the next free time are.
    const off = useUi.subscribe((s, prev) => {
      const picked = s.picker?.chosen;
      if (picked == null || picked === prev.picker?.chosen || picked === chosenRef.current) return;
      if (freeNow.current.has(picked)) { setRoomId(picked); setProblem(null); return; }
      document.getElementById(rowId(picked))?.focus();
      useUi.getState().set({ picker: { ...s.picker!, chosen: chosenRef.current } });
    });
    // The whole office in view while a room is chosen on it; afterwards the view the person had.
    const near = stage()?.lod() !== 'overview';
    if (withMap) stage()?.goOverview();
    return () => { off(); useUi.getState().set({ picker: null }); if (withMap && near) stage()?.goNear(); };
  }, []);
  useEffect(() => { if (!shown.bookings) back(); }, [shown.bookings]);
  useEffect(() => { if (!ownSubject) setForm(f => ({ ...f, subject: room?.name ?? '' })); }, [room?.id, room?.name, ownSubject]);
  // After a change of the time the result is said: how many rooms are free then.
  const saidKey = span ? `${span.start}|${span.end}|${freeCount}` : '';
  const saidFirst = useRef(true);
  useEffect(() => {
    if (saidFirst.current) { saidFirst.current = false; return; }
    if (span) announce(t('book.free.said', { count: freeCount, time: formatTime(span.start) }), 'polite');
  }, [saidKey]);

  const change = (patch: Partial<BookingForm>) => { setForm(f => ({ ...f, ...patch })); setProblem(null); };
  /** A change of the day or the times: the length is kept or follows (model/bookings.ts), and what was said about the old times is gone. */
  const retime = (next: (f: BookingForm) => BookingForm) => { setForm(next); setProblem(null); setLongAsked(false); };
  const members = office.mirror.members();
  const matches = inviteMatches(members, query, invited, office.selfId, compareNames);
  const invite = (memberId: string) => { setInvited(list => [...list, memberId]); setQuery(''); };
  const today = dateField(new Date()), tomorrow = dateField(dayEnd(Date.now()));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    const body = bookingBody(form, invited);
    if (sending.current!.busy() || busy || !room || !body) return;
    if (problems.length) { document.getElementById(`${id}-${PROBLEM_FIELD[problems[0]]}`)?.focus(); return; }
    // Longer than a working day: asked once, since a wrong end is the likelier reason. The same button books it then.
    if (isLong(form) && !longAsked) { setLongAsked(true); return; }
    setBusy(true); setProblem(null);
    const r = await sending.current!.run(() => office.book(room.id, body));
    if (!r) return;
    // The view was left while Microsoft took its time: the answer is said where the person is now.
    const areaId = room.id;
    // The office may still take up a booking Microsoft did not confirm: when it comes, the failure is taken back and the page says so (adopted.ts).
    const expect = (toastId: number | null, found?: () => void) => {
      if (!r.ok && r.problem === 'booking_failed') expectBooking({ areaId, start: Date.parse(body.start), end: Date.parse(body.end), toastId, found, room: room.name, subject: body.subject });
    };
    if (!alive.current) { expect(useUi.getState().toast(r.ok ? t('book.done', { room: room.name, subject: body.subject, time: formatTime(body.start) }) : problemText(t, r), r.ok ? 'info' : 'warn')); return; }
    setBusy(false);
    // Only the sentence of this failure is taken back: another one the person got since stays.
    if (!r.ok) { setProblem(r); expect(null, () => { if (alive.current) setProblem(p => (p === r ? null : p)); }); return; }
    useUi.getState().toast(t('book.done', { room: room.name, subject: body.subject, time: formatTime(body.start) }), 'info', { actions: [{ id: 'open', label: t('book.show'), run: () => useUi.getState().openPane({ kind: 'room', areaId }) }] });
    back();
  };

  const said = tried ? problems : [];
  const length = lengthOf(form);
  const formId = `${id}-form`;
  const sentence = !room ? t('book.foot.choose') : !slot ? t('room.quoted', { room: room.name })
    : t('book.foot', { room: room.name, when: whenText(t, { start: +slot.start, end: +slot.end }, otherDay(+slot.start, Date.now()) ? 0 : Date.now()) });
  return (
    <PaneShell
      title={t('book.title')} {...ways} testid="pane-book"
      footer={<>
        <span className="vo-book-sentence" data-testid="book-sentence">{sentence}</span>
        <Button variant="quiet" data-testid="book-cancel" onClick={back}>{t('common.cancel')}</Button>
        <Button variant={lead} type="submit" form={formId} busy={busy} data-testid="book-submit">{longAsked && isLong(form) ? t('book.submit.long') : t('book.submit')}</Button>
      </>}
    >
      <form id={formId} className="vo-book" onSubmit={e => void submit(e)} noValidate data-testid="book-form">
        <h3 className="vo-pane-head">{t('book.when')}</h3>
        <div className="vo-book-days" role="group" aria-label={t('book.date')}>
          <button type="button" className="vo-btn vo-btn--s" aria-pressed={form.date === today} data-testid="book-day-today" onClick={() => retime(f => withDate(f, today))}>{t('cal.today')}</button>
          <button type="button" className="vo-btn vo-btn--s" aria-pressed={form.date === tomorrow} data-testid="book-day-tomorrow" onClick={() => retime(f => withDate(f, tomorrow))}>{t('cal.tomorrow')}</button>
          <input className="vo-input" id={`${id}-book-date`} data-testid="book-date" type="date" aria-label={t('book.date')} min={today} max={lastDay(Date.now())} value={form.date} aria-invalid={said.includes('far')} aria-describedby={said.includes('far') ? `${id}-e-far` : undefined} onChange={e => retime(f => withDate(f, e.target.value))} />
        </div>
        <div className="vo-book-times">
          <div className="vo-field">
            <label className="vo-field-label" htmlFor={`${id}-book-start`}>{t('book.start')}</label>
            <input className="vo-input" id={`${id}-book-start`} data-testid="book-start" type="time" step={300} value={form.start} aria-invalid={said.includes('time') || said.includes('past')} aria-describedby={said.includes('time') || said.includes('past') ? `${id}-e-time` : undefined} onChange={e => retime(f => withStart(f, e.target.value))} />
          </div>
          <div className="vo-field">
            <label className="vo-field-label" htmlFor={`${id}-book-end`}>{t('book.end')}</label>
            <input className="vo-input" id={`${id}-book-end`} data-testid="book-end" type="time" step={300} value={form.end} aria-invalid={problems.includes('end') || problems.includes('short')} aria-describedby={problems.includes('end') || problems.includes('short') ? `${id}-e-end` : undefined} onChange={e => retime(f => withEnd(f, e.target.value))} />
          </div>
        </div>
        <div className="vo-book-lengths" role="group" aria-label={t('book.length')}>
          {QUICK_LENGTHS.map(n => <button type="button" key={n} className="vo-btn vo-btn--s" data-testid={`book-length-${n}`} aria-pressed={length === n} onClick={() => retime(f => withLength(f, n))}>{t('book.minutes', { count: n })}</button>)}
        </div>
        {/* A meeting across midnight is said, not guessed: an end before the beginning is a slip of the hand far more often. */}
        <label className="vo-book-check"><input type="checkbox" data-testid="book-overnight-check" checked={form.overnight} onChange={e => retime(f => withOvernight(f, e.target.checked))} /><span>{t('book.overnight.check')}</span></label>
        {slot && endsNextDay(slot) && <p className="vo-pane-note" data-testid="book-overnight">{t('book.overnight', { day: formatWeekday(slot.end) })}</p>}
        {/* Shown as soon as the times say so, not only after a try: the end the person just typed is the one that is wrong. */}
        {problems.includes('end') && <p className="vo-pane-warn" role="alert" id={`${id}-e-end`} data-testid="book-error" data-problem="end">{t('book.error.end')}</p>}
        {problems.includes('short') && <p className="vo-pane-warn" role="alert" id={`${id}-e-end`} data-testid="book-error" data-problem="short">{t('book.error.too_short', { minutes: MIN_MINUTES })}</p>}
        {said.includes('far') && <p className="vo-pane-warn" role="alert" id={`${id}-e-far`} data-testid="book-error" data-problem="far">{t('book.error.too_far', { days: AHEAD_DAYS })}</p>}
        {longAsked && isLong(form) && <p className="vo-pane-warn" role="alert" data-testid="book-long">{t('book.long', { hours: LONG_MINUTES / 60 })}</p>}
        {said.includes('time') && <p className="vo-pane-warn" role="alert" id={`${id}-e-time`} data-testid="book-error" data-problem="time">{t('book.error.time')}</p>}
        {said.includes('past') && <p className="vo-pane-warn" role="alert" id={`${id}-e-time`} data-testid="book-error" data-problem="past">{t('book.error.past')}</p>}

        <h3 className="vo-pane-head" id={`${id}-where`}>{t('book.where')}<span data-testid="book-free-count">{span ? t('book.free.count', { count: freeCount, time: formatTime(span.start) }) : ''}</span></h3>
        {!read && day && <p className="vo-pane-note" data-testid="book-far-note">{t('book.day.outlook')}</p>}
        <BookingRooms
          rooms={ordered} answers={answers} chosen={roomId} label={t('book.room')}
          onChoose={areaId => { setRoomId(areaId); setProblem(null); }}
          onNext={start => retime(f => withStart(withDate(f, dateField(new Date(start))), timeField(new Date(start))))}
        />
        {tried && !room && <p className="vo-pane-warn" role="alert" data-testid="book-error" data-problem="room">{t('book.error.room')}</p>}

        {room && day && (
          <section className="vo-book-day" aria-labelledby={`${id}-day`}>
            <h3 className="vo-pane-head" id={`${id}-day`}>{t('book.day', { room: room.name })}</h3>
            <DayStrip taken={taken} slot={span} day={day} clash={inWay.length > 0 || !!serverTaken} />
            {taken.length === 0
              // "Nothing booked" is said only where that is known: of a later day the office knows what Microsoft answered, or nothing.
              ? <p className="vo-pane-note" data-testid="book-free" data-known={dayKnown}>{t(dayKnown === 'office' ? 'book.day.free' : dayKnown === 'microsoft' ? 'book.day.free.microsoft' : dayKnown === 'unknown' ? 'book.day.unknown' : 'book.day.asking')}</p>
              : (
                <ul className="vo-book-taken" data-testid="book-taken" data-known={dayKnown}>
                  {taken.map(b => (
                    <li key={b.id} className={inWay.includes(b) ? 'is-clash' : undefined} data-clash={inWay.includes(b)} data-busy-only={!!b.busyOnly}>
                      {b.busyOnly ? t('book.day.busy', { range: whenText(t, b, +day) }) : t('book.day.entry', { range: whenText(t, b, +day), subject: subjectOf(t, b) })}{b.room === 'pending' ? ` · ${t('room.asked')}` : ''}
                    </li>
                  ))}
                </ul>
              )}
            {/* Said before anything is sent: the room is taken at that time. */}
            <p className="vo-pane-warn" role="status" data-testid="book-clash">{inWay.length > 0 && !serverTaken ? (inWay[0].busyOnly
              ? t('book.error.room_taken.at', { start: formatTime(inWay[0].start), end: formatTime(inWay[0].end) })
              : t('book.clash', { start: formatTime(inWay[0].start), end: formatTime(inWay[0].end), subject: subjectOf(t, inWay[0]) })) : ''}</p>
          </section>
        )}

        <h3 className="vo-pane-head">{t('book.what')}</h3>
        <div className="vo-field">
          <label className="vo-field-label" htmlFor={`${id}-book-subject`}>{t('book.subject')}</label>
          <input className="vo-input" id={`${id}-book-subject`} data-testid="book-subject" maxLength={SUBJECT_MAX} autoComplete="off" value={form.subject} aria-invalid={said.includes('subject')} aria-describedby={said.includes('subject') ? `${id}-e-subject` : undefined}
            onFocus={e => { if (!ownSubject) e.target.select(); }} onChange={e => { setOwnSubject(true); change({ subject: e.target.value }); }} />
        </div>
        {said.includes('subject') && <p className="vo-pane-warn" role="alert" id={`${id}-e-subject`} data-testid="book-error" data-problem="subject">{t('book.error.subject')}</p>}
        <div className="vo-field">
          <label className="vo-field-label" id={`${id}-invite`} htmlFor={`${id}-book-invite`}>{t('book.invite')}</label>
          {invited.length > 0 && (
            <ul className="vo-book-chips" aria-labelledby={`${id}-invite`} data-testid="book-invited">
              {invited.map(memberId => {
                const name = members.find(m => m.id === memberId)?.name ?? memberId;
                return <li key={memberId} className="vo-book-chip"><span title={name}>{name}</span><IconButton icon="close" label={t('book.invite.remove', { name })} onClick={() => setInvited(list => list.filter(x => x !== memberId))} /></li>;
              })}
            </ul>
          )}
          <input className="vo-input" id={`${id}-book-invite`} type="search" data-testid="book-invite" placeholder={t('book.invite.search')} value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (matches[0]) invite(matches[0].id); } }} />
          <ul className="vo-book-matches" aria-label={t('book.invite.found')}>
            {matches.map(m => <li key={m.id}><button type="button" className="vo-btn vo-btn--s" data-testid="book-match" aria-label={t('book.invite.add', { name: m.name })} onClick={() => invite(m.id)}>{m.name}</button></li>)}
          </ul>
          <p className="vo-pane-note" role="status">{query.trim() && matches.length === 0 ? t('book.invite.none', { query: query.trim() }) : ''}</p>
        </div>

        {notLinked && (
          <div className="vo-pane-empty" role="alert" data-testid="book-error" data-problem="room_not_linked">
            <p className="vo-pane-warn">{owner ? t('book.error.room_not_linked.owner') : t('book.error.room_not_linked')}</p>
            {owner && <Button size="s" data-testid="book-to-rooms" onClick={() => useUi.getState().openFull('rooms')}>{t('book.toRooms')}</Button>}
          </div>
        )}
        {/* Microsoft is slow: said after a few seconds, calmly. The button shows that it works and takes no second press. */}
        <p className="vo-pane-note vo-book-slow" role="status" data-testid="book-slow">{busy && slow ? t('book.slow') : ''}</p>
        {problem && problem.problem !== 'room_not_linked' && <p className="vo-pane-warn" role="alert" data-testid="book-error" data-problem={problem.problem}>{problemText(t, problem)}</p>}
      </form>
    </PaneShell>
  );
}
