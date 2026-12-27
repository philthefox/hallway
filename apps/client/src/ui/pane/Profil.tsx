import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { fictional } from '../../model/demo.ts';
import { areaAt, type MemberRecord } from '@vo/shared';
import { useT } from '../../i18n/start.ts';
import { office } from '../../net/office.ts';
import { inTeamsClick, openLink, teamsCallLink, teamsChatLink } from '../../net/teamsHost.ts';
import { useUi } from '../../store.ts';
import { useAsk } from '../common/ask.tsx';
import { deskRefusal } from '../common/desks.ts';
import { Button, Icon, IconButton, Menu, Popover, Portrait, PresenceMark, placeAnchored, type MenuItem } from '../kit/index.ts';
import { copyLink } from '../links.tsx';
import { RemovalText } from '../common/removal.tsx';
import { Confirm, handingOff, useDialog } from '../Modal.tsx';
import { AYA_ICON, ayaToday, meetingLines, roleLabel, statusLabel, teamsNote, whereIs } from '../people.tsx';
import { BP, mapWidth, stage } from '../shell/index.ts';
import { useLead } from './shared.tsx';
import { usePeople } from './watch.ts';
import { useBusyLife } from '../busy/BusyPane.tsx';

/** Work addresses asked for so far, by member id. Null where the office knows none or may not tell. */
const addresses = new Map<string, string | null>();

/**
 * The work address of a person, for the buttons that open Teams. The office hands addresses out
 * one at a time, so it is asked when the Profil of a person opens, and only by someone who may.
 */
function useTeamsAddress(m: MemberRecord | undefined, allowed: boolean): string {
  const [, setLoaded] = useState(0);
  const id = allowed && m && m.role !== 'guest' ? m.id : null;
  useEffect(() => {
    if (!id || addresses.has(id)) return;
    let dead = false;
    void office.contact(id).then(
      // Only a clear answer is remembered. "Not now" is asked again the next time the Profil opens.
      c => { if (!c.keep) return; addresses.set(id, c.email); if (!dead) setLoaded(n => n + 1); },
      () => { /* no answer: ask again the next time */ },
    );
    return () => { dead = true; };
  }, [id]);
  return (id && addresses.get(id)) || '';
}

/** The Profil of one person: who they are, where they are, and what can be done with them. Next to their figure on the map or their line in the pane; a sheet from the bottom where the map area is narrow. */
export function Profil() {
  usePeople();
  const selected = useUi(s => s.selected);
  const m = selected ? office.mirror.member(selected) : undefined;
  const me = office.me;
  if (!m || !me || m.id === me.id) return null;
  return <Card key={m.id} m={m} me={me} />;
}

/** Where the Profil is anchored, in px of the page: the line of the person in the pane, else their figure on the map. Null when neither is in view. */
function anchorOf(id: string): { box: { left: number; top: number; right: number; bottom: number }; side: 'left' | 'right' } | null {
  const row = document.querySelector<HTMLElement>(`#vo-pane [data-member="${CSS.escape(id)}"]`);
  if (row) { const r = row.getBoundingClientRect(); return { box: { left: r.left, top: r.top, right: r.right, bottom: r.bottom }, side: 'left' }; }
  const on = stage()?.screenOf({ kind: 'member', id });
  const map = document.querySelector<HTMLElement>('.vo-map')?.getBoundingClientRect();
  if (!on || !map) return null;
  return { box: { left: map.left + on.x, top: map.top + on.y, right: map.left + on.x + on.w, bottom: map.top + on.y + on.h }, side: 'right' };
}

