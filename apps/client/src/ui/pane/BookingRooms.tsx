import type { KeyboardEvent } from 'react';
import { formatTime } from '../../i18n/index.ts';
import { useT } from '../../i18n/start.ts';
import type { RoomAnswer } from '../../model/bookings.ts';
import { RealMark } from '../common/rooms.tsx';

export const rowId = (areaId: number): string => `vo-book-room-${areaId}`;

/**
 * "Wo": every room as one choice of a radio group, with what it answers to the chosen time. Free
 * rooms can be chosen; a taken one says until when and offers the next free start, which sets the
 * time for all rooms; one that cannot be booked says so. The group is the full equivalent of the
 * map as picker: the arrow keys move through all rooms and choose the free ones.
 */
export function BookingRooms({ rooms, answers, chosen, label, onChoose, onNext }: {
  rooms: readonly { id: number; name: string; real: boolean }[];
  answers: ReadonlyMap<number, RoomAnswer>;
  chosen: number | null;
  label: string;
  onChoose: (areaId: number) => void;
  /** A taken room offers the time it is free again from. */
  onNext: (start: number) => void;
}) {
  const t = useT();
  const can = (id: number) => answers.get(id)?.free === true;
  // One stop for the Tab key: the chosen room, or the first that can be chosen, or the first.
  const stop = rooms.find(r => r.id === chosen)?.id ?? rooms.find(r => can(r.id))?.id ?? rooms[0]?.id;
  const key = (e: KeyboardEvent, at: number) => {
    const step = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0;
    if (!step || !rooms.length) return;
    e.preventDefault();
    const to = rooms[(at + step + rooms.length) % rooms.length];
    document.getElementById(rowId(to.id))?.focus();
    if (can(to.id)) onChoose(to.id);
  };
  return (
    <div className="vo-book-rooms" role="radiogroup" aria-label={label} data-testid="book-room" data-room={chosen ?? ''}>
      {rooms.map((r, i) => {
        const a = answers.get(r.id);
        const free = can(r.id), on = r.id === chosen;
        const word = !a || !a.bookable ? t('book.pick.unbookable') : a.free ? t('book.pick.free') : a.until ? t('book.pick.taken', { time: formatTime(a.until) }) : t('book.pick.takenNow');
        return (
          <div key={r.id} className={`vo-book-row${on ? ' is-chosen' : ''}${free ? '' : ' is-taken'}`}>
            <button
              type="button" id={rowId(r.id)} className="vo-radio" role="radio" aria-checked={on} aria-disabled={!free && !on ? true : undefined} tabIndex={r.id === stop ? 0 : -1}
              data-testid="book-pick" data-room={r.id} data-free={free} onClick={() => { if (free) onChoose(r.id); }} onKeyDown={e => key(e, i)}
            >
              <span className="vo-radio-dot" aria-hidden="true" />
              <span>{t('room.quoted', { room: r.name })}{r.real && <RealMark label />}</span>
              <span className="vo-book-word">{word}{!free && <span className="vo-sr">{t('book.pick.notChoosable')}</span>}</span>
            </button>
            {a?.bookable && !a.free && a.next !== undefined && (
              <button type="button" className="vo-btn vo-btn--s vo-book-next" data-testid="book-next" data-room={r.id} onClick={() => onNext(a.next!)}>{t('book.pick.from', { time: formatTime(a.next) })}</button>
            )}
          </div>
        );
      })}
    </div>
  );
}
