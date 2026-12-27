import { useEffect, useState } from 'react';

/**
 * How tall the connection banner is right now, in px; 0 while there is none. The banner stands
 * where the mode line and the toast stand, and comes first: they move down by its height, which
 * depends on its sentence, the language and the width (three lines at 320 px), so it is measured.
 * The banner's region is always on the page (ui/shell/ConnectionBanner.tsx).
 */
export function useBannerHeight(): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const el = document.querySelector<HTMLElement>('.vo-connection-slot');
    if (!el || typeof ResizeObserver === 'undefined') return;
    const tell = () => setHeight(Math.ceil(el.getBoundingClientRect().height));
    tell();
    const seen = new ResizeObserver(tell);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  return height;
}
