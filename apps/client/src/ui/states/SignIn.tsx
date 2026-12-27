import { useState } from 'react';
import { useT } from '../../i18n/start.ts';
import { DEMO_NAME_MAX, DEMO_OUTFITS, demoNameOf } from '../../model/demo.ts';
import { office } from '../../net/office.ts';
import { useUi, type SignInProblem } from '../../store.ts';
import { StateShell } from '../kit/Banner.tsx';
import { Button } from '../kit/Button.tsx';
import { Portrait } from '../kit/Portrait.tsx';
import { Languages } from './Languages.tsx';
import { Mark } from './pages.tsx';

export function SignInError({ problem, detail }: { problem: SignInProblem; detail: string }) {
  const t = useT();
  const wait = useUi(s => s.signInWait);
  return (
    <div role="alert" className="vo-state-said" data-testid="signin-error" data-problem={problem}>
      <p className="vo-problem">{problem === 'offline' ? t('common.noAnswer') : t(`signin.error.${problem}`, { max: DEMO_NAME_MAX, count: wait })}</p>
      {detail && <p className="vo-state-detail">{t('signin.detail', { detail })}</p>}
    </div>
  );
}

/**
 * "Try the demo": a name and one of a few outfits, and the visitor is in the public demo
 * (README, "Demo mode"). Says what the demo is before anyone types: made up, and gone after a while.
 */
function DemoForm({ idleMinutes }: { idleMinutes: number }) {
  const t = useT();
  const [name, setName] = useState('');
  const [look, setLook] = useState(0);
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = demoNameOf(name);
    if (!clean) { setWrong(true); return; }
    setBusy(true);
    await office.demoJoin(clean, DEMO_OUTFITS[look]);
    setBusy(false);
  };
  return (
    <form className="vo-state-form vo-state-form--first vo-demo-form" onSubmit={e => void submit(e)} aria-labelledby="signin-demo" data-testid="demo-form">
      <h2 className="vo-state-formtitle" id="signin-demo">{t('signin.demo.title')}</h2>
      <p>{t('signin.demo.lead', { minutes: idleMinutes })}</p>
      <label className="vo-field-label" htmlFor="demo-name">{t('signin.demo.name')}</label>
      <input
        id="demo-name" className="vo-input" data-testid="demo-name" autoFocus autoComplete="nickname" spellCheck={false} maxLength={DEMO_NAME_MAX * 2}
        value={name} aria-invalid={wrong} onChange={e => { setName(e.target.value); setWrong(false); }}
      />
      {wrong && <span className="vo-field-error" role="alert" data-testid="demo-name-wrong">{t('signin.error.demoName', { max: DEMO_NAME_MAX })}</span>}
      <fieldset className="vo-demo-looks">
        <legend className="vo-field-label">{t('signin.demo.look')}</legend>
        {DEMO_OUTFITS.map((o, i) => (
          <label key={i} className={`vo-demo-look${look === i ? ' is-on' : ''}`} data-testid={`demo-look-${i}`}>
            <input type="radio" name="demo-look" checked={look === i} onChange={() => setLook(i)} aria-label={t('signin.demo.lookN', { n: i + 1 })} />
            <Portrait outfit={o} size={48} full />
          </label>
        ))}
      </fieldset>
      <Button type="submit" variant="filled" data-testid="demo-enter" disabled={busy}>{t('signin.demo.enter')}</Button>
      <p className="vo-state-detail">{t('signin.demo.fictional')} <a href="/privacy" data-testid="demo-privacy">{t('signin.demo.privacy')}</a></p>
    </form>
  );
}

/** Signing in by hand, in a browser: with Microsoft, as a guest with an invitation, by name in a development office, or into the public demo. */
export function SignIn() {
  const t = useT();
  const { methods, signInError, signInDetail, signedOut, problem } = useUi();
  const [name, setName] = useState('');
  const invite = office.inviteToken;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    void (invite ? office.acceptInvite(name.trim()) : office.devLogin(name.trim()));
  };
  const field = <input id="signin-name" className="vo-input" data-testid="signin-name" autoFocus autoComplete="name" value={name} onChange={e => setName(e.target.value)} maxLength={60} />;
  return (
    <StateShell
      state="signin" testid="signin" mark={<Mark />} foot={<Languages />}
      title={t('app.title')}
      body={<>
        {invite ? (
          <>
            <p>{t('signin.guest.lead')}</p>
            <form className="vo-state-form vo-state-form--first" onSubmit={submit}>
              <label className="vo-field-label" htmlFor="signin-name">{t('signin.name')}</label>
              {field}
              <Button type="submit" variant="filled" data-testid="signin-enter">{t('signin.guest.enter')}</Button>
            </form>
          </>
        ) : (
          <>
            {signedOut
              ? <p data-testid="signed-out">{methods.demo ? t('signin.demo.gone') : t('signin.signedOut')}</p>
              : <p>{methods.demo ? t('signin.demo.walk') : t('signin.lead')}</p>}
            {methods.demo && <DemoForm idleMinutes={methods.demo.idleMinutes} />}
            {methods.sso && (window.voDesktop
              ? <div className="vo-state-actions"><Button variant="filled" data-testid="signin-microsoft" onClick={() => window.voDesktop!.signIn()}>{t('signin.microsoft')}</Button></div>
              : <div className="vo-state-actions"><a className="vo-btn vo-btn--filled" data-testid="signin-microsoft" href="/api/auth/start">{t('signin.microsoft')}</a></div>)}
            {methods.devLogin && (
              <form className={`vo-state-form${methods.sso ? '' : ' vo-state-form--first'}`} onSubmit={submit} aria-labelledby="signin-dev">
                <h2 className="vo-state-formtitle" id="signin-dev">{t('signin.dev')}</h2>
                <label className="vo-field-label" htmlFor="signin-name">{t('signin.name')}</label>
                {field}
                <Button type="submit" variant={methods.sso ? 'outline' : 'filled'} data-testid="signin-enter">{t('signin.enter')}</Button>
              </form>
            )}
            {!methods.sso && !methods.devLogin && !methods.demo && problem !== 'unreachable' && <p className="vo-problem" role="alert">{t('signin.none')}</p>}
          </>
        )}
        {signInError && <SignInError problem={signInError} detail={signInDetail} />}
        {problem === 'unreachable' && (
          <div role="alert" className="vo-state-said">
            <p className="vo-problem">{t('common.noAnswer')}</p>
            <div className="vo-state-actions"><Button onClick={() => void office.boot()}>{t('common.tryAgain')}</Button></div>
          </div>
        )}
      </>}
    />
  );
}
