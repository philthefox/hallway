import { useEffect, useRef, useState } from 'react';
import { t as say } from '../../i18n/index.ts';
import { useT } from '../../i18n/start.ts';
import { office, type TeamsConnectResult } from '../../net/office.ts';
import { useUi } from '../../store.ts';

type Failed = Exclude<TeamsConnectResult, 'connected'>;

/** Connecting from inside Teams: no page to leave for, Teams hands over what the office needs. */
export function useConnect() {
  const [busy, setBusy] = useState(false);
  /** How it failed, as a code: the sentence follows the language of the page, also after it changed. */
  const [problem, setProblem] = useState<Failed | null>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const connect = async () => {
    if (busy) return;
    setBusy(true); setProblem(null);
    const result = await office.connectTeams();
    if (result === 'connected') useUi.getState().toast(say('toast.teamsConnected'));
    if (!alive.current) return;
    setBusy(false);
    if (result !== 'connected') setProblem(result);
  };
  return { busy, problem, connect };
}

/**
 * The way to connect Microsoft Teams, wherever the office offers it. Inside Teams it is a button
 * that connects on the spot. In a browser it leads to Microsoft and back. `full` names Teams on the
 * button, for places where nothing around it does.
 */
export function ConnectTeams({ full = false }: { full?: boolean }) {
  const t = useT();
  const { busy, problem, connect } = useConnect();
  const label = full ? t('teams.connectFull') : t('teams.connect');
  // The short label alone would not say what is connected: a screen reader gets the full one.
  if (!office.inTeams) return <a className="vo-btn vo-btn--filled" href="/api/teams/connect" aria-label={t('teams.connectFull')}>{label}</a>;
  return (
    <>
      <button type="button" className="vo-btn vo-btn--filled" disabled={busy} aria-label={t('teams.connectFull')} onClick={() => void connect()}>{label}</button>
      {problem && <p className="vo-problem" role="alert">{t(`teams.problem.${problem}`)}</p>}
    </>
  );
}