function Card({ m, me }: { m: MemberRecord; me: MemberRecord }) {
  const t = useT();
  const lead = useLead();
  const permissions = useUi(s => s.permissions);
  const teams = useUi(s => s.teams);
  const meetingEvents = useUi(s => s.meetingEvents);
  const ref = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const close = () => useUi.getState().set({ selected: null });
  const keys = useDialog(ref, close);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const address = useTeamsAddress(m, teams.available && me.role !== 'guest');
  const meeting = meetingLines(meetingEvents)(m);
  const hereDesk = office.floor ? areaAt(office.floor, me.x, me.y) : null;
  const canAssign = permissions.includes('admin.desks') && hereDesk?.kind === 'desk' && m.role !== 'guest' && m.deskId !== hereDesk.id;
  const inTeamsApp = async (link: string) => { if (!await openLink(link)) useUi.getState().toast(t('toast.popups')); };
  const status = m.online ? m.status : 'offline';
  // A guest is told nobody's desk, so nothing is said about it to a guest.
  const noDesk = me.role !== 'guest' && m.role !== 'guest' && m.deskId == null;
  const send = useAsk();
  const [question, setQuestion] = useState<'role' | 'remove' | null>(null);
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState(false);
  const sheet = mapWidth() < BP.sheet;
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  // Next to the person: placed when it opens and again when the page changes size. It does not chase a figure that walks.
  useLayoutEffect(() => {
    if (sheet) return;
    const place = () => {
      const el = ref.current;
      if (!el) return;
      const a = anchorOf(m.id), size = { w: el.offsetWidth, h: el.offsetHeight }, view = { w: innerWidth, h: innerHeight };
      setAt(a ? placeAnchored(a.box, size, view, a.side, 12) : { x: 16, y: 72 });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [sheet]);
  // A button that was pressed and is switched off while the office answers leaves the focus on nothing: it comes back to the Profil.
  useEffect(() => {
    const el = ref.current, on = document.activeElement;
    if (el && !question && !menu && !handingOff() && (!on || on === document.body)) el.focus({ preventScroll: true });
  }, [busy, question, menu]);
  const next = m.role === 'owner' ? 'member' : 'owner';
  const path = `/api/${m.role === 'guest' ? 'guests' : 'admin/members'}/${encodeURIComponent(m.id)}`;
  const run = async (what: 'role' | 'remove') => {
    setQuestion(null); setBusy(true);
    const done = what === 'role'
      ? await send('POST', `${path}/role`, { role: next }, t(`manage.done.role.${next}`, { name: m.name }))
      : await send('DELETE', path, undefined, t('manage.done.removed', { name: m.name }));
    if (!alive.current) return;
    setBusy(false);
    if (done && what === 'remove') close();
  };
  // Without a connection the wave goes nowhere: that is said instead of "you waved".
  const wave = () => { if (office.act('social.wave', { memberId: m.id })) useUi.getState().toast(t('toast.waved', { name: m.name })); else useUi.getState().toast(t('toast.notSent'), 'warn'); };
  const walk = () => { office.act('move.toMember', { memberId: m.id }); close(); if (sheet) useUi.getState().closePane(); };
  const owner = permissions.includes('admin.members');
  const items: MenuItem[] = [
    ...(address ? [{ id: 'call', label: t('card.call'), icon: 'call' as const, onSelect: () => void inTeamsApp(teamsCallLink(address)) }] : []),
    { id: 'link', label: t('card.copyLink'), icon: 'link', onSelect: () => void copyLink(`member:${m.id}`), testid: 'card-link' },
    ...(canAssign ? [{ id: 'desk', label: t('card.giveDesk'), icon: 'desk' as const, onSelect: () => void office.desk('assign', hereDesk!.id, m.id).then(r => { if (!r.ok) useUi.getState().toast(deskRefusal(r), 'warn'); }) }] : []),
    ...(owner && m.role !== 'guest' ? [{ id: 'role', label: m.role === 'owner' ? t('card.makeMember') : t('card.makeOwner'), icon: 'owner' as const, disabled: busy, onSelect: () => setQuestion('role'), testid: 'card-role' }] : []),
    ...(owner ? [{ id: 'remove', label: t('card.remove'), icon: 'remove' as const, danger: true, disabled: busy, onSelect: () => setQuestion('remove'), testid: 'card-remove' }] : []),
  ];
  const where = m.online ? whereIs(m) : '';
  const life = useBusyLife(m.id);
  return (
    <>
      <div
        ref={ref} className={`vo-profil${sheet ? ' vo-profil--sheet' : ''}`} role="dialog" aria-label={t('card.label', { name: m.name })} tabIndex={-1} onKeyDown={keys} data-testid="member-card"
        style={sheet ? undefined : at ? { left: at.x, top: at.y } : { left: 0, top: 0, visibility: 'hidden' }}
      >
        <div className="vo-profil-head">
          <Portrait outfit={m.outfit} size={64} absent={!m.online} />
          <div className="vo-profil-who">
            <h2 title={m.name}>{m.name}{m.handRaised && <span className="vo-pane-hand"><Icon name="hand" size={16} /><span className="vo-sr">{t('people.hand')}</span></span>}</h2>
            <span className="vo-profil-line" data-testid="card-status"><PresenceMark status={status} meeting={!!meeting} feierabend={m.off === 'feierabend'} />{statusLabel(!m.online && m.off === 'feierabend' ? 'feierabend' : status)}{m.role !== 'member' ? ` · ${roleLabel(m.role)}` : ''}</span>
            {(m.statusText || teamsNote(m)) && <span className="vo-profil-line">{[teamsNote(m), fictional(m.statusText, t)].filter(Boolean).join(' · ')}</span>}
            {meeting && <span className="vo-profil-line" data-testid="row-meeting"><Icon name="meet" size={16} />{meeting}</span>}
            {life && <span className="vo-profil-line" data-testid="card-life">{life}</span>}
            {where && <span className="vo-profil-line"><Icon name="door" size={16} />{where}</span>}
            {m.aya && (
              <span className="vo-profil-line vo-profil-aya" data-testid="card-aya" data-kind={m.aya.kind}>
                <Icon name={AYA_ICON[m.aya.kind]} size={16} />
                <span>{ayaToday(m.aya)}{m.aya.note && <span className="vo-profil-aya-note"> · {t('aya.note', { note: m.aya.note })}</span>}</span>
                {m.aya.link && <a className="vo-profil-aya-link" href={m.aya.link} target="_blank" rel="noopener noreferrer" data-testid="card-aya-link" aria-label={t('aya.open.label', { name: m.name })} onClick={inTeamsClick(m.aya.link)}>{t('aya.open')}</a>}
              </span>
            )}
          </div>
          <IconButton icon="close" label={t('common.close')} onClick={close} />
        </div>
        {!m.online && <p className="vo-pane-note" data-testid={m.joined === false ? 'card-not-joined' : m.off === 'feierabend' ? 'card-feierabend' : undefined}>{t(m.joined === false ? 'card.notJoined' : m.off === 'feierabend' ? 'card.feierabend' : 'card.offline')}</p>}
        {m.online && m.status === 'brb' && <p className="vo-pane-note" data-testid="card-brb">{t('card.brb')}</p>}
        {m.online && m.status === 'focus' && <p className="vo-pane-note" data-testid="card-focus">{t('card.focus')}</p>}
        {noDesk && <p className="vo-pane-note">{t('card.noDesk')}</p>}
        <div className="vo-profil-actions">
          {m.online && <Button variant={lead} icon="walk" data-testid="card-walk" onClick={walk}>{t('card.walk')}</Button>}
          {m.online && <Button icon="wave" data-testid="card-wave" onClick={wave}>{t('card.wave')}</Button>}
          {m.online && (me.following === m.id
            ? <Button icon="follow" aria-pressed="true" onClick={() => office.act('social.unfollow')}>{t('card.unfollow')}</Button>
            : <Button icon="follow" onClick={() => office.act('social.follow', { memberId: m.id })}>{t('card.follow')}</Button>)}
          {/* Someone who is out is reached in Teams (docs/architecture/08-presence-end-of-day.md): the message is the first thing to do, there is nobody to walk to or wave at. */}
          {address && <Button icon="chat" variant={m.online ? undefined : lead} data-testid="card-chat" onClick={() => void inTeamsApp(teamsChatLink(address))}>{t('card.chat')}</Button>}
          <span ref={more as never}><IconButton icon="more" label={t('card.more')} data-testid="card-more" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(v => !v)} /></span>
        </div>
        <Popover anchor={more.current} open={menu} onClose={() => setMenu(false)} placement="below" label={t('card.more')} menu>
          <Menu label={t('card.more')} items={items.map(i => ({ ...i, onSelect: () => { setMenu(false); i.onSelect(); } }))} />
        </Popover>
      </div>
      {question === 'role' && (
        <Confirm title={t(`card.role.${next}.title`, { name: m.name })} action={m.role === 'owner' ? t('card.makeMember') : t('card.makeOwner')} onNo={() => setQuestion(null)} onYes={() => void run('role')}>
          <p>{t(`card.role.${next}.text`, { name: m.name })}</p>
        </Confirm>
      )}
      {question === 'remove' && (m.role === 'guest' ? (
        <Confirm title={t('card.remove.confirm', { name: m.name })} action={t('card.remove')} danger onNo={() => setQuestion(null)} onYes={() => void run('remove')}>
          <p>{t('card.remove.guest.text', { name: m.name })}</p>
        </Confirm>
      ) : (
        <Confirm title={t('manage.remove.title', { name: m.name })} action={t('manage.remove.confirm')} danger onNo={() => setQuestion(null)} onYes={() => void run('remove')}>
          <RemovalText />
        </Confirm>
      ))}
    </>
  );
}
