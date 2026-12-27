import { useId, useState } from 'react';
import { formatTime, say, type MessageKey } from '../../i18n/index.ts';
import { useT } from '../../i18n/start.ts';
import { office } from '../../net/office.ts';
import { useUi } from '../../store.ts';
import { Loading, useAsk, useList } from '../common/ask.tsx';
import { Button } from '../kit/Button.tsx';
import { Block, Tag, useSure } from './parts.tsx';
import { BusyFeeds } from './Busy.tsx';

/**
 * Aya: where people work today, read from the office presence list of one or more Aya
 * organisations. Owners decide for everyone: one master switch, and a list of connections, each
 * with its own write-only key. The key is never shown again; a connection only says whether one is
 * saved. (Server: apps/server/src/aya.ts and the routes under /api/admin/aya.)
 */

/** A connection as the office describes it (`AyaConnectionView`). Never with its key. */
export interface AyaConnectionInfo {
  id: string; label: string; baseUrl: string; orgId: string; enabled: boolean; peopleWorkspace: string; keySaved: boolean;
  features: { presence: { on: boolean; workspace: string } };
  sync: { ok: boolean; at: number | null; problem: string | null; goodAt: number | null; entries: number; matched: number };
}
export interface AyaSettingsInfo { enabled: boolean; connections: AyaConnectionInfo[] }
export interface AyaTestInfo { ok: boolean; problem: string | null; people: string; presence: string; entries: number; matched: number }

const PROBLEMS = ['not_configured', 'switched_off', 'unauthorized', 'forbidden', 'not_found', 'no_presence_list', 'timeout', 'network', 'server', 'bad_answer'] as const;
/** What a problem of Aya means, in plain words; null for a code the page does not know. */
export const problemKey = (code: string | null): MessageKey | null => (code && (PROBLEMS as readonly string[]).includes(code) ? `aya.problem.${code as (typeof PROBLEMS)[number]}` : null);
const problemText = (code: string | null): string => { const key = problemKey(code); return key ? say(key) : say('common.code', { text: say('manage.error.generic'), code: code ?? '' }); };
/** How one list came back in a test: readable, empty (perhaps the wrong workspace), not used, or a problem. */
const checkText = (state: string): string => (state === 'ok' ? say('aya.check.ok') : state === 'empty' ? say('aya.check.empty') : state === 'off' ? say('aya.check.off') : problemText(state));

