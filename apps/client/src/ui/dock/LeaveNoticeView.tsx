import type { KeyboardEvent, Ref } from 'react';
import type { t as T } from '../../i18n/index.ts';
import type { LeaveNotice } from '../../model/leave.ts';
import { Button, Icon } from '../kit/index.ts';

/**
 * The notice for who walked out of a room while still in its meeting, drawn (LeaveNotice.tsx wires
 * it to the office). Apart, so that it is drawn in a test without an office or a page.
 */

/** The sentence of a notice: the room's own meeting by the room, a meeting of a calendar by its subject, a private or unknown one by neither. */
export function noticeText(t: typeof T, n: Pick<LeaveNotice, 'subject' | 'ofRoom'>): string {
  if (!n.subject) return t('leave.still.unnamed');
  return n.ofRoom ? t('leave.still.room', { room: n.subject }) : t('leave.still', { subject: n.subject });
}

/** Says each notice once, through the page's live region: a region that appears with its words in it is not read out by every screen reader. */
export class SaidOnce {
  private last = 0;
  /** The words to say for this notice now, or null when it was said already. */
  next(n: { id: number } | null, text: string): string | null {
    if (!n || n.id === this.last) return null;
    this.last = n.id;
    return text;
  }
}

/**
 * Closing: the focus was in the notice that goes, so it returns to the map instead of falling on
 * nothing. Escape in the notice closes it, and goes no further (it would close other things too).
 */
export function closeNotice(focusInside: boolean, dismiss: () => void, focusMap: () => void): void {
  dismiss();
  if (focusInside) focusMap();
}
export function escapeCloses(e: Pick<KeyboardEvent, 'key' | 'stopPropagation'>, close: () => void): boolean {
  if (e.key !== 'Escape') return false;
  e.stopPropagation();
  close();
  return true;
}

export interface LeaveNoticeViewProps {
  text: string;
  region: string;
  open: string;
  close: string;
  meeting: string;
  onOpen(): void;
  onClose(): void;
  onKeyDown(e: KeyboardEvent): void;
  boxRef?: Ref<HTMLElement>;
}

/** A labelled region of the dock: what is the case, the way back into the meeting in Teams, and closing. */
export function LeaveNoticeView(p: LeaveNoticeViewProps) {
  return (
    <aside ref={p.boxRef} className="vo-leave" aria-label={p.region} data-testid="leave-notice" data-meeting={p.meeting.startsWith('room:') ? 'room' : 'calendar'} onKeyDown={p.onKeyDown}>
      <span className="vo-leave-icon"><Icon name="meet" /></span>
      <p className="vo-leave-text" data-testid="leave-text">{p.text}</p>
      <span className="vo-leave-actions">
        <Button size="s" icon="external" data-testid="leave-open" onClick={p.onOpen}>{p.open}</Button>
        <button type="button" className="vo-leave-close" data-testid="leave-close" title={p.close} aria-label={p.close} onClick={p.onClose}><Icon name="close" size={16} /></button>
      </span>
    </aside>
  );
}
