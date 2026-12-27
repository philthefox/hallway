import { useEffect, useRef, useState, type RefObject } from 'react';
import { compareNames, formatDateTime } from '../../i18n/index.ts';
import { useT } from '../../i18n/start.ts';
import { membersFor, type AdminMember } from '../../model/manage.ts';
import { windowOf } from '../../model/people.ts';
import { office } from '../../net/office.ts';
import { useUi } from '../../store.ts';
import { Loading, useAsk, useList } from '../common/ask.tsx';
import { RemovalText } from '../common/removal.tsx';
import { Button } from '../kit/Button.tsx';
import { SegmentedControl } from '../kit/choices.tsx';
import { roleLabel } from '../people.tsx';
import { DirectoryBlock } from './Directory.tsx';
import { useDeskOf } from './Desks.tsx';
import { STACKED, Tag, useMedia, useSure } from './parts.tsx';

/** The height of one member in the list in pixels, as the style sheet sets it: the long list counts with it. Taller where the lines stack. */
export const MEMBER_H = 64, MEMBER_H_STACKED = 104;

function MemberLine({ m, at, of, self, deskOf, busy, onRole, onBlock, onUnblock, onRemove, onResetName }: {
  /** Where the line stands in the whole list and how long that is: only a part of a long list is on the page, and a screen reader is told the real numbers. */
  m: AdminMember; at: number; of: number; self: boolean; deskOf: (id: number) => string; busy: boolean;
  onRole: () => void; onBlock: () => void; onUnblock: () => void; onRemove: () => void; onResetName: () => void;
}) {
  const t = useT();
  const seen = m.connection === 'online' ? t('manage.member.online') : m.connection === 'never' || m.lastSeenAt == null ? t('manage.member.never') : t('manage.member.lastSeen', { when: formatDateTime(m.lastSeenAt) });
  // Who chose their own name: the one from Microsoft stands next to it, so an owner knows who it is.
  const facts = [...(m.chosenName && m.msName ? [t('manage.member.msName', { name: m.msName })] : []), m.email, seen, m.deskId == null ? t('manage.member.noDesk') : t('manage.member.desk', { desk: deskOf(m.deskId) }), ...(m.teamsConnected ? [t('manage.member.teams')] : [])].filter(Boolean).join(' · ');
  return (
    <li className={`vo-set-item vo-set-item--member${m.blocked ? ' is-blocked' : ''}`} aria-setsize={of} aria-posinset={at} data-testid="manage-member" data-member={m.id} data-role={m.role} data-connection={m.connection} data-blocked={m.blocked}>
      <div className="vo-set-item-text">
        <span className="vo-set-item-head">
          <span className="vo-set-item-title" title={m.name}>{m.name}</span>
          <Tag testid="member-role">{roleLabel(m.role)}</Tag>
          {self && <Tag>{t('manage.member.you')}</Tag>}
          {m.blocked && <Tag tone="warn">{t('manage.member.blocked')}</Tag>}
          {m.ownerByConfig && <Tag>{t('manage.member.byConfig')}</Tag>}
          {m.directory === 'gone' && <Tag tone="warn" testid="member-directory-gone">{t('manage.member.directoryGone')}</Tag>}
        </span>
        <span className="vo-set-item-meta" title={facts}>{facts}</span>
      </div>
      <div className="vo-set-item-actions">
        <Button size="s" variant="quiet" data-testid="member-role-change" disabled={busy} aria-haspopup="dialog" aria-label={m.role === 'owner' ? t('manage.member.makeMember.label', { name: m.name }) : t('manage.member.makeOwner.label', { name: m.name })} onClick={onRole}>
          {m.role === 'owner' ? t('card.makeMember') : t('card.makeOwner')}
        </Button>
        {m.chosenName && <Button size="s" variant="quiet" data-testid="member-name-reset" disabled={busy} aria-haspopup="dialog" aria-label={t('manage.member.resetName.label', { name: m.name })} onClick={onResetName}>{t('manage.member.resetName')}</Button>}
        {/* Nobody blocks or removes themselves here: leaving is under one's own data. */}
        {!self && (m.blocked
          ? <Button size="s" variant="quiet" data-testid="member-unblock" disabled={busy} aria-label={t('manage.member.unblock.label', { name: m.name })} onClick={onUnblock}>{t('manage.member.unblock')}</Button>
          : <Button size="s" variant="quiet" data-testid="member-block" disabled={busy} aria-haspopup="dialog" aria-label={t('manage.member.block.label', { name: m.name })} onClick={onBlock}>{t('manage.member.block')}</Button>)}
        {!self && <Button size="s" variant="danger" className="vo-btn--quiet" data-testid="member-remove" disabled={busy} aria-haspopup="dialog" aria-label={t('manage.member.remove.label', { name: m.name })} onClick={onRemove}>{t('card.remove')}</Button>}
      </div>
    </li>
  );
}