export function Aya() {
  useUi(s => s.tick);
  const t = useT();
  const send = useAsk();
  const ask = useSure();
  const [turn, setTurn] = useState(0);
  const list = useList<AyaSettingsInfo>('/api/admin/aya', json => (json && Array.isArray(json.connections) ? json as AyaSettingsInfo : null), turn);
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const again = () => { setTurn(n => n + 1); };
  if (!list.data) return <Loading failed={list.failed} again={list.again} />;
  const { enabled, connections } = list.data;
  const master = (on: boolean) => ask({
    title: t(on ? 'aya.master.on.title' : 'aya.master.off.title'), text: t(on ? 'aya.master.on.text' : 'aya.master.off.text'),
    action: on ? t('office.switch.on') : t('office.switch.off'), danger: !on,
    run: async () => { if (await send('POST', '/api/admin/aya', { enabled: on }, t(on ? 'aya.master.done.on' : 'aya.master.done.off'))) again(); },
  });
  return (
    <>
      <p className="vo-set-note">{t('aya.intro')}</p>
      <ul className="vo-set-list">
        <li className="vo-set-item vo-set-item--switch" data-testid="aya-master" data-on={enabled}>
          <div className="vo-set-item-text"><span className="vo-set-item-title">{t('aya.master')}</span><span className="vo-set-item-meta" id="aya-master-text">{t('aya.master.text')}</span></div>
          <label className="vo-set-onoff">
            <span aria-hidden="true">{enabled ? t('office.state.on') : t('office.state.off')}</span>
            <input type="checkbox" role="switch" className="vo-switch-input" data-testid="aya-master-switch" aria-label={t('aya.master')} aria-describedby="aya-master-text" aria-haspopup="dialog" checked={enabled} onChange={e => master(e.target.checked)} />
          </label>
        </li>
      </ul>
      <Block title={t('aya.connections')}>
        <p className="vo-set-note">{t('aya.connections.text')}</p>
        {connections.length === 0 && editing !== 'new' && <p className="vo-set-note" data-testid="aya-none">{t('aya.connections.none')}</p>}
        <ul className="vo-set-list" data-testid="aya-connections">
          {connections.map(c => editing === c.id
            ? <li key={c.id} className="vo-set-item vo-aya-editing"><ConnectionForm before={c} onDone={() => { setEditing(null); again(); }} onCancel={() => setEditing(null)} /></li>
            : <ConnectionLine key={c.id} c={c} master={enabled} onEdit={() => setEditing(c.id)} onChanged={again} />)}
          {editing === 'new' && <li className="vo-set-item vo-aya-editing"><ConnectionForm before={null} onDone={() => { setEditing(null); again(); }} onCancel={() => setEditing(null)} /></li>}
        </ul>
        {editing === null && <Button icon="plus" data-testid="aya-add" onClick={() => setEditing('new')}>{t('aya.add')}</Button>}
      </Block>
      <p className="vo-set-note" data-testid="aya-busy-pointer">{t('busy.settings.where')} <Button variant="quiet" data-testid="aya-to-busy" onClick={() => useUi.getState().openFull('busy')}>{t('busy.settings.title')}</Button></p>
    </>
  );
}

/** One connection: its name, how the last reading went, and what can be done with it. */
function ConnectionLine({ c, master, onEdit, onChanged }: { c: AyaConnectionInfo; master: boolean; onEdit: () => void; onChanged: () => void }) {
  const t = useT();
  const send = useAsk();
  const ask = useSure();
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<AyaTestInfo | 'failed' | 'wait' | null>(null);
  const state = !master || !c.enabled ? t('aya.state.off')
    : c.sync.at === null ? t('aya.state.never')
    : c.sync.ok ? t('aya.state.ok', { time: formatTime(c.sync.at), entries: c.sync.entries, matched: c.sync.matched })
    : [t('aya.state.failed', { time: formatTime(c.sync.at), problem: problemText(c.sync.problem) }), c.sync.goodAt ? t('aya.state.kept', { time: formatTime(c.sync.goodAt) }) : ''].filter(Boolean).join(' ');
  const test = async () => {
    setTesting(true); setResult(null);
    try {
      const r = await office.api('POST', `/api/admin/aya/connections/${encodeURIComponent(c.id)}/test`, {});
      setResult(r.status === 200 && r.json && typeof r.json.ok === 'boolean' ? r.json as AyaTestInfo : r.status === 429 && r.json?.code === 'aya_test_wait' ? 'wait' : 'failed');
      if (r.status === 200) onChanged();
    } catch { setResult('failed'); } finally { setTesting(false); }
  };
  const remove = () => ask({
    title: t('aya.remove.title', { label: c.label }), text: t('aya.remove.text'), action: t('aya.remove'), danger: true,
    run: async () => { if (await send('DELETE', `/api/admin/aya/connections/${encodeURIComponent(c.id)}`, null, t('aya.done.removed', { label: c.label }))) onChanged(); },
  });
  return (
    <li className="vo-set-item vo-aya-conn" data-testid="aya-connection" data-connection={c.id} data-label={c.label} data-ok={c.sync.ok}>
      <div className="vo-set-item-text">
        <span className="vo-set-item-head"><span className="vo-set-item-title">{c.label}</span>{!c.enabled && <Tag>{t('aya.state.off')}</Tag>}</span>
        <span className="vo-set-item-meta vo-mono">{c.baseUrl}</span>
        <span className="vo-set-item-meta" data-testid="aya-connection-state">{state}</span>
        {result && <TestResult result={result} />}
        <BusyFeeds connId={c.id} label={c.label} />
      </div>
      <div className="vo-set-item-actions">
        <Button size="s" busy={testing} data-testid="aya-test" aria-label={t('aya.test.label', { label: c.label })} disabled={!master} onClick={() => void test()}>{testing ? t('aya.test.running') : t('aya.test')}</Button>
        <Button size="s" data-testid="aya-edit" aria-label={t('aya.edit.label', { label: c.label })} onClick={onEdit}>{t('aya.edit')}</Button>
        <Button size="s" variant="danger" data-testid="aya-remove" aria-label={t('aya.remove.label', { label: c.label })} onClick={remove}>{t('aya.remove')}</Button>
      </div>
    </li>
  );
}

