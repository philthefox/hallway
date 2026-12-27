import { useEffect, useId, useState } from 'react';
import { cleanName, NAME_MAX } from '@vo/shared';
import { useT } from '../../i18n/start.ts';
import { office } from '../../net/office.ts';
import { refusalOf } from '../../net/words.ts';
import { useUi } from '../../store.ts';
import { Button } from '../kit/Button.tsx';
import { roleLabel } from '../people.tsx';
import { Portrait } from '../kit/Portrait.tsx';

/** Who the office knows the person as: the figure, the name, the role. The outfit is one step away. */
export function Me() {
  useUi(s => s.tick);
  const t = useT();
  const me = useUi(s => s.me);
  const mayDress = useUi(s => s.permissions.includes('outfit'));
  // In the demo the name is the one the visitor came in with: it passed the demo's filter, and another is not chosen here.
  const demo = useUi(s => !!s.methods.demo);
  const outfit = office.me?.outfit;
  if (!me) return null;
  // The live record follows a change of name made on another device, or taken back by an owner.
  const name = office.me?.name ?? me.name;
  const chosen = office.me ? !!office.me.msName : !!me.chosenName;
  const msName = office.me ? office.me.msName || office.me.name : me.msName ?? name;
  return (
    <div className="vo-set-me">
      <div className="vo-set-me-figure">{outfit && <Portrait outfit={outfit} size={96} full />}</div>
      <div className="vo-set-me-text">
        <span className="vo-set-me-name" data-testid="me-name">{name}</span>
        <span className="vo-set-me-role">{roleLabel(me.role)}</span>
        {me.role === 'guest'
          ? <p className="vo-set-note">{t('full.me.text')}</p>
          : demo ? <p className="vo-set-note" data-testid="me-demo">{t('full.me.demo')}</p>
          : <NameField name={name} msName={msName} chosen={chosen} />}
        {mayDress && <div><Button icon="outfit" onClick={() => useUi.getState().openFull('look')}>{t('full.me.look')}</Button></div>}
      </div>
    </div>
  );
}

/** One's own name: a field to choose it, and the way back to the one from Microsoft. */
function NameField({ name, msName, chosen }: { name: string; msName: string; chosen: boolean }) {
  const t = useT();
  const id = useId();
  const [typed, setTyped] = useState(name);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  // A name changed elsewhere (another device, an owner) comes into the field.
  useEffect(() => { setTyped(name); setProblem(''); }, [name]);
  const clean = cleanName(typed);
  const changed = clean !== null && clean !== name;
  const send = async (value: string | null) => {
    if (value !== null && cleanName(value) === null) { setProblem(t('full.me.name.wrong', { max: NAME_MAX })); return; }
    setBusy(true); setProblem('');
    const r = await office.rename(value);
    setBusy(false);
    if (r.ok) {
      if (value === null) setTyped(msName);
      useUi.getState().toast(value === null ? t('full.me.name.reset.done', { name: msName }) : t('full.me.name.done'));
      return;
    }
    const code = r.json?.code;
    if (code === 'name_taken') setProblem(t('full.me.name.taken'));
    else if (code === 'bad_name') setProblem(t('full.me.name.wrong', { max: NAME_MAX }));
    else { const why = refusalOf(r.status, r.json); setProblem(t(why.key)); }
  };
  return (
    <div className="vo-set-me-name-edit">
      <span className={`vo-field${problem ? ' is-error' : ''}`}>
        <label className="vo-field-label" htmlFor={id}>{t('full.me.name.label')}</label>
        <span className="vo-set-me-name-row">
          <input
            id={id} className="vo-input" type="text" autoComplete="nickname" spellCheck={false} maxLength={NAME_MAX * 2} data-testid="me-name-input"
            value={typed} aria-invalid={!!problem} aria-describedby={`${id}-hint${problem ? ` ${id}-wrong` : ''}`}
            onChange={e => { setTyped(e.target.value); setProblem(''); }}
            onKeyDown={e => { if (e.key === 'Enter' && changed && !busy) void send(typed); }}
          />
          <Button size="s" variant="filled" data-testid="me-name-save" disabled={busy || !changed} onClick={() => void send(typed)}>{t('common.save')}</Button>
        </span>
        <span className="vo-field-hint" id={`${id}-hint`}>{chosen ? t('full.me.name.hint.chosen', { name: msName }) : t('full.me.name.hint')}</span>
        {problem && <span className="vo-field-error" role="alert" id={`${id}-wrong`} data-testid="me-name-wrong">{problem}</span>}
      </span>
      {chosen && <div><Button size="s" variant="quiet" data-testid="me-name-reset" disabled={busy} onClick={() => void send(null)}>{t('full.me.name.reset')}</Button></div>}
    </div>
  );
}
