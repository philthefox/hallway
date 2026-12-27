import { useUi } from '../../store.ts';

/** The first visit once more, from the settings: it plays on the map, so the full view steps aside for it. */
export function replayFirstVisit(): void {
  const ui = useUi.getState();
  ui.closeFull();
  ui.replayFirst();
}