/** Everyone who belongs to the office. The list can be long: only the lines in view are on the page (`windowOf`). */
function All({ scroller }: { scroller: RefObject<HTMLElement | null> }) {
  useUi(s => s.tick);
  const t = useT();
  const send = useAsk();
  const ask = useSure();
  const deskOf = useDeskOf();
  const [query, setQuery] = useState('');
  /** Counts what was done from a question, so that the list is asked for again after it. */
  const [turn, setTurn] = useState(0);
  // Asked again whenever the office itself shows a change: someone comes or goes, a role or a desk changes.
  const live = office.mirror.members().filter(m => m.role !== 'guest').map(m => `${m.id}${m.role[0]}${m.online ? 1 : 0}${m.joined === false ? 0 : 1}${m.deskId ?? ''}${m.name}`).join();
  const { data, failed, again } = useList<AdminMember[]>('/api/admin/members', json => (Array.isArray(json?.members) ? json.members : null), `${turn}:${live}`);
  const [busy, setBusy] = useState('');
  const [scroll, setScroll] = useState({ top: 0, height: 480 });
  const list = useRef<HTMLUListElement>(null);
  const rowHeight = useMedia(STACKED) ? MEMBER_H_STACKED : MEMBER_H;
  const shown = data ? membersFor(data, query, office.selfId, compareNames) : [];
  const measure = () => { const el = scroller.current; if (el) setScroll(s => (s.top === el.scrollTop && s.height === el.clientHeight ? s : { top: el.scrollTop, height: el.clientHeight })); };
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    measure();
    el.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    return () => { el.removeEventListener('scroll', measure); window.removeEventListener('resize', measure); };
  }, [shown.length]);
  // Where the list starts inside what scrolls: the head of the section and the search stand above it.
  const offset = (() => { const el = list.current, box = scroller.current; return el && box ? el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop : 0; })();
  const view = windowOf(shown.map(() => rowHeight), scroll.top - offset, scroll.height);

  const run = async (m: AdminMember, method: string, path: string, body: unknown, done: string) => {
    setBusy(m.id);
    await send(method, path, body, done);
    setBusy('');
    again();
  };
  const member = (m: AdminMember) => `/api/admin/members/${encodeURIComponent(m.id)}`;
  const after = () => setTurn(n => n + 1);
  // The same question the Profil of a person asks: what someone may do does not change with one click.
  const role = (m: AdminMember) => {
    const next = m.role === 'owner' ? 'member' : 'owner';
    ask({ title: t(`card.role.${next}.title`, { name: m.name }), text: t(`card.role.${next}.text`, { name: m.name }), action: m.role === 'owner' ? t('card.makeMember') : t('card.makeOwner'), run: () => void send('POST', `${member(m)}/role`, { role: next }, t(`manage.done.role.${next}`, { name: m.name })).then(after) });
  };
  const block = (m: AdminMember) => ask({ title: t('manage.block.title', { name: m.name }), text: t('manage.block.text'), action: t('manage.member.block'), danger: true, run: () => void send('POST', `${member(m)}/block`, undefined, t('manage.done.blocked', { name: m.name })).then(after) });
  const resetName = (m: AdminMember) => ask({ title: t('manage.resetName.title', { name: m.name }), text: t('manage.resetName.text', { name: m.msName ?? '' }), action: t('manage.member.resetName'), run: () => void send('POST', `${member(m)}/name`, { name: null }, t('manage.done.nameReset', { name: m.msName ?? '' })).then(after) });
  const remove = (m: AdminMember) => ask({ title: t('manage.remove.title', { name: m.name }), text: <RemovalText />, action: t('manage.remove.confirm'), danger: true, run: () => void send('DELETE', member(m), undefined, t('manage.done.removed', { name: m.name })).then(after) });
  const q = query.trim();
  return (
    <>
      <div className="vo-set-search">
        <input type="search" className="vo-input" data-testid="manage-search" placeholder={t('manage.members.search')} aria-label={t('manage.members.search.label')} value={query} onChange={e => setQuery(e.target.value)} />
        {data && <span className="vo-set-count" role="status" data-testid="manage-count">{t('manage.members.count', { count: shown.length })}</span>}
      </div>
      {!data && <Loading failed={failed} again={again} />}
      {data && q && shown.length === 0 && <div className="vo-set-empty" role="status"><p>{t('manage.members.none', { query: q })}</p></div>}
      <ul ref={list} className="vo-set-list" data-testid="manage-members" data-total={shown.length}>
        {view.before > 0 && <li style={{ height: view.before }} aria-hidden="true" />}
        {shown.slice(view.start, view.end).map((m, i) => (
          <MemberLine
            key={m.id} m={m} at={view.start + i + 1} of={shown.length} self={m.id === office.selfId} deskOf={deskOf} busy={busy === m.id}
            onRole={() => role(m)} onBlock={() => block(m)} onRemove={() => remove(m)} onResetName={() => resetName(m)}
            onUnblock={() => void run(m, 'DELETE', `/api/admin/blocks/${m.blockId}`, undefined, t('manage.done.unblocked', { name: m.name }))}
          />
        ))}
        {view.after > 0 && <li style={{ height: view.after }} aria-hidden="true" />}
      </ul>
    </>
  );
}

