import { useEffect, useState } from 'react';
import { PET_NAME_MAX, isTimeZone, type PetKind } from '@vo/shared';
import { useT } from '../../i18n/start.ts';
import { AMBIENT_SWITCHES, ambientOf } from '../../model/office.ts';
import { office } from '../../net/office.ts';
import { useUi } from '../../store.ts';
import { Loading, useAsk, useList } from '../common/ask.tsx';
import { Button, Field, SegmentedControl } from '../kit/index.ts';
import { SwitchList } from './Switches.tsx';

/** What the office keeps about its look (GET /api/admin/ambience). */
interface AmbienceSettings { timeZone: string; lat: number; lon: number; city: string; petKind: PetKind; petName: string }

const pick = (json: any): AmbienceSettings | null =>
  json && typeof json.timeZone === 'string' && typeof json.lat === 'number' && typeof json.lon === 'number' && typeof json.city === 'string' && (json.petKind === 'dog' || json.petKind === 'cat') && typeof json.petName === 'string'
    ? { timeZone: json.timeZone, lat: json.lat, lon: json.lon, city: json.city, petKind: json.petKind, petName: json.petName } : null;

/** The time zones the browser knows, for the list under the field. */
const ZONES = (() => { try { return (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? []; } catch { return []; } })();

/**
 * The look of the office, inside "Lebendiges Büro" (Busy.tsx): the switches of the light of the time
 * of day with the weather outside and of the office pet, and below them where the office is and who
 * the pet is. The keys stay `ambience` and `officePet` (office switches, GET/POST /api/admin/settings).
 */
export function Ambience() {
  const t = useT();
  useUi(s => s.tick);
  const switches = ambientOf(office.space);
  const list = useList('/api/admin/ambience', pick);
  return (
    <div className="vo-ambience" data-testid="ambience">
      <h5 className="vo-set-head vo-set-head--sub">{t('ambience.title')}</h5>
      <p className="vo-set-note">{t('ambience.intro')}</p>
      <SwitchList names={AMBIENT_SWITCHES} testid="ambient-switches" item="ambient-switch" />
      {list.data ? <Form key={JSON.stringify(list.data)} saved={list.data} weather={switches.ambience} pet={switches.officePet} done={list.again} /> : <Loading failed={list.failed} again={list.again} />}
    </div>
  );
}

function Form({ saved, weather, pet, done }: { saved: AmbienceSettings; weather: boolean; pet: boolean; done: () => void }) {
  const t = useT();
  const send = useAsk();
  const [city, setCity] = useState(saved.city);
  const [lat, setLat] = useState(String(saved.lat));
  const [lon, setLon] = useState(String(saved.lon));
  const [zone, setZone] = useState(saved.timeZone);
  const [kind, setKind] = useState<PetKind>(saved.petKind);
  const [name, setName] = useState(saved.petName);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  useEffect(() => { setTried(false); }, [city, lat, lon, zone, name]);
  const num = (v: string, max: number) => { const n = Number(v.replace(',', '.')); return v.trim() !== '' && Number.isFinite(n) && Math.abs(n) <= max ? n : null; };
  const errors = {
    lat: num(lat, 90) === null ? t('ambience.error.lat') : '',
    lon: num(lon, 180) === null ? t('ambience.error.lon') : '',
    zone: isTimeZone(zone.trim()) ? '' : t('ambience.error.zone'),
    name: name.trim() ? '' : t('ambience.error.name'),
  };
  const change: Record<string, unknown> = {};
  if (city.trim() !== saved.city) change.city = city.trim();
  if (num(lat, 90) !== null && num(lat, 90) !== saved.lat) change.lat = num(lat, 90);
  if (num(lon, 180) !== null && num(lon, 180) !== saved.lon) change.lon = num(lon, 180);
  if (zone.trim() !== saved.timeZone) change.timeZone = zone.trim();
  if (kind !== saved.petKind) change.petKind = kind;
  if (name.trim() !== saved.petName) change.petName = name.trim();
  const save = async () => {
    setTried(true);
    if (Object.values(errors).some(Boolean) || !Object.keys(change).length) return;
    setBusy(true);
    const ok = await send('POST', '/api/admin/ambience', change, t('ambience.saved'));
    setBusy(false);
    if (ok) done();
  };
  const shown = (e: string) => (tried ? e || undefined : undefined);
  return (
    <form className="vo-ambience" data-testid="ambience-form" onSubmit={e => { e.preventDefault(); void save(); }}>
      <fieldset className="vo-ambience-group" disabled={busy}>
        <legend className="vo-set-line-title">{t('ambience.place')}</legend>
        {!weather && <p className="vo-set-note">{t('ambience.place.off')}</p>}
        <Field label={t('ambience.city')} hint={t('ambience.city.hint')}>
          {ids => <input {...ids} className="vo-input" data-testid="ambience-city" maxLength={40} value={city} onChange={e => setCity(e.target.value)} />}
        </Field>
        <div className="vo-ambience-row">
          <Field label={t('ambience.lat')} error={shown(errors.lat)}>
            {ids => <input {...ids} className="vo-input" data-testid="ambience-lat" inputMode="decimal" value={lat} onChange={e => setLat(e.target.value)} />}
          </Field>
          <Field label={t('ambience.lon')} error={shown(errors.lon)}>
            {ids => <input {...ids} className="vo-input" data-testid="ambience-lon" inputMode="decimal" value={lon} onChange={e => setLon(e.target.value)} />}
          </Field>
        </div>
        <Field label={t('ambience.zone')} hint={t('ambience.zone.hint')} error={shown(errors.zone)}>
          {ids => <input {...ids} className="vo-input" data-testid="ambience-zone" list="vo-zones" autoComplete="off" spellCheck={false} value={zone} onChange={e => setZone(e.target.value)} />}
        </Field>
        <datalist id="vo-zones">{ZONES.map(z => <option key={z} value={z} />)}</datalist>
      </fieldset>
      <fieldset className="vo-ambience-group" disabled={busy}>
        <legend className="vo-set-line-title">{t('ambience.pet')}</legend>
        {!pet && <p className="vo-set-note">{t('ambience.pet.off')}</p>}
        <SegmentedControl label={t('ambience.pet.kind')} value={kind} onChange={setKind} options={[
          { value: 'dog', label: t('ambience.pet.dog'), testid: 'ambience-dog' },
          { value: 'cat', label: t('ambience.pet.cat'), testid: 'ambience-cat' },
        ]} />
        <Field label={t('ambience.pet.name')} error={shown(errors.name)}>
          {ids => <input {...ids} className="vo-input" data-testid="ambience-name" maxLength={PET_NAME_MAX} value={name} onChange={e => setName(e.target.value)} />}
        </Field>
      </fieldset>
      <div className="vo-ambience-actions">
        <Button type="submit" data-testid="ambience-save" disabled={busy || !Object.keys(change).length}>{t('common.save')}</Button>
      </div>
    </form>
  );
}