function TestResult({ result }: { result: AyaTestInfo | 'failed' | 'wait' }) {
  const t = useT();
  // Another test ran a moment ago (one every 10 seconds for the office): a note, not a failure.
  if (result === 'wait') return <p className="vo-set-note" role="status" data-testid="aya-test-result" data-ok="wait">{t('manage.error.aya_test_wait')}</p>;
  if (result === 'failed') return <p className="vo-problem" role="alert" data-testid="aya-test-result" data-ok="false">{t('manage.error.generic')}</p>;
  const warn = !result.ok || result.people === 'empty' || result.presence === 'empty';
  return (
    <div className={`vo-aya-test${warn ? ' is-warn' : ''}`} role="status" data-testid="aya-test-result" data-ok={result.ok} data-problem={result.problem ?? ''}>
      <p>{result.ok ? t('aya.test.ok') : t('aya.test.failed', { problem: problemText(result.problem) })}</p>
      <ul>
        <li data-testid="aya-test-people">{t('aya.test.people', { state: checkText(result.people) })}</li>
        <li data-testid="aya-test-presence">{t('aya.test.presence', { state: checkText(result.presence) })}</li>
      </ul>
      {result.ok && result.presence === 'ok' && <p data-testid="aya-test-today">{t('aya.test.today', { count: result.entries, matched: result.matched })}</p>}
    </div>
  );
}

