import { useT } from '../../i18n/start.ts';
import { LobbyCard } from './pages.tsx';

/** The Wartebereich: a guest who has not been let in yet sees the office behind a veil. */
export function Waiting() {
  useT();
  return <LobbyCard />;
}
