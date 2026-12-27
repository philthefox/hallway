/**
 * The states package: every page that is not the office (sign-in, the gates of Teams, the waits,
 * the end, the crash) and the Wartebereich over it. All of them stand on the state-page template
 * of the kit (`StateShell`); `pages.tsx` holds them as plain drawings a test can render.
 */
export { Crashed, ErrorBoundary } from './Crash.tsx';
export { Ended } from './Ended.tsx';
export { Languages } from './Languages.tsx';
export { SignIn } from './SignIn.tsx';
export { StatePage, type StateKind } from './StatePage.tsx';
export { TeamsGate } from './TeamsGate.tsx';
export { Waiting } from './Waiting.tsx';
export { Working } from './Working.tsx';
