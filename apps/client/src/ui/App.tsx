import { office } from '../net/office.ts';
import { inTeams, watchTeamsTheme } from '../net/teamsHost.ts';
import { useOffice, useUi, type Phase } from '../store.ts';
import { useLinkTarget } from './links.tsx';
import { Shell } from './shell/Shell.tsx';
import { StatePage, type StateKind } from './states/index.tsx';
import { startTheme } from './theme.ts';

startTheme({ inTeams, watchTeamsTheme });

/**
 * What stands on the page instead of the office, or null when the office itself does. Nothing here
 * touches the page, so it runs in a test.
 */
export function gateOf(i: { phase: Phase; inTeams: boolean; invited: boolean; ready: boolean; newVersion: boolean }): StateKind | null {
  // Inside Teams nobody signs in by hand, except a guest who came with an invitation.
  if (i.inTeams && (i.phase === 'loading' || i.phase === 'signin') && !i.invited) return 'teams-gate';
  if (i.phase === 'loading') return 'loading';
  if (i.phase === 'signin') return 'signin';
  if (i.phase === 'ended') return 'ended';
  // A newer office and a page that did not load itself anew: said, with the way on.
  if (!i.ready && i.newVersion) return 'new-version';
  if (!i.ready) return 'opening';
  return null;
}

/** The phases of the page and its gates, and nothing else: the office itself is the `Shell`, everything before and after it a `StatePage`. */
export function App() {
  const phase = useUi(s => s.phase);
  const newVersion = useUi(s => s.newVersion);
  // What this frame of the page needs of the office, each as a plain value: the page is asked again
  // with every change in the office (someone took a step), and draws itself and everything in it
  // again only when one of these is different. The parts that show people look for themselves.
  const ready = useOffice(() => !!office.floor && !!office.me);
  const waiting = useOffice(() => !!office.me?.waiting);
  useLinkTarget(phase === 'live' && ready && !waiting);

  const gate = gateOf({ phase, inTeams, invited: !!office.inviteToken, ready, newVersion });
  return gate ? <StatePage kind={gate} /> : <Shell />;
}