/** Adding a connection, or changing one. The key field is empty: typing replaces the saved key, "Remove key" deletes it. */
function ConnectionForm({ before, onDone, onCancel }: { before: AyaConnectionInfo | null; onDone: () => void; onCancel: () => void }) {
  const t = useT();
  const send = useAsk();
  const id = useId();
  const [label, setLabel] = useState(before?.label ?? '');
  const [baseUrl, setBaseUrl] = useState(before?.baseUrl ?? 'https://api.hey-aya.ai');
  const [orgId, setOrgId] = useState(before?.orgId ?? '');
  const [people, setPeople] = useState(before?.peopleWorkspace ?? '');
  const [presenceOn, setPresenceOn] = useState(before?.features.presence.on ?? true);
  const [presence, setPresence] = useState(before?.features.presence.workspace ?? '');
  const [enabled, setEnabled] = useState(before?.enabled ?? true);
  const [key, setKey] = useState('');
  const [dropKey, setDropKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const body: Record<string, unknown> = { label: label.trim(), baseUrl: baseUrl.trim(), orgId: orgId.trim(), peopleWorkspace: people.trim(), enabled, features: { presence: { on: presenceOn, workspace: presence.trim() } } };
    if (key.trim()) body.key = key.trim(); else if (dropKey) body.key = null;
    setBusy(true);
    const ok = before
      ? await send('PATCH', `/api/admin/aya/connections/${encodeURIComponent(before.id)}`, body, t('aya.done.saved', { label: label.trim() }))
      : await send('POST', '/api/admin/aya/connections', body, t('aya.done.added', { label: label.trim() }));
    setBusy(false);
    if (ok) onDone();
  };
  const field = (name: string, title: string, value: string, set: (v: string) => void, extra: { hint?: string; placeholder?: string; mono?: boolean; type?: string } = {}) => (
    <span className="vo-field">
      <label className="vo-field-label" htmlFor={`${id}-${name}`}>{title}</label>
      <input id={`${id}-${name}`} className={`vo-input${extra.mono ? ' vo-mono' : ''}`} type={extra.type ?? 'text'} autoComplete="off" spellCheck={false} data-testid={`aya-field-${name}`} placeholder={extra.placeholder} value={value} aria-describedby={extra.hint ? `${id}-${name}-hint` : undefined} onChange={e => set(e.target.value)} />
      {extra.hint && <span className="vo-field-hint" id={`${id}-${name}-hint`}>{extra.hint}</span>}
    </span>
  );
  return (
    <form className="vo-aya-form" data-testid="aya-form" aria-label={before ? t('aya.form.edit') : t('aya.form.new')} onSubmit={e => { e.preventDefault(); void save(); }}>
      <h5 className="vo-set-item-title">{before ? t('aya.form.edit') : t('aya.form.new')}</h5>
      {field('label', t('aya.field.label'), label, setLabel, { placeholder: t('aya.field.label.placeholder') })}
      {field('baseUrl', t('aya.field.baseUrl'), baseUrl, setBaseUrl, { hint: t('aya.field.baseUrl.hint'), mono: true, type: 'url' })}
      {field('org', t('aya.field.org'), orgId, setOrgId, { hint: t('aya.field.org.hint'), mono: true })}
      {field('people', t('aya.field.people'), people, setPeople, { hint: t('aya.field.people.hint'), placeholder: t('aya.field.workspace.placeholder'), mono: true })}
      <label className="vo-set-check"><input type="checkbox" data-testid="aya-field-presence-on" checked={presenceOn} onChange={e => setPresenceOn(e.target.checked)} /><span>{t('aya.feature.presence')}</span></label>
      <span className="vo-field-hint">{t('aya.feature.presence.text')}</span>
      {presenceOn && field('presence', t('aya.field.presence'), presence, setPresence, { hint: t('aya.field.presence.hint'), placeholder: t('aya.field.workspace.placeholder'), mono: true })}
      <span className="vo-field">
        <label className="vo-field-label" htmlFor={`${id}-key`}>{t('aya.field.key')}</label>
        {before && <span className="vo-field-hint" data-testid="aya-key-state">{before.keySaved && !dropKey ? t('aya.field.key.saved') : t('aya.field.key.none')}</span>}
        <input id={`${id}-key`} className="vo-input vo-mono" type="password" autoComplete="new-password" spellCheck={false} data-testid="aya-field-key" placeholder={before?.keySaved ? t('aya.field.key.replace') : t('aya.field.key.placeholder')} value={key} aria-describedby={`${id}-key-hint`} onChange={e => { setKey(e.target.value); setDropKey(false); }} />
        <span className="vo-field-hint" id={`${id}-key-hint`}>{t('aya.field.key.hint')}</span>
      </span>
      {before?.keySaved && !key && (
        <label className="vo-set-check"><input type="checkbox" data-testid="aya-key-remove" checked={dropKey} onChange={e => setDropKey(e.target.checked)} /><span>{t('aya.field.key.remove')}</span></label>
      )}
      <label className="vo-set-check"><input type="checkbox" data-testid="aya-field-enabled" checked={enabled} onChange={e => setEnabled(e.target.checked)} /><span>{t('aya.field.enabled')}</span></label>
      <div className="vo-set-item-actions">
        <Button type="submit" variant="filled" busy={busy} data-testid="aya-save">{t('common.save')}</Button>
        <Button variant="quiet" data-testid="aya-cancel" onClick={onCancel}>{t('common.cancel')}</Button>
      </div>
    </form>
  );
}
