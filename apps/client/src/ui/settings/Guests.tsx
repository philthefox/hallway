import { useState } from 'react';
import { formatDateTime } from '../../i18n/index.ts';
import { useT } from '../../i18n/start.ts';
import { office } from '../../net/office.ts';
import { useUi } from '../../store.ts';
import { Loading, useAsk, useList } from '../common/ask.tsx';
import { Button } from '../kit/Button.tsx';
import { copyAndSay } from '../links.tsx';
import { Block } from './parts.tsx';

interface Invite { id: number; createdAt: number; expiresAt: number; maxUses: number; uses: number; createdBy: string; createdByName: string | null }

/** Who waits to be let in, which guests are in the office, and the invitation links that still work. */
export function Guests() {
  useUi(s => s.tick);
  const t = useT();
  const send = useAsk();
  const invites = useList<Invite[]>('/api/invites', json => (Array.isArray(json?.invites) ? json.invites : null));
  const [hours, setHours] = useState(24);
  const [uses, setUses] = useState(1);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<'invite.error' | 'invite.error.denied' | 'common.noAnswer' | null>(null);
  const members = office.mirror.members();
  const waiting = members.filter(m => m.waiting && m.id !== office.selfId);
  const present = members.filter(m => m.role === 'guest' && !m.waiting);
  const guest = (id: string) => `/api/guests/${encodeURIComponent(id)}`;
  const create = async () => {
    setBusy(true); setError(null);
    try {
      const r = await office.api('POST', '/api/invites', { hours, maxUses: Math.min(20, Math.max(1, Math.floor(uses) || 1)) });
      if (r.status === 200 && typeof r.json?.url === 'string') { setUrl(r.json.url); invites.again(); } else setError(r.status === 403 ? 'invite.error.denied' : 'invite.error');
    } catch { setError('common.noAnswer'); }
    setBusy(false);
  };
  return (
    <>
      <Block title={t('people.waiting')} id="manage-waiting">
        {waiting.length === 0 && <p className="vo-set-note" data-testid="waiting-none">{t('manage.guests.waiting.none')}</p>}
        <ul className="vo-set-list" aria-labelledby="manage-waiting">
          {waiting.map(m => (
            <li className="vo-set-item" key={m.id} data-testid="manage-waiting">
              <div className="vo-set-item-text"><span className="vo-set-item-title" title={m.name}>{m.name}</span></div>
              <div className="vo-set-item-actions">
                <Button size="s" variant="filled" data-testid="guest-admit" aria-label={t('people.admit.label', { name: m.name })} onClick={() => void send('POST', `${guest(m.id)}/admit`, undefined, t('manage.done.admitted', { name: m.name }))}>{t('people.admit')}</Button>
                <Button size="s" data-testid="guest-deny" aria-label={t('people.decline.label', { name: m.name })} onClick={() => void send('POST', `${guest(m.id)}/deny`, undefined, t('manage.done.denied', { name: m.name }))}>{t('people.decline')}</Button>
              </div>
            </li>
          ))}
        </ul>
      </Block>

      <Block title={t('manage.guests.present')} id="manage-present">
        {present.length === 0 && <p className="vo-set-note">{t('manage.guests.present.none')}</p>}
        <ul className="vo-set-list" aria-labelledby="manage-present">
          {present.map(m => (
            <li className="vo-set-item" key={m.id} data-testid="manage-guest">
              <div className="vo-set-item-text"><span className="vo-set-item-title" title={m.name}>{m.name}</span></div>
              <div className="vo-set-item-actions">
                <Button size="s" variant="danger" data-testid="guest-remove" aria-label={t('manage.guests.remove.label', { name: m.name })} onClick={() => void send('DELETE', guest(m.id), undefined, t('manage.done.removed', { name: m.name }))}>{t('card.remove')}</Button>
              </div>
            </li>
          ))}
        </ul>
      </Block>

      <Block title={t('manage.invites')}>
        <p className="vo-set-note">{t('manage.invites.text')}</p>
        {!url ? (
          <div className="vo-set-form">
            <label className="vo-set-field" htmlFor="manage-hours"><span>{t('invite.valid')}</span>
              <select id="manage-hours" className="vo-select" data-testid="invite-hours" value={hours} onChange={e => setHours(Number(e.target.value))}>
                <option value={1}>{t('invite.hour')}</option><option value={24}>{t('invite.day')}</option><option value={168}>{t('invite.week')}</option>
              </select>
            </label>
            <label className="vo-set-field vo-set-field--number" htmlFor="manage-uses"><span>{t('manage.invites.maxUses')}</span>
              <input id="manage-uses" className="vo-input" data-testid="invite-uses" type="number" inputMode="numeric" min={1} max={20} value={uses} onChange={e => setUses(Number(e.target.value))} />
            </label>
            <Button variant="filled" data-testid="manage-invite-create" disabled={busy} onClick={() => void create()}>{t('invite.create')}</Button>
          </div>
        ) : (
          <div className="vo-set-made" data-testid="invite-made">
            <p className="vo-set-made-title">{t('manage.invites.once')}</p>
            <div className="vo-set-copy">
              <input readOnly className="vo-input" value={url} aria-label={t('invite.link')} data-testid="manage-invite-link" onFocus={e => e.target.select()} />
              <Button variant="filled" icon="copy" onClick={() => void copyAndSay(url)}>{t('common.copy')}</Button>
            </div>
            <div><Button size="s" data-testid="invite-another" onClick={() => setUrl('')}>{t('manage.invites.another')}</Button></div>
          </div>
        )}
        {error && <p className="vo-problem" role="alert">{t(error)}</p>}
        {!invites.data ? <Loading failed={invites.failed} again={invites.again} /> : invites.data.length === 0 ? <p className="vo-set-note" data-testid="invites-none">{t('manage.invites.none')}</p> : (
          <ul className="vo-set-list">
            {invites.data.map(i => {
              const until = formatDateTime(i.expiresAt);
              return (
                <li className="vo-set-item" key={i.id} data-testid="manage-invite" data-invite={i.id}>
                  <div className="vo-set-item-text">
                    <span className="vo-set-item-title">{t('manage.invites.state', { uses: i.uses, max: i.maxUses, until })}</span>
                    <span className="vo-set-item-meta">{i.createdByName ? t('manage.invites.row', { when: formatDateTime(i.createdAt), name: i.createdByName }) : t('manage.invites.rowUnknown', { when: formatDateTime(i.createdAt) })}</span>
                  </div>
                  <div className="vo-set-item-actions">
                    <Button size="s" variant="danger" data-testid="invite-revoke" aria-label={t('manage.invites.revoke.label', { until })} onClick={async () => { await send('DELETE', `/api/invites/${i.id}`, undefined, t('manage.done.revoked')); invites.again(); }}>{t('manage.invites.revoke')}</Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Block>
    </>
  );
}
