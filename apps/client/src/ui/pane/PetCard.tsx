import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PetRecord } from '@vo/shared';
import { useT } from '../../i18n/start.ts';
import { office } from '../../net/office.ts';
import { useOffice, useUi } from '../../store.ts';
import { Button, IconButton, placeAnchored } from '../kit/index.ts';
import { useDialog } from '../Modal.tsx';
import { BP, mapWidth, stage } from '../shell/index.ts';

/** How long the button rests after a petting: as long as the office counts one person's pettings as one (pet.ts, PAT_LIMITS). */
const PAT_REST_MS = 4000;

/** The card of the office pet: its name, what it does, and petting it. Opens with a click on the pet; closes when the pet goes. */
export function PetCard() {
  const open = useUi(s => s.petCard);
  const selected = useUi(s => s.selected);
  const pet = useOffice(() => office.pet());
  // A person's Profil takes the place of the pet's card, and a pet that was switched off takes its card along.
  useEffect(() => { if (open && (selected || !pet)) useUi.getState().set({ petCard: false }); }, [open, selected, !pet]);
  if (!open || !pet || selected) return null;
  return <Card pet={pet} />;
}

/** What the pet is doing, in a few words: for the card. */
function useActivity(pet: PetRecord): string {
  const t = useT();
  const company = pet.with ? office.mirror.member(pet.with) : undefined;
  if (pet.activity === 'visit' && company) return t(`pet.activity.visit.${pet.kind}`, { name: company.name });
  if (pet.moving && pet.activity !== 'wander') return t(`pet.activity.going.${pet.kind}`);
  const key = pet.activity === 'visit' ? 'wander' : pet.activity;
  return t(`pet.activity.${key}.${pet.kind}`);
}

function Card({ pet }: { pet: PetRecord }) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const close = () => useUi.getState().set({ petCard: false });
  const keys = useDialog(ref, close);
  const activity = useActivity(pet);
  const sheet = mapWidth() < BP.sheet;
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [resting, setResting] = useState(false);
  // "Petted" is said only once the office counted it (its pats went up): a refused pat says nothing.
  const [patsBefore, setPatsBefore] = useState<number | null>(null);
  const counted = patsBefore !== null && pet.pats > patsBefore;
  useEffect(() => {
    if (!resting) return;
    const id = setTimeout(() => { setResting(false); setPatsBefore(null); }, PAT_REST_MS);
    return () => clearTimeout(id);
  }, [resting]);
  // Next to the pet, placed when the card opens and when the page changes size: it does not chase a pet that walks.
  useLayoutEffect(() => {
    if (sheet) return;
    const place = () => {
      const el = ref.current;
      if (!el) return;
      const on = stage()?.petScreen(), map = document.querySelector<HTMLElement>('.vo-map')?.getBoundingClientRect();
      const box = on && map ? { left: map.left + on.x, top: map.top + on.y, right: map.left + on.x + on.w, bottom: map.top + on.y + on.h } : null;
      setAt(box ? placeAnchored(box, { w: el.offsetWidth, h: el.offsetHeight }, { w: innerWidth, h: innerHeight }, 'right', 12) : { x: 16, y: 72 });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [sheet]);
  useEffect(() => { ref.current?.focus({ preventScroll: true }); }, []);
  const pat = () => {
    if (!office.patPet()) { useUi.getState().toast(t('toast.notSent'), 'warn'); return; }
    setPatsBefore(pet.pats);
    setResting(true);
  };
  const title = t(`pet.title.${pet.kind}`, { name: pet.name });
  return (
    <div
      ref={ref} className={`vo-profil vo-petcard${sheet ? ' vo-profil--sheet' : ''}`} role="dialog" aria-label={title} tabIndex={-1} onKeyDown={keys} data-testid="pet-card"
      style={sheet ? undefined : at ? { left: at.x, top: at.y } : { left: 0, top: 0, visibility: 'hidden' }}
    >
      <div className="vo-profil-head">
        <div className="vo-profil-who">
          <h2 title={title} data-testid="pet-card-title">{title}</h2>
          <span className="vo-profil-line" data-testid="pet-card-activity">{activity}</span>
        </div>
        <IconButton icon="close" label={t('common.close')} onClick={close} />
      </div>
      <div className="vo-profil-actions">
        <Button data-testid="pet-pat" disabled={resting} onClick={pat}>{t('pet.pat')}</Button>
      </div>
      <p className="vo-sr" aria-live="polite">{resting && counted ? t('pet.patted', { name: pet.name }) : ''}</p>
    </div>
  );
}
