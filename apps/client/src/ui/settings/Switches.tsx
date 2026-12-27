import { useEffect, useState } from 'react';
import { useT } from '../../i18n/start.ts';
import { SWITCHES, ambientOf, feierabendOf, type OfficeSwitch } from '../../model/office.ts';
import { office } from '../../net/office.ts';
import { useUi } from '../../store.ts';
import { useAsk } from '../common/ask.tsx';
import { useSure } from './parts.tsx';

/**
 * What the organisation decides about Microsoft Teams for everyone in the office: five switches,
 * each with one sentence on what it means. Nobody is asked one by one, so each change is asked
 * about once more before it is made, on as well as off.
 */
export function Switches() {
  const t = useT();
  return (
    <>
      <p className="vo-set-note">{t('office.intro')}</p>
      <SwitchList names={SWITCHES} testid="office-switches" item="office-switch" />
    </>
  );
}

/** Switches of the office, each with what it means; asked about once more before it changes. */
export function SwitchList({ names, testid, item }: { names: readonly OfficeSwitch[]; testid: string; item: string }) {
  useUi(s => s.tick);
  const t = useT();
  const send = useAsk();
  const ask = useSure();
  const kept: Record<OfficeSwitch, boolean> = { ...office.switches, ...ambientOf(office.space), ...feierabendOf(office.space) };
  // A switch moves at once and stays until the office says the same, or says no.
  const [want, setWant] = useState<Partial<Record<OfficeSwitch, boolean>>>({});
  useEffect(() => { setWant(w => { const rest = Object.fromEntries(Object.entries(w).filter(([name, on]) => kept[name as OfficeSwitch] !== on)); return Object.keys(rest).length === Object.keys(w).length ? w : rest; }); }, [names.map(name => kept[name]).join()]);
  const change = (name: OfficeSwitch, on: boolean) => ask({
    title: t(on ? `office.switch.${name}.on.title` : `office.switch.${name}.off.title`), text: t(on ? `office.switch.${name}.on.text` : `office.switch.${name}.off.text`),
    action: on ? t('office.switch.on') : t('office.switch.off'), danger: !on,
    run: async () => {
      setWant(w => ({ ...w, [name]: on }));
      if (!await send('POST', '/api/admin/settings', { [name]: on }, on ? t('office.switch.done.on', { what: t(`office.switch.${name}`) }) : t('office.switch.done.off', { what: t(`office.switch.${name}`) }))) setWant(w => { const { [name]: _gone, ...rest } = w; return rest; });
    },
  });
  return (
      <ul className="vo-set-list" data-testid={testid}>
        {names.map(name => {
          const on = want[name] ?? kept[name];
          return (
            <li className="vo-set-item vo-set-item--switch" key={name} data-testid={item} data-switch={name} data-on={on}>
              <div className="vo-set-item-text"><span className="vo-set-item-title">{t(`office.switch.${name}`)}</span><span className="vo-set-item-meta" id={`switch-${name}`}>{t(`office.switch.${name}.text`)}</span></div>
              <label className="vo-set-onoff">
                <span aria-hidden="true">{on ? t('office.state.on') : t('office.state.off')}</span>
                <input type="checkbox" role="switch" className="vo-switch-input" data-testid={`switch-${name}`} aria-label={t(`office.switch.${name}`)} aria-describedby={`switch-${name}`} aria-haspopup="dialog" checked={on} onChange={e => change(name, e.target.checked)} />
              </label>
            </li>
          );
        })}
      </ul>
  );
}
