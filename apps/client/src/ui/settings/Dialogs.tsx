import { useEffect, useRef, useState } from 'react';
import { CATALOGUE, CATEGORIES, DEFAULT_OUTFIT, type Dir, type Outfit } from '@vo/shared';
import { formatTime } from '../../i18n/index.ts';
import { categoryName, furnitureName, partName } from '../../i18n/names.ts';
import { useLang, useT } from '../../i18n/start.ts';
import { confirmed } from '../../model/manage.ts';
import { office } from '../../net/office.ts';
import { BEARD_NAMES, BOTTOMS, BOTTOM_NAMES, FURNITURE_TOP, GLASSES_NAMES, HAIR, HAIR_NAMES, HAT_NAMES, LOOKS, SHOES, SKIN, TOPS, TOP_NAMES, variantImage } from '../../render/art.ts';
import { useOffice, useUi } from '../../store.ts';
import { Button } from '../kit/Button.tsx';
import { Modal } from '../Modal.tsx';
import { Portrait } from '../kit/Portrait.tsx';
import { Messages, Shortcuts } from '../dock/index.tsx';
import type { OutfitKey, Part } from './Look.tsx';
import { TeamsOffer } from './Teams.tsx';

/** Deleting one's own account: what goes and what stays, and a word to type, so that nobody does it with one stray click. */
function DeleteAccountDialog({ close }: { close: () => void }) {
  const t = useT();
  const teams = useUi(s => s.teams);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<'account.delete.lastOwner' | 'account.delete.failed' | 'common.noAnswer' | null>(null);
  const word = t('account.delete.word');
  const sure = confirmed(typed, word);
  const go = async () => {
    if (!sure || busy) return;
    setBusy(true); setError(null);
    const r = await office.deleteAccount();
    if (r.ok) return;
    setBusy(false);
    setError(r.json?.code === 'last_owner' ? 'account.delete.lastOwner' : r.status === 0 ? 'common.noAnswer' : 'account.delete.failed');
  };
  return (
    <Modal
      title={t('account.delete.title')} small onClose={close}
      footer={<>
        <Button data-testid="delete-cancel" onClick={close}>{t('common.cancel')}</Button>
        <Button variant="danger" className="vo-btn--filled" data-testid="delete-confirm" disabled={!sure || busy} onClick={() => void go()}>{t('account.delete.confirm')}</Button>
      </>}
    >
      <p>{t('account.delete.text')}</p>
      <ul className="vo-what">
        <li>{t('account.delete.what.account')}</li>
        <li>{t('account.delete.what.sessions')}</li>
        {teams.available && <li>{t('account.delete.what.teams')}</li>}
        <li>{t('account.delete.what.invites')}</li>
      </ul>
      <p>{t('account.delete.stays')}</p>
      <div className="vo-field">
        <label className="vo-field-label" htmlFor="delete-word">{t('account.delete.type', { word })}</label>
        <input id="delete-word" className="vo-input" data-testid="delete-word" data-autofocus autoComplete="off" spellCheck={false} value={typed} onChange={e => setTyped(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void go(); }} />
      </div>
      {error && <p className="vo-problem" role="alert" data-testid="delete-error">{t(error)}</p>}
    </Modal>
  );
}

