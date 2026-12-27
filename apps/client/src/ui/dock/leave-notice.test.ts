import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { translate, type t as T } from '../../i18n/index.ts';
import { LeaveNoticeView, SaidOnce, closeNotice, escapeCloses, noticeText } from './LeaveNoticeView.tsx';

const de = ((key: string, params?: Record<string, string | number>) => translate('de', key as any, params)) as typeof T;
const en = ((key: string, params?: Record<string, string | number>) => translate('en', key as any, params)) as typeof T;

describe('the notice for who walked out of a room while still in its meeting', () => {
  it('names a meeting of a calendar by its subject, a room\'s own by the room, and a private one by neither', () => {
    expect(noticeText(de, { subject: 'Weekly', ofRoom: false })).toBe('Du bist noch in der Besprechung „Weekly“ – leg in Teams auf, um sie zu verlassen.');
    expect(noticeText(de, { subject: 'Cedar', ofRoom: true })).toBe('Du bist noch in der Besprechung im Raum „Cedar“ – leg in Teams auf, um sie zu verlassen.');
    expect(noticeText(de, { subject: null, ofRoom: false })).toBe('Du bist noch in einer Besprechung – leg in Teams auf, um sie zu verlassen.');
    expect(noticeText(en, { subject: 'Weekly', ofRoom: false })).toBe('You’re still in “Weekly”. Hang up in Teams to leave.');
    expect(noticeText(en, { subject: 'Cedar', ofRoom: true })).toBe('You’re still in the “Cedar” meeting. Hang up in Teams to leave.');
    expect(noticeText(en, { subject: null, ofRoom: true })).toBe('You’re still in a meeting. Hang up in Teams to leave.');
  });

  it('is a labelled region with its words, a way back to Teams and a named close button', () => {
    const html = renderToStaticMarkup(createElement(LeaveNoticeView, { text: 'Du bist noch …', region: 'Noch in einer Besprechung', open: 'Zu Teams', close: 'Schließen', meeting: 'cal:0123456789abcdef', onOpen() {}, onClose() {}, onKeyDown() {} }));
    expect(html).toMatch(/^<aside [^>]*aria-label="Noch in einer Besprechung"/);
    // Not a live region itself: its words are said through the page's own (`announce`), once.
    expect(html).not.toMatch(/role="status"|aria-live/);
    expect(html).toContain('data-meeting="calendar"');
    expect(html).toContain('Du bist noch …');
    expect(html.match(/<button /g)).toHaveLength(2);
    expect(html).toContain('>Zu Teams<');
    expect(html).toMatch(/<button type="button" class="vo-leave-close"[^>]*aria-label="Schließen"/);
  });

  it('says each notice once, also when drawn again', () => {
    const said = new SaidOnce();
    expect(said.next(null, '')).toBeNull();
    expect(said.next({ id: 1 }, 'a')).toBe('a');
    expect(said.next({ id: 1 }, 'a')).toBeNull();
    expect(said.next({ id: 2 }, 'b')).toBe('b');
  });

  it('closes with Escape, which goes no further, and gives the focus back to the map when it was inside', () => {
    const close = vi.fn(), stop = vi.fn();
    expect(escapeCloses({ key: 'Enter', stopPropagation: stop }, close)).toBe(false);
    expect(close).not.toHaveBeenCalled();
    expect(escapeCloses({ key: 'Escape', stopPropagation: stop }, close)).toBe(true);
    expect([close.mock.calls.length, stop.mock.calls.length]).toEqual([1, 1]);
    const dismiss = vi.fn(), focusMap = vi.fn();
    closeNotice(false, dismiss, focusMap);
    expect([dismiss.mock.calls.length, focusMap.mock.calls.length]).toEqual([1, 0]);
    closeNotice(true, dismiss, focusMap);
    expect([dismiss.mock.calls.length, focusMap.mock.calls.length]).toEqual([2, 1]);
  });
});
