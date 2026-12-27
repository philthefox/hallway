import { useT } from '../../i18n/start.ts';
import { inTeams } from '../../net/teamsHost.ts';
import { Ended, NewVersion } from './Ended.tsx';
import { LinePage } from './pages.tsx';
import { SignIn } from './SignIn.tsx';
import { TeamsGate } from './TeamsGate.tsx';
import { Working } from './Working.tsx';

/**
 * Everything that is not the office, by what the page is waiting for or stopped at. `App` decides
 * which (`gateOf` in App.tsx); this chooses the page for it.
 *   teams-gate: inside Teams, signing in or failed to · loading: asking who the person is
 *   signin: signing in by hand · ended: the session is over · new-version: the page is older than the office
 *   opening: signed in, the floor plan is on its way
 */
export type StateKind = 'teams-gate' | 'loading' | 'signin' | 'ended' | 'new-version' | 'opening';

export function StatePage({ kind }: { kind: StateKind }) {
  const t = useT();
  switch (kind) {
    case 'teams-gate': return <TeamsGate />;
    case 'loading': return <LinePage state="loading" text={t('app.loading')} />;
    case 'signin': return <SignIn />;
    case 'ended': return <Ended />;
    case 'new-version': return <NewVersion />;
    case 'opening': return inTeams ? <Working title={t('app.opening.title')} text={t('app.opening.text')} /> : <LinePage state="opening" text={t('app.opening')} />;
  }
}
