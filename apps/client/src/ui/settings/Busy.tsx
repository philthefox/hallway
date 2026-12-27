import { useEffect, useId, useState } from 'react';
import { BUSY_FEATURES, BUSY_FEEDS, type BusyFeature, type BusyFeed } from '@vo/shared';
import { formatTime, say, type MessageKey } from '../../i18n/index.ts';
import { useT } from '../../i18n/start.ts';
import { setSoundsOn, soundsOn } from '../../model/busy.ts';
import { office } from '../../net/office.ts';
import { useUi } from '../../store.ts';
import { Loading, useAsk, useList } from '../common/ask.tsx';
import { Button } from '../kit/Button.tsx';
import { Block } from './parts.tsx';
import { problemKey } from './Aya.tsx';
import { Ambience } from './Ambience.tsx';

/**
 * The lively office in the settings (docs/architecture/06-aya-busy-office.md): the owners' switch per feature, which list of
 * each connection to Aya feeds it (a preset, or set by hand), and everyone's own "Office sounds".
 * Server: apps/server/src/busy.ts and the routes under /api/admin/busy.
 */

export interface FeedMappingInfo {
  on: boolean; preset: string; workspace: string; spec: string; mode: 'transition' | 'created' | 'snapshot'; statusBrick: string;
  openValues: string[]; doneValues: string[]; labels: Record<string, string>; timeBrick: string; titleCol: string; subCol: string; domainOnly: boolean;
}
interface FeedState { at: number; ok: boolean; problem: string | null; records: number }
export interface BusyInfo {
  switches: Record<BusyFeature, boolean>; live: Record<BusyFeature, boolean>;
  presets: { id: string; feed: BusyFeed; org: string; label: string }[];
  connections: { id: string; label: string; orgId: string; feeds: Record<BusyFeed, FeedMappingInfo>; sync: Record<BusyFeed, FeedState | null> }[];
}
interface TestInfo { ok: boolean; problem: string | null; records: number; sample: { title: string } | null }

const problemText = (code: string | null): string => {
  if (code === 'mapping_incomplete' || code === 'budget') return say(`aya.problem.${code}`);
  const key = problemKey(code);
  return key ? say(key) : say('common.code', { text: say('manage.error.generic'), code: code ?? '' });
};
const useBusyInfo = (turn: number) => useList<BusyInfo>('/api/admin/busy', json => (json && json.switches && Array.isArray(json.connections) ? json as BusyInfo : null), turn);

/** The owners' switches, one per feature, on until switched off. Below the connections in the section Aya. */
export function BusySwitches() {
  const t = useT();
  const send = useAsk();
  const [turn, setTurn] = useState(0);
  const info = useBusyInfo(turn);
  // The look of the office needs no Aya: it is there while the switches of Aya load or fail.
  if (!info.data) return <Block title={t('busy.settings.title')}><Loading failed={info.failed} again={info.again} /><Ambience /></Block>;
  const { switches, live } = info.data;
  const change = async (f: BusyFeature, on: boolean) => {
    const what = t(`busy.switch.${f}`);
    if (await send('POST', '/api/admin/busy', { [f]: on }, t(on ? 'busy.switch.done.on' : 'busy.switch.done.off', { feature: what }))) setTurn(n => n + 1);
  };
  return (
    <Block title={t('busy.settings.title')}>
      <p className="vo-set-note">{t('busy.settings.text')}</p>
      <ul className="vo-set-list" data-testid="busy-switches">
        {BUSY_FEATURES.map(f => (
          <li key={f} className="vo-set-item vo-set-item--switch" data-testid="busy-switch" data-feature={f} data-on={switches[f]} data-live={live[f]}>
            <div className="vo-set-item-text">
              <span className="vo-set-item-title">{t(`busy.switch.${f}`)}</span>
              <span className="vo-set-item-meta" id={`busy-switch-${f}`}>{t(`busy.switch.${f}.text`)}{switches[f] ? ` · ${t(live[f] ? 'busy.state.live' : 'busy.state.unfed')}` : ''}</span>
            </div>
            <label className="vo-set-onoff">
              <span aria-hidden="true">{switches[f] ? t('office.state.on') : t('office.state.off')}</span>
              <input type="checkbox" role="switch" className="vo-switch-input" data-testid={`busy-switch-${f}`} aria-label={t(`busy.switch.${f}`)} aria-describedby={`busy-switch-${f}`} checked={switches[f]} onChange={e => void change(f, e.target.checked)} />
            </label>
          </li>
        ))}
      </ul>
      <Ambience />
    </Block>
  );
}

