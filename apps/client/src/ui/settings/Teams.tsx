import { useT } from '../../i18n/start.ts';
import { covered } from '../../model/office.ts';
import { office } from '../../net/office.ts';
import { useUi } from '../../store.ts';
import { ConnectTeams, useConnect } from '../common/teams.tsx';
import { Button } from '../kit/Button.tsx';
import { Switch } from '../kit/choices.tsx';
import { Line } from './parts.tsx';

/** What the office does with one's Microsoft Teams: connected or not where each person decides, or what the organisation decided for everyone. */
export function Teams() {
  useUi(s => s.tick);
  const t = useT();
  const teams = useUi(s => s.teams);
  const shown = office.shown();
  const covers = covered(office.switches);
  if (shown.settings === 'organisation') {
    return (
      <div data-testid="settings-teams-org">
        {/* Nobody connects or disconnects here: the organisation decided for everyone. What that covers follows the switches of the office. */}
        <p className="vo-set-note">{covers.length ? t('settings.teams.org') : t('settings.teams.org.none')}</p>
        {covers.length > 0 && <ul className="vo-set-what">{covers.map(name => <li key={name} data-covers={name}>{t(`settings.teams.covers.${name}`)}</li>)}</ul>}
      </div>
    );
  }
  if (shown.settings !== 'personal') return null;
  return teams.connected
    ? <Line text={t('settings.teams.connected')}><Button onClick={async () => { if (!await office.disconnectTeams()) useUi.getState().toast(t('toast.disconnectFailed'), 'warn'); }}>{t('settings.teams.disconnect')}</Button></Line>
    : <Line text={t('settings.teams.offer')}><ConnectTeams /></Line>;
}

/** One's own switch for the notifications Teams shows when the office is not in front. It moves at once and moves back when the office did not keep it. */
export function Notifications() {
  useUi(s => s.tick);
  const t = useT();
  const notifications = useUi(s => s.notifications);
  const notify = async (on: boolean) => {
    const { set, toast } = useUi.getState();
    set({ notifications: { ...notifications, enabled: on } });
    if (await office.saveSettings({ teamsNotifications: on })) return;
    set({ notifications: { ...notifications, enabled: !on } });
    toast(t('toast.saveFailed'), 'warn');
  };
  if (!office.shown().notifySwitch) return null;
  return <div className="vo-set-line"><Switch label={t('settings.notifications.switch')} hint={t('settings.notifications.text')} checked={notifications.enabled} testid="notifications" onChange={on => void notify(on)} /></div>;
}

/**
 * Inside Teams, asked once: whether the office may work with the person's Teams. It sits at the
 * edge and the office is used as usual around it. Either answer is kept, so it does not come back.
 * The first visit waits for the answer (`teamsQuestion` in model/places.ts).
 */
export function TeamsOffer() {
  const t = useT();
  const teams = useUi(s => s.teams);
  const role = useUi(s => s.me?.role);
  const consent = useUi(s => s.consent);
  const { busy, problem, connect } = useConnect();
  // Where the organisation decides for everyone, nobody is asked: Teams is connected when they sign in.
  if (consent === 'organisation' || !office.inTeams || !teams.available || teams.connected || teams.choice !== 'unset' || !role || role === 'guest') return null;
  return (
    <section className="vo-offer" aria-labelledby="teams-offer-title" data-testid="teams-offer">
      <h2 className="vo-offer-title" id="teams-offer-title">{t('teams.offer.title')}</h2>
      <ul className="vo-set-what">
        <li>{t('teams.offer.presence')}</li>
        <li>{t('teams.offer.calendar')}</li>
        <li>{t('teams.offer.meetings')}</li>
      </ul>
      <p className="vo-set-note">{t('teams.offer.note')}</p>
      {problem && <p className="vo-problem" role="alert">{t(`teams.problem.${problem}`)}</p>}
      <div className="vo-offer-actions">
        <Button variant="filled" disabled={busy} aria-label={t('teams.connectFull')} onClick={() => void connect()}>{t('teams.connect')}</Button>
        <Button disabled={busy} onClick={() => void office.declineTeams()}>{t('teams.offer.later')}</Button>
      </div>
    </section>
  );
}
