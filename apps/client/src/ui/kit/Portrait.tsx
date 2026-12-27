import { useEffect, useRef } from 'react';
import type { Dir, Outfit } from '@vo/shared';
import { FRAME_H, FRAME_W, HEAD_BOX, avatarSheet, outfitKey } from '../../render/art.ts';

/** The sizes a portrait comes in, in CSS px (docs/architecture/03-rendering.md). */
export type PortraitSize = 20 | 24 | 32 | 40 | 48 | 64 | 96;

/**
 * A still of an avatar, cut from its sheet: head and shoulders (`HEAD_BOX`), or with `full` the
 * whole figure, one and a half times as high and without a tile behind it. Pixels stay pixels. A decoration next to a name: it
 * says nothing a screen reader would miss. `absent` greys it for someone who is not there.
 */
export function Portrait({ outfit, size = 32, full = false, dir = 0, col = 0, absent = false }: { outfit: Outfit; size?: PortraitSize; full?: boolean; dir?: Dir; col?: number; absent?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const key = outfitKey(outfit);
  const height = full ? size * 1.5 : size;
  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = size * ratio; canvas.height = height * ratio;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const sheet = avatarSheet(outfit);
    const sx = col * FRAME_W, sy = dir * FRAME_H;
    ctx.imageSmoothingEnabled = false;
    // The figure fills the lower part of its frame. The full view shows 32 by 48 pixels of it.
    if (full) ctx.drawImage(sheet, sx, sy + 16, FRAME_W, 48, 0, 0, canvas.width, canvas.height);
    else ctx.drawImage(sheet, sx + HEAD_BOX.x, sy + HEAD_BOX.y, HEAD_BOX.size, HEAD_BOX.size, 0, 0, canvas.width, canvas.height);
  }, [key, size, full, dir, col]);
  return (
    <span className={`vo-portrait${full ? ' vo-portrait--full' : size >= 32 ? ' vo-portrait--cut' : ''}${absent ? ' is-absent' : ''}`} aria-hidden="true" style={{ width: size, height }}>
      <canvas ref={ref} style={{ width: size, height }} />
    </span>
  );
}
