import { useEffect, useRef, useState } from 'react';
import { useT } from '../../i18n/start.ts';
import { LeaveWatch, type LeaveNotice as Notice, type LeaveSeen } from '../../model/leave.ts';
import { office, type MeetingAnswer, type RejoinAnswer } from '../../net/office.ts';
import { inMeetingOf, teamsCallOf } from '../../net/talk.ts';
import { openLink } from '../../net/teamsHost.ts';
import { useUi } from '../../store.ts';
import { announce, focusMap } from '../shell/index.ts';
import { LeaveNoticeView, SaidOnce, closeNotice, escapeCloses, noticeText } from './LeaveNoticeView.tsx';

/**
 * Who walks out of a room while still in its Teams meeting is told so (model/leave.ts): the office
 * cannot hang up their call, Teams can. The watch lives as long as the page, so that what was
 * opened in a room is known when the person walks out of it, whatever the deck did meanwhile.
 */
export const leaving = new LeaveWatch();
office.onReset(() => leaving.clear());

/** The page opened the meeting of where the person stands: kept when that is a room's, own or booked. */
export function joinedHere(answer: MeetingAnswer): void {
  if (!answer.ok || !answer.key.startsWith('room:')) return;
  const roomId = Number(answer.key.slice(5));
  if (!Number.isInteger(roomId)) return;
  leaving.joined({ roomId, url: answer.url, booking: answer.booking ? { subject: answer.booking.subject, ref: answer.booking.ref ?? null } : null, at: Date.now() });
}


/** What the page knows now, for the watch. Null for nobody to watch (a guest is told nothing of meetings). */
function seenNow(): LeaveSeen | null {
  const me = office.me;
  if (!me || me.role === 'guest' || !office.floor) return null;
  const shown = office.shown();
  return {
    now: Date.now(),
    roomId: office.roomOf(me)?.id ?? null,
    inMeeting: inMeetingOf(me),
    events: shown.meetingMarks,
    calendarEvents: shown.scheduledMarks,
    // Their own presence, read the way the server reads it for walking home (model/leave.ts).
    activity: shown.statusNotes && typeof me.teamsActivity === 'string' ? me.teamsActivity : null,
    callMark: shown.callMarks && !!teamsCallOf(me),
    meeting: ref => { const r = office.scheduledMeeting(ref); return r ? { subject: typeof r.subject === 'string' ? r.subject : '', roomId: Number.isInteger(r.roomId) ? r.roomId : null } : null; },
    roomName: id => office.floor?.areas.find(a => a.id === id)?.name ?? null,
  };
}

const said = new SaidOnce();

/**
 * The notice in the upper part of the dock, where the deck stood while the person was in the room:
 * what is the case, a way back into the meeting in Teams, and a way to close it. A labelled region;
 * its words are said once per leaving through the page's live region.
 */
export function LeaveNotice() {
  const t = useT();
  const [notice, setNotice] = useState<Notice | null>(null);
  // What may be shown follows these too (`office.shown()`): a change of them is looked at.
  const meetingEvents = useUi(s => s.meetingEvents);
  const consent = useUi(s => s.consent);
  const box = useRef<HTMLElement>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      const s = seenNow();
      const next = s ? leaving.update(s) : null;
      setNotice(was => (was === next ? was : next));
      // A leaving counts once the person stayed out a few seconds: looked at again then, though nothing changed. Otherwise every change is looked at, and nothing else.
      clearTimeout(timer);
      const wait = s ? leaving.nextLook(s.now) : null;
      if (wait != null) timer = setTimeout(look, wait + 50);
    };
    look();
    const off = office.onChange(look);
    return () => { off(); clearTimeout(timer); };
  }, [meetingEvents, consent]);

  const text = notice ? noticeText(t, notice) : '';
  useEffect(() => {
    const words = said.next(notice, text);
    if (words) announce(words);
  }, [notice?.id]);

  if (!notice) return null;
  const close = () => closeNotice(!!box.current?.contains(document.activeElement), () => { leaving.dismiss(); setNotice(null); }, focusMap);
  const back = notice.back;
  const open = async () => {
    let refused: RejoinAnswer | null = null;
    const opened = await openLink('url' in back ? back.url : async () => {
      const r = await office.rejoin(back.ask);
      if (r.ok) return r.url;
      refused = r;
      return null;
    });
    if (opened) return;
    const r = refused as RejoinAnswer | null;
    // The office does not know them inside any more: nothing to go back to, and nothing to say.
    if (r && !r.ok && r.code === 'not_inside') { leaving.dismiss(); setNotice(null); return; }
    useUi.getState().toast(r && !r.ok && r.code === 'rate_limited' ? t('talk.notice.wait', { count: r.wait }) : t('talk.notice.failed'), 'warn');
  };
  return (
    <LeaveNoticeView
      key={notice.id} boxRef={box} text={text} region={t('leave.region')} open={t('leave.open')} close={t('common.close')} meeting={notice.meeting}
      onOpen={() => void open()} onClose={close} onKeyDown={e => { escapeCloses(e, close); }}
    />
  );
}
