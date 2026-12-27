import { Component, type ReactNode } from 'react';
import { CrashedPage } from './pages.tsx';

/** What stands on the page after an error nobody caught: what happened, in a sentence, and the way on. */
export function Crashed() { return <CrashedPage onReload={() => location.reload()} />; }

/**
 * Catches an error thrown while the page is drawn. Without it React takes the whole page down and
 * leaves it white, with nothing said. The error itself goes to the console, for whoever looks, and
 * `onCrash` is told (main.tsx: `office.crashed`, which closes the connection, so that nobody stays
 * shown as being in the office behind a page that no longer shows it, and reports the error).
 */
export class ErrorBoundary extends Component<{ children: ReactNode; onCrash?: (err: unknown) => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } { return { failed: true }; }
  componentDidCatch(err: unknown): void {
    console.error(err);
    // Whatever telling the office does, the sentence stays on the page.
    try { this.props.onCrash?.(err); } catch { /* nothing more to do */ }
  }
  render(): ReactNode { return this.state.failed ? <Crashed /> : this.props.children; }
}