/**
 * The section "Lebendiges Büro" of the owners' settings: its own place in the navigation, reachable
 * whatever Aya answers. What is fed by Aya says so while Aya is off or has no connection; the look of
 * the office (daylight, weather, pet) needs no Aya at all.
 */
export function BusySection() {
  const t = useT();
  const aya = useList<{ enabled: boolean; connections: unknown[] }>('/api/admin/aya', json => (json && typeof json.enabled === 'boolean' && Array.isArray(json.connections) ? json : null));
  const off = !!aya.data && (!aya.data.enabled || aya.data.connections.length === 0);
  return (
    <>
      <p className="vo-set-note">{t('busy.settings.intro')}</p>
      {off && <p className="vo-set-note" data-testid="busy-aya-off">{t('busy.settings.ayaOff')} <Button variant="quiet" data-testid="busy-to-aya" onClick={() => useUi.getState().openFull('aya')}>{t('manage.tab.aya')}</Button></p>}
      <BusySwitches />
    </>
  );
}

/** Which lists of one connection feed the lively office: folded away under the connection. */
export function BusyFeeds({ connId, label }: { connId: string; label: string }) {
  const t = useT();
  const [turn, setTurn] = useState(0);
  const info = useBusyInfo(turn);
  const conn = info.data?.connections.find(c => c.id === connId);
  return (
    <details className="vo-busy-feeds" data-testid="busy-feeds" data-connection={connId}>
      <summary aria-label={t('busy.feeds.show', { label })}>{t('busy.feeds')}</summary>
      {!info.data ? <Loading failed={info.failed} again={info.again} /> : !conn ? null : (
        <>
          <p className="vo-set-note">{t('busy.feeds.text')}</p>
          <ul className="vo-set-list">
            {BUSY_FEEDS.map(f => <FeedLine key={`${f}:${JSON.stringify(conn.feeds[f])}`} connId={connId} feed={f} m={conn.feeds[f]} state={conn.sync[f]} presets={info.data!.presets.filter(p => p.feed === f)} onSaved={() => setTurn(n => n + 1)} />)}
          </ul>
        </>
      )}
    </details>
  );
}