/** One piece of furniture, drawn at twice its size. Seat pieces show the part that covers a person too. */
function Piece({ id, look }: { id: string; look: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const v = CATALOGUE[id];
  const scale = v.w > 4 ? 1 : 2;
  useEffect(() => {
    const canvas = ref.current!, ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(variantImage(id, 'base', look), 0, 0);
    ctx.drawImage(variantImage(id, 'front', look), 0, 0);
  }, [id, look]);
  return <canvas ref={ref} className="vo-cat-piece" aria-hidden="true" width={v.w * 32} height={v.h * 32 + FURNITURE_TOP} style={{ width: v.w * 32 * scale, height: (v.h * 32 + FURNITURE_TOP) * scale }} />;
}

const PART_ROWS: [OutfitKey, Part, readonly string[]][] = [
  ['outfit.hair', 'hair', HAIR_NAMES], ['outfit.topStyle', 'topStyle', TOP_NAMES], ['outfit.bottomStyle', 'bottomStyle', BOTTOM_NAMES],
  ['outfit.hat', 'hat', HAT_NAMES], ['outfit.glasses', 'glasses', GLASSES_NAMES], ['outfit.beard', 'beard', BEARD_NAMES],
];
const COLOUR_ROWS: [OutfitKey, readonly string[]][] = [['outfit.skin', SKIN], ['outfit.hair', HAIR], ['outfit.top', TOPS], ['outfit.bottom', BOTTOMS], ['outfit.shoes', SHOES]];

/** The first tab shows the parts of a figure, the others one kind of furniture each. */
const AVATARS = 'avatars';

/** Everything the office can be furnished with, and every part of a figure. (Moved as it was: the inside keeps the old style sheet.) */
function CatalogueDialog({ close }: { close: () => void }) {
  const t = useT();
  const lang = useLang();
  const [tab, setTab] = useState<string>(AVATARS);
  const base: Outfit = { ...DEFAULT_OUTFIT, hairColor: 1, top: 2, bottom: 1 };
  const pieces = Object.values(CATALOGUE).filter(v => v.category === tab);
  return (
    <Modal
      title={t('catalogue.title')} className="vo-dialog--wide vo-cat" onClose={close}
      footer={<><span className="vo-set-count" data-testid="catalogue-total">{t('catalogue.total', { count: Object.keys(CATALOGUE).length })}</span><Button variant="filled" data-testid="dialog-done" onClick={close}>{t('common.done')}</Button></>}
    >
      <div className="vo-chips" role="group" aria-label={t('catalogue.tabs')}>
        {[AVATARS, ...CATEGORIES].map(c => <button key={c} type="button" className="vo-chip" data-tab={c} aria-pressed={tab === c} onClick={() => setTab(c)}>{c === AVATARS ? t('catalogue.avatars') : categoryName(lang, c)}</button>)}
      </div>
      {/* Reachable with the keyboard, so its content can be scrolled without a mouse. */}
      <div className="vo-cat-body" tabIndex={0} role="region" aria-label={tab === AVATARS ? t('catalogue.avatars') : categoryName(lang, tab)}>
        {tab === AVATARS ? (
          <>
            {PART_ROWS.map(([title, key, names]) => (
              <section key={key}>
                <h3 className="vo-set-head">{t(title)}</h3>
                <div className="vo-cat-parts">
                  {names.map((n, i) => <figure key={n}><Portrait outfit={{ ...base, [key]: i }} size={64} full /><figcaption>{partName(lang, key, i, n)}</figcaption></figure>)}
                </div>
              </section>
            ))}
            <section>
              <h3 className="vo-set-head">{t('catalogue.colours')}</h3>
              {COLOUR_ROWS.map(([name, colors]) => (
                <div key={name} className="vo-set-colours">
                  <span className="vo-set-count">{t(name)}</span>
                  {/* Shown, not chosen: plain marks, no buttons. */}
                  <span className="vo-look-row" aria-hidden="true">{colors.map((c, i) => <i key={i} className="vo-swatch" style={{ background: c }} />)}</span>
                </div>
              ))}
            </section>
            <section>
              <h3 className="vo-set-head">{t('catalogue.views')}</h3>
              <div className="vo-cat-parts">
                {([0, 1, 2, 3] as Dir[]).map(d => [0, 1, 2, 5].map(col => <figure key={`${d}${col}`}><Portrait outfit={{ ...base, hat: 1, topStyle: 1 }} size={48} full dir={d} col={col} /></figure>))}
              </div>
            </section>
          </>
        ) : (
          <div className="vo-cat-pieces">
            {pieces.map(v => {
              const looks = LOOKS[v.id] ?? 1;
              const facts = [t('catalogue.size', { id: v.id, w: v.w, h: v.h }), ...(v.seats?.length ? [t('catalogue.seats', { count: v.seats.length })] : []), ...(looks > 1 ? [t('catalogue.looks', { count: looks })] : []), ...(v.flat ? [t('catalogue.flat')] : [])];
              return (
                <figure key={v.id} data-testid="piece">
                  <div className="vo-cat-looks">{Array.from({ length: Math.min(looks, 4) }, (_, look) => <Piece key={look} id={v.id} look={look} />)}</div>
                  <figcaption>
                    <b>{furnitureName(lang, v.id, v.name)}</b>
                    <small>{facts.join(' · ')}</small>
                  </figcaption>
                </figure>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}

/** Keys on the page, by what is printed on them. */
/**
 * The dialogs that stay dialogs, one at a time, each with a key of its own: going from one to the
 * other closes one and opens the other. They lie over everything, also over the full view.
 * The keys and the recent messages are the dock's (ui/dock); they are shown here, where every dialog of the page is.
 */
export function Dialogs() {
  const dialog = useUi(s => s.dialog);
  const waiting = useOffice(() => !!office.me?.waiting);
  const close = () => useUi.getState().set({ dialog: null });
  const open = (() => {
    switch (dialog) {
      case 'catalogue': return <CatalogueDialog key={dialog} close={close} />;
      case 'shortcuts': return <Shortcuts key={dialog} close={close} />;
      case 'messages': return <Messages key={dialog} close={close} />;
      case 'deleteAccount': return <DeleteAccountDialog key={dialog} close={close} />;
      default: return null;
    }
  })();
  return <>{!waiting && <TeamsOffer />}{open}</>;
}
