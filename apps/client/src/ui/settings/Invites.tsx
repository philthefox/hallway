import { useState } from 'react';
import { useT } from '../../i18n/start.ts';
import { office } from '../../net/office.ts';
import { useUi } from '../../store.ts';
import { Button } from '../kit/Button.tsx';
import { copyAndSay } from '../links.tsx';

/** The short way to a guest: one link for one person. Everyone who may invite has it; owners look after all links under "Guests". */
export function Invites() {
  const t = useT();
  const owner = useUi(s => s.permissions.includes('admin.members'));
  const [url, setUrl] = useState('');
  const [hours, setHours] = useState(24);
  const [error, setError] = useState<'invite.error' | 'invite.error.denied' | 'common.noAnswer' | null>(null);
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true); setError(null);
    try {
      const r = await office.api('POST', '/api/invites', { hours, maxUses: 1 });
      if (r.status === 200 && typeof r.json?.url === 'string') setUrl(r.json.url); else setError(r.status === 403 ? 'invite.error.denied' : 'invite.error');
    } catch { setError('common.noAnswer'); }
    setBusy(false);
  };
  return (
    <>
      <p className="vo-set-note">{t('invite.text')}</p>
      {!url && (
        <div className="vo-set-form">
          <label className="vo-set-field" htmlFor="invite-hours"><span>{t('invite.valid')}</span>
            <select id="invite-hours" className="vo-select" value={hours} onChange={e => setHours(Number(e.target.value))}>
              <option value={1}>{t('invite.hour')}</option><option value={24}>{t('invite.day')}</option><option value={168}>{t('invite.week')}</option>
            </select>
          </label>
          <Button variant="filled" data-testid="invite-create" disabled={busy} onClick={() => void create()}>{t('invite.create')}</Button>
        </div>
      )}
      {url && (
        <div className="vo-set-made">
          <p className="vo-set-made-title">{t('manage.invites.once')}</p>
          <div className="vo-set-copy">
            <input readOnly className="vo-input" value={url} aria-label={t('invite.link')} data-testid="invite-link" onFocus={e => e.target.select()} />
            <Button variant="filled" icon="copy" onClick={() => void copyAndSay(url)}>{t('common.copy')}</Button>
          </div>
        </div>
      )}
      {error && <p className="vo-problem" role="alert">{t(error)}</p>}
      {owner && <p className="vo-set-links"><button type="button" className="vo-set-link" onClick={() => useUi.getState().openFull('guests')}>{t('invite.all')}</button></p>}
    </>
  );
}
