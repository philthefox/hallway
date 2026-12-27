import type { WeatherKind } from '@vo/shared';
import { formatNumber } from '../../i18n/index.ts';
import { useT } from '../../i18n/start.ts';
import { office } from '../../net/office.ts';
import { useOffice, useUi } from '../../store.ts';

/** A small picture of the weather, 16 px, in the colour of the text. Own drawing. */
function WeatherMark({ kind, day }: { kind: WeatherKind; day: boolean }) {
  const cloud = <path d="M4.5 12.5h7a2.5 2.5 0 0 0 .3-5 3.5 3.5 0 0 0-6.7-.6A2.8 2.8 0 0 0 4.5 12.5Z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />;
  return (
    <svg className="vo-weather-mark" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      {kind === 'clear' && (day
        ? <g fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"><circle cx="8" cy="8" r="3" /><path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1 1M11.6 11.6l1 1M3.4 12.6l1-1M11.6 4.4l1-1" /></g>
        : <path d="M10.5 2.5a5.5 5.5 0 1 0 3 9.6A5 5 0 0 1 10.5 2.5Z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />)}
      {kind === 'cloudy' && <g transform="translate(0 1)">{cloud}</g>}
      {kind === 'fog' && <g fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"><path d="M2.5 5.5h11M2.5 8.5h11M4.5 11.5h7" /></g>}
      {(kind === 'rain' || kind === 'storm' || kind === 'snow') && <g transform="translate(0 -2.5)">{cloud}</g>}
      {kind === 'rain' && <path d="M5.5 12l-.8 2M8.5 12l-.8 2M11.5 12l-.8 2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />}
      {kind === 'snow' && <g fill="currentColor"><circle cx="5" cy="13" r=".9" /><circle cx="8" cy="14.2" r=".9" /><circle cx="11" cy="13" r=".9" /></g>}
      {kind === 'storm' && <path d="M8.8 10.5 7 13h2l-1.6 2.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />}
    </svg>
  );
}

/** The weather at the office and its temperature, a small chip on the map. Only while the office has it on and knows the weather. */
export function WeatherChip() {
  const t = useT();
  const weather = useOffice(() => (office.space?.ambience === false ? null : office.space?.weather ?? null));
  const city = useOffice(() => office.space?.city ?? '');
  // The demo's weather is a fixed one, made up by the office: nothing of it comes from MET Norway, so nothing credits it.
  const demo = useUi(s => !!s.methods.demo);
  if (!weather) return null;
  const temp = t('weather.temp', { temp: formatNumber(weather.tempC) });
  const what = t(`weather.kind.${weather.kind}`);
  const label = city ? t('weather.label.city', { city, weather: what, temp }) : t('weather.label', { weather: what, temp });
  return (
    <div className="vo-chrome vo-weather" role="img" aria-label={label} title={demo ? label : `${label}\n${t('weather.source')}`} data-testid="weather-chip" data-kind={weather.kind}>
      <WeatherMark kind={weather.kind} day={weather.isDay} />
      <span data-testid="weather-temp">{temp}</span>
    </div>
  );
}
