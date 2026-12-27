import { useEffect, useState } from 'react';
import { compareNames } from '../../i18n/index.ts';
import { useT } from '../../i18n/start.ts';
import { deskNames } from '../../model/manage.ts';
import { office } from '../../net/office.ts';
import { useUi } from '../../store.ts';
import { useAsk } from '../common/ask.tsx';
import { deskRefusal } from '../common/desks.ts';
import { Button } from '../kit/Button.tsx';
import { Switch } from '../kit/choices.tsx';
import { isNarrow } from '../shell/breakpoints.ts';
import { Block } from './parts.tsx';

/** The name of a desk as owners read it: its team and its number there, or "own desk" with a number. */
export function useDeskOf(): (id: number) => string {
  const t = useT();
  const names = new Map(deskNames(office.layout?.areas ?? [], compareNames).map(d => [d.id, d.team === null ? t('manage.desks.deskPrivate', { n: d.n }) : t('manage.desks.desk', { team: d.team, n: d.n })]));
  return id => names.get(id) ?? String(id);
}

/** Whether members take a free desk themselves, and who sits where: a desk is given from the list or by a click on the map. */
export function Desks() {
  useUi(s => s.tick);
  const t = useT();
  const send = useAsk();
  const deskOf = useDeskOf();
  const member = useUi(s => s.deskFor);
  const setMember = (id: string) => useUi.getState().set({ deskFor: id });
  const toast = useUi.getState().toast;
  const [busy, setBusy] = useState(0);
  const kept = office.space?.deskClaim !== false;
  // The switch moves at once and stays until the office says the same, or says no.
  const [want, setWant] = useState<boolean | null>(null);
  const claim = want ?? kept;
  useEffect(() => { if (want === kept) setWant(null); }, [want, kept]);
  const setClaim = async (on: boolean) => {
    setWant(on);
    if (!await send('POST', '/api/admin/settings', { deskClaim: on }, on ? t('manage.done.claim.on') : t('manage.done.claim.off'))) setWant(null);
  };
  const members = office.mirror.members().filter(m => m.role !== 'guest').sort((a, b) => compareNames(a.name, b.name));
  const chosen = members.find(m => m.id === member);
  const owner = new Map(members.filter(m => m.deskId != null).map(m => [m.deskId!, m]));
  const desks = deskNames(office.layout?.areas ?? [], compareNames);
  const assign = async (areaId: number) => {
    if (!chosen) return;
    setBusy(areaId);
    const r = await office.desk('assign', areaId, chosen.id);
    toast(r.ok ? t('manage.done.assigned', { name: chosen.name, desk: deskOf(areaId) }) : deskRefusal(r), r.ok ? 'info' : 'warn');
    setBusy(0);
  };
  const free = async (areaId: number) => {
    setBusy(areaId);
    const r = await office.desk('unassign', areaId);
    toast(r.ok ? t('manage.done.unassigned', { desk: deskOf(areaId) }) : deskRefusal(r), r.ok ? 'info' : 'warn');
    setBusy(0);
  };
  const pick = () => {
    if (!chosen) return;
    // The map has to be in view to click on it: the full view steps aside, and where the window is narrow an open pane does too.
    const ui = useUi.getState();
    if (isNarrow()) ui.closePane();
    ui.set({ picking: { memberId: chosen.id, name: chosen.name }, full: null, dialog: null });
  };
  return (
    <>
      <div className="vo-set-line"><Switch label={t('manage.desks.claim')} hint={t('manage.desks.claim.text')} checked={claim} testid="desk-claim" onChange={on => void setClaim(on)} /></div>

      <Block title={t('manage.desks.assign.title')}>
        <p className="vo-set-note">{t('manage.desks.text')}</p>
        <div className="vo-set-form">
          <label className="vo-set-field" htmlFor="manage-desk-member"><span>{t('manage.desks.member')}</span>
            <select id="manage-desk-member" className="vo-select" data-testid="desk-member" value={chosen ? member : ''} onChange={e => setMember(e.target.value)}>
              <option value="">{t('manage.desks.choose')}</option>
              {members.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </label>
          <Button icon="desk" data-testid="desk-pick" disabled={!chosen} onClick={pick}>{t('manage.desks.pick')}</Button>
        </div>
      </Block>

      <Block title={t('manage.desks.list')} id="manage-desks">
        <ul className="vo-set-list" aria-labelledby="manage-desks">
          {desks.map(d => {
            const who = owner.get(d.id), name = deskOf(d.id);
            return (
              <li className="vo-set-item" key={d.id} data-testid="manage-desk" data-desk={d.id} data-owner={who?.id ?? ''}>
                <div className="vo-set-item-text"><span className="vo-set-item-title">{name}</span><span className="vo-set-item-meta">{who ? who.name : t('manage.desks.free')}</span></div>
                <div className="vo-set-item-actions">
                  {chosen && who?.id !== chosen.id && <Button size="s" variant="filled" data-testid="desk-assign" disabled={busy === d.id} aria-label={t('manage.desks.assign.label', { name: chosen.name, desk: name })} onClick={() => void assign(d.id)}>{t('manage.desks.assign')}</Button>}
                  {who && <Button size="s" data-testid="desk-unassign" disabled={busy === d.id} aria-label={t('manage.desks.unassign.label', { desk: name })} onClick={() => void free(d.id)}>{t('manage.desks.unassign')}</Button>}
                </div>
              </li>
            );
          })}
        </ul>
      </Block>
    </>
  );
}
