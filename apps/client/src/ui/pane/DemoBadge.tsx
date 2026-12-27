import { useT } from '../../i18n/start.ts';
import { useUi } from '../../store.ts';

/** On the map of the public demo, always: everything in it is made up, and it is put back regularly (README, "Demo mode"). Nothing in any other office. */
export function DemoBadge() {
  const t = useT();
  const demo = useUi(s => !!s.methods.demo);
  if (!demo) return null;
  return (
    <div className="vo-chrome vo-demo-badge" role="note" data-testid="demo-badge" title={t('demo.badge.hint')}>
      <strong>{t('demo.badge')}</strong>
      <span>{t('demo.badge.text')}</span>
    </div>
  );
}
