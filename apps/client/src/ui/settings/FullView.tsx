import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { FeierabendSettings } from './Feierabend.tsx';
import { say } from '../../i18n/index.ts';
import { useT } from '../../i18n/start.ts';
import { office } from '../../net/office.ts';
import { useUi, type FullSection } from '../../store.ts';
import { Button, IconButton } from '../kit/Button.tsx';
import { Confirm, useDialog } from '../Modal.tsx';
import { roleLabel } from '../people.tsx';
import { Account, SignOut } from './Account.tsx';
import { Aya } from './Aya.tsx';
import { BusySection } from './Busy.tsx';
import { Desks } from './Desks.tsx';
import { Display } from './Display.tsx';
import { useKeptFocus } from './focus.ts';
import { Guests } from './Guests.tsx';
import { Help } from './Help.tsx';
import { Invites } from './Invites.tsx';
import { Language } from './Language.tsx';
import { Log } from './Log.tsx';
import { Look } from './Look.tsx';
import { Me } from './Me.tsx';
import { Avatars } from './Avatars.tsx';
import { Members } from './Members.tsx';
import { SECTION_LABEL, landing, sectionsFor, tabOf, type NavInput } from './nav.ts';
import { AskContext, ONE_PAGE, useMedia, type Sure } from './parts.tsx';
import { RoomsAdmin } from './RoomsAdmin.tsx';
import { Switches } from './Switches.tsx';
import { Notifications, Teams } from './Teams.tsx';

/**
 * Einstellungen: one's own settings and, for owners, everything about the office, as one view over
 * the whole page. The navigation is on the left and the section next to it; where the window is
 * narrow the navigation is a page of its own and a section the next one. The office goes on behind
 * it: what is said in passing still arrives as a toast.
 */
function View({ asked }: { asked: FullSection }) {
  useUi(s => s.tick);
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLElement>(null);
  const titleId = useId();
  const me = useUi(s => s.me);
  const permissions = useUi(s => s.permissions);
  const dialog = useUi(s => s.dialog);
  const blocked = useUi(s => s.blockedShown);
  const onePage = useMedia(ONE_PAGE);
  const shown = office.shown();
  const input: NavInput = { permissions, teams: shown.settings, notify: shown.notifySwitch, inTeams: office.inTeams };
  // Whoever stops being an owner while a section of the office is open is led to what is still theirs.
  const section = landing(asked, input);
  useEffect(() => { if (section !== asked) useUi.getState().openFull(section); }, [section, asked]);
  // Narrow: "Einstellungen" opens on the navigation, a section that was asked for by name on itself.
  const [page, setPage] = useState<'nav' | 'section'>(asked === 'me' ? 'nav' : 'section');
  const [question, setQuestion] = useState<Sure | null>(null);
  const close = () => useUi.getState().closeFull();
  const keys = useDialog(ref, close);
  // An action may remove the control that has the focus (a block is lifted, a member removed): the focus stays in the view, and Escape closes it wherever the focus is.
  useKeptFocus(ref, body, !!question || !!dialog, close);
  // A new section starts at its top, and where it is a page of its own the focus goes to it.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    body.current?.scrollTo({ top: 0 });
    if (onePage && page === 'section') body.current?.focus({ preventScroll: true });
  }, [section, page]);

  const go = (s: FullSection) => { useUi.getState().openFull(s); setPage('section'); };
  const groups = sectionsFor(input);
  // `say` takes any key: the names of the sections have no parameters. (`useT` above draws this again when the language changes.)
  const label = say(SECTION_LABEL[section]);
  const tab = tabOf(section, blocked);
  const content = ((): ReactNode => {
    switch (section) {
      case 'me': return <Me />;
      case 'look': return <Look />;
      case 'language': return <Language />;
      case 'display': return <Display />;
      case 'teams': return <Teams />;
      case 'notifications': return <Notifications />;
      case 'help': return <Help />;
      case 'account': return <Account />;
      case 'members': return <Members scroller={body} />;
      case 'guests': return <Guests />;
      case 'invites': return <Invites />;
      case 'desks': return <Desks />;
      case 'rooms': return <RoomsAdmin />;
      case 'switches': return <Switches />;
      case 'feierabend': return <FeierabendSettings />;
      case 'aya': return <Aya />;
      case 'avatars': return <Avatars />;
      case 'busy': return <BusySection />;
      case 'log': return <Log />;
    }
  })();
  const onSection = onePage && page === 'section';
  return (
    <>
      {/* A dialog or a question lies on top: this stays as it is underneath, out of reach until that is answered. */}
      <div ref={ref} className={`vo-full${onePage ? ` vo-full--${page}` : ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} inert={!!question || !!dialog} data-testid="full" data-section={section} onKeyDown={keys}>
        <header className="vo-full-head">
          {onSection
            ? <Button variant="quiet" icon="back" data-testid="full-back" onClick={() => setPage('nav')}>{t('full.sections')}</Button>
            : <Button variant="quiet" icon="back" data-testid="full-close" onClick={close}>{t('full.back')}</Button>}
          <h2 className="vo-full-title" id={titleId}>{t('settings.title')}</h2>
          {onSection && <IconButton icon="close" label={t('full.back')} data-testid="full-close" onClick={close} />}
        </header>
        <div className="vo-full-main">
          <nav className="vo-full-nav" aria-label={t('manage.tabs')}>
            {groups.map(g => (
              <div className="vo-full-group" key={g.group} role="group" aria-label={g.group === 'personal' ? t('full.personal') : t('manage.title')}>
                <span className="vo-full-grouphead" aria-hidden="true">{g.group === 'personal' ? t('full.personal') : t('manage.title')}</span>
                {g.sections.map(s => {
                  const old = tabOf(s);
                  return (
                    <button key={s} type="button" className={`vo-full-link${s === section ? ' is-selected' : ''}`} aria-current={s === section && !onePage ? 'page' : undefined} data-section={s} data-testid={old ? `manage-tab-${old}` : `full-nav-${s}`} onClick={() => go(s)}>
                      {say(SECTION_LABEL[s])}
                    </button>
                  );
                })}
              </div>
            ))}
            <div className="vo-full-foot">
              <span className="vo-full-who" data-testid="signed-in-as">{me ? t('settings.signedIn', { name: me.name, role: roleLabel(me.role) }) : ''}</span>
              <SignOut />
            </div>
          </nav>
          {/* Reachable with the keyboard, so its content can be scrolled without a mouse. `manage-body` and `data-tab` are the names the owners' part always had. */}
          <section ref={body} className="vo-full-content" tabIndex={0} aria-label={label} data-testid={tab ? 'manage-body' : 'full-body'} data-tab={tab ?? undefined}>
            <div className="vo-full-column">
              <h3 className="vo-full-heading">{label}</h3>
              <AskContext.Provider value={setQuestion}>{content}</AskContext.Provider>
            </div>
          </section>
        </div>
      </div>
      {question && (
        <Confirm title={question.title} action={question.action} danger={question.danger} onNo={() => setQuestion(null)} onYes={() => { setQuestion(null); question.run(); }}>
          {typeof question.text === 'string' ? <p>{question.text}</p> : question.text}
        </Confirm>
      )}
    </>
  );
}

export function FullView() {
  const full = useUi(s => s.full);
  if (!full) return null;
  return <View asked={full} />;
}
