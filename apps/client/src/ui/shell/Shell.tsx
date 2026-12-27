import { useCallback, type ReactNode } from 'react';
import { useT } from '../../i18n/start.ts';
import { controls } from '../../input/controls.ts';
import { office } from '../../net/office.ts';
import { useOffice, useUi } from '../../store.ts';
import { Dock, ModeLine, Toasts, Zoom } from '../dock/index.tsx';
import { Hints } from '../hints/index.tsx';
import { Cluster, DemoBadge, Palette, Pane, PetCard, Profil, Search, WeatherChip } from '../pane/index.tsx';
import { Dialogs, FullView } from '../settings/index.tsx';
import { Waiting } from '../states/index.tsx';
import { Announcer, LiveRegions } from './Announcer.tsx';
import { bindMapSize } from './breakpoints.ts';
import { ConnectionBanner } from './ConnectionBanner.tsx';
import { bindInsets } from './insets.ts';
import { MapArea, toList } from './MapArea.tsx';
import { Feierabend } from '../feierabend/Feierabend.tsx';

/** One of the places a package puts its part in. The box is positioned by the shell (shell.css); what stands in it never places itself against the window. */
function Slot({ at, children }: { at: 'tl' | 'tr' | 'tc' | 'bt' | 'b' | 'br' | 'pane' | 'hint' | 'banner'; children: ReactNode }) {
  return <div className={`vo-slot vo-slot-${at}`}>{children}</div>;
}

/**
 * The office: the map, and around it the parts of the packages, each in its slot.
 * The order on the page is the order a keyboard walks through: the skip links, the
 * search, the cluster, the map, the dock, the zoom, the mode line, the pane; then what lies over
 * the office. A guest in the Wartebereich gets the map behind a veil and nothing to act with.
 *
 * Toasts and the connection banner stand after the dialogs, each in a strip of its own (`vo-top`):
 * a toast has to stay readable over a dialog, and nothing inside the map area is sure to. The
 * strip is a container of the same name and width as the map area, so the same queries and tokens
 * apply in it.
 */
export function Shell() {
  const t = useT();
  const phase = useUi(s => s.phase);
  const mapFailed = useUi(s => s.mapFailed);
  // The settings lie over the whole page as a modal view: the office behind them is out of reach of keys, pointer and screen reader.
  const behind = useUi(s => s.full !== null);
  const waiting = useOffice(() => !!office.me?.waiting);
  // Docked, the cluster is the top row of the pane, mounted there: the one at the top right is not mounted at all, so the day is fetched once.
  const docked = useUi(s => s.paneDocked);
  const bind = useCallback((el: HTMLElement | null) => { bindMapSize(el); bindInsets(el); }, []);
  return (
    <div className="vo-shell" data-phase={phase} data-testid="shell">
      <header className="vo-skip" inert={behind}>
        {/* The first stops of the keyboard: to the list, and to the map, which is also where the focus goes when a dialog closes and what opened it is gone. */}
        {!waiting && <button className="vo-skip-link" data-testid="skip" onClick={toList}>{t('app.skipToList')}</button>}
        {!waiting && !mapFailed && <button className="vo-skip-link" data-testid="skip-map" onClick={() => controls.focusMap()}>{t('app.skipToMap')}</button>}
        <h1 className="vo-sr">{t('app.name')}</h1>
      </header>
      <main className="vo-map" ref={bind} inert={behind}>
        <div className="vo-layer">
          <Slot at="tl">{!waiting && <Search />}</Slot>
          <Slot at="tr">{!waiting && !docked && <Cluster />}{!waiting && <WeatherChip />}<DemoBadge /></Slot>
          <MapArea />
          {!waiting && <Feierabend />}
          <Slot at="b">{!waiting && <Dock />}</Slot>
          <Slot at="br">{!waiting && !mapFailed && <Zoom />}</Slot>
          <Slot at="bt">{!waiting && <ModeLine />}</Slot>
          <Slot at="pane">{!waiting && <Pane />}</Slot>
          <Slot at="hint">{!waiting && <Hints />}</Slot>
        </div>
      </main>
      {!waiting && <Profil />}
      {!waiting && <PetCard />}
      {!waiting && <Palette />}
      <FullView />
      <Dialogs />
      {waiting && <Waiting />}
      <div className="vo-top"><Slot at="banner"><ConnectionBanner /></Slot></div>
      <div className="vo-top"><Slot at="tc"><Toasts /></Slot></div>
      {!waiting && <Announcer />}
      <LiveRegions />
    </div>
  );
}