function FeedLine({ connId, feed, m, state, presets, onSaved }: { connId: string; feed: BusyFeed; m: FeedMappingInfo; state: FeedState | null; presets: BusyInfo['presets']; onSaved: () => void }) {
  const t = useT();
  const send = useAsk();
  const id = useId();
  const [form, setForm] = useState<FeedMappingInfo>(m);
  const [result, setResult] = useState<TestInfo | 'wait' | 'failed' | null>(null);
  const [busy, setBusy] = useState(false);
  const name = t(`busy.feed.${feed}`);
  const path = `/api/admin/busy/connections/${encodeURIComponent(connId)}/feeds/${feed}`;
  const body = () => ({ on: form.on, workspace: form.workspace, spec: form.spec, mode: form.mode, statusBrick: form.statusBrick, openValues: form.openValues, doneValues: form.doneValues, timeBrick: form.timeBrick, titleCol: form.titleCol, subCol: form.subCol });
  const save = async (next: Record<string, unknown> = body()) => { setBusy(true); const ok = await send('PATCH', path, next, t('busy.feed.done', { feed: name })); setBusy(false); if (ok) onSaved(); };
  const pick = async (preset: string) => {
    if (!preset) { setForm(f => ({ ...f, preset: '' })); return; }
    const r = await office.api('PATCH', path, { preset });
    if (r.status === 200) onSaved();
    // The answer of the list carries the new mapping: taken over when it comes (the line is built anew from it).
  };
  const test = async () => {
    setResult(null);
    try {
      const r = await office.api('POST', `${path}/test`, body());
      setResult(r.status === 200 && r.json && typeof r.json.ok === 'boolean' ? r.json as TestInfo : r.status === 429 ? 'wait' : 'failed');
    } catch { setResult('failed'); }
  };
  const field = (k: keyof FeedMappingInfo, title: MessageKey, hint?: MessageKey) => {
    const v = form[k];
    const text = Array.isArray(v) ? v.join(', ') : String(v ?? '');
    return (
      <span className="vo-field">
        <label className="vo-field-label" htmlFor={`${id}-${k}`}>{t(title as 'busy.feed.field.spec')}</label>
        <input id={`${id}-${k}`} className="vo-input vo-mono" autoComplete="off" spellCheck={false} data-testid={`busy-field-${k}`} value={text}
          onChange={e => setForm(f => ({ ...f, [k]: Array.isArray(f[k]) ? e.target.value.split(',').map(s => s.trim()).filter(Boolean) : e.target.value }))} />
        {hint && <span className="vo-field-hint">{t(hint as 'busy.feed.field.values.hint')}</span>}
      </span>
    );
  };
  const stateText = !state ? '' : state.ok ? t('busy.feed.state.ok', { time: formatTime(state.at), records: state.records })
    : state.problem === 'budget' ? t('busy.feed.state.budget') : state.problem === 'suspect_empty' ? t('busy.feed.state.suspectEmpty') : t('busy.feed.state.failed', { time: formatTime(state.at), problem: problemText(state.problem) });
  return (
    <li className="vo-set-item vo-busy-feed" data-testid="busy-feed" data-feed={feed} data-on={m.on}>
      <div className="vo-set-item-text">
        <label className="vo-set-check"><input type="checkbox" data-testid="busy-feed-on" aria-label={t('busy.feed.on', { feed: name })} checked={m.on} onChange={e => void save({ on: e.target.checked })} /><span className="vo-set-item-title">{name}</span></label>
        {stateText && <span className="vo-set-item-meta" data-testid="busy-feed-state">{stateText}</span>}
        <span className="vo-field">
          <label className="vo-field-label" htmlFor={`${id}-preset`}>{t('busy.feed.preset')}</label>
          <select id={`${id}-preset`} className="vo-input" data-testid="busy-feed-preset" value={form.preset} onChange={e => void pick(e.target.value)}>
            <option value="">{t('busy.feed.preset.custom')}</option>
            {presets.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </span>
        <details className="vo-busy-advanced">
          <summary>{t('busy.feed.advanced')}</summary>
          {field('workspace', 'busy.feed.field.workspace')}
          {field('spec', 'busy.feed.field.spec')}
          <span className="vo-field">
            <label className="vo-field-label" htmlFor={`${id}-mode`}>{t('busy.feed.field.mode')}</label>
            <select id={`${id}-mode`} className="vo-input" data-testid="busy-field-mode" value={form.mode} onChange={e => setForm(f => ({ ...f, mode: e.target.value as FeedMappingInfo['mode'] }))}>
              <option value="transition">{t('busy.feed.mode.transition')}</option>
              <option value="created">{t('busy.feed.mode.created')}</option>
              <option value="snapshot">{t('busy.feed.mode.snapshot')}</option>
            </select>
          </span>
          {form.mode !== 'created' ? <>{field('statusBrick', 'busy.feed.field.statusBrick')}{field('openValues', 'busy.feed.field.openValues', 'busy.feed.field.values.hint')}{field('doneValues', 'busy.feed.field.doneValues', 'busy.feed.field.values.hint')}</> : field('timeBrick', 'busy.feed.field.timeBrick')}
          {field('titleCol', 'busy.feed.field.titleCol')}
          {field('subCol', 'busy.feed.field.subCol')}
          <div className="vo-set-item-actions">
            <Button size="s" variant="filled" busy={busy} data-testid="busy-feed-save" aria-label={t('busy.feed.save.label', { feed: name })} onClick={() => void save()}>{t('common.save')}</Button>
          </div>
        </details>
        {result && <FeedTest result={result} />}
      </div>
      <div className="vo-set-item-actions">
        <Button size="s" data-testid="busy-feed-test" aria-label={t('busy.feed.test.label', { feed: name })} onClick={() => void test()}>{t('busy.feed.test')}</Button>
      </div>
    </li>
  );
}

function FeedTest({ result }: { result: TestInfo | 'wait' | 'failed' }) {
  const t = useT();
  if (result === 'wait') return <p className="vo-set-note" role="status" data-testid="busy-feed-result" data-ok="wait">{t('manage.error.aya_test_wait')}</p>;
  if (result === 'failed') return <p className="vo-problem" role="alert" data-testid="busy-feed-result" data-ok="false">{t('manage.error.generic')}</p>;
  if (!result.ok) return <p className="vo-problem" role="alert" data-testid="busy-feed-result" data-ok="false">{t('busy.feed.test.failed', { problem: problemText(result.problem) })}</p>;
  if (!result.records || !result.sample) return <p className="vo-aya-test is-warn" role="status" data-testid="busy-feed-result" data-ok="empty">{t('busy.feed.test.empty')}</p>;
  return <p className="vo-aya-test" role="status" data-testid="busy-feed-result" data-ok="true">{t('busy.feed.test.ok', { title: result.sample.title || t('busy.individual') })}</p>;
}

/** Everyone's own: the sounds of the lively office on this device, off unless switched on. */
export function BusySounds() {
  const t = useT();
  const [on, setOn] = useState(soundsOn());
  return (
    <ul className="vo-set-list">
      <li className="vo-set-item vo-set-item--switch" data-testid="busy-sounds" data-on={on}>
        <div className="vo-set-item-text"><span className="vo-set-item-title">{t('busy.sounds')}</span><span className="vo-set-item-meta" id="busy-sounds-text">{t('busy.sounds.text')}</span></div>
        <label className="vo-set-onoff">
          <span aria-hidden="true">{on ? t('office.state.on') : t('office.state.off')}</span>
          <input type="checkbox" role="switch" className="vo-switch-input" data-testid="busy-sounds-switch" aria-label={t('busy.sounds')} aria-describedby="busy-sounds-text" checked={on} onChange={e => { setOn(e.target.checked); setSoundsOn(e.target.checked); }} />
        </label>
      </li>
    </ul>
  );
}

/**
 * Everyone's own: whether their birthday is shown in the office (a cake at the desk, a line in the
 * Flurfunk). On unless switched off; kept by the office (`/api/me/busy`), for every device.
 */
export function BusyBirthday() {
  const t = useT();
  const send = useAsk();
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    let dead = false;
    void office.api('GET', '/api/me/busy').then(r => { if (!dead && r.status === 200 && typeof r.json?.birthday === 'boolean') setOn(r.json.birthday as boolean); }, () => {});
    return () => { dead = true; };
  }, []);
  if (on === null) return null;
  const change = async (next: boolean) => {
    setOn(next);
    if (!await send('POST', '/api/me/busy', { birthday: next }, t(next ? 'busy.birthday.done.on' : 'busy.birthday.done.off'))) setOn(!next);
  };
  return (
    <ul className="vo-set-list">
      <li className="vo-set-item vo-set-item--switch" data-testid="busy-birthday" data-on={on}>
        <div className="vo-set-item-text"><span className="vo-set-item-title">{t('busy.birthday')}</span><span className="vo-set-item-meta" id="busy-birthday-text">{t('busy.birthday.text')}</span></div>
        <label className="vo-set-onoff">
          <span aria-hidden="true">{on ? t('office.state.on') : t('office.state.off')}</span>
          <input type="checkbox" role="switch" className="vo-switch-input" data-testid="busy-birthday-switch" aria-label={t('busy.birthday')} aria-describedby="busy-birthday-text" checked={on} onChange={e => void change(e.target.checked)} />
        </label>
      </li>
    </ul>
  );
}
