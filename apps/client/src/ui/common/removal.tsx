import { useT } from '../../i18n/start.ts';
import { useUi } from '../../store.ts';

/** What removing a member deletes and what stays, for the question before it: in the list of members and on the Profil of a person. */
export function RemovalText() {
  const t = useT();
  const teams = useUi(s => s.teams);
  return (
    <>
      <p>{t('manage.remove.text')}</p>
      <ul className="vo-what">
        <li>{t('manage.remove.what.account')}</li>
        <li>{t('manage.remove.what.sessions')}</li>
        {teams.available && <li>{t('manage.remove.what.teams')}</li>}
        <li>{t('manage.remove.what.invites')}</li>
      </ul>
      <p>{t('manage.remove.stays')}</p>
    </>
  );
}
