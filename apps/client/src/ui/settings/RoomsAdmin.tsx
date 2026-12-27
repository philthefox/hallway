import { useEffect, useState } from 'react';
import { formatList } from '../../i18n/index.ts';
import { useT } from '../../i18n/start.ts';
import { adminRoomsOf, aliasesTyped, mailboxLooksRight, type AdminRoom } from '../../model/office.ts';
import { Loading, useAsk, useList } from '../common/ask.tsx';
import { RealMark, mapRooms } from '../common/rooms.tsx';
import { Button } from '../kit/Button.tsx';

/** One room of the map with the mailbox of Outlook it is booked through, and the addresses that mailbox had before. */
function RoomLine({ room, onSaved }: { room: AdminRoom; onSaved: () => void }) {
  const t = useT();
  const send = useAsk();
  const [mailbox, setMailbox] = useState(room.mailbox ?? '');
  const [former, setFormer] = useState(room.aliases.join(', '));
  const [real, setReal] = useState(room.real);
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<'mailbox' | 'aliases' | null>(null);
  const had = room.aliases.join(', ');
  useEffect(() => { setMailbox(room.mailbox ?? ''); setFormer(had); setReal(room.real); }, [room.mailbox, had, room.real]);
  const typed = mailbox.trim();
  const aliases = aliasesTyped(former, typed || null);
  const changed = typed !== (room.mailbox ?? '') || aliases.list.join() !== room.aliases.join() || aliases.wrong.length > 0 || real !== room.real;
  const save = async (next: { mailbox: string | null; real: boolean }) => {
    if (next.mailbox !== null && !mailboxLooksRight(next.mailbox)) { setWrong('mailbox'); return; }
    if (next.mailbox !== null && aliases.wrong.length) { setWrong('aliases'); return; }
    setWrong(null); setBusy(true);
    const done = next.mailbox === null && room.mailbox ? t('rooms.done.cleared', { room: room.name }) : t('rooms.done.saved', { room: room.name });
    // Unlinked, a room keeps no former addresses: the office drops them with the mailbox.
    const change = next.mailbox === null ? { areaId: room.areaId, mailbox: null, real: next.real } : { areaId: room.areaId, mailbox: next.mailbox, aliases: aliases.list, real: next.real };
    if (await send('POST', '/api/admin/rooms', { rooms: [change] }, done)) onSaved();
    setBusy(false);
  };
  const field = `room-mailbox-${room.areaId}`, formerField = `room-aliases-${room.areaId}`;
  return (
    <li className="vo-set-item vo-set-item--room" data-testid="manage-room" data-room={room.areaId} data-linked={!!room.mailbox}>
      <div className="vo-set-item-text">
        <span className="vo-set-item-head"><span className="vo-set-item-title vo-mono">{room.name}</span>{room.real && <RealMark label />}</span>
        <span className="vo-set-item-meta">{room.mailbox ? t('rooms.linked') : t('rooms.notLinked')}</span>
      </div>
      <div className="vo-set-room">
        <label className="vo-sr" htmlFor={field}>{t('rooms.mailbox.label', { room: room.name })}</label>
        <input id={field} className="vo-input" type="email" inputMode="email" autoComplete="off" spellCheck={false} data-testid="room-mailbox" placeholder={t('rooms.mailbox.placeholder')} value={mailbox} aria-invalid={wrong === 'mailbox'} aria-describedby={wrong === 'mailbox' ? `${field}-wrong` : undefined} onChange={e => { setMailbox(e.target.value); setWrong(null); }} onKeyDown={e => { if (e.key === 'Enter') void save({ mailbox: typed || null, real }); }} />
        <label className="vo-set-check"><input type="checkbox" data-testid="room-real-flag" checked={real} onChange={e => setReal(e.target.checked)} /><span>{t('room.real')}</span></label>
        <Button size="s" variant="filled" data-testid="room-save" disabled={busy || !changed} aria-label={t('rooms.save.label', { room: room.name })} onClick={() => void save({ mailbox: typed || null, real })}>{t('common.save')}</Button>
        <Button size="s" data-testid="room-clear" disabled={busy || !room.mailbox} aria-label={t('rooms.clear.label', { room: room.name })} onClick={() => void save({ mailbox: null, real })}>{t('rooms.clear')}</Button>
        {wrong === 'mailbox' && <p className="vo-problem" role="alert" id={`${field}-wrong`} data-testid="room-mailbox-wrong">{t('rooms.mailbox.wrong')}</p>}
        {/* The addresses the mailbox had before: meetings made then still name them, and they find the room too. Only for a room with a mailbox. */}
        {(typed || room.aliases.length > 0) && (
          <span className="vo-field">
            <label className="vo-field-label" htmlFor={formerField}>{t('rooms.aliases.label')}</label>
            <input id={formerField} className="vo-input" type="text" inputMode="email" autoComplete="off" spellCheck={false} data-testid="room-aliases" placeholder={t('rooms.aliases.placeholder')} value={former} aria-invalid={wrong === 'aliases'} aria-describedby={`${formerField}-hint${wrong === 'aliases' ? ` ${formerField}-wrong` : ''}`} onChange={e => { setFormer(e.target.value); setWrong(null); }} onKeyDown={e => { if (e.key === 'Enter') void save({ mailbox: typed || null, real }); }} />
            <span className="vo-field-hint" id={`${formerField}-hint`}>{t('rooms.aliases.hint')}</span>
          </span>
        )}
        {wrong === 'aliases' && <p className="vo-problem" role="alert" id={`${formerField}-wrong`} data-testid="room-aliases-wrong">{t('rooms.aliases.wrong', { addresses: aliases.wrong.join(', ') })}</p>}
      </div>
    </li>
  );
}

/**
 * Every room of the map with its mailbox: a room that has one can be booked, from the office and
 * from Outlook. The rooms that have none yet are named at the top.
 */
export function RoomsAdmin() {
  const t = useT();
  const { data, failed, again } = useList<AdminRoom[]>('/api/admin/rooms', adminRoomsOf);
  if (!data) return <Loading failed={failed} again={again} />;
  // Every room of the map is listed, also one the office did not name.
  const known = new Map(data.map(r => [r.areaId, r]));
  const rooms = mapRooms().map(r => known.get(r.id) ?? { areaId: r.id, name: r.name, mailbox: null, aliases: [], real: r.real });
  const open = rooms.filter(r => !r.mailbox);
  return (
    <>
      <p className="vo-set-note">{t('rooms.intro')}</p>
      <p role="status" data-testid="rooms-open" className={open.length ? 'vo-set-empty' : 'vo-set-note'}>{open.length ? t('rooms.open', { count: open.length, rooms: formatList(open.map(r => t('room.quoted', { room: r.name }))) }) : t('rooms.open.none')}</p>
      <ul className="vo-set-list" data-testid="manage-rooms">{rooms.map(r => <RoomLine key={r.areaId} room={r} onSaved={again} />)}</ul>
    </>
  );
}
