import { useEffect, useState, type ReactNode } from 'react';
import { formatDate, formatTime, say } from '../../i18n/index.ts';
import { useT } from '../../i18n/start.ts';
import { AUDIT_KINDS, auditDays, auditKind, auditLine, type AuditDay, type AuditEntry, type AuditKind } from '../../model/manage.ts';
import { office } from '../../net/office.ts';
import { Button } from '../kit/Button.tsx';

/** The record of who did what in the office, newest first, a page at a time: by day, with the time on each line, and a filter over what is loaded. */
export function Log() {
  const t = useT();
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [days, setDays] = useState<number | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [filter, setFilter] = useState<AuditKind | 'all'>('all');
  const load = async (before: number | null) => {
    setState('loading');
    try {
      const r = await office.api('GET', `/api/admin/audit?limit=50${before ? `&before=${before}` : ''}`);
      if (r.status !== 200 || !Array.isArray(r.json?.entries)) { setState('failed'); return; }
      setEntries(old => (before && old ? [...old, ...r.json.entries] : r.json.entries));
      setNext(typeof r.json.next === 'number' ? r.json.next : null);
      setDays(typeof r.json.retentionDays === 'number' ? r.json.retentionDays : null);
      setState('ready');
    } catch { setState('failed'); }
  };
  useEffect(() => { void load(null); }, []);
  const sentence = (e: AuditEntry): ReactNode => {
    const line = auditLine(e);
    if ('key' in line) return say(line.key, { actor: line.actor ?? t('audit.someone'), target: line.target ?? t('audit.someoneTarget'), ...(line.count === undefined ? {} : { count: line.count }) });
    // An action the page has no sentence for is shown by the code the office gave it.
    return <>{line.actor ? `${line.actor}: ` : ''}<code>{line.code}</code></>;
  };
  const shown = (entries ?? []).filter(e => filter === 'all' || auditKind(e.action) === filter);
  const dayName = (d: AuditDay): string => d.which === 'today' ? t('cal.today') : d.which === 'yesterday' ? t('cal.yesterday') : formatDate(d.day);
  return (
    <>
      <p className="vo-set-note" data-testid="log-retention">{t('manage.log.text')} {days === null ? '' : days > 0 ? t('manage.log.retention', { count: days }) : t('manage.log.forever')}</p>
      {entries && entries.length === 0 && <div className="vo-set-empty"><p>{t('manage.log.none')}</p></div>}
      <div className="vo-chips" role="group" aria-label={t('manage.log.filter')}>
        {(['all', ...AUDIT_KINDS] as const).map(k => <button key={k} type="button" className="vo-chip" data-testid={`log-filter-${k}`} aria-pressed={filter === k} onClick={() => setFilter(k)}>{t(`manage.log.filter.${k}`)}</button>)}
      </div>
      {!!entries?.length && shown.length === 0 && <p className="vo-set-note" role="status" data-testid="log-filter-none">{t('manage.log.filter.none')}</p>}
      <div className="vo-set-log" data-testid="manage-log" data-filter={filter}>
        {auditDays(shown, Date.now()).map(d => (
          <section key={d.day} className="vo-set-day" data-testid="log-day" data-day={d.which}>
            <h4 className="vo-set-dayhead">{dayName(d)}</h4>
            <ol>
              {d.entries.map(e => (
                <li key={e.id} data-testid="log-entry" data-action={e.action}>
                  <time dateTime={new Date(e.at).toISOString()}>{formatTime(e.at)}</time>
                  <span>{sentence(e)}</span>
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>
      {state === 'loading' && <p className="vo-set-note" role="status">{t('app.loading')}</p>}
      {state === 'failed' && <div className="vo-set-empty" role="alert"><p className="vo-problem">{t('manage.loadFailed')}</p><Button size="s" onClick={() => void load(entries ? next : null)}>{t('common.tryAgain')}</Button></div>}
      {state === 'ready' && next !== null && <div className="vo-set-more"><Button data-testid="log-more" onClick={() => void load(next)}>{t('manage.log.more')}</Button></div>}
      {state === 'ready' && next === null && !!entries?.length && <p className="vo-set-note" data-testid="log-end">{t('manage.log.end')}</p>}
    </>
  );
}
