import { useEffect, useRef, useState } from 'react';
import { useT } from '../../i18n/start.ts';
import { controls } from '../../input/controls.ts';
import { TOOLS_MARK, ZOOM_MARK } from '../../input/focus.ts';
import { MAX_ZOOM } from '../../input/zoom.ts';
import { Icon } from '../kit/index.ts';

/**
 * Zooming the map with buttons, in its corner: for whoever has no wheel, no trackpad and no keys at
 * hand, and for where a pinch never reaches the page (a host such as Teams can keep the gesture to
 * itself). In, the whole office, out, from top to bottom. The middle button is a switch: pressed
 * while the whole office is in view, and pressing it again goes back to the person. At a limit the
 * button that leads further says it is off. With the focus on one of the three, + - and 0 act too.
 *
 * The zoom, how far out it goes, how much detail is drawn and the middle of the view are written
 * on the group as `data-zoom` and `data-min` (per cent), `data-lod` and `data-center` (pixels of
 * the map), which is where the browser tests read them.
 */
export function Zoom() {
  const t = useT();
  const [view, setView] = useState({ zoom: controls.view.zoom, min: controls.view.min, lod: controls.view.lod });
  const group = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const show = () => {
      const v = controls.view;
      setView(was => (was.zoom === v.zoom && was.min === v.min && was.lod === v.lod ? was : { zoom: v.zoom, min: v.min, lod: v.lod }));
      // Changes with every frame while the map moves: written straight to the page, not through a new drawing of the buttons.
      if (group.current) group.current.dataset.center = `${Math.round(v.x)},${Math.round(v.y)}`;
    };
    show();
    return controls.watchView(show);
  }, []);
  const { zoom, min, lod } = view;
  // A switched-off button cannot keep the focus, so one that holds it stays in reach and says it is off instead.
  const off = (limit: boolean) => (limit ? { 'aria-disabled': true } : {});
  const overview = lod === 'overview';
  return (
    <div className="vo-zoom" role="group" aria-label={t('zoom.label')} data-testid="zoom" data-zoom={Math.round(zoom * 100)} data-min={Math.round(min * 100)} data-lod={lod} {...{ [ZOOM_MARK]: '', [TOOLS_MARK]: '' }} ref={group}>
      <button type="button" className="vo-zoom-item" data-testid="zoom-in" title={t('zoom.in')} aria-label={t('zoom.in')} {...off(zoom >= MAX_ZOOM)} onClick={() => { if (zoom < MAX_ZOOM) controls.zoom(1); }}><Icon name="plus" /></button>
      <button type="button" className="vo-zoom-item" data-testid="zoom-fit" title={t('zoom.fit')} aria-label={t('zoom.fit')} aria-pressed={overview} onClick={() => controls.overview()}><Icon name="fit" /></button>
      <button type="button" className="vo-zoom-item" data-testid="zoom-out" title={t('zoom.out')} aria-label={t('zoom.out')} {...off(zoom <= min + 0.001)} onClick={() => { if (zoom > min + 0.001) controls.zoom(-1); }}><Icon name="minus" /></button>
    </div>
  );
}