interface Block { id: number; name: string; email: string; blockedAt: number; blockedBy: string; blockedByName: string | null; memberId: string | null }

/** The accounts that are kept out, also those whose member is gone. */
function Blocked() {
  const t = useT();
  const send = useAsk();
  const { data, failed, again } = useList<Block[]>('/api/admin/blocks', json => (Array.isArray(json?.blocks) ? json.blocks : null));
  if (!data) return <Loading failed={failed} again={again} />;
  if (!data.length) return <div className="vo-set-empty" data-testid="blocked-none"><p>{t('manage.blocked.none')}</p></div>;
  return (
    <ul className="vo-set-list">
      {data.map(b => (
        <li className="vo-set-item" key={b.id} data-testid="manage-block">
          <div className="vo-set-item-text">
            <span className="vo-set-item-title" title={b.name}>{b.name}</span>
            <span className="vo-set-item-meta">{[b.email, b.blockedByName ? t('manage.blocked.by', { when: formatDateTime(b.blockedAt), name: b.blockedByName }) : t('manage.blocked.byUnknown', { when: formatDateTime(b.blockedAt) })].filter(Boolean).join(' · ')}</span>
            {b.memberId == null && <span className="vo-set-item-meta">{t('manage.blocked.gone')}</span>}
          </div>
          <div className="vo-set-item-actions">
            <Button size="s" data-testid="block-lift" aria-label={t('manage.member.unblock.label', { name: b.name })} onClick={async () => { await send('DELETE', `/api/admin/blocks/${b.id}`, undefined, t('manage.done.unblocked', { name: b.name })); again(); }}>{t('manage.member.unblock')}</Button>
          </div>
        </li>
      ))}
    </ul>
  );
}

/**
 * Who belongs to the office and who is kept out: one section, two lists. Which of them shows is the
 * store's (`blockedShown`), so that the content of the view can say `data-tab="blocked"`.
 */
export function Members({ scroller }: { scroller: RefObject<HTMLElement | null> }) {
  const t = useT();
  const blocked = useUi(s => s.blockedShown);
  // Left behind as "members": the next time the section opens, it opens on the list of everyone.
  useEffect(() => () => { useUi.getState().set({ blockedShown: false }); }, []);
  return (
    <>
      <SegmentedControl
        label={t('manage.members.filter')} value={blocked ? 'blocked' : 'members'} onChange={v => useUi.getState().set({ blockedShown: v === 'blocked' })}
        options={[{ value: 'members', label: t('manage.tab.members'), testid: 'members-all' }, { value: 'blocked', label: t('manage.tab.blocked'), testid: 'manage-tab-blocked' }]}
      />
      {!blocked && <DirectoryBlock />}
      {blocked ? <Blocked /> : <All scroller={scroller} />}
    </>
  );
}
