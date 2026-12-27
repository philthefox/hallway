import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { formatList } from '../../i18n/index.ts';
import { useT } from '../../i18n/start.ts';
import { announcements, sceneKey, type Said, type Scene } from '../../model/places.ts';
import { office } from '../../net/office.ts';
import { useOffice } from '../../store.ts';

// ---- saying something to a screen reader, from anywhere ------------------------------------------

/** What the two regions hold. The same sentence twice in a row is still read twice: the turn of its region counts up. */
type Tone = 'polite' | 'assertive';
let live: Record<Tone, { text: string; turn: number }> = { polite: { text: '', turn: 0 }, assertive: { text: '', turn: 0 } };
const listeners = new Set<() => void>();
const subscribe = (fn: () => void): (() => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const snapshot = () => live;

/**
 * Says a sentence to a screen reader without showing it: `polite` waits its turn, `assertive`
 * interrupts and is for what went wrong. The sentence comes from the catalogue (`t()`), already in
 * the person's language. What the eye should see too is a toast, which is read out by itself.
 */
export function announce(text: string, tone: Tone = 'polite'): void {
  live = { ...live, [tone]: { text, turn: live[tone].turn + 1 } };
  for (const fn of [...listeners]) fn();
}

/** The two regions `announce` speaks through. Always on the page, empty: a screen reader only reads what is added to a region it already knows. */
export function LiveRegions() {
  const said = useSyncExternalStore(subscribe, snapshot, snapshot);
  return (
    <>
      <div className="vo-sr" role="status" aria-live="polite" aria-atomic="true" data-testid="live-polite"><span key={said.polite.turn}>{said.polite.text}</span></div>
      <div className="vo-sr" role="alert" aria-live="assertive" aria-atomic="true" data-testid="live-assertive"><span key={said.assertive.turn}>{said.assertive.text}</span></div>
    </>
  );
}

// ---- what the map shows with pictures, said aloud (moved here from the old Places.tsx unchanged) ---

function words(t: ReturnType<typeof useT>, s: Said): string {
  switch (s.kind) {
    case 'room': return s.others > 0 ? t('announce.roomWith', { room: s.room, count: s.others }) : t('announce.room', { room: s.room });
    case 'leftRoom': return t('announce.leftRoom', { room: s.room });
    case 'talking': return t('announce.talking', { names: formatList(s.names) });
    case 'joined': return t('announce.joined', { name: s.name });
    case 'left': return t('announce.left', { name: s.name });
    case 'alone': return t('announce.alone');
  }
}

/** How long the person has to stand still before a change is said: walking through three rooms says the last one only. */
const SETTLE_MS = 700;

/**
 * Says aloud what the map shows with pictures: arriving in a room, someone joining the
 * conversation, a conversation ending. A screen reader reads it from a region nobody sees. That a
 * meeting was started is said by the message of that moment (the toasts are read aloud as well).
 */
export function Announcer() {
  const t = useT();
  const [text, setText] = useState('');
  const settled = useRef<Scene | null>(null);
  // What of the office is said aloud, as one sentence: read whenever the office says something changed, and this part is drawn again only when the sentence is another one (nobody's steps inside a room change it).
  const seen = useOffice(() => {
    const me = office.me;
    if (!me) return '';
    const room = office.roomOf(me), group = office.myGroup();
    return JSON.stringify({
      room: room ? { id: room.id, name: room.name ?? null } : null,
      inRoom: room ? office.mirror.members().filter(m => m.id !== me.id && m.online && !m.waiting && office.roomOf(m)?.id === room.id).length : 0,
      group: group ? group.memberIds.filter(id => id !== me.id).map(id => ({ id, name: office.mirror.member(id)?.name ?? '' })) : null,
    });
  });
  const scene = useMemo((): Scene | null => {
    if (!seen) return null;
    const o = JSON.parse(seen) as { room: { id: number; name: string | null } | null; inRoom: number; group: { id: string; name: string }[] | null };
    return { room: o.room ? { id: o.room.id, name: o.room.name ?? t('talk.title.room') } : null, inRoom: o.inRoom, group: o.group };
  }, [seen, t]);
  const key = scene ? sceneKey(scene) : '';
  useEffect(() => {
    if (!scene) return;
    const timer = setTimeout(() => {
      const said = announcements(settled.current, scene).map(s => words(t, s));
      settled.current = scene;
      if (said.length) setText(said.join(' '));
    }, settled.current ? SETTLE_MS : 0);
    return () => clearTimeout(timer);
  }, [key]);
  return <div className="vo-sr" role="status" aria-live="polite" aria-atomic="true" data-testid="announcer">{text}</div>;
}
