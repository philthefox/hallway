import { useEffect, useState } from 'react';
import { FEIERABEND_FROM_DEFAULT, isClockTime } from '@vo/shared';
import { useT } from '../../i18n/start.ts';
import { FEIERABEND_SWITCHES } from '../../model/office.ts';
import { office } from '../../net/office.ts';
import { useUi } from '../../store.ts';
import { useAsk } from '../common/ask.tsx';
import { Button, Field } from '../kit/index.ts';
import { SwitchList } from './Switches.tsx';

/**
 * "Feierabend" for the whole office (docs/architecture/08-presence-end-of-day.md): from when it is evening at the office, the hint
 * of the evening, and leaving after an hour away. Nothing here sets anyone offline in Teams.
 */
export function FeierabendSettings() {
  const t = useT();
  useUi(s => s.tick);
  const saved = office.space?.feierabendFrom ?? FEIERABEND_FROM_DEFAULT;
  const send = useAsk();
  const [from, setFrom] = useState(saved);
  const [busy, setBusy] = useState(false);
  // What the office says comes into the field, unless the person is changing it.
  const [edited, setEdited] = useState(false);
  useEffect(() => { if (!edited) setFrom(saved); }, [saved]);
  const valid = isClockTime(from);
  const save = async () => {
    if (!valid || from === saved) return;
    setBusy(true);
    if (await send('POST', '/api/admin/feierabend', { from }, t('settings.feierabend.from.saved', { time: from }))) setEdited(false);
    setBusy(false);
  };
  return (
    <div className="vo-feierabend-settings" data-testid="feierabend-settings">
      <p className="vo-set-note">{t('settings.feierabend.intro')}</p>
      <form className="vo-ambience" onSubmit={e => { e.preventDefault(); void save(); }}>
        <fieldset className="vo-ambience-group" disabled={busy}>
          <Field label={t('settings.feierabend.from')} hint={t('settings.feierabend.from.text')}>
            {ids => <input {...ids} type="time" step={900} className="vo-input" data-testid="feierabend-from" value={from} onChange={e => { setEdited(true); setFrom(e.target.value); }} />}
          </Field>
        </fieldset>
        <div className="vo-ambience-actions">
          <Button type="submit" data-testid="feierabend-from-save" disabled={busy || !valid || from === saved}>{t('settings.feierabend.from.save')}</Button>
        </div>
      </form>
      <SwitchList names={FEIERABEND_SWITCHES} testid="feierabend-switches" item="feierabend-switch" />
    </div>
  );
}
