import { useState } from 'react';
import { say } from '../../i18n/index.ts';
import { lastLine, triedLine, type DirectoryInfo, type DirectoryResult } from '../../model/directory.ts';
import { useT } from '../../i18n/start.ts';
import { office } from '../../net/office.ts';
import { refusalOf } from '../../net/words.ts';
import { useUi } from '../../store.ts';
import { useAsk, useList } from '../common/ask.tsx';
import { Button } from '../kit/Button.tsx';

/**
 * The directory of the organisation, at the head of the members (server: apps/server/src/directory.ts):
 * when it was read last and what that found, a reading now, and the people owners removed, who
 * stay out until they are brought back. Shown only where the office reads the directory.
 */
export function DirectoryBlock() {
  const t = useT();
  const send = useAsk();
  const [turn, setTurn] = useState(0);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState<DirectoryResult | null>(null);
  const info = useList<DirectoryInfo>('/api/admin/directory', json => (json && typeof json.enabled === 'boolean' ? json as DirectoryInfo : null), turn);
  if (!info.data?.enabled) return null;
  const { last, leftOut, everyHours } = info.data;
  const read = async () => {
    setBusy(true);
    const toast = useUi.getState().toast;
    try {
      const r = await office.api('POST', '/api/admin/directory');
      if (r.status === 200 && r.json?.result?.ok) toast(t('directory.synced', { count: r.json.result.listed }));
      else if (r.status === 200) toast(t('directory.syncFailed'), 'warn');
      else { const why = refusalOf(r.status, r.json); toast(why.code ? say('common.code', { text: say(why.key), code: why.code }) : say(why.key), 'warn'); }
    } catch { toast(say('common.noAnswer'), 'warn'); }
    setBusy(false);
    setTurn(n => n + 1);
  };
  const tryOut = async () => {
    setBusy(true);
    try {
      const r = await office.api('POST', '/api/admin/directory/try');
      if (r.status === 200 && r.json?.result) setTried(r.json.result as DirectoryResult);
      else { const why = refusalOf(r.status, r.json); useUi.getState().toast(why.code ? say('common.code', { text: say(why.key), code: why.code }) : say(why.key), 'warn'); }
    } catch { useUi.getState().toast(say('common.noAnswer'), 'warn'); }
    setBusy(false);
  };
  return (
    <section className="vo-set-block vo-set-directory" data-testid="directory" aria-labelledby="vo-directory-head">
      <h4 className="vo-set-head" id="vo-directory-head">{t('directory.title')}</h4>
      <p className="vo-set-note">{t('directory.text', { hours: everyHours ?? 6 })}</p>
      <p className="vo-set-note" data-testid="directory-last" data-problem={last?.problem ?? ''}>{lastLine(last)}</p>
      <div className="vo-set-row">
        <Button data-testid="directory-sync" disabled={busy} onClick={() => void read()}>{t('directory.sync')}</Button>
        <Button variant="quiet" data-testid="directory-try" disabled={busy} onClick={() => void tryOut()}>{t('directory.try')}</Button>
        {leftOut > 0 && (
          <>
            <span className="vo-set-note" data-testid="directory-left-out">{t('directory.leftOut', { count: leftOut })}</span>
            <Button variant="quiet" data-testid="directory-left-out-clear" disabled={busy} onClick={() => void send('DELETE', '/api/admin/directory/left-out', undefined, t('directory.leftOut.done')).then(ok => { if (ok) setTurn(n => n + 1); })}>{t('directory.leftOut.clear')}</Button>
          </>
        )}
      </div>
      {tried && <p className="vo-set-note" role="status" data-testid="directory-tried" data-problem={tried.problem ?? ''}>{triedLine(tried)}</p>}
      {tried && !!tried.pairs?.length && (
        <div className="vo-set-note" data-testid="directory-pairs">
          {t('directory.pairs')}
          <ul>{tried.pairs.map((p, i) => <li key={i}>{t(p.kind === 'merge' ? 'directory.pair.merge' : 'directory.pair.claim', { placeholder: p.placeholder, person: p.person })}</li>)}</ul>
        </div>
      )}
      {tried && !!tried.unclaimed?.length && <p className="vo-set-note" data-testid="directory-unclaimed">{t('directory.unclaimed', { names: tried.unclaimed.join(', ') })}</p>}
    </section>
  );
}
