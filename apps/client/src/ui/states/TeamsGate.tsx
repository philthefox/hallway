import { useState } from 'react';
import { useT } from '../../i18n/start.ts';
import { office } from '../../net/office.ts';
import type { Problem } from '../../net/problem.ts';
import { openLink } from '../../net/teamsHost.ts';
import { useUi } from '../../store.ts';
import { Button } from '../kit/Button.tsx';
import { Languages } from './Languages.tsx';
import { GatePage } from './pages.tsx';
import { SignInError } from './SignIn.tsx';
import { Working } from './Working.tsx';

/**
 * Inside Teams nobody signs in by hand. This shows the wait while Teams answers, and when it did not
 * work, what happened and a way to try again that does not load the page anew. What happened is a
 * code the start of the office left in the store (`problem`): the words are chosen from it.
 */
export function TeamsGate() {
  const t = useT();
  const phase = useUi(s => s.phase);
  const methods = useUi(s => s.methods);
  const problem = useUi(s => s.problem);
  const detail = useUi(s => s.problemDetail);
  const signInError = useUi(s => s.signInError);
  const signInDetail = useUi(s => s.signInDetail);
  const [name, setName] = useState('');

  if (phase === 'loading') return <Working title={t('gate.signingIn.title')} text={t('gate.signingIn.text')} />;
  // Signed out without a reason given: the session ran out and could not be had again.
  const code: Problem = problem ?? 'no-session';
  const devLogin = (e: React.FormEvent) => { e.preventDefault(); if (name.trim()) void office.devLogin(name.trim()); };
  return (
    <GatePage code={code} detail={detail} onRetry={() => void office.boot()} onBrowser={() => void openLink(location.origin)} foot={<Languages />}>
      {methods.devLogin && (
        <form className="vo-state-form" onSubmit={devLogin} aria-labelledby="gate-dev">
          <h2 className="vo-state-formtitle" id="gate-dev">{t('signin.dev')}</h2>
          <label className="vo-field-label" htmlFor="gate-name">{t('signin.name')}</label>
          <input id="gate-name" className="vo-input" data-testid="signin-name" autoComplete="name" value={name} onChange={e => setName(e.target.value)} maxLength={60} />
          <Button type="submit" data-testid="signin-enter">{t('signin.enter')}</Button>
          {signInError && <SignInError problem={signInError} detail={signInDetail} />}
        </form>
      )}
    </GatePage>
  );
}
