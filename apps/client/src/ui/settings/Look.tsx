import { useEffect, useId, useState, type ReactNode } from 'react';
import type { Dir, Outfit } from '@vo/shared';
import type { MessageKey } from '../../i18n/index.ts';
import { partName, type PARTS_DE } from '../../i18n/names.ts';
import { useLang, useT } from '../../i18n/start.ts';
import { office } from '../../net/office.ts';
import { BEARD_NAMES, BOTTOMS, BOTTOM_NAMES, GLASSES_NAMES, HAIR, HAIR_NAMES, HAT_NAMES, SHOES, SKIN, TOPS, TOP_NAMES } from '../../render/art.ts';
import { useUi } from '../../store.ts';
import { Button } from '../kit/Button.tsx';
import { reducedMotion } from '../kit/motion.ts';
import { Portrait } from '../kit/Portrait.tsx';

export type Part = keyof typeof PARTS_DE;
/** The labels of the parts of an outfit: sentences without parameters. */
export type OutfitKey = Exclude<MessageKey & `outfit.${string}`, 'outfit.colour'>;

/** A row of choices under a label: one of them is chosen, and says so with `aria-pressed`. */
function Choice({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return (
    <div className="vo-look-choice" role="group" aria-labelledby={id}>
      <span className="vo-look-label" id={id}>{label}</span>
      {children}
    </div>
  );
}

function Swatches({ colors, value, onPick }: { colors: readonly string[]; value: number; onPick: (i: number) => void }) {
  const t = useT();
  return (
    <div className="vo-look-row">
      {colors.map((c, i) => <button key={i} type="button" className={`vo-swatch${i === value ? ' is-on' : ''}`} style={{ background: c }} onClick={() => onPick(i)} aria-pressed={i === value} aria-label={t('outfit.colour', { n: i + 1 })} title={t('outfit.colour', { n: i + 1 })} />)}
    </div>
  );
}

function Styles({ part, names, value, onPick }: { part: Part; names: readonly string[]; value: number; onPick: (i: number) => void }) {
  const lang = useLang();
  return (
    <div className="vo-look-row">
      {names.map((n, i) => <button key={n} type="button" className="vo-chip" data-option={n} aria-pressed={value === i} onClick={() => onPick(i)}>{partName(lang, part, i, n)}</button>)}
    </div>
  );
}

const STYLE_ROWS: [OutfitKey, Part, readonly string[]][] = [
  ['outfit.topStyle', 'topStyle', TOP_NAMES], ['outfit.bottomStyle', 'bottomStyle', BOTTOM_NAMES], ['outfit.hat', 'hat', HAT_NAMES],
  ['outfit.glasses', 'glasses', GLASSES_NAMES], ['outfit.beard', 'beard', BEARD_NAMES],
];

const same = (a: Outfit, b: Outfit): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The outfit of one's figure: every choice shows on the figure next to it at once, and "Save" puts it on in the office. */
export function Look() {
  useUi(s => s.tick);
  const t = useT();
  const worn = office.me?.outfit;
  const [outfit, setOutfit] = useState<Outfit | null>(worn ?? null);
  const [turn, setTurn] = useState(0);
  // The preview walks on the spot and turns every few steps. It stands still for people who asked for less motion.
  useEffect(() => {
    if (reducedMotion()) return;
    const timer = setInterval(() => setTurn(n => n + 1), 260);
    return () => clearInterval(timer);
  }, []);
  if (!outfit || !worn) return null;
  const set = (patch: Partial<Outfit>) => setOutfit({ ...outfit, ...patch });
  const pick = (n: number) => Math.floor(Math.random() * n);
  const random = () => setOutfit({
    body: pick(SKIN.length), hair: pick(HAIR_NAMES.length), hairColor: pick(HAIR.length), top: pick(TOPS.length), bottom: pick(BOTTOMS.length),
    hat: pick(HAT_NAMES.length), glasses: pick(3), beard: pick(3), topStyle: pick(TOP_NAMES.length), bottomStyle: pick(BOTTOM_NAMES.length), shoes: pick(SHOES.length),
  });
  const save = () => {
    const { toast } = useUi.getState();
    if (office.act('outfit.save', { outfit })) toast(t('outfit.saved')); else toast(t('toast.notSent'), 'warn');
  };
  const dir = ([0, 2, 3, 1] as Dir[])[Math.floor(turn / 8) % 4];
  const changed = !same(outfit, worn);
  return (
    <div className="vo-look">
      <div className="vo-look-preview">
        <Portrait outfit={outfit} size={96} full dir={dir} col={turn ? 1 + (turn % 4) : 0} />
        <Button size="s" onClick={random}>{t('outfit.random')}</Button>
      </div>
      <div className="vo-look-controls">
        <Choice label={t('outfit.skin')}><Swatches colors={SKIN} value={outfit.body} onPick={i => set({ body: i })} /></Choice>
        <Choice label={t('outfit.hair')}><Styles part="hair" names={HAIR_NAMES} value={outfit.hair} onPick={i => set({ hair: i })} /></Choice>
        <Choice label={t('outfit.hairColor')}><Swatches colors={HAIR} value={outfit.hairColor} onPick={i => set({ hairColor: i })} /></Choice>
        <Choice label={t('outfit.top')}><Swatches colors={TOPS} value={outfit.top} onPick={i => set({ top: i })} /></Choice>
        <Choice label={t('outfit.bottom')}><Swatches colors={BOTTOMS} value={outfit.bottom} onPick={i => set({ bottom: i })} /></Choice>
        <Choice label={t('outfit.shoes')}><Swatches colors={SHOES} value={outfit.shoes ?? 0} onPick={i => set({ shoes: i })} /></Choice>
        {STYLE_ROWS.map(([title, key, names]) => (
          <div key={key} data-part={key}>
            <Choice label={t(title)}><Styles part={key} names={names} value={outfit[key] ?? 0} onPick={i => set({ [key]: i })} /></Choice>
          </div>
        ))}
        <div className="vo-look-foot">
          <Button disabled={!changed} onClick={() => setOutfit(worn)}>{t('outfit.reset')}</Button>
          <Button variant="filled" data-testid="outfit-save" disabled={!changed} onClick={save}>{t('common.save')}</Button>
        </div>
      </div>
    </div>
  );
}
