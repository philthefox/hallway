import { useT } from '../../i18n/start.ts';
import { office } from '../../net/office.ts';
import { useUi } from '../../store.ts';
import { EndedPage, NewVersionPage } from './pages.tsx';

/** The session is over: why, and the way back where there is one. Every way back is the page loaded anew. */
export function Ended() {
  useT();
  const endReason = useUi(s => s.endReason);
  const demo = useUi(s => !!s.methods.demo);
  return <EndedPage reason={endReason} hosted={office.inTeams} demo={demo} onAgain={() => location.reload()} />;
}

/** A newer office and a page that did not load itself anew: said, with the way on. */
export function NewVersion() {
  useT();
  return <NewVersionPage onReload={() => office.reloadNow()} />;
}
