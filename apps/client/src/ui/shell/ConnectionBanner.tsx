import { useEffect, useState } from 'react';
import { useT } from '../../i18n/start.ts';
import { connectionBanner } from '../../model/places.ts';
import { office } from '../../net/office.ts';
import { useUi } from '../../store.ts';
import { Banner } from '../kit/Banner.tsx';
import { Button } from '../kit/Button.tsx';

/** Whether the device says it has a connection at all. */
function useOnline(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine !== false);
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener('online', on); window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  return online;
}

/**
 * What stands at the top while the connection is away, the office restarts, or a newer version
 * waits to be loaded. The region is always on the page, so that what appears in it is read out.
 */
export function ConnectionBanner() {
  const t = useT();
  const phase = useUi(s => s.phase);
  const restarting = useUi(s => s.restarting);
  const newVersion = useUi(s => s.newVersion);
  const online = useOnline();
  const banner = connectionBanner({ phase, restarting, online });
  return (
    <div className="vo-connection-slot" role="status" aria-live="polite" aria-label={t('banner.label')}>{newVersion
      ? <div className="vo-connection" data-testid="banner" data-banner="banner.newVersion"><Banner tone="info" action={<Button size="s" data-testid="banner-reload" onClick={() => office.reloadNow()}>{t('app.crashed.reload')}</Button>}>{t('banner.newVersion')}</Banner></div>
      : banner && <div className="vo-connection" data-testid="banner" data-banner={banner}><Banner tone="warn">{t(banner)}</Banner></div>}</div>
  );
}
