import { createRoot } from 'react-dom/client';
import { startLanguage } from './i18n/start.ts';
import { office } from './net/office.ts';
import { inTeams, teamsLocale } from './net/teamsHost.ts';
import { App } from './ui/App.tsx';
import { ErrorBoundary } from './ui/states/index.tsx';
import './ui/styles/index.css';

// Before the first paint: the first sentence on screen is already in the person's language.
startLanguage(inTeams ? teamsLocale : undefined);
// An error while drawing leaves a sentence and a way on, not a white page.
createRoot(document.getElementById('root')!).render(<ErrorBoundary onCrash={err => office.crashed(err)}><App /></ErrorBoundary>);
// What nobody caught, outside of drawing: said to the office too, a few times at most (net/report.ts). The page goes on.
window.addEventListener('error', e => office.report('error', e.error ?? e.message));
window.addEventListener('unhandledrejection', e => office.report('rejection', e.reason));
void office.boot();
