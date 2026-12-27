import { useEffect } from 'react';
import { t } from '../i18n/index.ts';
import { controls } from '../input/controls.ts';
import { office } from '../net/office.ts';
import { linkTarget, linkTo, type Target } from '../net/teamsHost.ts';
import { useUi } from '../store.ts';

/** Puts text on the clipboard. Inside Teams the page may not be allowed the modern way, so the old one is tried too. */
async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* not allowed here */ }
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
  document.body.appendChild(field);
  field.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { /* not allowed either */ }
  field.remove();
  return ok;
}

/** Copies any text and says so the same way. */
export async function copyAndSay(text: string): Promise<void> {
  const ok = await copyText(text);
  useUi.getState().toast(ok ? t('toast.linkCopied') : t('toast.linkNotCopied'), ok ? 'info' : 'warn');
}

/** Copies a link to a person ("member:<id>") or a room ("room:<areaId>") and says so. */
export async function copyLink(target: string): Promise<void> {
  const ok = await copyText(linkTo(target, office.teamsApp));
  useUi.getState().toast(ok ? t('toast.linkCopied') : t('toast.linkNotCopied'), ok ? 'info' : 'warn');
}

/**
 * Follows a link into the office. A link to a room walks there. A link to a person only shows their
 * card, with "Walk over" on it: walking up to someone starts a conversation, and that is for the
 * person to decide, not for a link. Says false when it could not be done yet and is worth another try.
 */
function follow(target: Target): boolean {
  const toast = useUi.getState().toast;
  if (target.kind === 'member') {
    const m = office.mirror.member(target.id);
    if (!m || m.waiting) { toast(t('toast.link.personGone'), 'warn'); return true; }
    if (m.id === office.selfId) return true;
    useUi.getState().set({ selected: m.id });
    if (!m.online) toast(t('toast.link.personAway'));
    return true;
  }
  // Walking is asked of the office: without a connection nothing would be sent, and the link would be lost.
  if (!office.connected) return false;
  const area = office.floor?.areas.find(a => String(a.id) === target.id);
  if (!area) { toast(t('toast.link.roomGone'), 'warn'); return true; }
  if (!controls.walkToArea(area.id)) toast(t('toast.link.noWay'), 'warn');
  return true;
}

/**
 * Runs when the office is up and the member has been let in, and again after every reconnect until
 * the link has been followed: it is only used up once that has happened.
 */
export function useLinkTarget(ready: boolean): void {
  // Teams brought the page back from suspension: a deep link opened meanwhile is followed as well.
  const resumed = useUi(s => s.resumed);
  useEffect(() => {
    if (!ready) return;
    let dead = false;
    void linkTarget.peek().then(target => { if (target && !dead && follow(target)) linkTarget.done(); });
    return () => { dead = true; };
  }, [ready, resumed]);
}
