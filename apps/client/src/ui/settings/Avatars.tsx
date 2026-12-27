import { useId, useRef, useState } from 'react';
import { formatDateTime, say } from '../../i18n/index.ts';
import { useT } from '../../i18n/start.ts';
import { office } from '../../net/office.ts';
import { refusalOf } from '../../net/words.ts';
import { useUi } from '../../store.ts';
import { Loading, useAsk, useList } from '../common/ask.tsx';
import { Button } from '../kit/Button.tsx';
import { Block, useSure } from './parts.tsx';

/** What `GET /api/admin/avatars` says: the format the office takes, and how many looks it keeps for people who have not come yet. */
interface AvatarsInfo { format: string; version: number; maxPeople: number; pending: number; importedAt: number | null }
/** What a dry run or an import answered. */
interface Outcome { dryRun: boolean; people: number; matched: number; applied: number; keptOwn: number; ambiguous: string[]; pending: string[]; ignored: string[] }

/**
 * The avatar import (server: apps/server/src/avatars.ts, format: packages/shared/src/avatars.ts):
 * owners choose a JSON file, see first what it would do, then import it. A look someone chose
 * themselves is never replaced.
 */
export function Avatars() {
  useUi(s => s.tick);
  const t = useT();
  const send = useAsk();
  const ask = useSure();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [turn, setTurn] = useState(0);
  const info = useList<AvatarsInfo>('/api/admin/avatars', json => (json && typeof json.pending === 'number' ? json as AvatarsInfo : null), turn);
  const [file, setFile] = useState<{ name: string; json: unknown } | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  if (!info.data) return <Loading failed={info.failed} again={info.again} />;

  const post = async (json: unknown, dryRun: boolean): Promise<Outcome | null> => {
    setBusy(true); setErrors([]);
    let r: { status: number; json: any };
    try { r = await office.api('POST', '/api/admin/avatars', { file: json, dryRun }); } catch { setBusy(false); useUi.getState().toast(say('common.noAnswer'), 'warn'); return null; }
    setBusy(false);
    if (r.status === 200) return r.json as Outcome;
    if (r.json?.code === 'bad_file' && Array.isArray(r.json.errors)) { setErrors(r.json.errors.map(String)); return null; }
    const why = refusalOf(r.status, r.json);
    useUi.getState().toast(why.code ? say('common.code', { text: say(why.key), code: why.code }) : say(why.key), 'warn');
    return null;
  };
  const choose = async (f: File | undefined) => {
    setOutcome(null); setErrors([]); setFile(null);
    if (!f) return;
    let json: unknown;
    try { json = JSON.parse(await f.text()); } catch { setErrors([t('avatars.notJson')]); return; }
    setFile({ name: f.name, json });
    setOutcome(await post(json, true));
  };
  const run = async () => {
    if (!file) return;
    const done = await post(file.json, false);
    if (!done) return;
    setOutcome(done); setFile(null);
    if (input.current) input.current.value = '';
    useUi.getState().toast(t('avatars.done', { count: done.applied }));
    setTurn(n => n + 1);
  };
  const forget = () => ask({
    title: t('avatars.forget.title'), text: t('avatars.forget.text', { count: info.data!.pending }), action: t('avatars.forget'), danger: true,
    run: async () => { if (await send('DELETE', '/api/admin/avatars', undefined, t('avatars.forget.done'))) setTurn(n => n + 1); },
  });
  const { pending, importedAt, maxPeople } = info.data;
  return (
    <>
      <p className="vo-set-note">{t('avatars.intro')}</p>
      <Block title={t('avatars.file')}>
        <span className="vo-field">
          <label className="vo-field-label" htmlFor={id}>{t('avatars.choose')}</label>
          <input ref={input} id={id} className="vo-input" type="file" accept="application/json,.json" data-testid="avatars-file" aria-describedby={`${id}-hint`} disabled={busy} onChange={e => void choose(e.target.files?.[0])} />
          <span className="vo-field-hint" id={`${id}-hint`}>{t('avatars.choose.hint', { max: maxPeople })}</span>
        </span>
        {errors.length > 0 && (
          <div className="vo-problem" role="alert" data-testid="avatars-errors">
            <p>{t('avatars.errors')}</p>
            <ul>{errors.map((e, i) => <li key={i}><code>{e}</code></li>)}</ul>
          </div>
        )}
        {outcome && (
          <div className="vo-set-avatars-outcome" role="status" data-testid="avatars-outcome" data-dry={outcome.dryRun}>
            <p><b>{outcome.dryRun ? t('avatars.preview', { count: outcome.people }) : t('avatars.imported', { count: outcome.people })}</b></p>
            <ul>
              <li data-testid="avatars-applied">{t('avatars.applied', { count: outcome.applied })}</li>
              {outcome.keptOwn > 0 && <li data-testid="avatars-kept">{t('avatars.keptOwn', { count: outcome.keptOwn })}</li>}
              {outcome.pending.length > 0 && <li data-testid="avatars-pending">{t('avatars.pendingNew', { count: outcome.pending.length })}</li>}
              {outcome.ambiguous.length > 0 && <li data-testid="avatars-ambiguous">{t('avatars.ambiguous', { count: outcome.ambiguous.length, names: outcome.ambiguous.slice(0, 10).join(', ') })}</li>}
              {outcome.ignored.length > 0 && <li>{t('avatars.ignored', { words: outcome.ignored.join(', ') })}</li>}
            </ul>
            {outcome.dryRun && file && <Button variant="filled" data-testid="avatars-import" disabled={busy} onClick={() => void run()}>{t('avatars.import')}</Button>}
          </div>
        )}
      </Block>
      <Block title={t('avatars.kept')}>
        <p className="vo-set-note" data-testid="avatars-kept-count">{pending ? t('avatars.kept.some', { count: pending, when: importedAt ? formatDateTime(importedAt) : '' }) : t('avatars.kept.none')}</p>
        {pending > 0 && <Button variant="quiet" data-testid="avatars-forget" aria-haspopup="dialog" disabled={busy} onClick={forget}>{t('avatars.forget')}</Button>}
      </Block>
    </>
  );
}
