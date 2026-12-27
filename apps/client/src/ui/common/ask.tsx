import { useEffect, useState } from 'react';
import { say } from '../../i18n/index.ts';
import { useT } from '../../i18n/start.ts';
import { office } from '../../net/office.ts';
import { refusalOf } from '../../net/words.ts';
import { useUi } from '../../store.ts';
import { Button } from '../kit/Button.tsx';

/** Asking the office for something and for a list, and what stands in a list's place meanwhile. Moved here from the old Manage.tsx unchanged. */

/** Says how something an owner asked for went: done, or why not, in the words for the code of the refusal. */
export function useAsk(): (method: string, path: string, body: unknown, done: string) => Promise<boolean> {
  return async (method, path, body, done) => {
    const toast = useUi.getState().toast;
    let r: { status: number; json: any };
    try { r = await office.api(method, path, body); } catch { toast(say('common.noAnswer'), 'warn'); return false; }
    if (r.status === 200) { toast(done); return true; }
    const why = refusalOf(r.status, r.json);
    toast(why.code ? say('common.code', { text: say(why.key), code: why.code }) : say(why.key), 'warn');
    return false;
  };
}

/** A list the office hands out on request. `again` asks once more: after something changed, or when it did not come. */
export function useList<T>(path: string, pick: (json: any) => T | null, watch: unknown = ''): { data: T | null; failed: boolean; again: () => void } {
  const [state, setState] = useState<{ data: T | null; failed: boolean }>({ data: null, failed: false });
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let dead = false;
    void office.api('GET', path).then(
      r => { if (dead) return; const data = r.status === 200 ? pick(r.json) : null; setState(s => (data ? { data, failed: false } : { data: s.data, failed: true })); },
      () => { if (!dead) setState(s => ({ data: s.data, failed: true })); },
    );
    return () => { dead = true; };
  }, [path, turn, watch]);
  return { ...state, again: () => setTurn(n => n + 1) };
}

/** What stands in place of a list while it is on its way, or when it did not come. */
export function Loading({ failed, again }: { failed: boolean; again: () => void }) {
  const t = useT();
  if (!failed) return <p className="vo-set-note" role="status">{t('app.loading')}</p>;
  return <div className="vo-set-empty" role="alert"><p className="vo-problem">{t('manage.loadFailed')}</p><Button size="s" onClick={again}>{t('common.tryAgain')}</Button></div>;
}
